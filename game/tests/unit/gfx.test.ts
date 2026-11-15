// The graphics settings contract: the preset table is pinned to hand-written literals from docs/design/graphics-and-settings.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GFX, PARTICLE_CAP, PRESETS, resolveGfx, sanitizeGfx, withPresetField } from '../../src/core/gfx';

test('preset table matches the spec exactly', () => {
  // v0.2 (2026-11-14): shadows / grading / richFx are new fields; Ultra is new; High renders at native DPR (3, clamped to the
  // device) per Hunter's QUALITY FIRST order (PERF-BUDGET.md). Spec: docs/design/2026-11-14-settings.md.
  const row = (resolution: unknown, fps: unknown, glow: unknown, lighting: unknown, particles: unknown, weather: unknown, parallax: unknown, shadows: unknown, grading: unknown, richFx: unknown) =>
    ({ resolution, fps, glow, lighting, particles, weather, parallax, shadows, grading, richFx });
  assert.deepEqual(PRESETS.auto, row('auto', 60, 'low', false, 'medium', true, true, true, true, false));
  assert.deepEqual(PRESETS.ultra, row(3, 120, 'high', true, 'ultra', true, true, true, true, true));
  assert.deepEqual(PRESETS.high, row(3, 60, 'high', true, 'high', true, true, true, true, false));
  assert.deepEqual(PRESETS.balanced, row(1.5, 60, 'low', false, 'medium', true, true, true, true, false));
  assert.deepEqual(PRESETS.battery, row(1, 30, 'off', false, 'low', false, true, false, false, false));
  assert.deepEqual(PARTICLE_CAP, { off: 24, low: 80, medium: 180, high: 300, ultra: 400 });
});

test('defaults: Auto, all numbers, full shake, motion follows the OS', () => {
  const g = resolveGfx(DEFAULT_GFX, false);
  assert.equal(g.preset, 'auto');
  assert.equal(g.damageNumbers, 'all');
  assert.equal(g.shake, 1);
  assert.equal(g.reduceMotion, false);
  const r = resolveGfx(DEFAULT_GFX, true);
  assert.equal(r.reduceMotion, true);
  assert.equal(r.shake, 0, 'reduced motion zeroes shake');
});

test('a manual change flips to custom and keeps the rest of the preset', () => {
  const s = withPresetField({ ...DEFAULT_GFX, preset: 'high' }, 'particles', 'low');
  assert.equal(s.preset, 'custom');
  assert.deepEqual(s.custom, { ...PRESETS.high, particles: 'low' });
  assert.equal(resolveGfx(s, false).glow, 'high');
});

test('an explicit reduce-motion choice beats the OS', () => {
  assert.equal(resolveGfx({ ...DEFAULT_GFX, reduceMotion: false }, true).reduceMotion, false);
  assert.equal(resolveGfx({ ...DEFAULT_GFX, reduceMotion: true, shake: 0.7 }, false).shake, 0);
});

test('sanitize: junk and old shapes fall back field by field', () => {
  assert.deepEqual(sanitizeGfx(null), DEFAULT_GFX);
  assert.deepEqual(sanitizeGfx('x'), DEFAULT_GFX);
  const s = sanitizeGfx({ preset: 'turbo', shake: 9, textSize: 'l', custom: { fps: 144, glow: 'high' } }); // 'ultra' is a real preset since v0.2
  assert.equal(s.preset, 'auto');
  assert.equal(s.shake, 1);
  assert.equal(s.textSize, 'l');
  assert.equal(s.custom.fps, 60);
  assert.equal(s.custom.glow, 'high');
});

// ---------- v0.2 (2026-11-14): every field, the preset -> field mapping, Custom detection, v0.1 migration ----------
import {
  AUTO_PROFILE_V, DEFAULT_AUDIO, DEFAULT_PLAY, TIERS, TIER_DPR_CAP, autoTierOf, formatBig, sanitizeAudio, sanitizeAuto, sanitizePlay, valuesOf,
} from '../../src/core/gfx';
import type { AutoProfile, GfxSettings } from '../../src/core/gfx';

/** Every field set to a valid NON-default value. */
const ALL_SET: GfxSettings = {
  preset: 'custom',
  custom: { resolution: 3, fps: 120, glow: 'high', lighting: true, particles: 'ultra', weather: false, parallax: false, shadows: false, grading: false, richFx: true },
  damageNumbers: 'crits', shake: 0.5, hitStop: false, critFlash: false, reduceMotion: true, reduceFlashing: true, hideBgMotion: true,
  colorBlind: true, highContrast: true, textSize: 'xl', uiScale: 1.2, showFps: true, perfOverlay: true,
};
const JUNK: Record<string, unknown> = {
  preset: 'max', damageNumbers: 'some', shake: 'big', hitStop: 'yes', critFlash: 1, reduceMotion: 'auto', reduceFlashing: 'on', hideBgMotion: 2,
  colorBlind: 'y', highContrast: [], textSize: 'xxl', uiScale: 'x', showFps: 'on', perfOverlay: null,
};
const JUNK_CUSTOM: Record<string, unknown> = { resolution: 4, fps: 144, glow: 'max', lighting: 'on', particles: 'insane', weather: 1, parallax: 'y', shadows: 'n', grading: 0, richFx: 'x' };

test('sanitize: every valid field survives a round trip', () => {
  assert.deepEqual(sanitizeGfx(JSON.parse(JSON.stringify(ALL_SET))), ALL_SET);
  assert.deepEqual(sanitizeGfx(DEFAULT_GFX), DEFAULT_GFX);
});

test('sanitize: each invalid field falls back alone to its default', () => {
  for (const [k, v] of Object.entries(JUNK)) {
    const s = sanitizeGfx({ ...ALL_SET, [k]: v });
    assert.deepEqual(s[k as keyof GfxSettings], DEFAULT_GFX[k as keyof GfxSettings], `${k}=${JSON.stringify(v)}`);
    for (const other of Object.keys(JUNK).filter((o) => o !== k)) assert.deepEqual(s[other as keyof GfxSettings], ALL_SET[other as keyof GfxSettings], `${other} untouched by a bad ${k}`);
  }
  for (const [k, v] of Object.entries(JUNK_CUSTOM)) {
    const c = sanitizeGfx({ ...ALL_SET, custom: { ...ALL_SET.custom, [k]: v } }).custom as unknown as Record<string, unknown>;
    const dflt = k === 'shadows' || k === 'grading' ? true : (DEFAULT_GFX.custom as unknown as Record<string, unknown>)[k]; // fps 120 is not 30
    assert.deepEqual(c[k], dflt, `custom.${k}=${JSON.stringify(v)}`);
  }
  assert.equal(sanitizeGfx({ uiScale: 9 }).uiScale, 1.25, 'clamped');
  assert.equal(sanitizeGfx({ uiScale: 0.1 }).uiScale, 0.85, 'clamped');
  assert.equal(sanitizeGfx({ uiScale: 1.07 }).uiScale, 1.05, 'snapped to 5%');
});

test('migration: a v0.1 stored object loads into v0.2 with every old choice kept and every new field defaulted', () => {
  const v01 = {
    preset: 'custom',
    custom: { resolution: 2, fps: 30, glow: 'high', lighting: true, particles: 'low', weather: false, parallax: true },
    damageNumbers: 'crits', shake: 0.4, reduceMotion: true, reduceFlashing: true, colorBlind: true, textSize: 'l', showFps: true,
  };
  assert.deepEqual(sanitizeGfx(v01), {
    preset: 'custom',
    custom: { resolution: 2, fps: 30, glow: 'high', lighting: true, particles: 'low', weather: false, parallax: true, shadows: false, grading: false, richFx: false },
    damageNumbers: 'crits', shake: 0.4, hitStop: true, critFlash: true, reduceMotion: true, reduceFlashing: true, hideBgMotion: false,
    colorBlind: true, highContrast: false, textSize: 'l', uiScale: 1, showFps: true, perfOverlay: false,
  });
  // a v0.1 Custom at 60 fps gets the v0.2 look (shadows + grading on); the v0.1 fixed presets keep their names
  assert.deepEqual([sanitizeGfx({ preset: 'custom', custom: { fps: 60 } }).custom.shadows, sanitizeGfx({ preset: 'custom', custom: { fps: 60 } }).custom.grading], [true, true]);
  for (const p of ['auto', 'high', 'balanced', 'battery'] as const) assert.equal(sanitizeGfx({ preset: p }).preset, p);
});

test('preset -> fields: each fixed preset resolves to its row, its tier and its DPR cap', () => {
  const prof: AutoProfile = { v: AUTO_PROFILE_V, tier: 'ultra', stepDown: 0, dprCap: 3, hz: 60, benchMs: 2, why: '', at: 0 };
  for (const p of TIERS) {
    const g = resolveGfx({ ...DEFAULT_GFX, preset: p }, false, prof);
    const { fps, ...rest } = PRESETS[p];
    for (const [k, v] of Object.entries(rest)) assert.deepEqual((g as unknown as Record<string, unknown>)[k], v, `${p}.${k}`);
    assert.equal(g.frameCap, fps);
    assert.equal(g.fps, fps === 30 ? 30 : 60, 'legacy fps: 30 or 60 only');
    assert.equal(g.tier, p);
    assert.equal(g.dprCap, Math.min(3, TIER_DPR_CAP[p]));
  }
  assert.equal(resolveGfx({ ...DEFAULT_GFX, preset: 'high' }, false).dprCap, 2, 'before Auto has measured: v0.1 DPR_CAP 2');
});

test('Custom detection: a manual change to any preset field flips to Custom from any preset; personal fields never do', () => {
  const flips: [keyof typeof PRESETS.high, unknown][] = [['resolution', 1], ['fps', 30], ['glow', 'off'], ['lighting', false], ['particles', 'off'],
    ['weather', false], ['parallax', false], ['shadows', false], ['grading', false], ['richFx', true]];
  for (const p of ['auto', ...TIERS] as const) {
    for (const [k, v] of flips) {
      const s = withPresetField({ ...DEFAULT_GFX, preset: p }, k, v as never);
      assert.equal(s.preset, 'custom', `${p}: ${k}`);
      assert.deepEqual(s.custom, { ...valuesOf({ ...DEFAULT_GFX, preset: p }), [k]: v }, `${p}: ${k} keeps the rest`);
    }
  }
  const prof: AutoProfile = { v: AUTO_PROFILE_V, tier: 'ultra', stepDown: 0, dprCap: 3, hz: 120, benchMs: 2, why: '', at: 0 };
  assert.deepEqual(withPresetField({ ...DEFAULT_GFX }, 'shadows', false, prof).custom, { ...PRESETS.ultra, shadows: false }, 'Custom from Auto starts from the DETECTED tier');
});

test('resolve: accessibility switches override effects; Auto follows its profile', () => {
  assert.equal(resolveGfx({ ...DEFAULT_GFX, hideBgMotion: true }, false).parallax, false, 'hide background motion stops parallax');
  assert.equal(resolveGfx({ ...DEFAULT_GFX, reduceFlashing: true }, false).critFlash, false);
  assert.equal(resolveGfx({ ...DEFAULT_GFX, reduceMotion: true }, false).hitStop, false);
  assert.equal(resolveGfx({ ...DEFAULT_GFX, hitStop: false }, false).hitStop, false);
  const a = (tier: AutoProfile['tier'], hz: number, stepDown = 0, dprCap = 3): AutoProfile => ({ v: AUTO_PROFILE_V, tier, stepDown, dprCap, hz, benchMs: 3, why: '', at: 0 });
  assert.deepEqual(resolveGfx(DEFAULT_GFX, false, null).resolution, 'auto', 'no profile yet: v0.1 adaptive Auto');
  const u60 = resolveGfx(DEFAULT_GFX, false, a('ultra', 60));
  assert.deepEqual([u60.tier, u60.resolution, u60.frameCap, u60.particles, u60.richFx, u60.dprCap], ['ultra', 3, 60, 'ultra', true, 3], 'no 120 without a >90 Hz display');
  assert.equal(resolveGfx(DEFAULT_GFX, false, a('ultra', 120)).frameCap, 120);
  const down = resolveGfx(DEFAULT_GFX, false, a('ultra', 120, 1));
  assert.deepEqual([down.tier, down.glow, down.frameCap], ['high', 'high', 60], 'one step down = High');
  assert.equal(autoTierOf(a('high', 60, 9)), 'battery', 'never below Battery');
  assert.equal(resolveGfx(DEFAULT_GFX, false, a('high', 60, 0, 1.6)).dprCap, 1.6, 'the device cap (4096 px side) wins');
  assert.equal(resolveGfx({ ...DEFAULT_GFX, preset: 'custom', custom: { ...PRESETS.high, resolution: 1.5 } }, false, a('high', 60)).dprCap, 1.5);
});

test('sanitizeAuto: junk, an old decision table or a bad tier -> null (re-detect); values clamped', () => {
  assert.equal(sanitizeAuto(null), null);
  assert.equal(sanitizeAuto({ v: AUTO_PROFILE_V - 1, tier: 'high' }), null);
  assert.equal(sanitizeAuto({ v: AUTO_PROFILE_V, tier: 'mega' }), null);
  const p = sanitizeAuto({ v: AUTO_PROFILE_V, tier: 'high', stepDown: 7, dprCap: 9, hz: -3, why: 5 })!;
  assert.deepEqual([p.tier, p.stepDown, p.dprCap, p.hz, p.why], ['high', 3, 3, 0, '']);
});

test('audio + gameplay prefs: defaults, round trip, junk per field', () => {
  assert.deepEqual(sanitizeAudio(null), DEFAULT_AUDIO);
  assert.deepEqual(sanitizePlay('x'), DEFAULT_PLAY);
  const au = { master: 0.3, ui: 0, style: 'metal', bgMute: false } as const;
  assert.deepEqual(sanitizeAudio(au), au);
  assert.deepEqual(sanitizeAudio({ ...au, style: 'polka', master: 4 }), { ...au, style: 'hybrid', master: 1 });
  const pl = { numberFormat: 'eng', confirmBig: false, autoBuyDefault: true, showCombo: false, tapFeedback: 'off', damageNumberSize: 'l',
    focusDefault: true, vibrate: false, guardCue: 'ring-sound', guardSide: 'left', autoContinue: true } as const;
  assert.deepEqual(sanitizePlay(pl), pl);
  assert.deepEqual(sanitizePlay({ ...pl, guardSide: 'up', guardCue: 'beep', numberFormat: 'roman' }), { ...pl, guardSide: 'right', guardCue: 'ring', numberFormat: 'short' });
});

test('formatBig: short below 1e6; scientific and engineering above, rounding carries', () => {
  const short = (n: number) => `S${n}`;
  assert.equal(formatBig(999_999, 'sci', short), 'S999999');
  assert.equal(formatBig(1.234e15, 'short', short), 'S1234000000000000');
  assert.equal(formatBig(1.234e15, 'sci', short), '1.23e15');
  assert.equal(formatBig(1.234e15, 'eng', short), '1.23e15');
  assert.equal(formatBig(1.234e16, 'eng', short), '12.3e15');
  assert.equal(formatBig(1.234e17, 'eng', short), '123e15');
  assert.equal(formatBig(9.999e6, 'sci', short), '1.00e7');
  assert.equal(formatBig(999.96e15, 'eng', short), '1.00e18');
  assert.equal(formatBig(-2.5e9, 'sci', short), '-2.50e9');
});
