/** FX slice policy (src/battle/fx.ts): flash safety, hit-stop, number filtering, budgets and the per-setting mappings. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlashLimiter, HitStop, SLASH_A_MAX, SLASH_FOE, autoLean, effectiveGlow, flashSize, fpsCap, particleBudget, pinnedScale, showsNumber, slashAlpha, slashScale, weatherCounts, BAND_LOOK } from '../../src/battle/fx';
import { DEFAULT_GFX, FLASH_MAX_AREA, FLASH_MAX_PER_S, HITSTOP_MS, PARTICLE_CAP, resolveGfx } from '../../src/core/gfx';
import { parse } from '../../src/battle/palette';

test('the flash limiter never allows more than FLASH_MAX_PER_S onsets in any 1 s window', () => {
  const f = new FlashLimiter();
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const onsets: number[] = [];
  for (let t = 0; t < 60_000; t += rnd() * 120) if (f.allow(t, false)) onsets.push(t); // ~16 requests/s, far over the limit
  assert.ok(onsets.length > 40, 'it still flashes when allowed');
  for (const a of onsets) assert.ok(onsets.filter((b) => b >= a && b < a + 1000).length <= FLASH_MAX_PER_S, `window at ${a}`);
});

test('Reduce flashing: the limiter grants nothing', () => {
  const f = new FlashLimiter();
  for (let t = 0; t < 10_000; t += 500) assert.equal(f.allow(t, true), false);
});

test('flash quads are scaled under FLASH_MAX_AREA of the view; small ones are untouched', () => {
  const [w, h] = flashSize(1000, 1000, 402, 380);
  assert.ok(w * h < FLASH_MAX_AREA * 402 * 380, `${w * h}`);
  assert.deepEqual(flashSize(40, 40, 402, 380), [40, 40]);
});

test('hit-stop: crit and kill lengths, none under Reduce motion, a gap between stops, a kill extends a crit', () => {
  const h = new HitStop();
  assert.equal(h.trigger('crit', 1000, true), 0, 'Reduce motion: no hit-stop');
  assert.equal(h.scale(1001), 1);
  assert.equal(h.trigger('crit', 1000, false), HITSTOP_MS.crit);
  assert.equal(h.scale(1000 + HITSTOP_MS.crit - 1), 0);
  assert.equal(h.trigger('kill', 1010, false), HITSTOP_MS.kill - 10, 'a kill inside a crit stop extends it to the kill length');
  assert.equal(h.scale(1000 + HITSTOP_MS.kill - 1), 0);
  assert.equal(h.scale(1000 + HITSTOP_MS.kill), 1);
  assert.equal(h.trigger('crit', 1000 + HITSTOP_MS.kill + 100, false), 0, 'too soon after the last stop');
  assert.equal(h.trigger('crit', 1000 + HITSTOP_MS.kill + HitStop.GAP_MS, false), HITSTOP_MS.crit);
});

test('damage numbers: all / crits only / off, and gold floaters always stay', () => {
  const kinds = ['damage', 'crit', 'gold'] as const;
  assert.deepEqual(kinds.map((k) => showsNumber('all', k)), [true, true, true]);
  assert.deepEqual(kinds.map((k) => showsNumber('crits', k)), [false, true, true]);
  assert.deepEqual(kinds.map((k) => showsNumber('off', k)), [false, false, true]);
});

test('Auto drops glow at render scale <= 1.25; other presets keep theirs', () => {
  const auto = resolveGfx(DEFAULT_GFX, false), high = resolveGfx({ ...DEFAULT_GFX, preset: 'high' }, false);
  assert.equal(effectiveGlow(auto, 2), 'low');
  assert.equal(effectiveGlow(auto, 1.25), 'off');
  assert.equal(effectiveGlow(high, 1), 'high');
  assert.deepEqual([autoLean(auto, 2), autoLean(auto, 1.25), autoLean(high, 1)], [false, true, false], 'only Auto goes lean, and only when struggling');
});

test('resolution and frame rate mapping', () => {
  assert.equal(pinnedScale('auto', 2, 3), null);
  assert.equal(pinnedScale(2, 2, 3), 2);
  assert.equal(pinnedScale(2, 1.5, 3), 1.5, 'never above the DPR cap');
  assert.equal(pinnedScale(1.5, 2, 1), 1, 'never above the device ratio');
  assert.equal(fpsCap(30, 0), 30);
  assert.equal(fpsCap(60, 0), 0);
  assert.equal(fpsCap(60, 30), 30, 'the adaptive tier still applies at 60');
});

test('particle budget: weather + effects never exceed the cap; weather off gives effects everything', () => {
  for (const l of ['low', 'medium', 'high'] as const) {
    const b = particleBudget(l, true);
    assert.equal(b.fx + b.weather, PARTICLE_CAP[l]);
    assert.deepEqual(particleBudget(l, false), { fx: PARTICLE_CAP[l], weather: 0 });
  }
  for (const budget of [0, 3, 20, 45, 75]) {
    const c = weatherCounts(budget, [4, 3], [24, 14]);
    assert.ok([...c.fixed, ...c.fill].reduce((a, b) => a + b, 0) <= budget, `budget ${budget}`);
  }
  assert.deepEqual(weatherCounts(75, [4, 3], [24, 14]), { fixed: [4, 3], fill: [24, 14] });
});

test('band looks: six bands, and no grade tint is saturated red (flash-safe colours)', () => {
  assert.equal(BAND_LOOK.length, 6);
  for (const L of BAND_LOOK) for (const c of [L.washTop, L.washLow, L.light]) {
    const [r, g, b] = parse(c);
    assert.ok(!(r > 200 && g < 80 && b < 80), `${L.weather} ${c}`);
  }
});

test('QA N9: a slash never spans more than SLASH_FOE of its foe nor draws above SLASH_A_MAX (the old one was a 300 px white crescent)', () => {
  // desktop k ~3.4 on a 410 px snail: the old k-sized slash was 0.7 * 3.4 * 128 = 305 px (0.74 of the foe) at 0.6-0.95
  for (const [k, h] of [[3.4, 410], [1.1, 120], [2, 600], [0.8, 60]]) for (const s of [0.4, 0.5, 0.7, 0.8]) {
    const px = slashScale(s, k, h) * 128;
    assert.ok(px <= SLASH_FOE * h + 1e-6, `k ${k} foe ${h}: ${px} px`);
    assert.ok(px <= s * k * 128 + 1e-6, 'never larger than the k size');
  }
  for (const a of [0.5, 0.7, 0.9, 1]) assert.ok(slashAlpha(a) <= SLASH_A_MAX);
  assert.equal(slashAlpha(0.2), 0.2);
});
