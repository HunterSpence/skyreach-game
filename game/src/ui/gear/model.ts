/** Pure view models for the gear screens: inventory filter/sort, grid windowing, compare, ordering (no DOM; unit-tested). */
import * as D from '../../core/gear-data';
import type { GearState, Item, PityState, QuestState, Rarity, SlotId, SlotKind, StatId, TrophyDef } from '../../core/gear-data';
import { equippedItems, isEquipped, itemById, itemScore, itemStats, kindOf, salvageValue } from '../../core/gear';

// ---------- Inventory ----------
export type InvKind = 'all' | SlotKind | 'sets' | 'locked';
export type InvSort = 'power' | 'rarity' | 'ilvl' | 'newest';
export interface InvFilter { kind: InvKind; rarities: number /* bit r set = shown; 0 = all */; set: D.SetId | null; sort: InvSort }
export const DEFAULT_FILTER: InvFilter = { kind: 'all', rarities: 0, set: null, sort: 'power' };

/** The items the grid shows, in order. Scores are computed once per item (sorting 500 items calls itemScore 500 times). */
export function invItems(g: GearState, f: InvFilter): Item[] {
  const keep = g.items.filter((it) => {
    if (f.rarities && !(f.rarities & (1 << it.rarity))) return false;
    if (f.set && it.set !== f.set) return false;
    if (f.kind === 'all') return true;
    if (f.kind === 'sets') return it.set !== null;
    if (f.kind === 'locked') return it.locked;
    return kindOf(it) === f.kind;
  });
  const score = new Map<number, number>();
  const s = (it: Item) => { let v = score.get(it.id); if (v === undefined) { v = itemScore(it); score.set(it.id, v); } return v; };
  const by: Record<InvSort, (a: Item, b: Item) => number> = {
    power: (a, b) => s(b) - s(a) || b.rarity - a.rarity || b.id - a.id,
    rarity: (a, b) => b.rarity - a.rarity || s(b) - s(a) || b.id - a.id,
    ilvl: (a, b) => b.ilvl - a.ilvl || s(b) - s(a) || b.id - a.id,
    newest: (a, b) => b.id - a.id,
  };
  return keep.sort(by[f.sort]);
}

/** Visible row range of a virtual grid, with overscan rows on both sides. last is exclusive. */
export function windowRange(scrollTop: number, viewH: number, rowH: number, rows: number, overscan = 2): { first: number; last: number } {
  if (rows <= 0 || rowH <= 0) return { first: 0, last: 0 };
  const first = Math.min(rows, Math.max(0, Math.floor(Math.max(0, scrollTop) / rowH) - overscan));
  const last = Math.min(rows, Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewH)) / rowH) + overscan);
  return { first, last: Math.max(first, last) };
}
/** Columns and tile size that fill `width`: as many tiles of at least minTile as fit, then stretched (max maxTile). */
export function gridCols(width: number, minTile = 62, gap = 6, maxTile = 84): { cols: number; tile: number } {
  const cols = Math.max(1, Math.floor((width + gap) / (minTile + gap)));
  const tile = Math.min(maxTile, Math.floor((width - (cols - 1) * gap) / cols));
  return { cols, tile };
}

/** What salvaging these items pays (equipped and locked ones are skipped, as the core does). */
export function salvagePreview(g: GearState, ids: Iterable<number>): { n: number; glimmer: number; starsilver: number; skipped: number } {
  let n = 0, glimmer = 0, starsilver = 0, skipped = 0;
  for (const id of ids) {
    const it = itemById(g, id);
    if (!it) continue;
    if (it.locked || isEquipped(g, id)) { skipped++; continue; }
    const v = salvageValue(it);
    n++; glimmer += v.glimmer; starsilver += v.starsilver;
  }
  return { n, glimmer, starsilver, skipped };
}
/** The bulk "Salvage all Common/Uncommon" list (mirrors the core's salvageBelow filter). */
export const belowIds = (g: GearState, rarity: Rarity): number[] =>
  g.items.filter((i) => i.rarity <= rarity && !i.locked && !i.set && !i.unique && !isEquipped(g, i.id)).map((i) => i.id);

// ---------- Compare ----------
/** The slot an item would go into and the item it would replace (rings: an empty ring slot, else the weaker ring). */
export function compareTarget(g: GearState, it: Item): { slot: SlotId; other: Item | null } {
  const kind = kindOf(it);
  if (kind !== 'ring') {
    const slot = kind as SlotId;
    const id = g.equipped[slot];
    if (id === it.id) return { slot, other: it }; // other === it: the item is the one equipped
    return { slot, other: id === null ? null : itemById(g, id) ?? null };
  }
  for (const s of ['ring1', 'ring2'] as SlotId[]) if (g.equipped[s] === it.id) return { slot: s, other: it };
  const a = g.equipped.ring1 === null ? null : itemById(g, g.equipped.ring1) ?? null;
  const b = g.equipped.ring2 === null ? null : itemById(g, g.equipped.ring2) ?? null;
  if (!a) return { slot: 'ring1', other: null };
  if (!b) return { slot: 'ring2', other: null };
  return itemScore(a) <= itemScore(b) ? { slot: 'ring1', other: a } : { slot: 'ring2', other: b };
}
export interface CmpLine { stat: StatId; value: number; delta: number }
/** Every stat either item adds (lines + gems), with the change vs `other` (null = vs nothing). Order: the item's own first. */
export function compareLines(it: Item, other: Item | null): CmpLine[] {
  const a = itemStats(it), b = other && other !== it ? itemStats(other) : {};
  const stats = [...new Set([...Object.keys(a), ...Object.keys(b)])] as StatId[];
  return stats.map((stat) => ({ stat, value: a[stat] ?? 0, delta: other === it ? 0 : (a[stat] ?? 0) - (b[stat] ?? 0) }));
}

// ---------- Hero ----------
/** The 8 paper-doll slots: left column, right column. */
export const DOLL_LEFT: readonly SlotId[] = ['weapon', 'helm', 'armor', 'boots'];
export const DOLL_RIGHT: readonly SlotId[] = ['ring1', 'ring2', 'necklace', 'relic'];
/** Set bonus chips for the equipped gear: pieces worn, and which tier is active. */
export function setChips(g: GearState): { set: D.SetId; n: number; two: boolean; four: boolean }[] {
  const c: Partial<Record<D.SetId, number>> = {};
  for (const it of equippedItems(g)) if (it.set) c[it.set] = (c[it.set] ?? 0) + 1;
  return D.SET_IDS.filter((s) => (c[s] ?? 0) > 0).map((set) => ({ set, n: c[set]!, two: c[set]! >= 2, four: c[set]! >= 4 }));
}

// ---------- Quests ----------
/** Rows in display order: claimable, in progress, claimed (stable inside each group). */
export function questOrder(list: readonly QuestState[]): number[] {
  const rank = (q: QuestState) => (q.claimed ? 2 : q.progress >= q.target ? 0 : 1);
  return list.map((_, i) => i).sort((a, b) => rank(list[a]) - rank(list[b]) || a - b);
}

// ---------- Summons ----------
/** Pulls left until each guarantee ("Epic+ in 4", "Legendary in 37"). */
export const pityLeft = (p: PityState): { epic: number; legend: number } => ({
  epic: Math.max(1, D.PITY.epic - p.sinceEpic), legend: Math.max(1, D.PITY.legendHard - p.sinceLegend),
});
/** The highest rarity of a pull: the beam colour of the reveal. */
export const topRarity = (rs: readonly { rarity: Rarity }[]): Rarity => rs.reduce((m, r) => (r.rarity > m ? r.rarity : m), 0 as Rarity);

// ---------- Trophies ----------
export type TrophyCat = 'all' | 'bosses' | 'climb' | 'gear' | 'gems' | 'login' | 'hidden';
const CAT: Record<string, TrophyCat> = {
  guardianKill: 'bosses', stagesCleared: 'bosses', eliteKill: 'bosses',
  bestFloor: 'climb', bestCombo: 'climb', tap: 'climb', reforge: 'climb', atlasCapstone: 'climb', kill: 'climb',
  items: 'gear', epicItems: 'gear', legendaryItems: 'gear', bestEnchant: 'gear', forged: 'gear', pull: 'gear',
  craft: 'gems', codex: 'gems',
  bestStreak: 'login', loginDays: 'login', dailyDone: 'login', clanJoined: 'login',
};
export const trophyCat = (d: TrophyDef): TrophyCat => (d.hidden ? 'hidden' : d.metric.startsWith('boss') ? 'bosses' : CAT[d.metric] ?? 'climb');
/** Sort: claimable first, then locked by progress (closest first), then claimed. */
export function trophyOrder<T extends { state: 'locked' | 'claimable' | 'claimed'; progress: number; def: TrophyDef }>(rows: readonly T[]): T[] {
  const rank = (r: T) => (r.state === 'claimable' ? 0 : r.state === 'locked' ? 1 : 2);
  return rows.map((r, i) => [r, i] as const).sort(([a, i], [b, j]) => rank(a) - rank(b) || (a.state === 'locked' ? b.progress - a.progress : 0) || i - j).map(([r]) => r);
}
/** The next name colour and how far the score is from it. */
export function nextColor(score: number): { id: string; color: string; need: number } | null {
  const n = D.NAME_COLORS.find((c) => c.score > score);
  return n ? { id: n.id, color: n.color, need: n.score } : null;
}

// ---------- Gems ----------
/** Count of gems in the pouch by type and tier, and the number of codex cells lit. */
export const codexLit = (g: GearState, type: D.GemType, tier: number): boolean => (g.codex[type] & (1 << (tier - 1))) !== 0;
/** How many 3 -> 1 crafts "Craft all" does for one type, cascading upward (each craft's output feeds the next tier). */
export function craftAllPlan(counts: readonly number[], glimmer: number): { crafts: number; glimmer: number } {
  const c = [...counts];
  let crafts = 0, spent = 0;
  for (let t = 1; t < D.GEM_TIERS; t++) {
    while (c[t - 1] >= D.GEM_CRAFT_IN && spent + D.gemCraftCost(t) <= glimmer) {
      c[t - 1] -= D.GEM_CRAFT_IN; c[t]++; crafts++; spent += D.gemCraftCost(t);
    }
  }
  return { crafts, glimmer: spent };
}
