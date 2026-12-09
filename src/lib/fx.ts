/**
 * One-off celebration effects: a GO / NO GO stamp, splashdown confetti and a
 * launching rocket. Each draws into a fixed layer above the page and removes
 * itself when done. With "reduce motion" on they do nothing.
 */

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function fxLayer(): HTMLElement {
  let l = document.getElementById('fx-layer');
  if (!l) {
    l = document.createElement('div');
    l.id = 'fx-layer';
    l.setAttribute('aria-hidden', 'true');
    document.body.appendChild(l);
  }
  return l;
}

export type Anchor = Element | DOMRect | null | undefined;

/** The rectangle to launch from: pass a DOMRect captured before an await if the element may disappear. */
export function rectOf(a: Anchor): DOMRect | null {
  if (!a) return null;
  return a instanceof DOMRect ? a : a.getBoundingClientRect();
}

function center(a: Anchor) {
  const r = rectOf(a);
  if (!r || (r.width === 0 && r.height === 0)) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, r };
}

function spawn(el: HTMLElement, ms: number) {
  fxLayer().appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/** A rubber stamp over an element: "GO", "NO GO" or "ROGER". */
export function stamp(over: Anchor, text: string, tone: 'go' | 'nogo' | 'roger') {
  const c = center(over);
  if (!c || reduced()) return;
  const { x, y } = c;
  const s = document.createElement('div');
  s.className = `fx-stamp is-${tone}`;
  s.textContent = text;
  s.style.left = `${x}px`;
  s.style.top = `${y}px`;
  spawn(s, 1500);
}

const CONFETTI = ['--lens-approval', '--lens-reply', '--lens-error', '--lens-working', '--lens-done'];

/** Splashdown: a burst of lamp-coloured confetti from an element. */
export function confetti(from: Anchor, count = 34) {
  const c = center(from);
  if (!c || reduced()) return;
  const { x, y } = c;
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = 'fx-confetti';
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const power = 90 + Math.random() * 150;
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.setProperty('--dx', `${Math.cos(angle) * power}px`);
    p.style.setProperty('--dy', `${Math.sin(angle) * power}px`);
    p.style.setProperty('--rot', `${(Math.random() - 0.5) * 720}deg`);
    p.style.setProperty('--fall', `${120 + Math.random() * 120}px`);
    p.style.background = `var(${CONFETTI[i % CONFETTI.length]})`;
    p.style.animationDuration = `${900 + Math.random() * 500}ms`;
    if (i % 3 === 0) p.style.borderRadius = '50%';
    spawn(p, 1600);
  }
}

const ROCKET = `<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M12 2c3.2 2.4 4.6 6 4.2 10.4l2.3 2.6-.9 3.6-3-1.8h-5.2l-3 1.8-.9-3.6 2.3-2.6C7.4 8 8.8 4.4 12 2Z" fill="currentColor"/><circle cx="12" cy="9" r="1.8" fill="var(--room)"/></svg>`;

/** A small rocket lifting off from a button, for sending and starting threads. */
export function launch(from: Anchor) {
  const c = center(from);
  if (!c || reduced()) return;
  const { x, r } = c;
  const wrap = document.createElement('div');
  wrap.className = 'fx-rocket';
  wrap.style.left = `${x}px`;
  wrap.style.top = `${r.top}px`;
  wrap.innerHTML = `<span class="fx-trail"></span>${ROCKET}`;
  spawn(wrap, 1300);
}
