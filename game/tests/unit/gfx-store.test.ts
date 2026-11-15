// The graphics store (src/app/gfx-store.ts): load / save / sanitize / subscribe / preset flip, plus the rAF cadence watch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCadence, createGfxStore, TEXT_SCALE } from '../../src/app/gfx-store';
import type { StorageLike } from '../../src/app/gfx-store';
import { DEFAULT_GFX, GFX_STORAGE_KEY, LOW_POWER_HINT_S, PRESETS } from '../../src/core/gfx';
import { APP_DEFAULT_GFX } from '../../src/app/gfx-store';

const mem = (init: Record<string, string> = {}): StorageLike & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};

test('a first run resolves to the defaults and writes nothing until something changes', () => {
  const st = mem();
  const g = createGfxStore(st, () => false);
  assert.equal(g.get().preset, 'auto');
  assert.deepEqual(g.settings(), APP_DEFAULT_GFX, 'core defaults + the FPS number on (Hunter 11-14, V02-PLAN 83)');
  assert.equal(g.get().showFps, true);
  assert.deepEqual(st.data, {});
});

test('every change is saved under GFX_STORAGE_KEY and a new store loads it back', () => {
  const st = mem();
  const a = createGfxStore(st, () => false);
  a.setPreset('high');
  a.patch({ textSize: 'l', colorBlind: true, shake: 0.4 });
  assert.ok(st.data[GFX_STORAGE_KEY]);
  const b = createGfxStore(st, () => false);
  assert.equal(b.get().preset, 'high');
  assert.equal(b.get().textSize, 'l');
  assert.equal(b.get().colorBlind, true);
  assert.equal(b.get().shake, 0.4);
  assert.deepEqual(b.get().resolution, PRESETS.high.resolution);
});

test('junk in storage falls back to defaults field by field', () => {
  const junk = mem({ [GFX_STORAGE_KEY]: JSON.stringify({ preset: 'turbo', textSize: 'l', shake: 'lots', custom: { fps: 144 } }) });
  const g = createGfxStore(junk, () => false);
  assert.equal(g.get().preset, 'auto');
  assert.equal(g.get().textSize, 'l', 'a valid field survives its invalid neighbours');
  assert.equal(g.get().shake, 1);
  assert.deepEqual(g.settings().custom, DEFAULT_GFX.custom);
  assert.equal(createGfxStore(mem({ [GFX_STORAGE_KEY]: '{not json' }), () => false).get().preset, 'auto');
  assert.equal(createGfxStore(null, () => false).get().preset, 'auto', 'blocked storage still works for the session');
});

test('a manual change to a preset field flips to Custom and keeps the rest of the preset', () => {
  const g = createGfxStore(mem(), () => false);
  g.setPreset('high');
  g.setField('particles', 'low');
  assert.equal(g.get().preset, 'custom');
  assert.equal(g.get().particles, 'low');
  assert.equal(g.get().glow, 'high', 'High\'s other values carry over');
  assert.equal(g.get().resolution, 3, 'High is native resolution since v0.2 (QUALITY FIRST)');
  g.setPreset('balanced');
  assert.equal(g.get().resolution, 1.5);
  g.setPreset('custom');
  assert.equal(g.get().preset, 'custom');
  assert.equal(g.get().resolution, 1.5, 'picking Custom starts from the preset you were on');
  g.patch({ textSize: 's' });
  assert.equal(g.get().preset, 'custom', 'personal fields do not touch the preset');
});

test('Battery saver is the battery preset; off goes back to Auto', () => {
  const g = createGfxStore(mem(), () => false);
  g.setBatterySaver(true);
  assert.deepEqual([g.get().preset, g.get().fps, g.get().resolution, g.get().glow, g.get().weather], ['battery', 30, 1, 'off', false]);
  g.setBatterySaver(false);
  assert.equal(g.get().preset, 'auto');
  assert.equal(g.get().fps, 60);
});

test('subscribers hear each real change once, not a no-op, and can unsubscribe', () => {
  const g = createGfxStore(mem(), () => false);
  const seen: string[] = [];
  const off = g.subscribe((x) => seen.push(x.preset));
  g.setPreset('balanced');
  g.setPreset('balanced');
  g.setField('fps', 30);
  assert.deepEqual(seen, ['balanced', 'custom']);
  off();
  g.setPreset('high');
  assert.equal(seen.length, 2);
});

test('reduce motion follows the OS until the player chooses; refresh() re-reads it', () => {
  let os = false;
  const g = createGfxStore(mem(), () => os);
  const seen: boolean[] = [];
  g.subscribe((x) => seen.push(x.reduceMotion));
  assert.equal(g.get().reduceMotion, false);
  os = true;
  g.refresh();
  assert.deepEqual([g.get().reduceMotion, g.get().shake], [true, 0]);
  g.patch({ reduceMotion: false });
  assert.deepEqual([g.get().reduceMotion, g.get().shake], [false, 1], 'an explicit Off beats the OS');
  assert.deepEqual(seen, [true, false]);
});

test('reset restores the defaults (and the stored copy)', () => {
  const st = mem();
  const g = createGfxStore(st, () => false);
  g.setPreset('high');
  g.patch({ showFps: true, textSize: 's' });
  g.reset();
  assert.deepEqual(g.settings(), APP_DEFAULT_GFX);
  assert.deepEqual(JSON.parse(st.data[GFX_STORAGE_KEY]), APP_DEFAULT_GFX);
  assert.notEqual(g.settings().custom, DEFAULT_GFX.custom, 'the frozen default is never handed out for mutation');
});

test('text scale: M is exactly 1 (the default look is unchanged)', () => {
  assert.equal(TEXT_SCALE.m, 1);
  assert.ok(TEXT_SCALE.s < 1 && TEXT_SCALE.l > 1);
});

test('cadence: measures Hz from the median, ignores resume gaps', () => {
  const c = createCadence();
  assert.equal(c.hz(), 0, 'no frames yet');
  for (let i = 0; i < 30; i++) c.push(16.67);
  assert.ok(Math.abs(c.hz() - 60) < 0.5);
  c.push(9000); // a resume gap is not a frame
  assert.ok(Math.abs(c.hz() - 60) < 0.5);
  const hi = createCadence();
  for (let i = 0; i < 30; i++) hi.push(8.33);
  assert.ok(hi.hz() > 100, 'a 120 Hz screen is detected');
});

test('low power: ~30 Hz held for LOW_POWER_HINT_S fires ONCE; 60 Hz never does; a recovery resets the clock', () => {
  const c = createCadence();
  for (let i = 0; i < 30; i++) c.push(16.67);
  for (let s = 0; s < 3 * LOW_POWER_HINT_S; s += 0.5) assert.equal(c.lowPower(0.5), false, '60 Hz never fires');

  const lp = createCadence();
  for (let i = 0; i < 30; i++) lp.push(33.3);
  let fired = 0;
  let at = 0;
  for (let s = 0.5; s <= 3 * LOW_POWER_HINT_S; s += 0.5) if (lp.lowPower(0.5)) { fired++; at = s; }
  assert.equal(fired, 1, 'once per session');
  assert.ok(at >= LOW_POWER_HINT_S && at <= LOW_POWER_HINT_S + 0.5, `fired at ${at} s`);

  const flaky = createCadence();
  for (let i = 0; i < 30; i++) flaky.push(33.3);
  for (let s = 0; s < LOW_POWER_HINT_S - 1; s += 0.5) assert.equal(flaky.lowPower(0.5), false);
  for (let i = 0; i < 30; i++) flaky.push(16.67); // back to 60 Hz: the clock restarts
  assert.equal(flaky.lowPower(0.5), false);
  for (let i = 0; i < 30; i++) flaky.push(33.3);
  for (let s = 0; s < LOW_POWER_HINT_S - 1; s += 0.5) assert.equal(flaky.lowPower(0.5), false, 'not carried over');
});

// ---------- v0.2: the preference stores (audio, gameplay), XL text, Custom from a detected Auto ----------
import { createPrefStore } from '../../src/app/gfx-store';
import { AUDIO_STORAGE_KEY, DEFAULT_AUDIO, DEFAULT_PLAY, PLAY_STORAGE_KEY, sanitizeAudio, sanitizePlay } from '../../src/core/gfx';

test('pref stores: sanitize on load and patch, persist, notify once per real change, reset', () => {
  const st = mem({ [PLAY_STORAGE_KEY]: JSON.stringify({ guardSide: 'left', numberFormat: 'roman' }) });
  const p = createPrefStore(st, PLAY_STORAGE_KEY, sanitizePlay);
  assert.deepEqual(p.get(), { ...DEFAULT_PLAY, guardSide: 'left' }, 'junk dropped, the good field kept');
  const seen: string[] = [];
  p.subscribe((v) => seen.push(v.guardCue));
  p.set({ guardCue: 'off' });
  p.set({ guardCue: 'off' });
  p.set({ guardCue: 'beep' as never });
  assert.deepEqual(seen, ['off', 'ring'], 'a no-op is silent; an invalid value sanitizes back to the default');
  assert.equal(JSON.parse(st.data[PLAY_STORAGE_KEY]).guardSide, 'left');
  p.reset();
  assert.deepEqual(createPrefStore(st, PLAY_STORAGE_KEY, sanitizePlay).get(), DEFAULT_PLAY);
  const a = createPrefStore(null, AUDIO_STORAGE_KEY, sanitizeAudio);
  a.set({ master: 0.4 });
  assert.equal(a.get().master, 0.4, 'blocked storage: the choice lasts the session');
  assert.deepEqual({ ...a.get(), master: 1 }, DEFAULT_AUDIO);
});

test('text scale XL and Custom from a detected Auto tier', () => {
  assert.ok(TEXT_SCALE.xl > TEXT_SCALE.l);
  const g = createGfxStore(mem(), () => false);
  g.setAuto({ v: 1, tier: 'ultra', stepDown: 0, dprCap: 3, hz: 60, benchMs: 3, why: '', at: 0 });
  g.setPreset('custom');
  assert.deepEqual({ ...g.settings().custom }, { ...PRESETS.ultra, fps: 60 }, 'Custom starts from what Auto was showing (60 Hz display)');
});

test('FPS number: on for a first run and for a stored choice from before the rule; an explicit Off survives a reload (V02-PLAN 83)', () => {
  assert.equal(createGfxStore(mem({ [GFX_STORAGE_KEY]: JSON.stringify({ preset: 'high' }) }), () => false).get().showFps, true);
  const st = mem();
  const g = createGfxStore(st, () => false);
  g.patch({ showFps: false });
  assert.equal(createGfxStore(st, () => false).get().showFps, false);
});
