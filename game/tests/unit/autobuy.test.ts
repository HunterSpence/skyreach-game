/** Auto-buy, order 90 (2026-11-14): open from the start, x2-milestone lookahead, save-for-better, reserve, catch-up, Steady Hands,
 *  save codec. The policy is core/autobuy.ts (pure); the engine wires it to its own value function. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import { coalesceAuto, planAutoBuy } from '../../src/core/autobuy';
import type { AutoEnv, AutoUnit } from '../../src/core/autobuy';
import { fnv1a32 } from '../../src/core/codec';
import type { GameEvent, GameState, UnitId } from '../../src/core/api';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const of = <T extends GameEvent['t']>(ev: GameEvent[], t: T) => ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);
const autos = (ev: GameEvent[]) => of(ev, 'buy').filter((b) => b.auto);
function fresh(): GameState {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  return s;
}
/** Climber + the two starting allies on a floor where both fight. */
function crewed(): GameState {
  const s = fresh();
  engine.setFloor(s, 12);
  return s;
}
// A pure unit: power(l) = k (l + 1) 2^floor(l / 25), the shape of the real curves (a x2 every 25 levels).
const unit = (id: UnitId, level: number, k: number, base = 1): AutoUnit => ({ id, level, base, power: (l) => k * (l + 1) * B.milestoneMult(l) });
const env = (units: AutoUnit[], gold: number, over: Partial<AutoEnv> = {}): AutoEnv => ({ units, gold, hold: 0, income: () => 0, saveSeconds: 10, ...over });

test('auto-buy is available at a fresh save, with no Summit perk, and buys within one pass when affordable', () => {
  const s = fresh();
  assert.equal(s.summit.steadyHands, 0);
  const v = engine.view(s);
  assert.equal(v.autoBuyAvailable, true);
  assert.equal(v.autoBuy, false);
  assert.equal(v.autoBuyHint, 'Auto is off');
  assert.equal(v.autoBuyLast, null);
  s.autoBuy = true;
  s.gold = 5000;
  const before = clone(s);
  const ev = E.buyBestWhileAffordable(s);
  const buys = autos(ev);
  assert.ok(buys.length > 0, 'a pass with gold bought something');
  assert.equal(new Set(buys.map((b) => b.unit)).size, buys.length, 'one event per unit');
  let spent = 0;
  for (const b of buys) {
    assert.equal(E.unitLevel(s, b.unit) - E.unitLevel(before, b.unit), b.levels);
    spent += b.cost;
  }
  assert.ok(Math.abs(before.gold - s.gold - spent) <= 1e-6 * Math.max(1, spent), 'gold fell by the summed costs');
  const w = engine.view(s);
  assert.ok(w.autoBuyLast && w.autoBuyLast.levels > 0 && w.autoBuyLast.at === s.stats.playSeconds, 'autoBuyLast names the pass');
  assert.equal(w.autoBuyLast!.levels, Math.max(...buys.map((b) => b.levels)), 'the biggest buy of the pass');
  assert.equal(w.autoBuyHint === 'Auto: buying' || /^Auto: (saving for|waiting)/.test(w.autoBuyHint ?? ''), true);
});

test('the tick runs a pass every 2 s from the start; Steady Hands makes it every 0.5 s', () => {
  const r = engine.rng(5);
  const a = crewed();
  a.autoBuy = true;
  a.gold = 1e6;
  assert.equal(autos(engine.elapse(a, 1.0, r).events).length, 0, 'no pass before 2 s without Steady Hands');
  assert.ok(autos(engine.elapse(a, 1.2, r).events).length > 0, 'a pass by 2 s');
  const b = crewed();
  b.autoBuy = true;
  b.summit.steadyHands = 1;
  b.gold = 1e6;
  assert.ok(autos(engine.elapse(b, 0.55, r).events).length > 0, 'a pass by 0.5 s with Steady Hands');
  const off = crewed();
  off.gold = 1e6;
  assert.equal(autos(engine.elapse(off, 5, r).events).length, 0, 'the toggle off buys nothing');
});

test('x2 lookahead: a bundle that crosses the milestone beats a slightly better single level, inside AUTO_LOOKAHEAD only (pure)', () => {
  const cost = (u: AutoUnit, k: number) => B.costOf(u.base, u.level, k);
  const value = (u: AutoUnit, k: number) => (u.power(u.level + k) - u.power(u.level)) / cost(u, k);
  /** A at `level` (the one near its x2) against B, whose single level is worth 5% more than A's single level. */
  const duel = (level: number) => {
    const A = unit('brann', level, 100);
    const Bu = unit('wren', 0, 1);
    const k = value(A, 1) * 1.05;
    Bu.power = (l) => k * l; // B: Lv 0 -> 1 gains k for 1 gold
    assert.ok(value(Bu, 1) > value(A, 1), 'B is the better single level');
    return { A, Bu, plan: planAutoBuy(env([A, Bu], 1e6)) };
  };
  const inside = 25 - B.AUTO_LOOKAHEAD; // exactly AUTO_LOOKAHEAD levels from x2
  const d = duel(inside);
  assert.ok(value(d.A, B.AUTO_LOOKAHEAD) > value(d.Bu, 1), "A's bundle is the better buy");
  assert.ok(d.plan.act === 'buy' && d.plan.step.unit === 'brann' && d.plan.step.from === inside && d.plan.step.to === 25 && d.plan.step.milestone, 'buys the whole bundle');
  const out = duel(inside - 1); // one level too far: not looked at, so B's single level wins
  assert.ok(value(out.A, B.AUTO_LOOKAHEAD + 1) > value(out.Bu, 1), 'the bundle would have won had it been looked at');
  assert.ok(out.plan.act === 'buy' && out.plan.step.unit === 'wren' && out.plan.step.to - out.plan.step.from === 1);
  const five = duel(20);
  assert.ok(five.plan.act === 'buy' && five.plan.step.unit === 'brann' && five.plan.step.to === 25);
});

test('x2 lookahead in the engine: the chosen step is the best power per gold over single levels and x2 bundles', () => {
  const r = engine.rng(31);
  let bundles = 0;
  let differs = 0;
  for (let k = 0; k < 300; k++) {
    const s = crewed();
    s.stats.taps = 0; // tap rate 0: the Climber's levels are worth nothing, so only the allies compete
    s.stats.playSeconds = 100;
    for (const c of E.fighters(s)) s.crew[c] = 1 + Math.floor(r() * 90);
    s.gold = 1e300 * 0.5; // everything affordable: the plan is the target
    const p = E.autoBuyPlan(s);
    assert.equal(p.act, 'buy');
    if (p.act !== 'buy') continue;
    // brute force over the allies
    let best: { unit: UnitId; to: number; v: number } | null = null;
    let bestSingle: { unit: UnitId; v: number } | null = null;
    for (const u of E.fighters(s)) {
      const l = E.unitLevel(s, u);
      const toX2 = 25 - (l % 25);
      for (const n of toX2 > 1 && toX2 <= B.AUTO_LOOKAHEAD ? [1, toX2] : [1]) {
        const v = (E.unitDps(s, u, l + n) - E.unitDps(s, u, l)) / B.costOf(E.unitCostBase(s, u), l, n);
        if (!best || v > best.v) best = { unit: u, to: l + n, v };
        if (n === 1 && (!bestSingle || v > bestSingle.v)) bestSingle = { unit: u, v };
      }
    }
    assert.deepEqual([p.step.unit, p.step.to], [best!.unit, best!.to]);
    if (p.step.to - p.step.from > 1) {
      bundles++;
      assert.equal(p.step.to % 25, 0, 'a bundle ends exactly on a x2 level');
      assert.equal(p.step.milestone, true);
      if (p.step.unit !== bestSingle!.unit) differs++;
      if (bundles <= 25) { // a pass with just the bundle's price buys all of it in one go and flags the milestone
        const t = clone(s);
        E.setAutoReserve(t, 0);
        t.gold = p.step.cost * (1 + 1e-9);
        const ev = autos(E.buyBestWhileAffordable(t));
        const e = ev.find((x) => x.unit === p.step.unit);
        assert.ok(e && e.milestone && E.unitLevel(t, p.step.unit) >= p.step.to, 'the bundle was bought whole');
      }
    }
  }
  assert.ok(bundles > 10, `bundles are chosen (${bundles})`);
  assert.ok(differs > 0, 'at least once the lookahead beats the best single level');
});

test('the reserve is never spent: a pass leaves at least autoReserve of the gold it started with', () => {
  const r = engine.rng(9);
  for (const res of B.AUTO_RESERVES) {
    for (let k = 0; k < 60; k++) {
      const s = crewed();
      s.autoBuy = true;
      s.autoReserve = res;
      for (const c of E.fighters(s)) s.crew[c] = Math.floor(r() * 50);
      s.gold = 10 ** (2 + r() * 10);
      const g0 = s.gold;
      E.buyBestWhileAffordable(s);
      assert.ok(s.gold >= res * g0 * (1 - 1e-12), `reserve ${res}: ${s.gold} < ${res * g0}`);
    }
  }
  const mk = () => { const t = crewed(); t.gold = 1e6; return t; };
  const none = mk();
  E.buyBestWhileAffordable(none);
  const s = mk();
  E.setAutoReserve(s, 0.5);
  E.buyBestWhileAffordable(s);
  assert.ok(s.gold > none.gold, 'a reserve spends less than none');
  E.setAutoReserve(s, 0.3);
  assert.equal(s.autoReserve, 0.5, 'a value outside AUTO_RESERVES is ignored');
  E.setAutoReserve(s, 0);
  assert.equal(engine.view(s).autoReserve, 0);
});

test('save-for-better waits only when the next saveSeconds of income covers the gap (pure)', () => {
  const big = unit('brann', 30, 1e9, 1e6); // the best power per gold, expensive
  const small = unit('wren', 0, 1);
  const c = B.levelCost(big.base, big.level);
  const afford = B.levelCost(small.base, small.level);
  const inc = (sec: number) => 100 * sec; // 100 gold/s
  const at = (gold: number, hold = 0) => planAutoBuy(env([big, small], gold, { income: inc, hold }));
  assert.ok(c > 1e6 && afford === 1);
  assert.equal(at(c).act, 'buy', 'affordable: buy it');
  const near = at(c - 999); // gap 999 <= 1000 income
  assert.equal(near.act, 'save');
  assert.equal(near.act === 'save' && near.seconds, 10, 'eta: ceil(999 / 100) = 10 s');
  assert.equal(at(c - 1000).act, 'save', 'a gap equal to the window income still waits');
  const far = at(c - 1001);
  assert.equal(far.act, 'buy', 'a gap beyond the window: buy what is affordable instead');
  assert.equal(far.act === 'buy' && far.step.unit, 'wren');
  const quick = at(c - 100);
  assert.equal(quick.act === 'save' && quick.seconds, 1, 'eta is at least 1 s');
  assert.equal(planAutoBuy(env([big], 1, { income: inc })).act, 'wait', 'nothing affordable and out of reach: wait');
  // the reserve counts toward the gap
  assert.equal(at(c + 500, 600).act, 'save', 'gold above the price but under price + hold: wait for it');
});

test('a level that adds no power is never bought', () => {
  const dead: AutoUnit = { id: 'climber', level: 3, base: 1, power: () => 7 };
  assert.equal(planAutoBuy(env([dead], 1e9)).act, 'wait');
});

test('catch-up: many passes still give one coalesced auto event per unit; an offline return runs one pass', () => {
  const r = engine.rng(77);
  const a = crewed();
  a.autoBuy = true;
  a.summit.steadyHands = 1; // a pass every 0.5 s
  a.gold = 1e7;
  const before = clone(a);
  const ev = engine.elapse(a, 59, r).events;
  const buys = autos(ev);
  assert.ok(buys.length > 0 && new Set(buys.map((b) => b.unit)).size === buys.length, 'one event per unit for the whole 59 s');
  for (const b of buys) assert.ok(b.levels >= 1);
  let total = 0;
  for (const u of E.fighters(a)) total += E.unitLevel(a, u) - E.unitLevel(before, u);
  total += E.unitLevel(a, 'climber') - E.unitLevel(before, 'climber');
  assert.equal(buys.reduce((n, b) => n + b.levels, 0), total, 'the coalesced levels add up');
  // elapseSome in slices: still one event per unit per slice
  const c = crewed();
  c.autoBuy = true;
  c.summit.steadyHands = 1;
  c.gold = 1e7;
  const some = engine.elapseSome(c, 30, r, 200).events;
  assert.equal(new Set(autos(some).map((b) => b.unit)).size, autos(some).length);
  // an offline return (>= 60 s): the away gold is spent by one pass, coalesced
  const o = crewed();
  o.autoBuy = true;
  o.gold = 0;
  const g = engine.elapse(o, 3 * 3600, r);
  assert.ok(g.offline && g.offline.gold > 0);
  const ob = autos(g.events);
  assert.ok(ob.length > 0, 'the offline gold was spent');
  assert.equal(new Set(ob.map((b) => b.unit)).size, ob.length, 'one event per unit');
  assert.ok(ob.every((b) => b.cost > 0));
  const off = crewed();
  off.gold = 0;
  assert.equal(autos(engine.elapse(off, 3 * 3600, r).events).length, 0, 'toggle off: no offline buying');
});

test('coalesceAuto leaves manual buys and other events alone', () => {
  const ev: GameEvent[] = [
    { t: 'buy', unit: 'brann', levels: 1, cost: 5, milestone: false, auto: true },
    { t: 'buy', unit: 'brann', levels: 2, cost: 11, milestone: true }, // a manual buy
    { t: 'floorClear', floor: 3 },
    { t: 'buy', unit: 'brann', levels: 3, cost: 20, milestone: true, auto: true },
  ];
  const out = coalesceAuto(ev);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], { t: 'buy', unit: 'brann', levels: 4, cost: 25, milestone: true, auto: true });
  assert.equal(ev[0].t === 'buy' && ev[0].levels, 1, 'the input is not mutated');
});

test('save: autoReserve round-trips, an old save without it imports as 0, an invalid one is refused, autoBuy true stays on', () => {
  const s = fresh();
  s.autoBuy = true;
  E.setAutoReserve(s, 0.25);
  const back = engine.importSave(engine.exportSave(s));
  assert.ok(back.ok);
  if (!back.ok) return;
  assert.equal(back.state.autoReserve, 0.25);
  assert.equal(back.state.autoBuy, true);
  const code = (mut: (b: Record<string, unknown>) => void) => {
    const body = clone(s) as unknown as Record<string, unknown>;
    mut(body);
    const b64 = btoa(JSON.stringify(body));
    return `SKY1:${b64}:${fnv1a32(b64)}`;
  };
  const old = engine.importSave(code((b) => { delete b.autoReserve; }));
  assert.ok(old.ok, old.ok ? '' : old.error);
  if (old.ok) assert.deepEqual([old.state.autoReserve, old.state.autoBuy], [0, true]);
  assert.equal(engine.importSave(code((b) => { b.autoReserve = 0.3; })).ok, false);
  assert.equal(engine.importSave(code((b) => { b.autoReserve = '0.5'; })).ok, false);
});
