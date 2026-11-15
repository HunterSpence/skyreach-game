/**
 * The settings stores: graphics (GfxSettings under GFX_STORAGE_KEY + the device's Auto profile under `<key>.auto`, never
 * GameState) and the small audio / gameplay preference stores. Each resolves, persists on every change (try/catch: a blocked
 * storage keeps the choice for the session) and tells subscribers. Pure of the DOM at import time: storage and the OS
 * preference are injected, so it runs under node --test.
 */
import {
  DEFAULT_GFX, GFX_STORAGE_KEY, LOW_POWER_HINT_S, TIERS, autoTierOf, resolveGfx, sanitizeAuto, sanitizeGfx, valuesOf, withPresetField,
} from '../core/gfx';
import type {
  AutoProfile, AutoTier, GfxPersonal, GfxPreset, GfxPresetValues, GfxSettings, GfxSource, NumberSize, PlayPrefs, ResolvedGfx, TextSize,
} from '../core/gfx';

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }

export interface GfxStore extends GfxSource {
  /** What is stored (reduceMotion may be null = follow the OS; custom holds the Custom preset's fields). */
  settings(): GfxSettings;
  setPreset(p: GfxPreset): void;
  /** A manual change to a preset-governed field: the preset flips to Custom (withPresetField). */
  setField<K extends keyof GfxPresetValues>(k: K, v: GfxPresetValues[K]): void;
  patch(p: Partial<GfxPersonal>): void;
  /** On = preset 'battery'; off = back to 'auto'. */
  setBatterySaver(on: boolean): void;
  /** Back to the defaults. The device's Auto profile is measured data, not a choice: it stays. */
  reset(): void;
  /** The OS reduced-motion preference changed: re-resolve and notify. */
  refresh(): void;
  /** The device profile Auto uses (src/app/gfx-bench.ts writes it). null = not detected yet. */
  auto(): AutoProfile | null;
  setAuto(p: AutoProfile | null): void;
  /** Measured slow play: Auto goes one tier down (persisted). Returns the new tier, or null when not on Auto or already lowest. */
  stepDownAuto(): AutoTier | null;
}

const clone = (s: GfxSettings): GfxSettings => ({ ...s, custom: { ...s.custom } });
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function readJson(storage: StorageLike | null, key: string): unknown {
  try { return JSON.parse(storage?.getItem(key) ?? 'null'); } catch { return null; }
}
function writeJson(storage: StorageLike | null, key: string, v: unknown): void {
  try { storage?.setItem(key, JSON.stringify(v)); } catch { /* quota or blocked: the choice lasts this session */ }
}

/** Hunter 11-14 (V02-PLAN 83): "turn FPS on at the top left by default". The app's defaults = core's with the FPS number on; a stored
 *  explicit choice (on or off) still wins, and a save from before this rule (no choice stored) gets it on. */
export const APP_DEFAULT_GFX: Readonly<GfxSettings> = { ...DEFAULT_GFX, showFps: true };
export function createGfxStore(storage: StorageLike | null, osReducedMotion: () => boolean, key: string = GFX_STORAGE_KEY): GfxStore {
  const autoKey = `${key}.auto`;
  const raw = readJson(storage, key);
  let cur = sanitizeGfx(raw);
  if (typeof (raw as { showFps?: unknown } | null)?.showFps !== 'boolean') cur = { ...cur, showFps: true };
  let prof = sanitizeAuto(readJson(storage, autoKey));
  let out = resolveGfx(cur, osReducedMotion(), prof);
  const subs = new Set<(g: ResolvedGfx) => void>();

  function commit(next: GfxSettings): void {
    if (same(next, cur)) return;
    cur = next;
    writeJson(storage, key, cur);
    refresh();
  }
  function refresh(): void {
    out = resolveGfx(cur, osReducedMotion(), prof);
    for (const fn of [...subs]) fn(out);
  }
  function setAuto(p: AutoProfile | null): void {
    if (same(p, prof)) return;
    prof = p;
    writeJson(storage, autoKey, p);
    refresh();
  }
  const setPreset = (p: GfxPreset): void => {
    if (p === 'custom') commit(cur.preset === 'custom' ? cur : { ...cur, preset: 'custom', custom: { ...valuesOf(cur, prof) } });
    else commit({ ...cur, preset: p });
  };
  return {
    get: () => out,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    settings: () => cur,
    setPreset,
    setField: (k, v) => commit(withPresetField(cur, k, v, prof)),
    patch: (p) => commit(sanitizeGfx({ ...cur, ...p })),
    setBatterySaver: (on) => setPreset(on ? 'battery' : 'auto'),
    reset: () => commit(clone(APP_DEFAULT_GFX)),
    refresh,
    auto: () => prof,
    setAuto,
    stepDownAuto() {
      if (cur.preset !== 'auto' || !prof) return null;
      const now = autoTierOf(prof);
      if (now === TIERS[TIERS.length - 1]) return null;
      setAuto({ ...prof, stepDown: prof.stepDown + 1 });
      return autoTierOf(prof);
    },
  };
}

/** A small persisted preference object (audio, gameplay): sanitize on load and on every patch, notify on real changes. */
export interface PrefStore<T> {
  get(): T;
  set(p: Partial<T>): void;
  reset(): void;
  subscribe(fn: (v: T) => void): () => void;
}
export function createPrefStore<T extends object>(storage: StorageLike | null, key: string, sanitize: (raw: unknown) => T): PrefStore<T> {
  let cur = sanitize(readJson(storage, key));
  const subs = new Set<(v: T) => void>();
  const commit = (next: T): void => {
    if (same(next, cur)) return;
    cur = next;
    writeJson(storage, key, cur);
    for (const fn of [...subs]) fn(cur);
  };
  return {
    get: () => cur,
    set: (p) => commit(sanitize({ ...cur, ...p })),
    reset: () => commit(sanitize(null)),
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}

/** Root CSS variable per text size (the UI's font sizes are `calc(Npx * var(--ts))`). */
export const TEXT_SCALE: Readonly<Record<TextSize, number>> = { s: 0.92, m: 1, l: 1.15, xl: 1.3 };
/** Damage-number size (battle/feel.ts reads `--dmg-scale`). */
export const NUMBER_SCALE: Readonly<Record<NumberSize, number>> = { s: 0.85, m: 1, l: 1.2 };

/** Mirror the resolved settings onto the document: classes the CSS keys off, plus the text and UI scales. */
export function applyGfxToRoot(g: ResolvedGfx, el: HTMLElement): void {
  el.classList.toggle('fps30', g.fps === 30);
  el.classList.toggle('cb', g.colorBlind);
  el.classList.toggle('hc', g.highContrast);
  el.classList.toggle('reduce-motion', g.reduceMotion);
  el.classList.toggle('reduce-flash', g.reduceFlashing);
  el.classList.toggle('still-bg', g.hideBgMotion);
  el.style.setProperty('--ts', String(TEXT_SCALE[g.textSize]));
  el.style.setProperty('--ui-scale', String(g.uiScale));
}

/** Mirror the gameplay preferences the CSS can apply by itself (damage-number size, tap feedback, guard side, combo). */
export function applyPlayToRoot(p: PlayPrefs, el: HTMLElement): void {
  el.style.setProperty('--dmg-scale', String(NUMBER_SCALE[p.damageNumberSize]));
  el.dataset.tapFx = p.tapFeedback;
  el.dataset.guardSide = p.guardSide;
  el.classList.toggle('no-combo', !p.showCombo);
  el.dataset.confirmBig = p.confirmBig ? '1' : '0';
  el.dataset.guardCue = p.guardCue;
}

/**
 * rAF cadence from the last `n` frame gaps (median, so one hitch does not move it). `lowPower(dtS)` is called on a steady beat
 * and answers true ONCE: when ~30 Hz has held for LOW_POWER_HINT_S seconds (iOS Low Power Mode throttles rAF to 30; there is
 * no battery or thermal API, so the measured cadence is the only signal).
 */
export function createCadence(n = 30) {
  const buf: number[] = [];
  let lowFor = 0;
  let told = false;
  const hz = (): number => {
    if (buf.length < n / 2) return 0;
    const s = [...buf].sort((a, b) => a - b);
    return 1000 / s[s.length >> 1];
  };
  return {
    push(dtMs: number): void {
      if (!(dtMs > 0) || dtMs > 500) return; // a resume gap is not a cadence
      buf.push(dtMs);
      if (buf.length > n) buf.shift();
    },
    hz,
    lowPower(dtS: number): boolean {
      const f = hz();
      lowFor = f > 24 && f < 36 ? lowFor + dtS : 0;
      if (told || lowFor < LOW_POWER_HINT_S) return false;
      told = true;
      return true;
    },
  };
}
