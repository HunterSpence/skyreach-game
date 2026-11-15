/**
 * Hero talents (v0.2 slice-roster): hero XP and levels, the point economy, allocation with keystone rules, respec, path finding and
 * the recommended-path planner. Pure. Design: docs/design/2026-11-14-roster-pets-talents.md §3.
 */
import type { Patch, TalentProc } from './allies-data';
import {
  HERO_MAX_LEVEL, HERO_RESPEC, HUB_ID, MAX_KEYSTONES, PRESETS, STAGE_POINT_MAX, TROPHY_POINT_MAX, heroXpToNext, siblingKeystone, talentGraph,
} from './talents-data';
import type { PresetId, TalentNode } from './talents-data';
import type { HeroState, RosterCtx, RosterEvent, RosterResult } from './roster-codec';

// ---------- Points ----------
/** Points a hero has in all: one per level after 1, one per 10 levels, stage-boss first kills (1..11) and trophy grants. */
export function heroPoints(h: Pick<HeroState, 'level' | 'stages' | 'trophy'>): number {
  const stages = h.stages.filter((s) => s >= 1 && s <= STAGE_POINT_MAX).length;
  return h.level - 1 + Math.floor(h.level / 10) + stages + Math.min(TROPHY_POINT_MAX, h.trophy);
}
export function heroSpent(ids: readonly string[]): number {
  const g = talentGraph();
  let n = 0;
  for (const id of ids) n += g.byId.get(id)?.cost ?? 0;
  return n;
}
export const heroFree = (h: HeroState): number => heroPoints(h) - heroSpent(h.talents);

// ---------- XP ----------
/** Level and leftover XP for a lifetime XP total (the v0.1 migration). */
export function levelForXp(total: number): { level: number; xp: number } {
  let level = 1;
  let xp = Math.max(0, Number.isFinite(total) ? total : 0);
  while (level < HERO_MAX_LEVEL && xp >= heroXpToNext(level)) { xp -= heroXpToNext(level); level++; }
  return { level, xp: level === HERO_MAX_LEVEL ? 0 : xp };
}
/** Total XP from level 1 to reach `level` (tests and the budget doc). */
export function xpToReach(level: number): number {
  let t = 0;
  for (let l = 1; l < Math.min(level, HERO_MAX_LEVEL); l++) t += heroXpToNext(l);
  return t;
}
export function addHeroXp(h: HeroState, amount: number, ev: RosterEvent[]): void {
  if (!(amount > 0) || h.level >= HERO_MAX_LEVEL) return;
  h.xp += amount;
  while (h.level < HERO_MAX_LEVEL && h.xp >= heroXpToNext(h.level)) {
    h.xp -= heroXpToNext(h.level);
    h.level++;
    ev.push({ t: 'heroLevel', level: h.level, points: heroFree(h) });
  }
  if (h.level >= HERO_MAX_LEVEL) h.xp = 0;
}

// ---------- Graph rules ----------
const keystones = (ids: Iterable<string>): TalentNode[] => {
  const g = talentGraph();
  const out: TalentNode[] = [];
  for (const id of ids) { const n = g.byId.get(id); if (n?.kind === 'keystone') out.push(n); }
  return out;
};
/** Why this allocation set is not legal (unknown ids, no hub, a disconnected node, keystone rules), or []. Budget is separate. */
export function talentNotes(ids: readonly string[]): string[] {
  const g = talentGraph();
  const notes: string[] = [];
  const set = new Set(ids);
  if (set.size !== ids.length) notes.push('duplicate node');
  for (const id of set) if (!g.byId.has(id)) notes.push(`unknown node ${id}`);
  if (!set.has(HUB_ID)) notes.push('no hub');
  // Connectivity: BFS from the hub over allocated nodes only.
  const seen = new Set<string>();
  if (set.has(HUB_ID)) {
    const q = [HUB_ID];
    seen.add(HUB_ID);
    while (q.length) {
      const n = g.byId.get(q.pop()!)!;
      for (const j of g.adj[n.i]) { const id = g.nodes[j].id; if (set.has(id) && !seen.has(id)) { seen.add(id); q.push(id); } }
    }
  }
  for (const id of set) if (g.byId.has(id) && !seen.has(id)) notes.push(`orphan ${id}`);
  const ks = keystones(set);
  if (ks.length > MAX_KEYSTONES) notes.push(`more than ${MAX_KEYSTONES} keystones`);
  for (const k of ks) if (set.has(siblingKeystone(k)!) && k.key === 'ka') notes.push(`both keystones of ${k.branch}`);
  return notes;
}
/** Why `id` cannot be allocated next to `alloc` now (ignoring points), or null. */
export function blockReason(alloc: ReadonlySet<string>, id: string): string | null {
  const g = talentGraph();
  const n = g.byId.get(id);
  if (!n) return 'Unknown node';
  if (alloc.has(id)) return 'Already learned';
  if (n.kind === 'keystone') {
    const sib = siblingKeystone(n);
    if (sib && alloc.has(sib)) return `Excludes ${g.byId.get(sib)!.name}`;
    if (keystones(alloc).length >= MAX_KEYSTONES) return `At most ${MAX_KEYSTONES} keystones`;
  }
  return null;
}
/** Cheapest chain of unallocated nodes that connects `target` to the allocated set (in allocation order), or null. */
export function pathTo(alloc: ReadonlySet<string>, target: string): string[] | null {
  const g = talentGraph();
  const t = g.byId.get(target);
  if (!t || blockReason(alloc, target)) return t && alloc.has(target) ? [] : null;
  // Dijkstra on node cost from every allocated node (costs are 1 or 2; the graph is tiny).
  const dist = new Map<number, number>();
  const prev = new Map<number, number>();
  const open: number[] = [];
  for (const id of alloc) { const n = g.byId.get(id); if (n) { dist.set(n.i, 0); open.push(n.i); } }
  while (open.length) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (dist.get(open[k])! < dist.get(open[bi])!) bi = k;
    const u = open.splice(bi, 1)[0];
    if (u === t.i) break;
    for (const v of g.adj[u]) {
      const vn = g.nodes[v];
      if (alloc.has(vn.id)) continue;
      if (vn.kind === 'keystone' && v !== t.i) continue; // keystones are leaves: never a waypoint
      const d = dist.get(u)! + vn.cost;
      if (d < (dist.get(v) ?? Infinity)) { dist.set(v, d); prev.set(v, u); if (!open.includes(v)) open.push(v); }
    }
  }
  if (!prev.has(t.i)) return null;
  const path: string[] = [];
  for (let c: number | undefined = t.i; c !== undefined && !alloc.has(g.nodes[c].id); c = prev.get(c)) path.push(g.nodes[c].id);
  return path.reverse();
}

// ---------- Actions ----------
/** Allocates nodes in order (atomic): each must touch the set built so far, pass the keystone rules and fit the free points. */
export function allocHero(h: HeroState, ids: readonly string[]): RosterResult {
  if (!ids.length) return { ok: false, events: [], error: 'Nothing to learn' };
  const g = talentGraph();
  const set = new Set(h.talents);
  let cost = 0;
  for (const id of ids) {
    const why = blockReason(set, id);
    if (why) return { ok: false, events: [], error: why };
    const n = g.byId.get(id)!;
    if (!g.adj[n.i].some((j) => set.has(g.nodes[j].id))) return { ok: false, events: [], error: 'Not connected to your path' };
    cost += n.cost;
    set.add(id);
  }
  if (cost > heroFree(h)) return { ok: false, events: [], error: `Needs ${cost} points` };
  h.talents.push(...ids);
  return { ok: true, events: ids.map((node) => ({ t: 'talent' as const, tree: 'hero' as const, node })) };
}
export const freeRespecIn = (h: HeroState, day: number): number => Math.max(0, h.respecDay + HERO_RESPEC.days - day);
export const heroRespecCost = (ctx: Pick<RosterCtx, 'goldPerMin'>): number =>
  Math.max(HERO_RESPEC.min, Math.ceil(HERO_RESPEC.minutes * Math.max(0, ctx.goldPerMin || 0)));
/** Clears every node (the hub stays). Free once per HERO_RESPEC.days, else costs gold (returned in `gold` for the host). */
export function respecHero(h: HeroState, ctx: RosterCtx): RosterResult {
  if (h.talents.length <= 1) return { ok: false, events: [], error: 'Nothing to reset' };
  const free = freeRespecIn(h, ctx.day) === 0;
  const gold = free ? 0 : heroRespecCost(ctx);
  if (!free && !(ctx.gold >= gold)) return { ok: false, events: [], error: 'Not enough gold' };
  if (free) h.respecDay = ctx.day;
  h.talents = [HUB_ID];
  h.respecs++;
  return { ok: true, events: [{ t: 'respec', tree: 'hero', gold }], gold: gold || undefined };
}

// ---------- Effects ----------
export interface HeroPatch { add: Patch; mul: Patch; procs: TalentProc[] }
/** Sum of every allocated node: additive shares add, keystone multipliers multiply, procs merge (numbers add). */
export function heroPatch(ids: readonly string[]): HeroPatch {
  const g = talentGraph();
  const add: Patch = {};
  const mul: Patch = {};
  const procs: TalentProc[] = [];
  for (const id of ids) {
    const e = g.byId.get(id)?.eff;
    if (!e) continue;
    for (const [k, v] of Object.entries(e.add ?? {}) as [keyof Patch, number][]) add[k] = (add[k] ?? 0) + v;
    for (const [k, v] of Object.entries(e.mul ?? {}) as [keyof Patch, number][]) mul[k] = (mul[k] ?? 1) * v;
    if (e.proc) mergeProc(procs, e.proc);
  }
  return { add, mul, procs };
}
/** Each proc t at most once; numeric fields add when the same t comes twice. */
export function mergeProc(list: TalentProc[], p: TalentProc): void {
  const have = list.find((q) => q.t === p.t) as Record<string, number | string> | undefined;
  if (!have) { list.push({ ...p }); return; }
  for (const [k, v] of Object.entries(p)) if (typeof v === 'number') have[k] = (have[k] as number) + v;
}

// ---------- Recommended paths ----------
/** The preset's plan for `points` points from `start` (allocation order, excluding `start`). Deterministic. A target list may be
 *  passed instead of a preset id (the balance test's idle build). */
export function recommendedPath(preset: PresetId | readonly string[], points: number, start: readonly string[] = [HUB_ID]): string[] {
  const g = talentGraph();
  const alloc = new Set(start);
  const out: string[] = [];
  let left = points;
  const take = (path: readonly string[]): void => {
    for (const id of path) {
      const c = g.byId.get(id)!.cost;
      if (c > left || blockReason(alloc, id)) return;
      alloc.add(id); out.push(id); left -= c;
    }
  };
  const targets: readonly string[] = typeof preset === 'string' ? PRESETS[preset].targets : preset;
  for (const t of targets) {
    if (left <= 0) break;
    const p = pathTo(alloc, t);
    if (p) take(p);
  }
  // Leftover points: the nearest open non-keystone node of the preset's branches (closest to the hub first), then of any branch.
  const branches = new Set(targets.map((t) => t.split('.')[0]));
  const nearest = (mine: boolean): TalentNode | null => {
    let best: TalentNode | null = null;
    for (const n of g.nodes) {
      if (alloc.has(n.id) || n.kind === 'keystone' || n.cost > left || (mine && !branches.has(String(n.branch)))) continue;
      if (!g.adj[n.i].some((j) => alloc.has(g.nodes[j].id))) continue;
      if (!best || Math.hypot(n.x, n.y) < Math.hypot(best.x, best.y)) best = n;
    }
    return best;
  };
  while (left > 0) {
    const best = nearest(true) ?? nearest(false);
    if (!best) break;
    take([best.id]);
  }
  return out;
}
