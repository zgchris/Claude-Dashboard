import type { EventEmitter } from 'node:events';
import type { Board, DecisionBody, ThreadDetail, ThreadSummary } from '../../shared/types';

/**
 * A place threads come from. The dashboard has two today: your real Claude
 * Code sessions (LocalSource) and a made-up demo (DemoSource). A cloud source
 * would implement this same interface.
 *
 * Events:
 *  - 'board'       (board: Board)                    the board changed
 *  - 'run'         (threadId: string, run: RunState) a dashboard run streamed or changed phase
 *  - 'run-started' (runId: string, threadId: string) a run learned its thread id (new threads)
 */
export interface Source extends EventEmitter {
  readonly mode: 'live' | 'demo';
  start(): Promise<void>;
  stop(): Promise<void>;
  board(): Board;
  thread(id: string, opts?: { all?: boolean }): Promise<ThreadDetail | null>;
  reply(threadId: string, text: string, model?: string): Promise<{ runId: string }>;
  startThread(cwd: string, text: string, model?: string): Promise<{ runId: string }>;
  stopRun(threadId: string): Promise<void>;
  decide(approvalId: string, body: DecisionBody): Promise<void>;
  setFlags(threadId: string, flags: { done?: boolean; archived?: boolean }): Promise<void>;
  search(query: string): Promise<ThreadSummary[]>;
}

/** An error whose message is safe and useful to show in the page. */
export class UserError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
