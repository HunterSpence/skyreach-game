/** Pets (design §2): animals only, buff and auto-attack maths, leveling and evolution, treats, skills, eggs, Vesper = v0.1's
 *  dragon numbers. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gainXp, grantEgg, grantTreats, rosterAct, rosterMods } from '../../src/core/allies';
import { baseBuff, baseShare, buffValue, damageShare, feedPet, petCombat, petSkill, setPet } from '../../src/core/pets';
import { DRAGON_TO_PET_LEVEL, PETS, PET_IDS, petXpToNext } from '../../src/core/pets-data';
import type { PetId } from '../../src/core/pets-data';
import { newPet, newRoster } from '../../src/core/roster-codec';
import type { RosterCtx, RosterState } from '../../src/core/roster-codec';
import { K } from '../../src/core/balance';

const ctx: RosterCtx = { bestFloor: 50, boss: false, day: 0, gold: 0, goldPerMin: 0 };
const close = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const withPet = (id: PetId, level = 1): RosterState => {
  const r = newRoster();
  Object.assign(r.pets[id], { owned: true, hatch: 0, level });
  r.pet = id;
  return r;
};

test('animals only: 11 pets, each a named animal (no humanoids), a distinct buff and attack name; Vesper is the Legendary', () => {
  const animals = new Set(['Dragon', 'Hawk', 'Fox', 'Lynx', 'Owl', 'Boar', 'Whale', 'Goat', 'Wolf', 'Ram', 'Butterflies']);
  assert.equal(PET_IDS.length, 11);
  for (const p of PET_IDS) assert.ok(animals.has(PETS[p].animal), `${p}: ${PETS[p].animal}`);
  assert.equal(new Set(PET_IDS.map((p) => PETS[p].buff.key)).size, 11, 'every pet buffs a different thing');
  assert.deepEqual(PET_IDS.filter((p) => PETS[p].rarity === 4), ['vesper']);
  for (const p of PET_IDS) assert.equal(PETS[p].tiers.length, 3);
});
test('buff maths: linear 1 -> 30, Bond +8% per rank, talent factor; literal values', () => {
  close(baseBuff(PETS.emberfox, 1), 0.05);
  close(baseBuff(PETS.emberfox, 30), 0.2);
  close(baseBuff(PETS.emberfox, 15.5), 0.125);
  const p = { ...newPet(), owned: true, level: 30, skills: [3, 0, 0, 0] as [number, number, number, number] };
  close(buffValue('emberfox', p), 0.2 * 1.24);
  close(buffValue('emberfox', p, 1.5), 0.2 * 1.24 * 1.5);
  const m = rosterMods(withPet('emberfox', 30));
  close(m.gold, 1.2);
  const owl = rosterMods(withPet('moonowl', 30));
  assert.deepEqual(owl.pet!.extra, { t: 'nightGuard', ms: 12 }, 'the owl buffs Guard windows at Night only (an extra, not a patch)');
  assert.equal(owl.guardWindowMs, 0);
  close(rosterMods(withPet('ironboar', 1)).hp, 1.06);
  close(rosterMods(withPet('frostlynx', 30)).strikeEvery, 1.12);
});
test('attack maths: share 1 -> 30, Fang +6%/rank, Signature speeds timers 10%/rank and tap pets 1 tap/rank (min 2)', () => {
  const hawk = { ...newPet(), owned: true, level: 1 };
  assert.deepEqual(petCombat('stormhawk', hawk), { id: 'stormhawk', trigger: 'taps', every: 8, share: 0.04, guardianMult: 1, type: 'storm', phase: null, extra: { t: 'petCrit' } });
  const h30 = { ...hawk, level: 30, skills: [0, 2, 0, 3] as [number, number, number, number] };
  const c = petCombat('stormhawk', h30);
  close(c.share, 0.18 * 1.12, 1e-4);
  assert.equal(c.every, 5);
  const fox = petCombat('emberfox', { ...hawk, level: 30, skills: [0, 0, 3, 3] });
  close(fox.every, 1.75);
  assert.deepEqual(fox.extra, { t: 'petGold', chance: 0.08, mult: 3 }, 'Instinct +20%/rank: 5% x 1.6');
  assert.equal(petCombat('cliffgoat', { ...hawk, level: 30, skills: [0, 0, 0, 3] }, 0.6).every, 3);
});
test('Vesper keeps v0.1\'s breath: her share at each mapped level equals dragonPower, x2.4 on Guardians, every 3 s', () => {
  DRAGON_TO_PET_LEVEL.forEach((lv, i) => close(baseShare(PETS.vesper, lv), K.dragonPower[i], 1e-12));
  assert.equal(PETS.vesper.guardianMult, K.dragonGuardianMult);
  assert.equal(PETS.vesper.every, K.dragonBreathEvery);
  assert.equal(PETS.vesper.hatch, K.dragonHatchKills);
  assert.deepEqual([DRAGON_TO_PET_LEVEL[K.dragonStageAt.drake - 1], DRAGON_TO_PET_LEVEL[K.dragonStageAt.skyDragon - 1]], [10, 20], 'drake and sky dragon = the evolutions');
});
test('charge model: over any rhythm the pet deals p / (1 + p) of all damage', () => {
  for (const [p, every] of [[0.05, 3], [0.2, 1.3], [0.11, 0.7]]) {
    let team = 0, pet = 0, charge = 0, t = 0, next = every;
    for (let i = 0; i < 20000; i++) {
      const dt = 0.05 + (i % 7) * 0.01; // an uneven frame rhythm
      const d = 100 * dt * (1 + (i % 13) / 13); // uneven team damage
      team += d; charge += d; t += dt;
      if (t >= next) { pet += p * charge; charge = 0; next += every; }
    }
    close(pet / (team + pet), damageShare(p), 2e-3);
  }
  close(damageShare(0.25), 0.2);
  close(damageShare(0.1, 2), 0.2 / 1.2);
});
test('leveling: 162.5 x L XP per level (PETS order 106: 2.5x the old 65 x L), events on level and evolution at 10 and 20, capped at 30', () => {
  assert.equal(petXpToNext(1), 163);
  assert.equal(petXpToNext(2), 325);
  const r = withPet('mistwolf');
  const to10 = Array.from({ length: 9 }, (_, i) => petXpToNext(i + 1)).reduce((a, b) => a + b, 0);
  const ev = gainXp(r, Array.from({ length: to10 }, () => ({ t: 'kill' as const, floor: 10 })));
  assert.equal(r.pets.mistwolf.level, 10);
  assert.ok(ev.some((e) => e.t === 'petEvolve' && e.tier === 1));
  gainXp(r, Array.from({ length: 300000 }, () => ({ t: 'kill' as const, floor: 10 })));
  assert.equal(r.pets.mistwolf.level, 30);
  assert.equal(r.pets.mistwolf.xp, 0);
  const idle = newRoster();
  Object.assign(idle.pets.emberfox, { owned: true, hatch: 0 });
  gainXp(idle, [{ t: 'kill', floor: 10 }]);
  assert.equal(idle.pets.emberfox.xp, 0, 'only the active pet earns XP');
});
test('treats: 150 XP each, consumed exactly; refused for eggs, unowned, an empty bag and a grown pet', () => {
  const r = withPet('glasswing');
  assert.equal(feedPet(r, 'glasswing', 1).error, 'No treats');
  grantTreats(r, 5);
  const ok = feedPet(r, 'glasswing', 2);
  assert.ok(ok.ok);
  assert.equal(r.treats, 3);
  assert.deepEqual([r.pets.glasswing.level, r.pets.glasswing.xp], [2, 300 - 163]);
  assert.equal(feedPet(r, 'stormhawk', 1).error, 'Not hatched');
  r.pets.glasswing.level = 30;
  assert.equal(feedPet(r, 'glasswing', 1).error, 'Fully grown');
  assert.equal(rosterAct(r, { t: 'feed', pet: 'glasswing', n: 1 }, ctx).ok, false);
});
test('skills: unlock at 1/5/10/20, floor(level/3) points, 3 ranks each', () => {
  const r = withPet('thunderram', 4);
  assert.equal(petSkill(r, 'thunderram', 1).error, 'Unlocks at level 5');
  assert.ok(petSkill(r, 'thunderram', 0).ok);
  assert.equal(petSkill(r, 'thunderram', 0).error, 'No skill points');
  r.pets.thunderram.level = 30;
  assert.ok(petSkill(r, 'thunderram', 0).ok && petSkill(r, 'thunderram', 0).ok);
  assert.equal(petSkill(r, 'thunderram', 0).error, 'Maxed');
  for (let i = 0; i < 7; i++) petSkill(r, 'thunderram', 1 + (i % 3));
  assert.equal(r.pets.thunderram.skills.reduce((a, b) => a + b), 10);
  assert.equal(petSkill(r, 'thunderram', 3).error, 'No skill points');
});
test('eggs: hatch after their battles (fails count), the first hatchling becomes active; duplicates become treats', () => {
  const r = newRoster();
  grantEgg(r, 'cliffgoat');
  assert.equal(setPet(r, 'cliffgoat').error, 'Still an egg');
  gainXp(r, Array.from({ length: 14 }, (_, i) => (i % 2 ? { t: 'fail' as const } : { t: 'kill' as const, floor: 3 })));
  assert.equal(r.pets.cliffgoat.hatch, 1);
  const ev = gainXp(r, [{ t: 'kill', floor: 3 }]);
  assert.deepEqual(ev.filter((e) => e.t === 'petHatch' || e.t === 'petActive').map((e) => e.t), ['petHatch', 'petActive']);
  assert.equal(r.pet, 'cliffgoat');
  assert.deepEqual(grantEgg(r, 'cliffgoat'), [{ t: 'treats', n: 3 }]);
  grantEgg(r, 'whalecalf');
  gainXp(r, Array.from({ length: 15 }, () => ({ t: 'kill' as const, floor: 3 })));
  assert.equal(r.pet, 'cliffgoat', 'a later hatch does not replace the active pet');
  assert.ok(setPet(r, 'whalecalf').ok);
  assert.equal(r.run.petIn, PETS.whalecalf.every);
  assert.equal(setPet(r, 'whalecalf').error, 'Already with you');
  assert.equal(setPet(r, 'vesper').error, 'Not found yet');
});
