import type { Board, DecisionBody, Meta, ThreadDetail, ThreadSummary } from '../../shared/types';
import { standaloneTransport } from './standalone';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  if (__STANDALONE__) {
    const t = await standaloneTransport();
    try {
      return (await t.request(init?.method ?? 'GET', path, init?.json)) as T;
    } catch (e) {
      const err = e as { message?: string; status?: number };
      throw new ApiError(err.message ?? String(e), err.status ?? 500);
    }
  }
  const headers: Record<string, string> = { 'x-mission-control': '1' };
  let body = init?.body;
  if (init?.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string>) }, body, credentials: 'same-origin' });
  const text = await res.text();
  let data: unknown = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | undefined)?.error ?? `The server answered ${res.status}.`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

const post = <T = { ok: true }>(path: string, json: unknown = {}) => call<T>(path, { method: 'POST', json });

export const api = {
  meta: () => call<Meta>('/api/meta'),
  board: () => call<Board>('/api/board'),
  thread: (id: string, all = false) => call<ThreadDetail>(`/api/threads/${encodeURIComponent(id)}${all ? '?all=1' : ''}`),
  reply: (id: string, text: string, model?: string) => post<{ runId: string }>(`/api/threads/${encodeURIComponent(id)}/reply`, { text, model }),
  start: (cwd: string, text: string, model?: string) => post<{ runId: string }>('/api/threads', { cwd, text, model }),
  stop: (id: string) => post(`/api/threads/${encodeURIComponent(id)}/stop`),
  flags: (id: string, flags: { done?: boolean; archived?: boolean }) => post(`/api/threads/${encodeURIComponent(id)}/flags`, flags),
  decide: (approvalId: string, body: DecisionBody) => post(`/api/approvals/${encodeURIComponent(approvalId)}`, body),
  search: (q: string) => call<ThreadSummary[]>(`/api/search?q=${encodeURIComponent(q)}`),
  login: (passcode: string) => post('/api/login', { passcode }),
  logout: () => post('/api/logout'),
};
