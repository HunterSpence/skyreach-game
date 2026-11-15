/**
 * Pure FX policy (no Phaser, no DOM): what each graphics setting allows, flash safety, hit-stop and the per-band look.
 * The scene, weather and post layers ask these; tests/unit/fx-*.test.ts pin them. Spec: docs/design/graphics-and-settings.md.
 */
import { AUTO_GLOW_MIN_SCALE, FLASH_MAX_AREA, FLASH_MAX_PER_S, HITSTOP_MS, PARTICLE_CAP, type DamageNumbers, type GlowLevel, type ParticleLevel, type RenderRes, type ResolvedGfx } from '../core/gfx';

/** Auto's glow turns off at or below AUTO_GLOW_MIN_SCALE (a struggling device); every other preset keeps its own value. Only while
 *  Auto's resolution is adaptive ('auto'): a detected profile pins it, and a 1x laptop screen must not lose its glow on a guess. */
export const effectiveGlow = (g: ResolvedGfx, renderScale: number): GlowLevel =>
  g.preset === 'auto' && g.resolution === 'auto' && renderScale <= AUTO_GLOW_MIN_SCALE ? 'off' : g.glow;

/** Auto on a struggling device (render scale <= AUTO_GLOW_MIN_SCALE): glow off, weather at half density, flat numbers.
 *  Measured in G6's WebKit: the ambient sprites and the gradient-number repaint were the last ~2-3 ms over the old battle. */
export const autoLean = (g: ResolvedGfx, renderScale: number): boolean => g.preset === 'auto' && g.resolution === 'auto' && renderScale <= AUTO_GLOW_MIN_SCALE;

/** 'auto' = adaptive (null); a number pins the backing scale, never above the DPR cap or the device's own ratio. */
export const pinnedScale = (r: RenderRes, dprCap: number, dpr: number): number | null =>
  r === 'auto' ? null : Math.max(1, Math.min(r, dprCap, dpr));

/** The canvas render-rate cap: the setting's 30 wins; at 60 the adaptive tier decides (0 = no cap). */
export const fpsCap = (fps: 60 | 30, tier: number): number => (fps === 30 ? 30 : tier);
/** Settings > Frame rate (frameCap 30 / 60 / 120; 120 = up to the display): 30 caps; 60 caps a faster display (hz > 75) and otherwise
 *  leaves the adaptive tier in charge (a 60 limit on a 60 Hz display can only drop frames); 120 = the adaptive tier only. 0 = no cap. */
export const frameLimit = (frameCap: 30 | 60 | 120, tier: number, hz: number): number =>
  frameCap === 30 ? 30 : frameCap === 60 ? tier || (hz > 75 ? 60 : 0) : tier;

/** Gold floaters always show; the rolling damage total and crit callouts follow the setting. */
export const showsNumber = (mode: DamageNumbers, kind: 'damage' | 'crit' | 'gold'): boolean =>
  kind === 'gold' || mode === 'all' || (mode === 'crits' && kind === 'crit');

/** Weather takes 15% of the particle cap (Medium 27, about the 26 ambient motes the battle had before); hit/kill effects get
 *  the rest. Total never exceeds PARTICLE_CAP. */
export function particleBudget(level: ParticleLevel, weather: boolean): { fx: number; weather: number } {
  const cap = PARTICLE_CAP[level], w = weather ? Math.round(cap * 0.15) : 0;
  return { fx: cap - w, weather: w };
}

/** Flash safety: at most FLASH_MAX_PER_S flash onsets in any 1 s, none under Reduce flashing. */
export class FlashLimiter {
  private onsets: number[] = [];
  constructor(private readonly maxPerS = FLASH_MAX_PER_S) {}
  /** True when a flash may start at `now` (ms); a granted flash is recorded. */
  allow(now: number, reduceFlashing: boolean): boolean {
    if (reduceFlashing) return false;
    while (this.onsets.length && now - this.onsets[0] >= 1000) this.onsets.shift();
    if (this.onsets.length >= this.maxPerS) return false;
    this.onsets.push(now);
    return true;
  }
}

/** Scales a w x h flash quad down until it covers less than FLASH_MAX_AREA of the view (the quad, not the soft glow, is measured). */
export function flashSize(w: number, h: number, viewW: number, viewH: number): [number, number] {
  const max = FLASH_MAX_AREA * 0.95 * viewW * viewH, a = w * h;
  if (!(a > max)) return [w, h];
  const s = Math.sqrt(max / a);
  return [w * s, h * s];
}

/** Hit-stop: the scene's simulated time freezes for HITSTOP_MS on crits and kills. Off under Reduce motion; after a stop ends,
 *  the next one waits GAP_MS so a kill streak never turns into a stutter. A kill during a crit's stop extends it to the kill length. */
export class HitStop {
  static readonly GAP_MS = 350;
  private from = -Infinity;
  private until = -Infinity;
  trigger(kind: keyof typeof HITSTOP_MS, now: number, reduceMotion: boolean): number {
    if (reduceMotion) return 0;
    const ms = HITSTOP_MS[kind];
    if (now < this.until) { this.until = Math.max(this.until, this.from + ms); return this.until - now; }
    if (now - this.until < HitStop.GAP_MS) return 0;
    this.from = now; this.until = now + ms;
    return ms;
  }
  /** 0 while stopped, else 1. */
  scale(now: number): number { return now < this.until ? 0 : 1; }
  active(now: number): boolean { return now < this.until; }
}

export type WeatherKind = 'meadow' | 'cloud' | 'storm' | 'aurora' | 'orbit' | 'star';
/** The per-band look: colour grade (wash top/bottom + vignette tint), bloom threshold, ColorMatrix tweak and light colour. */
export interface BandLook {
  weather: WeatherKind;
  washTop: string; washLow: string; washA: number;
  vignette: string; vignetteA: number;
  /** Bloom threshold (0-1) and how much of it is added back (bright skies get less, or they haze over). */
  bloom: number; bloomAmt: number; sat: number; contrast: number;
  light: string;
}
export const BAND_LOOK: readonly BandLook[] = [
  { weather: 'meadow', washTop: '#ffb27a', washLow: '#ffd9a0', washA: 0.1, vignette: '#3a1a3c', vignetteA: 0.42, bloom: 0.85, bloomAmt: 0.3, sat: 0.12, contrast: 0.05, light: '#ffd9a0' }, // warm dawn
  { weather: 'cloud', washTop: '#9fd4ff', washLow: '#e8f6ff', washA: 0.08, vignette: '#16305e', vignetteA: 0.34, bloom: 0.93, bloomAmt: 0.18, sat: 0.08, contrast: 0.06, light: '#bfe6ff' }, // cool cloud
  { weather: 'storm', washTop: '#5a6a9a', washLow: '#8a96c0', washA: 0.12, vignette: '#05070f', vignetteA: 0.55, bloom: 0.74, bloomAmt: 0.45, sat: -0.06, contrast: 0.1, light: '#c8c0ff' }, // steel storm
  { weather: 'aurora', washTop: '#5dffb8', washLow: '#ff8ad8', washA: 0.08, vignette: '#020814', vignetteA: 0.5, bloom: 0.72, bloomAmt: 0.5, sat: 0.16, contrast: 0.06, light: '#9effd0' }, // green-pink aurora
  { weather: 'orbit', washTop: '#2a4a8c', washLow: '#ffb45a', washA: 0.1, vignette: '#000208', vignetteA: 0.55, bloom: 0.84, bloomAmt: 0.38, sat: 0.1, contrast: 0.08, light: '#ffc27a' }, // amber orbit
  { weather: 'star', washTop: '#7a4cff', washLow: '#c8a0ff', washA: 0.1, vignette: '#04020e', vignetteA: 0.55, bloom: 0.76, bloomAmt: 0.48, sat: 0.14, contrast: 0.06, light: '#d8c8ff' }, // violet star
];
export const bandLook = (bandIndex: number): BandLook => BAND_LOOK[Math.max(0, Math.min(5, bandIndex))];

/** How many weather particles of each kind fit the budget: `fixed` kinds always get their count (they are few and large),
 *  `fill` kinds share what is left in proportion. */
export function weatherCounts(budget: number, fixed: number[], fill: number[]): { fixed: number[]; fill: number[] } {
  let left = Math.max(0, budget);
  const f = fixed.map((n) => { const m = Math.min(n, left); left -= m; return m; });
  const want = fill.reduce((a, b) => a + b, 0);
  const k = want > left ? left / want : 1;
  const out = fill.map((n) => Math.floor(n * k));
  for (const n of out) left -= n;
  return { fixed: f, fill: out };
}

/** Move callouts (QA D01/D26): one at a time, CALL_LIFE s each, in their own lane under the HUD. Priority: 0 = a crew or pet move,
 *  1 = a status or an enemy's special, 2 = a Guardian's move; 3 = the lane is held (a signature caption). */
export type CallPrio = 0 | 1 | 2;
export const CALL_LIFE = 0.8;
/** May a new callout of `prio` replace what is up (`cur` = its priority, -1 = nothing)? Equal or higher replaces. */
export const calloutWins = (cur: number, prio: number): boolean => prio >= cur;
/** The lane's height (CSS px) at a text scale (the callout is 13 px type + padding, grown with --sk-f). */
export const calloutLaneH = (scale: number): number => Math.round(17 * scale + 11);
/** Small hit numbers (ally / pet): a hit within HIT_MERGE_S of the newest one only rolls into the rolling total (QA pile-up). */
export const HIT_MERGE_S = 0.3;

/** QA D05: the right edge foe art may reach: left of every control box on the right half (x0 > midX) that stands in the lower
 *  part of the fight band (it reaches below bandTop and starts above the ground). */
export function foeRightEdge(xR: number, boxes: readonly { x0: number; y0: number; x1: number; y1: number }[] | undefined, midX: number, bandTop: number, ground: number): number {
  for (const b of boxes ?? []) if (b.x0 > midX && b.y0 < ground && b.y1 > bandTop) xR = Math.min(xR, b.x0);
  return xR;
}

/** QA N9 (3rd report; probe: one ally slash, a 300 px near-white ADD crescent at 0.6-0.9 at depth 10, WAS the blob over the lead foe):
 *  a slash spans at most SLASH_FOE of its foe's height and draws at most SLASH_A_MAX alpha. `s` is the k-relative scale of a 128 px texture. */
export const SLASH_FOE = 0.42, SLASH_A_MAX = 0.42;
export const slashScale = (s: number, k: number, foeH: number): number => Math.max(0.05, Math.min(s * k, (SLASH_FOE * foeH) / 128));
export const slashAlpha = (a: number): number => Math.min(a, SLASH_A_MAX);
