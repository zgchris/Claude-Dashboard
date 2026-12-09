import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './config';

/**
 * The dashboard's own memory of what you marked: Done and Archived. Kept in
 * its own file; Claude Code's session files are never changed.
 */
export interface ThreadFlags {
  doneAt?: number;
  archivedAt?: number;
}

interface StoreFile {
  threads: Record<string, ThreadFlags>;
}

export class FlagStore {
  private data: StoreFile;

  constructor(private readonly file = path.join(DATA_DIR, 'state.json')) {
    this.data = readJson<StoreFile>(file, { threads: {} });
    if (!this.data.threads) this.data.threads = {};
  }

  get(id: string): ThreadFlags {
    return this.data.threads[id] ?? {};
  }

  set(id: string, flags: { done?: boolean; archived?: boolean }, now = Date.now()) {
    const cur = { ...this.get(id) };
    if (flags.done === true) cur.doneAt = now;
    if (flags.done === false) delete cur.doneAt;
    if (flags.archived === true) cur.archivedAt = now;
    if (flags.archived === false) delete cur.archivedAt;
    if (cur.doneAt === undefined && cur.archivedAt === undefined) delete this.data.threads[id];
    else this.data.threads[id] = cur;
    writeJson(this.file, this.data);
  }
}

/** Archived until the thread gets new activity, then it comes back on its own. */
export function isArchived(flags: ThreadFlags, lastActivity: number): boolean {
  return flags.archivedAt !== undefined && flags.archivedAt >= lastActivity;
}
