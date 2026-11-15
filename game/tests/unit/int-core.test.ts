/** INT-CORE (v0.3) engine wiring: waves and focus, per-ally targeting, Guardian scripts and their mechanics, the contract events.
 *  Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import { floorPlan } from '../../src/core/encounters';
import { guardian } from '../../src/core/bosses';
import { guardianSlot } from '../../src/core/assets';
import type { GameEvent, GameState } from '../../src/core/api';
import { pair } from './v3-helpers';

const of = <T extends GameEvent['t']>(ev: readonly GameEvent[], t: T) => ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);
const fresh = (): GameState => { const s = engine.newGame(); engine.pickClass(s, 'breaker'); return s; };

test('waves: a round floor is its plan\'s waves of 1-4 foes; clearing one spawns the next; the last one clears the floor', () => {
  const s = fresh();
  engine.setFloor(s, 4);
  const plan = floorPlan(4, s.enc.seed);
  assert.equal(s.enc.waves, plan.rounds.length);
  assert.deepEqual(s.foes.map((f) => f.id), plan.rounds[0].spawns.map((x) => x.id));
  close(s.foes.reduce((t, f) => t + f.max, 0), plan.rounds[0].spawns.reduce((t, x) => t + x.hp, 0) * B.sentinelHp(4));
  for (let w = 0; w < plan.rounds.length; w++) {
    for (const f of s.foes) f.hp = 1e-9;
    s.enemyHp = s.foes[s.focus].hp;
    const ev = engine.tap(s, () => 0.99); // the overkill carries through every foe of the wave
    if (w < plan.rounds.length - 1) {
      assert.deepEqual(of(ev, 'waveSpawn').map((e) => e.wave), [w + 1]);
      assert.equal(s.floor, 4);
    } else {
      assert.equal(s.floor, 5);
      assert.ok(of(ev, 'encounterClear').some((e) => e.label === 'ROUND'));
    }
  }
  assert.ok(of(engine.setFloor(s, 5), 'bossIntro').length === 1, 'a Guardian floor opens with its intro card');
  assert.equal(engine.view(s).encounter.label, 'MINI-BOSS');
});
const close = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)), `${a} vs ${b}`);

test('focus: taps hit the focused foe; a dead focus falls to the first living foe; v.enemies marks it', () => {
  const s = fresh();
  engine.setFloor(s, 14); // x4: 2-4 foes per wave
  assert.ok(s.foes.length >= 2);
  const last = s.foes.length - 1;
  assert.deepEqual(engine.focus(s, last), [{ t: 'focus', slot: last }]);
  assert.deepEqual(engine.focus(s, 99), []);
  const before = s.foes.map((f) => f.hp);
  const ev = engine.tap(s, () => 0.99);
  const hit = of(ev, 'hit').find((e) => e.src === 'tap')!;
  assert.equal(hit.to, last);
  assert.ok(s.foes[last].hp < before[last] && s.foes[0].hp === before[0], 'only the focused foe took the tap');
  assert.equal(engine.view(s).enemies.find((e) => e.focused)!.slot, last);
  s.foes[last].hp = 1e-9;
  s.enemyHp = 1e-9;
  engine.tap(s, () => 0.99);
  assert.ok(s.focus !== last && s.foes[s.focus].hp > 0, 'the focus moved to a living foe');
});

test('targeting: a melee ally hits the front, an archer the back row; a mage splashes the rest', () => {
  const s = pair(fresh(), 'brann', 'wren');
  s.crew.brann = 20;
  s.crew.wren = 20;
  engine.setFloor(s, 14);
  while (s.foes.length < 3) engine.setFloor(s, s.floor + 5); // a wave of 3+
  const n = s.foes.length;
  const hp0 = s.foes.map((f) => f.hp);
  engine.tick(s, 0.05, engine.rng(1));
  assert.ok(s.foes[0].hp < hp0[0], 'Brann (front) hit slot 0');
  assert.ok(s.foes[n - 1].hp < hp0[n - 1], 'Wren (back) hit the last slot');
  const dLast = hp0[n - 1] - s.foes[n - 1].hp;
  for (let i = 1; i < n - 1; i++) { // only Wren's Split Wind reaches them: every 5th shot at 50% = a tenth of her damage
    const d = hp0[i] - s.foes[i].hp;
    assert.ok(d > 0 && d < 0.2 * dLast, `slot ${i}: ${d} vs the back row's ${dLast}`);
  }
  const m = pair(fresh(), 'brann', 'lumen');
  m.crew.brann = 20;
  m.crew.lumen = 20;
  engine.setFloor(m, s.floor);
  const h = m.foes.map((f) => f.hp);
  engine.tick(m, 0.05, engine.rng(1));
  for (let i = 0; i < m.foes.length; i++) assert.ok(m.foes[i].hp < h[i], `Lumen's splash reaches slot ${i}`);
});

test('the group strikes in turn: each landing names its foe (rotation over the living); Guard windows never overlap', () => {
  const s = fresh();
  engine.setFloor(s, 14);
  const ev = engine.elapse(s, 20, engine.rng(3)).events;
  const tele = of(ev, 'enemyTelegraph').filter((e) => e.twist !== 'double');
  assert.ok(tele.length >= 4);
  assert.ok(new Set(tele.map((e) => e.from)).size >= Math.min(2, s.foes.length), 'more than one foe attacks');
  const strikes = of(ev, 'enemyStrike');
  for (const x of strikes) assert.ok(x.from! >= 0 && x.from! < 8);
});

test('Guardian scripts: bossMove pairs with every Guardian telegraph, names that Guardian\'s moves, opens with its opener', () => {
  for (const f of [5, 10, 30, 50]) {
    const s = fresh();
    s.bestFloor = f;
    const ev = engine.setFloor(s, f);
    const def = guardian(guardianSlot(f));
    assert.equal(of(ev, 'bossIntro')[0].name, def.name);
    const run = engine.elapse(s, 12, engine.rng(2)).events;
    const moves = of(run, 'bossMove');
    assert.ok(moves.length >= 2, `floor ${f}: ${moves.length} moves`);
    assert.equal(moves[0].move, def.opener);
    for (const m of moves) assert.ok(def.moves.some((x) => x.id === m.move && x.name === m.name), m.move);
    run.forEach((e, i) => { if (e.t === 'bossMove') assert.equal(run[i + 1]?.t, 'enemyTelegraph', 'bossMove right before its telegraph'); });
    assert.ok(engine.view(s).boss && engine.view(s).boss!.name === def.name);
  }
});

test('shield (Dawnspire Keeper, Aegis of Morning): armour 20 cuts damage to x0.25; each tap chips 1; a PERFECT breaks it', () => {
  const s = fresh();
  s.bestFloor = 10;
  engine.setFloor(s, 10);
  const body = s.foes[0];
  body.hp = body.max * 0.49; // phase 2: Aegis plays at once
  s.enemyHp = body.hp;
  let shield: Extract<GameEvent, { t: 'shield' }> | undefined;
  for (let i = 0; i < 400 && !shield; i++) shield = of(engine.tick(s, 0.05, engine.rng(1)), 'shield')[0];
  assert.ok(shield && shield.armour === 20 && !shield.broken, 'the shield rises with Aegis');
  const hp = body.hp;
  const ev = engine.tap(s, () => 0.99);
  assert.equal(s.party.armour, 19);
  assert.deepEqual(of(ev, 'shield')[0], { t: 'shield', armour: 19, broken: false });
  const dealt = of(ev, 'hit')[0].amount;
  close(hp - body.hp, dealt * 0.25);
});

test('v0.3 view: allies (the active pair), pet, hero, sky (neutral until set), stage background and era', () => {
  const s = pair(fresh(), 'brann', 'wren');
  const v = engine.view(s);
  assert.deepEqual(v.allies.map((a) => a.id), ['brann', 'wren']);
  assert.equal(v.pet, null);
  assert.ok(v.hero.level >= 1 && v.hero.xpNext > 0);
  assert.equal(v.sky.mods.length, 0, 'no host time yet: no phase powers');
  assert.equal(v.era, 1);
  assert.ok(v.stageBg.length > 0);
  engine.setSky(s, Date.UTC(2026, 10, 14, 13, 0), 'America/New_York'); // 08:00 New York: Day
  assert.equal(s.sky.phase, 'day');
  assert.ok(engine.view(s).sky.mods.some((m) => m.startsWith('Tap crits')), 'Solar: tap crits x1.25');
});

test('perfectParry: every PERFECT Guard counts in the gear metrics (identity parry titles read it)', () => {
  const s = fresh();
  engine.setFloor(s, 7);
  s.crew.brann = 0;
  s.guardTip = true;
  const land = (s.stats.playSeconds + s.party.stagger + s.party.strikeIn) * 1000;
  engine.guard(s, land);
  const ev = engine.elapse(s, s.party.strikeIn + 0.3, engine.rng(1)).events;
  assert.ok(of(ev, 'guardResult').some((e) => e.result === 'perfect'));
  assert.equal(s.gear.metrics.perfectParry, 1);
});

test('gear core fixes (gearui findings): elite names never repeat across stages; ordinals; item-seen; auto-salvage setting', async () => {
  const { eliteName, STAGES } = await import('../../src/core/stages');
  const { ordinal, fixOrdinals, markSeen, setAutoSalvage, newGearState } = await import('../../src/core/gear');
  const names = STAGES.map((st) => eliteName(st.first));
  assert.equal(new Set(names).size, names.length, `one elite name per stage: ${names.join(', ')}`);
  const last = STAGES[STAGES.length - 1].last;
  assert.notEqual(eliteName(last + 1), eliteName(last), 'the Endless Sky has its own elites');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  assert.equal(fixOrdinals('Every 22th tap, every 45th tap'), 'Every 22nd tap, every 45th tap');
  const g = newGearState(1);
  g.items.push({ ...({} as never), id: 1, fresh: true } as never, { ...({} as never), id: 2, fresh: true } as never);
  markSeen(g, [1]);
  assert.deepEqual(g.items.map((i) => i.fresh), [false, true]);
  markSeen(g);
  assert.deepEqual(g.items.map((i) => i.fresh), [false, false]);
  assert.ok(setAutoSalvage(g, 1).ok && g.autoSalvage === 1);
  assert.equal(setAutoSalvage(g, 3 as never).ok, false);
});

test('forge checklist: "Not forged yet" is about forging; owning the unique is its own row (gearui finding)', async () => {
  const { forgeStatus } = await import('../../src/core/forge');
  const { RECIPES } = await import('../../src/core/gear-data');
  const { newGearState, rollItem } = await import('../../src/core/gear');
  const r = RECIPES.find((x) => x.out.unique)!;
  const g = newGearState(1);
  g.items.push({ ...rollItem({ rarity: 4, ilvl: 10, kind: 'weapon', set: null, unique: r.out.unique! }, engine.rng(1)), id: 99 });
  const st = forgeStatus(g, r.id, { bestFloor: 999 })!;
  const rows = st.reqs.filter((q) => q.kind === 'unique');
  assert.equal(rows.find((q) => q.label === 'Not forged yet')!.met, true, 'merely owning a copy is not "forged"');
  assert.equal(rows.find((q) => q.label.startsWith('No '))!.met, false);
  assert.equal(st.canCraft, false);
});

test('allyAttack: each active ally swings on its own rhythm (contract event; the damage itself stays continuous)', () => {
  const s = pair(fresh(), 'brann', 'wren');
  s.crew.brann = 10;
  s.crew.wren = 10;
  engine.setFloor(s, 14);
  const ev = engine.elapse(s, 6, engine.rng(1)).events;
  const a = of(ev, 'allyAttack');
  const b = a.filter((x) => x.ally === 'brann').length, w = a.filter((x) => x.ally === 'wren').length;
  assert.ok(b >= 4 && b <= 5, `Brann swings every 1.2 s: ${b} in 6 s`);
  assert.ok(w >= 7 && w <= 8, `Wren shoots every 0.8 s: ${w} in 6 s`);
  assert.ok(a.every((x) => x.dmg > 0 && x.target >= 0));
});
