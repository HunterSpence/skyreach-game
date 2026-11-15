/** Unit tests for classes (G3c), the tap share (G3h) and the dragon pet (G3g). Expected values are hand-written literals
 *  worked out from the balance.ts numbers by hand; a test never recomputes them through the balance helpers. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as E from '../../src/core/engine';
import { fnv1a32 } from '../../src/core/codec';
import { CLASS_IDS } from '../../src/core/api';
import type { ClassId, GameState } from '../../src/core/api';
import * as B from '../../src/core/balance';
import { ALLIES } from '../../src/core/allies-data';
import { vesper } from './v3-helpers';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
const close = (a: number, b: number, tol = 1e-12, msg = '') => assert.ok(rel(a, b) <= tol, `${msg} ${a} vs ${b}`);
const as = (cls: ClassId): GameState => {
  const s = engine.newGame();
  assert.deepEqual(engine.pickClass(s, cls), [{ t: 'classPick', id: cls }]);
  return s;
};
/** v0.3: the dragon at level d is Vesper, the active pet, at the mapped pet level (v3-helpers). */
const hatched = (s: GameState, level: number): GameState => vesper(s, level);

test('class literals: Breaker crits, Captain crew, Seeker gold + offline, Stormcaller cooldowns + early Gold Rush', () => {
  const b = engine.view(as('breaker'));
  close(b.critChance, 0.1); // 5% + 5% (v0.2: was +10%; crits now multiply combo taps)
  close(E.critMult(as('breaker')), 6); // x5 + 1 (v0.2: was +2)
  const c = as('captain');
  close(engine.view(c).crewDps, 4 * ALLIES.brann.dps * 1.04); // brann Lv 1: 4 x his Bruiser role 1.1 (v0.3) x 1.04
  close(engine.view(c).units.find((u) => u.id === 'brann')!.cost, 10.272); // 10 x 0.96 x 1.07
  const sk = as('seeker');
  assert.equal(engine.view(sk).offlineCapHours, 12); // 8 h + 4 h
  sk.floor = 1;
  sk.enemyHp = 1e-9; // the next hit kills the floor-1 minion: its HP share of the floor's gold x 1.1 (v0.2: was 1.15)
  const before = sk.gold;
  const foe = sk.foes[0];
  sk.crew.brann = 0;
  sk.climberLevel = 0;
  engine.tap(sk, () => 0.99); // no crit
  // v0.3: a round floor's gold splits by HP; the kill pays it less the Floor Bounty share (paid at the clear: clear-picks.test.ts)
  close(sk.gold - before, ((B.floorGold(1) * foe.max) / B.floorHp(1)) * 1.1 * (1 - B.K.bountyShare * B.K.bountyMult.ROUND));
  const st = engine.view(as('stormcaller'));
  close(st.abilities.overdrive.cooldownTotal, 39); // 60 x 0.65 (v0.2: was 0.6)
  close(st.abilities.skyfall.cooldownTotal, 29.25); // 45 x 0.65
  assert.equal(st.abilities.goldRush.unlockFloor, 10); // was 20
  assert.equal(engine.view(as('breaker')).abilities.goldRush.unlockFloor, 20);
});

test('Seeker offline: 70% of the crew gold rate instead of 50% (same state, same time)', () => {
  const a = as('breaker'), b = as('seeker');
  const ga = engine.offlineEarnings(a, 7200).gold, gb = engine.offlineEarnings(b, 7200).gold;
  close(gb / ga, 1.54, 1e-9); // gold x1.1 and rate 0.7 vs 0.5 = 1.54 (v0.2: gold was x1.15)
});

test('G3h / G10.2 tap share: 2.6% of crew DPS at Climber Lv 0, +0.1% per level, capped at 5% (v0.2; was 0.2%/level to 8.5%)', () => {
  const s = as('captain'); // no tap modifiers
  s.crew.brann = 0;
  s.climberLevel = 10;
  close(engine.view(s).tapDamage, 11); // (1 + 10) and no crew
  s.crew.brann = 10; // 4 x 10 x 1.1 (Brann's role, v0.3) x 1.04 = 45.76 DPS
  close(engine.view(s).tapDamage, 12.64736); // 11 + 0.036 x 45.76
  s.climberLevel = 0;
  close(engine.view(s).tapDamage, 2.18976); // 1 + 0.026 x 45.76: taps carry crew power from the first tap
  s.climberLevel = 100; // 101 x 2^4 = 1616, share capped at 0.05
  close(engine.view(s).tapDamage, 1618.288); // 1616 + 0.05 x 45.76
});

test('the pick is free, only while pending; a Reforge re-opens it; modifiers never stack across climbs', () => {
  const s = engine.newGame();
  assert.equal(s.classPending, true);
  assert.equal(s.climberClass, CLASS_IDS[0]);
  engine.grant(s, 123);
  engine.pickClass(s, 'captain');
  assert.equal(s.gold, 123);
  assert.equal(s.embers, 0);
  assert.deepEqual(engine.pickClass(s, 'seeker'), [], 'no second pick in the same climb');
  assert.deepEqual(engine.pickClass({ ...engine.newGame() }, 'nope' as ClassId), [], 'unknown id');
  engine.setFloor(s, 26);
  engine.reforge(s);
  assert.equal(s.classPending, true);
  assert.equal(s.climberClass, 'captain', 'the old class stays until the re-pick');
  engine.pickClass(s, 'breaker');
  const fresh = as('breaker');
  fresh.sparks = s.sparks;
  close(engine.view(s).crewDps, engine.view(fresh).crewDps, 0, 'no Captain bonus left over');
  assert.equal(engine.view(s).climberClass.name, 'Breaker');
});

test('picking Stormcaller past floor 10 unlocks Gold Rush at once (with its unlock event)', () => {
  const s = engine.newGame();
  engine.setFloor(s, 12);
  const ev = engine.pickClass(s, 'stormcaller');
  assert.deepEqual(ev, [{ t: 'classPick', id: 'stormcaller' }, { t: 'unlock', what: 'ability', id: 'goldRush' }]);
  assert.equal(engine.view(s).abilities.goldRush.unlocked, true);
});

test('view: 4 classes, each a name and a one-line effect; the active class is named', () => {
  const v = engine.view(engine.newGame());
  assert.deepEqual(v.classes.map((c) => c.id), ['breaker', 'captain', 'seeker', 'stormcaller']);
  assert.deepEqual(v.classes.map((c) => c.name), ['Breaker', 'Captain', 'Seeker', 'Stormcaller']);
  for (const c of v.classes) assert.ok(c.text.length > 10 && !c.text.includes('\n'), c.text);
  assert.equal(v.classes[0].text, '+5% crit chance, and crits hit x6 instead of x5');
  assert.equal(v.climberClass.id, 'breaker');
  assert.equal(v.classPending, true);
});

test('Vesper (v0.3: the dragon is a roster pet): an egg from the first Guardian kill, hatching after K.dragonHatchKills battles', () => {
  const s = as('captain');
  assert.equal(engine.view(s).dragon, null);
  engine.setFloor(s, 5);
  s.enemyHp = 1e-9;
  engine.tap(s, () => 0.99);
  // v0.3 (Hunter 85): the first Guardian kill opens the pet pick (after the floor-5 partner pick); Vesper is option 0
  assert.equal(engine.pick(s, 'partner', 'wren')[0]?.t, 'pick');
  assert.equal(s.pick?.id, 'firstPet');
  const ev = engine.pick(s, 'firstPet', 'vesper');
  assert.ok(ev.some((e) => e.t === 'roster' && e.e.t === 'petUnlock' && e.e.id === 'vesper' && e.e.egg));
  assert.ok(s.roster.pets.vesper.owned && s.roster.pets.vesper.hatch === B.K.dragonHatchKills, 'the egg waits for every battle');
  assert.equal(engine.view(s).dragon!.stage, 'egg');
  assert.equal(engine.view(s).dragon!.text, `Hatches after ${B.K.dragonHatchKills} more battles`);
  for (let i = 0; i < B.K.dragonHatchKills - 1; i++) { // Guardian fails count as battles too
    engine.setFloor(s, 10);
    engine.failGuardian(s);
  }
  assert.equal(s.roster.pets.vesper.hatch, 1);
  engine.setFloor(s, 10);
  const hatch = engine.failGuardian(s);
  assert.ok(hatch.some((e) => e.t === 'roster' && e.e.t === 'petHatch' && e.e.id === 'vesper'));
  assert.equal(s.roster.pet, 'vesper', 'the first hatched pet goes active');
  const v = engine.view(s).dragon!;
  assert.deepEqual([v.stage, v.level], ['hatchling', 1]);
});

test('Vesper keeps the v0.1 dragon growth: Embers 1,1,2,2,3,3,4,4,5 lift her through the mapped levels (Drake at 4, Sky Dragon at 7)', () => {
  const s = hatched(as('breaker'), 1);
  s.embers = 25;
  const costs: number[] = [];
  const stages: string[] = [];
  for (;;) {
    const before = s.embers;
    const ev = engine.growDragon(s);
    if (!ev.length) break;
    costs.push(before - s.embers);
    stages.push(ev[0].t === 'dragon' ? ev[0].stage : '');
  }
  assert.deepEqual(costs, [1, 1, 2, 2, 3, 3, 4, 4, 5]);
  assert.deepEqual(stages, ['hatchling', 'hatchling', 'drake', 'drake', 'drake', 'skyDragon', 'skyDragon', 'skyDragon', 'skyDragon']);
  assert.equal(s.roster.pets.vesper.level, 30, 'dragon level 10 = pet level 30');
  assert.equal(E.vesperLevel(s), 10);
  assert.equal(s.embers, 0);
  const v = engine.view(s).dragon!;
  close(v.power, B.K.dragonPower[9]);
  assert.equal(v.nextCost, null);
  const s2 = hatched(as('breaker'), 1);
  assert.deepEqual(engine.growDragon(s2), [], 'no Embers: no growth');
  const v2 = engine.view(s2).dragon!;
  close(v2.power, B.K.dragonPower[0]);
  close(v2.nextPower!, B.K.dragonPower[1]); // the effect is shown before it is bought
  assert.equal(v2.nextCost, 1);
  assert.equal(v2.affordable, false);
});

test('breath: every 3 s, a share of the team damage since the last breath; x2.4 on a Guardian', () => {
  const s = hatched(as('breaker'), 1); // power 5%
  engine.setFloor(s, 6);
  const dps = E.crewDps(s);
  const hp0 = s.enemyHp;
  const ev = engine.elapse(s, 3, engine.rng(1)).events;
  const breaths = ev.filter((e) => e.t === 'breath');
  assert.equal(breaths.length, 1);
  assert.ok(ev.some((e) => e.t === 'petAttack'), 'v0.3: the contract event rides with it');
  close(breaths[0].t === 'breath' ? breaths[0].amount : 0, 0.05 * 3 * dps, 1e-9);
  close(hp0 - s.enemyHp, 3 * dps * 1.05, 1e-9);
  assert.equal(s.roster.run.charge, 0);
  const g = hatched(as('breaker'), 1);
  engine.setFloor(g, 15); // a Warden
  const g0 = g.enemyHp;
  engine.elapse(g, 3, engine.rng(1));
  const boss = E.rosterModsOf(g).bossDamage; // Vesper's own buff: + damage to Guardians
  close(g0 - g.enemyHp, (3 * dps + 0.05 * 3 * dps * B.K.dragonGuardianMult) * boss, 1e-9);
});

test('breath is partition-invariant: elapse(1.3) + elapse(1.75) = elapse(3.05), and taps feed the charge', () => {
  const mk = () => { const s = hatched(as('breaker'), 4); engine.setFloor(s, 6); s.crew.brann = 3; return s; };
  const a = mk(), b = mk();
  engine.elapse(a, 1.3, engine.rng(2));
  engine.elapse(a, 1.75, engine.rng(2));
  engine.elapse(b, 3.05, engine.rng(2));
  close(a.enemyHp, b.enemyHp, 1e-9);
  close(a.roster.run.petIn, b.roster.run.petIn, 1e-9);
  const t = hatched(as('captain'), 1);
  engine.setFloor(t, 6);
  t.crew.brann = 0;
  t.climberLevel = 9; // a tap deals 10 (no crew)
  engine.tap(t, () => 0.99);
  close(t.roster.run.charge, 10 * (1 + 2 / 15)); // the first tap of a combo hits x(1 + 2/15)
});

test('offline: the pet attacks for crew damage only (no taps away), so offline DPS is crew x (1 + power)', () => {
  const s = hatched(as('captain'), 10); // power 28%
  const plain = as('captain');
  const r1 = engine.offlineEarnings(s, 3600), r0 = engine.offlineEarnings(plain, 3600);
  assert.ok(r1.gold > r0.gold);
  close(r1.gold / r0.gold, 1 + B.K.dragonPower[9], 1e-9);
});

test('save migration: a v0.1 code without class or dragon fields imports with the first class, no pick pending, no pet', () => {
  const s = engine.newGame();
  const body = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
  for (const k of ['climberClass', 'classPending', 'combo', 'party', 'atlas', 'guardTip', 'foes', 'enc', 'focus', 'roster', 'gear', 'sky']) delete body[k];
  body.crew = { crew1: 1, crew2: 0, crew3: 0, crew4: 0, crew5: 0 }; // a real v0.1 body names the crew crew1..crew5
  body.v = 1;
  const b64 = btoa(JSON.stringify(body));
  const r = engine.importSave(`SKY1:${b64}:${fnv1a32(b64)}`);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  assert.equal(r.state.climberClass, 'breaker');
  assert.equal(r.state.classPending, false);
  assert.equal(r.state.roster.pet, null);
  assert.equal(r.state.roster.pets.vesper.owned, false);
  assert.equal(r.state.crew.brann, 1);
  const rt = engine.importSave(engine.exportSave(hatched(as('seeker'), 3)));
  assert.ok(rt.ok && rt.state.climberClass === 'seeker' && rt.state.roster.pet === 'vesper' && rt.state.roster.pets.vesper.level === 7, 'class and pet round-trip');
});

test('save validation rejects a bad class or dragon without throwing', () => {
  const bad = (patch: (b: Record<string, unknown>) => void) => {
    const body = JSON.parse(JSON.stringify(engine.newGame())) as Record<string, unknown>;
    patch(body);
    const b64 = btoa(JSON.stringify(body));
    return engine.importSave(`SKY1:${b64}:${fnv1a32(b64)}`);
  };
  assert.equal(bad((b) => { b.climberClass = 'wizard'; }).ok, false);
  assert.equal(bad((b) => { b.dragon = { egg: true, hatchKills: 0, level: 2, breathIn: 0, charge: 0 }; }).ok, false);
  assert.equal(bad((b) => { b.dragon = { egg: false, hatchKills: 0, level: 11, breathIn: 0, charge: 0 }; }).ok, false);
  assert.equal(bad((b) => { b.dragon = { egg: false, hatchKills: 0, level: 1, breathIn: 0 }; }).ok, false);
  assert.equal(bad((b) => { b.dragon = { egg: false, hatchKills: 0, level: 1, breathIn: 0, charge: Infinity }; }).ok, false);
  assert.equal(bad((b) => { b.classPending = 'yes'; }).ok, false);
});
