/**
 * The Skyreach start screen. mountTitle(root, opts): a ~1.4 s studio splash (skipped for a returning player; tap / click / any key
 * skips it), then the full-viewport title over the dedicated key art (title-keyart-tall.webp in portrait, -wide.webp in landscape; a
 * slow Ken Burns push-in by CSS transform; one 2D canvas of drifting cloud wisps and rising light motes), the SKYREACH logo, the Alpha / Early Access badges, one big "TAP TO CLIMB" button, the
 * studio line and the build label. Start = the button, Enter or Space: a 350 ms exit, then onStart() exactly once and the title
 * removes itself. Perf: one rAF loop, paused while the tab is hidden and after destroy; DPR capped at 2; <= 70 particles.
 */
import './title.css';
import { ASSET_BASE } from '../core/assets';
import type { BuildInfo } from '../app/build-info';

export interface TitleOpts {
  build: BuildInfo;
  returning: boolean;
  playerName?: string;
  reduceMotion: boolean;
  onStart(): void;
  onSettings?(): void;
}

const SPLASH_MS = 1400, SPLASH_FADE_MS = 300, EXIT_MS = 350;
const WISPS = 14, MOTES = 48; // 62 <= 70 particles
const ART = { tall: `${ASSET_BASE}backgrounds/title-keyart-tall.webp`, wide: `${ASSET_BASE}backgrounds/title-keyart-wide.webp` };
const WORD = 'SKYREACH';
const STAR = '<svg class="st-star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 0c.7 6.6 4.9 10.8 12 12-7.1 1.2-11.3 5.4-12 12-.7-6.6-4.9-10.8-12-12C7.1 10.8 11.3 6.6 12 0z"/></svg>';
const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11l7-7 7 7"/><path d="M5 20l7-7 7 7"/></svg>';
const GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A soft round sprite, drawn once; the loop only drawImage()s it. */
function sprite(w: number, hgt: number, rgb: string, a: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  const g = c.getContext('2d');
  if (!g) return c;
  g.translate(w / 2, hgt / 2);
  g.scale(1, hgt / w);
  const r = g.createRadialGradient(0, 0, 0, 0, 0, w / 2);
  r.addColorStop(0, `rgba(${rgb},${a})`);
  r.addColorStop(0.45, `rgba(${rgb},${a * 0.45})`);
  r.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = r;
  g.fillRect(-w / 2, -w / 2, w, w);
  return c;
}

interface P { k: 0 | 1; x: number; y: number; s: number; sz: number; a: number; ph: number; sp: HTMLCanvasElement }

export function mountTitle(root: HTMLElement, o: TitleOpts): { destroy(): void } {
  const rm = o.reduceMotion;
  let phase: 'splash' | 'title' | 'exit' | 'dead' = o.returning ? 'title' : 'splash';
  let started = false;
  const timers = new Set<number>();
  const later = (fn: () => void, ms: number): void => { const t = window.setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };

  // ---------- DOM ----------
  const el = h('div', `sky-title${rm ? ' st-rm' : ''}`);
  el.dataset.testid = 'title';
  el.dataset.phase = phase;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Skyreach');
  el.style.setProperty('--st-tall', `url(${ART.tall})`);
  el.style.setProperty('--st-wide', `url(${ART.wide})`);

  // .st-fill: a blurred copy that only shows where the art does not reach (ultrawide / squarer-than-phone screens);
  // .st-kb: the slow push-in (transform only); .st-art: the painting itself
  const bg = h('div', 'st-bg');
  bg.setAttribute('aria-hidden', 'true');
  const kb = h('div', 'st-kb');
  kb.append(h('div', 'st-art'));
  bg.append(h('div', 'st-fill'), kb, h('div', 'st-haze'));
  const fx = h('canvas', 'st-fx');
  fx.setAttribute('aria-hidden', 'true');
  const vig = h('div', 'st-vig');
  vig.setAttribute('aria-hidden', 'true');

  // the logo is two identical rows: a dark outlined one underneath (so it reads on the bright sky) and the gradient-filled one on top
  const logo = h('h1', 'st-logo');
  logo.setAttribute('aria-label', 'Skyreach');
  const row = (cls: string): HTMLElement => {
    const r = h('span', cls);
    r.setAttribute('aria-hidden', 'true');
    [...WORD].forEach((c, i) => {
      const l = h('span', 'st-l', c);
      l.dataset.c = c;
      l.style.setProperty('--i', String(i));
      r.append(l);
    });
    return r;
  };
  logo.append(row('st-row st-lo'), row('st-row st-lf'));
  const tag = h('p', 'st-tag');
  tag.append(h('span', '', 'Climb the endless sky'));
  const badges = h('div', 'st-badges');
  badges.append(h('span', 'st-badge st-alpha', 'ALPHA BUILD'), h('span', 'st-badge st-early', 'EARLY ACCESS'));
  const hero = h('div', 'st-hero');
  hero.append(logo, tag, badges);

  const go = h('button', 'st-go');
  go.type = 'button';
  go.dataset.testid = 'title-start';
  const name = (o.playerName ?? '').trim().slice(0, 24);
  go.insertAdjacentHTML('beforeend', CHEVRON);
  go.append(h('span', 'st-go-t', o.returning && name ? `CONTINUE · ${name}` : 'TAP TO CLIMB'));
  const cta = h('div', 'st-cta');
  cta.append(go, h('p', 'st-hint', 'or press Enter'));

  const top = h('div', 'st-top');
  let gear: HTMLButtonElement | null = null;
  if (o.onSettings) {
    gear = h('button', 'st-gear');
    gear.type = 'button';
    gear.dataset.testid = 'title-settings';
    gear.setAttribute('aria-label', 'Settings');
    gear.innerHTML = GEAR;
    top.append(gear);
  }
  const foot = h('footer', 'st-foot');
  foot.append(h('div', 'st-copy', '© 2026 Hunter Lee Productions'), h('div', 'st-build', o.build.label));
  const main = h('div', 'st-main');
  main.append(top, hero, cta, foot);
  el.append(bg, fx, vig, main);

  let splash: HTMLElement | null = null;
  if (phase === 'splash') {
    splash = h('div', 'st-splash');
    const studio = h('div', 'st-studio');
    studio.insertAdjacentHTML('beforeend', STAR);
    studio.append(h('p', 'st-name', 'HUNTER LEE PRODUCTIONS'), h('div', 'st-line'), h('p', 'st-pres', 'presents'));
    splash.append(studio);
    el.append(splash);
  }
  root.append(el);

  // ---------- the logo fits the width: ~80% on a phone, ~45% on a desktop (measured once at 100 px, then proportional) ----------
  logo.style.setProperty('--st-fs', '100px');
  const em = Math.max(2, logo.offsetWidth / 100) || 5.8; // logo widths scale with font-size: no more layout reads after this
  logo.style.removeProperty('--st-fs'); // back to the value fit() sets on the root
  const fit = (): void => {
    const w = el.clientWidth || window.innerWidth, hgt = el.clientHeight || window.innerHeight;
    // phone 80%; a landscape screen puts the title in the open sky at the left (the tower stands centre), 38%; tablets between
    const frac = w / hgt >= 1.15 ? 0.38 : w < 640 ? 0.8 : 0.62;
    el.style.setProperty('--st-fs', `${Math.max(30, Math.min((frac * w) / em, hgt * 0.19)).toFixed(1)}px`);
  };
  fit();

  // ---------- painted layers fade in once decoded (the CSS gradient sky is already there) ----------
  const ready = (): void => { if (phase !== 'dead') el.classList.add('st-ready'); };
  const im = new Image(); // the same orientation test the CSS uses to pick the painting
  im.src = window.matchMedia('(orientation: portrait)').matches ? ART.tall : ART.wide;
  im.decode().then(ready, ready);

  // ---------- particles: drifting wisps + rising motes on ONE canvas ----------
  const ctx = fx.getContext('2d');
  const wispSp = sprite(256, 96, '255,244,228', 0.55);
  const moteSp = [sprite(48, 48, '255,226,150', 1), sprite(48, 48, '150,236,255', 1)];
  let seed = 20261114;
  const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; // fixed seed: the same sky every launch
  const parts: P[] = [];
  for (let i = 0; i < WISPS; i++) parts.push({ k: 0, x: rnd() * 1.6 - 0.3, y: 0.5 + rnd() * 0.5, s: 0.006 + rnd() * 0.014, sz: 0.4 + rnd() * 0.55, a: 0.16 + rnd() * 0.22, ph: 0, sp: wispSp });
  for (let i = 0; i < MOTES; i++) parts.push({ k: 1, x: rnd(), y: rnd(), s: 0.02 + rnd() * 0.05, sz: 5 + rnd() * 9, a: 0.4 + rnd() * 0.6, ph: rnd() * 6.28, sp: moteSp[i % 2] });
  let cw = 0, ch = 0, dpr = 1;
  const size = (): void => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cw = el.clientWidth; ch = el.clientHeight;
    fx.width = Math.max(1, Math.round(cw * dpr)); fx.height = Math.max(1, Math.round(ch * dpr));
  };
  const draw = (t: number): void => {
    if (!ctx || !cw) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const u = Math.max(0.8, Math.min(1.7, Math.min(cw, ch) / 700)); // mote size follows the screen
    for (const p of parts) {
      if (p.k === 0) {
        const w = p.sz * cw * (cw > ch ? 0.6 : 1.1), hh = w * 0.375;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = p.a;
        ctx.drawImage(p.sp, p.x * cw - w / 2, p.y * ch - hh / 2, w, hh);
      } else {
        const tw = 0.55 + 0.45 * Math.sin(t * 1.6 + p.ph), s = p.sz * u * (0.7 + 0.3 * tw);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = p.a * tw;
        ctx.drawImage(p.sp, (p.x + Math.sin(t * 0.5 + p.ph) * 0.012) * cw - s / 2, p.y * ch - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
  let raf = 0, last = 0, clock = 0;
  const tick = (now: number): void => {
    raf = 0;
    if (phase === 'dead' || document.hidden) return;
    raf = requestAnimationFrame(tick);
    if (now - last < 15) return; // <= ~60 fps even on a 120 Hz screen
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now; clock += dt;
    for (const p of parts) {
      if (p.k === 0) { p.x += p.s * dt; if (p.x > 1.3) p.x = -0.3; }
      else { p.y -= p.s * dt; if (p.y < -0.04) { p.y = 1.04; p.x = rnd(); } }
    }
    draw(clock);
  };
  const run = (): void => { if (!rm && !raf && phase !== 'splash' && phase !== 'dead' && !document.hidden) { last = 0; raf = requestAnimationFrame(tick); } };
  const onVis = (): void => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else run(); };
  document.addEventListener('visibilitychange', onVis);

  // ---------- layout on resize ----------
  let pend = 0;
  const onResize = (): void => { if (!pend) pend = requestAnimationFrame(() => { pend = 0; if (phase === 'dead') return; fit(); size(); if (rm) draw(2.4); }); };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
  if (ro) ro.observe(el); else window.addEventListener('resize', onResize);
  size();
  if (rm) draw(2.4); // Reduce motion: one still frame of the same sky

  // ---------- phases ----------
  const showTitle = (fast: boolean): void => {
    if (phase !== 'splash') return;
    phase = 'title';
    el.dataset.phase = 'title';
    splash?.classList.add('st-out');
    const s = splash;
    later(() => s?.remove(), rm ? 0 : fast ? 130 : SPLASH_FADE_MS);
    splash = null;
    run();
    go.focus({ preventScroll: true });
  };
  if (splash) {
    later(() => showTitle(false), rm ? SPLASH_MS : SPLASH_MS - SPLASH_FADE_MS); // the title fades up under the splash's last 300 ms
    if (rm) splash.style.transition = 'none';
  } else { run(); go.focus({ preventScroll: true }); }

  const destroy = (): void => {
    if (phase === 'dead') return;
    phase = 'dead';
    cancelAnimationFrame(raf); cancelAnimationFrame(pend); raf = pend = 0;
    timers.forEach((t) => clearTimeout(t)); timers.clear();
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    ro?.disconnect();
    el.remove();
  };
  const start = (): void => {
    if (phase !== 'title' || started) return;
    started = true;
    phase = 'exit';
    el.dataset.phase = 'exit';
    const done = (): void => { if (phase === 'dead') return; destroy(); o.onStart(); };
    if (rm) done(); else later(done, EXIT_MS);
  };

  // ---------- input ----------
  function onKey(e: KeyboardEvent): void {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (phase === 'splash') { showTitle(true); e.preventDefault(); return; }
    if (phase !== 'title' || (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar')) return;
    if ((e.target as Element | null)?.closest?.('.st-gear')) return; // Enter on the gear opens Settings
    e.preventDefault();
    start();
  }
  window.addEventListener('keydown', onKey, true);
  el.addEventListener('pointerdown', () => { if (phase === 'splash') showTitle(true); });
  go.addEventListener('click', start);
  gear?.addEventListener('click', () => o.onSettings?.());

  return { destroy };
}
