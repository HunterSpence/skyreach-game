/** The Forge: no craft unless EVERY requirement is met (fuzz), the checklist matches canCraft, inputs consumed exactly once,
 *  ascension halves materials, refining, recipe reveal. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as F from '../../src/core/forge';
import { addItem, rollItem } from '../../src/core/gear';
import type { GearState } from '../../src/core/gear-data';
import { ctx, fresh, mk, put, rng } from './gear-helpers';

/** Gives exactly what a recipe asks for (and sets the context to meet floor + gold). */
function stock(g: GearState, r: D.Recipe) {
  g.stageFirsts = [...new Set([...g.stageFirsts, ...r.bosses, r.reveal].filter((n) => n > 0))].sort((a, b) => a - b);
  g.eliteFirsts = [...new Set([...g.eliteFirsts, ...r.elites])].sort((a, b) => a - b);
  for (const [t, tier, n] of r.gems) g.gems[t][tier - 1] += n;
  for (const [m, n] of r.mats) g.mats[m] += n;
  g.wallet.skyhearts += r.skyhearts;
  return { ...ctx(r.floor), gold: r.goldMinutes * 1000, goldPerMin: 1000 };
}

test('every recipe: met -> crafts once; inputs consumed exactly; gold cost returned; a unique cannot be forged twice', () => {
  for (const r of D.RECIPES) {
    const g = fresh();
    const c = stock(g, r);
    const st = F.forgeStatus(g, r.id, c)!;
    assert.ok(st.canCraft, `${r.id}: ${st.reqs.filter((q) => !q.met).map((q) => q.label)}`);
    const res = F.forge(g, r.id, c, rng());
    assert.ok(res.ok, r.id);
    assert.equal(res.goldCost, r.goldMinutes * 1000);
    for (const [t, tier] of r.gems) assert.equal(g.gems[t][tier - 1], 0);
    for (const [m] of r.mats) assert.equal(g.mats[m], 0);
    assert.equal(g.wallet.skyhearts, 0);
    const it = g.items.find((i) => i.id === res.value)!;
    assert.equal(it.rarity, r.out.rarity);
    assert.equal(it.locked, true);
    if (r.out.rarity === D.CELESTIAL) assert.ok(it.main.roll === 1 && it.subs.every((l) => l.roll === 1) && it.subs.length === 4);
    if (r.out.unique) { stock(g, r); assert.equal(F.forge(g, r.id, c, rng()).ok, false); }
  }
});

test('fuzz: a random subset of requirements met -> crafts iff all met; the checklist always agrees with the craft', () => {
  const r = rng(31);
  for (let i = 0; i < 3000; i++) {
    const rec = D.RECIPES[Math.floor(r() * D.RECIPES.length)];
    const g = fresh();
    const c = stock(g, rec);
    // knock out each requirement with probability 1/6
    if (r() < 1 / 6) c.bestFloor = rec.floor - 1;
    if (r() < 1 / 6 && rec.bosses.length) g.stageFirsts = g.stageFirsts.filter((n) => n !== rec.bosses[0] || n === rec.reveal);
    if (r() < 1 / 6) g.eliteFirsts = [];
    if (r() < 1 / 6) { const [t, tier] = rec.gems[Math.floor(r() * rec.gems.length)]; g.gems[t][tier - 1]--; }
    if (r() < 1 / 6) { const [m] = rec.mats[Math.floor(r() * rec.mats.length)]; g.mats[m]--; }
    if (r() < 1 / 6) c.gold -= 1;
    if (r() < 1 / 6 && rec.skyhearts) g.wallet.skyhearts--;
    if (r() < 1 / 12 && rec.reveal) g.stageFirsts = g.stageFirsts.filter((n) => n !== rec.reveal);
    const st = F.forgeStatus(g, rec.id, c)!;
    const all = st.visible && st.reqs.every((q) => q.met);
    assert.equal(st.canCraft, all);
    const snap = JSON.stringify(g);
    const res = F.forge(g, rec.id, c, rng(i));
    assert.equal(res.ok, all, `${rec.id} ${st.reqs.filter((q) => !q.met).map((q) => q.label)}`);
    if (!res.ok) assert.equal(JSON.stringify(g), snap); // a refused craft touches nothing
  }
});

test('ascension: a Legendary weapon replaces half (rounded up) of every material and is consumed', () => {
  const rec = D.RECIPES.find((x) => x.id === 'skysunder')!;
  const g = fresh();
  const c = stock(g, rec);
  for (const [m, n] of rec.mats) g.mats[m] = Math.ceil(n / 2);
  const leg = put(g, mk({ base: 'emberFang', rarity: 4, main: { stat: 'tap', roll: 0.5 }, sockets: [['ruby', 3], null, null] }));
  assert.equal(F.forgeStatus(g, rec.id, c)!.canCraft, false);
  const st = F.forgeStatus(g, rec.id, c, { ascend: leg.id })!;
  assert.ok(st.canCraft && st.ascend);
  const before = g.gems.ruby[2];
  assert.ok(F.forge(g, rec.id, c, rng(), { ascend: leg.id }).ok);
  assert.ok(!g.items.some((i) => i.id === leg.id));
  assert.equal(g.gems.ruby[2], before + 1); // its socketed T3 Ruby came back (the recipe uses T4 Rubies)
  for (const [m] of rec.mats) assert.equal(g.mats[m], 0);
  // an equipped or non-Legendary weapon cannot be ascended
  const g2 = fresh(); const c2 = stock(g2, rec);
  const epic = put(g2, mk({ base: 'emberFang', rarity: 3, main: { stat: 'tap', roll: 0.5 }, sockets: [null, null] }));
  assert.equal(F.forgeStatus(g2, rec.id, c2, { ascend: epic.id })!.ascend, false);
});

test('recipes reveal with progress; the hint names the boss; the checklist says where to get each input', () => {
  const g = fresh();
  const list = F.forgeList(g, ctx(1));
  assert.ok(list.filter((s) => s.visible).every((s) => s.recipe.reveal === 0));
  const hidden = list.find((s) => s.recipe.id === 'skysunder')!;
  assert.equal(hidden.visible, false);
  assert.equal(hidden.hint, 'Defeat the Stage 6 boss (Starfield) to reveal');
  g.stageFirsts = [6];
  const st = F.forgeStatus(g, 'skysunder', ctx(1))!;
  assert.ok(st.visible);
  assert.ok(st.reqs.every((q) => q.where.length > 0));
  assert.match(F.whereToGet('stormShard'), /stage 3 \(Storm Front\)/);
  assert.match(F.whereToGet('stormIngot'), /Refine 5 Storm-forged Shard/);
  assert.match(F.whereGem('ruby', 4), /stage 5/);
  // every recipe input is obtainable: each gem type/tier drops somewhere or can be crafted, each material drops in a stage
  for (const r of D.RECIPES) for (const [t, tier] of r.gems) assert.notEqual(F.whereGem(t, tier), '');
});

test('refining: 5 shards + Glimmer -> 1 bar; not a shard or short refused', () => {
  const g = fresh();
  g.mats.stormShard = 11; g.wallet.glimmer = 1000;
  assert.ok(F.refine(g, 'stormShard', 2).ok);
  assert.deepEqual([g.mats.stormShard, g.mats.stormIngot, g.wallet.glimmer], [1, 2, 940]); // 2 x 10 x stage 3
  assert.equal(F.refine(g, 'stormShard').ok, false);
  assert.equal(F.refine(g, 'stormIngot').ok, false);
});

test('Celestial never drops: the only path to rarity 5 is the Forge', () => {
  const g = fresh();
  const r = rng(8);
  for (let i = 0; i < 2000; i++) addItem(g, rollItem({ rarity: (i % 5) as D.Rarity, ilvl: 100, set: 'roll', unique: 'roll' }, r), 't', []);
  assert.ok(g.items.every((i) => i.rarity < 5 && !(D.CELESTIAL_IDS as readonly string[]).includes(i.unique ?? '')));
});
