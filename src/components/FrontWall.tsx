import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project, ThreadStatus, TimelineEvent } from '../../shared/types';
import { NEEDS_YOU, STATUS_LABEL, ago } from '../lib/format';

const HOUR = 3_600_000;
const RANGES = { '24h': 24 * HOUR, '7d': 7 * 24 * HOUR } as const;
export type Range = keyof typeof RANGES;

const ROW_H = 30;
const AXIS_H = 22;
const LABEL_W = 150;
const END_W = 118;
const PRIORITY: Record<TimelineEvent['kind'], number> = { error: 4, you: 3, claude: 2, tool: 1 };
/** Events closer than this are drawn joined by a trace, as one stretch of work. */
const JOIN_MS = 12 * 60_000;

interface Bin {
  key: number;
  t: number;
  kind: TimelineEvent['kind'];
  counts: Record<TimelineEvent['kind'], number>;
}

interface Props {
  projects: Project[];
  range: Range;
  onRange: (r: Range) => void;
  filter: ThreadStatus | null;
  now: number;
  onOpenProject: (p: Project) => void;
}

function describe(b: Bin): string {
  const parts: string[] = [];
  if (b.counts.you) parts.push(b.counts.you === 1 ? 'you sent a message' : `you sent ${b.counts.you} messages`);
  if (b.counts.claude) parts.push(b.counts.claude === 1 ? 'Claude replied' : `Claude replied ${b.counts.claude} times`);
  if (b.counts.tool) parts.push(b.counts.tool === 1 ? 'Claude used a tool' : `Claude used ${b.counts.tool} tools`);
  if (b.counts.error) parts.push(b.counts.error === 1 ? 'an error' : `${b.counts.error} errors`);
  const s = parts.join(', ');
  return s[0]!.toUpperCase() + s.slice(1);
}

function endLabel(p: Project, now: number): string {
  const t = p.threads.find((x) => !x.archived);
  if (!t) return '';
  if (NEEDS_YOU.has(t.status)) return `waiting ${ago(t.since, now)}`;
  if (t.status === 'working') return t.live === 'terminal' ? 'live in terminal' : 'live';
  if (t.status === 'done') return 'done';
  return `quiet ${ago(t.lastActivity, now)}`;
}

/** The big shared display: every project's activity, with "now" at the right edge. */
export function FrontWall({ projects, range, onRange, filter, now, onOpenProject }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; sub: string } | null>(null);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const span = RANGES[range];
  const start = now - span;
  const narrow = width < 560;
  const labelW = narrow ? 104 : LABEL_W;
  const endW = narrow ? 64 : END_W;
  const trackX = labelW;
  const trackW = Math.max(100, width - labelW - endW - 14);
  const x = (t: number) => trackX + ((t - start) / span) * trackW;

  const rows = useMemo(() => {
    const binMs = span / Math.max(30, Math.floor(trackW / 7));
    return projects
      .map((p) => {
        const visible = p.threads.filter((t) => !t.archived);
        const events = visible.flatMap((t) => t.events).filter((e) => e.t >= start && e.t <= now).sort((a, b) => a.t - b.t);
        const bins = new Map<number, Bin>();
        for (const e of events) {
          const k = Math.floor(e.t / binMs);
          let b = bins.get(k);
          if (!b) {
            b = { key: k, t: (k + 0.5) * binMs, kind: e.kind, counts: { you: 0, claude: 0, tool: 0, error: 0 } };
            bins.set(k, b);
          }
          b.counts[e.kind] += 1;
          if (PRIORITY[e.kind] > PRIORITY[b.kind]) b.kind = e.kind;
        }
        const traces: [number, number][] = [];
        for (let i = 1; i < events.length; i++) {
          const a = events[i - 1]!.t;
          const b = events[i]!.t;
          if (b - a <= JOIN_MS) {
            const last = traces[traces.length - 1];
            if (last && last[1] === a) last[1] = b;
            else traces.push([a, b]);
          }
        }
        const active = p.status === 'working';
        if (active && events.length) traces.push([events[events.length - 1]!.t, now]);
        const matches = !filter || visible.some((t) => t.status === filter);
        return { p, bins: [...bins.values()], traces, matches, hasEvents: events.length > 0 };
      })
      .filter((r) => r.hasEvents || (r.p.status !== 'resting' && r.p.status !== 'done'));
  }, [projects, span, start, now, trackW, filter]);

  const ticks = useMemo(() => {
    const out: { t: number; label: string }[] = [];
    if (range === '24h') {
      const step = trackW < 420 ? 6 : 3;
      const d = new Date(start);
      d.setMinutes(0, 0, 0);
      d.setHours(Math.ceil(d.getHours() / step) * step);
      for (let t = d.getTime(); t < now; t += step * HOUR) {
        const h = new Date(t).getHours();
        out.push({ t, label: `${String(h).padStart(2, '0')}:00` });
      }
    } else {
      const d = new Date(start);
      d.setHours(24, 0, 0, 0);
      const every = trackW < 420 ? 2 : 1;
      for (let t = d.getTime(), i = 0; t < now; t += 24 * HOUR, i++) {
        if (i % every === 0) out.push({ t, label: new Date(t).toLocaleDateString([], { weekday: 'short', day: trackW < 420 ? undefined : 'numeric' }) });
      }
    }
    // Keep labels clear of each other and of "now".
    const minGap = 46;
    return out.filter((tk) => x(now) - x(tk.t) > minGap / 1.4);
  }, [range, start, now, trackW]); // x() depends only on these

  // Beads that exist at first show drop in from left to right; later ones pop in as they arrive.
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setBooting(false), 2200);
    return () => clearTimeout(id);
  }, []);

  const height = AXIS_H + rows.length * ROW_H + 6;

  return (
    <section className="frontwall" aria-labelledby="wall-title">
      <div className="section-head">
        <div className="row" style={{ gap: 14 }}>
          <h2 id="wall-title">Front wall</h2>
          <div className="wall-legend" aria-hidden>
            <span><svg width="10" height="10"><circle cx="5" cy="5" r="4" className="wall-you" /></svg>You</span>
            <span><svg width="10" height="10"><circle cx="5" cy="5" r="3.4" className="wall-claude" /></svg>Claude</span>
            <span><svg width="6" height="10"><line x1="3" x2="3" y1="1" y2="9" className="wall-tool" /></svg>Tools</span>
            <span><svg width="10" height="10"><path d="m1.5 1.5 7 7m0-7-7 7" className="wall-error" /></svg>Error</span>
          </div>
        </div>
        <div className="seg-toggle" role="group" aria-label="Time span">
          <button type="button" aria-pressed={range === '24h'} onClick={() => onRange('24h')}>24 hours</button>
          <button type="button" aria-pressed={range === '7d'} onClick={() => onRange('7d')}>7 days</button>
        </div>
      </div>

      <div className="wall-screen" ref={wrap} onMouseLeave={() => setTip(null)}>
        {rows.length === 0 ? (
          <p className="wall-empty">No activity in the last {range === '24h' ? '24 hours' : '7 days'}. When Claude works on something, it shows up here.</p>
        ) : (
          <svg className="wall-svg" width={width} height={height} role="img" aria-label={`Activity over the last ${range === '24h' ? '24 hours' : '7 days'} for ${rows.length} projects. Details are in the consoles below.`}>
            {ticks.map((tk) => (
              <g key={tk.t}>
                <line className="wall-grid" x1={x(tk.t)} x2={x(tk.t)} y1={AXIS_H - 4} y2={height} />
                <text className="wall-axis" x={x(tk.t)} y={14} textAnchor="middle">{tk.label}</text>
              </g>
            ))}
            <line className="wall-now" x1={x(now)} x2={x(now)} y1={AXIS_H - 4} y2={height} />
            <text className="wall-axis" x={x(now)} y={14} textAnchor="middle">now</text>

            {rows.map((r, i) => {
              const y = AXIS_H + i * ROW_H + ROW_H / 2;
              const status = r.p.status;
              return (
                <g
                  key={r.p.id}
                  className={`wall-row s-${status}${r.matches ? '' : ' is-dim'}`}
                  onClick={() => onOpenProject(r.p)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${r.p.name}: ${STATUS_LABEL[status]}. Open its most urgent thread.`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenProject(r.p);
                    }
                  }}
                >
                  <rect className="wall-hit" x={0} y={y - ROW_H / 2} width={width} height={ROW_H} />
                  <text className="wall-name" x={12} y={y + 4.5}>
                    {r.p.name.length > (narrow ? 12 : 18) ? `${r.p.name.slice(0, narrow ? 11 : 17)}…` : r.p.name}
                  </text>
                  {r.traces.map(([a, b], j) => (
                    <line key={j} className="wall-trace" x1={x(a)} x2={Math.max(x(a) + 1, x(b))} y1={y} y2={y} />
                  ))}
                  {r.bins.map((b) => {
                    const cx = x(b.t);
                    const show = (e: React.MouseEvent) => {
                      const box = wrap.current!.getBoundingClientRect();
                      setTip({ x: e.clientX - box.left, y: y - 6, title: describe(b), sub: `${r.p.name}, ${new Date(b.t).toLocaleString([], { weekday: range === '7d' ? 'short' : undefined, hour: '2-digit', minute: '2-digit' })}` });
                    };
                    return (
                      <g
                        key={`${b.key}-${range}`}
                        className="wall-bead"
                        style={booting ? { animationDelay: `${300 + ((cx - trackX) / trackW) * 900}ms` } : undefined}
                        onMouseEnter={show}
                        onMouseMove={show}
                      >
                        <rect x={cx - 5} y={y - 9} width={10} height={18} fill="transparent" />
                        {b.kind === 'tool' && <line className="wall-tool" x1={cx} x2={cx} y1={y - 4.5} y2={y + 4.5} />}
                        {b.kind === 'claude' && <circle className="wall-claude" cx={cx} cy={y} r={3.4} />}
                        {b.kind === 'you' && <circle className="wall-you" cx={cx} cy={y} r={4} />}
                        {b.kind === 'error' && <path className="wall-error" d={`M${cx - 3.5} ${y - 3.5}l7 7m0-7-7 7`} />}
                      </g>
                    );
                  })}
                  <circle className="wall-end-glow" cx={x(now)} cy={y} r={9} />
                  <circle className="wall-ping" cx={x(now)} cy={y} r={6} />
                  <circle className="wall-end" cx={x(now)} cy={y} r={5.5} />
                  {!narrow && (
                    <text className="wall-endlabel" x={x(now) + 14} y={y + 4}>{endLabel(r.p, now)}</text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {tip && (
          <div className="wall-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
            <b>{tip.title}</b>
            <br />
            <span>{tip.sub}</span>
          </div>
        )}
      </div>
    </section>
  );
}
