import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readdir, stat } from 'node:fs/promises';
import { statSync } from 'node:fs';
import path from 'node:path';
import { getSessionInfo, getSessionMessages, listSessions, type SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import {
  STATUS_ORDER,
  type Board,
  type DecisionBody,
  type Project,
  type ThreadDetail,
  type ThreadSummary,
} from '../../../shared/types';
import { PROJECTS_DIR } from '../../config';
import { FlagStore, isArchived } from '../../store';
import { UserError, type Source } from '../source';
import { projectRoot } from './gitRoot';
import { LiveSessions } from './live';
import { Runner } from './runner';
import { TranscriptScan } from './scan';
import { deriveStatus } from './status';
import { analyzeMessages, type LastState } from './transcript';

/** Threads active within this window appear on the board. Older ones are reachable through search. */
export const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SCAN_EVERY_MS = 2000;
const TICK_EVERY_MS = 10_000;
const DETAIL_LIMIT = 300;

interface Tracked {
  sessionId: string;
  file: string;
  mtimeMs: number;
  size: number;
  info: SDKSessionInfo;
  scan: TranscriptScan;
  last: LastState;
  lastTime: number;
  root: string;
}

const rank = (s: ThreadSummary['status']) => STATUS_ORDER.indexOf(s);
const projectIdOf = (root: string) => createHash('sha1').update(root).digest('hex').slice(0, 12);

/**
 * A thread's title: the name you gave it, else Claude Code's summary, else
 * your first message. When there is no summary the SDK falls back to your
 * latest message, which says little about the thread, so that is skipped.
 */
export function titleOf(info: SDKSessionInfo, lastPrompt?: string): string {
  const norm = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim();
  const summaryIsLastPrompt = !!lastPrompt && norm(info.summary) === norm(lastPrompt);
  const summary = summaryIsLastPrompt ? undefined : info.summary;
  const t = norm(info.customTitle || summary || info.firstPrompt || info.summary || 'Untitled thread');
  return t.length > 90 ? `${t.slice(0, 89)}…` : t;
}

export class LocalSource extends EventEmitter implements Source {
  readonly mode = 'live' as const;
  private tracked = new Map<string, Tracked>();
  private live = new LiveSessions();
  private runner = new Runner();
  private flags = new FlagStore();
  private current: Board = { mode: 'live', generatedAt: Date.now(), projects: [], liveDetection: true };
  private lastJson = '';
  private scanTimer?: NodeJS.Timeout;
  private tickTimer?: NodeJS.Timeout;
  private recomputeTimer?: NodeJS.Timeout;
  private stopped = false;

  async start() {
    this.runner.on('change', () => this.recomputeSoon());
    this.runner.on('run', (threadId: string, run) => this.emit('run', threadId, run));
    this.runner.on('run-started', (runId: string, threadId: string) => this.emit('run-started', runId, threadId));
    this.live.start(() => this.recomputeSoon());
    await this.scanOnce();
    this.recompute();
    const loop = async () => {
      if (this.stopped) return;
      try {
        if (await this.scanOnce()) this.recompute();
      } catch (err) {
        console.error('[mission-control] scan failed:', err);
      }
      this.scanTimer = setTimeout(loop, SCAN_EVERY_MS);
    };
    this.scanTimer = setTimeout(loop, SCAN_EVERY_MS);
    // Time alone changes some statuses (Resting after 3 days, a terminal stuck on a tool).
    this.tickTimer = setInterval(() => this.recompute(), TICK_EVERY_MS);
  }

  async stop() {
    this.stopped = true;
    this.live.stop();
    if (this.scanTimer) clearTimeout(this.scanTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
  }

  board(): Board {
    return this.current;
  }

  // ---------------------------------------------------------------- scanning

  /** Looks for new or changed session files. Returns true if anything changed. */
  private async scanOnce(): Promise<boolean> {
    const now = Date.now();
    const seen = new Set<string>();
    let changed = false;
    let dirs: string[] = [];
    try {
      dirs = (await readdir(PROJECTS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      dirs = []; // Claude Code has not been used on this computer yet
    }
    for (const d of dirs) {
      const dir = path.join(PROJECTS_DIR, d);
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(dir, name);
        let st;
        try {
          st = await stat(file);
        } catch {
          continue;
        }
        const sessionId = name.slice(0, -'.jsonl'.length);
        const known = this.tracked.get(sessionId);
        if (now - st.mtimeMs > WINDOW_MS && !this.runner.forThread(sessionId)) continue;
        seen.add(sessionId);
        if (known && known.mtimeMs === st.mtimeMs && known.size === st.size) continue;
        if (await this.load(sessionId, file, st.mtimeMs, st.size, known)) changed = true;
      }
    }
    for (const id of [...this.tracked.keys()]) {
      if (!seen.has(id)) {
        this.tracked.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  private async load(sessionId: string, file: string, mtimeMs: number, size: number, known?: Tracked): Promise<boolean> {
    try {
      const scan = known?.scan ?? new TranscriptScan(file);
      await scan.update(size);
      const info = await getSessionInfo(sessionId, known?.info.cwd ? { dir: known.info.cwd } : undefined);
      if (!info) {
        if (known) this.tracked.delete(sessionId);
        return !!known;
      }
      const msgs = await getSessionMessages(sessionId, info.cwd ? { dir: info.cwd } : undefined);
      const a = analyzeMessages(msgs, (u) => scan.meta.get(u), info.cwd);
      this.tracked.set(sessionId, {
        sessionId,
        file,
        mtimeMs,
        size,
        info,
        scan,
        last: a.last,
        lastTime: a.lastTime ?? scan.lastTime ?? 0,
        root: info.cwd ? projectRoot(info.cwd) : path.dirname(file),
      });
      return true;
    } catch (err) {
      console.error(`[mission-control] could not read session ${sessionId}:`, err);
      return false;
    }
  }

  // ---------------------------------------------------------------- the board

  private recomputeSoon() {
    if (this.recomputeTimer) return;
    this.recomputeTimer = setTimeout(() => {
      this.recomputeTimer = undefined;
      this.recompute();
    }, 80);
  }

  private summarize(t: Tracked, now: number): ThreadSummary {
    const id = t.sessionId;
    const run = this.runner.stateFor(id);
    const approvals = this.runner.approvalsFor(id);
    const runActive = this.runner.isActive(id);
    const liveS = this.live.get(id);
    const live = runActive ? 'dashboard' : liveS ? 'terminal' : null;
    const flags = this.flags.get(id);
    const lastActivity = Math.max(t.lastTime || 0, runActive ? now : 0) || t.mtimeMs;
    const st = deriveStatus({
      last: t.last,
      lastTime: t.lastTime || t.mtimeMs,
      lastModified: t.mtimeMs,
      now,
      live,
      terminalState: liveS?.status,
      run,
      approvals,
      runError: this.runner.errors.get(id),
      doneAt: flags.doneAt,
      cwd: t.info.cwd,
    });
    const lockReason =
      live === 'terminal'
        ? 'Open in a terminal. Reply there, or close it to reply here.'
        : runActive
          ? 'Claude is working on this thread.'
          : undefined;
    const archived = isArchived(flags, lastActivity);
    return {
      id,
      projectId: projectIdOf(t.root),
      title: titleOf(t.info, t.scan.lastPrompt),
      cwd: t.info.cwd ?? '',
      gitBranch: t.info.gitBranch,
      status: st.status,
      needs: st.needs,
      needsDetail: st.needsDetail,
      since: st.since,
      lastActivity,
      createdAt: t.info.createdAt,
      events: t.scan.events,
      live,
      canReply: !lockReason,
      lockReason,
      done: st.status === 'done',
      archived,
      rev: [t.mtimeMs, t.size, st.status, st.needs, live, run?.phase, approvals.length, flags.doneAt, flags.archivedAt].join('|'),
      pendingApprovals: approvals.length,
    };
  }

  /** A thread the dashboard just started, before its file shows up. */
  private summarizeNewRun(threadId: string, cwd: string, now: number): ThreadSummary {
    const run = this.runner.stateFor(threadId)!;
    const approvals = this.runner.approvalsFor(threadId);
    const root = projectRoot(cwd);
    const a = approvals[0];
    return {
      id: threadId,
      projectId: projectIdOf(root),
      title: 'New thread',
      cwd,
      status: a ? 'approval' : run.phase === 'failed' ? 'error' : 'working',
      needs: a ? a.title : run.phase === 'failed' ? 'The thread failed to start' : 'Starting up',
      needsDetail: a?.detail ?? run.error,
      since: a?.createdAt ?? run.startedAt,
      lastActivity: now,
      events: [],
      live: 'dashboard',
      canReply: false,
      lockReason: 'Claude is working on this thread.',
      done: false,
      archived: false,
      rev: `new|${run.phase}|${approvals.length}`,
      pendingApprovals: approvals.length,
    };
  }

  private recompute() {
    const now = Date.now();
    const byProject = new Map<string, Project>();
    const add = (root: string, s: ThreadSummary) => {
      let p = byProject.get(s.projectId);
      if (!p) {
        p = { id: s.projectId, name: path.basename(root) || root, root, status: 'resting', threads: [] };
        byProject.set(s.projectId, p);
      }
      p.threads.push(s);
    };
    for (const t of this.tracked.values()) add(t.root, this.summarize(t, now));
    for (const r of this.runner.activeRuns()) {
      if (!this.tracked.has(r.threadId)) add(projectRoot(r.cwd), this.summarizeNewRun(r.threadId, r.cwd, now));
    }
    const projects = [...byProject.values()];
    for (const p of projects) {
      p.threads.sort((a, b) => rank(a.status) - rank(b.status) || b.lastActivity - a.lastActivity);
      const visible = p.threads.filter((t) => !t.archived);
      p.status = visible.length ? visible[0]!.status : 'resting';
    }
    projects.sort((a, b) => {
      const la = Math.max(...a.threads.map((t) => t.lastActivity));
      const lb = Math.max(...b.threads.map((t) => t.lastActivity));
      return rank(a.status) - rank(b.status) || lb - la;
    });
    const board: Board = { mode: 'live', generatedAt: now, projects, liveDetection: this.live.available };
    const json = JSON.stringify({ ...board, generatedAt: 0 });
    this.current = board;
    if (json !== this.lastJson) {
      this.lastJson = json;
      this.emit('board', board);
    }
  }

  // ---------------------------------------------------------------- threads

  private async infoFor(id: string): Promise<SDKSessionInfo | undefined> {
    return this.tracked.get(id)?.info ?? (await getSessionInfo(id));
  }

  async thread(id: string, opts?: { all?: boolean }): Promise<ThreadDetail | null> {
    const now = Date.now();
    const t = this.tracked.get(id);
    const run = this.runner.stateFor(id);
    if (!t) {
      const info = await getSessionInfo(id);
      if (!info) {
        const r = this.runner.activeRuns().find((x) => x.threadId === id);
        if (!r) return null;
        return { thread: this.summarizeNewRun(id, r.cwd, now), items: [], truncated: false, approvals: this.runner.approvalsFor(id), run };
      }
      // An older thread opened from search: read it once, without tracking it.
      const file = await findSessionFile(id);
      const scan = new TranscriptScan(file ?? '');
      if (file) await scan.update(statSync(file).size).catch(() => false);
      const msgs = await getSessionMessages(id, info.cwd ? { dir: info.cwd } : undefined);
      const a = analyzeMessages(msgs, (u) => scan.meta.get(u), info.cwd);
      const temp: Tracked = {
        sessionId: id,
        file: file ?? '',
        mtimeMs: info.lastModified,
        size: info.fileSize ?? 0,
        info,
        scan,
        last: a.last,
        lastTime: a.lastTime ?? info.lastModified,
        root: info.cwd ? projectRoot(info.cwd) : '',
      };
      return this.detail(this.summarize(temp, now), a.items, opts);
    }
    const msgs = await getSessionMessages(id, t.info.cwd ? { dir: t.info.cwd } : undefined);
    const a = analyzeMessages(msgs, (u) => t.scan.meta.get(u), t.info.cwd);
    return this.detail(this.summarize(t, now), a.items, opts);
  }

  private detail(thread: ThreadSummary, items: ThreadDetail['items'], opts?: { all?: boolean }): ThreadDetail {
    const truncated = !opts?.all && items.length > DETAIL_LIMIT;
    return {
      thread,
      items: truncated ? items.slice(-DETAIL_LIMIT) : items,
      truncated,
      approvals: this.runner.approvalsFor(thread.id),
      run: this.runner.stateFor(thread.id),
    };
  }

  async reply(threadId: string, text: string, model?: string) {
    const info = await this.infoFor(threadId);
    if (!info?.cwd) throw new UserError('That thread could not be found.', 404);
    if (this.live.get(threadId)) {
      throw new UserError('This thread is open in a terminal. Reply there, or close it to reply here.', 409);
    }
    const runId = this.runner.start({ threadId, cwd: info.cwd, prompt: text, model });
    return { runId };
  }

  async startThread(cwd: string, text: string, model?: string) {
    const dir = cwd.trim().replace(/^["']|["']$/g, '');
    if (!dir || !path.isAbsolute(dir)) throw new UserError('Give the full path of a folder, like C:\\Users\\you\\code\\my-app.');
    let ok = false;
    try {
      ok = statSync(dir).isDirectory();
    } catch {
      ok = false;
    }
    if (!ok) throw new UserError(`No folder exists at ${dir}. Create it first, then try again.`);
    const runId = this.runner.start({ cwd: path.resolve(dir), prompt: text, model });
    return { runId };
  }

  async stopRun(threadId: string) {
    await this.runner.stop(threadId);
  }

  async decide(approvalId: string, body: DecisionBody) {
    this.runner.decide(approvalId, body);
  }

  async setFlags(threadId: string, flags: { done?: boolean; archived?: boolean }) {
    this.flags.set(threadId, flags);
    this.recompute();
  }

  async search(q: string): Promise<ThreadSummary[]> {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    const now = Date.now();
    const all = await listSessions();
    const hits = all
      .filter((s) =>
        [s.customTitle, s.summary, s.firstPrompt, s.cwd, s.gitBranch].some((v) => v?.toLowerCase().includes(needle)),
      )
      .sort((a, b) => b.lastModified - a.lastModified)
      .slice(0, 30);
    return hits.map((info) => {
      const t = this.tracked.get(info.sessionId);
      if (t) return this.summarize(t, now);
      const root = info.cwd ? projectRoot(info.cwd) : '';
      return {
        id: info.sessionId,
        projectId: projectIdOf(root),
        title: titleOf(info),
        cwd: info.cwd ?? '',
        gitBranch: info.gitBranch,
        status: 'resting',
        needs: 'Older than 30 days',
        since: info.lastModified,
        lastActivity: info.lastModified,
        createdAt: info.createdAt,
        events: [],
        live: null,
        canReply: true,
        done: false,
        archived: false,
        rev: String(info.lastModified),
        pendingApprovals: 0,
      } satisfies ThreadSummary;
    });
  }
}

async function findSessionFile(id: string): Promise<string | undefined> {
  try {
    for (const d of await readdir(PROJECTS_DIR)) {
      const f = path.join(PROJECTS_DIR, d, `${id}.jsonl`);
      try {
        if ((await stat(f)).isFile()) return f;
      } catch {
        /* not in this folder */
      }
    }
  } catch {
    /* no projects folder */
  }
  return undefined;
}
