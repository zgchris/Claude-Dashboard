import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake Claude: streams some text, asks permission for one tool, then finishes.
const calls: { options: Record<string, any>; decision?: any }[] = [];
let script: 'tool' | 'question' | 'fail' = 'tool';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { prompt: string; options: Record<string, any> }) => {
    const call: { options: Record<string, any>; decision?: any } = { options };
    calls.push(call);
    async function* gen() {
      yield { type: 'system', subtype: 'init', session_id: options.resume ?? 'new-session-id', model: 'claude-test' };
      yield { type: 'stream_event', event: { type: 'message_start' } };
      yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Let me ' } } };
      if (script === 'fail') throw new Error('Not logged in');
      const signal = new AbortController().signal;
      if (script === 'tool') {
        call.decision = await options.canUseTool('Bash', { command: 'npm test -- --watch=false' }, {
          signal,
          title: 'Claude wants to run npm test',
          suggestions: [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }] }],
        });
      } else {
        call.decision = await options.canUseTool(
          'AskUserQuestion',
          { questions: [{ question: 'Which style?', header: 'Style', multiSelect: false, options: [{ label: 'Retro', description: '' }, { label: 'Modern', description: '' }] }] },
          { signal },
        );
      }
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'Done' }] } };
      yield { type: 'result', subtype: 'success', is_error: false };
    }
    const g = gen() as AsyncGenerator<any> & { interrupt: () => Promise<void> };
    g.interrupt = async () => {};
    return g;
  },
}));

const { Runner } = await import('../server/sources/local/runner');

const tick = () => new Promise((r) => setTimeout(r, 20));

async function waitFor<T>(fn: () => T | undefined, ms = 1000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await tick();
  }
}

describe('Runner', () => {
  beforeEach(() => {
    calls.length = 0;
    script = 'tool';
  });

  it('resumes the thread with edits auto-accepted and your settings loaded', async () => {
    const r = new Runner();
    r.start({ threadId: 'thread-1', cwd: '/repo', prompt: 'go' });
    await waitFor(() => r.approvalsFor('thread-1')[0]);
    const o = calls[0]!.options;
    expect(o.resume).toBe('thread-1');
    expect(o.cwd).toBe('/repo');
    expect(o.permissionMode).toBe('acceptEdits');
    expect(o.settingSources).toEqual(['user', 'project', 'local']);
    expect(o.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
  });

  it('turns a tool request into an approval card and saves the suggested rule on Always allow', async () => {
    const r = new Runner();
    r.start({ threadId: 'thread-1', cwd: '/repo', prompt: 'go' });
    const a = await waitFor(() => r.approvalsFor('thread-1')[0]);
    expect(a.title).toBe('Claude wants to run npm test');
    expect(a.detail).toBe('npm test -- --watch=false');
    expect(a.alwaysRule).toBe('Bash(npm test *)');
    expect(r.stateFor('thread-1')?.phase).toBe('waiting');

    r.decide(a.id, { decision: 'always' });
    await waitFor(() => calls[0]!.decision);
    expect(calls[0]!.decision).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'npm test -- --watch=false' },
      updatedPermissions: [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }] }],
    });
    await waitFor(() => (r.stateFor('thread-1')?.phase === 'finished' ? true : undefined));
  });

  it('passes your note to Claude when you deny', async () => {
    const r = new Runner();
    r.start({ threadId: 't2', cwd: '/repo', prompt: 'go' });
    const a = await waitFor(() => r.approvalsFor('t2')[0]);
    r.decide(a.id, { decision: 'deny', note: 'run the unit tests only' });
    await waitFor(() => calls[0]!.decision);
    expect(calls[0]!.decision).toEqual({ behavior: 'deny', message: 'The user denied this from the dashboard and said: run the unit tests only' });
  });

  it('shows multiple-choice questions and sends your answers back', async () => {
    script = 'question';
    const r = new Runner();
    r.start({ threadId: 't3', cwd: '/repo', prompt: 'go' });
    const a = await waitFor(() => r.approvalsFor('t3')[0]);
    expect(a.questions?.[0]?.options.map((o) => o.label)).toEqual(['Retro', 'Modern']);
    expect(a.alwaysRule).toBeUndefined();
    r.decide(a.id, { decision: 'answer', answers: { 'Which style?': 'Retro' } });
    await waitFor(() => calls[0]!.decision);
    expect(calls[0]!.decision.updatedInput.answers).toEqual({ 'Which style?': 'Retro' });
  });

  it('learns a new thread id from the init message', async () => {
    const r = new Runner();
    const started = new Promise<[string, string]>((res) => r.once('run-started', (runId, threadId) => res([runId, threadId])));
    const runId = r.start({ cwd: '/repo', prompt: 'hello' });
    const [gotRun, threadId] = await started;
    expect(gotRun).toBe(runId);
    expect(threadId).toBe('new-session-id');
  });

  it('records a failed run as the thread error', async () => {
    script = 'fail';
    const r = new Runner();
    r.start({ threadId: 't4', cwd: '/repo', prompt: 'go' });
    await waitFor(() => r.errors.get('t4'));
    expect(r.errors.get('t4')?.text).toBe('Not logged in');
    expect(r.stateFor('t4')?.phase).toBe('failed');
  });

  it('stops a run and denies what was waiting', async () => {
    const r = new Runner();
    r.start({ threadId: 't5', cwd: '/repo', prompt: 'go' });
    await waitFor(() => r.approvalsFor('t5')[0]);
    await r.stop('t5');
    await waitFor(() => calls[0]!.decision);
    expect(calls[0]!.decision.behavior).toBe('deny');
    expect(r.stateFor('t5')?.phase).toBe('stopped');
    expect(() => r.start({ threadId: 't6', cwd: '/repo', prompt: 'x' })).not.toThrow();
  });

  it('refuses a second run on a busy thread', async () => {
    const r = new Runner();
    r.start({ threadId: 't7', cwd: '/repo', prompt: 'go' });
    await waitFor(() => r.approvalsFor('t7')[0]);
    expect(() => r.start({ threadId: 't7', cwd: '/repo', prompt: 'again' })).toThrow(/already working/);
  });
});
