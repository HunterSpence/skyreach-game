/**
 * Motion for the gear screens: transform/opacity only (PERF-BUDGET), every effect cut to a short fade under reduce-motion.
 * Juice recipe (video lane V2): BUILD-UP (charge, shake, glow ramp) -> BURST (flash, rarity beams, particles) -> SETTLE
 * (overshoot cubic-bezier(.34,1.56,.64,1), confetti for Epic+); press-squash 0.94 on buttons; count-up on currency gains.
 */
import type { GearUiHost } from './host';

export const EASE_POP = 'cubic-bezier(.34,1.56,.64,1)';

/** Motion is cut by the game setting, the OS preference, or the .reduce-motion class the game puts on <html>. */
export function calm(host: GearUiHost): boolean {
  if (host.reducedMotion()) return true;
  if (document.documentElement.classList.contains('reduce-motion')) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Restart a CSS animation class (two alternating names would also work; a reflow is cheap on one element). */
export function replay(el: Element, cls: string): void {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

const counting = new WeakMap<Element, number>();
/** Number text that rolls from its shown value to `to` over `ms` (instant when calm). */
export function countTo(el: HTMLElement, to: number, fmt: (n: number) => string, host: GearUiHost, ms = 400): void {
  const from = Number(el.dataset.n ?? NaN);
  el.dataset.n = String(to);
  cancelAnimationFrame(counting.get(el) ?? 0);
  if (!Number.isFinite(from) || from === to || calm(host)) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    const e = 1 - (1 - k) ** 3;
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) counting.set(el, requestAnimationFrame(step));
  };
  counting.set(el, requestAnimationFrame(step));
}

/** Sparks / confetti flying out of the centre of `parent` (absolute children; removed when done). */
export function burst(parent: HTMLElement, color: string, n: number, host: GearUiHost, opts: { dist?: number; confetti?: boolean } = {}): void {
  if (calm(host)) return;
  const dist = opts.dist ?? 70;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i');
    s.className = opts.confetti ? 'gx-confetti' : 'gx-spark';
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const d = dist * (0.6 + Math.random() * 0.6);
    s.style.setProperty('--dx', `${Math.cos(a) * d}px`);
    s.style.setProperty('--dy', `${Math.sin(a) * d - (opts.confetti ? 20 : 0)}px`);
    s.style.setProperty('--rot', `${Math.round(Math.random() * 720 - 360)}deg`);
    s.style.background = opts.confetti && i % 3 === 1 ? '#fff' : color;
    s.addEventListener('animationend', () => s.remove(), { once: true });
    parent.append(s);
  }
}
/** A short line that floats up and fades ("Resolve +50%", "+40 Skyglass"). */
export function floatText(parent: HTMLElement, text: string, cls = ''): void {
  const s = document.createElement('span');
  s.className = `gx-float ${cls}`.trim();
  s.textContent = text;
  s.addEventListener('animationend', () => s.remove(), { once: true });
  parent.append(s);
  setTimeout(() => s.remove(), 2000); // reduce-motion: no animationend fires
}
/** Flies a copy of `src` (an icon) to `target`'s centre in 450 ms, then bumps the target. */
export function flyTo(src: HTMLElement, target: HTMLElement | null, host: GearUiHost): void {
  if (!target || !target.isConnected || calm(host) || typeof src.animate !== 'function') { if (target) replay(target, 'gx-bump'); return; }
  const a = src.getBoundingClientRect(), b = target.getBoundingClientRect();
  if (!a.width || !b.width) return;
  const c = src.cloneNode(true) as HTMLElement;
  c.classList.add('gx-flyer');
  Object.assign(c.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.append(c);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const anim = c.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 40}px) scale(1.25)`, opacity: 1, offset: 0.35 },
    { transform: `translate(${dx}px, ${dy}px) scale(0.5)`, opacity: 0.2 },
  ], { duration: 450, easing: 'cubic-bezier(.5,0,.75,0)' });
  anim.onfinish = () => { c.remove(); replay(target, 'gx-bump'); };
}

/** A skippable sequence: `await tl.wait(ms)` resolves after ms, or at once after skip() (and every later wait too). */
export class Timeline {
  skipped = false;
  private wakes = new Set<() => void>();
  wait(ms: number): Promise<void> {
    if (this.skipped || ms <= 0) return Promise.resolve();
    return new Promise((res) => {
      const done = () => { clearTimeout(t); this.wakes.delete(done); res(); };
      const t = setTimeout(done, ms);
      this.wakes.add(done);
    });
  }
  skip(): void {
    this.skipped = true;
    for (const w of [...this.wakes]) w();
  }
}
