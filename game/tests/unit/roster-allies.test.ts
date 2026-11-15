/** Allies (design §1): the 2-ally cap, swap rules, the shared gold curve (parity with v0.1's 5-crew envelope), unlocks, the
 *  summon and forge hooks, duos, answers, ally talent trees, respec, the team snapshot. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeAllies, allyCost, allyRespec, allyTalent, buyAlly, checkUnlocks, forgeUnlock, gainXp, reforgeRoster, rosterAct, rosterMods, rosterSummon, swap,
  teamSnapshot,
} from '../../src/core/allies';
import { ALLIES, ALLY_CAPSTONE, ALLY_IDS, ALLY_TREE_SIZE, DUOS, SUMMON_ALLIES, allyTags, duoOf } from '../../src/core/allies-data';
import type { AllyId } from '../../src/core/allies-data';
import { PET_IDS, petTags } from '../../src/core/pets-data';
import { V01_CREW_COST, V01_CREW_UNLOCK, allyDps, newRoster } from '../../src/core/roster-codec';
import type { RosterCtx, RosterState } from '../../src/core/roster-codec';
import { K, UNIT } from '../../src/core/balance';
import { rng } from '../../src/core/engine';

const ctx = (over: Partial<RosterCtx> = {}): RosterCtx => ({ bestFloor: 50, boss: false, day: 0, gold: 0, goldPerMin: 0, ...over });
const own = (r: RosterState, ...ids: AllyId[]): RosterState => { for (const a of ids) r.allies[a].owned = true; return r; };

test('the five v0.1 crew are five of the twelve, names kept; every ally has a distinct weapon and role text', () => {
  assert.equal(ALLY_IDS.length, 12);
  assert.deepEqual(['brann', 'wren', 'lumen', 'kesh', 'astra'].map((a) => ALLIES[a as AllyId].name), [UNIT.brann.name, UNIT.wren.name, UNIT.lumen.name, UNIT.kesh.name, UNIT.astra.name]);
  assert.equal(new Set(ALLY_IDS.map((a) => ALLIES[a].weapon)).size, 12);
  for (const a of ALLY_IDS) assert.ok(ALLIES[a].signature.text(1).length > 10 && ALLIES[a].capstone.name);
  assert.deepEqual(V01_CREW_COST, K.crewCost, 'migration constants = v0.1 balance');
  assert.deepEqual(V01_CREW_UNLOCK, K.crewUnlock);
});
test('2-ally cap: two slots, slot B needs a second ally, never empty, swapping the two slots', () => {
  const r = newRoster();
  assert.deepEqual(r.active, ['brann', null]);
  assert.equal(swap(r, 1, 'brann', ctx()).error, 'Recruit a second ally first');
  own(r, 'wren', 'hale', 'corin');
  assert.ok(swap(r, 1, 'wren', ctx()).ok);
  assert.ok(swap(r, 1, 'hale', ctx()).ok);
  assert.deepEqual(r.active, ['brann', 'hale']);
  assert.equal(r.active.filter(Boolean).length, 2, 'never a third');
  assert.ok(swap(r, 0, 'hale', ctx()).ok, 'putting slot B into slot A swaps them');
  assert.deepEqual(r.active, ['hale', 'brann']);
  assert.ok(swap(r, 0, null, ctx()).ok);
  assert.deepEqual(r.active, ['brann', null], 'an empty slot A pulls slot B forward');
  assert.equal(swap(r, 0, null, ctx()).error, 'Keep at least one ally');
  assert.equal(swap(r, 1, 'sela', ctx()).error, 'Recruited yet'.replace('Recruited', 'Not recruited'));
});
test('swaps: refused during a boss fight; inactive allies keep their climb level, rank and talents', () => {
  const r = own(newRoster(), 'wren', 'marro');
  swap(r, 1, 'wren', ctx());
  Object.assign(r.allies.wren, { level: 88, rank: 6, tal: 0b11 });
  assert.equal(swap(r, 1, 'marro', ctx({ boss: true })).error, 'Not during a boss fight');
  assert.equal(rosterAct(r, { t: 'swap', slot: 1, ally: 'marro' }, ctx({ boss: true })).ok, false);
  assert.ok(swap(r, 1, 'marro', ctx()).ok);
  assert.deepEqual(r.allies.wren, { owned: true, level: 88, rank: 6, xp: 0, tal: 0b11 });
  const fresh = own(newRoster(), 'hale');
  fresh.allies.brann.level = 0;
  swap(fresh, 0, 'hale', ctx());
  assert.equal(fresh.allies.hale.level, 1, 'a climb never has zero ally DPS: a lone fresh ally steps in at Lv 1');
});
test('gold curve literals: cost 10 x 1.07^L; DPS 4 x L x 2^floor(L/25) x 1.75 per breakthrough', () => {
  assert.equal(allyCost(0), 10);
  assert.ok(Math.abs(allyCost(1) - 10.7) < 1e-9);
  assert.ok(Math.abs(allyCost(0, 2) - 20.7) < 1e-9);
  assert.equal(allyDps(0), 0);
  assert.equal(allyDps(1), 4);
  assert.equal(allyDps(25), 200);
  assert.ok(Math.abs(allyDps(75) - 4 * 75 * 8 * 1.75) < 1e-9);
  assert.ok(Math.abs(allyDps(110) - 4 * 110 * 16 * 1.75 ** 2) < 1e-6);
  const r = newRoster();
  const b = buyAlly(r, 'brann', 1000, 'max');
  assert.ok(b.levels > 0 && b.cost <= 1000 && allyCost(r.allies.brann.level) > 1000 - b.cost, 'max buys every affordable level');
  assert.equal(buyAlly(r, 'sela', 1e9, 5).levels, 0, 'not owned');
  assert.equal(buyAlly(r, 'brann', 1, 1).levels, 0, 'not affordable');
});
test('gold curve parity: two allies at equal gold track v0.1\'s best 5-crew DPS (geometric mean 0.85-1.15, pointwise 0.45-1.65)', () => {
  const greedy = (units: [number, number][], dps: (i: number, L: number) => number, G: number): number => {
    const lv = units.map(() => 0);
    let spent = 0;
    for (;;) {
      let best = -1, bv = -1;
      for (let i = 0; i < units.length; i++) {
        const c = units[i][1] * 1.07 ** lv[i];
        if (spent + c > G) continue;
        const v = (dps(i, lv[i] + 1) - dps(i, lv[i]) + 1e-300) / c;
        if (v > bv) { bv = v; best = i; }
      }
      if (best < 0) break;
      spent += units[best][1] * 1.07 ** lv[best];
      lv[best]++;
    }
    return units.reduce((t, _, i) => t + dps(i, lv[i]), 0);
  };
  const crew = K.crewDps.map((d, i) => [d, K.crewCost[i]] as [number, number]);
  const ratios: number[] = [];
  for (let e = 2; e <= 100; e += e < 20 ? 1 : 10) {
    const G = 10 ** e;
    const old = greedy(crew, (i, L) => crew[i][0] * L * 2 ** Math.floor(L / 25), G);
    const two = greedy([[4, 10], [4, 10]], (_, L) => allyDps(L), G);
    ratios.push(two / old);
  }
  const geo = Math.exp(ratios.reduce((a, b) => a + Math.log(b), 0) / ratios.length);
  console.log(`ally curve parity (2 allies / v0.1 5 crew): min ${Math.min(...ratios).toFixed(2)} max ${Math.max(...ratios).toFixed(2)} geometric mean ${geo.toFixed(3)}`);
  assert.ok(geo >= 0.85 && geo <= 1.15, `geometric mean ${geo}`);
  // Two units' x2 milestones land in step (five crew staggered theirs), so single gold points swing; the pet and talents sit on top.
  for (const x of ratios) assert.ok(x >= 0.45 && x <= 1.65, `ratio ${x}`);
});
test('reforge: every climb level resets; the first active ally restarts at Lv 1; ranks and talents stay', () => {
  const r = own(newRoster(), 'hale');
  swap(r, 0, 'hale', ctx());
  Object.assign(r.allies.hale, { level: 300, rank: 9, tal: 1 });
  r.allies.brann.level = 200;
  reforgeRoster(r);
  assert.equal(r.allies.hale.level, 1);
  assert.equal(r.allies.brann.level, 0);
  assert.equal(r.allies.hale.rank, 9);
  assert.equal(r.allies.hale.tal, 1);
});
test('unlocks: floors, stage bosses and trophies recruit; a new ally fills an empty slot B', () => {
  const r = newRoster();
  const ev = checkUnlocks(r, { bestFloor: 5 });
  assert.deepEqual(ev, [{ t: 'allyUnlock', id: 'wren', src: 'floor' }, { t: 'swap', slot: 1, id: 'wren' }]);
  assert.deepEqual(r.active, ['brann', 'wren']);
  gainXp(r, [{ t: 'stageBoss', stage: 1 }]);
  const ev2 = checkUnlocks(r, { bestFloor: 12 });
  assert.deepEqual(ev2.filter((e) => e.t === 'allyUnlock').map((e) => e.t === 'allyUnlock' && e.id), ['lumen', 'hale']);
  assert.ok(r.pets.ironboar.owned && r.pets.ironboar.hatch > 0, 'the stage 1 boss also leaves the boar egg');
  checkUnlocks(r, { bestFloor: 12, trophies: ['guardPerfect25'] });
  assert.ok(r.allies.corin.owned);
  checkUnlocks(r, { bestFloor: 12, firstGuardian: true });
  assert.ok(r.pets.vesper.owned && r.pets.vesper.hatch === K.dragonHatchKills, 'Vesper\'s egg keeps the dragon\'s hatch battles (K.dragonHatchKills)');
});
test('hooks: summons give a fresh summonable ally (or ally XP), a pet egg (or treats); the forge recruits Dagny', () => {
  const r = newRoster();
  const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };
  assert.deepEqual(rosterSummon(r, 2, seq(0)), [], 'a Rare pull never gives roster rewards');
  const ev = rosterSummon(r, 4, seq(0.1, 0));
  assert.equal(ev[0].t, 'allyUnlock');
  const got = ev[0].t === 'allyUnlock' ? ev[0].id : null;
  assert.ok(got && ALLIES[got].sources.some((s) => s.t === 'summon'));
  const pet = rosterSummon(r, 4, seq(0.3, 0));
  assert.equal(pet[0].t, 'petUnlock');
  assert.deepEqual(rosterSummon(r, 4, seq(0.99)), [], 'past both odds: nothing');
  for (const a of ALLY_IDS) r.allies[a].owned = true;
  const dupe = rosterSummon(r, 4, seq(0.1, 0));
  assert.equal(dupe[0].t, 'allyXp');
  assert.deepEqual(forgeUnlock(newRoster(), 'runeGauntlets').map((e) => e.t), ['allyUnlock', 'swap']);
  const many = newRoster();
  const rr = rng(7);
  for (let i = 0; i < 2000; i++) rosterSummon(many, 3, rr);
  for (const a of SUMMON_ALLIES) assert.ok(many.allies[a].owned, `Epic pulls find ${a} over time`);
});
test('duos and answers: a pair gives its bonus only together; answers add per kind and cap at 60%', () => {
  assert.equal(DUOS.length, 8);
  for (const d of DUOS) assert.equal(duoOf(d.pair[1], d.pair[0])?.id, d.id);
  const r = own(newRoster(), 'hale', 'corin', 'wren', 'sela');
  swap(r, 0, 'hale', ctx()); swap(r, 1, 'corin', ctx());
  const m = rosterMods(r);
  assert.equal(m.duo?.id, 'wallSong');
  assert.ok(Math.abs(m.hp - 1.2) < 1e-12 && Math.abs(m.regen - 0.005) < 1e-12);
  assert.ok(Math.abs(m.answers.strike - 0.2) < 1e-12 && Math.abs(m.answers.venom - 0.4) < 1e-12 && m.answers.slam === 0);
  swap(r, 0, 'wren', ctx()); swap(r, 1, 'sela', ctx());
  const c = rosterMods(r);
  assert.equal(c.duo?.id, 'crossfire');
  assert.ok(Math.abs(c.answers.volley - 0.6) < 1e-12, '30% + 30% = the cap');
  assert.ok(Math.abs(c.critChance - 0.03) < 1e-12);
  assert.ok(Math.abs(c.allies[0].dpsMult - 1.1) < 1e-12, 'Wren 1.0 x (1 + 0.1 duo)');
  swap(r, 1, 'hale', ctx());
  assert.equal(rosterMods(r).duo, null);
});
test('ally tree: points = rank; a node needs the one above it; the capstone needs 12 points; respec free to rank 3', () => {
  const r = newRoster();
  const a = r.allies.brann;
  assert.ok(allyTalent(r, 'brann', 0).ok);
  assert.equal(allyTalent(r, 'brann', 6).error, 'No points: rank up this ally');
  a.rank = 15;
  assert.equal(allyTalent(r, 'brann', 2).error, 'Learn the node above first');
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) assert.ok(allyTalent(r, 'brann', n).ok, `node ${n}`);
  assert.equal(allyTalent(r, 'brann', ALLY_CAPSTONE).error, 'Needs 12 points in this tree');
  assert.ok(allyTalent(r, 'brann', 11).ok);
  assert.ok(allyTalent(r, 'brann', ALLY_CAPSTONE).ok);
  assert.ok(allyTalent(r, 'brann', 12).ok && allyTalent(r, 'brann', 13).ok);
  assert.equal(allyTalent(r, 'brann', 14).error, 'No points: rank up this ally', '15 of 19 nodes at the top rank');
  const m = rosterMods(r);
  assert.ok(Math.abs(m.allies[0].sigPower - (1 + 0.1 * 5 + 0.25 + 0.5)) < 1e-12, 'Craft branch + capstone');
  assert.equal(ALLY_TREE_SIZE, 19);
  assert.equal(allyRespec(r, 'brann', ctx({ gold: 100, goldPerMin: 100 })).error, 'Not enough gold');
  const paid = allyRespec(r, 'brann', ctx({ gold: 1e4, goldPerMin: 100 }));
  assert.equal(paid.gold, 1000);
  assert.equal(r.allies.brann.tal, 0);
  r.allies.brann.rank = 3;
  allyTalent(r, 'brann', 0);
  assert.equal(allyRespec(r, 'brann', ctx()).gold, undefined, 'free while rank <= 3');
});
test('XP: active allies and pet rank up from fights; inactive allies do not', () => {
  const r = own(newRoster(), 'wren', 'kesh');
  swap(r, 1, 'wren', ctx());
  const ev = gainXp(r, Array.from({ length: 250 }, () => ({ t: 'kill' as const, floor: 30 })));
  assert.equal(r.allies.brann.rank, 2);
  assert.equal(r.allies.wren.rank, 2);
  assert.equal(r.allies.kesh.rank, 1);
  assert.ok(ev.some((e) => e.t === 'allyRank') && ev.some((e) => e.t === 'heroLevel'));
});
test('Vanguard: slot B closes, slot A deals x2.2 and has x1.6 HP', () => {
  const r = own(newRoster(), 'wren');
  swap(r, 1, 'wren', ctx());
  Object.assign(r.hero, { level: 100, stages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] });
  const base = rosterMods(r).allies[0];
  rosterAct(r, { t: 'hero', nodes: ['warband.s1', 'warband.s2', 'warband.s3', 'warband.s4', 'warband.l1', 'warband.l2', 'warband.l3', 'warband.l4', 'warband.l5', 'warband.l6', 'warband.l7', 'warband.l8', 'warband.l9', 'warband.ka'] }, ctx());
  assert.deepEqual(activeAllies(r), ['brann']);
  const m = rosterMods(r);
  assert.equal(m.allies.length, 1);
  assert.ok(Math.abs(m.allies[0].dpsMult / base.dpsMult - 2.2) < 1e-9);
  assert.ok(m.procs.some((p) => p.t === 'solo'));
});
test('team snapshot and tags: stable lowercase ids, every ally and pet tagged, every pet a beast', () => {
  const r = own(newRoster(), 'hale');
  swap(r, 1, 'hale', ctx());
  assert.deepEqual(teamSnapshot({ climberClass: 'breaker', roster: r }), { classId: 'breaker', allies: ['brann', 'hale'], pet: '' });
  Object.assign(r.pets.emberfox, { owned: true, hatch: 0 });
  r.pet = 'emberfox';
  assert.deepEqual(teamSnapshot({ climberClass: 'seeker', roster: r }, { route: 'gilded', setId: 'gilded' }),
    { classId: 'seeker', allies: ['brann', 'hale'], pet: 'emberfox', route: 'gilded', setId: 'gilded' });
  for (const id of [...ALLY_IDS, ...PET_IDS]) assert.match(id, /^[a-z][a-z0-9-]*$/);
  for (const a of ALLY_IDS) assert.ok(allyTags(a).length >= 1 && !allyTags(a).includes('beast'));
  for (const p of PET_IDS) assert.ok(petTags(p).includes('beast'));
  assert.deepEqual(allyTags('hale'), ['tank', 'melee']);
  assert.deepEqual(allyTags('nope'), []);
});
