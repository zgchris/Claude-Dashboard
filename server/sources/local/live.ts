import { execFile } from 'node:child_process';

/**
 * Asks Claude Code which sessions are open right now, using its scripting
 * interface `claude agents --json`. That tells the dashboard which threads are
 * open in a terminal (so their reply box is locked) and whether they are busy.
 *
 * If the command is missing or too old, detection turns off and the dashboard
 * falls back to reading the transcripts alone.
 */

export interface LiveSession {
  sessionId: string;
  cwd?: string;
  kind?: string;
  status?: string;
  pid?: number;
}

const POLL_MS = 4000;
const RETRY_MS = 60_000;

export class LiveSessions {
  private sessions = new Map<string, LiveSession>();
  private timer?: NodeJS.Timeout;
  available = true;
  private onChange?: () => void;

  constructor(private readonly bin = process.env.CLAUDE_BIN || 'claude') {}

  start(onChange: () => void) {
    this.onChange = onChange;
    void this.poll();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
  }

  get(sessionId: string): LiveSession | undefined {
    return this.sessions.get(sessionId);
  }

  private async poll() {
    let next = POLL_MS;
    try {
      const list = await this.read();
      const fresh = new Map(list.map((s) => [s.sessionId, s]));
      const changed = !sameSessions(this.sessions, fresh) || !this.available;
      this.sessions = fresh;
      this.available = true;
      if (changed) this.onChange?.();
    } catch {
      const was = this.available;
      this.available = false;
      this.sessions.clear();
      next = RETRY_MS;
      if (was) this.onChange?.();
    }
    this.timer = setTimeout(() => void this.poll(), next);
  }

  private read(): Promise<LiveSession[]> {
    return new Promise((resolve, reject) => {
      execFile(
        this.bin,
        ['agents', '--json'],
        // On Windows `claude` is often a .cmd shim, which needs a shell. The arguments are fixed.
        { timeout: 15_000, windowsHide: true, shell: process.platform === 'win32', maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err) return reject(err);
          try {
            const parsed = JSON.parse(stdout);
            if (!Array.isArray(parsed)) return reject(new Error('unexpected output'));
            resolve(
              parsed
                .filter((s) => s && typeof s.sessionId === 'string')
                .map((s) => ({ sessionId: s.sessionId, cwd: s.cwd, kind: s.kind, status: s.status, pid: s.pid })),
            );
          } catch (e) {
            reject(e);
          }
        },
      );
    });
  }
}

function sameSessions(a: Map<string, LiveSession>, b: Map<string, LiveSession>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, s] of a) {
    const o = b.get(id);
    if (!o || o.status !== s.status) return false;
  }
  return true;
}
