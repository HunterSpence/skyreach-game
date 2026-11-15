// Self-check for the playtest helpers: node --test tests/playtest/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { casualSessions, mulberry32, parseArgs, timelineHtml, Watchdog, withinTol } from './lib.mjs';

test('withinTol is +-10% of the sim value, inclusive', () => {
  assert.ok(withinTol(90, 100) && withinTol(110, 100));
  assert.ok(!withinTol(89, 100) && !withinTol(111, 100));
  assert.ok(withinTol(0, 0) && !withinTol(1, 0));
});

test('parseArgs reads values, =values and flags', () => {
  assert.deepEqual(parseArgs(['--profile', 'idle', '--minutes=30', '--prebuilt']), { profile: 'idle', minutes: '30', prebuilt: true });
  assert.throws(() => parseArgs(['oops']));
});

test('casualSessions: 3 a day at 0 h, 8 h, 16 h', () => {
  assert.deepEqual(casualSessions(86400), [0, 28800, 57600]);
  assert.deepEqual(casualSessions(86401).length, 4);
  assert.deepEqual(casualSessions(360), [0]);
});

test('Watchdog: stuck after 180 s without change or action; an action resets it', () => {
  const w = new Watchdog();
  assert.equal(w.life(0, 'a'), false);
  assert.equal(w.life(180, 'a'), false);
  assert.equal(w.life(181, 'a'), true);
  assert.equal(w.life(182, 'a', true), false);
  assert.equal(w.life(300, 'b'), false);
});

test('Watchdog: a block counts only while continuous and longer than 10 s', () => {
  const w = new Watchdog();
  assert.equal(w.blocked('boon', 0, false), false);
  assert.equal(w.blocked('boon', 10, false), false);
  assert.equal(w.blocked('boon', 10.5, false), true);
  assert.equal(w.blocked('boon', 11, true), false);
  assert.equal(w.blocked('boon', 40, false), false);
});

test('mulberry32 is deterministic and in [0,1)', () => {
  const a = mulberry32(7), b = mulberry32(7);
  for (let i = 0; i < 50; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); }
});

test('timelineHtml renders a self-contained page with an svg', () => {
  const html = timelineHtml({
    profile: 'active', class: null, verdict: 'PASS', gameSec: 120, realSec: 3, speedup: 40, bestFloor: 7, counts: { reforges: 0, guardianKills: 1, guardianFails: 0, taps: 600 },
    rows: [{ t: 0, floor: 1, gold: 0 }, { t: 60, floor: 4, gold: 900 }, { t: 120, floor: 7, gold: 1e6 }], events: [{ t: 60, type: 'guardianKill' }], errors: [], failures: [],
    shots: [{ file: 'shot-001.png', t: 60, floor: 4 }],
  });
  assert.match(html, /<svg[\s\S]*<polyline[\s\S]*<\/svg>/);
  assert.match(html, /shot-001\.png/);
});
