import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Project, ThreadStatus } from '../shared/types';
import { api } from './lib/api';
import { useMission } from './lib/useMission';
import { Board } from './components/Board';
import { FrontWall, type Range } from './components/FrontWall';
import { Login } from './components/Login';
import { Search } from './components/Search';
import { ThreadPanel } from './components/ThreadPanel';
import { TopBar } from './components/TopBar';

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function App() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [newIn, setNewIn] = useState<Project | null>(null);
  const [filter, setFilter] = useState<ThreadStatus | null>(null);
  const [range, setRange] = useState<Range>('24h');
  const [searching, setSearching] = useState(false);
  const open = useCallback((id: string) => {
    setNewIn(null);
    setOpenId(id);
  }, []);
  const m = useMission(open);
  const now = useNow();

  // "/" opens search from anywhere outside a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const projects = useMemo(() => m.board?.projects ?? [], [m.board]);
  const threads = useMemo(() => projects.flatMap((p) => p.threads), [projects]);

  const counts = useMemo(() => {
    const c: Record<ThreadStatus, number> = { approval: 0, reply: 0, error: 0, working: 0, done: 0, resting: 0 };
    for (const t of threads) if (!t.archived) c[t.status] += 1;
    return c;
  }, [threads]);

  const blinking = useMemo(() => new Set(threads.filter((t) => m.fresh.has(t.id)).map((t) => t.status)), [threads, m.fresh]);

  const summary = openId ? threads.find((t) => t.id === openId) : undefined;
  const projectName = summary ? projects.find((p) => p.id === summary.projectId)?.name : undefined;

  const onStarted = useCallback(
    (runId: string) => {
      setNewIn(null);
      m.whenStarted(runId, (threadId) => open(threadId));
    },
    [m, open],
  );

  if (m.metaError && !m.meta) {
    return (
      <main className="login">
        <div className="empty">
          <h2>Can’t reach the dashboard server</h2>
          <p>{m.metaError}</p>
          <p>Check that the terminal running <code>npm start</code> is still open, then reload this page.</p>
        </div>
      </main>
    );
  }
  if (!m.meta) return null;
  if (m.meta.authRequired) return <Login onDone={() => void m.loadMeta()} />;

  const panelOpen = !!openId || !!newIn;

  return (
    <div className={`app${panelOpen ? ' panel-open' : ''}`}>
      <TopBar
        counts={counts}
        filter={filter}
        onFilter={setFilter}
        blinking={blinking}
        prefs={m.prefs}
        setPref={m.setPref}
        onSearch={() => setSearching(true)}
        demo={m.meta.mode === 'demo'}
        connected={m.connected}
        network={m.meta.network}
        onLogout={async () => {
          await api.logout();
          await m.loadMeta();
        }}
      />
      <main className="deck">
        {m.board && !m.board.liveDetection && (
          <p className="notice" style={{ alignSelf: 'flex-start' }}>
            Can’t tell which threads are open in a terminal: the <code>claude</code> command wasn’t found or is too old. Replies still work; update Claude
            Code to turn this on.
          </p>
        )}
        <FrontWall projects={projects} range={range} onRange={setRange} filter={filter} now={now} onOpenProject={(p) => {
          const t = p.threads.find((x) => !x.archived) ?? p.threads[0];
          if (t) open(t.id);
        }} />
        {m.board ? (
          <Board
            projects={projects}
            filter={filter}
            selected={openId}
            fresh={m.fresh}
            now={now}
            models={m.meta.models}
            onOpen={open}
            onStarted={onStarted}
            onNewThread={(p) => {
              setOpenId(null);
              setNewIn(p);
            }}
          />
        ) : (
          <p className="notice">Reading your threads…</p>
        )}
      </main>
      {panelOpen && (
        <ThreadPanel
          threadId={openId}
          newIn={newIn}
          summary={summary}
          projectName={projectName}
          run={openId ? m.runs[openId] : undefined}
          models={m.meta.models}
          onClose={() => {
            setOpenId(null);
            setNewIn(null);
          }}
          onStarted={onStarted}
        />
      )}
      {searching && <Search projects={projects} onOpen={open} onClose={() => setSearching(false)} />}
    </div>
  );
}
