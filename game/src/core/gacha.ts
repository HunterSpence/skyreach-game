/**
 * Summons (v0.2 slice-gear, design §6). Earned currency only: there is no purchase flow anywhere. Odds are published, with
 * the exact pity-inclusive rates from the pity chain's stationary distribution.
 */
import type { Rng } from './api';
import * as D from './gear-data';
import type { BannerId, GearCtx, GearEvent, GearState, LegendUniqueId, PityState, Rarity, Res, SetId, SlotKind, UniqueId } from './gear-data';
import { addItem, bump, ownsUnique, pay, pickOne, rollItem } from './gear';

/** Legendary chance on the n-th pull since the last Legendary (n = sinceLegend + 1). */
export function legendRate(n: number): number {
  if (n >= D.PITY.legendHard) return 1;
  if (n >= D.PITY.legendSoft) return Math.min(1, D.SUMMON_ODDS[4] + D.PITY.softStep * (n - D.PITY.legendSoft + 1));
  return D.SUMMON_ODDS[4];
}
/** Rarity probabilities for the next pull from a pity state. */
export function pullOdds(p: Pick<PityState, 'sinceEpic' | 'sinceLegend'>): number[] {
  const pL = legendRate(p.sinceLegend + 1);
  if (p.sinceEpic + 1 >= D.PITY.epic) return [0, 0, 0, 1 - pL, pL];
  const k = (1 - pL) / (1 - D.SUMMON_ODDS[4]);
  return [0, D.SUMMON_ODDS[1] * k, D.SUMMON_ODDS[2] * k, D.SUMMON_ODDS[3] * k, pL];
}
/** Draws a rarity and advances the counters. pity = which guarantee raised the odds, for the reveal's "Pity" tag. */
export function drawRarity(p: PityState, rng: Rng): { rarity: Rarity; pity: 'epic' | 'legend' | null } {
  const odds = pullOdds(p);
  const legendPity = odds[4] > D.SUMMON_ODDS[4];
  const epicPity = p.sinceEpic + 1 >= D.PITY.epic;
  const x = rng();
  let r = 4 as Rarity;
  let acc = 0;
  for (let i = 1; i <= 4; i++) { acc += odds[i]; if (x < acc) { r = i as Rarity; break; } }
  p.pulls++;
  if (r === 4) { p.sinceLegend = 0; p.sinceEpic = 0; } else if (r === 3) { p.sinceEpic = 0; p.sinceLegend++; } else { p.sinceEpic++; p.sinceLegend++; }
  return { rarity: r, pity: r === 4 && legendPity ? 'legend' : r === 3 && epicPity ? 'epic' : null };
}

// ---------- Published odds ----------
let effCache: { rates: number[]; perLegend: number } | null = null;
/** Pity-inclusive long-run rates by rarity and mean pulls per Legendary (exact: stationary distribution of the chain). */
export function effectiveOdds(): { rates: number[]; perLegend: number } {
  if (effCache) return effCache;
  const E = D.PITY.epic, L = D.PITY.legendHard;
  let pi = new Float64Array(E * L);
  pi[0] = 1;
  for (let it = 0; it < 4000; it++) {
    const next = new Float64Array(E * L);
    for (let e = 0; e < E; e++) for (let l = 0; l < L; l++) {
      const w = pi[e * L + l];
      if (!w) continue;
      const o = pullOdds({ sinceEpic: e, sinceLegend: l });
      next[0] += w * o[4];
      if (l + 1 < L) {
        next[0 * L + l + 1] += w * o[3];
        if (e + 1 < E) next[(e + 1) * L + l + 1] += w * (o[1] + o[2]);
      }
    }
    pi = next;
  }
  const rates = [0, 0, 0, 0, 0];
  for (let e = 0; e < E; e++) for (let l = 0; l < L; l++) pullOdds({ sinceEpic: e, sinceLegend: l }).forEach((p, r) => { rates[r] += pi[e * L + l] * p; });
  let perLegend = 0, alive = 1;
  for (let n = 1; alive > 1e-15; n++) { perLegend += alive; alive *= 1 - legendRate(n); }
  return (effCache = { rates, perLegend });
}
/** Every odd the summon screen shows: per rarity, per slot kind inside a rarity (equal), and per unique inside Legendary. */
export function oddsDetail(banner: BannerId, week: number): {
  base: readonly number[]; effective: number[]; perLegend: number; perKind: number; uniques: { id: UniqueId; p: number }[]; featured: { set: SetId; unique: LegendUniqueId } | null;
} {
  const eff = effectiveOdds();
  const base = D.SUMMON_ODDS;
  const feat = banner === 'featured' ? D.featuredFor(week) : null;
  // Standard: a Legendary is unique with UNIQUE_CHANCE, each unique equally likely. Featured: half are the featured unique
  // (the guarantee lifts its long-run share to 2/3 of Legendaries), the rest roll like the standard among the others.
  const uniques = feat
    ? [{ id: feat.unique as UniqueId, p: base[4] * (2 / 3) }, ...D.LEGEND_UNIQUE_IDS.filter((u) => u !== feat.unique).map((id) => ({ id: id as UniqueId, p: base[4] * (1 / 3) * D.UNIQUE_CHANCE / (D.LEGEND_UNIQUE_IDS.length - 1) }))]
    : D.LEGEND_UNIQUE_IDS.map((id) => ({ id: id as UniqueId, p: base[4] * D.UNIQUE_CHANCE / D.LEGEND_UNIQUE_IDS.length }));
  return { base, effective: eff.rates, perLegend: eff.perLegend, perKind: 1 / D.SLOT_KINDS.length, uniques, featured: feat };
}

// ---------- Pulling ----------
export interface PullResult { rarity: Rarity; id: number | null; pity: 'epic' | 'legend' | null; featured: boolean; dupe: boolean }
/** Cost of `count` pulls now: the free daily pull, then Summon Sigils (standard), then the banner currency. */
export function pullCost(g: GearState, banner: BannerId, count: 1 | 10): { free: number; sigils: number; cur: D.Currency; n: number } {
  const b = D.BANNER[banner];
  const free = banner === 'standard' && count === 1 && g.daily.freePull ? 1 : 0;
  const sigils = b.sigils ? Math.min(g.wallet.sigils, count - free) : 0;
  const left = count - free - sigils;
  return { free, sigils, cur: b.cur, n: left === 10 ? b.ten : left * b.cost };
}
export function pull(g: GearState, banner: BannerId, count: 1 | 10, ctx: GearCtx, rng: Rng): Res<PullResult[]> {
  if (count !== 1 && count !== 10) return { ok: false, events: [], error: 'Pull 1 or 10' };
  const c = pullCost(g, banner, count);
  const ev: GearEvent[] = [];
  if (!pay(g, [['sigils', c.sigils], [c.cur, c.n]], ev)) return { ok: false, events: [], error: `Not enough ${c.cur}` };
  if (c.free) g.daily.freePull = false;
  const p = g.pity[banner];
  const feat = banner === 'featured' ? D.featuredFor(g.daily.week) : null;
  const out: PullResult[] = [];
  for (let i = 0; i < count; i++) {
    const { rarity, pity } = drawRarity(p, rng);
    let set: SetId | 'roll' = 'roll';
    let unique: UniqueId | 'roll' | null = 'roll';
    let featured = false;
    if (feat && rarity >= 2 && rng() < D.FEATURED_SET_RATE) { set = feat.set; featured = true; }
    if (feat && rarity === 4) {
      if (p.guaranteed || rng() < 0.5) { set = feat.set; unique = feat.unique; featured = true; p.guaranteed = false; }
      else {
        p.guaranteed = true;
        unique = rng() < D.UNIQUE_CHANCE ? pickOne(D.LEGEND_UNIQUE_IDS.filter((u) => u !== feat.unique), rng) : null;
      }
    }
    const dupe = typeof unique === 'string' && unique !== 'roll' && ownsUnique(g, unique);
    const it = addItem(g, rollItem({ rarity, ilvl: D.ilvlFor(ctx.bestFloor), set, unique }, rng), `summon:${banner}`, ev);
    out.push({ rarity, id: it?.id ?? null, pity, featured, dupe: dupe || (it === null && rarity === 4 && !!unique) });
  }
  bump(g, 'pull', count, ev);
  if (count === 10 && out.filter((r) => r.rarity === 4).length >= 2) bump(g, 'doubleLegend', 1, ev);
  return { ok: true, events: ev, value: out };
}

/** The Legendary selector: a chosen unique, or a chosen slot + set at Legendary, for Skyhearts. */
export function buySelector(g: GearState, choice: { unique: LegendUniqueId } | { kind: SlotKind; set: SetId }, ctx: GearCtx, rng: Rng): Res<number> {
  if ('unique' in choice && ownsUnique(g, choice.unique)) return { ok: false, events: [], error: 'Already owned' };
  const ev: GearEvent[] = [];
  if (!pay(g, [['skyhearts', D.SELECTOR_SKYHEARTS]], ev)) return { ok: false, events: [], error: 'Not enough Skyhearts' };
  const spec = 'unique' in choice
    ? { rarity: 4 as Rarity, ilvl: D.ilvlFor(ctx.bestFloor), unique: choice.unique, set: 'roll' as const }
    : { rarity: 4 as Rarity, ilvl: D.ilvlFor(ctx.bestFloor), kind: choice.kind, set: choice.set, unique: null };
  const it = addItem(g, rollItem(spec, rng), 'selector', ev);
  return { ok: true, events: ev, value: it?.id };
}
