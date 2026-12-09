import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  query,
  type CanUseTool,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { Approval, ApprovalQuestion, DecisionBody, RunState } from '../../../shared/types';
import { UserError } from '../source';
import { toolDetail, toolDiff, toolLabel } from '../tools';

/**
 * Runs Claude for replies and new threads, through the Agent SDK.
 *
 * - Continues the same session (resume), so the reply lands in the thread.
 * - File edits are accepted automatically (permissionMode 'acceptEdits');
 *   every other tool Claude wants to use becomes an approval card.
 * - With no ANTHROPIC_API_KEY set, Claude Code uses the login you already have.
 *
 * Events: 'change' (threadId?) whenever a run's state changes,
 *         'run' (threadId, RunState) while text streams,
 *         'run-started' (runId, threadId) once a new thread has its id.
 */

interface Pending {
  approval: Approval;
  toolName: string;
  input: Record<string, unknown>;
  alwaysUpdates?: PermissionUpdate[];
  resolve: (r: PermissionResult) => void;
}

interface Run {
  runId: string;
  threadId?: string;
  cwd: string;
  state: RunState;
  abort: AbortController;
  q?: Query;
  pending: Map<string, Pending>;
  emitTimer?: NodeJS.Timeout;
}

const ACTIVE = new Set(['starting', 'running', 'waiting']);
/** How long a finished run stays visible before the transcript takes over. */
const LINGER_MS = 4000;

export class Runner extends EventEmitter {
  private runs = new Map<string, Run>();
  /** The last failed run's error, per thread. */
  readonly errors = new Map<string, { text: string; t: number }>();

  /** The run currently attached to a thread, if any. */
  forThread(threadId: string): Run | undefined {
    for (const r of this.runs.values()) if (r.threadId === threadId) return r;
    return undefined;
  }

  isActive(threadId: string): boolean {
    const r = this.forThread(threadId);
    return !!r && ACTIVE.has(r.state.phase);
  }

  approvalsFor(threadId: string): Approval[] {
    const r = this.forThread(threadId);
    return r ? [...r.pending.values()].map((p) => p.approval) : [];
  }

  stateFor(threadId: string): RunState | undefined {
    return this.forThread(threadId)?.state;
  }

  /** Threads that have a run (for threads not on disk yet). */
  activeRuns(): { threadId: string; cwd: string; state: RunState }[] {
    return [...this.runs.values()]
      .filter((r) => r.threadId)
      .map((r) => ({ threadId: r.threadId!, cwd: r.cwd, state: r.state }));
  }

  start(opts: { threadId?: string; cwd: string; prompt: string; model?: string }): string {
    if (opts.threadId && this.isActive(opts.threadId)) {
      throw new UserError('Claude is already working on this thread. Wait for it to finish or stop it first.', 409);
    }
    const runId = randomUUID();
    const run: Run = {
      runId,
      threadId: opts.threadId,
      cwd: opts.cwd,
      state: { runId, phase: 'starting', startedAt: Date.now(), model: opts.model || undefined },
      abort: new AbortController(),
      pending: new Map(),
    };
    this.runs.set(runId, run);
    if (run.threadId) this.errors.delete(run.threadId);
    this.changed(run);
    void this.drive(run, opts.prompt, opts.model);
    return runId;
  }

  async stop(threadId: string) {
    const run = this.forThread(threadId);
    if (!run || !ACTIVE.has(run.state.phase)) return;
    for (const [id, p] of run.pending) {
      p.resolve({ behavior: 'deny', message: 'The user stopped this run from the dashboard.', interrupt: true });
      run.pending.delete(id);
    }
    run.state = { ...run.state, phase: 'stopped' };
    this.changed(run);
    try {
      await run.q?.interrupt();
    } catch {
      /* the process may already be gone */
    }
    setTimeout(() => run.abort.abort(), 4000).unref();
  }

  decide(approvalId: string, body: DecisionBody) {
    for (const run of this.runs.values()) {
      const p = run.pending.get(approvalId);
      if (!p) continue;
      run.pending.delete(approvalId);
      p.resolve(this.result(p, body));
      if (ACTIVE.has(run.state.phase)) run.state = { ...run.state, phase: run.pending.size ? 'waiting' : 'running' };
      this.changed(run);
      return;
    }
    throw new UserError('That approval is no longer waiting. The run may have finished or been stopped.', 404);
  }

  private result(p: Pending, body: DecisionBody): PermissionResult {
    switch (body.decision) {
      case 'always':
        return p.alwaysUpdates
          ? { behavior: 'allow', updatedInput: p.input, updatedPermissions: p.alwaysUpdates }
          : { behavior: 'allow', updatedInput: p.input };
      case 'allow':
        return { behavior: 'allow', updatedInput: p.input };
      case 'answer':
        return { behavior: 'allow', updatedInput: { ...p.input, answers: body.answers ?? {} } };
      case 'deny':
      default: {
        const note = body.note?.trim();
        return {
          behavior: 'deny',
          message: note
            ? `The user denied this from the dashboard and said: ${note}`
            : 'The user denied this from the dashboard.',
        };
      }
    }
  }

  private canUseTool(run: Run): CanUseTool {
    return (toolName, input, opts) =>
      new Promise<PermissionResult>((resolve) => {
        const id = randomUUID();
        const alwaysUpdates = alwaysUpdatesFor(toolName, input, opts.suggestions);
        const questions = toolName === 'AskUserQuestion' ? parseQuestions(input) : undefined;
        const approval: Approval = {
          id,
          threadId: run.threadId ?? '',
          toolName,
          title: questions
            ? 'Claude is asking you'
            : opts.title || `Claude wants to ${toolLabel(toolName, input, 'ask', run.cwd)}`,
          description: questions ? undefined : opts.description || opts.decisionReason,
          detail: questions ? undefined : toolDetail(toolName, input),
          diff: questions ? undefined : toolDiff(toolName, input),
          alwaysRule: questions || !alwaysUpdates ? undefined : describeUpdates(alwaysUpdates),
          questions,
          createdAt: Date.now(),
        };
        run.pending.set(id, { approval, toolName, input, alwaysUpdates, resolve });
        opts.signal.addEventListener('abort', () => {
          if (run.pending.delete(id)) {
            resolve({ behavior: 'deny', message: 'The run was stopped.' });
            this.changed(run);
          }
        });
        if (ACTIVE.has(run.state.phase)) run.state = { ...run.state, phase: 'waiting' };
        this.changed(run);
      });
  }

  private async drive(run: Run, prompt: string, model?: string) {
    try {
      const q = query({
        prompt,
        options: {
          cwd: run.cwd,
          resume: run.threadId,
          model: model || undefined,
          permissionMode: 'acceptEdits',
          canUseTool: this.canUseTool(run),
          includePartialMessages: true,
          abortController: run.abort,
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          settingSources: ['user', 'project', 'local'],
        },
      });
      run.q = q;
      for await (const msg of q) this.handle(run, msg);
      if (ACTIVE.has(run.state.phase)) run.state = { ...run.state, phase: 'finished', partialText: undefined };
    } catch (err) {
      if (run.state.phase === 'stopped' || run.abort.signal.aborted) {
        run.state = { ...run.state, phase: 'stopped', partialText: undefined };
      } else {
        const text = err instanceof Error ? err.message : String(err);
        run.state = { ...run.state, phase: 'failed', error: text, partialText: undefined };
        if (run.threadId) this.errors.set(run.threadId, { text, t: Date.now() });
      }
    } finally {
      for (const [id, p] of run.pending) {
        p.resolve({ behavior: 'deny', message: 'The run ended.' });
        run.pending.delete(id);
      }
      this.changed(run);
      setTimeout(() => {
        if (this.runs.get(run.runId) === run && !ACTIVE.has(run.state.phase)) {
          this.runs.delete(run.runId);
          this.emit('change', run.threadId);
        }
      }, LINGER_MS).unref();
    }
  }

  private handle(run: Run, msg: SDKMessage) {
    switch (msg.type) {
      case 'system': {
        if (msg.subtype === 'init') {
          const first = !run.threadId;
          run.threadId = msg.session_id;
          run.state = { ...run.state, phase: 'running', model: msg.model };
          for (const p of run.pending.values()) p.approval.threadId = msg.session_id;
          if (first) this.emit('run-started', run.runId, msg.session_id);
          this.changed(run);
        } else if (msg.subtype === 'session_state_changed') {
          if (msg.state === 'requires_action' && run.pending.size) run.state = { ...run.state, phase: 'waiting' };
          else if (msg.state === 'running' && run.state.phase === 'starting') run.state = { ...run.state, phase: 'running' };
          this.changed(run);
        }
        return;
      }
      case 'stream_event': {
        const ev = msg.event as { type?: string; delta?: { type?: string; text?: string } };
        if (ev.type === 'message_start') {
          run.state = { ...run.state, partialText: '' };
        } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
          run.state = { ...run.state, partialText: (run.state.partialText ?? '') + ev.delta.text };
          this.streamSoon(run);
        }
        return;
      }
      case 'assistant': {
        // The full message is now in the transcript; stop showing the typing preview.
        run.state = { ...run.state, partialText: undefined };
        this.changed(run);
        return;
      }
      case 'result': {
        if (msg.subtype === 'success' && !msg.is_error) {
          run.state = { ...run.state, phase: 'finished', partialText: undefined };
        } else {
          const detail =
            ('errors' in msg && Array.isArray(msg.errors) && msg.errors.length ? msg.errors.join('; ') : undefined) ??
            ('result' in msg && typeof msg.result === 'string' ? msg.result : undefined) ??
            msg.subtype;
          run.state = { ...run.state, phase: 'failed', error: detail, partialText: undefined };
          if (run.threadId) this.errors.set(run.threadId, { text: detail, t: Date.now() });
        }
        this.changed(run);
        return;
      }
      default:
        return;
    }
  }

  /** Streams typing at most every 120 ms. */
  private streamSoon(run: Run) {
    if (run.emitTimer) return;
    run.emitTimer = setTimeout(() => {
      run.emitTimer = undefined;
      if (run.threadId) this.emit('run', run.threadId, run.state);
    }, 120);
  }

  private changed(run: Run) {
    if (run.threadId) this.emit('run', run.threadId, run.state);
    this.emit('change', run.threadId);
  }
}

/**
 * The rule "Always allow" saves: Claude Code's own suggestion (what the
 * terminal offers as "don't ask again"), saved to the project's
 * .claude/settings.local.json. With no suggestion, only that exact command.
 */
export function alwaysUpdatesFor(
  toolName: string,
  input: Record<string, unknown>,
  suggestions?: PermissionUpdate[],
): PermissionUpdate[] | undefined {
  const keep = (suggestions ?? [])
    .filter((s) => (s.type === 'addRules' && s.behavior === 'allow') || s.type === 'addDirectories')
    .map((s) => ({ ...s, destination: 'localSettings' as const }));
  if (keep.length) return keep;
  if ((toolName === 'Bash' || toolName === 'PowerShell') && typeof input.command === 'string' && input.command.trim()) {
    return [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName, ruleContent: input.command }] }];
  }
  return undefined;
}

/** "Bash(npm test *)", "access to D:\\data", joined for the button. */
export function describeUpdates(updates: PermissionUpdate[]): string {
  const parts: string[] = [];
  for (const u of updates) {
    if (u.type === 'addRules') {
      for (const r of u.rules) parts.push(r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName);
    } else if (u.type === 'addDirectories') {
      for (const d of u.directories) parts.push(`access to ${d}`);
    }
  }
  return parts.join(', ');
}

function parseQuestions(input: Record<string, unknown>): ApprovalQuestion[] | undefined {
  if (!Array.isArray(input.questions)) return undefined;
  const qs: ApprovalQuestion[] = [];
  for (const q of input.questions as Record<string, unknown>[]) {
    if (!q || typeof q.question !== 'string' || !Array.isArray(q.options)) continue;
    qs.push({
      question: q.question,
      header: typeof q.header === 'string' ? q.header : '',
      multiSelect: q.multiSelect === true,
      options: (q.options as Record<string, unknown>[])
        .filter((o) => o && typeof o.label === 'string')
        .map((o) => ({ label: String(o.label), description: typeof o.description === 'string' ? o.description : '' })),
    });
  }
  return qs.length ? qs : undefined;
}
