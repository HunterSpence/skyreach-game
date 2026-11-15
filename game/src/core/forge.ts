/**
 * The Forge (v0.2 slice-gear, design §5b): stage materials, refining, and recipes for Epic, Legendary and craft-only
 * Celestial weapons. A recipe needs ALL of: a best floor, named stage bosses and elites beaten, gems of several types at set
 * tiers, stage materials, gold (minutes of income) and Skyhearts. `forgeStatus` is the checklist the UI shows; `forge`
 * crafts only when every line of that same checklist is met.
 */
import type { Rng } from './api';
import * as D from './gear-data';
import type { GearCtx, GearEvent, GearState, MaterialId, Recipe, Res } from './gear-data';
import { addItem, bump, isEquipped, itemById, kindOf, pay, rollItem, ownsUnique } from './gear';
import { eliteName, stageBoss, stageByNumber } from './stages';

export interface Req { kind: 'floor' | 'boss' | 'elite' | 'gem' | 'mat' | 'gold' | 'skyhearts' | 'unique' | 'ascend'; label: string; have: number; need: number; met: boolean; where: string }
export interface ForgeStatus { recipe: Recipe; visible: boolean; hint: string | null; reqs: Req[]; canCraft: boolean; goldCost: number; ascend: boolean }

export const recipeVisible = (g: GearState, r: Recipe): boolean => r.reveal === 0 || g.stageFirsts.includes(r.reveal);
const pct = (p: number) => `${Math.round(p * 100)}%`;
/** Where a material comes from (the checklist's "where to get it"). */
export function whereToGet(m: MaterialId): string {
  const def = D.MATERIALS[m];
  if (def.from) return `Refine ${D.REFINE_IN} ${D.MATERIALS[def.from].name} in the Forge`;
  const [a, b] = def.stages;
  const range = b === Infinity ? `stage ${a}+` : a === b ? `stage ${a} (${stageByNumber(a).name})` : `stages ${a}-${b}`;
  return `${range}: stage boss ${D.MAT_DROP.stageBoss[0]}-${D.MAT_DROP.stageBoss[0] + 1}, elites ${pct(D.MAT_DROP.elite)}, Guardians ${pct(D.MAT_DROP.guardian)}`;
}
/** Where a gem of a type and tier drops (stages whose table has it), or how to craft it. */
export function whereGem(type: D.GemType, tier: number): string {
  const stages = D.GEM_STAGE.map((row, i) => (row.types.includes(type) && (row.tiers[tier - 1] ?? 0) > 0 ? i + 1 : 0)).filter(Boolean);
  const drop = stages.length ? `drops from bosses in stage ${stages[0]}${stages.length > 1 ? `-${stages[stages.length - 1]}${stages[stages.length - 1] === D.GEM_STAGE.length ? '+' : ''}` : ''}` : '';
  const craft = tier > 1 ? `craft ${D.GEM_CRAFT_IN} T${tier - 1}` : '';
  return [drop, craft].filter(Boolean).join(' or ');
}
const matNeed = (n: number, ascend: boolean) => (ascend ? Math.ceil(n / 2) : n);

export function forgeStatus(g: GearState, id: string, ctx: GearCtx, opts: { ascend?: number } = {}): ForgeStatus | null {
  const r = D.RECIPES.find((x) => x.id === id);
  if (!r) return null;
  const visible = recipeVisible(g, r);
  const reqs: Req[] = [];
  const add = (q: Omit<Req, 'met'>, met = q.have >= q.need) => reqs.push({ ...q, met });
  add({ kind: 'floor', label: `Reach floor ${r.floor}`, have: ctx.bestFloor, need: r.floor, where: 'Your best floor (all climbs)' });
  for (const n of r.bosses) {
    const b = stageBoss(n);
    add({ kind: 'boss', label: `Defeat ${b.name}`, have: g.stageFirsts.includes(n) ? 1 : 0, need: 1, where: `Stage ${n} boss, floor ${b.floor}` });
  }
  for (const n of r.elites) {
    const s = stageByNumber(n);
    add({ kind: 'elite', label: `Defeat a ${eliteName(s.first)}`, have: g.eliteFirsts.includes(n) ? 1 : 0, need: 1, where: `Stage ${n} elite: floors ending in 7 (${s.first}-${s.last})` });
  }
  for (const [type, tier, n] of r.gems) {
    add({ kind: 'gem', label: `${n} ${D.GEM[type].name} T${tier}`, have: g.gems[type][tier - 1], need: n, where: whereGem(type, tier) });
  }
  let ascend = false;
  if (opts.ascend !== undefined) {
    const it = itemById(g, opts.ascend);
    const okItem = !!r.ascend && !!it && it.rarity === 4 && kindOf(it) === 'weapon' && !it.locked && !isEquipped(g, it.id);
    add({ kind: 'ascend', label: 'A Legendary weapon to ascend (unequipped, unlocked)', have: okItem ? 1 : 0, need: 1, where: 'Halves every material' });
    ascend = okItem;
  }
  for (const [m, n] of r.mats) add({ kind: 'mat', label: `${matNeed(n, ascend)} ${D.MATERIALS[m].name}`, have: g.mats[m], need: matNeed(n, ascend), where: whereToGet(m) });
  const goldCost = r.goldMinutes * (ctx.goldPerMin ?? 0);
  add({ kind: 'gold', label: `${r.goldMinutes} min of gold income`, have: ctx.gold ?? 0, need: goldCost, where: 'The climb' },
    ctx.goldPerMin !== undefined && ctx.gold !== undefined && ctx.gold >= goldCost);
  if (r.skyhearts > 0) add({ kind: 'skyhearts', label: `${r.skyhearts} Skyhearts`, have: g.wallet.skyhearts, need: r.skyhearts, where: 'Calendar days 7/14/21/28, the 1st of a month, stage bosses, big trophies' });
  // Every recipe forges once (an heirloom, not a farm); a unique also needs no copy owned.
  // INT-CORE fix: "Not forged yet" was failing when the unique was merely OWNED (a summon copy); two rows now, each true to its label.
  const forged = (g.metrics[`forge:${r.id}`] ?? 0) > 0;
  add({ kind: 'unique', label: 'Not forged yet', have: forged ? 0 : 1, need: 1, where: 'Each recipe forges once' });
  if (r.out.unique) {
    const owned = ownsUnique(g, r.out.unique);
    add({ kind: 'unique', label: `No ${D.UNIQUES[r.out.unique].name} owned`, have: owned ? 0 : 1, need: 1, where: 'A unique is one of a kind: salvage the copy you own to forge it' });
  }
  const hint = visible ? null : `Defeat the Stage ${r.reveal} boss (${stageByNumber(r.reveal).name}) to reveal`;
  return { recipe: r, visible, hint, reqs, canCraft: visible && reqs.every((q) => q.met), goldCost, ascend };
}
export const forgeList = (g: GearState, ctx: GearCtx): ForgeStatus[] => D.RECIPES.map((r) => forgeStatus(g, r.id, ctx)!);

/** Crafts when every checklist line is met; consumes each input exactly once. res.goldCost = gold the engine takes. */
export function forge(g: GearState, id: string, ctx: GearCtx, rng: Rng, opts: { ascend?: number } = {}): Res<number> {
  const st = forgeStatus(g, id, ctx, opts);
  if (!st) return { ok: false, events: [], error: 'No such recipe' };
  if (!st.canCraft) return { ok: false, events: [], error: st.visible ? `Missing: ${st.reqs.find((q) => !q.met)!.label}` : st.hint! };
  const r = st.recipe;
  const ev: GearEvent[] = [];
  if (!pay(g, [['skyhearts', r.skyhearts]], ev)) return { ok: false, events: [], error: 'Not enough Skyhearts' }; // unreachable: checked
  for (const [type, tier, n] of r.gems) g.gems[type][tier - 1] -= n;
  for (const [m, n] of r.mats) g.mats[m] -= matNeed(n, st.ascend);
  if (st.ascend) {
    const old = itemById(g, opts.ascend!)!;
    for (const s of old.sockets) if (s) g.gems[s[0]][s[1] - 1]++;
    g.items = g.items.filter((i) => i.id !== old.id);
  }
  const it = addItem(g, rollItem({ rarity: r.out.rarity, ilvl: D.ilvlFor(ctx.bestFloor), base: r.out.base, kind: 'weapon', set: r.out.set ?? null, unique: r.out.unique ?? null }, rng), `forge:${id}`, ev);
  if (it) it.locked = true; // a forged item is never salvaged by a bulk action
  ev.push({ t: 'forge', recipe: id, id: it?.id ?? 0 });
  bump(g, 'forged', 1, ev);
  bump(g, `forge:${id}`, 1, ev);
  return { ok: true, events: ev, goldCost: st.goldCost, value: it?.id };
}

/** Refines shards: REFINE_IN shards + Glimmer -> 1 bar of the same stage row. */
export function refine(g: GearState, shard: MaterialId, count = 1): Res {
  const def = D.MATERIALS[shard];
  if (!def?.refined || !(count >= 1)) return { ok: false, events: [], error: 'Not a shard' };
  const n = Math.floor(count);
  if (g.mats[shard] < D.REFINE_IN * n) return { ok: false, events: [], error: `Need ${D.REFINE_IN * n}` };
  const ev: GearEvent[] = [];
  if (!pay(g, [['glimmer', D.refineGlimmer(def.stages[0]) * n]], ev)) return { ok: false, events: [], error: 'Not enough Glimmer' };
  g.mats[shard] -= D.REFINE_IN * n;
  g.mats[def.refined] += n;
  ev.push({ t: 'mat', mat: shard, n: -D.REFINE_IN * n, src: 'refine' }, { t: 'mat', mat: def.refined, n, src: 'refine' });
  return { ok: true, events: ev };
}
