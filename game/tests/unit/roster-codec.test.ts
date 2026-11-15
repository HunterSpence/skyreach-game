/** Roster save (design §6): round trip, per-field repair, future versions, fuzz, and the v0.1 migration (crew levels gold-for-gold
 *  onto the shared curve, the dragon onto Vesper, hero level from lifetime stats). Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allyTalent, rosterMods, swap } from '../../src/core/allies';
import { ALLIES, ALLY_IDS } from '../../src/core/allies-data';
import { baseShare } from '../../src/core/pets';
import { PETS, PET_IDS } from '../../src/core/pets-data';
import {
  ALLY_MAX_LEVEL, V01_CREW_COST, allyDps, allyLevelsFor, decodeRoster, migrateFromV01, newRoster, spentOn, validateRoster,
} from '../../src/core/roster-codec';
import type { RosterState } from '../../src/core/roster-codec';
import { recommendedPath } from '../../src/core/talents';
import { engine } from '../../src/core/index';
import { rng } from '../../src/core/engine';
import { K } from '../../src/core/balance';

const json = (r: RosterState): unknown => JSON.parse(JSON.stringify(r));
function rich(): RosterState {
  const r = newRoster();
  for (const a of ['wren', 'hale', 'corin', 'sela'] as const) r.allies[a].owned = true;
  swap(r, 0, 'hale', { boss: false });
  swap(r, 1, 'corin', { boss: false });
  Object.assign(r.allies.hale, { level: 140, rank: 14, xp: 100 });
  for (const n of [0, 1, 2, 6, 7, 12, 13, 14]) allyTalent(r, 'hale', n);
  Object.assign(r.pets.vesper, { owned: true, hatch: 0, level: 22, xp: 40, skills: [3, 2, 1, 1] });
  Object.assign(r.pets.cliffgoat, { owned: true, hatch: 6 });
  r.pet = 'vesper';
  r.run = { petIn: 1.25, charge: 4.5e9 };
  r.treats = 12;
  Object.assign(r.hero, { level: 61, xp: 300, stages: [1, 2, 3, 4, 5], trophy: 3, respecDay: 40, respecs: 2 });
  r.hero.talents.push(...recommendedPath('warden', 60));
  r.rev = 17;
  return r;
}

test('round trip: a rich state decodes to itself with no notes; a fresh roster too', () => {
  for (const r of [newRoster(), rich()]) {
    const d = decodeRoster(json(r));
    assert.deepEqual(d.notes, []);
    assert.deepEqual(d.state, r);
    assert.deepEqual(validateRoster(r), []);
  }
});
test('repairs: each bad field is fixed alone with a note; nothing else is lost', () => {
  const base = rich();
  const cases: [string, (x: Record<string, any>) => void, (s: RosterState) => void][] = [
    ['ally level', (x) => { x.allies.hale.level = -3; }, (s) => assert.equal(s.allies.hale.level, 0)],
    ['ally rank', (x) => { x.allies.hale.rank = 99; }, (s) => assert.equal(s.allies.hale.rank, 1)],
    ['ally talents over rank', (x) => { x.allies.hale.tal = (1 << 18) - 1; }, (s) => assert.equal(s.allies.hale.tal, 0)],
    ['unowned active', (x) => { x.active = ['nix', 'corin']; }, (s) => assert.deepEqual(s.active, ['corin', null])],
    ['duplicate active', (x) => { x.active = ['hale', 'hale']; }, (s) => assert.deepEqual(s.active, ['hale', null])],
    ['pet level', (x) => { x.pets.vesper.level = 31; }, (s) => assert.equal(s.pets.vesper.level, 1)],
    ['pet skills', (x) => { x.pets.vesper.skills = [3, 3, 3, 3]; }, (s) => assert.deepEqual(s.pets.vesper.skills, [0, 0, 0, 0])],
    ['egg as active pet', (x) => { x.pet = 'cliffgoat'; }, (s) => assert.equal(s.pet, null)],
    ['hero talents orphan', (x) => { x.hero.talents.push('fortune.s9'); }, (s) => assert.deepEqual(s.hero.talents, ['hub'])],
    ['hero over budget', (x) => { x.hero.level = 2; x.hero.stages = []; x.hero.trophy = 0; }, (s) => assert.deepEqual(s.hero.talents, ['hub'])],
    ['treats', (x) => { x.treats = 'lots'; }, (s) => assert.equal(s.treats, 0)],
    ['unknown ally', (x) => { x.allies.zed = { owned: true }; }, (s) => assert.ok(!('zed' in s.allies))],
  ];
  for (const [name, mutate, check] of cases) {
    const x = json(base) as Record<string, any>;
    mutate(x);
    const d = decodeRoster(x);
    assert.ok(d.notes.length > 0, `${name}: a note`);
    check(d.state);
    assert.deepEqual(validateRoster(d.state), [], `${name}: the repaired state is valid`);
    assert.equal(d.state.treats === base.treats || name === 'treats', true);
  }
  assert.ok(decodeRoster('nope').notes[0].includes('not an object'));
  const fut = decodeRoster({ v: 2 });
  assert.equal(fut.future, true);
  assert.deepEqual(fut.state, newRoster());
});
test('fuzz: 3000 random mutations of a rich state never throw and always decode to a valid state', () => {
  const r = rng(42);
  const base = rich();
  const junk = [null, -1, 1e308, NaN, Infinity, 'x', true, [], {}, 3.5, 2 ** 40, ['hub'], { v: 1 }];
  const paths = (o: unknown, pre: string[] = []): string[][] =>
    o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => [[...pre, k], ...paths(v, [...pre, k])]) : [];
  const all = paths(json(base));
  for (let i = 0; i < 3000; i++) {
    const x = json(base) as Record<string, any>;
    for (let m = 0; m < 1 + Math.floor(r() * 3); m++) {
      const p = all[Math.floor(r() * all.length)];
      let o = x;
      for (const k of p.slice(0, -1)) o = o?.[k];
      if (o && typeof o === 'object') o[p[p.length - 1]] = r() < 0.15 ? undefined : junk[Math.floor(r() * junk.length)];
    }
    const d = decodeRoster(x);
    assert.deepEqual(validateRoster(d.state), [], `mutation ${i}`);
    assert.doesNotThrow(() => rosterMods(d.state));
    for (const k of ['tap', 'crew', 'hp', 'gold'] as const) assert.ok(Number.isFinite(rosterMods(d.state)[k]));
  }
});
test('v0.1 migration: crew levels buy the same gold on the shared curve; the two strongest go active', () => {
  const g = engine.newGame();
  Object.assign(g, { bestFloor: 34, crew: { crew1: 120, crew2: 95, crew3: 80, crew4: 60, crew5: 31 } });
  const r = migrateFromV01(g);
  assert.ok(['brann', 'wren', 'lumen', 'kesh', 'astra'].every((a) => r.allies[a as 'brann'].owned));
  for (const [i, a] of (['brann', 'wren', 'lumen', 'kesh', 'astra'] as const).entries()) {
    const from = i === 0 ? 1 : 0;
    const gold = spentOn(V01_CREW_COST[i], from, g.crew[`crew${i + 1}` as 'crew1']);
    const lv = r.allies[a].level;
    assert.ok(spentOn(10, from, lv) <= gold * (1 + 1e-12) && spentOn(10, from, lv + 1) > gold, `${a}: Lv ${lv} is the most that gold buys`);
  }
  const power = (a: (typeof ALLY_IDS)[number]) => allyDps(r.allies[a].level) * ALLIES[a].dps;
  const sorted = ALLY_IDS.filter((a) => r.allies[a].owned).sort((a, b) => power(b) - power(a));
  assert.deepEqual(r.active, [sorted[0], sorted[1]]);
  assert.ok(!r.allies.hale.owned, 'new allies come from their own sources, not from the migration');
  assert.equal(r.pet, null);
  assert.deepEqual(r.hero.stages, [1, 2, 3], 'stage bosses below best floor 34 count as beaten');
  assert.deepEqual(validateRoster(r), []);
  // The climb keeps its strength: two allies hold most of the five crew's DPS (pet and talents add on top).
  const oldDps = K.crewDps.reduce((t, d, i) => { const L = g.crew[`crew${i + 1}` as 'crew1']; return t + d * L * 2 ** Math.floor(L / 25); }, 0);
  const newDps = power(r.active[0]!) + power(r.active[1]!);
  console.log(`migration DPS: 5 crew ${oldDps.toExponential(3)} -> 2 allies ${newDps.toExponential(3)} (x${(newDps / oldDps).toFixed(2)})`);
  assert.ok(newDps / oldDps >= 0.4, 'the migrated climb keeps at least 40% of its crew DPS before the pet');
});
test('v0.1 migration: the dragon becomes Vesper (egg kept, level mapped, breath unchanged); hero level from lifetime stats', () => {
  const g = engine.newGame();
  g.dragon = { egg: false, hatchKills: 0, level: 4, breathIn: 1.5, charge: 777 };
  g.stats.kills = 5000;
  g.stats.guardianKills = 40;
  const r = migrateFromV01(g);
  assert.equal(r.pet, 'vesper');
  assert.equal(r.pets.vesper.level, 10);
  assert.equal(baseShare(PETS.vesper, r.pets.vesper.level), K.dragonPower[3]);
  assert.deepEqual(r.run, { petIn: 1.5, charge: 777 });
  assert.ok(r.hero.level > 1);
  assert.deepEqual(validateRoster(r), []);
  const egg = engine.newGame();
  egg.dragon = { egg: true, hatchKills: 10, level: 0, breathIn: 0, charge: 0 };
  const e = migrateFromV01(egg);
  assert.equal(e.pets.vesper.hatch, K.dragonHatchKills - 10, 'the egg keeps its 10 battles: the dragon\'s hatch count minus them');
  assert.equal(e.pet, null);
  const none = migrateFromV01(engine.newGame());
  assert.ok(!none.pets.vesper.owned);
  assert.deepEqual(none.active, ['brann', null]);
  assert.equal(none.allies.brann.level, 1);
  for (let d = 1; d <= 10; d++) {
    const x = engine.newGame();
    x.dragon = { egg: false, hatchKills: 0, level: d, breathIn: 3, charge: 0 };
    assert.equal(baseShare(PETS.vesper, migrateFromV01(x).pets.vesper.level), K.dragonPower[d - 1], `dragon level ${d}`);
  }
});
test('v0.1 migration never throws on junk and always validates; levels stay in bounds', () => {
  const r = rng(9);
  for (let i = 0; i < 500; i++) {
    const junk = (): unknown => [undefined, null, -5, 1e9, NaN, 'x', 3.7, 1e308][Math.floor(r() * 8)];
    const g = { crew: { crew1: junk(), crew2: junk(), crew5: junk() }, bestFloor: junk(), dragon: { egg: r() < 0.3, level: junk(), hatchKills: junk(), breathIn: junk(), charge: junk() }, stats: { kills: junk(), guardianKills: junk() } };
    const m = migrateFromV01(g as never);
    assert.deepEqual(validateRoster(m), [], `junk ${i}`);
    for (const a of ALLY_IDS) assert.ok(m.allies[a].level <= ALLY_MAX_LEVEL);
  }
  assert.equal(allyLevelsFor(0, 9), 0);
  assert.equal(allyLevelsFor(0, 10), 1);
  assert.ok(PET_IDS.length && PETS.vesper);
});
