/** STATS slice (Hunter order 87): attribute allocation, caps, respec cost, save round-trip and the stat sheet's maths.
 *  The sheet must read the engine's own pipeline: every row's value is checked against the engine (and its view), and the
 *  per-source parts must telescope exactly to value - base. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import * as A from '../../src/core/attributes';
import { SHEET_UNITS } from '../../src/core/statsheet';
import { welcome } from '../../src/core/gear';
import { CLASS_IDS } from '../../src/core/api';
import type { GameEvent, GameState } from '../../src/core/api';
import { pair, vesper } from './v3-helpers';

const fresh = (cls: GameState['climberClass'] = 'breaker'): GameState => { const s = engine.newGame(); engine.pickClass(s, cls); return s; };
const lvl = (s: GameState, n: number): GameState => { s.roster.hero.level = n; return s; };
/** A geared-up mid-game state: allies, Vesper, the welcome gear (enchanted, a gem, a 2-piece set), an atlas node, Sparks, a sky phase. */
function rich(): GameState {
  const s = fresh();
  pair(s, 'brann', 'corin');
  vesper(s, 6, 500);
  s.crew.brann = 120; s.crew.corin = 80; s.climberLevel = 150;
  E.gearAct(s, (g, ctx, r) => welcome(g, ctx, r), E.rng(3));
  const eq = Object.values(s.gear.equipped).filter((x): x is number => x !== null);
  assert.ok(eq.length >= 2, 'the welcome gift equips two items');
  const items = eq.map((id) => s.gear.items.find((i) => i.id === id)!);
  items[0].plus = 6;
  if (items[0].sockets.length) items[0].sockets[0] = ['ruby', 2];
  for (const it of items) it.set = 'tempest';
  s.sparks = 12;
  s.atlas.path = ['tempest1'];
  engine.setSky(s, Date.UTC(2026, 10, 14, 13), 'UTC');
  lvl(s, 12);
  engine.allocAttr(s, 'str', 10);
  engine.allocAttr(s, 'con', 5);
  E.modsChanged();
  return s;
}
const close = (a: number, b: number, what: string, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b)), `${what}: ${a} vs ${b}`);

test('allocation: 5 points at Lv 1, +3 per hero level; never more than free; unknown ids and n < 1 refused', () => {
  const s = fresh();
  assert.equal(A.attrEarned(1), 5);
  assert.equal(A.attrEarned(10), 32);
  assert.equal(engine.view(s).attrPoints, 5);
  const ev = engine.allocAttr(s, 'str', 3);
  assert.deepEqual(ev, [{ t: 'attrs', what: 'alloc', attr: 'str', n: 3, cost: 0 }] satisfies GameEvent[]);
  assert.equal(engine.allocAttr(s, 'agi', 99)[0]?.t === 'attrs' && (engine.view(s).attrPoints), 0, 'the over-ask spends only what is free');
  assert.equal(s.attrs!.pts.agi, 2);
  assert.deepEqual(engine.allocAttr(s, 'con', 1), [], 'no points left');
  lvl(s, 2);
  assert.deepEqual(engine.allocAttr(s, 'nope' as A.AttrId, 1), []);
  assert.deepEqual(engine.allocAttr(s, 'con', 0), []);
  assert.deepEqual(engine.allocAttr(s, 'con', Number.NaN), []);
  assert.equal(engine.allocAttr(s, 'con', 3).length, 1);
  assert.equal(engine.view(s).attrPoints, 0);
});

test('effects: points raise the engine numbers they name (STR taps, AGI crit, CON HP, INT power, SPI regen, LCK gold)', () => {
  const s = lvl(fresh(), 30);
  const before = { tap: E.tapDamage(s, false), crit: E.critChance(s), hp: E.partyMaxHp(s), pow: E.abilityMult(s, 'overdrive'), regen: E.regenShare(s), gold: E.baseGoldMult(s), luck: E.luckyChance(s), heal: E.healPower(s), dr: E.damageReduction(s), cd: E.abilityCooldown(s, 'overdrive') };
  for (const a of A.ATTR_IDS) engine.allocAttr(s, a, 14);
  assert.ok(E.tapDamage(s, false) > before.tap);
  assert.ok(E.critChance(s) > before.crit);
  assert.ok(E.partyMaxHp(s) > before.hp);
  assert.ok(E.damageReduction(s) > before.dr);
  assert.ok(E.abilityMult(s, 'overdrive') > before.pow);
  assert.ok(E.abilityCooldown(s, 'overdrive') < before.cd);
  assert.ok(E.regenShare(s) > before.regen);
  assert.ok(E.healPower(s) > before.heal);
  assert.ok(E.baseGoldMult(s) > before.gold, 'LCK touches gold find (order 86: gold ties into everything)');
  assert.ok(E.luckyChance(s) > before.luck);
});

test('diminishing returns: each point is worth less than the one before; effects stay under their asymptotes', () => {
  let prev = Infinity;
  for (const v of [10, 40, 80, 160, 320, 640]) {
    const per = (A.dim(v + 1) - A.dim(v));
    assert.ok(per < prev && per > 0, `marginal at ${v}`);
    prev = per;
  }
  const m = A.heroAttrMods({ str: 1e6, agi: 1e6, con: 1e6, int: 1e6, spi: 1e6, lck: 1e6 });
  assert.ok(m.tap < 1 + A.HERO_PER.str.tap * A.ATTR_KNEE + 1e-9);
  assert.ok(m.crit <= 0.15 && m.dr <= 0.1 && m.luck <= 0.1, 'crit, DR and luck adds stay small');
  assert.ok(m.cooldown >= 0.75, 'cooldowns never drop by more than a quarter from attributes');
});

test('classes: innate values are class-flavoured (30 each) and allies / pets grow by role', () => {
  for (const c of CLASS_IDS) assert.equal(A.ATTR_IDS.reduce((n, a) => n + A.CLASS_BASE[c][a], 0), 30);
  assert.equal(A.CLASS_BASE.breaker.str, Math.max(...Object.values(A.CLASS_BASE.breaker)));
  assert.equal(A.CLASS_BASE.stormcaller.int, Math.max(...Object.values(A.CLASS_BASE.stormcaller)));
  assert.ok(A.CLASS_BASE.captain.con + A.CLASS_BASE.captain.spi >= 15);
  assert.ok(A.CLASS_BASE.seeker.agi + A.CLASS_BASE.seeker.lck >= 15);
  const tank = A.allyAttrs('hale', 10), healer = A.allyAttrs('corin', 10), mage = A.allyAttrs('kesh', 10);
  assert.ok(tank.con > tank.agi && healer.spi > healer.str && mage.int > mage.str);
  assert.ok(A.allyAttrs('brann', 15).str > A.allyAttrs('brann', 2).str);
  assert.ok(A.allyAttrMult('brann', 15).dps > A.allyAttrMult('brann', 2).dps);
  assert.ok(A.petAttrMult('whalecalf', 20).heal > A.petAttrMult('whalecalf', 1).heal);
  // innate values are the unit's base: rank 1 / pet level 1 / no points = exactly x1 (a fresh game plays as before this slice)
  assert.deepEqual(A.allyAttrMult('hale', 1), { dps: 1, hp: 1, heal: 1 });
  assert.deepEqual(A.petAttrMult('whalecalf', 1), { heal: 1 });
  assert.deepEqual(A.heroAttrMods(A.newAttrs().pts), { ...A.NEUTRAL_ATTR_MODS });
});

test('respec: first reset free, then minutes of current income (min 500 gold); refused when broke or nothing spent', () => {
  const s = lvl(fresh(), 5);
  assert.deepEqual(engine.resetAttrs(s), [], 'nothing spent');
  engine.allocAttr(s, 'str', 6);
  s.gold = 0;
  assert.deepEqual(engine.resetAttrs(s), [{ t: 'attrs', what: 'reset', n: 6, cost: 0 }]);
  assert.equal(engine.view(s).attrPoints, 17);
  engine.allocAttr(s, 'agi', 4);
  const cost = E.attrRespecCost(s);
  assert.equal(engine.sheet(s, 'hero').points!.resetCost, cost, 'the sheet shows the engine\'s price');
  assert.ok(cost >= A.ATTR_RESPEC.min);
  assert.deepEqual(engine.resetAttrs(s), [], 'not enough gold');
  assert.equal(s.attrs!.pts.agi, 4);
  s.gold = cost + 7;
  assert.deepEqual(engine.resetAttrs(s)[0], { t: 'attrs', what: 'reset', n: 4, cost });
  assert.equal(s.gold, 7);
  assert.equal(s.attrs!.respecs, 2);
});

test('save: attrs round-trip; an older v3 body without attrs imports with none spent; garbage repairs; an over-spend trims', () => {
  const s = lvl(fresh(), 4);
  engine.allocAttr(s, 'lck', 7);
  const back = engine.importSave(engine.exportSave(s));
  assert.ok(back.ok);
  assert.deepEqual(back.ok && back.state.attrs, s.attrs);
  const old = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
  delete old.attrs;
  const r1 = engine.importSave(engine.exportSave(old as unknown as GameState));
  assert.ok(r1.ok, r1.ok ? '' : r1.error);
  assert.deepEqual(r1.ok && r1.state.attrs, A.newAttrs());
  assert.equal(r1.ok && engine.view(r1.state).attrPoints, A.attrEarned(4));
  const bad = { ...JSON.parse(JSON.stringify(s)), attrs: { pts: { str: -3, agi: 'x', con: 1e9, junk: 4 }, respecs: Number.NaN } };
  const r2 = engine.importSave(engine.exportSave(bad as GameState));
  assert.ok(r2.ok);
  assert.ok(r2.ok && A.attrSpent(r2.state.attrs!) <= A.attrEarned(4), 'trimmed to what Lv 4 earned');
  assert.ok(r2.ok && r2.state.attrs!.pts.str === 0 && r2.state.attrs!.respecs === 0);
  // a v0.1 body still migrates (no attrs field anywhere on the way)
  const v1 = engine.newGame();
  assert.ok(engine.importSave(engine.exportSave(v1)).ok);
});

test('sheet: every row value IS the engine\'s number (view cross-check) and the parts telescope to value - base', () => {
  const s = rich();
  const v = engine.view(s);
  for (const u of SHEET_UNITS) {
    const sh = engine.sheet(s, u);
    assert.ok(sh.available, `${u} available`);
    for (const r of sh.rows) {
      const sum = r.parts.reduce((t, p) => t + p.delta, 0);
      close(sum, r.bonus, `${u}.${r.id} parts`, 1e-7);
      close(r.kind === 'rel' ? r.base * (1 + r.bonus) : r.base + r.bonus, r.value, `${u}.${r.id} base+bonus`);
    }
  }
  const hero = engine.sheet(s, 'hero');
  const row = (id: string) => hero.rows.find((r) => r.id === id)!;
  close(row('tap').value, v.tapDamage, 'tap = view.tapDamage');
  close(row('crit').value, v.critChance, 'crit = view.critChance');
  close(row('hp').value, v.party.maxHp, 'HP = view.party.maxHp');
  close(row('regen').value, v.party.regen, 'regen = view.party.regen');
  close(row('cooldown').value, v.abilities.overdrive.cooldownTotal, 'cooldown = view');
  const a1 = engine.sheet(s, 'ally1');
  close(a1.rows.find((r) => r.id === 'dps')!.value, v.allies.find((x) => x.id === 'brann')!.dps, 'ally DPS = view.allies[].dps');
  close(a1.rows.find((r) => r.id === 'hp')!.value, v.allies.find((x) => x.id === 'brann')!.maxHp, 'ally HP = view');
  const pet = engine.sheet(s, 'pet');
  close(pet.rows.find((r) => r.id === 'power')!.value, v.dragon!.power, 'pet power = view.dragon.power');
  // sources show up where they were put
  const names = new Set(row('tap').parts.map((p) => p.id));
  for (const id of ['attributes', 'gear', 'sparks'] as const) assert.ok(names.has(id), `tap has a ${id} part (${[...names]})`);
  assert.ok(row('hp').parts.some((p) => p.id === 'attributes'), 'CON points show on Max HP');
  assert.ok(row('tap').bonus > 0 && row('tap').base > 0);
  assert.ok(a1.rows.find((r) => r.id === 'dps')!.parts.length > 0);
  assert.ok(engine.sheet(s, 'ally2').rows.some((r) => r.id === 'heal'), 'Corin shows healing');
});

test('sheet: allocating a point moves only the attributes part; the sheet never mutates the state', () => {
  const s = rich();
  const snap = JSON.stringify(s);
  const t0 = engine.sheet(s, 'hero');
  assert.equal(JSON.stringify(s), snap, 'sheet() is read-only');
  const tap0 = t0.rows.find((r) => r.id === 'tap')!;
  lvl(s, 13);
  engine.allocAttr(s, 'str', 3);
  const tap1 = engine.sheet(s, 'hero').rows.find((r) => r.id === 'tap')!;
  close(tap1.base, tap0.base, 'base unchanged');
  assert.ok(tap1.bonus > tap0.bonus);
  const part = (r: typeof tap0, id: string) => r.parts.find((p) => p.id === id)?.delta ?? 0;
  assert.ok(part(tap1, 'attributes') > part(tap0, 'attributes'));
  const h = engine.sheet(s, 'hero');
  assert.equal(h.attrs.find((a) => a.id === 'str')!.bonus, 13);
  assert.equal(h.attrs.find((a) => a.id === 'str')!.base, A.CLASS_BASE.breaker.str);
  assert.equal(h.points!.free, A.attrEarned(13) - 18);
});

test('sheet: empty ally slot and no pet are reported, never thrown', () => {
  const s = fresh();
  s.roster.active = ['brann', null];
  assert.equal(engine.sheet(s, 'ally2').available, false);
  assert.equal(engine.sheet(s, 'pet').available, false);
  assert.equal(engine.sheet(s, 'ally1').available, true);
  const h = engine.sheet(s, 'hero');
  assert.equal(h.rows.length, 12);
  assert.equal(h.attrs.length, 6);
});

test('engine: the lucky-kill chance = the Boon chance + LCK points (0 with neither: no extra rng draw)', () => {
  const s = lvl(fresh('seeker'), 3);
  assert.equal(E.luckyChance(s), 0);
  s.boons = ['luckyFind'];
  E.modsChanged();
  assert.equal(E.luckyChance(s), B.BOON.luckyFind.chance);
  engine.allocAttr(s, 'lck', 11);
  assert.ok(E.luckyChance(s) > B.BOON.luckyFind.chance);
});
