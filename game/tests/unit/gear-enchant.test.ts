/** Enchanting (cost, chance, pity, ward), rebind, reshape, salvage, and gem crafting/socketing rules. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as E from '../../src/core/enchant';
import * as M from '../../src/core/gems';
import { close, fresh, mk, put, rng, seq } from './gear-helpers';

test('enchant cost and chance tables: hand values', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((p) => D.enchantGlimmer(p, 2)), [20, 26, 34, 44, 57]);
  assert.equal(D.enchantGlimmer(14, 4), Math.round(20 * 1.3 ** 14 * 2));
  assert.deepEqual([6, 7, 8, 14].map(D.enchantStarsilver), [0, 2, 3, 21]);
  assert.equal(E.enchantChance(14, 0), 0.25);
  assert.equal(E.enchantChance(14, 2), 0.5);
  assert.equal(E.enchantChance(14, 6), 1); // +15 succeeds by the 7th try at the latest
});

test('expected attempts with pity: base 100% = 1, 50% = 1.625, 25% = 2.56573486328125 (hand-computed)', () => {
  assert.equal(E.expectedAttempts(0), 1);
  assert.ok(close(E.expectedAttempts(9), 1.625));
  assert.ok(close(E.expectedAttempts(14), 2.56573486328125));
  const c = E.expectedEnchantCost(2, 0, 5);
  assert.equal(c.attempts, 5);
  assert.equal(c.glimmer, 181);
  // Monte Carlo of the real reducer agrees with the expectation (+14 -> +15)
  const r = rng(77);
  let tries = 0;
  for (let i = 0; i < 4000; i++) {
    const g = fresh();
    g.wallet.glimmer = 1e8; g.wallet.starsilver = 1e8;
    const it = put(g, mk({ base: 'cirrusSpike', rarity: 4, plus: 14, main: { stat: 'tap', roll: 0.5 }, sockets: [null, null, null] }));
    while (it.plus === 14) { E.enchant(g, it.id, r); tries++; }
  }
  assert.ok(Math.abs(tries / 4000 - 2.56573486328125) < 0.06, `${tries / 4000}`);
});

test('enchant: a failure costs materials only and raises the next chance; ward makes it certain; caps by rarity', () => {
  const g = fresh();
  g.wallet.glimmer = 1e6; g.wallet.starsilver = 1e4; g.wallet.skyhearts = 1;
  const it = put(g, mk({ base: 'cirrusSpike', rarity: 2, plus: 5, main: { stat: 'tap', roll: 0.5 }, sockets: [null] }));
  const r = E.enchant(g, it.id, seq(0.95));
  assert.equal(r.value, false);
  assert.equal(it.plus, 5);
  assert.equal(it.fails, 1);
  assert.equal(E.enchantQuote(it).chance, 1);
  assert.equal(E.enchant(g, it.id, () => { throw new Error('a certain attempt must not draw'); }).value, true);
  assert.equal(it.fails, 0);
  it.plus = 7;
  assert.equal(E.enchant(g, it.id, seq(0.999), { ward: true }).value, true);
  assert.equal(g.wallet.skyhearts, 0);
  assert.equal(E.enchant(g, it.id, seq(0.1), { ward: true }).ok, false); // no Skyhearts left
  const common = put(g, mk({ base: 'driftBand', rarity: 0, plus: 5, main: { stat: 'gold', roll: 0.5 } }));
  assert.equal(E.enchant(g, common.id, seq(0)).ok, false);
  assert.ok(it.spent.glimmer > 0);
});

test('rebind moves the level to a same-slot item (capped by its rarity); reshape changes one substat legally', () => {
  const g = fresh();
  g.wallet.glimmer = 1e6; g.wallet.starsilver = 100;
  const a = put(g, mk({ base: 'cirrusSpike', rarity: 3, plus: 12, spent: { glimmer: 1000, starsilver: 10 }, main: { stat: 'tap', roll: 0.5 }, sockets: [null, null] }));
  const b = put(g, mk({ base: 'emberFang', rarity: 1, main: { stat: 'tap', roll: 0.5 }, sockets: [null] }));
  const ring = put(g, mk({ base: 'driftBand', rarity: 1, main: { stat: 'gold', roll: 0.5 }, sockets: [null] }));
  assert.equal(E.rebind(g, a.id, ring.id).ok, false);
  assert.ok(E.rebind(g, a.id, b.id).ok);
  assert.equal(b.plus, 10); // Uncommon cap
  assert.equal(a.plus, 0);
  assert.equal(g.wallet.glimmer, 1e6 - 200);
  const it = put(g, mk({ base: 'aviatorCowl', rarity: 3, main: { stat: 'hp', roll: 0.5 }, subs: [{ stat: 'tap', roll: 0.1 }, { stat: 'gold', roll: 0.1 }], sockets: [null, null] }));
  for (let i = 0; i < 20; i++) {
    const old = it.subs[0].stat;
    assert.ok(E.reshape(g, it.id, 0, rng(i)).ok);
    const stats = [it.main.stat, ...it.subs.map((l) => l.stat)];
    assert.equal(new Set(stats).size, stats.length);
    assert.notEqual(it.subs[0].stat, old);
    g.wallet.starsilver = 100;
  }
  const cel = put(g, mk({ base: 'skysunder', unique: 'skysunder', rarity: 5, main: { stat: 'tap', roll: 1 }, subs: [{ stat: 'cdr', roll: 1 }], sockets: [null, null, null] }));
  assert.equal(E.reshape(g, cel.id, 0, rng()).ok, false);
});

test('salvage: value formula, 60% refund, gems return, equipped and locked skipped', () => {
  const g = fresh();
  const it = put(g, mk({ base: 'aviatorCowl', rarity: 3, ilvl: 50, spent: { glimmer: 100, starsilver: 10 }, main: { stat: 'hp', roll: 0.5 }, sockets: [['emerald', 2], null] }));
  const eq = put(g, mk({ base: 'cirrusSpike', rarity: 1, main: { stat: 'tap', roll: 0.5 }, sockets: [null] }));
  const lk = put(g, mk({ base: 'emberFang', rarity: 1, locked: true, main: { stat: 'tap', roll: 0.5 }, sockets: [null] }));
  g.equipped.weapon = eq.id;
  assert.deepEqual(E.salvage(g, [it.id, eq.id, lk.id]).value, [it.id]);
  assert.equal(g.wallet.glimmer, 180); // round(80 x 1.5) + 60
  assert.equal(g.wallet.starsilver, 10); // 4 + 6
  assert.equal(g.gems.emerald[1], 1);
  assert.equal(g.items.length, 2);
});

test('gem crafting: 3 -> 1 next tier for Glimmer; codex records it; Tier 8 only by crafting', () => {
  const g = fresh();
  g.gems.ruby[0] = 7; g.wallet.glimmer = 1000;
  assert.ok(M.craftGem(g, 'ruby', 1).ok);
  assert.deepEqual([g.gems.ruby[0], g.gems.ruby[1]], [4, 1]);
  assert.equal(g.wallet.glimmer, 990);
  assert.equal(g.codex.ruby & 2, 2);
  g.gems.ruby[0] = 2;
  assert.equal(M.craftGem(g, 'ruby', 1).ok, false);
  g.gems.topaz[7] = 3;
  assert.equal(M.craftGem(g, 'topaz', 8).ok, false);
  g.gems.topaz[6] = 3; g.wallet.glimmer = D.gemCraftCost(7);
  assert.ok(M.craftGem(g, 'topaz', 7).ok);
  assert.equal(g.metrics.t8Gem, 1);
  assert.ok(D.GEM_STAGE.every((row) => row.tiers.length < 8)); // no stage drops Tier 8
});

test('sockets: free swaps, type-restricted per slot, one of each type, extra socket for Skyhearts on Rare+', () => {
  const g = fresh();
  g.gems.ruby[0] = 1; g.gems.ruby[1] = 1; g.gems.topaz[0] = 1; g.gems.amethyst[0] = 1;
  const w = put(g, mk({ base: 'cirrusSpike', rarity: 3, main: { stat: 'tap', roll: 0.5 }, sockets: [null, null] }));
  assert.equal(M.socketGem(g, w.id, 0, 'topaz', 1).ok, false); // a weapon takes Ruby, Amethyst, Diamond
  assert.ok(M.socketGem(g, w.id, 0, 'ruby', 1).ok);
  assert.equal(M.socketGem(g, w.id, 1, 'ruby', 2).ok, false); // one Ruby per item
  assert.ok(M.socketGem(g, w.id, 0, 'ruby', 2).ok); // swap in place: the T1 goes back to the pouch
  assert.deepEqual([g.gems.ruby[0], g.gems.ruby[1]], [1, 0]);
  assert.ok(M.socketGem(g, w.id, 1, 'amethyst', 1).ok);
  assert.ok(M.unsocketGem(g, w.id, 1).ok);
  assert.equal(g.gems.amethyst[0], 1);
  assert.equal(g.wallet.glimmer, 0); // free
  g.wallet.skyhearts = 5;
  assert.ok(M.openSocket(g, w.id).ok);
  assert.equal(w.sockets.length, 3);
  assert.equal(M.openSocket(g, w.id).ok, false);
  const c = put(g, mk({ base: 'driftBand', rarity: 0, main: { stat: 'gold', roll: 0.5 } }));
  g.wallet.skyhearts = 5;
  assert.equal(M.openSocket(g, c.id).ok, false);
});
