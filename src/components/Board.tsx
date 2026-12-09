import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelChoice, Project, ThreadStatus, ThreadSummary } from '../../shared/types';
import { NEEDS_YOU, STATUS_LABEL, TIMER_LABEL, ago, quietSince, timerSpoken, timerText } from '../lib/format';
import { api } from '../lib/api';
import { launch, rectOf } from '../lib/fx';
import { Segment } from './Segment';
import { InlineCode } from './InlineCode';
import { StatusIcon } from './StatusIcon';
import { Telemetry } from './Telemetry';
import { Caret, PlusIcon } from './Icons';

interface BoardProps {
  projects: Project[];
  filter: ThreadStatus | null;
  selected: string | null;
  fresh: Set<string>;
  now: number;
  models: ModelChoice[];
  onOpen: (threadId: string) => void;
  onStarted: (runId: string) => void;
  onNewThread: (project: Project) => void;
}

const QUIET = new Set<ThreadStatus>(['resting']);

/** Looks like a shell command (shown in a code box) rather than a sentence. */
function looksLikeCommand(s: string): boolean {
  return !/[.?!]$/.test(s.trim()) && !/\s{2,}/.test(s) && /^[\w./~$"'-]/.test(s) && s.length < 160 && !/^(The|It|I|Claude|Answer|Probably|Open)\b/.test(s);
}

/**
 * When consoles change order (say one starts needing you and moves to the
 * front), each glides from its old spot to its new one instead of jumping.
 */
function useGlide() {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const origin = box.getBoundingClientRect();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, { x: number; y: number }>();
    box.querySelectorAll<HTMLElement>('[data-glide]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const pos = { x: r.left - origin.left, y: r.top - origin.top };
      next.set(el.dataset.glide!, pos);
      const was = last.current.get(el.dataset.glide!);
      // Only glide on reorders, not while the board is resizing (e.g. the thread panel opening).
      const sameWidth = box.dataset.w === String(origin.width);
      if (!still && was && sameWidth && (Math.abs(was.x - pos.x) > 2 || Math.abs(was.y - pos.y) > 2)) {
        el.animate([{ transform: `translate(${was.x - pos.x}px, ${was.y - pos.y}px)` }, { transform: 'none' }], {
          duration: 520,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        });
      }
    });
    box.dataset.w = String(origin.width);
    last.current = next;
  });
  return ref;
}

export function Board(p: BoardProps) {
  const [showArchived, setShowArchived] = useState(false);
  const glide = useGlide();
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setBooting(false), 2600);
    return () => clearTimeout(id);
  }, []);
  const live: Project[] = [];
  const resting: { project: Project; thread: ThreadSummary }[] = [];
  const archived: { project: Project; thread: ThreadSummary }[] = [];
  for (const project of p.projects) {
    const visible = project.threads.filter((t) => !t.archived);
    for (const t of project.threads) if (t.archived) archived.push({ project, thread: t });
    if (!visible.length) continue;
    if (visible.every((t) => QUIET.has(t.status))) {
      for (const t of visible) resting.push({ project, thread: t });
    } else {
      live.push(project);
    }
  }

  if (!p.projects.length) {
    return (
      <>
        <section className="empty">
          <h2>No Claude Code threads yet</h2>
          <p>
            Threads appear here as soon as you use Claude Code on this computer, in a terminal or in the desktop app. You can also start one in
            any folder below.
          </p>
        </section>
        <div className="consoles">
          <NewProject models={p.models} onStarted={p.onStarted} />
        </div>
      </>
    );
  }

  return (
    <>
      <section aria-labelledby="consoles-title">
        <div className="section-head">
          <h2 id="consoles-title">Consoles</h2>
          <p>{p.filter ? `Showing projects with threads that are ${STATUS_LABEL[p.filter].toLowerCase()}` : 'Most urgent first'}</p>
        </div>
        <div className={`consoles${booting ? ' is-booting' : ''}`} ref={glide}>
          {live.map((project, i) => (
            <Console key={project.id} {...p} project={project} index={i} />
          ))}
          <NewProject models={p.models} onStarted={p.onStarted} />
        </div>
      </section>

      {resting.length > 0 && (
        <section className="shelf" aria-labelledby="resting-title">
          <div className="section-head">
            <h2 id="resting-title">Resting</h2>
            <p>Finished and quiet for 3 days or more</p>
          </div>
          <div className="shelf-items">
            {resting.map(({ project, thread }) => (
              <button key={thread.id} type="button" className="shelf-item s-resting" onClick={() => p.onOpen(thread.id)}>
                <StatusIcon status="resting" />
                <b>{project.name}</b>
                <span className="t">{thread.title}</span>
                <span className="muted">{quietSince(thread.lastActivity)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {archived.length > 0 && (
        <section className="shelf">
          <button type="button" className="disclosure" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            <Caret /> Archived ({archived.length})
          </button>
          {showArchived && (
            <div className="shelf-items">
              {archived.map(({ project, thread }) => (
                <span key={thread.id} className="shelf-item">
                  <button type="button" className="btn ghost small" onClick={() => p.onOpen(thread.id)}>
                    <b>{project.name}</b>&nbsp;<span className="t">{thread.title}</span>
                  </button>
                  <button type="button" className="btn small" onClick={() => void api.flags(thread.id, { archived: false })}>
                    Unarchive
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

/** Flashes a console for a moment when its status changes. */
function useChanged(status: ThreadStatus) {
  const prev = useRef(status);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (prev.current === status) return;
    prev.current = status;
    setChanged(true);
    const id = setTimeout(() => setChanged(false), 1400);
    return () => clearTimeout(id);
  }, [status]);
  return changed;
}

function Console(p: BoardProps & { project: Project; index: number }) {
  const { project, now } = p;
  const threads = project.threads.filter((t) => !t.archived);
  const top = threads[0]!;
  const status = top.status;
  const changed = useChanged(status);
  const dim = p.filter !== null && !threads.some((t) => t.status === p.filter);
  const selected = threads.some((t) => t.id === p.selected);
  const fresh = threads.some((t) => p.fresh.has(t.id));
  const elapsed = now - top.since;
  const showTimer = status !== 'resting' && status !== 'done';
  const command = top.needsDetail && looksLikeCommand(top.needsDetail);
  const quoted = top.needsDetail && !command && /\?$/.test(top.needsDetail);
  return (
    <article
      className={`console s-${status}${dim ? ' is-dim' : ''}${selected ? ' is-selected' : ''}${fresh ? ' is-fresh' : ''}${changed ? ' is-changed' : ''}`}
      style={{ ['--n' as string]: p.index }}
      data-glide={project.id}
      aria-label={`${project.name}: ${STATUS_LABEL[status]}`}
    >
      <button type="button" className="console-main" onClick={() => p.onOpen(top.id)} aria-label={`Open ${project.name}'s most urgent thread: ${top.title}`}>
        <div className="console-head">
          <span className="pilot" aria-hidden />
          <h3 className="console-name">{project.name}</h3>
          {top.gitBranch && <span className="console-branch mono" title={top.gitBranch}>{top.gitBranch}</span>}
        </div>
        <div className="status-line">
          <StatusIcon status={status} />
          {STATUS_LABEL[status]}
          {status === 'working' && <Telemetry />}
          {top.live === 'terminal' && <span className="chip-live">in terminal</span>}
        </div>
        <p className="needs">
          <InlineCode text={top.needs} />
        </p>
        {top.needsDetail && (
          <p className={`needs-detail${command ? ' is-command' : ''}`}>{quoted ? `“${top.needsDetail}”` : top.needsDetail}</p>
        )}
        {showTimer && (
          <div className="timer">
            <span className="timer-label">{TIMER_LABEL[status]}</span>
            <Segment text={timerText(elapsed)} size={24} label={timerSpoken(elapsed)} scramble={650 + p.index * 90} />
          </div>
        )}
      </button>
      {threads.length > 1 || NEEDS_YOU.has(status) || status === 'working' || status === 'done' ? (
        <ul className="threads" aria-label={`${project.name} threads`}>
          {threads.map((t) => (
            <li key={t.id}>
              <button type="button" className={`thread-row s-${t.status}${t.id === p.selected ? ' is-selected' : ''}`} onClick={() => p.onOpen(t.id)}>
                <StatusIcon status={t.status} />
                <span className="thread-title" title={t.title}>{t.title}</span>
                <span className="thread-meta">
                  <span className="sr-only">{STATUS_LABEL[t.status]},</span>
                  {t.pendingApprovals > 0 && (
                    <span className="chip-live">
                      {t.pendingApprovals} approval{t.pendingApprovals === 1 ? '' : 's'}
                    </span>
                  )}
                  {ago(t.lastActivity, now)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="console-actions">
        <button type="button" className="btn ghost small" onClick={() => p.onNewThread(project)}>
          <PlusIcon /> New thread
        </button>
      </div>
    </article>
  );
}

function NewProject({ models, onStarted }: { models: ModelChoice[]; onStarted: (runId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [cwd, setCwd] = useState('');
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startBtn = useRef<HTMLButtonElement>(null);

  if (!open) {
    return (
      <div className="newproject">
        <h3>Start a project</h3>
        <p>Start a thread in a folder that isn’t on the board yet.</p>
        <div>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            <PlusIcon /> Choose a folder
          </button>
        </div>
      </div>
    );
  }

  const submit = async () => {
    if (busy || !cwd.trim() || !text.trim()) return;
    const button = rectOf(startBtn.current);
    setBusy(true);
    setError(null);
    try {
      const { runId } = await api.start(cwd, text, model || undefined);
      launch(button);
      onStarted(runId);
      setOpen(false);
      setCwd('');
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="newproject newproject-open" role="group" aria-label="Start a project">
      <h3>Start a project</h3>
      <label className="field">
        Folder path
        <input
          className="input mono"
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
          placeholder="C:\Users\you\code\my-app"
          autoFocus
          spellCheck={false}
          onKeyDown={(e) => e.key === 'Enter' && void submit()}
        />
      </label>
      <label className="field">
        First message to Claude
        <textarea
          className="textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What should Claude work on?"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row end">
        <select className="select" style={{ width: 'auto', marginRight: 'auto' }} value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model">
          {models.map((m) => (
            <option key={m.value} value={m.value}>{m.label}</option>
          ))}
        </select>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" ref={startBtn} className="btn go" disabled={busy || !cwd.trim() || !text.trim()} onClick={() => void submit()}>
          {busy ? 'Starting…' : 'Start thread'}
        </button>
      </div>
    </div>
  );
}
