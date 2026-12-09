import type { ThreadStatus } from '../../shared/types';

const pad = (n: number) => String(n).padStart(2, '0');

/** For the segment timers: "12:41", "2:03:10", or "3d 04h". */
export function timerText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${pad(h)}h`;
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${m}:${pad(sec)}`;
}

/** Spoken form of the same, for screen readers: "12 minutes, 41 seconds". */
export function timerSpoken(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const parts: string[] = [];
  if (d) parts.push(`${d} day${d === 1 ? '' : 's'}`);
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  if (!d && m) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
  if (!d && !h) parts.push(`${s % 60} seconds`);
  return parts.join(', ');
}

/** Short age for thread rows: "now", "12m", "3h", "2d". */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export function clockTime(t: number): string {
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function dayTime(t: number): string {
  return new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export function quietSince(t: number): string {
  return `Quiet since ${new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

export const STATUS_LABEL: Record<ThreadStatus, string> = {
  approval: 'Needs approval',
  reply: 'Needs your reply',
  error: 'Error',
  working: 'Working',
  done: 'Done',
  resting: 'Resting',
};

/** Engraved lamp legends: the one place the interface uses capitals, as real panels do. */
export const LAMP_LEGEND: Record<ThreadStatus, string> = {
  approval: 'Approval',
  reply: 'Reply',
  error: 'Error',
  working: 'Working',
  done: 'Done',
  resting: 'Resting',
};

/** Which statuses ask something of you. */
export const NEEDS_YOU = new Set<ThreadStatus>(['approval', 'reply', 'error']);

/** What the timer measures for each status. */
export const TIMER_LABEL: Record<ThreadStatus, string> = {
  approval: 'Waiting on you',
  reply: 'Waiting on you',
  error: 'Since the error',
  working: 'Working for',
  done: 'Done for',
  resting: 'Quiet for',
};
