/**
 * Enchanting, rebinding, reshaping, salvage (v0.2 slice-gear, design §5). Nothing here ever destroys or downgrades an item:
 * a failed enchant costs the materials only and raises the item's next chance (pity).
 */
import type { Rng } from './api';
import * as D from './gear-data';
import type { GearEvent, GearState, Item, Rarity, Res } from './gear-data';
import { bump, itemById, kindOf, pay, pickWeighted, round3, salvageItems, isEquipped } from './gear';

/** Success chance of the next attempt: base x (1 + step x fails), at most 1. */
export const enchantChance = (plus: number, fails: number): number =>
  Math.min(1, D.ENCHANT_CHANCE[plus] * (1 + D.ENCHANT_PITY_STEP * fails));
export interface EnchantQuote { capped: boolean; glimmer: number; starsilver: number; chance: number; ward: number | null }
export function enchantQuote(it: Item): EnchantQuote {
  const capped = it.plus >= D.RARITY[it.rarity].cap;
  return {
    capped, glimmer: D.enchantGlimmer(it.plus, it.rarity), starsilver: D.enchantStarsilver(it.plus),
    chance: capped ? 0 : enchantChance(it.plus, it.fails), ward: D.wardCost(it.plus),
  };
}
/** One attempt. ward = spend Skyhearts for a certain success (from +7). */
export function enchant(g: GearState, id: number, rng: Rng, opts: { ward?: boolean } = {}): Res<boolean> {
  const it = itemById(g, id);
  if (!it) return { ok: false, events: [], error: 'No such item' };
  const q = enchantQuote(it);
  if (q.capped) return { ok: false, events: [], error: 'Already at the cap' };
  if (opts.ward && q.ward === null) return { ok: false, events: [], error: 'Ward works from +7' };
  const ev: GearEvent[] = [];
  const cost: [D.Currency, number][] = [['glimmer', q.glimmer], ['starsilver', q.starsilver]];
  if (opts.ward) cost.push(['skyhearts', q.ward!]);
  if (!pay(g, cost, ev)) return { ok: false, events: [], error: 'Not enough materials' };
  it.spent.glimmer += q.glimmer;
  it.spent.starsilver += q.starsilver;
  const chance = opts.ward ? 1 : q.chance;
  const ok = chance >= 1 || rng() < chance; // no rng draw on a certain attempt
  if (ok) { it.plus++; it.fails = 0; bump(g, 'bestEnchant', it.plus, ev); } else it.fails++;
  ev.push({ t: 'enchant', id, ok, plus: it.plus, chance, ward: !!opts.ward });
  bump(g, 'enchant', 1, ev);
  return { ok: true, events: ev, value: ok };
}
/** Expected attempts to go from `plus` to plus + 1 with the pity, starting from 0 failures (exact). */
export function expectedAttempts(plus: number): number {
  let reach = 1; // P(this attempt happens)
  let e = 0;
  for (let k = 0; reach > 0; k++) { e += reach; reach *= 1 - enchantChance(plus, k); }
  return e;
}
/** Expected Glimmer and Starsilver from `from` to `to` (no wards). */
export function expectedEnchantCost(r: Rarity, from: number, to: number): { glimmer: number; starsilver: number; attempts: number } {
  let glimmer = 0, starsilver = 0, attempts = 0;
  for (let p = from; p < to; p++) {
    const a = expectedAttempts(p);
    attempts += a;
    glimmer += a * D.enchantGlimmer(p, r);
    starsilver += a * D.enchantStarsilver(p);
  }
  return { glimmer, starsilver, attempts };
}

/** Moves an item's enchant level to another item of the same slot kind (research L2: a new drop never feels like a loss). */
export function rebind(g: GearState, fromId: number, toId: number): Res {
  const a = itemById(g, fromId), b = itemById(g, toId);
  if (!a || !b || a === b) return { ok: false, events: [], error: 'Pick two items' };
  if (kindOf(a) !== kindOf(b)) return { ok: false, events: [], error: 'Same slot only' };
  if (a.plus <= b.plus) return { ok: false, events: [], error: 'Nothing to move' };
  const plus = Math.min(a.plus, D.RARITY[b.rarity].cap);
  const ev: GearEvent[] = [];
  if (!pay(g, [['glimmer', Math.max(10, Math.round(D.REBIND_SHARE * a.spent.glimmer))]], ev)) return { ok: false, events: [], error: 'Not enough Glimmer' };
  b.plus = plus; b.fails = 0;
  b.spent = { glimmer: b.spent.glimmer + a.spent.glimmer, starsilver: b.spent.starsilver + a.spent.starsilver };
  a.plus = 0; a.fails = 0; a.spent = { glimmer: 0, starsilver: 0 };
  ev.push({ t: 'rebind', from: fromId, to: toId, plus });
  return { ok: true, events: ev };
}

/** Rerolls substat `index` into a stat that is not the main, not another sub and not the old one. Celestials are fixed. */
export function reshape(g: GearState, id: number, index: number, rng: Rng): Res {
  const it = itemById(g, id);
  if (!it || !(index >= 0 && index < it.subs.length)) return { ok: false, events: [], error: 'No such substat' };
  if (it.rarity === D.CELESTIAL) return { ok: false, events: [], error: 'Celestial stats are fixed' };
  const c = D.reshapeCost(it.rarity, it.reshapes);
  const ev: GearEvent[] = [];
  if (!pay(g, [['glimmer', c.glimmer], ['starsilver', c.starsilver]], ev)) return { ok: false, events: [], error: 'Not enough materials' };
  const from = it.subs[index].stat;
  const pool = D.STAT_IDS.filter((s) => s !== it.main.stat && s !== from && !it.subs.some((l) => l.stat === s));
  const to = pool[pickWeighted(pool.map((s) => D.STAT[s].weight), rng)];
  it.subs[index] = { stat: to, roll: round3(rng()) };
  it.reshapes++;
  it.spent.glimmer += c.glimmer;
  it.spent.starsilver += c.starsilver;
  ev.push({ t: 'reshape', id, index, from, to });
  return { ok: true, events: ev };
}

export function salvage(g: GearState, ids: readonly number[]): Res<number[]> {
  const ev: GearEvent[] = [];
  const done = salvageItems(g, ids, ev);
  return done.length ? { ok: true, events: ev, value: done } : { ok: false, events: [], error: 'Nothing to salvage' };
}
/** Bulk: every item at or below `rarity` that is not equipped, locked, a set piece or a unique. */
export const salvageBelow = (g: GearState, rarity: Rarity): Res<number[]> =>
  salvage(g, g.items.filter((i) => i.rarity <= rarity && !i.locked && !i.set && !i.unique && !isEquipped(g, i.id)).map((i) => i.id));
export function setLock(g: GearState, id: number, locked: boolean): Res {
  const it = itemById(g, id);
  if (!it) return { ok: false, events: [], error: 'No such item' };
  it.locked = locked;
  return { ok: true, events: [] };
}
