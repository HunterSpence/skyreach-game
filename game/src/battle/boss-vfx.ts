/**
 * Boss VFX (v0.2 slice-bosses): parameterised effects for every Guardian signature move, the telegraph fills, the intro, the
 * signature caption, the armour counter and the CLEAR card. Self-contained: `play(scene, id, opts)` attaches one pooled
 * BossVfx per scene (its own UPDATE hook), so slice-ground2's scene.ts only calls play() with positions at merge.
 * PERF-BUDGET: one pool of Images (canvas textures painted once, ADD/NORMAL blends, batched), plain-number records, no
 * per-frame allocation, no Graphics redraws. QUALITY FIRST: counts scale UP on high/ultra; low keeps every effect, just leaner.
 * Text is DOM (D5): one pooled overlay per scene (transform/opacity animations only). Units are never moved: everything grounded.
 * Spec: docs/design/2026-11-14-bosses.md.
 */
import * as Phaser from 'phaser';
import { VFX_IMPACT_MS, type Palette, type VfxId } from '../core/bosses';

export type FxId = VfxId | 'telegraph' | 'caption' | 'counter' | 'clear';
export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export interface Pt { x: number; y: number }
export interface VfxOpts {
  /** The Guardian's emit point (core / jewels / mouth) and its feet x, world px (= CSS px). */
  from: Pt;
  /** The band's ground line y. */
  ground: number;
  /** Feet of the units the move lands on. */
  targets?: readonly Pt[];
  palette?: Palette;
  /** Wind-up ms: the landing (impact) happens this long after play(). 0 = impact now. */
  ms?: number;
  twist?: 'jitter' | 'double' | 'feint';
  /** Feint: ms from play() to the fake glint. */
  feintMs?: number;
  /** Bomb: pulse count (the last pulse is the landing). */
  pulses?: number;
  /** A Charge: its telegraph tail turns red (the only unblockable thing). */
  unblockable?: boolean;
  /** Draw the ground telegraph fill (default true when ms > 0). */
  telegraph?: boolean;
  /** Lingering state length (shield / mirror / venom pool / enrage aura), ms. */
  hold?: number;
  /** shield: 'raise' (default) or 'break' (armour chunks fly off). */
  state?: 'raise' | 'break';
  /** Unit scale (1 at the 402 px layout). */
  k?: number;
  quality?: Quality;
  reduceMotion?: boolean;
  reduceFlashing?: boolean;
  /** intro: name / title / teaser / badge; caption: line; counter: n; clear: rewards. */
  text?: { name?: string; title?: string; teaser?: string; badge?: string; line?: string };
  count?: number;
  rewards?: readonly string[];
}

const ADD = Phaser.BlendModes.ADD, NORMAL = Phaser.BlendModes.NORMAL;
const POOL: Record<Quality, number> = { low: 90, medium: 150, high: 230, ultra: 320 };
const QF: Record<Quality, number> = { low: 0.5, medium: 0.75, high: 1, ultra: 1.4 };
const D_GROUND = 1.6, D_SPIKE = 4.9, D_AIR = 7.2;
const RED = 0xff3b30, TELE = 0xff7a3d;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** ADD light from a near-black palette colour shows nothing: lift dark tints halfway to white. */
const lit = (c: number): number => {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  if (0.299 * r + 0.587 * g + 0.114 * b > 90) return c;
  return (((r + 255) >> 1) << 16) | (((g + 255) >> 1) << 8) | ((b + 255) >> 1);
};
/** R2 white blob: near-white ADD light (palettes end in 0xffffff) piled into a white sheet over the crew and the foe; dim it to ~78%
 *  (still the brightest thing on screen, never a solid white patch). */
const soft = (c: number): number => {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  if (Math.min(r, g, b) < 0xe0) return c;
  return (((r * 0.78) | 0) << 16) | (((g * 0.78) | 0) << 8) | ((b * 0.78) | 0);
};

type Img = Phaser.GameObjects.Image;
/** One pooled particle: plain numbers, reused forever. */
interface Q {
  img: Img; on: boolean; delay: number; age: number; life: number;
  x0: number; y0: number; x1: number; y1: number; arc: number; ease: number;
  vx: number; vy: number; g: number;
  sx0: number; sy0: number; sx1: number; sy1: number;
  a0: number; a1: number; fin: number; r0: number; r1: number; flick: number; face: boolean;
}

// ---------- textures (painted once per scene) ----------
type Paint = (c: CanvasRenderingContext2D, w: number, h: number) => void;
const TEX: Record<string, [number, number, Paint]> = {
  glow: [64, 64, (c, w) => { const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, w); }],
  ring: [128, 128, (c, w) => { c.strokeStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 14; c.lineWidth = 10; c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 14, 0, 6.2832); c.stroke(); c.shadowBlur = 0; c.lineWidth = 3; c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 14, 0, 6.2832); c.stroke(); }],
  disc: [128, 128, (c, w) => { const g = c.createRadialGradient(w / 2, w / 2, w * 0.1, w / 2, w / 2, w / 2 - 2); g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(0.82, 'rgba(255,255,255,.75)'); g.addColorStop(1, 'rgba(255,255,255,1)'); c.fillStyle = g; c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 2, 0, 6.2832); c.fill(); }],
  beam: [256, 32, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.42, 'rgba(255,255,255,.8)'); g.addColorStop(0.5, '#fff'); g.addColorStop(0.58, 'rgba(255,255,255,.8)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'destination-in'; const e = c.createLinearGradient(0, 0, w, 0); e.addColorStop(0, 'rgba(0,0,0,.2)'); e.addColorStop(0.06, '#000'); e.addColorStop(0.9, '#000'); e.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = e; c.fillRect(0, 0, w, h); }],
  line: [64, 8, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); }],
  shard: [40, 14, (c, w, h) => { c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 4; c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w * 0.3, 1); c.lineTo(w, h / 2); c.lineTo(w * 0.3, h - 1); c.closePath(); c.fill(); }],
  spark: [24, 24, (c, w) => { c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 6; c.beginPath(); for (let i = 0; i < 8; i++) { const r = i % 2 ? 3 : w / 2 - 2, a = (i * Math.PI) / 4; c.lineTo(w / 2 + Math.cos(a) * r, w / 2 + Math.sin(a) * r); } c.closePath(); c.fill(); }],
  spike: [30, 84, (c, w, h) => { c.fillStyle = '#7d7d7d'; c.beginPath(); c.moveTo(w / 2, 0); c.lineTo(w - 1, h); c.lineTo(1, h); c.closePath(); c.fill(); c.fillStyle = '#e6e6e6'; c.beginPath(); c.moveTo(w / 2, 0); c.lineTo(w / 2 + 2, h); c.lineTo(1, h); c.closePath(); c.fill(); c.strokeStyle = '#2b2b2b'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(w / 2, 0); c.lineTo(w - 1, h); c.moveTo(w / 2, 0); c.lineTo(1, h); c.stroke(); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(w / 2, 2); c.lineTo(w / 2 + 1, h * 0.7); c.lineTo(w / 2 - 2, h * 0.7); c.closePath(); c.fill(); }],
  streak: [128, 14, (c, w, h) => { const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.75, 'rgba(255,255,255,.85)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(w / 2, h / 2, w / 2, h / 2 - 2, 0, 0, 6.2832); c.fill(); }],
  bubble: [160, 160, (c, w) => { const r = w / 2 - 4, g = c.createRadialGradient(w / 2, w / 2, r * 0.55, w / 2, w / 2, r); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.85, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,.95)'); c.fillStyle = g; c.beginPath(); c.arc(w / 2, w / 2, r, 0, 6.2832); c.fill(); c.strokeStyle = 'rgba(255,255,255,.22)'; c.lineWidth = 1.5; for (let y = -r; y < r; y += 18) for (let x = -r + ((y / 18) % 2 ? 9 : 0); x < r; x += 18) { if (x * x + y * y > r * r * 0.8) continue; c.beginPath(); for (let i = 0; i < 6; i++) c.lineTo(w / 2 + x + 8 * Math.cos(i * 1.047), w / 2 + y + 8 * Math.sin(i * 1.047)); c.closePath(); c.stroke(); } c.fillStyle = 'rgba(255,255,255,.6)'; c.beginPath(); c.ellipse(w * 0.36, w * 0.3, 16, 8, -0.6, 0, 6.2832); c.fill(); }],
  pool: [128, 48, (c, w, h) => { const g = c.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(0.7, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.save(); c.scale(1, h / w); c.fillStyle = g; c.beginPath(); c.arc(w / 2, w / 2, w / 2, 0, 6.2832); c.fill(); c.restore(); }],
  meteor: [120, 36, (c, w, h) => { const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.7, 'rgba(255,255,255,.7)'); g.addColorStop(1, '#fff'); c.fillStyle = g; c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w - h / 2, 3); c.arc(w - h / 2, h / 2, h / 2 - 3, -1.5708, 1.5708); c.closePath(); c.fill(); }],
  facet: [52, 112, (c, w, h) => { const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.45, 'rgba(255,255,255,.25)'); g.addColorStop(0.55, 'rgba(255,255,255,.7)'); g.addColorStop(1, 'rgba(255,255,255,.2)'); c.fillStyle = g; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(w / 2, 1); c.lineTo(w - 1, h * 0.2); c.lineTo(w - 1, h * 0.8); c.lineTo(w / 2, h - 1); c.lineTo(1, h * 0.8); c.lineTo(1, h * 0.2); c.closePath(); c.fill(); c.stroke(); }],
  chunk: [22, 22, (c) => { c.fillStyle = '#fff'; c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 2; c.beginPath(); c.moveTo(2, 8); c.lineTo(10, 1); c.lineTo(20, 6); c.lineTo(17, 19); c.lineTo(6, 20); c.closePath(); c.fill(); c.stroke(); }],
  bar: [64, 18, (c, w, h) => { const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(1, '#fff'); c.fillStyle = g; c.fillRect(0, 2, w, h - 4); }],
};

// ---------- DOM overlay (text: D5) ----------
const CSS_ID = 'bvx-style';
const CSS = `
.bvx{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:4;font-family:ui-rounded,"SF Pro Rounded","Avenir Next",system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;--a:#ffc864}
.bvx>*{position:absolute;opacity:0;will-change:transform,opacity}
/* QA R3-1: the intro OWNS the battle while it shows: its own root over the battle's HUD and controls (.bvx-top), an opaque dim,
   the fight's numbers and tags hidden (scene), one stacked card (no row can overlap another at any text scale), a tap anywhere skips */
.bvx-top{z-index:8}
.bvx-intro{inset:0;pointer-events:none}
.bvx-intro:not(.on){visibility:hidden}
.bvx-intro.on{pointer-events:auto}
.bvx-dim{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 45%,rgba(8,8,20,.9),rgba(4,4,12,.97))}
.bvx-stripe{position:absolute;left:-8%;width:116%;top:22%;height:46px;transform:rotate(-4deg);background:repeating-linear-gradient(135deg,#0a0910 0 16px,#19141f 16px 32px);border-block:3px solid var(--a);box-shadow:0 0 18px rgba(0,0,0,.6);overflow:hidden}
.bvx-track{position:absolute;left:0;top:0;white-space:nowrap;font-weight:900;font-size:24px;line-height:46px;letter-spacing:.32em;color:var(--a);text-shadow:0 0 10px rgba(0,0,0,.8);will-change:transform}
.bvx-card{position:absolute;left:12px;right:12px;top:calc(22% + 62px);display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center}
.bvx-badge{font-weight:900;font-size:14px;letter-spacing:.3em;color:var(--a)}
.bvx-name{max-width:100%;font-weight:900;font-size:calc(32px*var(--bvx-s,1));letter-spacing:.02em;line-height:1.05;text-shadow:0 3px 0 rgba(0,0,0,.45),0 0 22px var(--a)}
.bvx-title{font-weight:700;font-size:16px;color:#e8e2ff;text-shadow:0 2px 4px rgba(0,0,0,.7)}
.bvx-tease{font-weight:800;font-size:15px;color:var(--a);text-shadow:0 2px 4px rgba(0,0,0,.7)}
.bvx-skip{margin-top:8px;font-size:13px;font-weight:700;color:rgba(255,255,255,.7)}
.bvx-cap{left:50%;top:21%;padding:9px 30px 10px;margin-left:-9999px;white-space:nowrap;font-weight:900;font-size:calc(18px*var(--bvx-s,1));letter-spacing:.04em;color:#fff;text-shadow:0 2px 0 rgba(0,0,0,.5);background:linear-gradient(180deg,#14101c,#07060c);clip-path:polygon(0 18%,4% 6%,9% 14%,15% 0,52% 7%,84% 0,92% 10%,97% 4%,100% 30%,98% 62%,100% 88%,93% 100%,70% 93%,40% 100%,12% 94%,3% 100%,1% 72%,3% 46%)}
.bvx-cap b{color:var(--a);margin-right:8px;font-size:13px;letter-spacing:.2em;vertical-align:2px}
.bvx-ctr{width:44px;height:44px;margin:-22px 0 0 -22px;left:0;top:0;border-radius:50%;display:grid;place-items:center;font-weight:900;font-size:20px;background:radial-gradient(circle at 50% 35%,#2a3166,#0c0f26);border:3px solid #fff;box-shadow:0 0 12px rgba(255,255,255,.35)}
.bvx-ctr.red{border-color:#ff4a3d;color:#ff7a6a;box-shadow:0 0 14px rgba(255,74,61,.7)}
.bvx-clear{inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:rgba(5,6,16,.72)}
.bvx-word{font-weight:900;font-size:44px;letter-spacing:.12em;background:linear-gradient(180deg,#fff6c8 10%,#ffd24a 55%,#ff9c2e);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 3px 0 rgba(0,0,0,.45))}
.bvx-rw{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;max-width:92%}
.bvx-rw span{opacity:0;padding:7px 12px;border-radius:12px;font-weight:800;font-size:15px;background:linear-gradient(180deg,rgba(40,48,100,.95),rgba(16,20,48,.95));border:1px solid rgba(255,214,90,.5)}
.bvx-next{font-weight:700;font-size:14px;color:rgba(255,255,255,.75)}
`;
const hex = (n: number) => '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);

class Overlay {
  root: HTMLElement; intro: HTMLElement; track: HTMLElement; badge: HTMLElement; name: HTMLElement; title: HTMLElement; tease: HTMLElement;
  cap: HTMLElement; ctr: HTMLElement; clear: HTMLElement; rw: HTMLElement; next: HTMLElement;
  private anims: Animation[] = [];
  private nextTimer = 0;
  /** The intro's own root, over the battle's HUD (QA R3-1); the battle layer's root when there is no top host. */
  top: HTMLElement;
  constructor(parent: HTMLElement, private onSkip: () => void, topHost: HTMLElement | null = null) {
    const st = document.getElementById(CSS_ID) ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: CSS_ID }));
    if (st.textContent !== CSS) st.textContent = CSS; // a newer build's rules replace a stale sheet
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    const el = (cls: string, p: HTMLElement, tag = 'div') => { const e = document.createElement(tag); e.className = cls; p.appendChild(e); return e; };
    this.root = el('bvx', parent);
    this.root.dataset.testid = 'boss-vfx';
    this.top = topHost ? el('bvx bvx-top', topHost) : this.root;
    this.intro = el('bvx-intro', this.top); el('bvx-dim', this.intro);
    this.intro.dataset.testid = 'boss-intro';
    const stripe = el('bvx-stripe', this.intro); this.track = el('bvx-track', stripe);
    const card = el('bvx-card', this.intro);
    this.badge = el('bvx-badge', card); this.name = el('bvx-name', card); this.title = el('bvx-title', card); this.tease = el('bvx-tease', card);
    el('bvx-skip', card).textContent = 'Tap to skip';
    this.intro.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.onSkip(); });
    this.cap = el('bvx-cap', this.root); this.ctr = el('bvx-ctr', this.root);
    this.clear = el('bvx-clear', this.root); el('bvx-word', this.clear).textContent = 'CLEARED';
    this.rw = el('bvx-rw', this.clear); this.next = el('bvx-next', this.clear);
  }
  /** Two-stop moves ease out; multi-stop timelines run linear (an overall easing would warp their stops). An element whose last
   *  animation ends transparent is hidden afterwards (visibility), so finished text never sits in the layout under other UI. */
  private run(e: HTMLElement, k: Keyframe[], ms: number, delay = 0): void {
    const n = String((Number(e.dataset.run) || 0) + 1);
    e.dataset.run = n; e.style.visibility = '';
    const a = e.animate(k, { duration: ms, delay, easing: k.length > 2 ? 'linear' : 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
    if (k[k.length - 1].opacity === 0) a.onfinish = () => { if (e.dataset.run === n) e.style.visibility = 'hidden'; };
    this.anims.push(a);
    if (this.anims.length > 24) this.anims.splice(0, this.anims.length - 24);
  }
  /** The battle's layout: the caption sits just under the HUD (not at a fixed 21%), and the text scales with the units. */
  layout(top: number, scale: number): void {
    this.cap.style.top = `${Math.round(top)}px`;
    this.root.style.fontSize = '';
    for (const r of [this.root, this.top]) r.style.setProperty('--bvx-s', String(Math.max(1, Math.min(2.4, scale))));
  }
  showIntro(t: NonNullable<VfxOpts['text']>, accent: number, ms: number): void {
    this.top.style.setProperty('--a', hex(accent));
    const badge = t.badge ?? 'BOSS';
    this.badge.textContent = badge; this.name.textContent = t.name ?? ''; this.title.textContent = t.title ?? ''; this.tease.textContent = t.teaser ?? '';
    this.track.textContent = `${badge} · `.repeat(14); // QA R3-1: the band names the encounter's label (MINI-BOSS / BOSS), as the HUD does
    this.intro.classList.add('on');
    const out = Math.max(160, ms * 0.18);
    this.run(this.intro, [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 1 - out / ms }, { opacity: 0 }], ms);
    this.run(this.track, [{ transform: 'translateX(0)' }, { transform: 'translateX(-38%)' }], ms);
    this.run(this.name, [{ opacity: 0, transform: 'scale(1.9)', easing: 'cubic-bezier(.3,0,.9,.6)' }, { opacity: 1, transform: 'scale(.94)', offset: 0.7, easing: 'ease-out' }, { opacity: 1, transform: 'scale(1)' }], ms * 0.3, ms * 0.12);
    for (const [e, d] of [[this.badge, 0.06], [this.title, 0.3], [this.tease, 0.4]] as const) this.run(e, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], ms * 0.2, ms * d);
    window.setTimeout(() => this.intro.classList.remove('on'), ms);
  }
  skipIntro(): void {
    for (const a of this.anims) if ((a.effect as KeyframeEffect | null)?.target && this.intro.contains((a.effect as KeyframeEffect).target as Node)) a.finish();
    this.intro.classList.remove('on');
  }
  caption(line: string, badge: string, accent: number, ms = 1500): void {
    this.root.style.setProperty('--a', hex(accent));
    const b = document.createElement('b'); b.textContent = badge; this.cap.replaceChildren(b, document.createTextNode(line));
    this.cap.style.marginLeft = '0';
    this.run(this.cap, [{ opacity: 0, transform: 'translateX(-50%) scaleX(.2)' }, { opacity: 1, transform: 'translateX(-50%) scaleX(1.04)', offset: 0.1 }, { opacity: 1, transform: 'translateX(-50%) scaleX(1)', offset: 0.85 }, { opacity: 0, transform: 'translateX(-50%) scaleX(1)' }], ms);
  }
  counter(n: number, at: Pt): void {
    this.ctr.textContent = String(Math.max(0, Math.ceil(n)));
    this.ctr.classList.toggle('red', n <= 3);
    const pos = `translate(${at.x}px,${at.y}px)`;
    if (n <= 0) { this.run(this.ctr, [{ opacity: 1, transform: `${pos} scale(1)` }, { opacity: 0, transform: `${pos} scale(1.8)` }], 260); return; }
    this.run(this.ctr, [{ opacity: 1, transform: `${pos} scale(1.25)` }, { opacity: 1, transform: `${pos} scale(1)` }], 180);
  }
  showClear(rewards: readonly string[], ms: number): void {
    this.rw.replaceChildren(...rewards.slice(0, 6).map((r) => { const s = document.createElement('span'); s.textContent = r; return s; }));
    this.run(this.clear, [{ opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.94 }, { opacity: 0 }], ms);
    this.run(this.clear.firstElementChild as HTMLElement, [{ transform: 'scale(2.2)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 320, 60);
    Array.from(this.rw.children).forEach((c, i) => this.run(c as HTMLElement, [{ opacity: 0, transform: 'translateY(10px) scale(.6)' }, { opacity: 1, transform: 'none' }], 220, 260 + i * 120));
    window.clearInterval(this.nextTimer);
    const end = performance.now() + ms;
    const tick = () => { const s = Math.max(0, Math.ceil((end - performance.now()) / 1000)); const t = `Next floor in ${s}`; if (this.next.textContent !== t) this.next.textContent = t; if (s <= 0) window.clearInterval(this.nextTimer); };
    tick(); this.nextTimer = window.setInterval(tick, 250);
  }
  hideCounter(): void { this.run(this.ctr, [{ opacity: 0 }, { opacity: 0 }], 1); }
  destroy(): void { window.clearInterval(this.nextTimer); for (const a of this.anims) a.cancel(); this.root.remove(); this.top.remove(); }
}

// ---------- the effect system ----------
export class BossVfx {
  private pool: Q[] = [];
  private head = 0;
  private cap: number;
  private qf: number;
  private ov: Overlay | null = null;
  frozen = false;
  /** Where the intro card mounts (over the battle's HUD) and who hears a tap that skipped it: the scene sets both before the first intro. */
  introHost: HTMLElement | null = null; onSkip: (() => void) | null = null;
  /** Last measured update cost (ms) and the worst since the last read (perf proof). */
  costMs = 0; worstMs = 0;

  constructor(private readonly scene: Phaser.Scene, quality: Quality = 'high') {
    this.cap = POOL[quality]; this.qf = QF[quality];
    for (const [k, [w, h, paint]] of Object.entries(TEX)) {
      const key = `bv-${k}`;
      if (scene.textures.exists(key)) continue;
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      paint(cv.getContext('2d')!, w, h);
      scene.textures.addCanvas(key, cv);
    }
    scene.events.on(Phaser.Scenes.Events.UPDATE, this.onUpdate, this);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }
  setQuality(q: Quality): void { this.cap = POOL[q]; this.qf = QF[q]; }
  private lay: [number, number] = [0, 1];
  /** The scene's HUD edge (CSS px) and unit scale: the caption goes under the HUD, the text grows on big screens. */
  layout(top: number, scale: number): void { this.lay = [top, scale]; if (top > 0) this.ov?.layout(top, scale); }
  live(): number { let n = 0; for (const q of this.pool) if (q.on) n++; return n; }
  poolSize(): number { return this.pool.length; }
  private onUpdate(_t: number, dms: number): void { if (!this.frozen) this.update(Math.min(0.05, dms / 1000)); }
  /** Step the simulation (the harness freezes and steps it for exact mid-animation screenshots). */
  advance(ms: number): void { for (let t = 0; t < ms; t += 16) this.update(0.016); }

  private overlay(): Overlay {
    if (!this.ov) { this.ov = new Overlay(this.scene.game.canvas.parentElement ?? document.body, () => { this.ov?.skipIntro(); this.onSkip?.(); }, this.introHost); if (this.lay[0] > 0) this.ov.layout(this.lay[0], this.lay[1]); }
    return this.ov;
  }
  private n(base: number): number { return Math.max(1, Math.round(base * this.qf)); }

  /** A pooled particle with defaults; callers set the fields they need. */
  private q(tex: string, tint: number, blend: number, depth: number, delayMs: number, lifeMs: number, x: number, y: number, s: number, a: number): Q {
    let p: Q | null = null;
    for (let i = 0; i < this.pool.length; i++) { const c = this.pool[(this.head + i) % this.pool.length]; if (!c.on) { p = c; break; } }
    if (!p) {
      if (this.pool.length < this.cap) {
        p = { img: this.scene.add.image(0, 0, 'bv-glow').setVisible(false), on: false, delay: 0, age: 0, life: 1, x0: 0, y0: 0, x1: 0, y1: 0, arc: 0, ease: 0, vx: 0, vy: 0, g: 0, sx0: 1, sy0: 1, sx1: 1, sy1: 1, a0: 1, a1: 0, fin: 0, r0: 0, r1: 0, flick: 0, face: false };
        this.pool.push(p);
      } else { this.head = (this.head + 1) % this.pool.length; p = this.pool[this.head]; }
    }
    p.on = true; p.delay = delayMs / 1000; p.age = 0; p.life = Math.max(0.016, lifeMs / 1000);
    p.x0 = p.x1 = x; p.y0 = p.y1 = y; p.arc = 0; p.ease = 1; p.vx = p.vy = p.g = 0;
    p.sx0 = p.sy0 = p.sx1 = p.sy1 = s; p.a0 = a; p.a1 = 0; p.fin = 0; p.r0 = p.r1 = 0; p.flick = 0; p.face = false;
    p.img.setTexture(`bv-${tex}`).setOrigin(0.5, 0.5).setTint(blend === ADD ? soft(lit(tint)) : tint).setBlendMode(blend).setDepth(depth).setPosition(x, y).setScale(s).setAlpha(0).setRotation(0).setVisible(p.delay <= 0);
    return p;
  }
  private update(dt: number): void {
    const t0 = performance.now();
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.on) continue;
      if (p.delay > 0) { p.delay -= dt; if (p.delay > 0) continue; p.img.setVisible(true); }
      p.age += dt;
      const u = p.age / p.life;
      if (u >= 1) { p.on = false; p.img.setVisible(false); continue; }
      const e = p.ease === 1 ? 1 - (1 - u) * (1 - u) : p.ease === 2 ? u * u : p.ease === 3 ? 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2 : u;
      const x = p.x0 + (p.x1 - p.x0) * e + p.vx * p.age;
      const y = p.y0 + (p.y1 - p.y0) * e - p.arc * 4 * u * (1 - u) + p.vy * p.age + 0.5 * p.g * p.age * p.age;
      let a = (p.a0 + (p.a1 - p.a0) * u) * (p.fin > 0 && u < p.fin ? u / p.fin : 1);
      if (p.flick) a *= 0.55 + 0.45 * Math.sin(p.age * p.flick);
      p.img.setPosition(x, y).setScale(p.sx0 + (p.sx1 - p.sx0) * e, p.sy0 + (p.sy1 - p.sy0) * e).setAlpha(a < 0 ? 0 : a);
      if (p.face) p.img.setRotation(Math.atan2(p.y1 - p.y0 - p.arc * 4 * (1 - 2 * u) + p.vy + p.g * p.age, p.x1 - p.x0 + p.vx));
      else if (p.r0 !== p.r1) p.img.setRotation(p.r0 + (p.r1 - p.r0) * u);
    }
    this.costMs = performance.now() - t0;
    if (this.costMs > this.worstMs) this.worstMs = this.costMs;
  }
  clear(): void { for (const p of this.pool) { p.on = false; p.img.setVisible(false); } this.ov?.hideCounter(); }
  destroy(): void {
    this.scene.events.off(Phaser.Scenes.Events.UPDATE, this.onUpdate, this);
    for (const p of this.pool) p.img.destroy();
    this.pool.length = 0;
    this.ov?.destroy(); this.ov = null;
  }

  // ----- building blocks -----
  private glow(x: number, y: number, tint: number, s0: number, s1: number, a: number, at: number, life: number, k: number): Q {
    const p = this.q('glow', tint, ADD, D_AIR, at, life, x, y, s0 * k, a);
    p.sx1 = p.sy1 = s1 * k; p.fin = 0.12; return p;
  }
  private burst(x: number, y: number, n: number, cols: Palette, at: number, k: number, speed = 1): void {
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * 6.2832, v = rnd(90, 300) * speed * k;
      const p = this.q('spark', cols[i % 3], ADD, D_AIR, at, rnd(260, 420), x, y, rnd(0.45, 0.85) * k, 1);
      p.vx = Math.cos(ang) * v; p.vy = Math.sin(ang) * v - 50 * k; p.g = 420 * k; p.sx1 = p.sy1 = 0.1 * k; p.r1 = rnd(-3, 3);
    }
  }
  /** A flattened ring ON the ground (an ellipse 0.24 as tall as wide). */
  private groundRing(x: number, y: number, tint: number, w0: number, w1: number, at: number, life: number, a = 0.95): Q {
    const p = this.q('ring', tint, ADD, D_GROUND, at, life, x, y, w0 / 128, a);
    p.sy0 = p.sx0 * 0.24; p.sx1 = w1 / 128; p.sy1 = p.sx1 * 0.24; return p;
  }
  /** A dark soft puff under a bright effect: ADD light needs contrast on dawn and cloud skies. */
  private dark(x: number, y: number, size: number, at: number, life: number, k: number, a = 0.4): Q {
    const p = this.q('glow', 0x1a0d22, NORMAL, D_AIR - 0.1, at, life, x, y, size * 0.6 * k, a); p.sx1 = p.sy1 = size * k; p.fin = 0.1; return p;
  }
  private flash(x: number, y: number, tint: number, size: number, at: number, k: number, o: VfxOpts): void {
    this.dark(x, y, size * 1.3, at, 320, k, 0.32);
    this.glow(x, y, tint, size * 0.5, size * 1.4, o.reduceFlashing ? 0.35 : 0.9, at, 220, k);
    this.glow(x, y, 0xffffff, size * 0.2, size * 0.6, o.reduceFlashing ? 0.3 : 1, at, 140, k);
  }
  private shake(o: VfxOpts, ms: number, at: number, i = 0.005): void {
    if (o.reduceMotion) return;
    const cam = this.scene.cameras.main;
    if (at <= 0) cam.shake(ms, i); else this.scene.time.delayedCall(at, () => cam.shake(ms, i));
  }

  /** The ground telegraph: a disc under each target that FILLS to its rim over the wind-up; the fill end = the Guard moment.
   *  Sweep moves (gust, dash, ground-ring) use a bar sweeping along the ground instead. A Charge's tail goes red. */
  telegraph(o: VfxOpts, style: 'disc' | 'bar', tg: readonly Pt[] = o.targets ?? []): void {
    const k = o.k ?? 1, T = o.ms ?? 0;
    if (T <= 0) return;
    const col = o.unblockable ? RED : TELE;
    if (style === 'bar' && tg.length) {
      const x1 = Math.min(...tg.map((t) => t.x)) - 30 * k, x0 = o.from.x - 40 * k, len = Math.max(20, x0 - x1);
      const base = this.q('bar', 0x2a0a0a, NORMAL, D_GROUND - 0.05, 0, T, x0, o.ground - 1 * k, 1, 0.35);
      base.img.setOrigin(1, 0.5); base.sx0 = base.sx1 = len / 64; base.sy0 = base.sy1 = 0.8 * k; base.a1 = 0.45; base.fin = 0.1;
      const b = this.q('bar', col, ADD, D_GROUND, 0, T, x0, o.ground - 1 * k, 1, 0.8);
      b.img.setOrigin(1, 0.5); b.sx0 = 0.01; b.sx1 = len / 64; b.sy0 = b.sy1 = 0.55 * k; b.a1 = 1; b.ease = 0; b.fin = 0.08;
      const edge = this.q('glow', 0xffffff, ADD, D_GROUND + 0.05, 0, T, x0, o.ground - 1 * k, 0.5 * k, 0.9); edge.x1 = x0 - len; edge.ease = 0; edge.sy0 = edge.sy1 = 0.35 * k; edge.a1 = 1;
      if (o.unblockable) { const red = this.q('bar', RED, ADD, D_GROUND, T * 0.6, T * 0.4, x0, o.ground - 2 * k, 1, 0.9); red.img.setOrigin(1, 0.5); red.sx0 = red.sx1 = len / 64; red.sy0 = red.sy1 = 1.1 * k; red.a1 = 1; red.flick = 40; }
    } else {
      for (const t of tg) {
        const w = 104 * k;
        const base = this.q('disc', 0x2a0a0a, NORMAL, D_GROUND - 0.05, 0, T, t.x, t.y, w / 128, 0.25);
        base.sy0 = base.sy1 = (w / 128) * 0.3; base.a1 = 0.4; base.fin = 0.1;
        const fill = this.q('disc', col, ADD, D_GROUND, 0, T, t.x, t.y, 0.02, 0.6);
        fill.sy0 = 0.006; fill.sx1 = w / 128; fill.sy1 = (w / 128) * 0.3; fill.a1 = 0.95; fill.ease = 0;
        const rim = this.q('ring', col, ADD, D_GROUND, 0, T, t.x, t.y, w / 128, 0.7);
        rim.sy0 = rim.sy1 = (w / 128) * 0.3; rim.a1 = 1; rim.fin = 0.1;
        this.groundRing(t.x, t.y, 0xffffff, w, w * 1.25, T, 200, 1); // the "now" ping
        if (o.unblockable) { const red = this.q('disc', RED, ADD, D_GROUND, T * 0.6, T * 0.4, t.x, t.y, w / 128, 0.9); red.sy0 = red.sy1 = (w / 128) * 0.32; red.a1 = 1; red.flick = 40; }
      }
    }
    // a feint's fake glint, at the Guardian (not on the ground)
    if (o.twist === 'feint' && o.feintMs !== undefined) {
      this.glow(o.from.x, o.from.y, 0xffffff, 0.3, 1.8, 0.95, o.feintMs, 240, k);
      const s = this.q('spark', 0xffffff, ADD, D_AIR, o.feintMs, 260, o.from.x, o.from.y, 0.4 * k, 1); s.sx1 = s.sy1 = 2.2 * k; s.r1 = 1.2;
    }
  }

  // ----- the effects -----
  play(id: FxId, o: VfxOpts): void {
    const k = o.k ?? 1, T = Math.max(0, o.ms ?? 0), pal: Palette = o.palette ?? [0xffd36b, 0xffffff, 0xffffff];
    const tg = o.targets && o.targets.length ? o.targets : [{ x: o.from.x - 220 * k, y: o.ground }];
    const hit = (t: Pt) => ({ x: t.x, y: t.y - 34 * k });
    const tele = o.telegraph ?? T > 0;
    const fs = tg.length > 1 ? 0.6 : 1; // noise budget: an all-party hit keeps each flash small so the crew stays readable
    const sweep = id === 'gust' || id === 'dash' || id === 'ground-ring';
    if (tele && id !== 'intro' && id !== 'caption' && id !== 'counter' && id !== 'clear' && id !== 'enrage' && id !== 'telegraph') this.telegraph(o, sweep ? 'bar' : 'disc', tg);
    const lands = o.twist === 'double' ? [T, T + 250] : [T];
    const imp = id in VFX_IMPACT_MS ? VFX_IMPACT_MS[id as VfxId] : 300;
    // the wind-up glow at the Guardian, for every attack
    if (T > 0 && id !== 'telegraph' && id !== 'pulse') {
      const g = this.glow(o.from.x, o.from.y, pal[0], 0.3, 1.5, 0.75, 0, T, k); g.ease = 2;
      for (let i = 0; i < this.n(8); i++) { const a = Math.random() * 6.2832, r = rnd(40, 80) * k; const p = this.q('spark', pal[i % 3], ADD, D_AIR, rnd(0, T * 0.6), T * 0.4, o.from.x + Math.cos(a) * r, o.from.y + Math.sin(a) * r, 0.5 * k, 0.9); p.x1 = o.from.x; p.y1 = o.from.y; p.ease = 2; p.a1 = 0.6; }
    }
    switch (id) {
      case 'telegraph': this.telegraph(o, 'disc', tg); break;
      case 'beam': case 'prism': {
        for (const L of lands) for (let ti = 0; ti < tg.length; ti++) {
          const h = hit(tg[ti]);
          if (id === 'prism') {
            // one beam into the split point, then a fan of coloured rays to every target
            const sx = (o.from.x + h.x) / 2 + 20 * k, sy = Math.min(o.from.y, h.y) - 30 * k;
            if (ti === 0) { this.ray(o.from, { x: sx, y: sy }, 0xffffff, L, imp, k, 1.1); this.glow(sx, sy, 0xffffff, 0.6, 2.2, 0.95, L, imp, k); }
            const fan = tg.length > 1 ? 1 : this.n(3);
            for (let f = 0; f < fan; f++) this.ray({ x: sx, y: sy }, { x: h.x + (f - (fan - 1) / 2) * 16 * k, y: h.y + (f - (fan - 1) / 2) * 6 * k }, pal[f % 3], L + 30, imp, k, 0.75);
          } else this.ray(o.from, h, pal[0], L, imp, k, tg.length > 1 ? 0.8 : 1.2);
          this.flash(h.x, h.y, pal[2], 2.4 * fs, L, k, o);
          this.burst(h.x, h.y, this.n(10 * fs), pal, L, k);
        }
        break;
      }
      case 'ground-ring': {
        const x0 = o.from.x - 20 * k, xt = tg.reduce((s, t) => s + t.x, 0) / tg.length;
        for (const L of lands) {
          for (let r = 0; r < this.n(3); r++) {
            const p = this.groundRing(x0, o.ground, r ? pal[r % 3] : 0xffffff, 60 * k, 260 * k, L - 140 + r * 60, imp + 140, 0.95 - r * 0.2);
            p.x1 = xt; p.ease = 1;
          }
          for (let i = 0; i < this.n(10); i++) { const x = x0 + (xt - x0) * (i / 9); const d = this.q('glow', 0xd8d0c0, NORMAL, D_GROUND + 0.1, L - 140 + i * 18, 420, x, o.ground - 4 * k, 0.5 * k, 0.4); d.vy = -40 * k; d.sx1 = d.sy1 = 1.1 * k; }
          for (const t of tg) { this.groundRing(t.x, t.y, pal[2], 40 * k, 150 * k, L, imp, 1); this.burst(t.x, t.y - 10 * k, this.n(6), pal, L, k, 0.8); }
        }
        this.shake(o, 120, T, 0.004);
        break;
      }
      case 'meteor': {
        const n = Math.max(tg.length, this.n(3));
        for (const L of lands) for (let i = 0; i < n; i++) {
          const t = tg[i % tg.length], dx = i >= tg.length ? rnd(-40, 40) * k : 0, fall = 260;
          const m = this.q('meteor', pal[i % 2], ADD, D_AIR, Math.max(0, L - fall), fall, t.x + dx + 140 * k, t.y - 300 * k, (i === 0 ? 1.1 : 0.7) * k, 1);
          m.x1 = t.x + dx; m.y1 = t.y - 8 * k; m.ease = 2; m.face = true; m.a1 = 1;
          const halo = this.glow(t.x + dx + 140 * k, t.y - 300 * k, pal[0], 1, 1, 0.6, Math.max(0, L - fall), fall, k); halo.x1 = t.x + dx; halo.y1 = t.y - 8 * k; halo.ease = 2; halo.a1 = 0.8;
          this.flash(t.x + dx, t.y - 12 * k, pal[2], (i === 0 ? 2 : 1.3) * fs, L, k, o);
          this.groundRing(t.x + dx, t.y, pal[0], 30 * k, 140 * k, L, imp, 1);
          this.burst(t.x + dx, t.y - 8 * k, this.n(8), pal, L, k, 1.1);
        }
        this.shake(o, 110, T, 0.005);
        break;
      }
      case 'venom-pool': {
        const hold = o.hold ?? 1400;
        for (const t of tg) {
          const blob = this.q('glow', pal[0], ADD, D_AIR, Math.max(0, T - 300), 300, o.from.x - 30 * k, o.from.y, 0.9 * k, 0.95);
          blob.x1 = t.x; blob.y1 = t.y - 20 * k; blob.arc = 80 * k; blob.ease = 0; blob.a1 = 0.95;
          const sludge = this.q('pool', pal[1], NORMAL, D_GROUND - 0.05, T, hold, t.x, t.y, 0.6 * k, 0.6); sludge.sx1 = sludge.sy1 = 1.3 * k; sludge.a1 = 0;
          const pool = this.q('pool', pal[0], ADD, D_GROUND, T, hold, t.x, t.y, 0.55 * k, 0.9);
          pool.sx1 = pool.sy1 = 1.15 * k; pool.a1 = 0;
          this.groundRing(t.x, t.y, pal[0], 30 * k, 150 * k, T, 300, 1);
          const rim = this.q('pool', pal[1], ADD, D_GROUND, T, hold * 0.7, t.x, t.y, 0.1 * k, 0.5); rim.sx1 = rim.sy1 = 1.35 * k; rim.a1 = 0;
          this.flash(t.x, t.y - 18 * k, pal[1], 2 * fs, T, k, o);
          for (let i = 0; i < this.n(10); i++) { const b = this.q('glow', pal[i % 2], ADD, D_AIR, T + rnd(0, hold * 0.7), rnd(380, 620), t.x + rnd(-36, 36) * k, t.y - 2 * k, rnd(0.15, 0.3) * k, 0.9); b.vy = -rnd(30, 70) * k; b.sx1 = b.sy1 = 0.05; }
        }
        break;
      }
      case 'chain': {
        for (const L of lands) {
          let a: Pt = o.from;
          for (const t of tg) { const b = hit(t); this.bolt(a, b, pal, L, imp, k); this.flash(b.x, b.y, pal[2], 1.8, L, k, o); this.burst(b.x, b.y, this.n(6), pal, L, k); a = b; }
          this.glow(o.from.x, o.from.y, pal[1], 0.8, 2.4, 0.9, L, imp, k);
        }
        break;
      }
      case 'shield': {
        const hold = o.hold ?? 2400, x = o.from.x, y = o.from.y;
        if (o.state === 'break') {
          this.flash(x, y, 0xffffff, 4, 0, k, o);
          this.groundRing(x, o.ground, pal[0], 80 * k, 320 * k, 0, imp, 1);
          for (let i = 0; i < this.n(16); i++) { const a = Math.random() * 6.2832, v = rnd(160, 420) * k; const c = this.q('chunk', pal[i % 3], NORMAL, D_AIR, 0, rnd(520, 820), x + Math.cos(a) * 70 * k, y + Math.sin(a) * 70 * k, rnd(0.7, 1.3) * k, 1); c.vx = Math.cos(a) * v; c.vy = Math.sin(a) * v - 140 * k; c.g = 900 * k; c.r1 = rnd(-9, 9); c.a1 = 0.6; }
          this.burst(x, y, this.n(14), pal, 0, k, 1.4);
          this.shake(o, 140, 0, 0.006);
        } else {
          const b = this.q('bubble', pal[0], ADD, D_AIR, 0, hold, x, y, 0.3 * k, 0.95); b.sx1 = b.sy1 = 1.25 * k; b.ease = 3; b.a1 = 0.5;
          const b2 = this.q('bubble', pal[1], ADD, D_AIR, 120, hold - 120, x, y, 1.05 * k, 0.5); b2.sx1 = b2.sy1 = 1.3 * k; b2.r1 = 0.6; b2.a1 = 0.15;
          this.groundRing(x, o.ground, pal[0], 120 * k, 200 * k, 0, 600, 0.8);
          for (let i = 0; i < this.n(10); i++) { const a = Math.random() * 6.2832; const s = this.q('spark', pal[2], ADD, D_AIR, rnd(0, hold * 0.8), 360, x + Math.cos(a) * 92 * k, y + Math.sin(a) * 92 * k, 0.6 * k, 0.9); s.sx1 = s.sy1 = 0.1; }
        }
        break;
      }
      case 'enrage': {
        const hold = o.hold ?? 1600, x = o.from.x, y = o.from.y;
        const dk = this.q('glow', 0x3a0610, NORMAL, 1.9, 0, hold, x, y, 4.2 * k, 0.5); dk.sx1 = dk.sy1 = 5.2 * k; dk.fin = 0.15; dk.a1 = 0.25;
        for (let i = 0; i < 4; i++) { const g = this.glow(x, y, i % 2 ? pal[1] : 0xff3b22, 4.2, 6.6, 0.9, i * (hold / 4), hold / 4 + 300, k); g.fin = 0.3; g.a1 = 0.3; g.img.setDepth(1.95); }
        this.groundRing(x, o.ground, 0xff4a3d, 100 * k, 320 * k, 0, imp, 1);
        for (let i = 0; i < this.n(10); i++) { const f = this.q('glow', i % 2 ? 0xff7a3d : 0xff3b22, ADD, D_GROUND + 0.1, rnd(0, hold * 0.8), rnd(380, 560), x + rnd(-90, 90) * k, o.ground - 6 * k, 0.6 * k, 0.8); f.vy = -60 * k; f.sx1 = 0.2 * k; f.sy1 = 1.4 * k; }
        for (let i = 0; i < this.n(26); i++) { const e = this.q('spark', i % 3 ? 0xff7a3d : pal[2], ADD, D_AIR, rnd(0, hold * 0.85), rnd(500, 800), x + rnd(-70, 70) * k, o.ground - rnd(0, 30) * k, rnd(0.35, 0.7) * k, 1); e.vy = -rnd(90, 170) * k; e.vx = rnd(-14, 14) * k; e.sx1 = e.sy1 = 0.1; e.r1 = rnd(-4, 4); }
        break;
      }
      case 'gust': {
        for (const L of lands) {
          const xt = Math.min(...tg.map((t) => t.x));
          for (let i = 0; i < this.n(12); i++) {
            const y = o.ground - rnd(6, 110) * k, fly = rnd(220, 320);
            const s = this.q('streak', pal[i % 3], ADD, D_AIR, Math.max(0, L - fly + rnd(-40, 40)), fly + 80, o.from.x - 40 * k, y, 1, 1);
            s.x1 = xt - rnd(10, 80) * k; s.sx0 = rnd(0.8, 1.2) * k; s.sx1 = rnd(2.2, 3.4) * k; s.sy0 = s.sy1 = rnd(0.28, 0.5) * k; s.ease = 2; s.r0 = s.r1 = Math.PI; s.a1 = 0.3;
          }
          for (const t of tg) for (let r = 0; r < (tg.length > 1 ? 1 : 2); r++) { const w = this.q('ring', pal[r], ADD, D_AIR, L - 60 + r * 70, 300, t.x, t.y - 46 * k, 0.5 * k, tg.length > 1 ? 0.5 : 0.9); w.sy0 = 0.18 * k; w.sx1 = 1.2 * k; w.sy1 = 0.45 * k; w.r0 = 0; w.r1 = 2.4; w.a1 = 0; }
          for (const t of tg) { this.flash(t.x, t.y - 30 * k, pal[2], 1.6 * fs, L, k, o); this.burst(t.x, t.y - 30 * k, this.n(5), pal, L, k, 0.7); }
        }
        break;
      }
      case 'shards': {
        for (const L of lands) for (const t of tg) {
          for (let i = 0; i < this.n(7); i++) {
            const fly = 280, h = hit(t);
            const s = this.q('shard', pal[i % 3], ADD, D_AIR, Math.max(0, L - fly + i * 14), fly, o.from.x - 20 * k, o.from.y + rnd(-20, 20) * k, rnd(0.8, 1.2) * k, 1);
            s.x1 = h.x + rnd(-14, 14) * k; s.y1 = h.y + rnd(-10, 10) * k; s.arc = rnd(60, 120) * k; s.ease = 0; s.face = true; s.a1 = 1;
          }
          this.flash(t.x, t.y - 34 * k, pal[2], 1.8, L, k, o);
          this.burst(t.x, t.y - 34 * k, this.n(8), pal, L, k);
        }
        break;
      }
      case 'thorns': {
        const xt = Math.min(...tg.map((t) => t.x)) - 20 * k, x0 = o.from.x - 50 * k, n = this.n(12);
        for (const L of lands) {
          for (let i = 0; i < n; i++) {
            const u = i / (n - 1), x = x0 + (xt - x0) * u, at = L - 220 * (1 - u);
            const life = L + imp - Math.max(0, at);
            const s = this.q('spike', pal[i % 2], NORMAL, D_SPIKE, Math.max(0, at), life, x + rnd(-6, 6) * k, o.ground + 3 * k, 1, 1);
            s.img.setOrigin(0.5, 1); s.sx0 = s.sx1 = rnd(1.1, 1.6) * k; s.sy0 = 0.05 * k; s.sy1 = rnd(1, 1.5) * k * (0.7 + 0.7 * u); s.ease = 3; s.a1 = 0.7; s.r0 = s.r1 = rnd(-0.22, 0.22);
            const tip = this.q('glow', pal[1], ADD, D_SPIKE + 0.05, Math.max(0, at), Math.min(life, 260), x, o.ground - 6 * k, 0.9 * k, 0.8); tip.sy0 = tip.sy1 = 0.4 * k; tip.a1 = 0;
            const crack = this.q('glow', 0x1a0d10, NORMAL, D_GROUND, Math.max(0, at), life, x, o.ground + 1 * k, 0.7 * k, 0.45); crack.sy0 = crack.sy1 = 0.18 * k; crack.a1 = 0;
          }
          for (const t of tg) { this.burst(t.x, t.y - 20 * k, this.n(8 * fs), pal, L, k); this.flash(t.x, t.y - 20 * k, pal[2], 1.6 * fs, L, k, o); }
        }
        this.shake(o, 90, T, 0.003);
        break;
      }
      case 'pulse': {
        // a charge-up (contracting rings + a growing core) or a bomb (pulses evenly spaced; the last one IS the landing)
        const n = o.pulses ?? 0, at: Pt = n ? { x: (tg[0].x + o.from.x) / 2 - 30 * k, y: o.ground - 18 * k } : o.from;
        if (n) {
          const seed = this.q('glow', pal[0], NORMAL, D_AIR, 0, T + imp, at.x, at.y, 0.7 * k, 0.95); seed.a1 = 0.9;
          const rim = this.q('ring', pal[1], ADD, D_AIR + 0.05, 0, T + imp, at.x, at.y, 0.3 * k, 0.9); rim.sx1 = rim.sy1 = 0.42 * k; rim.flick = 18; rim.a1 = 1;
          for (let i = 1; i <= n; i++) {
            const tp = (T * i) / n, last = i === n;
            this.groundRing(at.x, o.ground, last ? 0xffffff : pal[1], 30 * k, (last ? 240 : 120 + i * 30) * k, tp, last ? imp : 260, 1);
            this.glow(at.x, at.y, last ? 0xffffff : pal[1], 0.5, last ? 3.2 : 1.6, last ? 0.95 : 0.7, tp, last ? imp : 220, k);
          }
          this.burst(at.x, at.y, this.n(14), pal, T, k, 1.3);
          this.shake(o, 120, T, 0.005);
        } else {
          const core = this.glow(at.x, at.y, pal[0], 0.4, 2.6, 0.9, 0, T, k); core.ease = 2; core.flick = 30;
          for (let i = 0; i < this.n(5); i++) { const r = this.q('ring', pal[i % 2], ADD, D_AIR, (T * i) / 5, T / 4, at.x, at.y, 2.4 * k, 0.15); r.sx1 = r.sy1 = 0.3 * k; r.a1 = 0.9; r.ease = 2; }
          this.groundRing(o.from.x, o.ground, pal[0], 300 * k, 60 * k, 0, T, 0.25);
          this.flash(at.x, at.y, 0xffffff, 4, T, k, o);
          for (const t of tg) { this.groundRing(t.x, t.y, pal[0], 40 * k, 180 * k, T, imp, 1); this.burst(t.x, t.y - 20 * k, this.n(6), pal, T, k); }
          this.shake(o, 130, T, 0.006);
        }
        break;
      }
      case 'mirror': {
        const hold = o.hold ?? 3000, n = this.n(5);
        for (let i = 0; i < n; i++) {
          const ang = -0.9 + (1.8 * i) / Math.max(1, n - 1), x = o.from.x - 70 * k - Math.cos(ang) * 10 * k, y = o.from.y + Math.sin(ang) * 70 * k;
          const f = this.q('facet', pal[i % 3], ADD, D_AIR, T + i * 40, hold, o.from.x, o.from.y, 0.2 * k, 0.85); f.x1 = x; f.y1 = y; f.sx1 = 0.8 * k; f.sy1 = 0.8 * k; f.ease = 3; f.r0 = 0; f.r1 = ang * 0.25; f.a1 = 0.35;
          const sheen = this.q('glow', 0xffffff, ADD, D_AIR, T + 300 + i * 90, 260, x, y - 30 * k, 0.4 * k, 0.9); sheen.y1 = y + 30 * k; sheen.a1 = 0;
        }
        this.flash(o.from.x - 70 * k, o.from.y, pal[0], 3, T, k, o);
        break;
      }
      case 'dash': {
        for (const L of lands) {
          const xt = Math.min(...tg.map((t) => t.x)) + 40 * k;
          for (let i = 0; i < this.n(9); i++) {
            const y = o.ground - rnd(20, 100) * k, s = this.q('streak', i < 3 && o.unblockable ? RED : pal[i % 3], ADD, D_AIR, Math.max(0, L - 260 + i * 12), 300, o.from.x + 30 * k, y, 1, 1);
            s.x1 = xt; s.sx0 = 0.8 * k; s.sx1 = 3.2 * k; s.sy0 = s.sy1 = rnd(0.35, 0.7) * k; s.ease = 2; s.r0 = s.r1 = Math.PI; s.a1 = 0.15;
          }
          const head = this.glow(o.from.x, o.ground - 60 * k, o.unblockable ? RED : pal[0], 1.6, 2.2, 0.9, Math.max(0, L - 260), 280, k); head.x1 = xt; head.ease = 2;
          for (const t of tg) { this.flash(t.x, t.y - 34 * k, o.unblockable ? RED : pal[2], 2.4 * fs, L, k, o); this.burst(t.x, t.y - 34 * k, this.n(10), pal, L, k, 1.2); this.groundRing(t.x, t.y, pal[0], 30 * k, 130 * k, L, imp, 1); }
        }
        this.shake(o, 120, T, o.unblockable ? 0.008 : 0.004);
        break;
      }
      case 'intro': {
        const ms = Math.min(1500, o.ms || 1200), t = o.text ?? {};
        this.overlay().showIntro(t, pal[0], ms);
        // a light sweep across the arena, a ring burst at the Guardian's feet and an 80 ms rumble
        const sw = this.q('beam', pal[0], ADD, D_AIR, 80, ms * 0.5, -60 * k, o.from.y, 1, 0.6); sw.x1 = this.scene.scale.width + 60 * k; sw.sx0 = sw.sx1 = 1.4 * k; sw.sy0 = sw.sy1 = 7 * k; sw.r0 = sw.r1 = 1.4; sw.ease = 0; sw.a1 = 0.4;
        this.groundRing(o.from.x, o.ground, pal[0], 60 * k, 340 * k, ms * 0.12, imp, 1);
        this.glow(o.from.x, o.from.y, pal[0], 1, 4, 0.7, ms * 0.12, imp, k);
        this.shake(o, 80, ms * 0.12, 0.006);
        break;
      }
      case 'caption': this.overlay().caption(o.text?.line ?? o.text?.name ?? '', o.text?.badge ?? 'SIGNATURE', pal[0], o.ms || 1500); break;
      case 'counter': this.overlay().counter(o.count ?? 0, o.from); break;
      case 'clear': this.overlay().showClear(o.rewards ?? [], o.ms || 2400); break;
    }
  }
  skipIntro(): void { this.ov?.skipIntro(); }

  /** A beam: a coloured body and a white core, from a to b, landing at `at`. */
  private ray(a: Pt, b: Pt, tint: number, at: number, life: number, k: number, w: number): void {
    const len = Math.hypot(b.x - a.x, b.y - a.y), rot = Math.atan2(b.y - a.y, b.x - a.x);
    for (const [col, sy, al] of [[tint, 3.4 * w, 0.4], [tint, 1.5 * w, 0.95], [0xffffff, 0.5 * w, 1]] as const) {
      const p = this.q('beam', col, ADD, D_AIR, Math.max(0, at - 40), life + 40, a.x, a.y, 1, al);
      p.img.setOrigin(0, 0.5); p.r0 = p.r1 = rot; p.img.setRotation(rot); p.sx0 = p.sx1 = len / 256; p.sy0 = sy * k; p.sy1 = 0.05 * k; p.ease = 2; p.a1 = 0; p.fin = 0.12;
    }
  }
  /** Chain lightning a -> b: jagged segments, two flickers with fresh offsets. */
  private bolt(a: Pt, b: Pt, pal: Palette, at: number, life: number, k: number): void {
    const segs = this.n(7);
    for (let f = 0; f < 3; f++) {
      let px = a.x, py = a.y;
      for (let i = 1; i <= segs; i++) {
        const u = i / segs, j = i === segs ? 0 : rnd(-18, 18) * k;
        const nx = a.x + (b.x - a.x) * u + j * 0.4, ny = a.y + (b.y - a.y) * u + j;
        const len = Math.hypot(nx - px, ny - py), rot = Math.atan2(ny - py, nx - px);
        for (const [col, sy] of [[pal[f % 2], 4.2], [0xffffff, 1.3]] as const) {
          const s = this.q('line', col, ADD, D_AIR, at + f * 70, life - f * 50, px, py, 1, 1);
          s.img.setOrigin(0, 0.5); s.r0 = s.r1 = rot; s.img.setRotation(rot); s.sx0 = s.sx1 = (len + 2) / 64; s.sy0 = s.sy1 = sy * k; s.a1 = 0; s.flick = 70;
        }
        if (f === 0 && i < segs) this.glow(nx, ny, pal[0], 0.3, 0.7, 0.8, at, life * 0.6, k);
        px = nx; py = ny;
      }
    }
  }
}

const SYS = new WeakMap<Phaser.Scene, BossVfx>();
/** The scene's BossVfx (created on first use). */
export function vfxOf(scene: Phaser.Scene, quality?: Quality): BossVfx {
  let v = SYS.get(scene);
  if (!v) { v = new BossVfx(scene, quality ?? 'high'); SYS.set(scene, v); scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => SYS.delete(scene)); }
  else if (quality) v.setQuality(quality);
  return v;
}
/** Play one effect. Attack ids land at `opts.ms` (the wind-up) with their telegraph; see VfxOpts. */
export function play(scene: Phaser.Scene, id: FxId, opts: VfxOpts): void {
  vfxOf(scene, opts.quality).play(id, opts);
}
