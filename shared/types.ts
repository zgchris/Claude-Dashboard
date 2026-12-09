// Types shared by the server and the page. Everything the page shows comes
// through these shapes, whatever source (real sessions or the demo) made it.

/** One status per thread: the most urgent that applies. */
export type ThreadStatus = 'approval' | 'reply' | 'error' | 'working' | 'resting' | 'done';

/** Most urgent first. Used for sorting and for a project's overall status. */
export const STATUS_ORDER: ThreadStatus[] = ['approval', 'reply', 'error', 'working', 'done', 'resting'];

/** Where a thread is running right now, if anywhere. */
export type LiveWhere = 'terminal' | 'dashboard' | null;

/** One mark on the front-wall timeline. */
export interface TimelineEvent {
  /** Milliseconds since epoch. */
  t: number;
  kind: 'you' | 'claude' | 'tool' | 'error';
}

export interface ThreadSummary {
  id: string;
  projectId: string;
  title: string;
  cwd: string;
  gitBranch?: string;
  status: ThreadStatus;
  /** One plain sentence: what the thread needs from you, or what it is doing. */
  needs: string;
  /** Optional exact detail for `needs`, such as a command or a quoted question. */
  needsDetail?: string;
  /** When the current status began, for the "waiting for" timer. */
  since: number;
  lastActivity: number;
  createdAt?: number;
  /** Activity over the last 7 days, oldest first. */
  events: TimelineEvent[];
  live: LiveWhere;
  canReply: boolean;
  /** Why the reply box is locked, when it is. */
  lockReason?: string;
  done: boolean;
  archived: boolean;
  /** Changes whenever anything about the thread changes. */
  rev: string;
  pendingApprovals: number;
}

export interface Project {
  id: string;
  name: string;
  root: string;
  status: ThreadStatus;
  threads: ThreadSummary[];
}

export interface Board {
  mode: 'live' | 'demo';
  generatedAt: number;
  projects: Project[];
  /** False when `claude agents --json` is unavailable, so open-in-terminal detection is off. */
  liveDetection: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Short past-tense label, e.g. "Ran `npm test`" or "Edited App.tsx". */
  label: string;
  /** Group for the folded chip summary, e.g. "edit", "command". */
  group: ToolGroup;
  status: 'ok' | 'error' | 'pending' | 'denied';
  /** What was asked: a command, a URL, a path. */
  detail?: string;
  /** Diff lines for edits: each starts with "+", "-" or " ". */
  diff?: string[];
  /** Tool output, trimmed. */
  output?: string;
}

export type ToolGroup = 'edit' | 'command' | 'read' | 'search' | 'web' | 'agent' | 'plan' | 'other';

export type TranscriptItem =
  | { kind: 'user'; id: string; text: string; t?: number }
  | { kind: 'assistant'; id: string; text: string; t?: number }
  | { kind: 'tools'; id: string; tools: ToolCall[]; t?: number }
  | { kind: 'notice'; id: string; text: string; tone: 'info' | 'error'; t?: number };

export interface Approval {
  id: string;
  threadId: string;
  toolName: string;
  /** Plain sentence, e.g. "Claude wants to run a command". */
  title: string;
  description?: string;
  /** The exact command, URL or path. */
  detail?: string;
  diff?: string[];
  /** The rule "Always allow" would save, e.g. "Bash(npm test *)". Absent when not offered. */
  alwaysRule?: string;
  /** Present when Claude is asking you multiple-choice questions instead of asking to use a tool. */
  questions?: ApprovalQuestion[];
  createdAt: number;
}

export interface ApprovalQuestion {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
}

export type RunPhase = 'starting' | 'running' | 'waiting' | 'finished' | 'failed' | 'stopped';

export interface RunState {
  runId: string;
  phase: RunPhase;
  /** Text Claude is typing right now. */
  partialText?: string;
  error?: string;
  model?: string;
  startedAt: number;
}

export interface ThreadDetail {
  thread: ThreadSummary;
  items: TranscriptItem[];
  /** True when earlier items were left out; ask again with all=1 for everything. */
  truncated: boolean;
  approvals: Approval[];
  run?: RunState;
}

export interface ModelChoice {
  value: string;
  label: string;
}

export interface Meta {
  mode: 'live' | 'demo';
  network: boolean;
  authRequired: boolean;
  models: ModelChoice[];
  version: string;
}

/** Server-sent events on /api/events. */
export type ServerEvent =
  | { type: 'board'; board: Board }
  | { type: 'run'; threadId: string; run: RunState }
  | { type: 'run-started'; runId: string; threadId: string };

/** 'answer' replies to multiple-choice questions, with answers keyed by question text. */
export type ApprovalDecision = 'allow' | 'always' | 'deny' | 'answer';

export interface DecisionBody {
  decision: ApprovalDecision;
  /** For deny: what Claude should do instead. */
  note?: string;
  /** For answer: question text to chosen label(s), comma-separated for multi-select. */
  answers?: Record<string, string>;
}
