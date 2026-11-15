/** v0.2 unit tests (slice-atlas): combo (G10.9), party HP (G12), Sky Atlas (G11.2/G11.3), auto-buy (G13), save migration.
 *  Gates: docs/plan/2026-11-14-v0.2-gates.md. Run: npm test. */
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import { fnv1a32 } from '../../src/core/codec';
import { ATLAS_NODE_IDS, ATLAS_ROUTE_IDS, UNIT_IDS } from '../../src/core/api';
import type { AtlasNodeId, GameEvent, GameState, UnitId } from '../../src/core/api';
import { lastStanding, pair, vesper } from './v3-helpers';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
const close = (a: number, b: number, tol: number, msg?: string) => assert.ok(rel(a, b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
function climber(): GameState {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  return s;
}
const of = <T extends GameEvent['t']>(ev: GameEvent[], t: T) => ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);

// ---------- Combo (G10.9) ----------
test('combo: x1 with no taps; each tap adds heat; steady 5 taps/s reaches the cap within 3.5 s', () => {
  const s = climber();
  const r = engine.rng(1);
  assert.equal(E.comboMultOf(s), 1);
  engine.tap(s, r);
  close(E.comboMultOf(s), 1 + (B.K.comboMax - 1) / B.K.comboTaps, 1e-12, 'one tap');
  let t = 0;
  while (E.comboMultOf(s) < B.K.comboMax && t < 10) {
    engine.elapse(s, 0.2, r);
    engine.tap(s, r);
    t += 0.2;
  }
  assert.ok(t <= 3.5, `cap after ${t} s`);
  close(E.comboMultOf(s), B.K.comboMax, 1e-12, 'capped');
  assert.ok(s.combo.chain >= B.K.comboTaps);
});

test('combo: holds through the grace window, then fades to x1 within the fade; tap damage scales by it exactly', () => {
  const s = climber();
  const r = engine.rng(2);
  for (let i = 0; i < B.K.comboTaps; i++) engine.tap(s, r);
  const cap = E.comboMultOf(s);
  engine.elapse(s, B.K.comboGrace - 0.01, r);
  close(E.comboMultOf(s), cap, 1e-12, 'held in grace');
  engine.elapse(s, 0.01 + B.K.comboFade / 2, r);
  close(E.comboMultOf(s), 1 + (cap - 1) / 2, 1e-9, 'half faded');
  engine.elapse(s, B.K.comboFade, r);
  assert.equal(E.comboMultOf(s), 1);
  assert.equal(s.combo.chain, 0);
  // a non-crit tap hits for tapDamage x combo
  const t = climber();
  const rr = () => 0.99; // never a crit
  for (let i = 0; i < 5; i++) engine.tap(t, rr);
  const ev = engine.tap(t, rr);
  close(of(ev, 'hit')[0].amount, E.tapDamage(t) * E.comboMultOf(t), 1e-12);
});

test('combo + strikes are partition invariant: elapse(a) + elapse(b) = elapse(a + b) (G2 metamorphic, v0.2 state)', () => {
  const base = climber();
  base.crew.brann = 30;
  engine.setFloor(base, 9);
  for (let i = 0; i < 10; i++) engine.tap(base, engine.rng(5));
  for (const [a, b] of [[0.37, 1.91], [1.2, 3.3], [2.05, 0.5]]) {
    const x = clone(base), y = clone(base);
    engine.elapse(x, a, engine.rng(9));
    engine.elapse(x, b, engine.rng(9));
    engine.elapse(y, a + b, engine.rng(9));
    for (const k of ['enemyHp', 'gold'] as const) close(x[k], y[k], 1e-9, k);
    close(x.party.hp, y.party.hp, 1e-9, 'party hp');
    close(x.combo.heat, y.combo.heat, 1e-9, 'combo heat');
    close(x.party.strikeIn, y.party.strikeIn, 1e-9, 'strikeIn');
    assert.equal(x.floor, y.floor);
  }
});

// ---------- Party HP (G12) ----------
test('attacks: every enemy fights back from its first wind-up; a pattern deals the plain strike rhythm\'s damage per second', () => {
  const s = climber();
  s.crew.brann = 0; // nobody hits back
  engine.setFloor(s, 7); // band 0: one easy Strike
  const m = B.attackPattern(7)[0];
  assert.deepEqual(m, { kind: 'strike', guard: 'easy' });
  const gap = B.attackGap(m, 7);
  close(gap, B.K.attacks.strike.cd + 0.9 + 0.2 * 0.97 ** 6, 1e-12, 'easy wind-up 0.9-1.1 s, shorter higher up');
  assert.ok(gap >= 1.4 && gap <= 1.8, `first landing ${gap} s into the fight`);
  const r = engine.rng(3);
  const ev = engine.elapse(s, 3 * gap + B.K.guardTiers.easy.good + 0.01, r).events;
  const tele = of(ev, 'enemyTelegraph');
  const strikes = of(ev, 'enemyStrike');
  assert.equal(tele.length, 3);
  assert.equal(strikes.length, 3, 'each resolves one GOOD window after landing');
  assert.equal(tele[0].ms, Math.round(B.teleOf(m, 7) * 1000));
  const per = B.strikeDamage(7) * B.patternScale(7);
  for (const x of strikes) {
    close(x.dmg, per, 1e-12);
    assert.equal(x.kind, 'strike');
    assert.equal(x.blocked, 'none');
  }
  close(per / gap, B.strikeDamage(7) / B.K.strikeEvery, 1e-12, 'same party damage per second as the plain rhythm');
  close(s.party.hp, E.partyMaxHp(s) - 3 * per, 1e-12);
  assert.ok(B.strikeDamage(20) > B.strikeDamage(1), 'damage scales with the floor');
  close(E.strikeOn(s, 10), B.strikeDamage(10) * B.K.guardianStrike, 1e-12, 'a Guardian hits harder');
  // the one-time coach line rides the first telegraph ever
  assert.equal(of(ev, 'coach').length, 1);
  assert.equal(s.guardTip, true);
  assert.equal(of(engine.elapse(s, 3 * gap, r).events, 'coach').length, 0, 'only once');
});

test('regen per kill, full HP on a new floor', () => {
  const s = climber();
  engine.setFloor(s, 3);
  s.party.hp = 10;
  s.enemyHp = 1e-9;
  const worth = Math.min(1, s.foes[s.focus].max / B.sentinelHp(3)); // v0.3: regen scales with the foe's worth in normal enemies
  engine.tap(s, () => 0.99); // kills the focused foe
  close(s.party.hp, 10 + B.K.regen * worth * E.partyMaxHp(s), 1e-12, 'regen');
  lastStanding(s); // v0.3: the last wave's last foe
  s.enemyHp = 1e-9;
  s.party.hp = 5;
  engine.tap(s, () => 0.99); // clears the floor
  assert.equal(s.floor, 4);
  assert.equal(s.party.hp, E.partyMaxHp(s));
});

// CUTOVER RULING 2026-11-14 (docs/plan/2026-11-14-v0.2-gates.md): a down costs time, never floors (K.knockback 0); the party then
// holds the line on the floor it fell on while no tap comes (was: knocked back 3, parked on the highest floor the crew survives alone).
test('down: no floor lost (K.knockback 0), combo cleared, combat paused for the Downed moment, then the party holds the line there', () => {
  const s = climber();
  engine.setFloor(s, 40);
  for (let i = 0; i < 8; i++) engine.tap(s, () => 0.99);
  s.party.hp = 1e-6;
  s.party.strikeIn = 0.01;
  const ev = engine.elapse(s, 0.3, engine.rng(1)).events; // lands at 0.01 s, resolves one GOOD window later
  const d = of(ev, 'partyDown');
  assert.deepEqual(d.map((x) => [x.fromFloor, x.toFloor]), [[40, 40 - B.K.knockback]]);
  assert.equal(s.combo.heat, 0);
  assert.equal(s.party.hp, 0);
  assert.ok(s.party.down > 0);
  const hp = s.enemyHp;
  engine.elapse(s, B.K.downSeconds - 0.2, engine.rng(1));
  assert.equal(s.enemyHp, hp, 'no damage during the Downed moment');
  const hold = s.party.hold;
  assert.equal(hold, 40, 'the hold is the floor it fell on');
  assert.ok(!E.crewSurvives(s, 40, E.crewAloneDps(s)), 'a floor the crew does not survive alone');
  const up = engine.elapse(s, 0.5, engine.rng(1)).events;
  assert.equal(of(up, 'partyUp').length, 1);
  assert.equal(s.floor, 40, 'no tap: still on the floor it fell on');
  assert.equal(s.party.hp, E.partyMaxHp(s));
  // holding the line: no tap, a minute of strikes on a floor the crew cannot survive, no second down, HP never under the line
  let downs = 0, low = Infinity;
  for (let i = 0; i < 600; i++) {
    downs += of(engine.elapse(s, 0.1, engine.rng(i)).events, 'partyDown').length;
    low = Math.min(low, s.party.hp);
  }
  assert.equal(downs, 0);
  assert.ok(s.floor >= 39, `floor ${s.floor}`); // 40 is a Guardian: its timer can still send the party to the floor below
  assert.ok(low >= E.partyMaxHp(s) * B.K.holdLineHp - 1e-9, `HP low ${low}`);
  // a tap releases the hold: an active fight can still be lost
  engine.tap(s, () => 0.99);
  assert.equal(s.party.hold, 0);
  // floor 1 never goes below 1
  const t = climber();
  engine.setFloor(t, 2);
  t.party.hp = 0.001;
  t.party.strikeIn = 0.01;
  t.crew.brann = 0;
  const ev2 = engine.elapse(t, 0.3, engine.rng(1)).events;
  assert.equal(of(ev2, 'partyDown')[0].toFloor, Math.max(1, 2 - B.K.knockback));
});

test('a tap releases the hold; holding repeats the hold floor and climbs on only where the crew survives alone', () => {
  const s = climber();
  engine.setFloor(s, 12);
  s.party.hold = 12;
  lastStanding(s); // v0.3: the last wave's last foe
  s.enemyHp = 1e-9;
  const ev = engine.tap(s, () => 0.99); // the tap clears the hold first, so the floor rises
  assert.equal(s.party.hold, 0);
  assert.equal(s.floor, 13);
  assert.ok(of(ev, 'floorClear').length === 1);
  // Holding with no taps: clearing the hold floor repeats it
  const t = climber();
  t.crew.brann = 2;
  engine.setFloor(t, 6);
  t.party.hold = 6;
  lastStanding(t);
  t.enemyHp = 1e-9;
  engine.elapse(t, 0.05, engine.rng(1));
  assert.equal(t.floor, 6);
  // a stronger crew raises the hold by itself
  pair(t); // v0.3: only the active pair fights
  t.crew.brann = 400;
  t.crew.wren = 300;
  engine.elapse(t, 0.05, engine.rng(1));
  assert.ok(t.party.hold > 6, `hold rose to ${t.party.hold}`);
});

test('offline: the crew holds the line on a floor it cannot survive (no floor lost, cutover ruling); climbs only where it survives; never past the hold', () => {
  const s = climber();
  s.crew.brann = 25;
  s.bestFloor = 60;
  engine.setFloor(s, 40); // far above what this crew survives
  const dps = E.crewAloneDps(s);
  assert.ok(!E.crewSurvives(s, 40, dps));
  const off = engine.offlineEarnings(s, 3600);
  assert.equal(off.toFloor, 40, 'held, not dropped');
  assert.ok(off.gold > 0);
  engine.elapse(s, 3600, engine.rng(1));
  assert.equal(s.floor, 40);
  assert.equal(s.party.hold, 40, 'the live game holds there too');
  // a crew that survives climbs on, up to the first floor it does not
  const u = climber();
  u.crew.brann = 25;
  u.bestFloor = 60;
  engine.setFloor(u, 2);
  const up = engine.offlineEarnings(u, 8 * 3600);
  assert.ok(up.toFloor > 2 && E.crewSurvives(u, up.toFloor, E.crewAloneDps(u)) && !E.crewSurvives(u, up.toFloor + 1, E.crewAloneDps(u)));
  // a hold caps the climb
  const t = climber();
  t.crew.brann = 200;
  t.bestFloor = 30;
  engine.setFloor(t, 5);
  t.party.hold = 7;
  assert.ok(engine.offlineEarnings(t, 8 * 3600).toFloor <= 7);
});

// ---------- Sky Atlas (G11.2, G11.3) ----------
test('reachability: origin opens every tier-1 island; then the same lane and its neighbours; capstones lead to Jetstream', () => {
  const s = climber();
  assert.deepEqual(E.atlasReachable(s), ATLAS_ROUTE_IDS.map((r) => `${r}1`));
  assert.deepEqual(B.atlasChildren('tempest2'), ['tempest3', 'hearthguard3']);
  assert.deepEqual(B.atlasChildren('hearthguard2'), ['tempest3', 'hearthguard3', 'wyrmfire3']);
  assert.deepEqual(B.atlasChildren('gilded6'), ['jetstream']);
  assert.ok(B.atlasPathValid(['wyrmfire1', 'gilded2', 'gilded3', 'wyrmfire4', 'wyrmfire5', 'wyrmfire6', 'jetstream', 'jetstream']));
  assert.ok(!B.atlasPathValid(['tempest1', 'gilded2']), 'two lanes over is not a wind current');
  assert.ok(!B.atlasPathValid(['tempest2']), 'tier 2 is not reachable from origin');
  assert.equal(engine.pickAtlas(s, 'tempest1').length, 0, 'no points: nothing');
  s.atlas.points = 1;
  assert.equal(engine.pickAtlas(s, 'tempest2').length, 0, 'unreachable: nothing');
  assert.equal(engine.pickAtlas(s, 'nope' as AtlasNodeId).length, 0, 'unknown: nothing');
  assert.deepEqual(engine.pickAtlas(s, 'tempest1'), [{ t: 'atlasPick', id: 'tempest1' }]);
  assert.deepEqual(s.boons, ['heavyHand'], 'a Boon node grants its Boon');
  const v = engine.view(s).atlas;
  assert.equal(v.nodes.find((n) => n.id === 'tempest1')!.state, 'taken');
  assert.equal(v.nodes.find((n) => n.id === 'hearthguard1')!.state, 'passed');
  assert.equal(v.nodes.find((n) => n.id === 'hearthguard2')!.state, 'reachable');
  assert.equal(v.nodes.find((n) => n.id === 'wyrmfire2')!.state, 'locked');
  assert.equal(v.canPick, false);
});

test('3 nodes of one route give its set bonus; Jetstream stacks up to its cap', () => {
  const s = climber();
  s.atlas.points = 20;
  for (const id of ['hearthguard1', 'hearthguard2'] as const) engine.pickAtlas(s, id);
  const hp2 = E.partyMaxHp(s);
  engine.pickAtlas(s, 'hearthguard3');
  assert.equal(engine.view(s).atlas.routes.find((r) => r.id === 'hearthguard')!.bonus, true);
  close(E.partyMaxHp(s), hp2 * (B.K.atlasSets.hearthguard.hp ?? 1), 1e-12, 'set bonus HP');
  for (const id of ['hearthguard4', 'hearthguard5', 'hearthguard6'] as const) engine.pickAtlas(s, id);
  let j = 0;
  while (engine.pickAtlas(s, 'jetstream').length) j++;
  assert.equal(j, B.K.jetstreamMax);
  close(B.atlasMods(s.atlas.path).all, (B.K.atlasNodes.jetstream.all ?? 1) ** B.K.jetstreamMax, 1e-12);
});

test('every reachable preview equals the view after the pick (1e-9), from several states', () => {
  for (const seed of [1, 2, 3]) {
    const r = engine.rng(seed);
    const s = climber();
    pair(s); // v0.3: Brann + Wren active; the dragon is Vesper the pet
    s.crew.brann = 30 + seed * 7;
    s.crew.wren = 10 * seed;
    s.climberLevel = 5 * seed;
    s.sparks = 50 * seed;
    vesper(s, seed);
    engine.setFloor(s, 6 + seed);
    s.atlas.points = 10;
    for (let step = 0; step < 6; step++) {
      const v = engine.view(s).atlas;
      for (const n of v.nodes.filter((x) => x.state === 'reachable')) {
        const t = clone(s);
        engine.pickAtlas(t, n.id);
        const after = engine.view(t);
        for (const p of n.preview!) {
          const now = { 'Tap damage': after.tapDamage, 'Crew DPS': after.crewDps, 'Party HP': after.party.maxHp, 'Crit chance': after.critChance * 100 }[p.label];
          if (now !== undefined) close(now, p.after, 1e-9, `${n.id} ${p.label}`);
          assert.notEqual(p.before, p.after);
        }
      }
      const reach = E.atlasReachable(s);
      engine.pickAtlas(s, reach[Math.floor(r() * reach.length)]);
    }
  }
});

test('one pick per Guardian floor per climb: a Guardian re-beaten after a knockback pays nothing; Reforge clears the path', () => {
  const s = climber();
  s.crew.brann = 25; // ~220 DPS: Guardian 5 (2.2 x 262 = 577 HP, v0.3 knob) falls in ~2.6 s, floor 6 takes far longer
  engine.setFloor(s, 5);
  const ev = engine.elapse(s, 3.5, engine.rng(1)).events;
  assert.equal(of(ev, 'atlasPoint').length, 1);
  assert.equal(s.atlas.points, 1);
  assert.equal(s.atlas.paidTo, 5);
  engine.setFloor(s, 5);
  engine.elapse(s, 3.5, engine.rng(1));
  assert.equal(s.stats.guardianKills, 2);
  assert.equal(s.atlas.points, 1, 'Guardian 5 again: no second pick');
  // Reforge: path cleared, Basecamp's skipped Guardians pay their picks
  s.atlas.points = 3;
  engine.pickAtlas(s, 'gilded1');
  s.bestFloor = s.climbBestFloor = 30;
  s.summit.basecamp = 3; // start at floor 16: Guardians 5, 10, 15 skipped
  const rv = engine.reforge(s);
  assert.deepEqual(s.atlas.path, []);
  assert.deepEqual(s.boons, []);
  assert.equal(s.atlas.points, 3);
  assert.equal(s.atlas.paidTo, 15);
  assert.deepEqual(of(rv, 'atlasPoint').map((e) => e.points), [3]);
});

test('capstones: Bulwark blocks strikes during Overdrive; Midas starts Overdrive; Starfall locks the combo into Skyfall', () => {
  const s = climber();
  s.atlas.path = ['hearthguard1', 'hearthguard2', 'hearthguard3', 'hearthguard4', 'hearthguard5', 'hearthguard6'];
  s.boons = B.atlasBoons(s.atlas.path);
  s.bestFloor = 30;
  engine.setFloor(s, 25);
  engine.useAbility(s, 'overdrive');
  const ev = engine.elapse(s, 5, engine.rng(1)).events;
  assert.ok(of(ev, 'enemyStrike').every((e) => e.dmg === 0) && of(ev, 'enemyStrike').length > 0);
  const m = climber();
  m.atlas.path = ['gilded1', 'gilded2', 'gilded3', 'gilded4', 'gilded5', 'gilded6'];
  m.bestFloor = 30;
  engine.useAbility(m, 'goldRush');
  assert.ok(m.abilities.overdrive.active > 0 && m.abilities.overdrive.cooldown === 0);
  const f = climber();
  f.atlas.path = ['tempest1', 'tempest2', 'tempest3', 'tempest4', 'tempest5', 'tempest6'];
  f.bestFloor = 30;
  for (let i = 0; i < 20; i++) engine.tap(f, () => 0.99);
  engine.useAbility(f, 'skyfall');
  close(f.combo.sky, E.comboMultOf(f), 1e-12);
});

// ---------- Auto-buy (G13) ----------
test('auto-buy attribution invariants over many random states', () => {
  const r = engine.rng(77);
  for (let k = 0; k < 400; k++) {
    const s = climber();
    s.bestFloor = 1 + Math.floor(r() * 40);
    engine.setFloor(s, s.bestFloor);
    s.climberLevel = Math.floor(r() * 60);
    for (const c of ['brann', 'wren', 'lumen', 'kesh', 'astra'] as const) s.crew[c] = E.unitUnlocked(s, c) ? Math.floor(r() * 80) : 0;
    s.crew.brann = Math.max(1, s.crew.brann);
    s.gold = 10 ** (r() * 8);
    s.stats.playSeconds = r() * 200;
    s.stats.taps = Math.floor(r() * 600);
    const before = clone(s);
    const ev = E.buyBestWhileAffordable(s);
    const buys = of(ev, 'buy');
    assert.equal(new Set(buys.map((b) => b.unit)).size, buys.length, 'one event per unit');
    let spent = 0;
    for (const u of UNIT_IDS) {
      const b = buys.find((x) => x.unit === u);
      assert.equal(E.unitLevel(s, u) - E.unitLevel(before, u), b ? b.levels : 0, `${u} level rose by exactly levels`);
      if (b) {
        assert.equal(b.auto, true);
        spent += b.cost;
        assert.equal(b.milestone, Math.floor(E.unitLevel(s, u) / 25) > Math.floor(E.unitLevel(before, u) / 25));
      }
    }
    close(before.gold - s.gold, spent, 1e-9, 'gold fell by the summed costs');
    // nothing affordable is left unless saving for the best-value unit
    const t = E.autoBuyTarget(s);
    assert.equal(t.buy, null, 'the pass stops only when there is nothing to buy');
    if (t.saving === null) {
      for (const u of UNIT_IDS as readonly UnitId[]) {
        if (!E.unitUnlocked(s, u)) continue;
        if (u === 'climber' && E.tapRate(s) === 0) continue; // order 90: a level that adds no power is never bought
        assert.ok(B.levelCost(E.unitCostBase(s, u), E.unitLevel(s, u)) > s.gold, `${u} affordable but unbought`);
      }
    }
  }
});

test('auto-buy saves only for a best-value unit the next 10 s pays for; the view says why it is idle', () => {
  const s = climber();
  engine.setFloor(s, 8);
  s.crew.brann = 20;
  const v0 = engine.view(s);
  assert.equal(v0.autoBuyAvailable, true, 'order 90: auto-buy is open from the start, no Summit gate');
  assert.equal(v0.autoBuyHint, 'Auto is off');
  s.autoBuy = true;
  s.gold = 0;
  const target = E.autoBuyPlan(s).step!; // the best power per gold, a x2 bundle or a single level
  s.gold = target.cost - E.incomeWithin(s, B.K.autoSaveSeconds) * 0.5; // pays within the window
  assert.equal(E.autoBuyTarget(s).saving, target.unit);
  assert.match(engine.view(s).autoBuyHint ?? '', /^Auto: saving for .* Lv \d+.* · \d+ s$/);
  s.gold = target.cost - E.incomeWithin(s, B.K.autoSaveSeconds) * 3; // too far: buy something affordable
  const t = E.autoBuyTarget(s);
  assert.equal(t.saving, null);
  if (t.buy) assert.ok(B.levelCost(E.unitCostBase(s, t.buy), E.unitLevel(s, t.buy)) <= s.gold);
});

test('tapRate: no taps yet -> 0 (an idle start does not over-weight the Climber); taps before 30 s -> the default', () => {
  const s = climber();
  s.stats.playSeconds = 10;
  assert.equal(E.tapRate(s), 0);
  s.stats.taps = 3;
  assert.equal(E.tapRate(s), B.DEFAULT_TAP_RATE);
  s.stats.playSeconds = 100;
  s.stats.taps = 0;
  assert.equal(E.tapRate(s), 0);
  // with 0 taps the Climber is never the best buy while a crew level is worth anything
  s.stats.taps = 0;
  s.stats.playSeconds = 5;
  assert.notEqual(E.bestBuy(s), 'climber');
});

// ---------- Saves (v0.1 -> v0.2 migration) ----------
function v01Code(s: GameState): string {
  const body = clone(s) as Record<string, unknown>;
  for (const k of ['combo', 'party', 'atlas', 'guardTip']) delete body[k];
  body.v = 1;
  const b64 = btoa(JSON.stringify(body));
  return `SKY1:${b64}:${fnv1a32(b64)}`;
}
test('a v0.1 save imports: Boons + a pending offer become unspent picks, Boon effects clear, HP full', () => {
  const s = climber();
  s.crew.brann = 40;
  engine.setFloor(s, 23);
  s.boons = ['keenEye', 'goldVein', 'twinStrike'];
  s.boonOffer = ['tailwind', 'luckyFind', 'downpour'];
  const r = engine.importSave(v01Code(s));
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  assert.deepEqual(r.state.boons, []);
  assert.equal(r.state.boonOffer, null);
  assert.deepEqual(r.state.atlas, { path: [], points: 4, paidTo: 20 });
  assert.equal(r.state.party.hp, E.partyMaxHp(r.state));
  assert.equal(r.state.party.down, 0);
  assert.deepEqual(r.state.combo, { heat: 0, chain: 0, since: 0, sky: 1 });
  // and it plays on
  engine.elapse(r.state, 5, engine.rng(1));
  assert.equal(engine.view(r.state).atlas.canPick, true);
  // a fresh v0.1 game with nothing to convert
  const n = engine.importSave(v01Code(climber()));
  assert.ok(n.ok && n.state.atlas.points === 0);
});

test('a v0.2 save round-trips; the path is validated and Boons are rebuilt from it', () => {
  const s = climber();
  s.atlas.points = 3;
  for (const id of ['gilded1', 'gilded2', 'wyrmfire3'] as const) engine.pickAtlas(s, id);
  s.party.hp = 42;
  s.combo = { heat: 0.5, chain: 7, since: 0.2, sky: 1 };
  const code = engine.exportSave(s);
  const r = engine.importSave(code);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.state, s);
  const bad = clone(s);
  bad.atlas.path = ['tempest1', 'gilded2'];
  assert.equal(engine.importSave(engine.exportSave(bad)).ok, false);
  const forged = clone(s);
  forged.boons = ['keenEye', 'brightCore'];
  const f = engine.importSave(engine.exportSave(forged));
  assert.ok(f.ok && f.ok && JSON.stringify(f.state.boons) === JSON.stringify(['goldVein', 'tailwind']), 'Boons come from the path');
  const hp = clone(s);
  hp.party.hp = 1e9;
  assert.equal(engine.importSave(engine.exportSave(hp)).ok, false, 'HP beyond any path is rejected');
});

test('the atlas chart: every Boon has a node, every node a name, text and a valid icon id', () => {
  for (const id of ATLAS_NODE_IDS) {
    assert.ok(B.ATLAS_NODES[id].name.length > 0);
    assert.ok(B.atlasNodeText(id).length > 0, id);
  }
  const v = engine.view(climber()).atlas;
  assert.equal(v.nodes.length, ATLAS_NODE_IDS.length);
  assert.ok(v.edges.length >= 4 + 3 * 2 * 5 + 4);
});

// ---------- Guard (coordinator rulings 2026-11-14: "a really hard to use block", "harder to block but not too hard") ----------
/** A state whose next move is pattern[attack] on floor f, landing 0.5 s from now, with no crew damage (the enemy stays). */
function facing(f: number, attack: number): GameState {
  const s = climber();
  s.crew.brann = 0;
  engine.setFloor(s, f);
  // v0.3: a Guardian floor without its script falls back to the floor pattern (the Guard window maths are identical; the
  // scripts themselves are covered in bosses.test.ts and the engine's script test).
  s.party.boss = null;
  s.party.step = null;
  s.guardTip = true;
  s.party.attack = attack;
  s.party.strikeIn = 0.5;
  s.party.tele = 0.4;
  return s;
}
const landAt = (s: GameState) => (s.stats.playSeconds + s.party.stagger + s.party.strikeIn) * 1000;
function resolveWith(s: GameState, offsetMs: number | null): { press: GameEvent[]; strike: Extract<GameEvent, { t: 'enemyStrike' }> | undefined } {
  const press = offsetMs === null ? [] : engine.guard(s, landAt(s) + offsetMs);
  const ev = engine.elapse(s, 0.5 + 0.25, engine.rng(1)).events;
  return { press, strike: of(ev, 'enemyStrike')[0] };
}
test('Guard windows per tier, inclusive at the edge: easy +-90/200 ms, normal +-70/150, hard +-55/110; outside = whiff', () => {
  const cases: [number, number, 'easy' | 'normal' | 'hard'][] = [[7, 0, 'easy'], [15, 0, 'normal'], [15, 3, 'hard']];
  for (const [f, i, tier] of cases) {
    const w = B.K.guardTiers[tier];
    assert.equal(B.attackPattern(f)[i].guard, tier);
    assert.ok(w.good >= 0.11, 'GOOD is never narrower than +-110 ms');
    for (const sign of [-1, 1]) {
      assert.equal(resolveWith(facing(f, i), sign * w.perfect * 1000).strike?.blocked, 'perfect', `${tier} perfect edge ${sign}`);
      assert.equal(resolveWith(facing(f, i), sign * (w.perfect * 1000 + 1)).strike?.blocked, 'good', `${tier} just past perfect ${sign}`);
      assert.equal(resolveWith(facing(f, i), sign * w.good * 1000).strike?.blocked, 'good', `${tier} good edge ${sign}`);
      const late = resolveWith(facing(f, i), sign * (w.good * 1000 + 1));
      assert.deepEqual(late.press, [{ t: 'guard', result: 'whiff' }, { t: 'guardResult', result: 'whiff' }], `${tier} 1 ms outside`);
      assert.equal(late.strike?.blocked, 'none');
    }
  }
});

test('Guard results: PERFECT = 0 damage + counter (stagger pauses a Guardian timer, combo jump, big crit); GOOD cuts 60%', () => {
  const plain = resolveWith(facing(15, 0), null).strike!;
  const good = resolveWith(facing(15, 0), 100).strike!;
  close(good.dmg, plain.dmg * (1 - B.K.guardGoodCut), 1e-12);
  const s = facing(15, 0);
  engine.guard(s, landAt(s));
  const ev = engine.elapse(s, 0.5 + B.K.guardTiers.normal.good + 1e-6, engine.rng(1)).events;
  const st = of(ev, 'enemyStrike')[0];
  assert.equal(st.blocked, 'perfect');
  assert.equal(st.dmg, 0);
  assert.equal(s.party.hp, E.partyMaxHp(s));
  close(s.party.stagger, B.K.staggerSeconds, 1e-5); // 1e-6 s of it already ran
  close(s.combo.heat, B.K.counterHeat, 1e-12);
  const counter = of(ev, 'hit').find((h) => h.src === 'tap');
  assert.ok(counter && counter.crit, 'a counter crit');
  const timer = s.guardianTimeLeft;
  const strikeIn = s.party.strikeIn;
  engine.elapse(s, 0.5, engine.rng(1));
  assert.equal(s.guardianTimeLeft, timer, 'the stagger stops the Guardian timer');
  assert.equal(s.party.strikeIn, strikeIn, 'and the enemy');
});

test('a whiff (early, late, or a second press) puts the Climber Off-balance: no Guard for 1.2 s and +25% damage taken', () => {
  const plain = resolveWith(facing(7, 0), null).strike!;
  const s = facing(7, 0);
  assert.deepEqual(engine.guard(s, s.stats.playSeconds * 1000), [{ t: 'guard', result: 'whiff' }, { t: 'guardResult', result: 'whiff' }], '500 ms early');
  close(s.party.off, B.K.offBalance, 1e-12);
  assert.deepEqual(engine.guard(s, landAt(s)), [{ t: 'guard', result: 'locked' }], 'no Guard while Off-balance');
  const st = of(engine.elapse(s, 0.75, engine.rng(1)).events, 'enemyStrike')[0];
  close(st.dmg, plain.dmg * B.K.offBalanceTaken, 1e-12);
  const t = facing(7, 0);
  assert.deepEqual(engine.guard(t, landAt(t)), [{ t: 'guard', result: 'armed' }]);
  assert.deepEqual(engine.guard(t, landAt(t)), [{ t: 'guard', result: 'whiff' }, { t: 'guardResult', result: 'whiff' }], 'spamming: the second press whiffs');
});

test('twists: Charge is unblockable; a feint\'s fake glint whiffs; a double has two windows; jitter stays within +-120 ms', () => {
  const c = facing(10, 0);
  assert.equal(E.nextAttack(c), 'charge');
  assert.deepEqual(engine.guard(c, landAt(c)), [{ t: 'guard', result: 'whiff' }, { t: 'guardResult', result: 'whiff' }], 'Guarding the red tail whiffs');
  // feint (Keeper 10, move 3: a hard slam): its telegraph names the fake glint; Guarding it whiffs
  const f = facing(10, 2);
  assert.deepEqual(B.attackPattern(10)[2], { kind: 'slam', guard: 'hard', twist: 'feint' });
  f.party.strikeIn = 1.5;
  f.party.tele = 0.5;
  const tev = of(engine.elapse(f, 1.0 + 1e-6, engine.rng(1)).events, 'enemyTelegraph')[0];
  assert.equal(tev.twist, 'feint');
  assert.equal(tev.feintMs, 200);
  assert.deepEqual(engine.guard(f, landAt(f) - B.K.feintLead * 1000), [{ t: 'guard', result: 'whiff' }, { t: 'guardResult', result: 'whiff' }]);
  // double (high Warden, move 2: a hard slam): two landings 250 ms apart, each with its own window
  const d = facing(35, 1);
  assert.deepEqual(B.attackPattern(35)[1], { kind: 'slam', guard: 'hard', twist: 'double' });
  engine.guard(d, landAt(d) + 100); // GOOD on the first (no stagger)
  const first = engine.elapse(d, 0.5 + 0.12, engine.rng(1)).events;
  assert.equal(of(first, 'enemyStrike')[0].blocked, 'good');
  assert.equal(d.party.hits, 1);
  close(d.party.strikeIn, B.K.doubleGap - 0.12, 1e-9);
  engine.guard(d, landAt(d));
  const second = of(engine.elapse(d, 0.4, engine.rng(1)).events, 'enemyStrike');
  assert.equal(second.length, 1);
  assert.equal(second[0].blocked, 'perfect');
  close(of(first, 'enemyStrike')[0].dmg / (1 - B.K.guardGoodCut), E.attackDamage(d, { kind: 'slam', guard: 'hard', twist: 'double' }), 1e-9, 'each hit is half');
  // jitter: bounded, varied, and the telegraph carries the very wind-up the ring shows (party.tele)
  const js = Array.from({ length: 500 }, (_, i) => B.jitterOf(i));
  assert.ok(js.every((x) => Math.abs(x) <= B.K.jitter + 1e-12) && Math.max(...js) - Math.min(...js) > B.K.jitter);
  const j = facing(15, 3);
  j.party.strikeIn = 0.01;
  engine.elapse(j, 0.3, engine.rng(1)); // lands move 3, schedules move 0 ...
  j.party.attack = 3;
  j.party.strikeIn = 0.01;
  const ev = engine.elapse(j, 0.3, engine.rng(1)).events; // ... and again, so a jittered move is next after the wrap
  assert.ok(of(ev, 'enemyStrike').length >= 1);
  const k = facing(15, 2);
  k.party.strikeIn = 0.01;
  engine.elapse(k, 0.05, engine.rng(1)); // move 2 lands; move 3 (the jittered strike) is scheduled
  assert.equal(E.nextMove(k).twist, 'jitter');
  assert.ok(Math.abs(k.party.tele - B.teleOf(E.nextMove(k), 15)) <= B.K.jitter + 1e-12);
  const tl = of(engine.elapse(k, k.party.strikeIn - k.party.tele + 1e-6, engine.rng(1)).events, 'enemyTelegraph')[0];
  assert.equal(tl.ms, Math.round(k.party.tele * 1000), 'ring and core: the same wind-up');
});

test('crew members can be knocked out (0 DPS) and come back after koSeconds or on the next floor; Stun benches one', () => {
  const s = pair(climber()); // v0.3: Brann + Wren are the active pair
  s.crew.brann = 10;
  s.crew.wren = 5;
  engine.setFloor(s, 12); // band 1: Strike, Volley (the rear: wren)
  s.party.attack = 1;
  s.party.strikeIn = 0.01;
  s.party.crew.wren.hp = 1;
  const dps = E.liveCrewDps(s);
  const ev = engine.elapse(s, 0.3, engine.rng(1)).events;
  assert.deepEqual(of(ev, 'unitDown'), [{ t: 'unitDown', unit: 'wren' }]);
  assert.ok(E.liveCrewDps(s) < dps);
  close(E.liveCrewDps(s), E.unitDps(s, 'brann', 10), 1e-12);
  const v = engine.view(s).party.units.find((u) => u.id === 'wren')!;
  assert.ok(v.down && v.downLeft > 0 && !v.stun);
  engine.setFloor(s, 13);
  assert.equal(s.party.crew.wren.down, 0, 'a new floor brings everyone back');
  const t = pair(climber());
  t.crew.brann = 10;
  t.crew.wren = 5;
  t.bestFloor = 44;
  engine.setFloor(t, 44); // band 4 Sentinels: Strike, Stun, Volley
  t.party.attack = 1;
  t.party.strikeIn = 0.01;
  const sev = engine.elapse(t, 0.3, engine.rng(1)).events;
  const down = of(sev, 'unitDown')[0];
  assert.ok(down && down.stun, 'the strongest is stunned');
  assert.equal(down.unit, E.unitDps(t, 'wren', 5) > E.unitDps(t, 'brann', 10) ? 'wren' : 'brann');
  const up = of(engine.elapse(t, B.K.attacks.stun.stun, engine.rng(1)).events, 'unitUp');
  assert.ok(up.some((u) => u.unit === down.unit));
});

// ---------- OSS-pattern hardening (coordinator 2026-11-14): migration chain, loop guard, catch-up budget, daily seed ----------
test('a FROZEN real v0.1 save (exported by the v0.1 core) loads under v3 with progress preserved (v0.1 -> v2 -> v3)', () => {
  const code = readFileSync(new URL('./fixtures/v0.1-save.txt', import.meta.url), 'utf8').trim();
  const old = JSON.parse(atob(code.split(':')[1])) as Record<string, unknown> & GameState & { crew: Record<string, number>; dragon: { egg: boolean; level: number; hatchKills: number } };
  assert.equal(old.v, 1);
  assert.ok(!('atlas' in old) && !('party' in old));
  const r = engine.importSave(code);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const s = r.state;
  assert.equal(s.v, 3);
  for (const k of ['floor', 'bestFloor', 'climbBestFloor', 'climberLevel', 'sparks', 'embers', 'climberClass', 'lastSeenMs'] as const) assert.deepEqual(s[k], old[k], k);
  assert.deepEqual(s.summit, old.summit);
  assert.deepEqual(s.stats, old.stats);
  assert.deepEqual(s.atlas, { path: [], points: (old.boons as string[]).length + (old.boonOffer ? 1 : 0), paidTo: 20 });
  assert.deepEqual(s.boons, []);
  assert.equal(s.party.hp, E.partyMaxHp(s));
  // v3 (orchestrator decision): the 2 strongest crew go active with their levels converted gold-for-gold onto the ally curve; the
  // benched originals REFUND the gold their levels cost and restart at Lv 1; nobody else moves.
  const map = { crew1: 'brann', crew2: 'wren', crew3: 'lumen', crew4: 'kesh', crew5: 'astra' } as const;
  const costs = [10, 120, 1500, 2e4, 3e5];
  const spent = (base: number, from: number, to: number) => (to <= from ? 0 : (base * 1.07 ** from * (1.07 ** (to - from) - 1)) / 0.07);
  let refund = 0;
  (Object.keys(map) as (keyof typeof map)[]).forEach((c, i) => {
    const id = map[c];
    if (!s.roster.allies[id].owned || s.roster.active.includes(id)) return;
    refund += spent(costs[i], i === 0 ? 1 : 0, Math.max(i === 0 ? 1 : 0, old.crew[c]));
    assert.equal(s.crew[id], 1, `benched ${id} restarts at Lv 1`);
  });
  close(s.gold, old.gold + refund, 1e-9, 'gold = the v0.1 gold + the benched refund');
  const act = s.roster.active.filter((a): a is NonNullable<typeof a> => a !== null);
  assert.equal(act.length, Math.min(2, Object.values(old.crew).filter((l) => l > 0).length || 1));
  for (const a of act) assert.ok(s.crew[a] >= 1 && s.roster.allies[a].level === s.crew[a], `${a} keeps its converted level`);
  // the dragon -> Vesper
  if (old.dragon.level >= 1) assert.equal(s.roster.pet, 'vesper');
  else if (old.dragon.egg) assert.ok(s.roster.pets.vesper.owned && s.roster.pets.vesper.hatch > 0);
  assert.equal(engine.importSave(engine.exportSave(s)).ok, true, 're-exports as v3');
});

test('loop guard: a degenerate state cannot spin a tick forever (MAX_SUBSTEPS)', () => {
  const was = B.K.dragonBreathEvery;
  B.tune({ dragonBreathEvery: 0 }); // every sub-step would be a zero-length breath
  try {
    const s = vesper(climber(), 3); // v0.3: the dragon is Vesper, the pet
    s.roster.run.petIn = 0;
    const t0 = Date.now();
    engine.tick(s, 0.05, engine.rng(1));
    assert.equal(E.lastSubsteps, E.MAX_SUBSTEPS);
    assert.ok(Date.now() - t0 < 2000);
  } finally {
    B.tune({ dragonBreathEvery: was });
  }
  const t = climber();
  engine.tick(t, 0.05, engine.rng(1));
  assert.ok(E.lastSubsteps >= 1 && E.lastSubsteps < 20, `a normal tick: ${E.lastSubsteps} sub-steps`);
});

test('catch-up budget: elapseSome in slices until carry 0 equals one elapse(); offline never carries', () => {
  const a = climber(), b = climber();
  for (const s of [a, b]) { s.crew.brann = 30; engine.setFloor(s, 8); }
  engine.elapse(a, 37.3, engine.rng(4));
  const r = engine.rng(4);
  let owed = 37.3;
  let frames = 0;
  while (owed > 0 && frames < 1000) { owed = engine.elapseSome(b, owed, r, 40).carry; frames++; }
  assert.ok(frames > 1);
  for (const k of ['enemyHp', 'gold', 'floor'] as const) close(a[k], b[k], 1e-9, k);
  close(a.party.hp, b.party.hp, 1e-9, 'party hp');
  assert.equal(engine.elapseSome(climber(), 3600, engine.rng(1), 5).carry, 0);
});

test('dailySeed: the same for everyone on a UTC day, different across days, from a date string or epoch ms', () => {
  const a = engine.dailySeed('2026-11-14');
  assert.equal(a, engine.dailySeed('2026-11-14'));
  assert.equal(a, engine.dailySeed(Date.UTC(2026, 10, 14, 23, 59)));
  assert.notEqual(a, engine.dailySeed('2026-11-15'));
  assert.ok(Number.isInteger(a) && a >= 0 && a < 2 ** 32);
  assert.throws(() => engine.dailySeed('14/11/2026'));
});

test('counted-tap cap: with the app\'s wall clock, taps past 15/s (burst 3) deal nothing; 5 taps/s are never capped', () => {
  let now = 1000;
  E.setTapClock(() => now);
  try {
    const s = climber();
    engine.setFloor(s, 40); // nothing dies
    let counted = 0;
    for (let i = 0; i < 30; i++) counted += engine.tap(s, () => 0.99).length ? 1 : 0; // 30 at the same instant
    assert.equal(counted, B.K.tapBurst);
    counted = 0;
    for (let i = 0; i < 80; i++) { now += 25; counted += engine.tap(s, () => 0.99).length ? 1 : 0; } // 40/s for 2 s
    assert.ok(Math.abs(counted - 2 * B.K.tapCap) <= 1, `${counted} counted at 40/s over 2 s`);
    const taps = s.stats.taps;
    for (let i = 0; i < 20; i++) { now += 200; engine.tap(s, () => 0.99); } // 5/s: the sim's rhythm
    assert.equal(s.stats.taps - taps, 20);
  } finally {
    E.setTapClock(null);
  }
  const t = climber();
  for (let i = 0; i < 30; i++) engine.tap(t, () => 0.99);
  assert.equal(t.stats.taps, 30, 'no clock (tests, sim, ?test=1): no cap');
});
