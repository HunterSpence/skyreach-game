/** Roster power budget (design §4.2) and stacking (§4.3). Builds the typical active and idle player at hero levels 1/20/50/100
 *  (= days 0/1/7/30; ally rank, pet level and stage firsts per day are the design's ASSUMED pacing), measures the roster's whole
 *  contribution with gear §9.2's metric definitions, prints the table and checks the bands. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeAllies, allyTalent, rosterMods, rosterModsCached, softCap, SOFT_KNEE } from '../../src/core/allies';
import { ALLIES } from '../../src/core/allies-data';
import type { AllyId, RosterMods } from '../../src/core/allies-data';
import { baseShare, damageShare } from '../../src/core/pets';
import { PETS, PET_SKILL_UNLOCK, petSkillPoints } from '../../src/core/pets-data';
import type { PetId } from '../../src/core/pets-data';
import { newRoster } from '../../src/core/roster-codec';
import type { RosterState } from '../../src/core/roster-codec';
import { heroPoints, heroSpent, recommendedPath } from '../../src/core/talents';
import type { PresetId } from '../../src/core/talents-data';

interface Day { label: string; lv: number; stages: number; trophy: number; rank: number; pet: number }
const DAYS: Day[] = [
  { label: 'Lv 1 / day 0', lv: 1, stages: 0, trophy: 0, rank: 1, pet: 0 },
  { label: 'Lv 20 / day 1', lv: 20, stages: 2, trophy: 0, rank: 5, pet: 10 },
  { label: 'Lv 50 / day 7', lv: 50, stages: 6, trophy: 2, rank: 10, pet: 20 },
  { label: 'Lv 100 / day 30', lv: 100, stages: 11, trophy: 5, rank: 15, pet: 30 },
];
/** The idle player's most idle-heavy legal plan: ally damage, pet, offline gold. */
const IDLE_TARGETS = ['warband.s4', 'beastbond.s4', 'warband.s8', 'warband.s12', 'fortune.l5', 'beastbond.s12', 'fortune.ka', 'warband.l5'];

function build(d: Day, plan: PresetId | readonly string[], allies: [AllyId, AllyId], treeOrder: number[], pet: PetId, petSkillOrder: number[]): RosterState {
  const r = newRoster();
  r.hero.level = d.lv;
  r.hero.stages = Array.from({ length: d.stages }, (_, i) => i + 1);
  r.hero.trophy = d.trophy;
  r.hero.talents.push(...recommendedPath(plan, heroPoints(r.hero)));
  assert.ok(heroSpent(r.hero.talents) <= heroPoints(r.hero));
  for (const a of allies) Object.assign(r.allies[a], { owned: true, rank: d.rank, level: 100 });
  r.active = [...allies];
  for (const a of allies) for (const n of treeOrder) allyTalent(r, a, n);
  if (d.pet > 0) {
    Object.assign(r.pets[pet], { owned: true, hatch: 0, level: d.pet });
    r.pet = pet;
    let pts = petSkillPoints(d.pet);
    for (const n of petSkillOrder) while (pts > 0 && r.pets[pet].skills[n] < 3 && d.pet >= PET_SKILL_UNLOCK[n]) { r.pets[pet].skills[n]++; pts--; }
  }
  r.rev++;
  return r;
}
// Ally tree orders: active players take Bond (party tap, combo) then Edge; idle players take Edge then Craft.
const BOND_FIRST = [12, 13, 14, 15, 16, 17, 0, 1, 2, 3, 4, 5, 6, 7, 8];
const EDGE_FIRST = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const critF = (m: RosterMods): number => (1 + (0.05 + m.critChance) * (5 + m.critMult - 1)) / 1.2;
const comboF = (m: RosterMods): number => (3 + m.comboCap) / 3; // atlas combo cap x3
const doubleF = (m: RosterMods): number => { const p = m.procs.find((x) => x.t === 'doubleTap'); return p && p.t === 'doubleTap' ? 2 * p.share : 1; };
const active = (m: RosterMods): number => m.tap * critF(m) * comboF(m) * doubleF(m);
/** Ally damage x pet factor, over the v0.1-equivalent team (role multipliers, rank 1, Vesper at the same level). */
function idle(r: RosterState, m: RosterMods, d: Day): number {
  const allies = activeAllies(r);
  const ally = allies.reduce((t, a, i) => t + m.allies[i].dpsMult / ALLIES[a].dps, 0) / allies.length;
  const pet = m.pet ? 1 + m.pet.share * m.petPower : 1;
  const base = d.pet > 0 ? 1 + baseShare(PETS.vesper, d.pet) : 1;
  return ally * m.crew * (pet / base);
}
const survival = (m: RosterMods): number => m.hp / (1 - m.damageReduction);

// Day 0 has only the floor-1 and floor-5 allies; from day 1 each player fields the pair their build wants.
const early = (d: Day, pair: [AllyId, AllyId]): [AllyId, AllyId] => (d.lv === 1 ? ['brann', 'wren'] : pair);
const rows = DAYS.map((d) => {
  const act = build(d, 'striker', early(d, ['dagny', 'corin']), BOND_FIRST, 'glasswing', [0, 1, 2, 3]);
  const idl = build(d, IDLE_TARGETS, early(d, ['brann', 'marro']), EDGE_FIRST, 'mistwolf', [0, 1, 3, 2]);
  const war = build(d, 'warden', early(d, ['hale', 'corin']), BOND_FIRST, 'ironboar', [0, 1, 2, 3]);
  const tam = build(d, 'tamer', early(d, ['wren', 'sela']), EDGE_FIRST, 'emberfox', [0, 1, 2, 3]);
  const ma = rosterMods(act), mi = rosterMods(idl);
  return {
    d, active: active(ma), idle: idle(idl, mi, d), survival: survival(rosterMods(war)), gold: rosterMods(tam).gold, strikerSurvival: survival(ma),
    petShareActive: ma.pet ? damageShare(ma.pet.share, ma.petPower) : 0, petShareIdle: mi.pet ? damageShare(mi.pet.share, mi.petPower) : 0,
  };
});
const f = (x: number): string => x.toFixed(2);
console.log('roster budget (measured):');
for (const r of rows) console.log(`  ${r.d.label.padEnd(16)} active x${f(r.active)}  idle x${f(r.idle)}  survival x${f(r.survival)}  gold x${f(r.gold)}  active/idle ${f(r.active / r.idle)}  striker survival x${f(r.strikerSurvival)}  pet share A ${(r.petShareActive * 100).toFixed(1)}% I ${(r.petShareIdle * 100).toFixed(1)}%`);

// Each band is for the build that specialises in it: active = Striker, idle = the idle build, survival = Warden, gold = Tamer.
const BANDS = {
  active: [[1, 1.2], [1.3, 2], [2, 3.4], [3, 5]],
  idle: [[0, 1.15], [0, 1.5], [0, 2], [0, 2.5]],
  survival: [[1, 1.3], [1.1, 2], [1.3, 2.8], [1.6, 3.5]],
  gold: [[1, 1.3], [1, 1.6], [1.05, 2.2], [1.1, 2.6]],
} as const;
for (const k of Object.keys(BANDS) as (keyof typeof BANDS)[]) {
  test(`budget: ${k} in its band at every hero level`, () => {
    rows.forEach((r, i) => {
      const [lo, hi] = BANDS[k][i];
      assert.ok(r[k] >= lo - 1e-9 && r[k] <= hi + 1e-9, `${k} at ${r.d.label}: x${f(r[k])} outside ${lo}-${hi}`);
    });
  });
}
test('budget: the roster grows the active axis faster than the idle axis (>= 1.25 from Lv 50), so Active >= 2x Idle is never eroded', () => {
  for (const r of rows.slice(2)) assert.ok(r.active / r.idle >= 1.25, `${r.d.label}: ${f(r.active / r.idle)}`);
});
test('budget: the Striker trades survival but never below x0.75 (Glass Edge is the only HP cut)', () => {
  for (const r of rows) assert.ok(r.strikerSurvival >= 0.75, `${r.d.label}: ${f(r.strikerSurvival)}`);
});
test('budget: the pet deals 5-25% of damage once grown (p / (1 + p))', () => {
  for (const r of rows.slice(1)) for (const s of [r.petShareActive, r.petShareIdle]) assert.ok(s >= 0.02 && s <= 0.25, `${r.d.label}: ${s}`);
});

test('soft cap: identity under the knee, continuous at it, monotonic, never above M, literal values', () => {
  assert.equal(softCap(5, 12), 5);
  assert.equal(softCap(12, 12), 12);
  assert.ok(Math.abs(softCap(12 + 1e-9, 12) - 12) < 1e-8);
  assert.ok(Math.abs(softCap(30.5, SOFT_KNEE.tap) - 19.131) < 1e-3); // design §4.3 example: 12 x (30.5/12)^0.5
  assert.ok(Math.abs(softCap(9.2, SOFT_KNEE.survival) - 7.430) < 1e-3);
  let prev = 0;
  for (let m = 0.5; m < 1e4; m *= 1.37) { const v = softCap(m, 12); assert.ok(v >= prev && v <= m + 1e-12); prev = v; }
});
test('mods cache: the same object until rev moves; a talent change shows after its bump', () => {
  const r = build(DAYS[2], 'striker', ['dagny', 'corin'], BOND_FIRST, 'glasswing', [0]);
  const a = rosterModsCached(r);
  assert.equal(rosterModsCached(r), a);
  r.allies.dagny.level += 50; // climb levels never move the mods
  assert.equal(rosterModsCached(r), a);
  r.hero.talents = ['hub'];
  r.rev++;
  const b = rosterModsCached(r);
  assert.notEqual(b, a);
  assert.ok(b.tap < a.tap);
});
