import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Finds the project a folder belongs to: the main git repository root, with
 * worktrees and subfolders folded in. Folders outside git stand alone.
 */
const cache = new Map<string, string>();

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** For a worktree's `.git` file, the main repository's root. */
function mainRootFromGitFile(gitFile: string): string | undefined {
  try {
    const m = readFileSync(gitFile, 'utf8').match(/^gitdir:\s*(.+)\s*$/m);
    if (!m) return undefined;
    const gitdir = path.resolve(path.dirname(gitFile), m[1]!.trim());
    // A worktree's gitdir is <repo>/.git/worktrees/<name>; "commondir" points back to <repo>/.git.
    const commondirFile = path.join(gitdir, 'commondir');
    if (isFile(commondirFile)) {
      const common = path.resolve(gitdir, readFileSync(commondirFile, 'utf8').trim());
      return path.basename(common) === '.git' ? path.dirname(common) : common;
    }
    // A submodule: treat it as its own project.
    return path.dirname(gitFile);
  } catch {
    return undefined;
  }
}

export function projectRoot(cwd: string): string {
  const cached = cache.get(cwd);
  if (cached) return cached;
  let dir = path.resolve(cwd);
  let root = dir;
  for (;;) {
    const git = path.join(dir, '.git');
    if (isDir(git)) {
      root = dir;
      break;
    }
    if (isFile(git)) {
      root = mainRootFromGitFile(git) ?? dir;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      root = path.resolve(cwd); // not in git (or the folder no longer exists)
      break;
    }
    dir = parent;
  }
  cache.set(cwd, root);
  return root;
}

/** Forget cached roots, e.g. after a folder is turned into a repository. */
export function clearRootCache() {
  cache.clear();
}
