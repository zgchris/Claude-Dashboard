import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelChoice, Project, RunState, ThreadDetail, ThreadSummary } from '../../shared/types';
import { api } from '../lib/api';
import { confetti, launch, rectOf } from '../lib/fx';
import { STATUS_LABEL } from '../lib/format';
import { ApprovalCard } from './ApprovalCard';
import { CloseIcon } from './Icons';
import { StatusIcon } from './StatusIcon';
import { Telemetry } from './Telemetry';
import { Transcript } from './Transcript';

interface Props {
  threadId: string | null;
  /** Set when starting a new thread in an existing project. */
  newIn: Project | null;
  /** The thread as the board currently sees it (for live status and rev). */
  summary: ThreadSummary | undefined;
  projectName?: string;
  run: RunState | undefined;
  models: ModelChoice[];
  onClose: () => void;
  onStarted: (runId: string) => void;
}

const ACTIVE = new Set(['starting', 'running', 'waiting']);

export function ThreadPanel(p: Props) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('.overlay')) p.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p]);

  if (p.newIn) {
    return (
      <aside className="panel" ref={ref} aria-label={`New thread in ${p.newIn.name}`}>
        <div className="panel-head">
          <div className="panel-top">
            <h2 className="panel-title">New thread in {p.newIn.name}</h2>
            <button type="button" className="icon-btn" onClick={p.onClose} aria-label="Close">
              <CloseIcon />
            </button>
          </div>
          <div className="panel-sub">
            <span className="mono">{p.newIn.root}</span>
          </div>
        </div>
        <div className="panel-body">
          <p className="notice" style={{ alignSelf: 'stretch', borderRadius: 10 }}>
            Claude starts in this folder with your usual settings. File edits are accepted automatically; anything else asks you first.
          </p>
        </div>
        <div className="panel-foot">
          <Composer
            models={p.models}
            placeholder="What should Claude work on?"
            action="Start thread"
            send={async (text, model) => {
              const { runId } = await api.start(p.newIn!.root, text, model);
              p.onStarted(runId);
            }}
          />
        </div>
      </aside>
    );
  }

  if (!p.threadId) return null;
  return <ThreadView key={p.threadId} {...p} threadId={p.threadId} />;
}

function ThreadView(p: Props & { threadId: string }) {
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const rev = p.summary?.rev;
  const runPhase = p.run?.phase;

  const load = useCallback(async () => {
    try {
      setDetail(await api.thread(p.threadId, showAll));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [p.threadId, showAll]);

  useEffect(() => {
    void load();
  }, [load, rev, runPhase]);

  // Keep the newest message in view, unless you scrolled up to read.
  const onScroll = () => {
    const el = body.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useLayoutEffect(() => {
    const el = body.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [detail, p.run?.partialText]);

  const t = p.summary ?? detail?.thread;
  const run = p.run ?? detail?.run;
  const running = !!run && ACTIVE.has(run.phase);
  const typing = running && run?.partialText !== undefined ? run.partialText : running && run?.phase !== 'waiting' && !detail?.approvals.length ? '' : undefined;
  const approvals = detail?.approvals ?? [];
  const [copied, setCopied] = useState(false);

  if (!t) {
    return (
      <aside className="panel" aria-label="Thread">
        <div className="panel-head">
          <div className="panel-top">
            <h2 className="panel-title">{error ? 'Could not open this thread' : 'Opening…'}</h2>
            <button type="button" className="icon-btn" onClick={p.onClose} aria-label="Close">
              <CloseIcon />
            </button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>
      </aside>
    );
  }

  const resume = `claude --resume ${t.id}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(resume);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard not available */
    }
  };

  return (
    <aside className={`panel s-${t.status}`} aria-label={`Thread: ${t.title}`}>
      <div className="panel-head">
        <div className="panel-top">
          <h2 className="panel-title">{t.title}</h2>
          <button type="button" className="icon-btn" onClick={p.onClose} aria-label="Close thread" title="Close (Esc)">
            <CloseIcon />
          </button>
        </div>
        <div className="panel-sub">
          {p.projectName && <b>{p.projectName}</b>}
          <span className="mono" title={t.cwd}>{t.cwd}</span>
          {t.gitBranch && <span className="mono">{t.gitBranch}</span>}
          <button type="button" className="btn ghost small mono" onClick={() => void copy()} title="Copy the command that opens this thread in a terminal">
            {copied ? 'Copied' : resume}
          </button>
        </div>
        <div className="panel-status">
          <span className="status-line">
            <StatusIcon status={t.status} />
            {STATUS_LABEL[t.status]}
            {t.live === 'terminal' && <span className="chip-live">open in terminal</span>}
          </span>
          <span className="row">
            {t.done ? (
              <button type="button" className="btn small" onClick={() => void api.flags(t.id, { done: false })}>Undo done</button>
            ) : (
              <button
                type="button"
                className="btn small"
                onClick={(e) => {
                  const at = rectOf(e.currentTarget);
                  void api.flags(t.id, { done: true }).then(() => confetti(at));
                }}
                disabled={running}
              >
                Mark done
              </button>
            )}
            {t.archived ? (
              <button type="button" className="btn small" onClick={() => void api.flags(t.id, { archived: false })}>Unarchive</button>
            ) : (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  void api.flags(t.id, { archived: true });
                  p.onClose();
                }}
                disabled={running}
              >
                Archive
              </button>
            )}
          </span>
        </div>
      </div>

      <div className="panel-body" ref={body} onScroll={onScroll}>
        {detail?.truncated && (
          <button type="button" className="btn ghost small" style={{ alignSelf: 'center' }} onClick={() => setShowAll(true)}>
            Show earlier messages
          </button>
        )}
        {error && <p className="notice is-error">{error}</p>}
        {detail && <Transcript items={detail.items} typing={typing} awaitingApproval={t.status === 'approval'} />}
        {!detail && !error && <p className="notice">Loading the conversation…</p>}
        {t.status === 'approval' && t.live === 'terminal' && (
          <div className="approval s-approval">
            <h3 className="approval-title">
              <StatusIcon status="approval" size={16} />
              {t.needs}
            </h3>
            <p className="approval-desc">{t.needsDetail ?? 'Answer in the terminal where this thread is open.'}</p>
          </div>
        )}
        {approvals.map((a) => (
          <ApprovalCard key={a.id} approval={a} />
        ))}
        {run?.phase === 'failed' && run.error && <p className="notice is-error">The reply failed: {run.error}</p>}
      </div>

      <div className="panel-foot">
        {running ? (
          <div className="composer-row">
            <span className="composer-hint">
              {approvals.length ? (
                'Claude is waiting for your answer above.'
              ) : (
                <>
                  <Telemetry bars={7} /> Claude is working{run?.model ? ` (${run.model})` : ''}
                </>
              )}
            </span>
            <button type="button" className="btn warn" onClick={() => void api.stop(t.id)}>
              Stop
            </button>
          </div>
        ) : t.canReply ? (
          <Composer
            models={p.models}
            placeholder={t.status === 'reply' ? 'Reply to Claude' : 'Send Claude a message'}
            action="Send"
            send={async (text, model) => {
              stick.current = true;
              await api.reply(t.id, text, model);
            }}
          />
        ) : (
          <div className="locked">
            <StatusIcon status={t.status} />
            <span>{t.lockReason ?? 'You can’t reply to this thread right now.'}</span>
          </div>
        )}
      </div>
    </aside>
  );
}

function Composer({ models, placeholder, action, send }: { models: ModelChoice[]; placeholder: string; action: string; send: (text: string, model?: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const sendBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    area.current?.focus({ preventScroll: true });
  }, []);

  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    const at = rectOf(sendBtn.current);
    try {
      await send(text, model || undefined);
      launch(at);
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // A div, not a <form>: inside a sandboxed frame (as an artifact) form submission can be blocked outright.
  return (
    <div className="composer">
      <textarea
        ref={area}
        className="textarea"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="composer-row">
        <span className="composer-hint">Enter to send, Shift+Enter for a new line</span>
        <select className="select" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model for this message">
          {models.map((m) => (
            <option key={m.value} value={m.value}>{m.label}</option>
          ))}
        </select>
        <button type="button" className="btn go" disabled={busy || !text.trim()} ref={sendBtn} onClick={() => void submit()}>
          {busy ? 'Sending…' : action}
        </button>
      </div>
    </div>
  );
}
