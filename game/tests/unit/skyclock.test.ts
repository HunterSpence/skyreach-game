// The Sky Clock (docs/design/2026-11-14-bosses.md): local phases across DST, the real moon, the zone cooldown, phase powers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHASE_MATERIALS, TZ_COOLDOWN_MS, bossAffinityMods, moonAt, phaseChip, phaseDropMult, phaseMods, resolveTz, serverClock, skyPhase,
  type SkyPhase,
} from '../../src/core/skyclock';

const H = 3_600_000;
/** UTC ms of a local wall time at a KNOWN UTC offset (hours), written out by hand per date (independent of the module). */
const at = (date: string, hh: number, mm: number, offsetH: number): number => Date.parse(`${date}T00:00:00Z`) + (hh * 60 + mm) * 60_000 - offsetH * H;

// [zone, date, UTC offset that day]: each zone's DST-change day and a plain day (offsets from the published 2026 rules).
const DAYS: [string, string, number][] = [
  ['America/New_York', '2026-03-08', -4], // DST began 02:00 EST -> 03:00 EDT
  ['America/New_York', '2026-11-01', -5], // DST ended 02:00 EDT -> 01:00 EST
  ['America/New_York', '2026-07-15', -4],
  ['Europe/London', '2026-03-29', 1], // BST began 01:00 GMT
  ['Europe/London', '2026-10-25', 0], // BST ended 02:00 BST
  ['Europe/London', '2026-01-15', 0],
  ['Australia/Sydney', '2026-04-05', 10], // AEDT ended 03:00 -> 02:00 AEST
  ['Australia/Sydney', '2026-10-04', 11], // AEDT began 02:00 -> 03:00
  ['Australia/Sydney', '2026-06-15', 10],
];
const EDGES: [number, number, SkyPhase][] = [
  [4, 59, 'night'], [5, 0, 'dawn'], [7, 59, 'dawn'], [8, 0, 'day'], [16, 59, 'day'], [17, 0, 'dusk'], [19, 59, 'dusk'], [20, 0, 'night'], [23, 30, 'night'],
];

test('phase boundaries hold on DST-change days in 3 time zones', () => {
  for (const [tz, date, off] of DAYS) for (const [hh, mm, want] of EDGES) {
    assert.equal(skyPhase(at(date, hh, mm, off), tz).phase, want, `${tz} ${date} ${hh}:${mm}`);
  }
});

test('progress and the countdown use real time across a DST night', () => {
  // New York, night of 2026-03-07 -> 08: 20:00 EST (01:00Z) to 05:00 EDT (09:00Z) = 8 real hours.
  const s = skyPhase(Date.parse('2026-03-08T02:00:00Z'), 'America/New_York');
  assert.equal(s.phase, 'night'); assert.equal(s.nextInMs, 7 * H); assert.ok(Math.abs(s.t - 1 / 8) < 1e-9);
  // the fall-back night 2026-10-31 -> 11-01 is 10 real hours
  const f = skyPhase(Date.parse('2026-11-01T00:00:00Z'), 'America/New_York'); // 20:00 EDT
  assert.equal(f.phase, 'night'); assert.equal(f.nextInMs, 10 * H); assert.equal(f.t, 0);
  assert.deepEqual(phaseChip(skyPhase(at('2026-07-15', 16, 15, -4), 'America/New_York')), { icon: '☀', label: 'Day', next: 'Dusk in 45m' });
  assert.equal(phaseChip(s).next, 'Dawn in 7h 0m');
});

test('the real moon: published 2026 full and new moons (USNO times) within a day', () => {
  for (const [iso, want] of [['2026-11-24T14:53Z', 'full'], ['2026-12-24T01:28Z', 'full'], ['2026-11-09T07:02Z', 'new'], ['2026-12-09T00:52Z', 'new']] as const) {
    const ms = Date.parse(iso), m = moonAt(ms);
    assert.equal(m.moon, want, iso);
    const exact = want === 'full' ? 29.530588853 / 2 : 0;
    const off = Math.min(Math.abs(m.age - exact), Math.abs(m.age - 29.530588853 - exact));
    assert.ok(off < 1, `${iso}: ${off.toFixed(2)} d from exact`);
    assert.equal(moonAt(ms - 22 * H).moon, want); assert.equal(moonAt(ms + 22 * H).moon, want);
  }
  assert.equal(moonAt(Date.parse('2026-11-16T12:00Z')).moon, 'waxing');
  assert.equal(moonAt(Date.parse('2026-12-01T12:00Z')).moon, 'waning');
  assert.ok(moonAt(Date.parse('2026-11-24T14:53Z')).illum > 0.99);
});

test('time zone changes are honoured at most once per 24 h of SERVER time', () => {
  const t0 = Date.parse('2026-11-14T12:00:00Z');
  const a = resolveTz(null, 'America/Chicago', t0);
  assert.deepEqual(a.state, { tz: 'America/Chicago', tzAt: t0 }); assert.ok(a.changed);
  const b = resolveTz(a.state, 'Asia/Tokyo', t0 + 5 * H); // flying to Tokyo the same day: not yet
  assert.equal(b.state.tz, 'America/Chicago'); assert.equal(b.changed, false); assert.equal(b.nextChangeAt, t0 + TZ_COOLDOWN_MS);
  const c = resolveTz(b.state, 'Asia/Tokyo', t0 + TZ_COOLDOWN_MS);
  assert.deepEqual(c.state, { tz: 'Asia/Tokyo', tzAt: t0 + TZ_COOLDOWN_MS }); assert.ok(c.changed);
  const d = resolveTz(c.state, 'America/Chicago', t0 + TZ_COOLDOWN_MS + H); // a quick flip back is refused
  assert.equal(d.state.tz, 'Asia/Tokyo');
  assert.equal(resolveTz(null, 'Not/AZone', t0).state.tz, 'UTC');
  assert.equal(skyPhase(t0, 'Not/AZone').phase, skyPhase(t0, 'UTC').phase);
});

test('the server clock ignores the device clock (anchored to performance.now)', () => {
  const now = serverClock({ serverMs: 1_000_000, sentPerf: 500, recvPerf: 700 });
  assert.equal(now(700), 1_000_100); // half the round trip
  assert.equal(now(1700), 1_001_100);
});

test('phase powers: Solar by day, Lunar at night, Twilight in between; the Full and New Moon nights', () => {
  const day = phaseMods('day', 'full');
  assert.equal(day.power, 'solar'); assert.deepEqual([day.critDamage, day.gold, day.skyfall, day.crew, day.guardMs], [1.25, 1.1, 1.3, 1, 0]);
  assert.equal(day.moonlit, false, 'the moon only matters at night');
  const night = phaseMods('night', 'waxing');
  assert.equal(night.power, 'lunar'); assert.deepEqual([night.crew, night.dragon, night.guardMs, night.venomTaken, night.gold], [1.15, 1.2, 20, 0.7, 1]);
  const full = phaseMods('night', 'full');
  assert.ok(Math.abs(full.crew - 1.3) < 1e-9 && Math.abs(full.dragon - 1.4) < 1e-9 && full.guardMs === 40 && Math.abs(full.venomTaken - 0.4) < 1e-9);
  assert.ok(full.moonlit && full.eliteChance === 3 && full.label === 'Full Moon');
  const nw = phaseMods('night', 'new');
  assert.ok(nw.shadow && nw.enemyHp === 1.25 && nw.enemyDamage === 1.15 && nw.loot === 1.5 && nw.crew === 1.15);
  for (const p of ['dawn', 'dusk'] as const) {
    const t = phaseMods(p, 'full');
    assert.equal(t.power, 'twilight'); assert.equal(t.comboDecay, 0.75);
    assert.ok(Math.abs(t.gold - 1.05) < 1e-9 && Math.abs(t.crew - 1.075) < 1e-9 && !t.moonlit);
  }
});

test('phase-only forge drops and the boss affinity maths', () => {
  for (const [id, need] of Object.entries(PHASE_MATERIALS)) for (const p of ['dawn', 'day', 'dusk', 'night'] as SkyPhase[]) {
    assert.equal(phaseDropMult(id, p), p === need ? 1 : 0);
  }
  assert.equal(phaseDropMult('meadowShard', 'night'), 1);
  // sunborn Prism Sovereign: +35% at night, its Refraction weakened; by day it gains Noon Spectrum
  assert.deepEqual(bossAffinityMods(7, 'night'), { affinity: 'sunborn', relation: 'opposing', damageTaken: 1.35, weakened: 'refraction', phaseMove: null, hint: 'Weak at Night 🌙' });
  assert.equal(bossAffinityMods(7, 'day').phaseMove, 'noon-spectrum');
  assert.equal(bossAffinityMods(7, 'dusk').damageTaken, 1);
  assert.equal(bossAffinityMods(2, 'night').relation, 'neutral'); // Cumulus Ram has no affinity
});
