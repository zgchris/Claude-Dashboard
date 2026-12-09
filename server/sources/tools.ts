import path from 'node:path';
import type { ToolGroup } from '../../shared/types';

type Input = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** First line of a command, trimmed to a readable length. */
export function shortCommand(cmd: string, max = 80): string {
  const first = cmd.trim().split('\n')[0] ?? '';
  const more = cmd.trim().includes('\n') ? ' …' : '';
  return first.length > max ? `${first.slice(0, max - 1)}…${more}` : first + more;
}

/** A path relative to the thread's folder when it lives inside it. */
export function displayPath(p: string, cwd?: string): string {
  if (cwd) {
    const rel = path.relative(cwd, p);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return p;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function toolGroup(name: string): ToolGroup {
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return 'edit';
    case 'Bash':
    case 'PowerShell':
    case 'BashOutput':
    case 'KillShell':
    case 'Monitor':
      return 'command';
    case 'Read':
    case 'NotebookRead':
      return 'read';
    case 'Glob':
    case 'Grep':
    case 'LS':
    case 'ToolSearch':
      return 'search';
    case 'WebFetch':
    case 'WebSearch':
      return 'web';
    case 'Task':
    case 'Agent':
    case 'SendMessage':
      return 'agent';
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'TaskGet':
    case 'ExitPlanMode':
    case 'EnterPlanMode':
      return 'plan';
    default:
      return 'other';
  }
}

function mcpLabel(name: string): string | undefined {
  if (!name.startsWith('mcp__')) return undefined;
  const [, server, ...rest] = name.split('__');
  return `${server ?? 'MCP'}: ${rest.join('__').replace(/_/g, ' ')}`;
}

/**
 * Label a tool call.
 * phase 'done' gives past tense ("Ran `npm test`"),
 * 'doing' gives present ("Running `npm test`"),
 * 'ask' gives the request ("run `npm test`"), used after "Wants to".
 */
export function toolLabel(name: string, input: Input, phase: 'done' | 'doing' | 'ask', cwd?: string): string {
  const t = (done: string, doing: string, ask: string) => (phase === 'done' ? done : phase === 'doing' ? doing : ask);
  const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
  const shown = file ? displayPath(file, cwd) : 'a file';
  switch (name) {
    case 'Bash':
    case 'PowerShell': {
      const cmd = str(input.command);
      const c = cmd ? `\`${shortCommand(cmd, 60)}\`` : 'a command';
      return t(`Ran ${c}`, `Running ${c}`, `run ${c}`);
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return t(`Edited ${shown}`, `Editing ${shown}`, `edit ${shown}`);
    case 'Write':
      return t(`Wrote ${shown}`, `Writing ${shown}`, `write ${shown}`);
    case 'Read':
    case 'NotebookRead':
      return t(`Read ${shown}`, `Reading ${shown}`, `read ${shown}`);
    case 'Glob': {
      const p = str(input.pattern) ?? 'files';
      return t(`Listed ${p}`, `Listing ${p}`, `list ${p}`);
    }
    case 'Grep': {
      const p = str(input.pattern);
      const q = p ? `“${p.length > 40 ? `${p.slice(0, 39)}…` : p}”` : 'the code';
      return t(`Searched for ${q}`, `Searching for ${q}`, `search for ${q}`);
    }
    case 'WebFetch': {
      const u = str(input.url);
      const h = u ? hostOf(u) : 'a web page';
      return t(`Opened ${h}`, `Opening ${h}`, `open ${h}`);
    }
    case 'WebSearch': {
      const q = str(input.query);
      const s = q ? `“${q.length > 50 ? `${q.slice(0, 49)}…` : q}”` : 'the web';
      return t(`Searched the web for ${s}`, `Searching the web for ${s}`, `search the web for ${s}`);
    }
    case 'Task':
    case 'Agent': {
      const d = str(input.description) ?? 'a helper';
      return t(`Delegated: ${d}`, `Delegating: ${d}`, `delegate: ${d}`);
    }
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return t('Updated the task list', 'Updating the task list', 'update the task list');
    case 'ExitPlanMode':
      return t('Proposed a plan', 'Proposing a plan', 'go ahead with its plan');
    case 'AskUserQuestion':
      return t('Asked you a question', 'Asking you a question', 'ask you a question');
    case 'Skill': {
      const s = str(input.skill) ?? str(input.command) ?? 'a skill';
      return t(`Used the ${s} skill`, `Using the ${s} skill`, `use the ${s} skill`);
    }
    default: {
      const m = mcpLabel(name) ?? name;
      return t(`Used ${m}`, `Using ${m}`, `use ${m}`);
    }
  }
}

/** The exact thing a tool call acts on: command, URL, path or query. */
export function toolDetail(name: string, input: Input): string | undefined {
  if (name === 'Bash' || name === 'PowerShell') return str(input.command);
  return (
    str(input.url) ??
    str(input.file_path) ??
    str(input.notebook_path) ??
    str(input.query) ??
    str(input.pattern) ??
    str(input.description) ??
    str(input.prompt)?.slice(0, 400)
  );
}

const MAX_DIFF_LINES = 60;

function toLines(s: string): string[] {
  return s.replace(/\r\n/g, '\n').split('\n');
}

/** Simple before/after lines for edit-like tools. */
export function toolDiff(name: string, input: Input): string[] | undefined {
  const out: string[] = [];
  const pushPair = (oldS: string, newS: string) => {
    for (const l of toLines(oldS)) out.push(`-${l}`);
    for (const l of toLines(newS)) out.push(`+${l}`);
  };
  if (name === 'Edit') {
    const o = typeof input.old_string === 'string' ? input.old_string : '';
    const n = typeof input.new_string === 'string' ? input.new_string : '';
    pushPair(o, n);
  } else if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    for (const e of input.edits as Input[]) {
      if (out.length) out.push(' ⋯');
      pushPair(String(e.old_string ?? ''), String(e.new_string ?? ''));
    }
  } else if (name === 'Write' && typeof input.content === 'string') {
    for (const l of toLines(input.content)) out.push(`+${l}`);
  } else {
    return undefined;
  }
  if (out.length > MAX_DIFF_LINES) {
    const extra = out.length - MAX_DIFF_LINES;
    return [...out.slice(0, MAX_DIFF_LINES), ` … ${extra} more line${extra === 1 ? '' : 's'}`];
  }
  return out;
}

/** "Edited 3 files, ran 2 commands" for a folded chip. */
export function summarizeGroups(groups: ToolGroup[]): string {
  const counts = new Map<ToolGroup, number>();
  for (const g of groups) counts.set(g, (counts.get(g) ?? 0) + 1);
  const phrase: Record<ToolGroup, (n: number) => string> = {
    edit: (n) => `edited ${n} file${n === 1 ? '' : 's'}`,
    command: (n) => `ran ${n} command${n === 1 ? '' : 's'}`,
    read: (n) => `read ${n} file${n === 1 ? '' : 's'}`,
    search: (n) => `searched ${n} time${n === 1 ? '' : 's'}`,
    web: (n) => `used the web ${n} time${n === 1 ? '' : 's'}`,
    agent: (n) => `delegated ${n} task${n === 1 ? '' : 's'}`,
    plan: () => 'updated the plan',
    other: (n) => `used ${n} other tool${n === 1 ? '' : 's'}`,
  };
  const order: ToolGroup[] = ['edit', 'command', 'web', 'agent', 'search', 'read', 'plan', 'other'];
  const parts = order.filter((g) => counts.has(g)).map((g) => phrase[g](counts.get(g)!));
  const s = parts.join(', ');
  return s ? s[0]!.toUpperCase() + s.slice(1) : 'Used tools';
}
