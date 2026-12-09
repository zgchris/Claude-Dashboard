import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ThreadStatus } from '../../shared/types';
import type { Prefs } from '../lib/useMission';
import { notificationsSupported } from '../lib/alerts';
import { Lamp } from './Lamp';
import { Segment } from './Segment';
import { BellIcon, LogoutIcon, MoonIcon, SearchIcon, SoundIcon, SunIcon } from './Icons';

export const PANEL_LAMPS: ThreadStatus[] = ['approval', 'reply', 'error', 'working'];

interface Props {
  counts: Record<ThreadStatus, number>;
  filter: ThreadStatus | null;
  onFilter: (s: ThreadStatus | null) => void;
  blinking: Set<ThreadStatus>;
  prefs: Prefs;
  setPref: <K extends keyof Prefs>(k: K, v: Prefs[K]) => void;
  onSearch: () => void;
  demo: boolean;
  connected: boolean;
  network: boolean;
  onLogout: () => void;
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** Runs the power-on lamp test once, unless you prefer reduced motion. */
function useLampTest() {
  const [testing, setTesting] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (!testing) return;
    const id = setTimeout(() => setTesting(false), 1300);
    return () => clearTimeout(id);
  }, [testing]);
  return testing;
}

/** Publishes the bar's height so the thread panel can open just below it. */
function useTopbarHeight() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--topbar-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return ref;
}

export function TopBar(p: Props) {
  const now = useClock();
  const barRef = useTopbarHeight();
  const testing = useLampTest();
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  return (
    <header className="topbar" ref={barRef}>
      <div className="brand">
        <h1 className="wordmark">Mission control</h1>
        <div className="clock" aria-hidden>
          <span className="clock-label">Local time</span>
          <Segment text={time} size={18} scramble={1100} />
        </div>
      </div>

      <nav className="lamps" aria-label="Threads by status. Choose one to filter the board.">
        {PANEL_LAMPS.map((s, i) => (
          <div key={s} style={{ ['--i' as string]: i }}>
            <Lamp
              status={s}
              count={p.counts[s]}
              active={p.filter === s}
              dimmed={p.filter !== null && p.filter !== s}
              blink={p.blinking.has(s)}
              testing={testing}
              onClick={() => p.onFilter(p.filter === s ? null : s)}
            />
          </div>
        ))}
      </nav>

      <div className="controls">
        {p.demo && <span className="badge" title="Made-up projects. Nothing real runs.">Demo</span>}
        <span className={`link-status${p.connected ? '' : ' is-down'}`}>{p.connected ? 'Live' : 'Reconnecting'}</span>
        <button type="button" className="icon-btn" onClick={p.onSearch} aria-label="Search all threads" title="Search all threads ( / )">
          <SearchIcon />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-pressed={p.prefs.sound}
          onClick={() => p.setPref('sound', !p.prefs.sound)}
          aria-label={p.prefs.sound ? 'Chime is on' : 'Chime is off'}
          title={p.prefs.sound ? 'Chime when a thread needs you: on' : 'Chime when a thread needs you: off'}
        >
          <SoundIcon on={p.prefs.sound} />
        </button>
        {notificationsSupported() && !__STANDALONE__ && (
          <button
            type="button"
            className="icon-btn"
            aria-pressed={p.prefs.notifications}
            onClick={() => p.setPref('notifications', !p.prefs.notifications)}
            aria-label={p.prefs.notifications ? 'Desktop notifications are on' : 'Desktop notifications are off'}
            title={p.prefs.notifications ? 'Desktop notifications: on' : 'Desktop notifications: off'}
          >
            <BellIcon on={p.prefs.notifications} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => p.setPref('theme', p.prefs.theme === 'dark' ? 'daylight' : 'dark')}
          aria-label={p.prefs.theme === 'dark' ? 'Switch to daylight' : 'Switch to dark'}
          title={p.prefs.theme === 'dark' ? 'Daylight' : 'Dark'}
        >
          {p.prefs.theme === 'dark' ? <SunIcon /> : <MoonIcon />}
        </button>
        {p.network && (
          <button type="button" className="icon-btn" onClick={p.onLogout} aria-label="Sign out on this device" title="Sign out on this device">
            <LogoutIcon />
          </button>
        )}
      </div>
    </header>
  );
}
