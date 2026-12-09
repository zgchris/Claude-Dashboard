import { useEffect, useRef, useState } from 'react';
import type { Project, ThreadSummary } from '../../shared/types';
import { api } from '../lib/api';
import { STATUS_LABEL, ago } from '../lib/format';
import { StatusIcon } from './StatusIcon';

/** Find any thread, including ones older than the board's 30 days. */
export function Search({ projects, onOpen, onClose }: { projects: Project[]; onOpen: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<ThreadSummary[] | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (!q.trim()) {
      setResults(null);
      return;
    }
    const id = setTimeout(async () => {
      try {
        setResults(await api.search(q));
        setActive(0);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 180);
    return () => clearTimeout(id);
  }, [q]);

  const name = (t: ThreadSummary) => projects.find((p) => p.id === t.projectId)?.name ?? t.cwd.split(/[\\/]/).pop() ?? '';
  const pick = (t: ThreadSummary) => {
    onOpen(t.id);
    onClose();
  };

  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search" role="dialog" aria-modal="true" aria-label="Search threads">
        <input
          ref={input}
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search threads by title, folder or branch"
          aria-label="Search threads"
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (!results?.length) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(results.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              pick(results[active]!);
            }
          }}
        />
        {error && <p className="search-empty">{error}</p>}
        {results && results.length === 0 && <p className="search-empty">No threads match “{q}”.</p>}
        {!results && !error && <p className="search-empty">Searches every thread on this computer, including ones older than 30 days.</p>}
        {results && results.length > 0 && (
          <ul className="results">
            {results.map((t, i) => (
              <li key={t.id}>
                <button type="button" className={`result${i === active ? ' is-active' : ''}`} onClick={() => pick(t)} onMouseEnter={() => setActive(i)}>
                  <StatusIcon status={t.status} />
                  <span>
                    {t.title}
                    <small>
                      {name(t)}, {STATUS_LABEL[t.status].toLowerCase()}
                    </small>
                  </span>
                  <small>{ago(t.lastActivity)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
