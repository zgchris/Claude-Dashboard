import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board, Meta, RunState, ServerEvent, ThreadStatus, ThreadSummary } from '../../shared/types';
import { api } from './api';
import { standaloneTransport } from './standalone';
import { askNotificationPermission, chime, notify, setTitleCount } from './alerts';
import { NEEDS_YOU, STATUS_LABEL } from './format';

export type Theme = 'dark' | 'daylight';

function stored<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

export interface Prefs {
  theme: Theme;
  sound: boolean;
  notifications: boolean;
}

/**
 * The page's live state: the board (pushed by the server), streaming runs,
 * your preferences, and the alerts that fire when a thread starts needing you.
 */
export function useMission(onOpenThread: (id: string) => void) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [connected, setConnected] = useState(false);
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [prefs, setPrefs] = useState<Prefs>(() => ({
    // As an artifact, start in whichever theme the Claude app is showing.
    theme: stored<Theme>('mc.theme', __STANDALONE__ && document.documentElement.dataset.theme === 'light' ? 'daylight' : 'dark'),
    sound: stored<string>('mc.sound', 'on') === 'on',
    notifications: stored<string>('mc.notifications', 'off') === 'on',
  }));
  /** Threads that just started needing you, so their lamps can blink. */
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const startedRuns = useRef(new Map<string, (threadId: string) => void>());
  const seen = useRef<Map<string, ThreadStatus> | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const openRef = useRef(onOpenThread);
  openRef.current = onOpenThread;

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme === 'daylight' ? 'light' : 'dark';
  }, [prefs.theme]);

  const loadMeta = useCallback(async () => {
    try {
      setMeta(await api.meta());
      setMetaError(null);
    } catch (e) {
      setMetaError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  // Alerts: compare each new board with what we had.
  const onBoard = useCallback((b: Board) => {
    setBoard(b);
    const now = new Map<string, ThreadStatus>();
    const all: ThreadSummary[] = b.projects.flatMap((p) => p.threads).filter((t) => !t.archived);
    for (const t of all) now.set(t.id, t.status);
    setTitleCount(all.filter((t) => NEEDS_YOU.has(t.status)).length);
    const before = seen.current;
    seen.current = now;
    if (!before) return; // first load: no alerts
    const newly = all.filter((t) => NEEDS_YOU.has(t.status) && before.get(t.id) !== t.status);
    if (!newly.length) return;
    setFresh((f) => new Set([...f, ...newly.map((t) => t.id)]));
    setTimeout(() => setFresh((f) => new Set([...f].filter((id) => !newly.some((t) => t.id === id)))), 4000);
    if (prefsRef.current.sound) chime();
    if (prefsRef.current.notifications) {
      for (const t of newly.slice(0, 3)) {
        const project = b.projects.find((p) => p.id === t.projectId)?.name ?? '';
        notify(`${project}: ${STATUS_LABEL[t.status]}`, t.needsDetail ? `${t.needs}: ${t.needsDetail}` : t.needs, () => openRef.current(t.id));
      }
    }
  }, []);

  // The live connection.
  useEffect(() => {
    if (!meta || meta.authRequired) return;
    const handle = (ev: ServerEvent) => {
      if (ev.type === 'board') onBoard(ev.board);
      else if (ev.type === 'run') setRuns((r) => ({ ...r, [ev.threadId]: ev.run }));
      else if (ev.type === 'run-started') {
        const cb = startedRuns.current.get(ev.runId);
        if (cb) {
          startedRuns.current.delete(ev.runId);
          cb(ev.threadId);
        }
      }
    };
    if (__STANDALONE__) {
      let off = () => {};
      let gone = false;
      void standaloneTransport().then((t) => {
        if (gone) return;
        setConnected(true);
        off = t.subscribe(handle);
      });
      return () => {
        gone = true;
        off();
      };
    }
    const es = new EventSource('/api/events');
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (msg) => {
      try {
        handle(JSON.parse(msg.data));
      } catch {
        /* not an event */
      }
    };
    return () => es.close();
  }, [meta, onBoard]);

  const setPref = useCallback(async <K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    if (key === 'notifications' && value === true) {
      const ok = await askNotificationPermission();
      if (!ok) value = false as Prefs[K];
    }
    setPrefs((p) => ({ ...p, [key]: value }));
    store(`mc.${key}`, key === 'theme' ? String(value) : value ? 'on' : 'off');
  }, []);

  /** Calls back with the thread id once a new thread's run reports it. */
  const whenStarted = useCallback((runId: string, cb: (threadId: string) => void) => {
    startedRuns.current.set(runId, cb);
  }, []);

  return { meta, metaError, loadMeta, board, connected, runs, prefs, setPref, fresh, whenStarted };
}
