/** Hero talent tree (design §3): graph validity, the point economy, allocation and keystone rules, paths, respec, hero XP pacing.
 *  Expected values are literals worked out by hand from the tables. Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rosterAct } from '../../src/core/allies';
import { newRoster } from '../../src/core/roster-codec';
import type { RosterCtx } from '../../src/core/roster-codec';
import {
  addHeroXp, allocHero, blockReason, heroFree, heroPatch, heroPoints, heroSpent, levelForXp, pathTo, recommendedPath, respecHero, talentNotes, xpToReach,
} from '../../src/core/talents';
import { BRANCHES, BRANCH_IDS, COST, HERO_XP, HUB_ID, MAX_KEYSTONES, PRESETS, PRESET_IDS, heroXpToNext, talentGraph } from '../../src/core/talents-data';

const g = talentGraph();
const ctx = (over: Partial<RosterCtx> = {}): RosterCtx => ({ bestFloor: 50, boss: false, day: 100, gold: 0, goldPerMin: 0, ...over });
const hero = (level: number, stages = 0, trophy = 0) => {
  const r = newRoster();
  Object.assign(r.hero, { level, stages: Array.from({ length: stages }, (_, i) => i + 1), trophy });
  return r;
};

test('graph: 150-220 nodes, unique ids, 6 branches of 32 + 6 bridges + the hub, kinds per branch', () => {
  assert.equal(g.nodes.length, 199);
  assert.ok(g.nodes.length >= 150 && g.nodes.length <= 220);
  assert.equal(new Set(g.nodes.map((n) => n.id)).size, g.nodes.length);
  assert.equal(g.nodes.filter((n) => n.kind === 'hub').length, 1);
  assert.equal(g.nodes.filter((n) => n.branch === 'bridge').length, 6);
  for (const b of BRANCH_IDS) {
    const ns = g.nodes.filter((n) => n.branch === b);
    assert.equal(ns.length, 32, b);
    assert.equal(ns.filter((n) => n.kind === 'keystone').length, 2, b);
    assert.equal(ns.filter((n) => n.kind === 'notable').length, 5, b);
  }
  for (const n of g.nodes) assert.ok(n.name && (n.kind === 'hub' || n.text.length > 3), `${n.id} has a name and an effect text`);
});
test('graph: connected from the hub, no orphan, keystones are leaves, edges valid and unique, nodes never overlap', () => {
  const seen = new Set([0]);
  const q = [0];
  while (q.length) for (const j of g.adj[q.pop()!]) if (!seen.has(j)) { seen.add(j); q.push(j); }
  assert.equal(seen.size, g.nodes.length, 'every node reachable from the hub');
  for (const n of g.nodes) assert.ok(g.adj[n.i].length >= 1, `${n.id} has an edge`);
  for (const n of g.nodes.filter((x) => x.kind === 'keystone')) assert.equal(g.adj[n.i].length, 1, `${n.id} is a leaf`);
  const keys = new Set<string>();
  for (const [a, b] of g.edges) {
    assert.ok(a !== b && g.nodes[a] && g.nodes[b]);
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    assert.ok(!keys.has(k), `duplicate edge ${k}`);
    keys.add(k);
  }
  let min = Infinity;
  for (const a of g.nodes) for (const b of g.nodes) if (a.i < b.i) min = Math.min(min, Math.hypot(a.x - b.x, a.y - b.y));
  assert.ok(min >= 50, `nodes at least 50 world units apart (min ${min})`); // the largest node is 56 px; keystones sit at leaf tips
});
test('points: (level - 1) + floor(level / 10) + stage firsts (1..11) + trophies (max 10); the whole tree is out of reach, a lane + a keystone is not (order 117)', () => {
  assert.equal(heroPoints(hero(1).hero), 0);
  assert.equal(heroPoints(hero(20).hero), 21);
  assert.equal(heroPoints(hero(50, 6, 2).hero), 49 + 5 + 6 + 2);
  assert.equal(heroPoints(hero(100, 11, 10).hero), 130);
  const r = hero(100, 11, 25);
  r.hero.stages.push(12, 13);
  assert.equal(heroPoints(r.hero), 130, 'stages past 11 and trophies past 10 pay nothing');
  const spendable = heroSpent(g.nodes.filter((n) => n.kind !== 'keystone').map((n) => n.id)) + MAX_KEYSTONES * COST.keystone;
  // by hand: 150 branch smalls + 6 bridges, 30 notables, 3 keystones (the hub is free)
  assert.equal(spendable, 156 * COST.small + 30 * COST.notable + MAX_KEYSTONES * COST.keystone);
  assert.equal(spendable, 417);
  assert.ok(spendable > 3 * 130, 'a maxed hero reaches under a third of the tree (130 of 417)');
  // what 130 does buy: spine s1-s4 (3 smalls + a notable) + left lane l1-l9 (8 smalls + a notable) + keystone ka = 33; s5-s12 (6 smalls + 2 notables) = 18
  const lane = pathTo(new Set([HUB_ID]), 'blade.ka')!;
  assert.equal(heroSpent(lane), 33);
  const trunk = pathTo(new Set([HUB_ID, ...lane]), 'blade.s12')!;
  assert.equal(heroSpent(trunk), 18);
  const max = hero(100, 11, 10);
  assert.ok(allocHero(max.hero, [...lane, ...trunk]).ok, 'a Lv 100 hero affords one trunk + lane + keystone (51 of 130)');
  assert.equal(heroFree(max.hero), 130 - 51);
  assert.ok(heroPoints(hero(20).hero) < heroSpent(lane), 'a Lv 20 hero cannot reach any keystone yet');
});
test('allocation: needs a learned neighbour, the points, and is atomic', () => {
  const r = hero(8); // 7 points; blade s1-s3 are small, s4 a notable, s5 small
  assert.equal(heroFree(r.hero), 7);
  assert.equal(allocHero(r.hero, ['blade.s2']).error, 'Not connected to your path');
  const ok = allocHero(r.hero, ['blade.s1', 'blade.s2', 'blade.s3']);
  assert.ok(ok.ok);
  assert.equal(ok.events.length, 3);
  assert.equal(heroFree(r.hero), 7 - 3 * COST.small);
  assert.equal(heroFree(r.hero), 1);
  const before = [...r.hero.talents];
  assert.equal(allocHero(r.hero, ['blade.s4', 'blade.s5']).error, `Needs ${COST.notable + COST.small} points`);
  assert.deepEqual(r.hero.talents, before, 'a refused path changes nothing');
  assert.equal(allocHero(r.hero, ['blade.s3']).error, 'Already learned');
});
test('keystones: the two of a branch exclude each other; at most 3 in all; never a waypoint', () => {
  const r = hero(100, 11, 10);
  for (const b of ['blade', 'gale', 'fortune']) {
    const p = pathTo(new Set(r.hero.talents), `${b}.ka`)!;
    assert.ok(allocHero(r.hero, p).ok, b);
  }
  const set = new Set(r.hero.talents);
  assert.equal(blockReason(set, 'blade.kb'), 'Excludes Glass Edge');
  assert.equal(pathTo(set, 'blade.kb'), null);
  const toFourth = pathTo(set, 'bulwark.s12')!;
  assert.ok(allocHero(r.hero, toFourth).ok);
  assert.equal(blockReason(new Set(r.hero.talents), 'bulwark.ka'), `At most ${MAX_KEYSTONES} keystones`);
  assert.deepEqual(talentNotes(r.hero.talents), []);
  assert.deepEqual(talentNotes([HUB_ID, 'blade.s1', 'blade.s2', 'blade.s3', 'blade.s4', 'blade.l1', 'blade.l2', 'blade.l3', 'blade.l4', 'blade.l5', 'blade.l6', 'blade.l7', 'blade.l8', 'blade.l9', 'blade.ka', 'blade.s5', 'blade.s6', 'blade.s7', 'blade.s8', 'blade.r1', 'blade.r2', 'blade.r3', 'blade.r4', 'blade.r5', 'blade.r6', 'blade.r7', 'blade.r8', 'blade.r9', 'blade.kb']),
    ['both keystones of blade']);
  for (const n of g.nodes.filter((x) => x.kind === 'keystone')) {
    const p = pathTo(new Set([HUB_ID]), n.id)!;
    assert.ok(p.slice(0, -1).every((id) => g.byId.get(id)!.kind !== 'keystone'), `${n.id}: no keystone on the way`);
  }
});
test('paths: the hub to spine 4 is 4 nodes; orphans and unknown ids are reported', () => {
  assert.deepEqual(pathTo(new Set([HUB_ID]), 'blade.s4'), ['blade.s1', 'blade.s2', 'blade.s3', 'blade.s4']);
  assert.deepEqual(pathTo(new Set([HUB_ID, 'blade.s1']), 'blade.s1'), []);
  assert.deepEqual(talentNotes([HUB_ID, 'gale.s3']), ['orphan gale.s3']);
  assert.deepEqual(talentNotes(['blade.s1']), ['no hub', 'orphan blade.s1']);
  assert.ok(talentNotes([HUB_ID, 'nope']).includes('unknown node nope'));
});
test('recommended paths: legal, within budget, deterministic, reach their first targets', () => {
  for (const p of PRESET_IDS) for (const pts of [0, 5, 23, 60, 125, 130]) {
    const path = recommendedPath(p, pts);
    assert.deepEqual(talentNotes([HUB_ID, ...path]), [], `${p} @${pts}`);
    assert.ok(heroSpent(path) <= pts);
    assert.ok(heroSpent(path) >= pts - 1, `${p} @${pts} spends everything it can (${heroSpent(path)})`);
    assert.deepEqual(recommendedPath(p, pts), path);
  }
  // order 117 costs: a first target (spine 4) is 3 smalls + 1 notable = 9 points = a Lv 10 hero (10); not reachable one point short
  const firstCost = 3 * COST.small + COST.notable;
  assert.equal(firstCost, 9);
  assert.equal(heroPoints(hero(10).hero), 10);
  for (const p of PRESET_IDS) {
    const first = PRESETS[p].targets[0];
    assert.ok(!recommendedPath(p, firstCost - 1).includes(first), `${p} @${firstCost - 1}`);
    for (const pts of [firstCost, heroPoints(hero(10).hero), 23]) assert.ok(recommendedPath(p, pts).includes(first), `${p} first target ${first} @${pts}`);
  }
  assert.ok(recommendedPath('striker', 23).includes('blade.s4'));
  // bulwark.kb is warden's 6th target: 49 points of earlier targets + its own 24-point path = 73 (it was reachable in 60 at the old 1/1/2 costs)
  assert.ok(!recommendedPath('warden', 60).includes('bulwark.kb'));
  assert.ok(!recommendedPath('warden', 72).includes('bulwark.kb'));
  assert.ok(recommendedPath('warden', 73).includes('bulwark.kb'));
});
test('respec: the first is free, then 30 min of income (min 1000) until 7 days pass; the hub stays', () => {
  const r = hero(30);
  allocHero(r.hero, ['blade.s1', 'blade.s2']);
  const a = respecHero(r.hero, ctx({ day: 10 }));
  assert.ok(a.ok);
  assert.equal(a.gold, undefined);
  assert.deepEqual(r.hero.talents, [HUB_ID]);
  assert.equal(respecHero(r.hero, ctx({ day: 10 })).error, 'Nothing to reset');
  allocHero(r.hero, ['gale.s1']);
  assert.equal(respecHero(r.hero, ctx({ day: 12, gold: 500, goldPerMin: 10 })).error, 'Not enough gold');
  const paid = respecHero(r.hero, ctx({ day: 12, gold: 1e6, goldPerMin: 200 }));
  assert.equal(paid.gold, 6000);
  allocHero(r.hero, ['gale.s1']);
  assert.equal(respecHero(r.hero, ctx({ day: 17, gold: 0 })).gold, undefined, 'free again 7 days after the last free one');
  const viaAct = hero(30);
  allocHero(viaAct.hero, ['blade.s1']);
  const rev = viaAct.rev;
  assert.ok(rosterAct(viaAct, { t: 'heroRespec' }, ctx({ day: 0 })).ok);
  assert.equal(viaAct.rev, rev + 1, 'rosterAct bumps the mods revision');
});
test('effects: shares add, keystone multipliers multiply, procs merge', () => {
  const p = heroPatch([HUB_ID, 'blade.s1', 'blade.s2', 'blade.s3', 'blade.s4']);
  assert.ok(Math.abs(p.add.tap! - (0.02 * 3 + 0.06)) < 1e-12);
  const k = heroPatch([HUB_ID, 'blade.ka', 'fortune.ka']);
  assert.ok(Math.abs(k.mul.tap! - 1.3 * 0.9) < 1e-12, 'Glass Edge x Hearth Hoard');
  assert.equal(heroPatch(['bulwark.kb', 'bulwark.kb']).procs.length, 1);
  for (const b of BRANCHES) assert.ok(b.notables.length === 5 && b.keystones.length === 2);
});
test('hero XP: literal curve 90 * L^1.7, level-ups emit events, capped at 100; ASSUMED pacing lands Lv 10 / 22 / 44 on day 1 / 7 / 30, Lv 100 near day 250', () => {
  assert.equal(heroXpToNext(1), 90); // Hunter 105/117: slower hero levels
  assert.equal(heroXpToNext(2), 292);
  assert.equal(heroXpToNext(10), 4511);
  assert.equal(heroXpToNext(99), 222240);
  for (const l of [1, 2, 10, 50, 99]) assert.equal(heroXpToNext(l), Math.round(90 * l ** 1.7));
  assert.equal(xpToReach(100), 8260241);
  const r = hero(1);
  const ev: Parameters<typeof addHeroXp>[2] = [];
  addHeroXp(r.hero, 90 + 292, ev);
  assert.equal(r.hero.level, 3);
  assert.deepEqual(ev.map((e) => e.t), ['heroLevel', 'heroLevel']);
  assert.deepEqual(levelForXp(1e12), { level: 100, xp: 0 });
  assert.deepEqual(levelForXp(xpToReach(37)), { level: 37, xp: 0 });
  // ASSUMED: day 1 = 2 h live, then 1 h/day; 25 kills/min; a Guardian per 25 kills; 8 h offline/day at offlineShare of the live
  // rate; 3 quests/day; average floors 40 / 110 / 190; stage firsts 1-4 on day 1, 5-8 on day 2, 9-11 on day 8. (Re-run for order 117's
  // 90 * L^1.7 curve: the same days gave Lv 20 / 50 / 100 on the old 24 * L^1.45 one.)
  let xp = 0;
  const lv: number[] = [];
  for (let d = 1; d <= 400; d++) {
    const live = d === 1 ? 120 : 60;
    const floor = d === 1 ? 40 : d <= 7 ? 110 : 190;
    const stages = d === 1 ? [1, 2, 3, 4] : d === 2 ? [5, 6, 7, 8] : d === 8 ? [9, 10, 11] : [];
    const kills = live * 25, gk = kills / 25;
    xp += (kills - gk) * HERO_XP.kill(floor) + gk * HERO_XP.guardian(floor) + 3 * HERO_XP.quest + stages.reduce((t, s) => t + HERO_XP.stageBossFirst(s), 0);
    xp += 480 * 25 * HERO_XP.offlineShare * HERO_XP.kill(floor);
    lv[d] = levelForXp(xp).level;
  }
  const day100 = lv.findIndex((x) => x >= 100);
  console.log(`hero level by day (ASSUMED pacing): day 1 Lv ${lv[1]}, day 7 Lv ${lv[7]}, day 30 Lv ${lv[30]}, Lv 100 on day ${day100}`);
  assert.ok(lv[1] >= 9 && lv[1] <= 12, `day 1: ${lv[1]}`);
  assert.ok(lv[7] >= 20 && lv[7] <= 25, `day 7: ${lv[7]}`);
  assert.ok(lv[30] >= 41 && lv[30] <= 48, `day 30: ${lv[30]}`);
  assert.ok(day100 >= 200 && day100 <= 300, `Lv 100 on day ${day100}`);
});
