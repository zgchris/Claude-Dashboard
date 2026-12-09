import type { Board, DecisionBody, Meta, ModelChoice, RunState, ServerEvent } from '../../shared/types';
import { DemoSource } from '../../server/sources/demo/index';
import { UserError } from '../../server/sources/source';
import pkg from '../../package.json';

/**
 * The demo running inside the page, answering the same requests the Node
 * server would. Used by the artifact build, where there is no server.
 */

export class TransportError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const MODELS: ModelChoice[] = [
  { value: '', label: 'Default model' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

/** Copies what leaves the demo, as a network would: the demo changes its objects in place. */
const copy = <T,>(v: T): T => structuredClone(v);

export function createDemoTransport() {
  const demo = new DemoSource();
  const ready = demo.start();

  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    await ready;
    const url = new URL(path, 'http://demo.local');
    const p = url.pathname;
    const b = (body ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    try {
      if (method === 'GET') {
        if (p === '/api/meta') return { mode: 'demo', network: false, authRequired: false, models: MODELS, version: pkg.version } satisfies Meta;
        if (p === '/api/board') return copy(demo.board());
        if (p === '/api/search') return copy(await demo.search(url.searchParams.get('q') ?? ''));
        const t = p.match(/^\/api\/threads\/([^/]+)$/);
        if (t) {
          const d = await demo.thread(decodeURIComponent(t[1]!));
          if (!d) throw new TransportError('That thread could not be found.', 404);
          return copy(d);
        }
      } else {
        if (p === '/api/login' || p === '/api/logout') return { ok: true };
        if (p === '/api/threads') return await demo.startThread(str(b.cwd), str(b.text), str(b.model) || undefined);
        const t = p.match(/^\/api\/threads\/([^/]+)\/(reply|stop|flags)$/);
        if (t) {
          const id = decodeURIComponent(t[1]!);
          if (t[2] === 'reply') {
            if (!str(b.text).trim()) throw new TransportError('Write a reply first.', 400);
            return await demo.reply(id, str(b.text), str(b.model) || undefined);
          }
          if (t[2] === 'stop') {
            await demo.stopRun(id);
            return { ok: true };
          }
          await demo.setFlags(id, { done: typeof b.done === 'boolean' ? b.done : undefined, archived: typeof b.archived === 'boolean' ? b.archived : undefined });
          return { ok: true };
        }
        const a = p.match(/^\/api\/approvals\/([^/]+)$/);
        if (a) {
          await demo.decide(decodeURIComponent(a[1]!), b as unknown as DecisionBody);
          return { ok: true };
        }
      }
      throw new TransportError('Not found.', 404);
    } catch (e) {
      if (e instanceof UserError) throw new TransportError(e.message, e.status);
      throw e;
    }
  }

  function subscribe(onEvent: (ev: ServerEvent) => void): () => void {
    const board = (b: Board) => onEvent({ type: 'board', board: copy(b) });
    const run = (threadId: string, r: RunState) => onEvent({ type: 'run', threadId, run: copy(r) });
    const started = (runId: string, threadId: string) => onEvent({ type: 'run-started', runId, threadId });
    demo.on('board', board);
    demo.on('run', run);
    demo.on('run-started', started);
    void ready.then(() => board(demo.board()));
    return () => {
      demo.off('board', board);
      demo.off('run', run);
      demo.off('run-started', started);
    };
  }

  return { request, subscribe };
}

export type DemoTransport = ReturnType<typeof createDemoTransport>;
