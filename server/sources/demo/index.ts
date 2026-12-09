import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import {
  STATUS_ORDER,
  type Approval,
  type Board,
  type DecisionBody,
  type LiveWhere,
  type Project,
  type RunState,
  type ThreadDetail,
  type ThreadStatus,
  type ThreadSummary,
  type TimelineEvent,
  type ToolCall,
  type TranscriptItem,
} from '../../../shared/types';
import { UserError, type Source } from '../source';
import { toolDetail, toolDiff, toolGroup, toolLabel } from '../tools';

/**
 * A made-up set of projects so you can try every part of the dashboard
 * without touching real sessions. Things move on their own: a thread works
 * and then asks you something, replies stream back, approvals wait for you.
 * Nothing here runs Claude or touches your files.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Small seeded random numbers, so the demo timeline looks the same each run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface DemoThread {
  id: string;
  root: string;
  cwd: string;
  title: string;
  gitBranch?: string;
  status: ThreadStatus;
  needs: string;
  needsDetail?: string;
  since: number;
  lastActivity: number;
  createdAt: number;
  events: TimelineEvent[];
  live: LiveWhere;
  items: TranscriptItem[];
  approvals: Approval[];
  run?: RunState;
  doneAt?: number;
  archivedAt?: number;
  /** What happens after the next approval, for scripted threads. */
  afterApproval?: (d: DemoThread, allowed: boolean, note?: string, answers?: Record<string, string>) => void;
}

let seq = 0;
const nid = (p: string) => `${p}-${++seq}`;

function tool(name: string, input: Record<string, unknown>, cwd: string, status: ToolCall['status'] = 'ok', output?: string): ToolCall {
  return {
    id: nid('tool'),
    name,
    label: toolLabel(name, input, status === 'pending' ? 'doing' : 'done', cwd),
    group: toolGroup(name),
    status,
    detail: toolDetail(name, input),
    diff: toolDiff(name, input),
    output,
  };
}

function burst(r: () => number, start: number, minutes: number): TimelineEvent[] {
  const out: TimelineEvent[] = [{ t: start, kind: 'you' }];
  let t = start + 20_000;
  const end = start + minutes * MIN;
  while (t < end) {
    const x = r();
    out.push({ t, kind: x < 0.62 ? 'tool' : x < 0.97 ? 'claude' : 'you' });
    t += 25_000 + r() * 140_000;
  }
  out.push({ t: Math.min(t, end), kind: 'claude' });
  return out;
}

function timeline(seed: number, now: number, recentAt: number, bursts: { agoH: number; minutes: number }[]): TimelineEvent[] {
  const r = rng(seed);
  const ev: TimelineEvent[] = [];
  for (const b of bursts) ev.push(...burst(r, now - b.agoH * HOUR, b.minutes));
  return ev.filter((e) => e.t <= recentAt).sort((a, b) => a.t - b.t);
}

const ROOT = process.platform === 'win32' ? 'C:\\code' : '/home/you/code';
const proj = (name: string) => path.join(ROOT, name);

export class DemoSource extends EventEmitter implements Source {
  readonly mode = 'demo' as const;
  private threads = new Map<string, DemoThread>();
  private timers: NodeJS.Timeout[] = [];
  private current!: Board;

  async start() {
    this.seed(Date.now());
    this.recompute();
    this.loopWorkingThread();
    this.timers.push(setInterval(() => this.recompute(), 15_000));
  }

  async stop() {
    for (const t of this.timers) clearTimeout(t);
  }

  board(): Board {
    return this.current;
  }

  // -------------------------------------------------------------- seed data

  private add(t: Omit<DemoThread, 'events' | 'createdAt'> & { events?: TimelineEvent[]; createdAt?: number }) {
    const d: DemoThread = { events: [], createdAt: t.lastActivity - 2 * HOUR, ...t };
    this.threads.set(d.id, d);
    return d;
  }

  private seed(now: number) {
    // orbit-api: blocked on an approval
    {
      const cwd = proj('orbit-api');
      const since = now - 12 * MIN - 41_000;
      const t = this.add({
        id: 'demo-orbit-rate', root: cwd, cwd, title: 'Add rate limiting to the public endpoints', gitBranch: 'feat/rate-limit',
        status: 'approval', needs: 'Claude wants to run a database migration', needsDetail: 'npm run db:migrate -- --env staging',
        since, lastActivity: since, live: 'dashboard',
        events: timeline(11, now, since, [{ agoH: 20, minutes: 35 }, { agoH: 6.5, minutes: 50 }, { agoH: 1.1, minutes: 55 }]),
        items: [
          { kind: 'user', id: nid('m'), text: 'Add rate limiting to the public API. 100 requests a minute per key, and tell me before touching the database.' },
          { kind: 'assistant', id: nid('m'), text: 'I’ll add a token-bucket limiter as middleware, store buckets in Redis, and add a `rate_limit_tier` column so we can raise limits per customer later.' },
          { kind: 'tools', id: nid('m'), tools: [
            tool('Read', { file_path: `${cwd}/src/server.ts` }, cwd),
            tool('Grep', { pattern: 'app.use\\(' }, cwd),
            tool('Write', { file_path: `${cwd}/src/middleware/rateLimit.ts`, content: "import { RateLimiter } from './bucket';\n\nexport const rateLimit = (opts: { perMinute: number }) => {\n  const limiter = new RateLimiter(opts.perMinute);\n  return async (req, res, next) => {\n    const key = req.header('x-api-key') ?? req.ip;\n    if (!(await limiter.take(key))) return res.status(429).json({ error: 'Slow down' });\n    next();\n  };\n};" }, cwd),
            tool('Edit', { file_path: `${cwd}/src/server.ts`, old_string: "app.use(express.json());", new_string: "app.use(express.json());\napp.use('/v1', rateLimit({ perMinute: 100 }));" }, cwd),
            tool('Write', { file_path: `${cwd}/migrations/0042_rate_limit_tier.sql`, content: "ALTER TABLE api_keys\n  ADD COLUMN rate_limit_tier text NOT NULL DEFAULT 'standard';" }, cwd),
            tool('Bash', { command: 'npm test -- rateLimit' }, cwd, 'ok', 'PASS  src/middleware/rateLimit.test.ts\n  ✓ allows 100 requests in a minute (12 ms)\n  ✓ rejects the 101st with 429 (3 ms)\n  ✓ refills after 60 seconds (2 ms)\n\nTests: 3 passed, 3 total'),
          ] },
          { kind: 'assistant', id: nid('m'), text: 'The limiter works and its tests pass. The migration adds one column with a default, so it is safe to run on staging. Running it now.' },
          { kind: 'tools', id: nid('m'), tools: [tool('Bash', { command: 'npm run db:migrate -- --env staging' }, cwd, 'pending')] },
        ],
        approvals: [],
        run: { runId: 'demo-run-orbit', phase: 'waiting', startedAt: now - 70 * MIN, model: 'Opus' },
      });
      t.approvals.push({
        id: 'demo-approval-orbit', threadId: t.id, toolName: 'Bash', title: 'Claude wants to run a database migration',
        description: 'Applies migrations/0042_rate_limit_tier.sql to the staging database.',
        detail: 'npm run db:migrate -- --env staging', alwaysRule: 'Bash(npm run db:migrate *)', createdAt: since,
      });
      t.afterApproval = (d, allowed, note) => {
        const call = lastPendingTool(d);
        if (call) {
          call.status = allowed ? 'ok' : 'denied';
          call.label = toolLabel(call.name, { command: call.detail }, 'done', d.cwd);
          call.output = allowed ? 'Applying 0042_rate_limit_tier.sql … done (84 ms)\n1 migration applied to staging.' : undefined;
        }
        this.streamReply(d, allowed
          ? 'Migration applied to staging. Rate limiting is live on `/v1` behind the `rateLimit` middleware, with limits read from `rate_limit_tier`. Should I open a pull request, or do you want to try it on staging first?'
          : `Understood, I won’t run the migration${note ? ` (${note})` : ''}. The code is ready and the SQL is in \`migrations/0042_rate_limit_tier.sql\` whenever you want to apply it. Anything you’d like changed first?`);
      };
      this.add({
        id: 'demo-orbit-pg', root: cwd, cwd, title: 'Upgrade to the Postgres 17 driver', gitBranch: 'chore/pg17',
        status: 'reply', needs: 'Claude finished and is waiting for you', needsDetail: 'The driver upgrade is done and all 214 tests pass.',
        since: now - 26 * HOUR, lastActivity: now - 26 * HOUR, live: null,
        events: timeline(12, now, now - 26 * HOUR, [{ agoH: 27.5, minutes: 80 }, { agoH: 70, minutes: 40 }]),
        items: [
          { kind: 'user', id: nid('m'), text: 'Upgrade pg to the latest major and fix whatever breaks.' },
          { kind: 'tools', id: nid('m'), tools: [tool('Bash', { command: 'npm install pg@latest' }, cwd), tool('Bash', { command: 'npm test' }, cwd, 'ok', 'Tests: 214 passed, 214 total')] },
          { kind: 'assistant', id: nid('m'), text: 'The driver upgrade is done and all 214 tests pass. Two call sites used the removed `client.activeQuery`; I switched them to the new cancel API.' },
        ],
        approvals: [],
      });
    }

    // lumen-web: Claude asked a question
    {
      const cwd = proj('lumen-web');
      const since = now - 2 * HOUR - 3 * MIN;
      this.add({
        id: 'demo-lumen-nav', root: cwd, cwd, title: 'Redesign the main navigation', gitBranch: 'design/nav-v2',
        status: 'reply', needs: 'Claude asked you a question', needsDetail: 'Ship the new nav to everyone, or keep both behind a flag for a week?',
        since, lastActivity: since, live: null,
        events: timeline(21, now, since, [{ agoH: 9, minutes: 30 }, { agoH: 3.4, minutes: 75 }]),
        items: [
          { kind: 'user', id: nid('m'), text: 'The nav is cramped on tablets. Redesign it: collapse secondary links into a "More" menu below 1024px.' },
          { kind: 'tools', id: nid('m'), tools: [
            tool('Read', { file_path: `${cwd}/src/components/NavBar.tsx` }, cwd),
            tool('Edit', { file_path: `${cwd}/src/components/NavBar.tsx`, old_string: '<ul className="nav-links">\n  {links.map(renderLink)}\n</ul>', new_string: '<ul className="nav-links">\n  {primary.map(renderLink)}\n  {secondary.length > 0 && <MoreMenu items={secondary} />}\n</ul>' }, cwd),
            tool('Write', { file_path: `${cwd}/src/components/MoreMenu.tsx`, content: 'export function MoreMenu({ items }) {\n  const [open, setOpen] = useState(false);\n  …\n}' }, cwd),
            tool('Bash', { command: 'npm run test -- NavBar' }, cwd, 'ok', '✓ shows More below 1024px\n✓ keeps all links reachable by keyboard'),
          ] },
          { kind: 'assistant', id: nid('m'), text: 'The new nav is in: primary links stay visible, the rest fold into a **More** menu below 1024px, and keyboard navigation still reaches every link.\n\nOne decision for you: ship the new nav to everyone, or keep both behind a flag for a week?' },
        ],
        approvals: [],
      });
      this.add({
        id: 'demo-lumen-checkout', root: cwd, cwd, title: 'Fix the flaky checkout test',
        status: 'resting', needs: 'Claude finished and is waiting for you', needsDetail: 'The race came from an un-awaited cart refresh.',
        since: now - 4 * DAY, lastActivity: now - 4 * DAY, live: null,
        events: [],
        items: [
          { kind: 'user', id: nid('m'), text: 'checkout.spec.ts fails about one run in five. Find out why.' },
          { kind: 'assistant', id: nid('m'), text: 'The race came from an un-awaited cart refresh. I awaited it and ran the spec 200 times without a failure.' },
        ],
        approvals: [],
      });
    }

    // tidepool-pipeline: error
    {
      const cwd = proj('tidepool-pipeline');
      const since = now - 47 * MIN;
      this.add({
        id: 'demo-tide-import', root: cwd, cwd, title: 'Nightly import is failing on large files',
        status: 'error', needs: 'Claude hit an error', needsDetail: 'API Error: 529 Overloaded. The service is busy; try again in a moment.',
        since, lastActivity: since, live: null,
        events: [...timeline(31, now, since, [{ agoH: 1.6, minutes: 50 }]), { t: since, kind: 'error' }],
        items: [
          { kind: 'user', id: nid('m'), text: 'Last night’s import died on the 2 GB customer file again. Make the loader stream instead of reading everything into memory.' },
          { kind: 'tools', id: nid('m'), tools: [
            tool('Read', { file_path: `${cwd}/loader/import.py` }, cwd),
            tool('Edit', { file_path: `${cwd}/loader/import.py`, old_string: 'rows = list(csv.reader(open(path)))\nfor row in rows:', new_string: 'with open(path, newline="") as f:\n    for row in csv.reader(f):' }, cwd),
            tool('Bash', { command: 'python -m pytest tests/test_import.py -q' }, cwd, 'error', 'F.\nFAILED tests/test_import.py::test_bad_rows_are_logged - AssertionError: 0 != 3'),
          ] },
          { kind: 'notice', id: nid('m'), text: 'API Error: 529 Overloaded. The service is busy; try again in a moment.', tone: 'error' },
        ],
        approvals: [],
      });
    }

    // field-notes: working in a terminal (scripted, loops)
    {
      const cwd = proj('field-notes');
      const since = now - 6 * MIN;
      this.add({
        id: 'demo-field-guide', root: cwd, cwd, title: 'Write the getting-started guide',
        status: 'working', needs: 'Reading the docs folder',
        since, lastActivity: now - 20_000, live: 'terminal',
        events: timeline(41, now, now, [{ agoH: 0.1, minutes: 6 }, { agoH: 5, minutes: 25 }]),
        items: [
          { kind: 'user', id: nid('m'), text: 'Write a getting-started guide for new contributors: setup, running tests, and how we review PRs.' },
          { kind: 'tools', id: nid('m'), tools: [
            tool('Read', { file_path: `${cwd}/README.md` }, cwd),
            tool('Read', { file_path: `${cwd}/CONTRIBUTING.md` }, cwd),
            tool('Glob', { pattern: 'docs/**/*.md' }, cwd),
          ] },
        ],
        approvals: [],
      });
    }

    // pantry-app: a multiple-choice question
    {
      const cwd = proj('pantry-app');
      const since = now - 31 * MIN;
      const t = this.add({
        id: 'demo-pantry-sync', root: cwd, cwd, title: 'Plan offline sync for the shopping list', gitBranch: 'plan/offline',
        status: 'approval', needs: 'Claude is asking you', needsDetail: 'When two phones edit the same list offline, which edit wins?',
        since, lastActivity: since, live: 'dashboard',
        events: timeline(51, now, since, [{ agoH: 0.9, minutes: 28 }, { agoH: 30, minutes: 45 }]),
        items: [
          { kind: 'user', id: nid('m'), text: 'Plan how the shopping list should sync when phones are offline. Don’t write code yet.' },
          { kind: 'tools', id: nid('m'), tools: [
            tool('Read', { file_path: `${cwd}/src/store/list.ts` }, cwd),
            tool('WebFetch', { url: 'https://www.sqlite.org/sessionintro.html' }, cwd),
          ] },
          { kind: 'assistant', id: nid('m'), text: 'I’ve mapped how the list is stored today. Before I write the plan I need one decision from you.' },
        ],
        approvals: [],
        run: { runId: 'demo-run-pantry', phase: 'waiting', startedAt: now - 40 * MIN, model: 'Sonnet' },
      });
      t.approvals.push({
        id: 'demo-approval-pantry', threadId: t.id, toolName: 'AskUserQuestion', title: 'Claude is asking you', createdAt: since,
        questions: [{
          question: 'When two phones edit the same list offline, which edit wins?', header: 'Conflicts', multiSelect: false,
          options: [
            { label: 'Merge item by item', description: 'Each item keeps its latest change. Nothing is lost, slightly more code.' },
            { label: 'Last save wins', description: 'Whole list from whoever synced last. Simple, but edits can vanish.' },
            { label: 'Ask the user', description: 'Show both versions and let the person pick when they reconnect.' },
          ],
        }],
      });
      t.afterApproval = (d, allowed, _note, answers) => {
        const pick = answers ? Object.values(answers)[0] : undefined;
        this.streamReply(d, allowed && pick
          ? `Going with **${pick}**. The plan: keep a per-item change log on each phone, sync it with a vector clock per list, and resolve conflicts ${pick === 'Merge item by item' ? 'per item, newest change wins' : pick === 'Last save wins' ? 'by keeping the most recent whole-list save' : 'by showing both versions on reconnect'}. I wrote it up in \`docs/offline-sync.md\`. Want me to start on the change log?`
          : 'No problem, I’ll hold off. Tell me how you’d like conflicts handled and I’ll write the plan.');
      };
    }

    // kiln-cli: marked done
    {
      const cwd = proj('kiln-cli');
      const at = now - 19 * HOUR;
      this.add({
        id: 'demo-kiln-json', root: cwd, cwd, title: 'Add --json output to every command',
        status: 'done', needs: 'Marked done', since: at, lastActivity: at - 20 * MIN, live: null, doneAt: at,
        events: timeline(61, now, at, [{ agoH: 21, minutes: 70 }]),
        items: [
          { kind: 'user', id: nid('m'), text: 'Every command should accept --json and print machine-readable output.' },
          { kind: 'tools', id: nid('m'), tools: [tool('Edit', { file_path: `${cwd}/src/output.rs`, old_string: 'println!("{}", table);', new_string: 'if args.json { println!("{}", serde_json::to_string(&rows)?) } else { println!("{}", table) }' }, cwd), tool('Bash', { command: 'cargo test' }, cwd, 'ok', 'test result: ok. 58 passed; 0 failed')] },
          { kind: 'assistant', id: nid('m'), text: 'All 9 commands accept `--json` now, and the output shapes are documented in `docs/json.md`.' },
        ],
        approvals: [],
      });
    }

    // sketchbook: resting
    {
      const cwd = proj('sketchbook');
      const at = now - 5 * DAY - 3 * HOUR;
      this.add({
        id: 'demo-sketch-export', root: cwd, cwd, title: 'Export drawings as SVG',
        status: 'resting', needs: 'Claude asked you a question', needsDetail: 'Keep the hand-drawn jitter in exports, or smooth the paths?',
        since: at, lastActivity: at, live: null, events: [],
        items: [
          { kind: 'user', id: nid('m'), text: 'Add SVG export.' },
          { kind: 'assistant', id: nid('m'), text: 'SVG export works for every brush. Keep the hand-drawn jitter in exports, or smooth the paths?' },
        ],
        approvals: [],
      });
    }
  }

  // -------------------------------------------------------------- dynamics

  /** field-notes keeps working in its "terminal", then asks a question, then starts again. */
  private loopWorkingThread() {
    const steps: { name: string; input: (cwd: string) => Record<string, unknown>; output?: string }[] = [
      { name: 'Write', input: (c) => ({ file_path: `${c}/docs/getting-started.md`, content: '# Getting started\n\n1. Install Node 22 and pnpm.\n2. `pnpm install`\n3. `pnpm test` should pass before you change anything.' }) },
      { name: 'Bash', input: () => ({ command: 'pnpm install --frozen-lockfile' }), output: 'Done in 4.2s' },
      { name: 'Bash', input: () => ({ command: 'pnpm test' }), output: 'Test Files  41 passed (41)\n     Tests  318 passed (318)' },
      { name: 'Edit', input: (c) => ({ file_path: `${c}/docs/getting-started.md`, old_string: '3. `pnpm test` should pass before you change anything.', new_string: '3. `pnpm test` should pass before you change anything.\n\n## How reviews work\n\nEvery PR needs one approval and a green CI run.' }) },
      { name: 'Read', input: (c) => ({ file_path: `${c}/.github/pull_request_template.md` }) },
    ];
    let i = 0;
    const step = () => {
      const d = this.threads.get('demo-field-guide');
      if (!d) return;
      const now = Date.now();
      if (d.status !== 'working') {
        // It finished and waited; after a while you "reply" from the terminal and it starts again.
        if (now - d.since > 75_000) {
          d.items.push({ kind: 'user', id: nid('m'), text: 'Looks good. Add a troubleshooting section too.', t: now });
          d.events.push({ t: now, kind: 'you' });
          Object.assign(d, { status: 'working', needs: 'Thinking about your message', needsDetail: undefined, since: now, lastActivity: now, live: 'terminal' });
          i = 0;
          this.recompute();
        }
        this.timers.push(setTimeout(step, 5000));
        return;
      }
      if (i < steps.length) {
        const s = steps[i++]!;
        const input = s.input(d.cwd);
        const call = tool(s.name, input, d.cwd, 'ok', s.output);
        const last = d.items[d.items.length - 1];
        if (last?.kind === 'tools') last.tools.push(call);
        else d.items.push({ kind: 'tools', id: nid('m'), tools: [call], t: now });
        d.events.push({ t: now, kind: 'tool' });
        Object.assign(d, { needs: toolLabel(s.name, input, 'doing', d.cwd), lastActivity: now });
      } else {
        const text = 'The guide is in `docs/getting-started.md`: setup, tests, and how reviews work. Should I link it from the README, or keep it in the docs sidebar only?';
        d.items.push({ kind: 'assistant', id: nid('m'), text, t: now });
        d.events.push({ t: now, kind: 'claude' });
        Object.assign(d, {
          status: 'reply', needs: 'Claude asked you a question', needsDetail: 'Should I link it from the README, or keep it in the docs sidebar only?',
          since: now, lastActivity: now, live: null,
        });
      }
      this.recompute();
      this.timers.push(setTimeout(step, 6500));
    };
    this.timers.push(setTimeout(step, 4000));
  }

  /** Streams a reply word by word, like Claude typing, then settles the thread. */
  private streamReply(d: DemoThread, text: string, opts: { thenApproval?: () => void } = {}) {
    const runId = d.run?.runId ?? nid('run');
    d.run = { runId, phase: 'running', startedAt: d.run?.startedAt ?? Date.now(), partialText: '', model: d.run?.model };
    Object.assign(d, { status: 'working', needs: 'Writing a reply', since: Date.now(), live: 'dashboard' as LiveWhere });
    this.recompute();
    this.emit('run', d.id, d.run);
    const words = text.split(/(\s+)/);
    let i = 0;
    const tick = () => {
      if (!d.run || d.run.runId !== runId || d.run.phase !== 'running') return;
      i = Math.min(words.length, i + 3);
      d.run = { ...d.run, partialText: words.slice(0, i).join('') };
      this.emit('run', d.id, d.run);
      if (i < words.length) {
        this.timers.push(setTimeout(tick, 70));
        return;
      }
      if (opts.thenApproval) {
        opts.thenApproval();
        return;
      }
      const now = Date.now();
      d.items.push({ kind: 'assistant', id: nid('m'), text, t: now });
      d.events.push({ t: now, kind: 'claude' });
      const q = text.match(/([^.!?]*\?)\s*$/)?.[1]?.trim();
      d.run = { ...d.run, phase: 'finished', partialText: undefined };
      this.emit('run', d.id, d.run);
      Object.assign(d, {
        status: 'reply' as ThreadStatus,
        needs: q ? 'Claude asked you a question' : 'Claude finished and is waiting for you',
        needsDetail: q ? q.replace(/\*\*/g, '') : text.split(/(?<=[.!?])\s/)[0]?.replace(/[`*]/g, ''),
        since: now, lastActivity: now, live: null as LiveWhere,
      });
      setTimeout(() => {
        if (d.run?.runId === runId) d.run = undefined;
        this.recompute();
      }, 1500);
      this.recompute();
    };
    this.timers.push(setTimeout(tick, 900));
  }

  /** A canned answer for a reply, sometimes with an approval along the way. */
  private respond(d: DemoThread, said: string) {
    const lower = said.toLowerCase();
    const cwd = d.cwd;
    if (/\b(test|run|check|build|deploy|migrat|install)/.test(lower) && d.approvals.length === 0) {
      const command = /deploy/.test(lower) ? 'npm run deploy -- --env staging' : /build/.test(lower) ? 'npm run build' : 'npm test';
      this.streamReply(d, 'Sure, I’ll run that now.', {
        thenApproval: () => {
          const now = Date.now();
          d.items.push({ kind: 'assistant', id: nid('m'), text: 'Sure, I’ll run that now.', t: now });
          d.items.push({ kind: 'tools', id: nid('m'), tools: [tool('Bash', { command }, cwd, 'pending')], t: now });
          d.events.push({ t: now, kind: 'tool' });
          d.approvals.push({
            id: nid('approval'), threadId: d.id, toolName: 'Bash', title: 'Claude wants to run a command', detail: command,
            alwaysRule: `Bash(${command.split(' ').slice(0, 2).join(' ')} *)`, createdAt: now,
          });
          d.run = { ...d.run!, phase: 'waiting', partialText: undefined };
          Object.assign(d, { status: 'approval', needs: 'Claude wants to run a command', needsDetail: command, since: now, lastActivity: now });
          d.afterApproval = (t, allowed, note) => {
            const call = lastPendingTool(t);
            if (call) {
              call.status = allowed ? 'ok' : 'denied';
              call.label = toolLabel(call.name, { command: call.detail }, 'done', t.cwd);
              call.output = allowed ? 'All checks passed.' : undefined;
            }
            this.streamReply(t, allowed ? `\`${command}\` passed. Anything else you want me to look at?` : `Skipped it${note ? `: ${note}` : ''}. What would you like instead?`);
          };
          this.emit('run', d.id, d.run);
          this.recompute();
        },
      });
      return;
    }
    const canned = [
      'Done. I made that change and re-ran the affected tests; everything passes. Want me to commit it?',
      'Good call. I updated the plan accordingly and noted the trade-off in the PR description. Should I keep going with the next step?',
      'Got it. That’s in place now. I also tidied two related call sites while I was there. Anything else before I open the pull request?',
    ];
    this.streamReply(d, canned[d.items.length % canned.length]!);
  }

  // -------------------------------------------------------------- board

  private summary(d: DemoThread): ThreadSummary {
    const archived = d.archivedAt !== undefined && d.archivedAt >= d.lastActivity;
    let status = d.status;
    let needs = d.needs;
    if (d.doneAt && d.doneAt >= d.lastActivity && status !== 'working' && status !== 'approval') {
      status = 'done';
      needs = 'Marked done';
    } else if (status === 'done' && !(d.doneAt && d.doneAt >= d.lastActivity)) {
      status = 'reply';
    }
    const lockReason = d.live === 'terminal' ? 'Open in a terminal. Reply there, or close it to reply here.' : d.live === 'dashboard' ? 'Claude is working on this thread.' : undefined;
    const projectId = createHash('sha1').update(d.root).digest('hex').slice(0, 12);
    return {
      id: d.id, projectId, title: d.title, cwd: d.cwd, gitBranch: d.gitBranch, status, needs, needsDetail: status === 'done' ? undefined : d.needsDetail,
      since: status === 'done' ? d.doneAt! : d.since, lastActivity: d.lastActivity, createdAt: d.createdAt, events: d.events.slice(-500),
      live: d.live, canReply: !lockReason, lockReason, done: status === 'done', archived,
      rev: [status, needs, d.items.length, d.approvals.length, d.run?.phase, d.doneAt, d.archivedAt, d.lastActivity].join('|'),
      pendingApprovals: d.approvals.length,
    };
  }

  private recompute() {
    const byProject = new Map<string, Project>();
    for (const d of this.threads.values()) {
      const s = this.summary(d);
      let p = byProject.get(s.projectId);
      if (!p) {
        p = { id: s.projectId, name: path.basename(d.root), root: d.root, status: 'resting', threads: [] };
        byProject.set(s.projectId, p);
      }
      p.threads.push(s);
    }
    const rank = (s: ThreadStatus) => STATUS_ORDER.indexOf(s);
    const projects = [...byProject.values()];
    for (const p of projects) {
      p.threads.sort((a, b) => rank(a.status) - rank(b.status) || b.lastActivity - a.lastActivity);
      const visible = p.threads.filter((t) => !t.archived);
      p.status = visible[0]?.status ?? 'resting';
    }
    projects.sort((a, b) => rank(a.status) - rank(b.status) || Math.max(...b.threads.map((t) => t.lastActivity)) - Math.max(...a.threads.map((t) => t.lastActivity)));
    this.current = { mode: 'demo', generatedAt: Date.now(), projects, liveDetection: true };
    this.emit('board', this.current);
  }

  // -------------------------------------------------------------- actions

  private get(id: string): DemoThread {
    const d = this.threads.get(id);
    if (!d) throw new UserError('That thread could not be found.', 404);
    return d;
  }

  async thread(id: string): Promise<ThreadDetail | null> {
    const d = this.threads.get(id);
    if (!d) return null;
    return { thread: this.summary(d), items: d.items, truncated: false, approvals: d.approvals, run: d.run };
  }

  async reply(threadId: string, text: string, model?: string) {
    const d = this.get(threadId);
    if (d.live === 'terminal') throw new UserError('This thread is open in a terminal. Reply there, or close it to reply here.', 409);
    if (d.run && (d.run.phase === 'running' || d.run.phase === 'waiting' || d.run.phase === 'starting')) {
      throw new UserError('Claude is already working on this thread. Wait for it to finish or stop it first.', 409);
    }
    const now = Date.now();
    d.items.push({ kind: 'user', id: nid('m'), text, t: now });
    d.events.push({ t: now, kind: 'you' });
    d.doneAt = undefined;
    d.lastActivity = now;
    d.run = { runId: nid('run'), phase: 'starting', startedAt: now, model: model || undefined };
    this.respond(d, text);
    return { runId: d.run.runId };
  }

  async startThread(cwd: string, text: string, model?: string) {
    const dir = cwd.trim().replace(/^["']|["']$/g, '');
    if (!dir) throw new UserError('Give the full path of a folder.');
    const existing = [...this.threads.values()].find((t) => dir === t.root || dir.startsWith(t.root + path.sep));
    const root = existing?.root ?? dir;
    const now = Date.now();
    const runId = nid('run');
    const d: DemoThread = {
      id: `demo-new-${randomUUID().slice(0, 8)}`, root, cwd: dir,
      title: text.length > 70 ? `${text.slice(0, 69)}…` : text,
      status: 'working', needs: 'Starting up', since: now, lastActivity: now, createdAt: now,
      events: [{ t: now, kind: 'you' }], live: 'dashboard',
      items: [{ kind: 'user', id: nid('m'), text, t: now }], approvals: [],
      run: { runId, phase: 'starting', startedAt: now, model: model || undefined },
    };
    this.threads.set(d.id, d);
    this.recompute();
    setTimeout(() => {
      this.emit('run-started', runId, d.id);
      this.streamReply(d, `I looked around \`${path.basename(dir)}\` and I’m ready to start. Before I change anything: should I keep the existing structure, or are you open to me reorganising the folders?`);
    }, 600);
    return { runId };
  }

  async stopRun(threadId: string) {
    const d = this.get(threadId);
    if (!d.run) return;
    d.run = { ...d.run, phase: 'stopped', partialText: undefined };
    d.approvals = [];
    const now = Date.now();
    d.items.push({ kind: 'notice', id: nid('m'), text: 'You stopped Claude', tone: 'info', t: now });
    Object.assign(d, { status: 'reply', needs: 'You stopped Claude mid-task', needsDetail: undefined, since: now, lastActivity: now, live: null });
    this.emit('run', d.id, d.run);
    this.recompute();
  }

  async decide(approvalId: string, body: DecisionBody) {
    for (const d of this.threads.values()) {
      const a = d.approvals.find((x) => x.id === approvalId);
      if (!a) continue;
      d.approvals = d.approvals.filter((x) => x.id !== approvalId);
      const allowed = body.decision !== 'deny';
      if (a.questions && body.answers) {
        const lines = Object.entries(body.answers).map(([q, v]) => `${q} ${v}`).join('\n');
        d.items.push({ kind: 'notice', id: nid('m'), text: `You answered: ${lines}`, tone: 'info', t: Date.now() });
      }
      if (body.decision === 'always' && a.alwaysRule) {
        d.items.push({ kind: 'notice', id: nid('m'), text: `Saved “${a.alwaysRule}” to this project’s local settings`, tone: 'info', t: Date.now() });
      }
      const then = d.afterApproval;
      d.afterApproval = undefined;
      if (then) then(d, allowed, body.note, body.answers);
      else this.streamReply(d, allowed ? 'Thanks, carrying on.' : 'Okay, I won’t do that. What should I do instead?');
      return;
    }
    throw new UserError('That approval is no longer waiting.', 404);
  }

  async setFlags(threadId: string, flags: { done?: boolean; archived?: boolean }) {
    const d = this.get(threadId);
    const now = Date.now();
    if (flags.done === true) d.doneAt = now;
    if (flags.done === false) d.doneAt = undefined;
    if (flags.archived === true) d.archivedAt = now;
    if (flags.archived === false) d.archivedAt = undefined;
    this.recompute();
  }

  async search(q: string): Promise<ThreadSummary[]> {
    const n = q.trim().toLowerCase();
    if (!n) return [];
    return [...this.threads.values()]
      .filter((d) => d.title.toLowerCase().includes(n) || d.cwd.toLowerCase().includes(n))
      .map((d) => this.summary(d));
  }
}

function lastPendingTool(d: DemoThread): ToolCall | undefined {
  for (let i = d.items.length - 1; i >= 0; i--) {
    const it = d.items[i]!;
    if (it.kind === 'tools') {
      const call = [...it.tools].reverse().find((c) => c.status === 'pending');
      if (call) return call;
    }
  }
  return undefined;
}

