/** Robustness of the core: engine output always re-imports, forged or extreme saves cannot crash, hang or NaN the game,
 *  Basecamp can never chain Reforges, and bad time inputs are ignored. Expected numbers are hand-written literals; each
 *  test fails when its fix is reverted. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import { fnv1a32 } from '../../src/core/codec';
import { BOON_IDS, CLASS_IDS, CREW_IDS, UNIT_IDS } from '../../src/core/api';
import type { ClassId, GameState } from '../../src/core/api';
import { pair, vesper } from './v3-helpers';

const roundTrips = (s: GameState): void => {
  const r = engine.importSave(engine.exportSave(s));
  assert.ok(r.ok, r.ok ? '' : `own state rejected: ${r.error}`);
  assert.deepStrictEqual(r.state, s);
};
/** Every number inside `x` (state or view) is finite. */
function assertFinite(x: unknown, path = 's'): void {
  if (typeof x === 'number') assert.ok(Number.isFinite(x), `${path} = ${x}`);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) assertFinite(v, `${path}.${k}`);
}
/** v0.3: the dragon is Vesper, the roster's pet (v3-helpers). */
const hatched = (s: GameState, level: number): GameState => vesper(s, level);
function forge(mut: (o: any) => void, base: GameState = engine.newGame()): string { // what any player can do with btoa and the public fnv1a32
  const o = JSON.parse(JSON.stringify(base));
  mut(o);
  const b64 = btoa(JSON.stringify(o));
  return `SKY1:${b64}:${fnv1a32(b64)}`;
}

// ---------- Bug 1: the engine never emits a state its own codec rejects ----------
test('dragon breath timer stays inside [0, 3] through fixed 0.05 s ticks and elapse(5..54 s) (was 3 + 2e-15)', () => {
  const s = hatched(engine.newGame(), 3);
  s.classPending = false;
  s.crew.brann = 50;
  const r = engine.rng(3);
  for (let i = 0; i < 400; i++) { // 20 s: six breaths
    engine.tick(s, 0.05, r);
    assert.ok(s.roster.run.petIn >= 0 && s.roster.run.petIn <= 3, `tick ${i}: petIn ${s.roster.run.petIn}`); // v0.3: Vesper's attack clock
    roundTrips(s);
  }
  for (let i = 0; i < 300; i++) { // the app's resume path: a short gap becomes n x 0.05 s ticks
    engine.elapse(s, 5 + (i % 50), r);
    roundTrips(s);
  }
});

test('a forged farming save on the top floor cannot challenge past the top floor (the codec would reject floor 1001)', () => {
  const MF = B.maxFloor();
  const r = engine.importSave(forge((o) => {
    Object.assign(o, { floor: MF, bestFloor: MF, climbBestFloor: MF, farming: true, classPending: false, enemyHp: B.enemyHp(MF, 0), enemyMaxHp: B.enemyHp(MF, 0) });
  }));
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  engine.challenge(r.state);
  assert.equal(r.state.floor, MF);
  roundTrips(r.state);
});

test('property: 20,000+ random reachable states re-import deep-equal (every class, dragon on and off, live and offline time)', () => {
  const t0 = Date.now();
  let checked = 0;
  const seen = { breath: 0, offline: 0, reforge: 0, tap: 0, buy: 0, fail: 0, hatch: 0 };
  const classes = new Set<ClassId>();
  for (let seq = 0; seq < 16; seq++) {
    let a = 0x9e3779b9 * (seq + 1);
    const R = (): number => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)];
    const s = engine.newGame();
    const rng = engine.rng(seq + 1);
    const cls = CLASS_IDS[seq % 4];
    engine.pickClass(s, cls);
    classes.add(s.climberClass);
    if (seq % 2 === 1) hatched(s, 1 + Math.floor(R() * 10));
    const note = (ev: { t: string }[]): void => {
      for (const e of ev) {
        if (e.t === 'breath') seen.breath++;
        else if (e.t === 'offline') seen.offline++;
        else if (e.t === 'reforge') seen.reforge++;
        else if (e.t === 'guardianFail' || (e.t === 'partyDown' && B.isGuardianFloor(e.fromFloor))) seen.fail++; // v0.2: a Guardian also wins by downing the party
        else if (e.t === 'roster' && e.e.t === 'petHatch') seen.hatch++; // v0.3: eggs hatch in the roster
      }
    };
    for (let step = 0; step < 1300; step++) {
      const roll = R();
      if (roll < 0.34) { // live ticks: random dt in [1/120, 0.25] or the grid frames and tick sizes real clocks produce
        const dt = R() < 0.5 ? 1 / 120 + R() * (0.25 - 1 / 120) : pick([1 / 120, 1 / 60, 0.05, 0.1, 0.25]);
        for (let k = 1 + Math.floor(R() * 8); k > 0; k--) note(engine.tick(s, dt, rng));
      } else if (roll < 0.46) note(engine.elapse(s, R() < 0.5 ? 1 + R() * 58.9 : 5 + Math.floor(R() * 50), rng).events);
      else if (roll < 0.58) note(engine.elapse(s, 10 ** (R() * Math.log10(30 * 3600)), rng).events); // 1 s .. 30 h
      else if (roll < 0.68) { for (let k = 1 + Math.floor(R() * 20); k > 0; k--) note(engine.tap(s, rng)); seen.tap++; }
      else if (roll < 0.78) { engine.grant(s, 10 ** (2 + R() * 10)); s.buyMode = pick([1, 10, 'max'] as const); note(engine.buy(s, pick(UNIT_IDS))); seen.buy++; }
      else if (roll < 0.84) note(engine.useAbility(s, pick(['overdrive', 'goldRush', 'skyfall'] as const)));
      else if (roll < 0.87) { const reach = E.atlasReachable(s); if (reach.length) note(engine.pickAtlas(s, pick(reach))); } // v0.2: atlas picks replaced Boon offers
      else if (roll < 0.9) note(engine.setFloor(s, 1 + Math.floor(R() * 60)));
      else if (roll < 0.93) note(engine.challenge(s));
      else if (roll < 0.96) { note(engine.reforge(s)); note(engine.pickClass(s, pick(CLASS_IDS))); }
      else { s.embers += Math.floor(R() * 6); note(engine.buySummit(s, pick(['basecamp', 'longWatch', 'steadyHands'] as const))); note(engine.growDragon(s)); }
      checked++;
      roundTrips(s);
    }
  }
  assert.ok(checked >= 20000, `${checked} states`);
  assert.equal(classes.size, 4);
  // the walk reached the places the property is about (a test that never breathes proves nothing about breath timers)
  assert.ok(seen.breath > 500 && seen.offline > 500 && seen.reforge > 20 && seen.fail > 20 && seen.hatch > 3 && seen.tap > 500 && seen.buy > 500, JSON.stringify(seen));
  console.log(`# property: ${checked} states in ${Date.now() - t0} ms ${JSON.stringify(seen)}`);
});

// ---------- Bug 2: forged or extreme imports ----------
test('codec rejects non-finite numbers, negative counts and values beyond the content horizon, with the field named', () => {
  const played = engine.newGame();
  vesper(played, 2, 5);
  const bad: [string, string, RegExp][] = [
    ['gold 1e299', forge((o) => { o.gold = 1e299; }), /^gold is too large/],
    ['sparks 1e290', forge((o) => { o.sparks = 1e290; }), /^sparks is too large/],
    ['sparks 1e100', forge((o) => { o.sparks = 1e100; }), /^sparks is too large/],
    ['climberLevel 1e299', forge((o) => { o.climberLevel = 1e299; }), /^climberLevel is too large/],
    ['climberLevel 20000', forge((o) => { o.climberLevel = 20000; }), /^climberLevel is too large/],
    ['brann 1e299', forge((o) => { o.crew.brann = 1e299; }), /^crew\.brann is too large/],
    ['astra 20000', forge((o) => { o.crew.astra = 20000; }), /^crew\.astra is too large/],
    ['embers 1e299', forge((o) => { o.embers = 1e299; }), /^embers is too large/],
    ['kills 1e299', forge((o) => { o.stats.kills = 1e299; }), /^stats\.kills is too large/],
    ['kills 2^53', forge((o) => { o.stats.kills = 2 ** 53; }), /^stats\.kills is too large/],
    ['playSeconds 1e299', forge((o) => { o.stats.playSeconds = 1e299; }), /^stats\.playSeconds is too large/],
    ['lastSeenMs 1e299', forge((o) => { o.lastSeenMs = 1e299; }), /^lastSeenMs is too large/],
    ['guardianTimeLeft 1e299', forge((o) => { o.guardianTimeLeft = 1e299; }), /^guardianTimeLeft is too large/],
    ['ability cooldown 1e299', forge((o) => { o.abilities.overdrive.cooldown = 1e299; }), /^abilities\.overdrive\.cooldown is too large/],
    ['floor 1e6', forge((o) => { o.floor = 1e6; }), /^floor is too large/],
    ['bestFloor 1001', forge((o) => { o.bestFloor = 1001; }), /^bestFloor is too large/],
    ['negative crew', forge((o) => { o.crew.wren = -1; }), /^crew\.wren is out of range/],
    ['negative kills', forge((o) => { o.stats.kills = -1; }), /^stats\.kills is out of range/],
    ['negative embers', forge((o) => { o.embers = -3; }), /^embers is out of range/],
    ['negative sparks', forge((o) => { o.sparks = -1; }), /^sparks is out of range/],
    ['fractional level', forge((o) => { o.climberLevel = 2.5; }), /^climberLevel must be a whole number/],
    ['Infinity (1e999 in the JSON text)', (() => { const b64 = btoa(JSON.stringify(played).replace(/"gold":[^,]+/, '"gold":1e999')); return `SKY1:${b64}:${fnv1a32(b64)}`; })(), /^gold is not a finite number/],
    ['null gold (what JSON makes of Infinity)', forge((o) => { o.gold = null; }), /^gold is not a finite number/],
    ['string gold', forge((o) => { o.gold = '5'; }), /^gold is not a finite number/],
  ];
  for (const [name, code, why] of bad) {
    const r = engine.importSave(code);
    assert.equal(r.ok, false, name);
    if (!r.ok) assert.match(r.error, why, name);
  }
});

test('codec accepts a state at the content horizon and the engine keeps it finite for an hour of every kind of time', () => {
  const H = B.horizon();
  // hand-checked magnitudes (balance numbers of 2026-11-13; if a retune moves them, update these two literals on purpose)
  assert.ok(H.gold > 1e230 && H.gold < 1e250, `gold horizon ${H.gold}`);
  assert.ok(H.sparks > 1e54 && H.sparks < 1e55, `sparks horizon ${H.sparks}`);
  assert.ok(H.levels.climber > 10000 && H.levels.brann > 10000, 'level horizons');
  const MF = B.maxFloor();
  const NEAR = B.COUNT_LIMIT - 1e9; // counters the engine still increments; an honest game never gets near 2^53
  const top = JSON.parse(JSON.stringify(engine.newGame()));
  top.embers = top.stats.kills = top.stats.playSeconds = top.farmClears = B.COUNT_LIMIT;
  assert.ok(engine.importSave(forge((o) => Object.assign(o, { embers: top.embers, farmClears: top.farmClears, stats: top.stats }))).ok, 'exactly at the counter limit');
  for (const cls of CLASS_IDS) {
    for (const floor of [MF, MF - 1, MF - 5, 21, 1]) { // the climb from floor 1 at full power sweeps every floor
      const s = engine.newGame();
      s.climberClass = cls;
      s.classPending = false;
      s.bestFloor = s.climbBestFloor = floor;
      for (const c of CREW_IDS) s.roster.allies[c].owned = true; // v0.3: every ally recruited, the strongest pair active
      pair(s, 'brann', 'wren');
      engine.setFloor(s, floor); // v0.3: the floor's wave (or Guardian) is built by the engine, not by hand
      s.gold = H.gold;
      s.sparks = H.sparks;
      s.climberLevel = H.levels.climber;
      for (const c of CREW_IDS) s.crew[c] = H.levels[c];
      s.embers = NEAR;
      s.atlas = { path: ['tempest1', 'tempest2', 'tempest3', 'tempest4', 'tempest5', 'tempest6', ...Array(B.K.jetstreamMax).fill('jetstream')], points: 0, paidTo: 0 };
      s.boons = B.atlasBoons(s.atlas.path); // v0.2: the strongest tap path the chart allows (Boons come from the path)
      s.summit = { basecamp: 3, longWatch: 2, steadyHands: 1 };
      s.autoBuy = true;
      hatched(s, 10);
      s.stats = { playSeconds: NEAR, climbSeconds: NEAR, climbs: NEAR, taps: NEAR, kills: NEAR, guardianKills: NEAR, guardianFails: NEAR };
      s.lastSeenMs = B.COUNT_LIMIT;
      const code = engine.exportSave(s);
      const back = engine.importSave(code);
      assert.ok(back.ok, back.ok ? '' : `${cls} @${floor}: ${back.error}`);
      assert.deepStrictEqual(back.ok && back.state, s);
      const r = engine.rng(7);
      for (const a of ['overdrive', 'goldRush', 'skyfall'] as const) engine.useAbility(s, a);
      for (let i = 0; i < 300; i++) engine.tap(s, r);
      for (let i = 0; i < 20 * 120; i++) engine.tick(s, 0.05, r); // two minutes live
      engine.elapse(s, 3600, r); // one hour away
      assertFinite(s);
      assertFinite(engine.view(s), 'view');
      s.buyMode = 'max';
      for (const u of UNIT_IDS) engine.buy(s, u);
      engine.elapse(s, 30 * 3600, r);
      for (let i = 0; i < 3600 / 5; i++) engine.elapse(s, 5, r); // one hour of 5 s resumes
      assertFinite(s, `${cls}@${floor}`);
      assertFinite(engine.view(s), 'view');
      roundTrips(s);
    }
  }
});

test('gold, Sparks and the breath timer are clamped by the engine, not left to the validator', () => {
  const H = B.horizon();
  const s = engine.newGame();
  s.classPending = false;
  s.gold = H.gold;
  assert.equal(engine.grant(s, 1e300).length, 1);
  assert.equal(s.gold, H.gold);
  s.enemyHp = 1e-9;
  s.crew.brann = 0;
  engine.tap(s, () => 0.99);
  assert.equal(s.gold, H.gold, 'kill gold cannot pass the horizon');
  s.crew.brann = 1;
  engine.elapse(s, 3600, engine.rng(1));
  assert.equal(s.gold, H.gold, 'offline gold cannot pass the horizon');
  s.bestFloor = s.climbBestFloor = 40;
  s.sparks = H.sparks;
  assert.equal(engine.reforge(s)[0].t, 'reforge');
  assert.equal(s.sparks, H.sparks, 'a Reforge cannot pass the Sparks horizon');
  roundTrips(s);
});

function child(code: string): { out: string; timedOut: boolean; status: number | null; err: string } {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { timeout: 20000, encoding: 'utf8' });
  return { out: r.stdout, timedOut: (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT', status: r.status, err: r.stderr };
}
test('maxAffordable and view() terminate on non-finite or huge input (run in a child process: a hang cannot freeze the suite)', () => {
  const bal = pathToFileURL(resolve('src/core/balance.ts')).href;
  const idx = pathToFileURL(resolve('src/core/index.ts')).href;
  const r = child(`
    import * as B from '${bal}';
    import { engine } from '${idx}';
    const out = [];
    for (const gold of [Infinity, -Infinity, NaN, 1e300, 1.7e308, 1e250, 0]) {
      for (const level of [0, 1, 10000, 1e300, Infinity]) {
        for (const base of [10, 3e5]) out.push([gold, level, base, B.maxAffordable(base, level, gold)]);
      }
    }
    const s = engine.newGame(); s.classPending = false; s.bestFloor = 40; s.buyMode = 'max';
    for (const g of [Infinity, NaN, 1e300, 1.7e308]) { s.gold = g; engine.view(s); }
    s.gold = 5; s.crew.brann = 1e300; engine.view(s);
    console.log(JSON.stringify(out.map((o) => o.map(String))));
  `);
  assert.equal(r.timedOut, false, 'hung: ' + r.err.slice(0, 300));
  assert.equal(r.status, 0, r.err.slice(0, 500));
  const rows: string[][] = JSON.parse(r.out.trim().split('\n').pop()!);
  assert.equal(rows.length, 70);
  const n = (gold: string, level: string, base: string): number => Number(rows.find((x) => x[0] === gold && x[1] === level && x[2] === base)![3]);
  for (const x of rows) assert.ok(Number.isInteger(Number(x[3])) && Number(x[3]) >= 0 && Number(x[3]) < 1e5, x.join(' '));
  assert.equal(n('NaN', '0', '10'), 0);
  assert.equal(n('-Infinity', '0', '10'), 0);
  assert.equal(n('0', '0', '10'), 0);
  assert.equal(n('Infinity', '0', '10'), n('1e+300', '0', '10'), 'Infinity is treated as the largest legal gold');
  assert.equal(n('Infinity', 'Infinity', '10'), 0, 'a level whose price is Infinity buys nothing');
  assert.equal(n('1e+300', '1e+300', '10'), 0);
  assert.ok(n('1e+300', '0', '10') > 9000, 'legal huge gold still buys thousands of levels');
});

// ---------- Bug 3: Basecamp never starts a climb at a Reforge floor ----------
test('climbStartFloor: ranks 0..10 always start below the Reforge floor, within [1, bestFloor]', () => {
  for (let rank = 0; rank <= 10; rank++) {
    for (const best of [1, 5, 19, 20, 21, 60, 1000]) {
      const f = B.climbStartFloor(rank, best);
      assert.ok(f >= 1 && f <= best && f < 20, `rank ${rank} best ${best} -> ${f}`);
    }
  }
  // as shipped (3 ranks): 5 floors per rank, unchanged
  assert.deepEqual([0, 1, 2, 3].map((r) => B.climbStartFloor(r, 60)), [1, 6, 11, 16]);
  assert.equal(B.climbStartFloor(3, 12), 12); // still never above the best floor
  assert.equal(B.climbStartFloor(4, 60), 19); // a 4th rank clamps
  assert.equal(B.climbStartFloor(10, 60), 19);
});

test('a 4th Basecamp rank cannot chain Reforges: after one, no Sparks without climbing again', () => {
  const was = B.K.summitCosts;
  B.tune({ summitCosts: { ...was, basecamp: [3, 8, 20, 50] } });
  try {
    const s = engine.newGame();
    s.classPending = false;
    s.bestFloor = s.climbBestFloor = 60;
    s.summit.basecamp = 4;
    assert.ok(engine.reforge(s).length > 0);
    assert.equal(s.floor, 19);
    assert.equal(engine.canReforge(s), false);
    assert.deepEqual(engine.reforge(s), []);
    const sparks = s.sparks;
    for (let i = 0; i < 20; i++) engine.reforge(s);
    assert.equal(s.sparks, sparks);
  } finally {
    B.tune({ summitCosts: was });
  }
});

// ---------- Bug 4: bad time inputs are ignored ----------
test('elapse and tick ignore NaN, negative and zero time and survive Infinity and huge time', () => {
  const s = engine.newGame();
  s.classPending = false;
  s.crew.brann = 30;
  hatched(s, 2);
  const r = engine.rng(5);
  engine.elapse(s, 20, r);
  const before = structuredClone(s);
  for (const bad of [NaN, -1, -Infinity, 0, -1e300, -0]) {
    assert.deepEqual(engine.elapse(s, bad, r), { events: [], offline: null }, `elapse ${bad}`);
    assert.deepEqual(engine.tick(s, bad, r), [], `tick ${bad}`);
  }
  assert.deepStrictEqual(s, before, 'state untouched by bad time');
  for (const huge of [Infinity, 1e300, Number.MAX_VALUE]) {
    const e = engine.elapse(s, huge, r);
    assert.ok(e.offline !== null && Number.isFinite(e.offline.gold) && Number.isFinite(e.offline.seconds), `elapse ${huge}`);
    assertFinite(s, `after elapse ${huge}`);
    roundTrips(s);
  }
  engine.tick(s, Infinity, r); // dt is capped at 1 s
  assertFinite(s);
  roundTrips(s);
  assert.equal(s.stats.playSeconds - before.stats.playSeconds, 1);
  assert.ok(engine.offlineEarnings(s, NaN).gold === 0 && engine.offlineEarnings(s, -5).gold === 0);
});
