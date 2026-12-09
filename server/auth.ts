import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './config';

/**
 * Network mode's front door: one passcode, then a login that lasts 30 days.
 * Wrong guesses are slowed down per address.
 */

export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
export const COOKIE = 'mc_session';

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(passcode, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function checkPasscode(passcode: string, stored: string | undefined): boolean {
  if (!stored) return false;
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(passcode, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Logged-in browsers. Only a hash of each token is stored. */
export class LoginSessions {
  private data: Record<string, number>;

  constructor(private readonly file = path.join(DATA_DIR, 'logins.json')) {
    this.data = readJson<Record<string, number>>(file, {});
  }

  create(): string {
    const token = randomBytes(32).toString('base64url');
    this.prune();
    this.data[sha(token)] = Date.now() + SESSION_MS;
    writeJson(this.file, this.data);
    return token;
  }

  valid(token: string | undefined): boolean {
    if (!token) return false;
    const exp = this.data[sha(token)];
    return typeof exp === 'number' && exp > Date.now();
  }

  revoke(token: string | undefined) {
    if (!token) return;
    delete this.data[sha(token)];
    writeJson(this.file, this.data);
  }

  /** Signs every device out, e.g. after the passcode changes. */
  revokeAll() {
    this.data = {};
    writeJson(this.file, this.data);
  }

  private prune() {
    const now = Date.now();
    for (const [k, exp] of Object.entries(this.data)) if (exp <= now) delete this.data[k];
  }
}

/**
 * Five free tries per address, then a wait that doubles with each wrong
 * guess, capped at 15 minutes.
 */
export class GuessLimiter {
  private state = new Map<string, { fails: number; until: number }>();

  check(ip: string, now = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
    const s = this.state.get(ip);
    if (!s || s.until <= now) return { ok: true };
    return { ok: false, retryAfterSec: Math.ceil((s.until - now) / 1000) };
  }

  fail(ip: string, now = Date.now()) {
    const s = this.state.get(ip) ?? { fails: 0, until: 0 };
    s.fails += 1;
    if (s.fails >= 5) s.until = now + Math.min(15 * 60_000, 1000 * 2 ** (s.fails - 5));
    this.state.set(ip, s);
  }

  succeed(ip: string) {
    this.state.delete(ip);
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}
