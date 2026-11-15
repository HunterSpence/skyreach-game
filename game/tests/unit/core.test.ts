/** Unit tests for the pure core (gates G2 + G2 amendment + blue-verify fixes). Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import { fnv1a32 } from '../../src/core/codec';
import { BOON_IDS, FAULT_SEAMS } from '../../src/core/api';
import type { GameState } from '../../src/core/api';
import { ALLY_CURVE } from '../../src/core/allies-data';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
const close = (a: number, b: number, tol: number, msg?: string) => assert.ok(rel(a, b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
/** Every number in a state, with its path. */
function* numbers(x: unknown, p = 's'): Generator<[string, number]> {
  if (typeof x === 'number') yield [p, x];
  else if (Array.isArray(x)) for (let i = 0; i < x.length; i++) yield* numbers(x[i], `${p}[${i}]`);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) yield* numbers(v, `${p}.${k}`);
}
function assertSane(s: GameState) {
  for (const [p, v] of numbers(s)) assert.ok(Number.isFinite(v) && Math.abs(v) <= 1e300, `${p} = ${v}`);
}
const fresh = () => engine.newGame();

// ---------- G2: cost formula (fixed: base * 1.07^level) ----------
test('G2 cost hand values at levels 0/1/25/100 (relative error <= 1e-12)', () => {
  close(B.levelCost(10, 0), 10, 1e-12);
  close(B.levelCost(10, 1), 10.7, 1e-12);
  close(B.levelCost(10, 25), 54.2743264012289, 1e-12);
  close(B.levelCost(10, 100), 8677.16325566412, 1e-12);
});

test('buy spends exactly the quoted cost and raises the level', () => {
  const s = fresh();
  engine.grant(s, 1000);
  const before = s.gold;
  const ev = engine.buy(s, 'brann');
  assert.equal(s.crew.brann, 2);
  close(before - s.gold, 10.7, 1e-12);
  assert.equal(ev[0].t, 'buy');
  s.buyMode = 10;
  engine.buy(s, 'brann');
  assert.equal(s.crew.brann, 12);
  s.buyMode = 'max';
  const v = engine.view(s).units.find((u) => u.id === 'brann')!;
  assert.ok(v.count >= 1 && v.cost <= s.gold);
  engine.buy(s, 'brann');
  assert.ok(s.gold < B.levelCost(10, s.crew.brann), 'max buy leaves less than the next level');
  assert.deepEqual(engine.buy(fresh(), 'astra'), [], 'locked unit cannot be bought');
});

// ---------- G2: milestones x2 at 25/50/75 ----------
test('G2 milestones: damage doubles at levels 25/50/75 (checked at 24/25/49/50/75)', () => {
  assert.equal(B.milestoneMult(24), 1);
  assert.equal(B.milestoneMult(25), 2);
  assert.equal(B.milestoneMult(49), 2);
  assert.equal(B.milestoneMult(50), 4);
  assert.equal(B.milestoneMult(75), 8);
  const s = fresh();
  const dps = (lv: number) => {
    s.crew.brann = lv;
    return engine.view(s).crewDps;
  };
  close(dps(25) / dps(24), (25 / 24) * 2, 1e-12);
  close(dps(50) / dps(49), (50 / 49) * 2, 1e-12);
  close(dps(75) / dps(74), (75 / 74) * 2 * ALLY_CURVE.breakMult, 1e-12); // v0.3: the ally curve's first breakthrough is also at 75
  s.climberLevel = 25;
  s.crew.brann = 0; // no crew: the tap's share of crew DPS (G3h) is 0, so this checks the Climber's own strike
  s.climberClass = 'captain'; // a class with no tap modifier: this test is about milestones (class maths: classes.test.ts)
  close(engine.view(s).tapDamage, 26 * 2, 1e-12);
});

// ---------- G2 amendment: Sparks (hand-written literals; never computed from sparkBase/sparkGrowth/sparksFor) ----------
const SPARKS_AT: [number, number][] = [
  [19, 0],
  [20, 52],
  [25, 52],
  [30, 73],
  [50, 708],
  [100, 204630],
];
const MAX_FLOOR = 996; // v0.3: the horizon bounds gear x roster x Sky Clock (HORIZON_ROSTER 1e3): 2 floors lower (v0.2 998, v0.1 1000)
const SPARKS_AT_MAX_FLOOR = 3.226675415450227e49 / 1.12 ** 2; // = the floor-998 literal / 1.12^2
test('G2 Sparks literals at climbBest 19/20/25/30/50/100/MAX_FLOOR; integer, monotone, finite', () => {
  const s = fresh();
  for (const [floor, want] of SPARKS_AT) {
    s.climbBestFloor = floor;
    s.bestFloor = Math.max(s.bestFloor, floor);
    assert.equal(engine.sparksFor(s), want, `climbBest ${floor}`);
  }
  assert.equal(B.maxFloor(), MAX_FLOOR);
  s.climbBestFloor = s.bestFloor = MAX_FLOOR;
  const top = engine.sparksFor(s);
  assert.ok(Number.isInteger(top) && Number.isFinite(top));
  close(top, SPARKS_AT_MAX_FLOOR, 1e-12, 'MAX_FLOOR');
  let prev = 0;
  for (let f = 1; f <= B.maxFloor(); f++) {
    const v = B.sparksForFloor(f);
    assert.ok(Number.isInteger(v) && Number.isFinite(v) && v >= prev, `floor ${f}: ${v}`);
    prev = v;
  }
});

test('G1b: no Math.pow(x, 1/3) and no cube-root formula anywhere in src', () => {
  const walk = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  for (const f of walk('src').filter((f) => f.endsWith('.ts')))
    assert.doesNotMatch(readFileSync(f, 'utf8'), /Math\.pow\([^)]*1 ?\/ ?3/, f);
});

// ---------- Time rule ----------
test('sub-tick: 60 x elapse(1/60) equals elapse(1) within 1e-9 relative', () => {
  const a = fresh();
  const b = fresh();
  const ra = engine.rng(7);
  const rb = engine.rng(7);
  for (let i = 0; i < 60; i++) engine.elapse(a, 1 / 60, ra);
  engine.elapse(b, 1, rb);
  close(a.enemyHp, b.enemyHp, 1e-9, 'enemyHp');
  close(a.gold, b.gold, 1e-9, 'gold');
  assert.equal(a.floor, b.floor);
  assert.equal(a.enemyIndex, b.enemyIndex);
  close(a.stats.playSeconds, b.stats.playSeconds, 1e-9);
});

test('elapse metamorphic: elapse(a) + elapse(b) = elapse(a + b), same seed, no input (incl. a Guardian arrival)', () => {
  // [a, b, start floor, crew strong?]; the weak floor-5 case splits mid-Guardian, expires its timer inside a tick,
  // farms one clear and re-arrives on the Guardian mid-tick.
  const cases: [number, number, number, boolean][] = [[0.13, 0.29, 1, true], [7.3, 11.9, 3, true], [20.05, 25.17, 4, true], [1.0, 58.5, 9, true], [12.37, 33.11, 5, false]];
  let fails = 0;
  const strikes = B.K.strikePct;
  // v0.2: run every case with enemy strikes (the weak case now loses its party first) and once without (the timer path)
  for (const quiet of [false, true]) {
  if (quiet) B.tune({ strikePct: [[1, 0]] });
  for (const [x, y, floor, strong] of cases) {
    const a = fresh();
    const b = fresh();
    for (const s of [a, b]) {
      engine.setFloor(s, floor);
      if (!strong) continue;
      engine.grant(s, 1e4);
      s.buyMode = 'max';
      engine.buy(s, 'brann');
    }
    engine.elapse(a, x, engine.rng(3));
    engine.elapse(a, y, engine.rng(99)); // no kill draws randomness without boons, so a fresh rng is equivalent
    fails += engine.elapse(b, x + y, engine.rng(3)).events.filter((e) => e.t === 'guardianFail' || (!quiet && e.t === 'partyDown')).length;
    assert.equal(a.floor, b.floor, `floor after ${x}+${y}`);
    assert.equal(a.enemyIndex, b.enemyIndex);
    close(a.enemyHp, b.enemyHp, 1e-9, 'enemyHp');
    close(a.gold, b.gold, 1e-9, 'gold');
    close(a.guardianTimeLeft || 1, b.guardianTimeLeft || 1, 1e-9, 'guardian timer');
    assert.equal(a.stats.kills, b.stats.kills);
    assert.equal(a.stats.guardianFails, b.stats.guardianFails);
    close(a.party.hp || 1, b.party.hp || 1, 1e-9, 'party hp');
    assert.equal(a.party.hold, b.party.hold);
  }
  }
  B.tune({ strikePct: strikes });
  assert.ok(fails >= 2, 'the weak case must lose its Guardian inside the window (down with strikes, timer without)');
});

test('a backward or zero clock pays nothing', () => {
  const s = fresh();
  const before = JSON.stringify(s);
  assert.deepEqual(engine.elapse(s, -3600, engine.rng(1)), { events: [], offline: null });
  assert.deepEqual(engine.elapse(s, 0, engine.rng(1)), { events: [], offline: null });
  assert.deepEqual(engine.elapse(s, Number.NaN, engine.rng(1)), { events: [], offline: null });
  assert.equal(JSON.stringify(s), before);
  assert.equal(engine.offlineEarnings(s, -50).gold, 0);
});

// ---------- Offline ----------
function midGame(): GameState {
  const s = fresh();
  engine.setFloor(s, 18);
  engine.setFloor(s, 12);
  s.crew = { brann: 40, wren: 30, lumen: 20, kesh: 0, astra: 0 };
  return s;
}
test('offline: capped at 8 h, never negative, beyond the cap pays exactly the cap', () => {
  const s = midGame();
  const at8 = engine.offlineEarnings(s, 8 * 3600);
  const at20 = engine.offlineEarnings(s, 20 * 3600);
  assert.equal(at8.seconds, 8 * 3600);
  assert.equal(at20.seconds, 8 * 3600);
  assert.equal(at20.capped, true);
  assert.equal(at8.capped, false);
  assert.equal(at20.gold, at8.gold);
  assert.equal(at20.awaySeconds, 20 * 3600);
  assert.ok(at8.gold > 0);
  assert.ok(at8.toFloor <= s.bestFloor && at8.floorsGained >= 0);
  s.summit.longWatch = 2;
  assert.equal(engine.offlineEarnings(s, 100 * 3600).seconds, 24 * 3600);
  assert.equal(engine.view(s).offlineCapHours, 24);
});

test('offline elapse applies the result once; a second immediate resume pays 0', () => {
  const s = midGame();
  const r = engine.rng(1);
  // the app's resume step: away = now - lastSeenMs, stamp, then elapse
  const resume = (nowMs: number) => {
    const away = (nowMs - s.lastSeenMs) / 1000;
    s.lastSeenMs = nowMs;
    return engine.elapse(s, away, r);
  };
  s.lastSeenMs = 1_000_000;
  const expected = engine.offlineEarnings(s, 3600);
  const g0 = s.gold;
  const first = resume(1_000_000 + 3600_000);
  assert.ok(first.offline);
  assert.deepEqual(first.offline, expected);
  close(s.gold - g0, expected.gold, 1e-12);
  assert.equal(s.floor, expected.toFloor);
  assert.ok(first.events.some((e) => e.t === 'offline'));
  const g1 = s.gold;
  const second = resume(1_000_000 + 3600_000);
  assert.equal(second.offline, null);
  assert.deepEqual(second.events, []);
  assert.equal(s.gold, g1);
});

test('offline never climbs past bestFloor and a Guardian falls only if crewDps x timer >= its HP', () => {
  const s = fresh();
  engine.setFloor(s, 9);
  engine.setFloor(s, 1);
  s.crew.brann = 1; // far too weak for the floor-5 Guardian
  const weak = engine.offlineEarnings(s, 8 * 3600);
  // v0.2 (party HP): floor-4 Sentinels (145.8 HP, 36 s each at 4 DPS) land 24 strikes of 3.5 = 84 > 100 + 25 regen over two
  // of them, so a lone brann Lv 1 parks on floor 3 (was 4: no strikes in v0.1). Order 129: regen per kill 25% -> 10%, one floor lower.
  assert.equal(weak.toFloor, 2);
  s.crew.brann = 300;
  const strong = engine.offlineEarnings(s, 8 * 3600);
  assert.equal(strong.toFloor, 9);
  assert.equal(strong.floorsGained, 8);
});

// ---------- Guardians, Embers, Keepers ----------
test('a Guardian fail drops one floor, farms, pays Embers once per climb; failGuardian throws off a Guardian', () => {
  const s = fresh();
  engine.setFloor(s, 15);
  s.foes[0].hp = s.foes[0].max * 0.25; // 75% dealt (v0.3: HP lives on the Guardian's body; enemyHp is its mirror)
  const ev = engine.failGuardian(s);
  assert.equal(s.floor, 14);
  assert.equal(s.farming, true);
  const fail = ev.find((e) => e.t === 'guardianFail');
  assert.ok(fail && fail.t === 'guardianFail');
  assert.equal(fail.embers, Math.floor(B.K.embersPerFail * 0.75));
  const embers = s.embers;
  engine.challenge(s);
  assert.equal(s.floor, 15);
  engine.failGuardian(s);
  assert.equal(s.embers, embers, 'the same Guardian pays once per climb');
  engine.setFloor(s, 16);
  assert.throws(() => engine.failGuardian(s));
});

test('Guardian timer expiry inside tick runs the fail path', () => {
  const strikes = B.K.strikePct;
  B.tune({ strikePct: [[1, 0]] }); // v0.2: strikes off, or the party falls before the timer does
  const s = fresh();
  engine.setFloor(s, 20);
  s.crew.brann = 1;
  const r = engine.rng(1);
  let failed = false;
  for (let i = 0; i < 40 / B.TICK && !failed; i++) failed = engine.tick(s, B.TICK, r).some((e) => e.t === 'guardianFail');
  assert.ok(failed);
  assert.equal(s.floor, 19);
  assert.ok(s.embers > 0);
  B.tune({ strikePct: strikes });
});

test('a Keeper is ONE body (v0.3: 8 normal enemies, no cores); its fall emits guardianKill and a Sky Atlas pick', () => {
  const s = fresh();
  engine.setFloor(s, 10);
  const r = engine.rng(5);
  close(s.enemyMaxHp, B.guardianHp(10), 1e-12);
  close(B.guardianHp(10), B.sentinelHp(10) * B.K.encounter.keeperHp, 1e-12);
  assert.equal(s.foes.length, 1, 'a Keeper fights alone in its arena');
  s.climberLevel = 0;
  let ev = engine.tap(s, () => 0.99); // no crit
  assert.ok(!ev.some((e) => e.t === 'kill'));
  s.foes[0].hp = 1e-9;
  ev = engine.tap(s, r);
  assert.ok(ev.some((e) => e.t === 'guardianKill'));
  assert.deepEqual(ev.filter((e) => e.t === 'atlasPoint'), [{ t: 'atlasPoint', floor: 10, points: 1 }]);
  assert.ok(ev.some((e) => e.t === 'encounterClear' && e.label === 'BOSS'));
  assert.equal(s.floor, 11);
  assert.equal(s.boonOffer, null, 'the engine never offers Boons any more');
  // a legacy offer (a v0.1 state in memory) still resolves through pickBoon
  s.boonOffer = ['keenEye', 'goldVein', 'tailwind'];
  engine.pickBoon(s, 1);
  assert.deepEqual(s.boons, ['goldVein']);
  assert.equal(s.boonOffer, null);
  assert.deepEqual(engine.pickBoon(s, 0), []);
});

// ---------- Reforge ----------
test('Reforge resets the climb and keeps Sparks (+ gained), Embers, Summit, bestFloor', () => {
  const s = fresh();
  assert.equal(engine.canReforge(s), false);
  assert.deepEqual(engine.reforge(s), []);
  engine.setFloor(s, 31);
  s.gold = 5e6;
  s.climberLevel = 50;
  s.crew.lumen = 20;
  s.boons = ['keenEye'];
  s.embers = 7;
  s.summit.basecamp = 1;
  const gained = engine.sparksFor(s);
  assert.ok(engine.canReforge(s) && gained > 0);
  const ev = engine.reforge(s);
  assert.equal(s.sparks, gained);
  assert.equal(s.floor, 6);
  assert.equal(s.climbBestFloor, 6);
  assert.equal(s.bestFloor, 31);
  assert.equal(s.gold, 0);
  assert.equal(s.climberLevel, 0);
  assert.deepEqual(Object.entries(s.crew).filter(([, l]) => l > 0), [['brann', 1]], 'v0.3: every ally back to 0, the first active (Brann) at Lv 1');
  assert.deepEqual(s.boons, []);
  assert.equal(s.embers, 7);
  assert.equal(s.summit.basecamp, 1);
  assert.equal(s.stats.climbs, 1);
  assert.ok(ev.some((e) => e.t === 'reforge' && e.sparksGained === gained && e.startFloor === 6));
  close(engine.view(s).sparkMult, B.sparkMult(gained), 1e-12);
});

// ---------- Codec ----------
function played(): GameState {
  const s = fresh();
  const r = engine.rng(11);
  for (let i = 0; i < 600; i++) {
    engine.tap(s, r);
    engine.elapse(s, 0.25, r);
    if (i % 20 === 0) for (const u of ['climber', 'brann', 'wren'] as const) engine.buy(s, u);
  }
  s.atlas.points += 2; // v0.2: Boon effects come from the atlas path (Gold Vein, Tailwind)
  engine.pickAtlas(s, 'gilded1');
  engine.pickAtlas(s, 'gilded2');
  s.lastSeenMs = 1763000000000;
  return s;
}
test('save codec: state -> code -> state round-trips deep-equal', () => {
  for (const s of [fresh(), played()]) {
    const code = engine.exportSave(s);
    assert.match(code, /^SKY1:[A-Za-z0-9+/=]+:[0-9a-f]{8}$/);
    const back = engine.importSave(code);
    assert.ok(back.ok);
    assert.deepEqual(back.state, s);
  }
});

function forge(body: unknown): string {
  const b64 = btoa(JSON.stringify(body));
  return `SKY1:${b64}:${fnv1a32(b64)}`;
}
test('save codec rejects corrupt codes without throwing', () => {
  const s = played();
  const good = engine.exportSave(s);
  const [, b64, hash] = good.split(':');
  const garbage = btoa('{not json');
  const bad: [string, string][] = [
    ['truncated', good.slice(0, good.length - 7)],
    ['bad checksum', `SKY1:${b64}:${hash === '00000000' ? '00000001' : '00000000'}`],
    ['bad prefix', `SKY2:${b64}:${hash}`],
    ['garbage json', `SKY1:${garbage}:${fnv1a32(garbage)}`],
    ['NaN', `SKY1:${btoa(JSON.stringify(s).replace(/"gold":[^,]+/, '"gold":NaN'))}:x`],
    ['NaN with valid checksum', (() => { const t = btoa(JSON.stringify(s).replace(/"gold":[^,]+/, '"gold":NaN')); return `SKY1:${t}:${fnv1a32(t)}`; })()],
    ['1e301', forge({ ...s, gold: 1e301 })],
    ['unknown boon', forge({ ...s, boons: ['keenEye', 'godMode'] })],
    ['unknown field', forge({ ...s, cheat: 1 })],
    ['negative gold', forge({ ...s, gold: -5 })],
    ['wrong version', forge({ ...s, v: 4 })], // v0.3: 3 is current, 1 and 2 migrate
    ['not a string', 42 as unknown as string],
    ['empty', ''],
  ];
  for (const [name, code] of bad) {
    let r;
    assert.doesNotThrow(() => (r = engine.importSave(code)), name);
    assert.equal((r as unknown as { ok: boolean }).ok, false, name);
  }
});

test('rival code round trip; bad rival codes give null', () => {
  const s = played();
  s.bestFloor = 42;
  s.sparks = 1234;
  const card = engine.readRivalCode(engine.rivalCode(s));
  assert.deepEqual(card, { bestFloor: 42, sparks: 1234, playSeconds: s.stats.playSeconds });
  assert.equal(engine.readRivalCode(engine.exportSave(s)), null);
  assert.equal(engine.readRivalCode('SKYR1:abc:00000000'), null);
});

// ---------- Big numbers + content horizon ----------
test('1 simulated week idle (offline in 8 h chunks + live ticks): no NaN, nothing > 1e300', () => {
  const s = midGame();
  const r = engine.rng(2);
  for (let h = 0; h < 7 * 24; h += 8) {
    engine.elapse(s, 8 * 3600, r);
    for (let i = 0; i < 200; i++) engine.tick(s, 1, r);
    s.buyMode = 'max';
    for (const u of ['brann', 'wren', 'lumen', 'kesh', 'astra'] as const) engine.buy(s, u);
    assertSane(s);
  }
});

test('MAX_FLOOR guard: every formula at MAX_FLOOR, all multipliers maxed, stays <= 1e300; MAX_FLOOR + 1 does not', () => {
  const m = B.maxFloor();
  assert.ok(m > 100, `MAX_FLOOR ${m}`);
  for (const [k, v] of Object.entries(B.horizonValues(m))) assert.ok(Number.isFinite(v) && v <= 1e300, `${k} = ${v}`);
  assert.ok(!B.floorWithinLimit(m + 1));
  const s = fresh();
  engine.setFloor(s, m + 50);
  assert.equal(s.floor, m, 'setFloor clamps to MAX_FLOOR');
  s.enemyHp = 1e-9;
  s.enemyIndex = B.ENEMIES_PER_FLOOR - 1;
  if (B.isGuardianFloor(m)) s.enemyIndex = B.isKeeperFloor(m) ? 1 : 0;
  engine.tap(s, engine.rng(1));
  assert.equal(s.floor, m, 'the top floor repeats');
  assertSane(s);
});

// ---------- View, format, seams ----------
test('view: exactly one best-value unit, nextGoal never empty, locked abilities read as locked', () => {
  const s = fresh();
  const r = engine.rng(4);
  for (let i = 0; i < 3000; i++) {
    if (i % 3 === 0) engine.tap(s, r);
    engine.tick(s, B.TICK, r);
    if (i % 40 === 0) engine.buy(s, engine.view(s).bestBuy ?? 'brann');
    if (i % 500 === 0) {
      const v = engine.view(s);
      assert.equal(v.units.filter((u) => u.best).length, 1);
      assert.ok(v.nextGoal.length > 0);
      for (const a of Object.values(v.abilities)) if (!a.unlocked) assert.equal(a.ready, false);
    }
  }
  const v = engine.view(s);
  assert.equal(v.units.length, 13, 'v0.3: the Climber + 12 allies (only the active pair is unlocked)');
  assert.equal(v.altitude, s.floor * 12);
  engine.setFloor(s, 10);
  const g = engine.view(s).guardian;
  assert.deepEqual(g, { name: 'Dawnspire Keeper', tag: 'Keeper' });
  engine.setFloor(s, 25);
  assert.deepEqual(engine.view(s).guardian, { name: 'Galecaller', tag: 'Warden' });
  assert.match(engine.view(s).nextGoal, /Reforge now: \+\d+ Sparks · next Spark at floor \d+/);
});

test('idle player is never told to buy taps once 30 s of play show no taps', () => {
  const s = fresh();
  engine.grant(s, 1e4);
  for (let i = 0; i < 40 / B.TICK; i++) engine.tick(s, B.TICK, engine.rng(1));
  assert.notEqual(engine.view(s).bestBuy, 'climber');
});

test('formatNumber: integers under 1000, one decimal under 10, 3 significant digits + suffixes', () => {
  const cases: [number, string][] = [
    [0, '0'], [2.45, '2.4'], [9.99, '9.9'], [10, '10'], [999.9, '999'], [1000, '1.00K'], [12345, '12.3K'],
    [999999, '999K'], [1e6, '1.00M'], [2.5e9, '2.50B'], [1e12, '1.00T'], [1e15, '1.00aa'], [4.56e18, '4.56ab'],
    [1e90, '1.00az'], [1e93, '1.00ba'], [1e300, '1.00dr'], [-1500, '-1.50K'],
  ];
  for (const [x, want] of cases) assert.equal(engine.formatNumber(x), want, String(x));
});

test('fault seams: each A-owned seam marks exactly one complete statement in src/core', () => {
  const files = readdirSync('src/core').filter((f) => f.endsWith('.ts')).map((f) => readFileSync(`src/core/${f}`, 'utf8'));
  for (const [id, seam] of Object.entries(FAULT_SEAMS)) {
    if (seam.owner !== 'A') continue;
    const lines = files.flatMap((t) => t.split('\n')).filter((l) => l.includes(`FAULT-SEAM:${id}`));
    assert.equal(lines.length, 1, id);
    assert.match(lines[0], /;\s*\/\/ FAULT-SEAM:/, id);
  }
});

test('rng is seeded and in [0, 1)', () => {
  const a = engine.rng(42);
  const b = engine.rng(42);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});
