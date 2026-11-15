/** The adaptive render scale (G6 fix): pure stepping logic, driven with synthetic frame times. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RenderScale } from '../../src/battle/render-scale';

/** Feeds `seconds` of frames of `ms` each from time `t`; returns the end time and every (scale|fps) the class reported. */
function run(r: RenderScale, t: number, seconds: number, ms: number, seen: string[]): number {
  const end = t + seconds * 1000;
  for (; t < end; t += ms) if (r.frame(ms, t)) seen.push(`${r.scale()}|${r.fps()}`);
  return t;
}

test('slow frames step 2 -> 1.5 -> 1.25 -> 1 -> 1 at 30 renders/s, at most one step per 2 s', () => {
  const r = new RenderScale(2, () => 3);
  const seen: string[] = [];
  assert.equal(r.scale(), 2);
  assert.equal(r.fps(), 0);
  let t = run(r, 0, 1.9, 30, seen);
  assert.deepEqual(seen, [], 'nothing in the first ~2 s (too few samples, then one window)');
  t = run(r, t, 14, 30, seen);
  assert.deepEqual(seen, ['1.5|0', '1.25|0', '1|0', '1|30']);
  run(r, t, 10, 30, seen);
  assert.equal(seen.length, 4, 'the lowest step is the floor');
});

test('fast frames step back up only after ~10 s, one level at a time; never above the device pixel ratio', () => {
  const r = new RenderScale(2, () => 3);
  const seen: string[] = [];
  let t = run(r, 0, 16, 30, seen); // down to 1 at 30 renders/s
  seen.length = 0;
  t = run(r, t, 9, 10, seen);
  assert.deepEqual(seen, [], 'not before 10 s of good frames');
  run(r, t, 25, 10, seen);
  assert.deepEqual(seen.slice(0, 2), ['1|0', '1.25|0']);
  const low = new RenderScale(2, () => 1); // a 1x device: only the render-rate step can change anything
  const s2: string[] = [];
  run(low, 0, 12, 30, s2);
  assert.deepEqual(s2, ['1|30']);
});

test('a step up that is undone within 5 s doubles the wait before the next step up (no oscillation)', () => {
  const r = new RenderScale(1.5, () => 3);
  const seen: string[] = [];
  let t = run(r, 0, 8, 30, seen); // 1.5 -> 1.25 -> 1 -> 1@30
  assert.deepEqual(seen, ['1.25|0', '1|0', '1|30']);
  t = run(r, t, 13, 10, seen); // up after 10 s of good frames (the first ~2 s still hold slow ones)
  assert.equal(seen.at(-1), '1|0');
  t = run(r, t, 2.5, 30, seen); // slow again at once: down, and the wait doubles
  assert.equal(seen.at(-1), '1|30');
  const n = seen.length;
  t = run(r, t, 15, 10, seen);
  assert.equal(seen.length, n, 'no step up after 15 s: the wait is now 20 s');
  run(r, t, 9, 10, seen);
  assert.equal(seen.at(-1), '1|0');
});

test('a resume gap or a hidden tab is not a slow frame', () => {
  const r = new RenderScale(2, () => 3);
  const seen: string[] = [];
  let t = 0;
  for (let i = 0; i < 200; i++) { t += 16; r.frame(16, t); t += 400; if (r.frame(400, t)) seen.push('x'); }
  assert.deepEqual(seen, []);
});
