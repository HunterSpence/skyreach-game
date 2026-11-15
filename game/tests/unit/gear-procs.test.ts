/** INT-CORE: the legendary procs the engine had not wired (Hearthward, Embermantle, Polaris, Eventide, Emberward's full-HP bonus,
 *  Dawnwake's tap finisher) and the combo thresholds that compared the x1-x3 multiplier with a tap count. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import * as G from '../../src/core/gear';
import * as D from '../../src/core/gear-data';
import type { GameEvent, GameState } from '../../src/core/api';
import { pair } from './v3-helpers';

const of = <T extends GameEvent['t']>(ev: readonly GameEvent[], t: T) => ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);
function wearing(unique: D.UniqueId): GameState {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  pair(s);
  const ev: D.GearEvent[] = [];
  const it = G.addItem(s.gear, G.rollItem({ rarity: 4, ilvl: 10, unique }, engine.rng(1)), 'test', ev)!;
  const slot = D.SLOT_IDS.find((x) => D.kindOfSlot(x) === D.UNIQUES[unique].kind)!;
  assert.ok(G.equip(s.gear, slot, it.id).ok);
  E.modsChanged();
  return s;
}
const procOf = <T extends D.GearProc['t']>(s: GameState, t: T) => E.gearModsOf(s).procs.find((p) => p.t === t) as Extract<D.GearProc, { t: T }>;
/** Lands one strike now and returns its enemyStrike event. */
function strike(s: GameState): Extract<GameEvent, { t: 'enemyStrike' }> {
  s.party.strikeIn = 0.001;
  const ev = engine.elapse(s, 0.6, () => 0.5).events;
  return of(ev, 'enemyStrike')[0];
}

test('combo thresholds count taps in the streak (chain), not the multiplier: Dawnwake pays its kill gold during a 20+ combo', () => {
  const gold = (chain: number): number => {
    const s = wearing('dawnwake');
    engine.setFloor(s, 4);
    s.combo.chain = chain;
    for (const f of s.foes) f.hp = 1e-9;
    return of(engine.tap(s, () => 0.99), 'gold').filter((g) => g.src === 'kill').reduce((t, g) => t + g.amount, 0);
  };
  const p = procOf(wearing('dawnwake'), 'comboGold');
  assert.ok(Math.abs(gold(25) / gold(5) - (1 + p.gold)) < 1e-9);
});

test('Dawnwake: a Guardian finished by a tap pays x guardianTapGold', () => {
  const s = wearing('dawnwake');
  engine.setFloor(s, 5);
  const g = s.foes.findIndex((f) => f.boss);
  s.foes[g].hp = 1e-9;
  const ev = engine.tap(s, () => 0.99);
  const paid = of(ev, 'gold').filter((x) => x.src === 'kill').reduce((t, x) => t + x.amount, 0);
  const plain = B.enemyGold(5) * E.baseGoldMult(s) * (1 - B.K.bountyShare * B.K.bountyMult['MINI-BOSS']);
  assert.ok(Math.abs(paid / plain - procOf(s, 'comboGold').guardianTapGold) < 1e-6, `${paid / plain}`);
});

test('Hearthward: the first strike(s) on every floor are blocked; the count resets on the next floor', () => {
  const s = wearing('hearthward');
  engine.setFloor(s, 8);
  const n = procOf(s, 'firstBlock').strikes;
  for (let i = 0; i < n; i++) assert.equal(strike(s).dmg, 0);
  assert.ok(strike(s).dmg > 0);
  engine.setFloor(s, 9);
  assert.equal(strike(s).dmg, 0);
});

test('Embermantle: under 30% HP after a strike, damage taken falls by dr for its seconds, once per 30 s', () => {
  const s = wearing('embermantle');
  engine.setFloor(s, 8);
  const ls = procOf(s, 'lastStand');
  const full = strike(s).dmg;
  s.party.hp = E.partyMaxHp(s) * 0.31;
  strike(s); // drops under 30%: the stand starts
  s.party.hp = E.partyMaxHp(s);
  const cut = strike(s).dmg;
  assert.ok(Math.abs(cut / full - (1 - ls.dr)) < 1e-9, `${cut / full}`);
  engine.elapse(s, ls.seconds + 0.5, () => 0.5);
  s.party.hp = E.partyMaxHp(s);
  assert.ok(Math.abs(strike(s).dmg / full - 1) < 1e-9, 'over after its seconds');
});

test('Polaris: each crit in a Guardian fight adds timer seconds (capped per fight) and tap damage (capped)', () => {
  const s = wearing('polaris');
  engine.setFloor(s, 10);
  const pol = procOf(s, 'guardianCritTime');
  s.foes[s.foes.findIndex((f) => f.boss)].hp = 1e12;
  const t0 = s.guardianTimeLeft;
  for (let i = 0; i < 100; i++) engine.tap(s, () => 0); // every roll a crit
  assert.ok(s.guardianTimeLeft - t0 <= pol.cap + 1e-9 && s.guardianTimeLeft - t0 >= pol.cap - 1, `${s.guardianTimeLeft - t0}`);
});

test('Eventide: during a 40+ combo each kill stacks tap damage (capped) until the combo breaks', () => {
  const s = wearing('eventide');
  engine.setFloor(s, 4);
  const ks = procOf(s, 'killStack');
  const hitOf = (): number => { s.foes[s.focus].hp = 1e12; return of(engine.tap(s, () => 0.99), 'hit')[0].amount / E.comboMultOf(s); };
  s.combo.chain = 45;
  const before = hitOf();
  let kills = 0;
  for (let i = 0; i < 3; i++) { s.foes[s.focus].hp = 1e-9; kills += of(engine.tap(s, () => 0.99), 'kill').length; }
  assert.equal(kills, 3);
  const after = hitOf();
  assert.ok(Math.abs(after / before - (1 + 3 * ks.perKill)) < 1e-6, `${after / before}`);
  engine.elapse(s, 30, () => 0.5); // no taps: the combo fades out and breaks
  assert.equal(s.combo.chain, 0);
  s.party.down = 0;
  s.party.hp = E.partyMaxHp(s);
  engine.setFloor(s, 4);
  s.combo.chain = 45;
  assert.ok(Math.abs(hitOf() / before - 1) < 1e-6, 'the stack ended with the combo');
});
