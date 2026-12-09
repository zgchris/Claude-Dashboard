/** The few POSIX path helpers the demo uses, for running it inside the page. */
export const sep = '/';

const parts = (p: string) => p.split('/').filter(Boolean);

export function isAbsolute(p: string): boolean {
  return p.startsWith('/');
}

export function normalize(p: string): string {
  const out: string[] = [];
  for (const s of parts(p)) {
    if (s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return (isAbsolute(p) ? '/' : '') + out.join('/');
}

export function join(...ps: string[]): string {
  return normalize(ps.filter(Boolean).join('/'));
}

export function resolve(...ps: string[]): string {
  let r = '';
  for (const p of ps) r = isAbsolute(p) ? p : `${r}/${p}`;
  return normalize(isAbsolute(r) ? r : `/${r}`);
}

export function basename(p: string): string {
  const s = parts(p);
  return s[s.length - 1] ?? '';
}

export function dirname(p: string): string {
  const s = parts(p);
  s.pop();
  return (isAbsolute(p) ? '/' : '') + s.join('/') || (isAbsolute(p) ? '/' : '.');
}

export function relative(from: string, to: string): string {
  const a = parts(resolve(from));
  const b = parts(resolve(to));
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

export default { sep, isAbsolute, normalize, join, resolve, basename, dirname, relative };
