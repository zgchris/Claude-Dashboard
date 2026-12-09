import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { readFileSync, statSync, createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DecisionBody, Meta, ModelChoice, ServerEvent } from '../shared/types';
import { COOKIE, GuessLimiter, LoginSessions, checkPasscode, parseCookies, SESSION_DAYS } from './auth';
import { ensureDataDir, loadConfig } from './config';
import { DemoSource } from './sources/demo/index';
import { LocalSource } from './sources/local/index';
import { UserError, type Source } from './sources/source';
import { ensureCertificate, lanAddresses } from './tls';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT_DIR = path.join(ROOT, 'dist', 'client');
const VERSION = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;

const args = process.argv.slice(2);
const DEMO = args.includes('--demo') || process.env.MC_DEMO === '1';
const portArg = args.indexOf('--port');

const MODELS: ModelChoice[] = [
  { value: '', label: 'Default model' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];
const MODEL_VALUES = new Set(MODELS.map((m) => m.value));
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BODY = 1024 * 1024;
const MAX_TEXT = 100_000;

ensureDataDir();
const config = loadConfig();
if (portArg >= 0 && Number(args[portArg + 1]) > 0) config.port = Number(args[portArg + 1]);

let network = config.network.enabled;
if (network && !config.network.passcodeHash) {
  console.warn('[mission-control] Network mode is on but no passcode is set. Run `npm run setup-network` first. Starting on this computer only.');
  network = false;
}

const source: Source = DEMO ? new DemoSource() : new LocalSource();
const logins = new LoginSessions();
const limiter = new GuessLimiter();

// ------------------------------------------------------------------ helpers

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const json = JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(json);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'That message is too large.');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw new HttpError(400, 'The request was not valid JSON.');
  }
}

function text(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `Write a ${field} first.`);
  if (v.length > MAX_TEXT) throw new HttpError(413, `That ${field} is too long.`);
  return v;
}

function model(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !MODEL_VALUES.has(v)) throw new HttpError(400, 'Pick a model from the list.');
  return v;
}

function hostnameOf(host: string | undefined): string {
  if (!host) return '';
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0]!.toLowerCase();
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Blocks requests from other websites (and DNS-rebinding tricks) from reaching the API. */
function checkRequestOrigin(req: IncomingMessage) {
  if (!network && !LOCAL_HOSTS.has(hostnameOf(req.headers.host))) {
    throw new HttpError(403, 'This dashboard only answers to localhost.');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (req.headers['x-mission-control'] !== '1') throw new HttpError(403, 'Missing request header.');
    const origin = req.headers.origin;
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        /* invalid */
      }
      if (originHost !== req.headers.host) throw new HttpError(403, 'Requests from other websites are not allowed.');
    }
  }
}

function isAuthed(req: IncomingMessage): boolean {
  if (!network) return true;
  return logins.valid(parseCookies(req.headers.cookie)[COOKIE]);
}

// ------------------------------------------------------------------ static files

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // single-page app
  const file = path.resolve(CLIENT_DIR, `.${rel}`);
  if (!file.startsWith(CLIENT_DIR + path.sep)) return send(res, 404, { error: 'Not found' });
  let st;
  try {
    st = statSync(file);
  } catch {
    if (rel === '/index.html') {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('The page is not built yet. Run `npm start` (it builds first), or `npm run dev` while developing.');
    }
    return send(res, 404, { error: 'Not found' });
  }
  const immutable = rel.startsWith('/assets/');
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': String(st.size),
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

// ------------------------------------------------------------------ live updates

const clients = new Set<ServerResponse>();

function broadcast(ev: ServerEvent) {
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) c.write(data);
}

source.on('board', (board) => broadcast({ type: 'board', board }));
source.on('run', (threadId: string, run) => broadcast({ type: 'run', threadId, run }));
source.on('run-started', (runId: string, threadId: string) => broadcast({ type: 'run-started', runId, threadId }));

function openEvents(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\n`);
  res.write(`data: ${JSON.stringify({ type: 'board', board: source.board() } satisfies ServerEvent)}\n\n`);
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
}

// ------------------------------------------------------------------ routes

async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname;
  const m = req.method ?? 'GET';

  if (p === '/api/meta' && m === 'GET') {
    const meta: Meta = { mode: source.mode, network, authRequired: network && !isAuthed(req), models: MODELS, version: VERSION };
    return send(res, 200, meta);
  }

  if (p === '/api/login' && m === 'POST') {
    if (!network) return send(res, 200, { ok: true });
    const ip = req.socket.remoteAddress ?? 'unknown';
    const gate = limiter.check(ip);
    if (!gate.ok) {
      return send(res, 429, { error: `Too many wrong passcodes. Try again in ${gate.retryAfterSec} second${gate.retryAfterSec === 1 ? '' : 's'}.` }, { 'Retry-After': String(gate.retryAfterSec) });
    }
    const body = await readBody(req);
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';
    if (!checkPasscode(passcode, config.network.passcodeHash)) {
      limiter.fail(ip);
      return send(res, 401, { error: 'That passcode is not right.' });
    }
    limiter.succeed(ip);
    const token = logins.create();
    const maxAge = SESSION_DAYS * 24 * 60 * 60;
    return send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}` });
  }

  if (!isAuthed(req)) throw new HttpError(401, 'Enter the passcode to continue.');

  if (p === '/api/logout' && m === 'POST') {
    logins.revoke(parseCookies(req.headers.cookie)[COOKIE]);
    return send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0` });
  }
  if (p === '/api/board' && m === 'GET') return send(res, 200, source.board());
  if (p === '/api/events' && m === 'GET') return openEvents(req, res);
  if (p === '/api/search' && m === 'GET') return send(res, 200, await source.search(url.searchParams.get('q') ?? ''));

  if (p === '/api/threads' && m === 'POST') {
    const body = await readBody(req);
    const cwd = text(body.cwd, 'folder path');
    return send(res, 200, await source.startThread(cwd, text(body.text, 'first message'), model(body.model)));
  }

  const thread = p.match(/^\/api\/threads\/([^/]+)(?:\/(reply|stop|flags))?$/);
  if (thread) {
    const id = thread[1]!;
    if (!ID_RE.test(id)) throw new HttpError(400, 'That thread id is not valid.');
    const action = thread[2];
    if (!action && m === 'GET') {
      const d = await source.thread(id, { all: url.searchParams.get('all') === '1' });
      if (!d) throw new HttpError(404, 'That thread could not be found.');
      return send(res, 200, d);
    }
    if (m !== 'POST') throw new HttpError(405, 'Method not allowed.');
    const body = await readBody(req);
    if (action === 'reply') return send(res, 200, await source.reply(id, text(body.text, 'reply'), model(body.model)));
    if (action === 'stop') {
      await source.stopRun(id);
      return send(res, 200, { ok: true });
    }
    if (action === 'flags') {
      const flags: { done?: boolean; archived?: boolean } = {};
      if (typeof body.done === 'boolean') flags.done = body.done;
      if (typeof body.archived === 'boolean') flags.archived = body.archived;
      await source.setFlags(id, flags);
      return send(res, 200, { ok: true });
    }
  }

  const approval = p.match(/^\/api\/approvals\/([^/]+)$/);
  if (approval && m === 'POST') {
    const id = approval[1]!;
    if (!ID_RE.test(id)) throw new HttpError(400, 'That approval id is not valid.');
    const body = await readBody(req);
    const decision = body.decision;
    if (decision !== 'allow' && decision !== 'always' && decision !== 'deny' && decision !== 'answer') {
      throw new HttpError(400, 'Choose allow, always, deny or answer.');
    }
    const d: DecisionBody = { decision };
    if (typeof body.note === 'string') d.note = body.note.slice(0, 4000);
    if (body.answers && typeof body.answers === 'object') {
      d.answers = Object.fromEntries(
        Object.entries(body.answers as Record<string, unknown>)
          .filter(([, v]) => typeof v === 'string')
          .map(([k, v]) => [k.slice(0, 2000), String(v).slice(0, 4000)]),
      );
    }
    await source.decide(id, d);
    return send(res, 200, { ok: true });
  }

  throw new HttpError(404, 'Not found.');
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  try {
    checkRequestOrigin(req);
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError || err instanceof UserError) return send(res, err.status, { error: err.message });
    console.error('[mission-control]', err);
    return send(res, 500, { error: 'Something went wrong on the server. Check the terminal running the dashboard for details.' });
  }
}

// ------------------------------------------------------------------ start

async function main() {
  await source.start();
  const port = config.port;
  if (network) {
    const tls = await ensureCertificate(args.includes('--regen-cert'));
    const server = createHttps({ key: tls.key, cert: tls.cert }, (req, res) => void handle(req, res));
    server.listen(port, config.network.host, () => {
      console.log(`\n  Mission control is running in network mode${DEMO ? ' (demo)' : ''}.`);
      console.log(`  On this computer:   https://localhost:${port}`);
      for (const ip of lanAddresses()) console.log(`  On your network:    https://${ip.includes(':') ? `[${ip}]` : ip}:${port}`);
      console.log('  Your browser will warn about the certificate once per device; it is the dashboard’s own.\n');
    });
    server.on('error', onListenError);
  } else {
    const server = createHttp((req, res) => void handle(req, res));
    server.listen(port, '127.0.0.1', () => {
      console.log(`\n  Mission control is running${DEMO ? ' in demo mode' : ''}: http://localhost:${port}\n`);
    });
    server.on('error', onListenError);
  }
}

function onListenError(err: NodeJS.ErrnoException) {
  if (err.code === 'EADDRINUSE') {
    console.error(`[mission-control] Port ${config.port} is already in use. Stop the other program, or start with --port 4281.`);
  } else {
    console.error('[mission-control] Could not start the server:', err);
  }
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void source.stop().finally(() => process.exit(0));
  });
}

void main();
