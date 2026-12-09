import { useEffect, useState } from 'react';

/**
 * A seven-segment readout, drawn in SVG like the timers on a 1960s console.
 * Unlit segments stay faintly visible, as they do on real hardware.
 */

const T = 2.3; // segment thickness
const W = 12; // digit cell width
const H = 20; // digit cell height
const NARROW_1 = 4.6; // advance width of a "1"

function hSeg(cx: number, cy: number, len: number) {
  const h = T / 2;
  const x0 = cx - len / 2;
  const x1 = cx + len / 2;
  return `${x0},${cy} ${x0 + h},${cy - h} ${x1 - h},${cy - h} ${x1},${cy} ${x1 - h},${cy + h} ${x0 + h},${cy + h}`;
}

function vSeg(cx: number, cy: number, len: number) {
  const h = T / 2;
  const y0 = cy - len / 2;
  const y1 = cy + len / 2;
  return `${cx},${y0} ${cx + h},${y0 + h} ${cx + h},${y1 - h} ${cx},${y1} ${cx - h},${y1 - h} ${cx - h},${y0 + h}`;
}

const SEGMENTS: Record<string, string> = {
  a: hSeg(6, 1.4, 8.2),
  b: vSeg(10.6, 5.7, 7.4),
  c: vSeg(10.6, 14.3, 7.4),
  d: hSeg(6, 18.6, 8.2),
  e: vSeg(1.4, 14.3, 7.4),
  f: vSeg(1.4, 5.7, 7.4),
  g: hSeg(6, 10, 8.2),
};

const GLYPHS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  d: 'bcdeg',
  h: 'cefg',
  '-': 'g',
  ' ': '',
};

interface Props {
  text: string;
  /** Height in pixels. */
  size?: number;
  className?: string;
  /** Read aloud instead of the raw digits. */
  label?: string;
  /** Show faint unlit segments. */
  ghost?: boolean;
  /** On first show, flicker through random digits for this many ms, like a display warming up. */
  scramble?: number;
}

const scrambled = (s: string) => s.replace(/[0-9]/g, () => String(Math.floor(Math.random() * 10)));

function useScramble(text: string, ms: number) {
  const [warm, setWarm] = useState(() => ms > 0 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [noise, setNoise] = useState(() => scrambled(text));
  useEffect(() => {
    if (!warm) return;
    const tick = setInterval(() => setNoise(scrambled(text)), 60);
    const stop = setTimeout(() => setWarm(false), ms);
    return () => {
      clearInterval(tick);
      clearTimeout(stop);
    };
  }, []); // only on first show
  return warm ? noise : text;
}

export function Segment({ text: target, size = 22, className, label, ghost = true, scramble = 0 }: Props) {
  const text = useScramble(target, scramble);
  let x = 0;
  const cells: { x: number; ch: string }[] = [];
  for (const ch of text) {
    cells.push({ x, ch });
    x += ch === ':' ? 5 : ch === ' ' ? 5 : ch === '1' ? NARROW_1 + 2.2 : W + 2.2;
  }
  const width = Math.max(1, x - 2.2);
  return (
    <svg
      className={`segment ${className ?? ''}`}
      viewBox={`-1 -1 ${width + 3} ${H + 2}`}
      height={size}
      width={(size * (width + 3)) / (H + 2)}
      role="img"
      aria-label={label ?? target}
    >
      <g transform="skewX(-6) translate(1.6 0)">
        {cells.map(({ x: cx, ch }, i) => {
          if (ch === ':') {
            return (
              <g key={i} className="seg-on">
                <rect x={cx + 1.2} y={5.2} width={2.2} height={2.2} rx={0.4} />
                <rect x={cx + 1.2} y={12.6} width={2.2} height={2.2} rx={0.4} />
              </g>
            );
          }
          if (ch === ' ') return null;
          const lit = GLYPHS[ch] ?? '';
          // A "1" lights only the right-hand segments; drawing it in a narrow cell keeps the digits evenly spaced.
          const dx = ch === '1' ? cx - (W - NARROW_1) - 0.4 : cx;
          return (
            <g key={i} transform={`translate(${dx} 0)`}>
              {Object.entries(SEGMENTS).map(([name, pts]) =>
                lit.includes(name) ? (
                  <polygon key={name} points={pts} className="seg-on" />
                ) : ghost ? (
                  <polygon key={name} points={pts} className="seg-off" />
                ) : null,
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
