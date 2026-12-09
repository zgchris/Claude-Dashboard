import type { Approval, LiveWhere, RunState, ThreadStatus } from '../../../shared/types';
import { toolLabel } from '../tools';
import { finalQuestion, firstSentence, type LastState } from './transcript';

/** Finished threads quiet for this long fade to Resting, so they stop nagging. */
export const RESTING_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/** A closed session whose file changed this recently may still be starting up. */
const RECENT_MS = 60 * 1000;
/** A terminal session stuck on a tool call this long is probably waiting for approval. */
const TERMINAL_APPROVAL_AFTER_MS = 20 * 1000;

/** Tools that normally run without asking (read-only or bookkeeping). */
const QUIET_TOOLS = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet',
  'ToolSearch', 'NotebookRead', 'BashOutput', 'Task', 'Agent', 'Skill', 'AskUserQuestion',
]);

export interface StatusInput {
  last: LastState;
  /** Time of the latest dated message, else the file's modification time. */
  lastTime: number;
  /** File modification time. */
  lastModified: number;
  now: number;
  live: LiveWhere;
  /** The state `claude agents --json` reports for an open terminal session. */
  terminalState?: string;
  /** A run the dashboard started for this thread. */
  run?: RunState;
  approvals?: Approval[];
  /** Error from the dashboard's last run, if it is newer than the transcript. */
  runError?: { text: string; t: number };
  doneAt?: number;
  cwd?: string;
}

export interface StatusResult {
  status: ThreadStatus;
  needs: string;
  needsDetail?: string;
  since: number;
}

function workingSentence(last: LastState, cwd?: string): { needs: string; detail?: string } {
  if (last.kind === 'tool-pending') return { needs: toolLabel(last.name, last.input, 'doing', cwd) };
  if (last.kind === 'mid-loop' && last.lastTool) {
    return { needs: `Working after: ${toolLabel(last.lastTool.name, last.lastTool.input, 'done', cwd)}` };
  }
  if (last.kind === 'prompt') return { needs: 'Thinking about your message' };
  return { needs: 'Working' };
}

function replySentence(last: LastState, cwd?: string): { needs: string; detail?: string } {
  switch (last.kind) {
    case 'final': {
      const q = finalQuestion(last.text);
      if (q) return { needs: 'Claude asked you a question', detail: q };
      return { needs: 'Claude finished and is waiting for you', detail: firstSentence(last.text) };
    }
    case 'interrupted':
      return {
        needs: 'You stopped Claude mid-task',
        detail: last.lastTool ? `It was ${toolLabel(last.lastTool.name, last.lastTool.input, 'doing', cwd).toLowerCase()}` : undefined,
      };
    case 'tool-pending':
      return { needs: `Stopped before it could ${toolLabel(last.name, last.input, 'ask', cwd)}` };
    case 'mid-loop':
      return { needs: 'The session closed while Claude was mid-task' };
    default:
      return { needs: 'Waiting for you' };
  }
}

/**
 * Decides a thread's one status, the most urgent that applies:
 * Needs approval, Needs your reply, Error, Working, then Resting or Done.
 */
export function deriveStatus(i: StatusInput): StatusResult {
  const since = i.lastTime || i.lastModified;
  const approvals = i.approvals ?? [];

  // 1. A run the dashboard started: it knows exactly what is going on.
  if (i.run && (i.run.phase === 'starting' || i.run.phase === 'running' || i.run.phase === 'waiting')) {
    if (approvals.length) {
      const a = approvals[0]!;
      return { status: 'approval', needs: a.title, needsDetail: a.detail, since: a.createdAt };
    }
    const w = workingSentence(i.last, i.cwd);
    return { status: 'working', needs: i.run.phase === 'starting' ? 'Starting up' : w.needs, since: i.run.startedAt };
  }

  // 2. The dashboard's last run failed after the transcript's last entry.
  if (i.runError && i.runError.t >= since) {
    return finish(i, { status: 'error', needs: 'The reply failed', needsDetail: i.runError.text, since: i.runError.t });
  }

  // 3. Open in a terminal right now.
  if (i.live === 'terminal') {
    const st = (i.terminalState ?? '').toLowerCase();
    const waiting = st === 'requires_action' || st === 'waiting' || st === 'blocked' || st === 'needs_input';
    const stuckOnTool =
      i.last.kind === 'tool-pending' &&
      !QUIET_TOOLS.has(i.last.name) &&
      i.now - i.lastModified >= TERMINAL_APPROVAL_AFTER_MS;
    if (waiting || stuckOnTool) {
      const ask = i.last.kind === 'tool-pending' ? toolLabel(i.last.name, i.last.input, 'ask', i.cwd) : undefined;
      return {
        status: 'approval',
        needs: ask ? `Wants to ${ask}` : 'Waiting for you in the terminal',
        needsDetail: waiting ? 'Answer in the terminal' : 'Probably an approval prompt: answer in the terminal',
        since: i.lastModified,
      };
    }
    const busy = st === 'busy' || st === 'running';
    if (busy || i.last.kind === 'prompt' || i.last.kind === 'mid-loop' || i.last.kind === 'tool-pending') {
      const w = workingSentence(i.last, i.cwd);
      return { status: 'working', needs: w.needs, since };
    }
    // idle in the terminal: falls through to the transcript rules
  }

  // 4. Nobody is running it: the transcript decides.
  switch (i.last.kind) {
    case 'api-error':
      return finish(i, { status: 'error', needs: 'Claude hit an error', needsDetail: i.last.text.slice(0, 200), since });
    case 'final':
    case 'interrupted':
    case 'tool-pending': {
      const r = replySentence(i.last, i.cwd);
      return finish(i, { status: 'reply', needs: r.needs, needsDetail: r.detail, since });
    }
    case 'prompt':
    case 'mid-loop': {
      if (i.now - i.lastModified < RECENT_MS) {
        const w = workingSentence(i.last, i.cwd);
        return { status: 'working', needs: w.needs, since };
      }
      if (i.last.kind === 'mid-loop') {
        const r = replySentence(i.last, i.cwd);
        return finish(i, { status: 'reply', needs: r.needs, since });
      }
      return finish(i, { status: 'error', needs: 'The session ended before Claude answered', since });
    }
    default:
      return finish(i, { status: 'resting', needs: 'Nothing here yet', since });
  }
}

/** Applies Done (your checkmark) and Resting (quiet for 3+ days) to a settled thread. */
function finish(i: StatusInput, r: StatusResult): StatusResult {
  if (i.doneAt && i.doneAt >= r.since) {
    return { status: 'done', needs: 'Marked done', since: i.doneAt };
  }
  if (i.now - r.since >= RESTING_AFTER_MS) {
    return { status: 'resting', needs: r.needs, needsDetail: r.needsDetail, since: r.since };
  }
  return r;
}
