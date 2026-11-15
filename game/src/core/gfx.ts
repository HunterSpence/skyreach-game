/**
 * Settings model: graphics + accessibility (the contract between the Settings screen and the battle), plus the small audio
 * and gameplay preference models the Settings screen edits. Specs: docs/design/graphics-and-settings.md (v0.1) and
 * docs/design/2026-11-14-settings.md (v0.2: every field, its consumer, the Auto decision table).
 * Pure (no DOM, no storage): the stores live in src/app/gfx-store.ts, the battle reads a GfxSource.
 * Changing a value here means changing the spec + its test. v0.2 only ADDS fields and values; v0.1 saves sanitize into v0.2.
 */

export type GfxPreset = 'auto' | 'ultra' | 'high' | 'balanced' | 'battery' | 'custom';
/** The tiers Auto picks between (the fixed presets). */
export type AutoTier = 'ultra' | 'high' | 'balanced' | 'battery';
/** 'auto' adapts between 1 and the DPR cap (render-scale.ts); a number pins the backing scale (3 = native on a 3x iPhone). */
export type RenderRes = 'auto' | 3 | 2 | 1.5 | 1;
export type FrameCap = 30 | 60 | 120;
export type GlowLevel = 'off' | 'low' | 'high';
/** 'off' keeps a minimal pool for hit sparks (the battle's particle pool needs at least one slot); 'ultra' = the Ultra preset's
 *  denser effects. */
export type ParticleLevel = 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type DamageNumbers = 'all' | 'crits' | 'off';
export type TextSize = 's' | 'm' | 'l' | 'xl';

/** The fields a preset decides. Any manual change to one of these flips the preset to 'custom'. */
export interface GfxPresetValues {
  resolution: RenderRes;
  /** The frame-rate cap. 120 is offered only when the measured rAF rate is above HZ120_MIN. */
  fps: FrameCap;
  glow: GlowLevel;
  lighting: boolean;
  particles: ParticleLevel;
  weather: boolean;
  parallax: boolean;
  /** Contact shadows under crew, enemies and the dragon. */
  shadows: boolean;
  /** The per-band colour grade + vignette (baked into the sky at Glow Off/Low; a full-screen pass only at Glow High). */
  grading: boolean;
  /** Ultra's extra-rich effects: a second weather layer and stronger bloom (QUALITY FIRST, PERF-BUDGET.md). */
  richFx: boolean;
}

/** Fields no preset touches (effects taste + accessibility). */
export interface GfxPersonal {
  damageNumbers: DamageNumbers;
  /** 0..1 camera shake strength (the screen offers Off 0 / Low 0.5 / Full 1). */
  shake: number;
  /** Freeze frames on crits and kills. */
  hitStop: boolean;
  /** The crit / impact flash (Reduce flashing removes every flash; this removes only the crit one). */
  critFlash: boolean;
  /** null = follow the OS `prefers-reduced-motion`. */
  reduceMotion: boolean | null;
  reduceFlashing: boolean;
  /** Accessibility: background parallax and ambient drift stop (resolved parallax = false), the fight still animates. */
  hideBgMotion: boolean;
  colorBlind: boolean;
  highContrast: boolean;
  textSize: TextSize;
  /** UI scale for panels and buttons, UI_SCALE_MIN..UI_SCALE_MAX. */
  uiScale: number;
  /** The one FPS number in the top-left. */
  showFps: boolean;
  /** The FPS number plus a tiny frame-time sparkline (off by default; PERF-BUDGET.md). */
  perfOverlay: boolean;
}

/** What the store persists (localStorage key GFX_STORAGE_KEY, never GameState). */
export interface GfxSettings extends GfxPersonal {
  preset: GfxPreset;
  /** Used only when preset === 'custom'. */
  custom: GfxPresetValues;
}

/** What Auto measured on this device (stored apart from the player's choices under AUTO_STORAGE_KEY; src/app/gfx-bench.ts). */
export interface AutoProfile {
  /** Bump when the decision table changes so every device re-detects once. */
  v: number;
  /** The tier the decision table picked. */
  tier: AutoTier;
  /** Tiers stepped down since, after slow play (p95 > 20 ms over 30 s). */
  stepDown: number;
  /** Max canvas backing scale: never above the device's ratio, the tier's cap, or the 4096 px canvas side. */
  dprCap: number;
  /** Measured rAF rate (Hz) during the benchmark. */
  hz: number;
  /** Benchmark: median ms per frame for the reference load at dprCap (-1 = not run). */
  benchMs: number;
  /** One line for the Settings screen ("iPhone 402x874 @3x, Apple GPU, 120 Hz: Ultra"). */
  why: string;
  at: number;
}

/** What the battle and UI read: everything decided, OS preference applied. */
export interface ResolvedGfx extends Omit<GfxPresetValues, 'fps'>, Omit<GfxPersonal, 'reduceMotion'> {
  preset: GfxPreset;
  /** Legacy v0.1 field (battle/fx.ts fpsCap): 30 = cap at 30, 60 = no fixed cap (the adaptive tier decides). */
  fps: 60 | 30;
  /** The real cap: 30, 60, or 120 (= uncapped up to the display). */
  frameCap: FrameCap;
  reduceMotion: boolean;
  /** The tier the values came from: Auto's (after any step-down), the fixed preset, or null for Custom. */
  tier: AutoTier | null;
  /** Max canvas backing scale for this tier on this device (mountBattle's dprCap). */
  dprCap: number;
}

export const GFX_STORAGE_KEY = 'skyreach.gfx';
export const AUTO_STORAGE_KEY = 'skyreach.gfx.auto';
export const AUTO_PROFILE_V = 1;
export const UI_SCALE_MIN = 0.85;
export const UI_SCALE_MAX = 1.25;
/** 120 fps is offered only above this measured rAF rate (Home Screen apps run at 60 unless the Safari flag is off). */
export const HZ120_MIN = 90;
/** Safari's canvas limit: neither backing side may pass this (PERF-BUDGET.md). */
export const CANVAS_MAX_SIDE = 4096;

/** Exact preset table from the spec (tests assert it). PERF-BUDGET.md: no full-screen filter on Balanced or Battery (glow 'high'
 *  is the only level with filter passes). QUALITY FIRST (Hunter 2026-11-14): High and Ultra render at native DPR (3 = native on
 *  a 3x iPhone; the battle clamps to the device ratio and dprCap). `auto` is only the pre-detection fallback (v0.1 behaviour:
 *  adaptive resolution); once Auto has a device profile it IS that tier's row. */
export const PRESETS: Readonly<Record<Exclude<GfxPreset, 'custom'>, Readonly<GfxPresetValues>>> = {
  auto: { resolution: 'auto', fps: 60, glow: 'low', lighting: false, particles: 'medium', weather: true, parallax: true, shadows: true, grading: true, richFx: false },
  ultra: { resolution: 3, fps: 120, glow: 'high', lighting: true, particles: 'ultra', weather: true, parallax: true, shadows: true, grading: true, richFx: true },
  high: { resolution: 3, fps: 60, glow: 'high', lighting: true, particles: 'high', weather: true, parallax: true, shadows: true, grading: true, richFx: false },
  balanced: { resolution: 1.5, fps: 60, glow: 'low', lighting: false, particles: 'medium', weather: true, parallax: true, shadows: true, grading: true, richFx: false },
  battery: { resolution: 1, fps: 30, glow: 'off', lighting: false, particles: 'low', weather: false, parallax: true, shadows: false, grading: false, richFx: false },
};
export const TIERS: readonly AutoTier[] = ['ultra', 'high', 'balanced', 'battery'];
/** Canvas backing-scale cap per tier (PERF-BUDGET.md "DPR capped per tier"). */
export const TIER_DPR_CAP: Readonly<Record<AutoTier, number>> = { ultra: 3, high: 3, balanced: 1.5, battery: 1 };

/** One line under each preset. */
export const PRESET_BLURB: Readonly<Record<GfxPreset, string>> = {
  auto: 'Adapts to your device: sharp when it can, lighter when it must',
  ultra: 'Everything on and richer: denser particles, extra weather, stronger bloom, up to 120 fps',
  high: 'Native resolution, bloom, lighting, weather and every effect',
  balanced: 'Lighter image, soft glow, no full-screen effects',
  battery: '30 fps and lighter effects, for long sessions',
  custom: 'Your own mix',
};
export const TIER_LABEL: Readonly<Record<AutoTier, string>> = { ultra: 'Ultra', high: 'High', balanced: 'Balanced', battery: 'Battery' };

/** Particle cap per level (spec: maxAlive 80 / 180 / 300; 'off' = hit sparks only; 'ultra' = Ultra's denser effects). */
export const PARTICLE_CAP: Readonly<Record<ParticleLevel, number>> = { off: 24, low: 80, medium: 180, high: 300, ultra: 400 };
/** Auto's glow turns off at or below this render scale. */
export const AUTO_GLOW_MIN_SCALE = 1.25;
/** Flash safety (XAG 118): at most this many flashes per second, never over this share of the screen, never saturated red. */
export const FLASH_MAX_PER_S = 1;
export const FLASH_MAX_AREA = 0.2;
/** Hit-stop window on crits and kills (spec 40-70 ms). */
export const HITSTOP_MS = { crit: 45, kill: 60 } as const;
/** Low Power Mode hint: after this many seconds of measured ~30 Hz, suggest Battery Saver once per session. */
export const LOW_POWER_HINT_S = 10;

export const DEFAULT_GFX: Readonly<GfxSettings> = {
  preset: 'auto',
  custom: { ...PRESETS.auto },
  damageNumbers: 'all',
  shake: 1,
  hitStop: true,
  critFlash: true,
  reduceMotion: null,
  reduceFlashing: false,
  hideBgMotion: false,
  colorBlind: false,
  highContrast: false,
  textSize: 'm',
  uiScale: 1,
  showFps: false,
  perfOverlay: false,
};

/** The tier Auto runs at now: the detected tier stepped down after slow play (never below Battery). No profile = Balanced. */
export function autoTierOf(a: AutoProfile | null): AutoTier {
  if (!a) return 'balanced';
  return TIERS[Math.min(TIERS.length - 1, TIERS.indexOf(a.tier) + Math.max(0, a.stepDown))];
}

/** Auto = its tier's row, resolution pinned (no silent resolution drops: only a measured step-down lowers it, with a toast);
 *  120 fps only when the display measured above HZ120_MIN. No profile yet = the v0.1 adaptive fallback. */
function autoValues(a: AutoProfile | null): GfxPresetValues {
  if (!a) return PRESETS.auto;
  const t = PRESETS[autoTierOf(a)];
  return t.fps === 120 && !(a.hz > HZ120_MIN) ? { ...t, fps: 60 } : t;
}

/** The preset-governed values the settings stand for now (Custom's own, Auto's detected tier, or the fixed row). */
export const valuesOf = (s: GfxSettings, auto: AutoProfile | null = null): GfxPresetValues =>
  s.preset === 'custom' ? s.custom : s.preset === 'auto' ? autoValues(auto) : PRESETS[s.preset];

/** Decide every value. `osReducedMotion` = matchMedia('(prefers-reduced-motion: reduce)').matches at the call site;
 *  `auto` = the detected device profile (null before detection: Auto behaves as in v0.1). */
export function resolveGfx(s: GfxSettings, osReducedMotion: boolean, auto: AutoProfile | null = null): ResolvedGfx {
  const base = valuesOf(s, auto);
  const { custom: _custom, ...personal } = s;
  const reduceMotion = s.reduceMotion ?? osReducedMotion;
  const tier = s.preset === 'auto' ? (auto ? autoTierOf(auto) : null) : s.preset === 'custom' ? null : s.preset;
  const devCap = auto?.dprCap ?? 2; // v0.1's fixed DPR_CAP until Auto has measured the device
  const want = tier ? TIER_DPR_CAP[tier] : base.resolution === 'auto' ? devCap : base.resolution;
  return {
    ...personal,
    ...base,
    preset: s.preset,
    fps: base.fps === 30 ? 30 : 60,
    frameCap: base.fps,
    parallax: base.parallax && !s.hideBgMotion,
    shake: reduceMotion ? 0 : Math.max(0, Math.min(1, s.shake)),
    hitStop: s.hitStop && !reduceMotion,
    critFlash: s.critFlash && !s.reduceFlashing,
    reduceMotion,
    tier,
    dprCap: Math.max(1, Math.min(devCap, want)),
  };
}

/** A manual change to a preset-governed field: copy the current values (Auto's detected ones included), apply the change,
 *  preset = 'custom'. */
export function withPresetField<K extends keyof GfxPresetValues>(s: GfxSettings, k: K, v: GfxPresetValues[K], auto: AutoProfile | null = null): GfxSettings {
  return { ...s, preset: 'custom', custom: { ...valuesOf(s, auto), [k]: v } };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const pick = <T>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, lo: number, hi: number, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;

/** Parse anything (storage may hold junk, a v0.1 shape or a newer one); unknown or invalid fields fall back to DEFAULT_GFX.
 *  v0.1 migration: every v0.2 field is new with a default; a v0.1 Custom at 30 fps keeps shadows and grading off (Battery-like). */
export function sanitizeGfx(raw: unknown): GfxSettings {
  const r = obj(raw), c = obj(r.custom), D = DEFAULT_GFX;
  const fps = pick<FrameCap>(c.fps, [30, 60, 120], D.custom.fps);
  return {
    preset: pick<GfxPreset>(r.preset, ['auto', 'ultra', 'high', 'balanced', 'battery', 'custom'], D.preset),
    custom: {
      resolution: pick<RenderRes>(c.resolution, ['auto', 3, 2, 1.5, 1], D.custom.resolution),
      fps,
      glow: pick<GlowLevel>(c.glow, ['off', 'low', 'high'], D.custom.glow),
      lighting: bool(c.lighting, D.custom.lighting),
      particles: pick<ParticleLevel>(c.particles, ['off', 'low', 'medium', 'high', 'ultra'], D.custom.particles),
      weather: bool(c.weather, D.custom.weather),
      parallax: bool(c.parallax, D.custom.parallax),
      shadows: bool(c.shadows, fps !== 30),
      grading: bool(c.grading, fps !== 30),
      richFx: bool(c.richFx, false),
    },
    damageNumbers: pick<DamageNumbers>(r.damageNumbers, ['all', 'crits', 'off'], D.damageNumbers),
    shake: num(r.shake, 0, 1, D.shake),
    hitStop: bool(r.hitStop, D.hitStop),
    critFlash: bool(r.critFlash, D.critFlash),
    reduceMotion: r.reduceMotion === true || r.reduceMotion === false ? r.reduceMotion : null,
    reduceFlashing: r.reduceFlashing === true,
    hideBgMotion: r.hideBgMotion === true,
    colorBlind: r.colorBlind === true,
    highContrast: r.highContrast === true,
    textSize: pick<TextSize>(r.textSize, ['s', 'm', 'l', 'xl'], D.textSize),
    uiScale: Math.round(num(r.uiScale, UI_SCALE_MIN, UI_SCALE_MAX, D.uiScale) * 20) / 20,
    showFps: r.showFps === true,
    perfOverlay: r.perfOverlay === true,
  };
}

/** A stored Auto profile, or null when it is junk or from an older decision table (the device re-detects once). */
export function sanitizeAuto(raw: unknown): AutoProfile | null {
  const r = obj(raw);
  if (r.v !== AUTO_PROFILE_V || !TIERS.includes(r.tier as AutoTier)) return null;
  return {
    v: AUTO_PROFILE_V,
    tier: r.tier as AutoTier,
    stepDown: Math.round(num(r.stepDown, 0, TIERS.length - 1, 0)),
    dprCap: num(r.dprCap, 1, 3, 1),
    hz: num(r.hz, 0, 1000, 0),
    benchMs: num(r.benchMs, -1, 1e4, -1),
    why: typeof r.why === 'string' ? r.why.slice(0, 200) : '',
    at: num(r.at, 0, 8.64e15, 0),
  };
}

/** How the battle reads settings: current values plus change notifications (applied live, no reload). */
export interface GfxSource {
  get(): ResolvedGfx;
  /** Returns an unsubscribe function. */
  subscribe(fn: (g: ResolvedGfx) => void): () => void;
}

/** A fixed source (tests, the art lab, or before the store exists). */
export function staticGfx(g: ResolvedGfx = resolveGfx(DEFAULT_GFX, false)): GfxSource {
  return { get: () => g, subscribe: () => () => {} };
}

// ---------- Audio preferences (the fields GameState.settings does not hold; music/sfx/muted stay in GameState) ----------
export type MusicStyle = 'hybrid' | 'synth' | 'metal' | 'classic';
export const MUSIC_STYLES: readonly (readonly [MusicStyle, string, string])[] = [
  ['hybrid', 'Hybrid Adventure', 'Orchestra over driving drums'],
  ['synth', 'Synth Rush', 'Fast retro synths'],
  ['metal', 'Metal Ascent', 'Guitars and double kick'],
  ['classic', 'Classic', 'The calm v0.1 score'],
];
export interface AudioPrefs {
  /** 0..1, multiplies every bus. */
  master: number;
  /** 0..1 menu clicks and toggles. */
  ui: number;
  style: MusicStyle;
  /** Mute while the app is in the background (the context suspends). */
  bgMute: boolean;
}
export const AUDIO_STORAGE_KEY = 'skyreach.audio';
export const DEFAULT_AUDIO: Readonly<AudioPrefs> = { master: 1, ui: 0.6, style: 'hybrid', bgMute: true };
export function sanitizeAudio(raw: unknown): AudioPrefs {
  const r = obj(raw), D = DEFAULT_AUDIO;
  return {
    master: num(r.master, 0, 1, D.master),
    ui: num(r.ui, 0, 1, D.ui),
    style: pick<MusicStyle>(r.style, ['hybrid', 'synth', 'metal', 'classic'], D.style),
    bgMute: bool(r.bgMute, D.bgMute),
  };
}

// ---------- Gameplay preferences ----------
export type NumberFormat = 'short' | 'sci' | 'eng';
export type TapFeedback = 'full' | 'subtle' | 'off';
export type NumberSize = 's' | 'm' | 'l';
export type GuardCue = 'ring' | 'ring-sound' | 'off';
export interface PlayPrefs {
  numberFormat: NumberFormat;
  /** Ask before Reforge and other big, irreversible actions. */
  confirmBig: boolean;
  /** Auto-buy starts on after a Reforge / in a new run. */
  autoBuyDefault: boolean;
  showCombo: boolean;
  tapFeedback: TapFeedback;
  damageNumberSize: NumberSize;
  /** Battle Focus is on when the game opens. */
  focusDefault: boolean;
  /** Haptics where navigator.vibrate exists (not on iPhone web). */
  vibrate: boolean;
  guardCue: GuardCue;
  /** Which side the Guard button sits on (left-handed players pick left). */
  guardSide: 'right' | 'left';
  /** BREAK (order 109): skip the floor-clear break card (idle play); off = every clear waits for NEXT FLOOR. */
  autoContinue: boolean;
}
export const PLAY_STORAGE_KEY = 'skyreach.play';
export const DEFAULT_PLAY: Readonly<PlayPrefs> = {
  numberFormat: 'short', confirmBig: true, autoBuyDefault: false, showCombo: true, tapFeedback: 'full',
  damageNumberSize: 'm', focusDefault: false, vibrate: true, guardCue: 'ring', guardSide: 'right', autoContinue: false,
};
export function sanitizePlay(raw: unknown): PlayPrefs {
  const r = obj(raw), D = DEFAULT_PLAY;
  return {
    numberFormat: pick<NumberFormat>(r.numberFormat, ['short', 'sci', 'eng'], D.numberFormat),
    confirmBig: bool(r.confirmBig, D.confirmBig),
    autoBuyDefault: bool(r.autoBuyDefault, D.autoBuyDefault),
    showCombo: bool(r.showCombo, D.showCombo),
    tapFeedback: pick<TapFeedback>(r.tapFeedback, ['full', 'subtle', 'off'], D.tapFeedback),
    damageNumberSize: pick<NumberSize>(r.damageNumberSize, ['s', 'm', 'l'], D.damageNumberSize),
    focusDefault: bool(r.focusDefault, D.focusDefault),
    vibrate: bool(r.vibrate, D.vibrate),
    guardCue: pick<GuardCue>(r.guardCue, ['ring', 'ring-sound', 'off'], D.guardCue),
    guardSide: pick<'right' | 'left'>(r.guardSide, ['right', 'left'], D.guardSide),
    autoContinue: bool(r.autoContinue, D.autoContinue),
  };
}

/** Big numbers in the chosen notation. Below 1e6 every style uses `short` (the game's 1.2K formatter). */
export function formatBig(n: number, style: NumberFormat, short: (n: number) => string): string {
  if (style === 'short' || !Number.isFinite(n) || Math.abs(n) < 1e6) return short(n);
  let e = Math.floor(Math.log10(Math.abs(n)));
  if (style === 'eng') e -= ((e % 3) + 3) % 3;
  const digits = (m: number): number => (style === 'eng' && Math.abs(m) >= 100 ? 0 : style === 'eng' && Math.abs(m) >= 10 ? 1 : 2);
  let m = n / 10 ** e;
  if (Math.abs(Number(m.toFixed(digits(m)))) >= (style === 'eng' ? 1000 : 10)) { e += style === 'eng' ? 3 : 1; m = n / 10 ** e; } // 9.999e6 rounds up
  return `${m.toFixed(digits(m))}e${e}`;
}
