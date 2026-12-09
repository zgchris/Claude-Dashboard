import { open } from 'node:fs/promises';
import type { TimelineEvent } from '../../../shared/types';
import type { MsgMeta } from './transcript';

/**
 * Reads the two things the Agent SDK's session API does not return: when each
 * message happened (for the timeline and timers) and which entries are API
 * errors or internal notes.
 *
 * Claude Code's docs call the transcript format internal, so this reader is
 * deliberately forgiving: it only looks at a few fields, skips any line it
 * does not understand, and if it finds nothing the dashboard still works,
 * just with an empty timeline.
 *
 * It reads incrementally: each call reads only the bytes appended since the
 * previous call.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_EVENTS = 800;

export class TranscriptScan {
  private offset = 0;
  private partial = '';
  readonly meta = new Map<string, MsgMeta>();
  events: TimelineEvent[] = [];
  lastTime = 0;
  /** The most recent prompt, as Claude Code records it for its session list. */
  lastPrompt?: string;

  constructor(readonly file: string) {}

  /** Reads anything new. Returns true when the file had new lines. */
  async update(size: number): Promise<boolean> {
    if (size < this.offset) this.reset();
    if (size === this.offset) return false;
    const fh = await open(this.file, 'r');
    try {
      const length = size - this.offset;
      const buf = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const { bytesRead } = await fh.read(buf, read, length - read, this.offset + read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      this.offset += read;
      const text = this.partial + buf.subarray(0, read).toString('utf8');
      const lines = text.split('\n');
      this.partial = lines.pop() ?? '';
      for (const line of lines) this.ingest(line);
      this.trim();
      return lines.length > 0;
    } finally {
      await fh.close();
    }
  }

  private reset() {
    this.offset = 0;
    this.partial = '';
    this.meta.clear();
    this.events = [];
    this.lastTime = 0;
    this.lastPrompt = undefined;
  }

  /** Parses one line. Exposed for tests. */
  ingest(line: string) {
    if (!line.trim()) return;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(line);
    } catch {
      return;
    }
    const type = o.type;
    if (type === 'last-prompt' && typeof o.lastPrompt === 'string') {
      this.lastPrompt = o.lastPrompt;
      return;
    }
    if (type !== 'user' && type !== 'assistant') return;
    const uuid = typeof o.uuid === 'string' ? o.uuid : undefined;
    const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
    const time = Number.isFinite(t) ? t : undefined;
    const isMeta = o.isMeta === true;
    const apiError = o.isApiErrorMessage === true;
    if (uuid) this.meta.set(uuid, { t: time, meta: isMeta || undefined, apiError: apiError || undefined });
    if (!time || o.isSidechain === true || isMeta) return;
    if (time > this.lastTime) this.lastTime = time;

    const content = (o.message as { content?: unknown } | undefined)?.content;
    if (type === 'user') {
      if (typeof content === 'string') {
        if (looksLikePrompt(content)) this.events.push({ t: time, kind: 'you' });
      } else if (Array.isArray(content)) {
        const text = content.find((b) => b && b.type === 'text' && typeof b.text === 'string');
        if (text && looksLikePrompt(text.text)) this.events.push({ t: time, kind: 'you' });
      }
      return;
    }
    if (apiError) {
      this.events.push({ t: time, kind: 'error' });
      return;
    }
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) this.events.push({ t: time, kind: 'claude' });
        else if (b?.type === 'tool_use') this.events.push({ t: time, kind: 'tool' });
      }
    }
  }

  private trim() {
    const cutoff = Date.now() - WEEK_MS;
    if (this.events.length && this.events[0]!.t < cutoff) this.events = this.events.filter((e) => e.t >= cutoff);
    if (this.events.length > MAX_EVENTS) this.events = this.events.slice(-MAX_EVENTS);
  }
}

function looksLikePrompt(s: string): boolean {
  const t = s.trim();
  if (!t) return false;
  if (t.startsWith('<local-command') || t.startsWith('<system-reminder>')) return false;
  if (t.startsWith('Caveat: The messages below were generated')) return false;
  return true;
}
