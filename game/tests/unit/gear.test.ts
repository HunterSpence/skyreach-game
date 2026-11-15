/** Gear core: formulas vs hand-computed values, rarity tokens, GearMods aggregation with sets/gems/uniques, equipping, caches. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as G from '../../src/core/gear';
import { close, contrast, ctx, fresh, mk, put, rng, seq } from './gear-helpers';

test('rarity: exactly 5 drop classes with the conventional colours, Celestial craft-only on top', () => {
  assert.deepEqual(D.RARITY.slice(0, 5).map((r) => [r.name, r.color]), [
    ['Common', '#b8bec9'], ['Uncommon', '#4fd06a'], ['Rare', '#4aa3ff'], ['Epic', '#b36bff'], ['Legendary', '#ffa53a'],
  ]);
  assert.deepEqual(D.DROP_RARITIES, [0, 1, 2, 3, 4]);
  assert.equal(D.RARITY[5].name, 'Celestial');
  assert.equal(D.SUMMON_ODDS.length, 5); // no Celestial entry: it cannot be pulled
  assert.equal(D.CACHE_WEIGHTS_L1.length, 5);
});

test('rarity colours: name text >= 4.5:1 on the panel and on its own dark tile (WCAG)', () => {
  for (const r of D.RARITY) {
    assert.ok(contrast(r.color, D.PANEL_BG) >= 4.5, `${r.name} on panel ${contrast(r.color, D.PANEL_BG).toFixed(2)}`);
    assert.ok(contrast(r.color, r.dark) >= 4.5, `${r.name} on its tile ${contrast(r.color, r.dark).toFixed(2)}`);
  }
  assert.ok(contrast(D.RARITY[5].edge!, D.PANEL_BG) >= 4.5);
});

test('statValue hand values: main, ilvl scaling, enchant growth, unscaled capped stats', () => {
  assert.ok(close(G.statValue('tap', 'main', 2, 1, 0.5, 0), 0.085)); // 0.05 x 1.7
  // 0.06 x 2.8 x (1 + (1 - e^(-100/150))) x (1 + 0.1 x 10)
  assert.ok(close(G.statValue('tap', 'main', 4, 101, 1, 10), 0.499491848));
  // crit chance ignores item level: 0.004 x 2.2 x (1 + 0.05 x 4)
  assert.ok(close(G.statValue('critChance', 'sub', 3, 300, 0, 4), 0.01056));
  assert.ok(close(D.ilvlMult(1), 1) && close(D.ilvlMult(101), 1.4865828809) && D.ilvlMult(1e9) <= 2);
});

test('gem values: base x 1.5^(tier-1)', () => {
  assert.ok(close(G.gemValue('ruby', 3).tap!, 0.03375)); // 0.015 x 1.5^2
  assert.ok(close(G.gemValue('diamond', 8).crew!, 0.0512578125)); // 0.003 x 1.5^7
  assert.deepEqual(Object.keys(G.gemValue('diamond', 1)).sort(), ['crew', 'gold', 'hp', 'tap']);
});

test('power multiples: activeMult / idleMult / survivalMult hand values', () => {
  const m = { ...D.NEUTRAL_GEAR_MODS, tap: 2, critChance: 0.15, critMult: 1, abilityPower: 1.2, cooldown: 0.8 };
  assert.ok(close(G.activeMult(m), 3.8541666666667));
  assert.ok(close(G.idleMult({ ...D.NEUTRAL_GEAR_MODS, crew: 1.5, dragon: 2 }), 1.828125));
  assert.ok(close(G.survivalMult({ ...D.NEUTRAL_GEAR_MODS, hp: 2, damageReduction: 0.5 }), 4));
  assert.ok(close(G.activeMult(D.NEUTRAL_GEAR_MODS), 1) && close(G.idleMult(D.NEUTRAL_GEAR_MODS), 1));
});

test('GearMods aggregation: lines + gems + 2-piece, then 4-piece + unique proc merge', () => {
  const g = fresh();
  const a = put(g, mk({ base: 'cirrusSpike', rarity: 2, main: { stat: 'tap', roll: 0 }, subs: [{ stat: 'critChance', roll: 0 }], set: 'tempest', sockets: [['ruby', 2]] }));
  const b = put(g, mk({ base: 'aviatorCowl', rarity: 2, main: { stat: 'critDmg', roll: 1 }, subs: [{ stat: 'tap', roll: 1 }], set: 'tempest', sockets: [['amethyst', 1]] }));
  G.equip(g, 'weapon', a.id);
  G.equip(g, 'helm', b.id);
  let m = G.gearMods(g);
  assert.ok(close(m.tap, 1 + 0.068 + 0.0225 + 0.0425), `tap ${m.tap}`); // main 0.04x1.7, Ruby T2 0.015x1.5, sub 0.025x1.7
  assert.ok(close(m.critChance, 0.0068 + 0.03), `crit ${m.critChance}`); // sub 0.004x1.7 + Tempest 2pc
  assert.ok(close(m.critMult, 0.255 + 0.06)); // main 0.15x1.7 + Amethyst T1
  assert.equal(m.abilityPower, 1);
  assert.deepEqual(m.procs, []);
  const c = put(g, mk({ base: 'cragGrips', rarity: 2, main: { stat: 'cdr', roll: 0 }, set: 'tempest', sockets: [null] }));
  const d = put(g, mk({ base: 'driftBand', rarity: 2, main: { stat: 'gold', roll: 0 }, set: 'tempest', sockets: [null] }));
  const e = put(g, mk({ base: 'stormecho', unique: 'stormecho', rarity: 4, main: { stat: 'critChance', roll: 0 }, sockets: [null, null, null] }));
  G.equip(g, 'boots', c.id); G.equip(g, 'ring1', d.id); G.equip(g, 'ring2', e.id);
  m = G.gearMods(g);
  assert.ok(close(m.abilityPower, 1.25));
  assert.ok(close(m.cooldown, 1 - 0.034));
  assert.ok(close(m.gold, 1.068));
  assert.ok(close(m.critChance, 0.0368 + 0.028)); // + Echo of the Storm main 0.01 x 2.8
  assert.deepEqual(m.procs, [{ t: 'critCdr', seconds: 0.75 }]); // Tempest 4pc 0.25 + Echo of the Storm 0.5, merged
  assert.equal(g.metrics.fullSet, 1); // the hidden "Matched" trophy unlocks
  assert.equal(g.trophies['h-set'], 1);
});

test('GearMods caps: crew, crit chance, DR, cooldown never pass their caps', () => {
  const g = fresh();
  for (const [slot, base, stat] of [['ring1', 'driftBand', 'crew'], ['ring2', 'cometLoop', 'crew'], ['armor', 'galeCuirass', 'dr'], ['boots', 'cragGrips', 'cdr']] as const) {
    const it = put(g, mk({ base, rarity: 4, ilvl: 400, plus: 15, main: { stat, roll: 1 }, subs: [{ stat: 'critChance', roll: 1 }, { stat: 'crew', roll: 1 }].filter((l) => l.stat !== stat) as D.Line[], sockets: [null, null, null] }));
    G.equip(g, slot, it.id);
  }
  const m = G.gearMods(g);
  assert.ok(m.crew <= D.CAPS.crew + 1e-12);
  assert.ok(m.cooldown >= 1 - D.CAPS.cdr - 1e-12);
  assert.ok(m.damageReduction <= D.CAPS.dr && m.critChance <= D.CAPS.critChance);
});

test('unique effects upgrade at +10 and at the cap', () => {
  const it = mk({ base: 'thunderclap', unique: 'thunderclap', rarity: 4, main: { stat: 'tap', roll: 0.5 } });
  assert.deepEqual(G.procOf(it), { t: 'lightning', every: 50, mult: 30 });
  it.plus = 10;
  assert.deepEqual(G.procOf(it), { t: 'lightning', every: 45, mult: 35 });
  it.plus = 15;
  assert.deepEqual(G.procOf(it), { t: 'lightning', every: 40, mult: 40 });
});

test('rollItem: subs by rarity, distinct, never the main; uniques fix the slot; Celestials are maxed', () => {
  const r = rng(3);
  for (let i = 0; i < 3000; i++) {
    const rarity = (i % 5) as D.Rarity;
    const it = G.rollItem({ rarity, ilvl: 1 + (i % 400), set: 'roll', unique: 'roll' }, r);
    assert.equal(it.subs.length, D.RARITY[rarity].subs);
    const stats = [it.main.stat, ...it.subs.map((l) => l.stat)];
    assert.equal(new Set(stats).size, stats.length);
    assert.ok(D.MAIN_POOL[G.kindOf(it)].includes(it.main.stat));
    assert.equal(it.sockets.length, D.RARITY[rarity].sockets);
    if (it.unique) assert.equal(rarity, 4);
    if (rarity < 2) assert.equal(it.set, null);
  }
  const cel = G.rollItem({ rarity: 5, ilvl: 80, unique: 'skysunder' }, r);
  assert.equal(cel.main.roll, 1);
  assert.ok(cel.subs.every((l) => l.roll === 1));
  assert.equal(cel.set, 'tempest');
});

test('inventory: duplicate unique converts to dust; auto-salvage setting; the cap salvages on arrival', () => {
  const g = fresh();
  const ev: D.GearEvent[] = [];
  G.addItem(g, G.rollItem({ rarity: 4, ilvl: 10, unique: 'twinfang' }, rng()), 't', ev);
  const before = g.wallet.glimmer;
  assert.equal(G.addItem(g, G.rollItem({ rarity: 4, ilvl: 10, unique: 'twinfang' }, rng()), 't', ev), null);
  assert.equal(g.wallet.glimmer - before, D.DUPE_DUST.glimmer);
  g.autoSalvage = 1;
  assert.equal(G.addItem(g, G.rollItem({ rarity: 1, ilvl: 10 }, rng()), 't', ev), null);
  g.autoSalvage = -1;
  while (g.items.length < D.INVENTORY_CAP) G.addItem(g, G.rollItem({ rarity: 0, ilvl: 1 }, rng(g.items.length)), 't', ev);
  assert.equal(G.addItem(g, G.rollItem({ rarity: 0, ilvl: 1 }, rng()), 't', ev), null);
  assert.equal(g.items.length, D.INVENTORY_CAP);
});

test('equip: wrong slot refused; a ring moves between ring slots; equipBest fills every slot', () => {
  const g = fresh();
  const ring = put(g, mk({ base: 'driftBand', rarity: 1, main: { stat: 'gold', roll: 0.5 } }));
  assert.equal(G.equip(g, 'weapon', ring.id).ok, false);
  G.equip(g, 'ring1', ring.id);
  G.equip(g, 'ring2', ring.id);
  assert.equal(g.equipped.ring1, null);
  assert.equal(g.equipped.ring2, ring.id);
  const r = rng(9);
  for (let i = 0; i < 40; i++) G.addItem(g, G.rollItem({ rarity: (i % 4) as D.Rarity, ilvl: 50, set: 'roll' }, r), 't', []);
  G.equipBest(g);
  for (const s of D.SLOT_IDS) assert.notEqual(g.equipped[s], null, s);
  assert.notEqual(g.equipped.ring1, g.equipped.ring2);
});

test('caches: level raises the odds (current and next shown); keys gate opening; auto-open stops on a match', () => {
  const o1 = G.cacheOdds(1, 'drift');
  assert.ok(close(o1.now[4], 0.006) && close(o1.now.reduce((a, b) => a + b, 0), 1));
  assert.ok(o1.next![4] > o1.now[4]);
  assert.equal(G.cacheOdds(10, 'drift').next, null);
  assert.equal(G.cacheOdds(1, 'gale').now[1], 0);
  const g = fresh();
  g.caches.drift = 30;
  assert.equal(G.openCache(g, 'drift', ctx(), rng()).ok, false); // no key
  g.wallet.keys = 30;
  const r = G.openCaches(g, 'drift', 30, { rarity: 2 }, ctx(), rng(5));
  assert.ok(r.ok);
  if (r.value) assert.ok(r.value.rarity >= 2);
  assert.equal(g.caches.drift + (g.metrics.cacheOpen ?? 0), 30);
  // level up needs caches opened and Glimmer
  g.metrics.cacheOpen = 8; g.wallet.glimmer = 400;
  assert.ok(G.upgradeCacheLevel(g).ok);
  assert.equal(g.cacheLevel, 2);
});

test('welcome gift: once, two set pieces equipped, currencies granted', () => {
  const g = fresh();
  const r = G.welcome(g, ctx(30), rng());
  assert.ok(r.ok);
  assert.equal(G.welcome(g, ctx(30), rng()).ok, false);
  assert.ok(g.equipped.weapon && g.equipped.armor);
  assert.equal(G.itemById(g, g.equipped.weapon!)!.set, 'tempest');
  assert.equal(g.wallet.sigils, 5);
  assert.ok(G.gearScore(g) > 0);
});

test('no Celestial ever from caches or random rolls (craft-only)', () => {
  const g = fresh();
  g.caches = { drift: 500, gale: 500, zenith: 500 };
  g.wallet.keys = 1500;
  const r = rng(11);
  for (const grade of D.CACHE_GRADES) for (let i = 0; i < 500; i++) G.openCache(g, grade, ctx(), r);
  assert.ok(g.items.every((i) => i.rarity <= 4));
  assert.equal(G.pickWeighted([0, 0, 1], seq(0.99999)), 2);
});
