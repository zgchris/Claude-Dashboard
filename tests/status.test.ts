import { describe, expect, it } from 'vitest';
import { analyzeMessages, classifyUserText, finalQuestion, type SessionMessageLike } from '../server/sources/local/transcript';
import { deriveStatus, RESTING_AFTER_MS, type StatusInput } from '../server/sources/local/status';
import { TranscriptScan } from '../server/sources/local/scan';
import { alwaysUpdatesFor, describeUpdates } from '../server/sources/local/runner';
import { summarizeGroups, toolLabel } from '../server/sources/tools';

let n = 0;
const id = () => `u${++n}`;
const user = (content: unknown): SessionMessageLike => ({ type: 'user', uuid: id(), parent_tool_use_id: null, message: { role: 'user', content } });
const asst = (content: unknown[], extra: Record<string, unknown> = {}): SessionMessageLike => ({
  type: 'assistant',
  uuid: id(),
  parent_tool_use_id: null,
  message: { role: 'assistant', content, ...extra },
});
const text = (t: string) => ({ type: 'text', text: t });
const toolUse = (tid: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: tid, name, input });
const toolResult = (tid: string, content: string, is_error = false) => ({ type: 'tool_result', tool_use_id: tid, content, is_error });

const NOW = Date.parse('2026-12-09T12:00:00Z');
const base = (over: Partial<StatusInput>): StatusInput => ({
  last: { kind: 'empty' },
  lastTime: NOW - 60_000,
  lastModified: NOW - 60_000,
  now: NOW,
  live: null,
  ...over,
});

describe('analyzeMessages', () => {
  it('folds consecutive tool calls into one chip group and pairs results', () => {
    const a = analyzeMessages(
      [
        user('Fix the login bug'),
        asst([text('Looking into it.')]),
        asst([toolUse('t1', 'Read', { file_path: '/repo/src/login.ts' })]),
        user([toolResult('t1', 'file contents')]),
        asst([toolUse('t2', 'Edit', { file_path: '/repo/src/login.ts', old_string: 'a', new_string: 'b' })]),
        user([toolResult('t2', 'ok')]),
        asst([toolUse('t3', 'Bash', { command: 'npm test' })]),
        user([toolResult('t3', '1 failing', true)]),
        asst([text('Tests fail on the token check. Should I update the fixture too?')]),
      ],
      () => undefined,
      '/repo',
    );
    const kinds = a.items.map((i) => i.kind);
    expect(kinds).toEqual(['user', 'assistant', 'tools', 'assistant']);
    const tools = a.items[2]!;
    if (tools.kind !== 'tools') throw new Error('expected tools');
    expect(tools.tools.map((t) => [t.label, t.status])).toEqual([
      ['Read src/login.ts', 'ok'],
      ['Edited src/login.ts', 'ok'],
      ['Ran `npm test`', 'error'],
    ]);
    expect(tools.tools[1]!.diff).toEqual(['-a', '+b']);
    expect(a.last.kind).toBe('final');
  });

  it('marks a tool call with no result as pending', () => {
    const a = analyzeMessages([user('deploy'), asst([toolUse('t1', 'Bash', { command: 'npm run deploy' })])], () => undefined);
    expect(a.last).toMatchObject({ kind: 'tool-pending', name: 'Bash' });
  });

  it('recognises interruptions, denials and API errors', () => {
    const a = analyzeMessages(
      [
        user('go'),
        asst([toolUse('t1', 'Bash', { command: 'rm -rf build' })]),
        user([toolResult('t1', "The user doesn't want to proceed with this tool use.")]),
        user([text('[Request interrupted by user for tool use]')]),
      ],
      () => undefined,
    );
    const tools = a.items.find((i) => i.kind === 'tools');
    expect(tools && tools.kind === 'tools' && tools.tools[0]!.status).toBe('denied');
    expect(a.last.kind).toBe('interrupted');

    const errMsg = asst([text('API Error: 529 overloaded')], { model: '<synthetic>' });
    const b = analyzeMessages([user('hi'), errMsg], () => undefined);
    expect(b.last).toMatchObject({ kind: 'api-error' });
    expect(b.items[1]).toMatchObject({ kind: 'notice', tone: 'error' });
  });

  it('skips meta messages, system reminders and helper-agent messages', () => {
    const meta = user('Base directory for this skill: /x');
    const sub: SessionMessageLike = { ...asst([text('sub-agent talk')]), parent_tool_use_id: 'toolu_1' };
    const a = analyzeMessages(
      [user('real question'), meta, sub, user('<system-reminder>be nice</system-reminder>')],
      (u) => (u === meta.uuid ? { meta: true } : undefined),
    );
    expect(a.items).toHaveLength(1);
    expect(a.items[0]).toMatchObject({ kind: 'user', text: 'real question' });
  });

  it('reads slash commands as your words', () => {
    expect(classifyUserText('<command-name>/review</command-name>\n<command-args>PR 12</command-args>')).toEqual({
      kind: 'prompt',
      text: '/review PR 12',
    });
    expect(classifyUserText('<local-command-stdout>done</local-command-stdout>').kind).toBe('skip');
  });
});

describe('deriveStatus', () => {
  it('needs your reply when Claude finished, quoting its question', () => {
    const r = deriveStatus(base({ last: { kind: 'final', text: 'I updated the nav. Ship the new nav, or keep both for now?' } }));
    expect(r.status).toBe('reply');
    expect(r.needs).toBe('Claude asked you a question');
    expect(r.needsDetail).toBe('Ship the new nav, or keep both for now?');
  });

  it('fades finished threads to Resting after 3 days', () => {
    const old = NOW - RESTING_AFTER_MS - 1000;
    const r = deriveStatus(base({ last: { kind: 'final', text: 'Done.' }, lastTime: old, lastModified: old }));
    expect(r.status).toBe('resting');
  });

  it('shows Done after you mark it, until new activity', () => {
    expect(deriveStatus(base({ last: { kind: 'final', text: 'Done.' }, doneAt: NOW - 1000 })).status).toBe('done');
    expect(deriveStatus(base({ last: { kind: 'final', text: 'Done.' }, doneAt: NOW - 120_000 })).status).toBe('reply');
  });

  it('is an error when the API failed or the session died before answering', () => {
    expect(deriveStatus(base({ last: { kind: 'api-error', text: 'API Error: 500' } })).status).toBe('error');
    const stale = NOW - 10 * 60_000;
    expect(deriveStatus(base({ last: { kind: 'prompt' }, lastTime: stale, lastModified: stale })).status).toBe('error');
  });

  it('is working when a closed session changed moments ago', () => {
    expect(deriveStatus(base({ last: { kind: 'prompt' }, lastModified: NOW - 5000 })).status).toBe('working');
  });

  it('puts a dashboard approval above everything', () => {
    const r = deriveStatus(
      base({
        last: { kind: 'tool-pending', name: 'Bash', input: { command: 'npm run migrate' } },
        run: { runId: 'r', phase: 'waiting', startedAt: NOW - 5000 },
        approvals: [{ id: 'a', threadId: 't', toolName: 'Bash', title: 'Claude wants to run a command', detail: 'npm run migrate', createdAt: NOW - 3000 }],
      }),
    );
    expect(r).toMatchObject({ status: 'approval', needs: 'Claude wants to run a command', needsDetail: 'npm run migrate', since: NOW - 3000 });
  });

  it('flags a terminal session stuck on a tool call as needing approval in the terminal', () => {
    const r = deriveStatus(
      base({
        live: 'terminal',
        terminalState: 'busy',
        last: { kind: 'tool-pending', name: 'Bash', input: { command: 'git push' } },
        lastModified: NOW - 30_000,
      }),
    );
    expect(r.status).toBe('approval');
    expect(r.needs).toBe('Wants to run `git push`');
    expect(r.needsDetail).toMatch(/terminal/);
  });

  it('keeps a busy terminal session that is reading files as working', () => {
    const r = deriveStatus(
      base({ live: 'terminal', terminalState: 'busy', last: { kind: 'tool-pending', name: 'Read', input: { file_path: '/a' } }, lastModified: NOW - 30_000 }),
    );
    expect(r.status).toBe('working');
  });

  it('shows a failed dashboard reply as an error', () => {
    const r = deriveStatus(base({ last: { kind: 'prompt' }, runError: { text: 'Not logged in', t: NOW - 1000 } }));
    expect(r).toMatchObject({ status: 'error', needs: 'The reply failed', needsDetail: 'Not logged in' });
  });
});

describe('TranscriptScan', () => {
  it('collects timestamps, meta flags and timeline events and ignores junk', () => {
    const s = new TranscriptScan('/dev/null');
    const ts = new Date(Date.now() - 3600_000).toISOString();
    s.ingest(JSON.stringify({ type: 'user', uuid: 'a', timestamp: ts, message: { content: 'hello' } }));
    s.ingest(JSON.stringify({ type: 'assistant', uuid: 'b', timestamp: ts, message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't', name: 'Read', input: {} }] } }));
    s.ingest(JSON.stringify({ type: 'user', uuid: 'c', timestamp: ts, isMeta: true, message: { content: 'meta' } }));
    s.ingest(JSON.stringify({ type: 'assistant', uuid: 'd', timestamp: ts, isApiErrorMessage: true, message: { content: [{ type: 'text', text: 'API Error' }] } }));
    s.ingest('{not json');
    s.ingest(JSON.stringify({ type: 'file-history-snapshot', snapshot: {} }));
    expect(s.events.map((e) => e.kind)).toEqual(['you', 'claude', 'tool', 'error']);
    expect(s.meta.get('c')?.meta).toBe(true);
    expect(s.meta.get('d')?.apiError).toBe(true);
    expect(s.meta.get('a')?.t).toBe(Date.parse(ts));
  });
});

describe('Always allow rules', () => {
  it("uses Claude Code's own suggestion, saved to settings.local.json", () => {
    const u = alwaysUpdatesFor('Bash', { command: 'npm test -- --watch=false' }, [
      { type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }] },
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
    ]);
    expect(u).toEqual([{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }] }]);
    expect(describeUpdates(u!)).toBe('Bash(npm test *)');
  });

  it('falls back to the exact command, and offers nothing for other tools', () => {
    expect(describeUpdates(alwaysUpdatesFor('Bash', { command: 'make' })!)).toBe('Bash(make)');
    expect(alwaysUpdatesFor('WebFetch', { url: 'https://x.dev' })).toBeUndefined();
  });
});

describe('labels', () => {
  it('words tool calls plainly', () => {
    expect(toolLabel('WebFetch', { url: 'https://docs.example.com/a' }, 'ask')).toBe('open docs.example.com');
    expect(toolLabel('mcp__github__create_issue', {}, 'done')).toBe('Used github: create issue');
    expect(summarizeGroups(['edit', 'edit', 'command', 'read'])).toBe('Edited 2 files, ran 1 command, read 1 file');
  });

  it('finds the question Claude ended on', () => {
    expect(finalQuestion('All set.\n\nWant me to **open a PR**?')).toBe('Want me to open a PR?');
    expect(finalQuestion('All done. Nothing else.')).toBeUndefined();
  });
});

describe('thread titles', () => {
  it("skips the SDK's fallback to your latest message", async () => {
    const { titleOf } = await import('../server/sources/local/index');
    const info = { sessionId: 's', lastModified: 0, summary: 'ask one at a time', firstPrompt: 'Build me a dashboard' };
    expect(titleOf(info, 'ask one at a time')).toBe('Build me a dashboard');
    expect(titleOf({ ...info, summary: 'Mission control dashboard' }, 'ask one at a time')).toBe('Mission control dashboard');
    expect(titleOf({ ...info, customTitle: 'My name' }, 'ask one at a time')).toBe('My name');
  });
});
