/** GearState codec: round trip of a rich state, "no gear" migration, future versions, and fuzzed bad input never throwing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/core/gear-codec';
import * as G from '../../src/core/gear';
import * as T from '../../src/core/daily';
import { feed } from '../../src/core/achievements';
import { pull } from '../../src/core/gacha';
import { enchant } from '../../src/core/enchant';
import { socketGem } from '../../src/core/gems';
import { forge, refine } from '../../src/core/forge';
import type { GearState } from '../../src/core/gear-data';
import { at, ctx, fresh, rng } from './gear-helpers';

function rich(): GearState {
  const g = fresh(42);
  const c = ctx(90);
  const r = rng(42);
  T.refresh(g, at(2026, 11, 14), c, r);
  G.welcome(g, c, r);
  T.claimLogin(g, at(2026, 11, 14), c, r);
  g.wallet.skyglass += 5000; g.wallet.glimmer += 20000; g.wallet.starsilver += 300; g.wallet.skyhearts += 30;
  pull(g, 'standard', 10, c, r); pull(g, 'standard', 10, c, r); pull(g, 'featured', 10, c, r);
  for (let f = 5; f <= 90; f += 5) feed(g, { t: 'guardianKill', floor: f }, c, r);
  for (let f = 7; f <= 90; f += 10) feed(g, { t: 'eliteKill', floor: f }, c, r);
  feed(g, { t: 'tap', n: 5000 }, c, r);
  feed(g, { t: 'combo', chain: 70 }, c, r);
  const w = g.equipped.weapon!;
  for (let i = 0; i < 12; i++) enchant(g, w, r);
  g.gems.ruby[0] += 2;
  socketGem(g, w, 0, 'ruby', 1);
  g.mats.meadowShard += 10;
  refine(g, 'meadowShard', 2);
  forge(g, 'emberfang-e', { ...c, gold: 1e9, goldPerMin: 10 }, r);
  T.trade(g, 'keys', c, r);
  G.equipBest(g);
  return g;
}

test('round trip: decode(encode(g)) equals g with no notes; JSON stays plain', () => {
  const g = rich();
  assert.ok(g.items.length > 20 && Object.keys(g.trophies).length > 3 && g.stageFirsts.length > 3);
  const d = C.decodeGear(JSON.parse(JSON.stringify(C.encodeGear(g))));
  assert.deepEqual(d.notes, []);
  assert.deepEqual(d.gear, g);
  assert.deepEqual(C.validateGear(g), []);
  assert.deepEqual(C.validateGear(fresh()), []);
});

test('migration: a save without gear gets a fresh state with the welcome gift pending; a newer version is not overwritten', () => {
  const d = C.decodeGear(undefined, 9);
  assert.equal(d.gear.welcomed, false);
  assert.equal(d.gear.seed, 9);
  assert.equal(d.notes.length, 1);
  const f = C.decodeGear({ v: 2, anything: true });
  assert.equal(f.future, true);
  assert.equal(C.decodeGear('junk').notes.length, 1);
});

test('one bad item is dropped with a note; the rest of the inventory survives; equips to it are cleared', () => {
  const g = rich();
  const x = JSON.parse(JSON.stringify(g));
  const victim = x.items.find((i: { id: number }) => i.id === g.equipped.weapon);
  victim.rarity = 9;
  const d = C.decodeGear(x);
  assert.equal(d.gear.items.length, g.items.length - 1);
  assert.equal(d.gear.equipped.weapon, null);
  assert.ok(d.notes.some((n) => n.startsWith('items[')));
  assert.deepEqual(C.validateGear(d.gear), []);
});

test('forged values are bounded: impossible rolls, levels, sockets, uniques and Celestials are refused', () => {
  const g = rich();
  const base = JSON.parse(JSON.stringify(g.items[0]));
  const bad = [
    { main: { stat: 'tap', roll: 5 } }, { plus: 99 }, { ilvl: 1e9 }, { sockets: [['ruby', 9]] }, { unique: 'notAThing' },
    { rarity: 5 }, { subs: [{ stat: 'tap', roll: 0.5 }, { stat: 'tap', roll: 0.5 }] }, { extra: 1 }, { spent: { glimmer: -1, starsilver: 0 } },
  ];
  for (const patch of bad) {
    const x = JSON.parse(JSON.stringify(g));
    x.items[0] = { ...base, ...patch };
    const d = C.decodeGear(x);
    assert.equal(d.gear.items.length, g.items.length - 1, JSON.stringify(patch));
  }
});

test('fuzz: 4000 mutated saves and random junk never throw, and every decode validates clean', () => {
  const g = rich();
  const r = rng(1234);
  const junk = [null, undefined, NaN, Infinity, -1, 0.5, 1e300, '', 'x', true, {}, [], [1, 2], { v: 1 }, -0, 2 ** 53];
  const paths: (string | number)[][] = [];
  const walk = (o: unknown, p: (string | number)[]) => {
    paths.push(p);
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, [...p, Array.isArray(o) ? Number(k) : k]);
  };
  walk(JSON.parse(JSON.stringify(g)), []);
  for (let i = 0; i < 4000; i++) {
    const x = JSON.parse(JSON.stringify(g));
    for (let k = 0; k < 1 + Math.floor(r() * 3); k++) {
      const p = paths[Math.floor(r() * paths.length)];
      if (!p.length) continue;
      let o = x;
      for (const s of p.slice(0, -1)) { o = o?.[s]; if (o === null || typeof o !== 'object') break; }
      if (o === null || typeof o !== 'object') continue;
      const last = p[p.length - 1];
      if (r() < 0.2) delete o[last]; else o[last] = junk[Math.floor(r() * junk.length)];
    }
    let d: C.Decoded;
    assert.doesNotThrow(() => { d = C.decodeGear(x); });
    assert.deepEqual(C.validateGear(d!.gear), [], `mutation ${i}`);
  }
  for (const j of junk) assert.doesNotThrow(() => C.decodeGear(j));
});

test('perf: codec on 500 items stays fast; a full 150-item save stays small; GearMods is cached until gear changes', () => {
  const g = fresh(3);
  const r = rng(3);
  const items = Array.from({ length: 500 }, (_, i) => ({ ...G.rollItem({ rarity: (i % 5) as 0, ilvl: 1 + (i % 400), set: 'roll' }, r), id: i + 1 }));
  const big = { ...JSON.parse(JSON.stringify(g)), items, nextId: 501 };
  const t0 = performance.now();
  for (let k = 0; k < 10; k++) C.decodeGear(big);
  const decodeMs = (performance.now() - t0) / 10;
  const full = C.decodeGear(big).gear; // capped at INVENTORY_CAP
  const t1 = performance.now();
  for (let k = 0; k < 10; k++) JSON.stringify(C.encodeGear(full));
  const encodeMs = (performance.now() - t1) / 10;
  const bytes = JSON.stringify(full).length;
  console.log(`  perf: decode 500 items ${decodeMs.toFixed(2)} ms, encode ${full.items.length} items ${encodeMs.toFixed(2)} ms, save ${(bytes / 1024).toFixed(1)} KB`);
  assert.equal(full.items.length, 150);
  assert.ok(decodeMs < 50, `decode ${decodeMs} ms`);
  assert.ok(bytes < 64 * 1024, `save ${bytes} B`);
  G.equipBest(full);
  const a = G.gearModsCached(full);
  assert.equal(G.gearModsCached(full), a); // same object: nothing recomputed
  const w = full.equipped.weapon!;
  G.itemById(full, w)!.plus = 1;
  assert.notEqual(G.gearModsCached(full), a);
  assert.ok(G.modsChanged([{ t: 'equip', slot: 'helm', id: 1 }]) && !G.modsChanged([{ t: 'cur', cur: 'glimmer', n: 1 }]));
  const t2 = performance.now();
  for (let k = 0; k < 1000; k++) G.gearModsCached(full);
  console.log(`  perf: gearModsCached hit ${((performance.now() - t2) / 1000 * 1000).toFixed(1)} us`);
});
