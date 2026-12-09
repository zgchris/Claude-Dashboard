import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Where the dashboard keeps its own files: settings, Done/Archived flags,
 * login sessions and its HTTPS certificate. Claude Code's own folder
 * (~/.claude) is only ever read, never written.
 */
export const DATA_DIR = process.env.MC_DATA_DIR || path.join(os.homedir(), '.claude-mission-control');

/** Claude Code's folder; CLAUDE_CONFIG_DIR moves it, as it does for Claude Code itself. */
export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');

export const DEFAULT_PORT = 4280;

export interface NetworkConfig {
  enabled: boolean;
  /** Address to listen on in network mode; 0.0.0.0 means every network interface. */
  host: string;
  /** scrypt hash of the passcode, as "salt:hash" in hex. */
  passcodeHash?: string;
}

export interface Config {
  port: number;
  network: NetworkConfig;
}

const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

export function ensureDataDir() {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Writes JSON atomically (temp file, then rename), readable only by you. */
export function writeJson(file: string, value: unknown) {
  ensureDataDir();
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

export function loadConfig(): Config {
  const raw = readJson<Partial<Config>>(CONFIG_FILE, {});
  const envPort = Number(process.env.MC_PORT);
  return {
    port: Number.isInteger(envPort) && envPort > 0 ? envPort : raw.port ?? DEFAULT_PORT,
    network: {
      enabled: raw.network?.enabled === true,
      host: raw.network?.host || '0.0.0.0',
      passcodeHash: raw.network?.passcodeHash,
    },
  };
}

export function saveConfig(c: Config) {
  writeJson(CONFIG_FILE, c);
}

export { CONFIG_FILE };
