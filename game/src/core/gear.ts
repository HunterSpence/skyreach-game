/**
 * Gear core (v0.2 slice-gear, design §2-3, §9): new state, item rolls and stat values, inventory, wallet, rewards, caches,
 * equipping, set bonuses, GearMods, the power multiples and the shared metric counter (trophies + quests).
 * Pure: every reducer mutates the GearState it gets and returns its events; randomness arrives as an Rng.
 */
import type { Rng } from './api';
import * as D from './gear-data';
import type {
  CacheGrade, Currency, GearCtx, GearEvent, GearMods, GearProc, GearState, GemType, Item, Line, ModPatch, Rarity, Res,
  Reward, SetId, SlotId, SlotKind, StatId, UniqueId,
} from './gear-data';

// ---------- small helpers ----------
export const round3 = (x: number): number => Math.round(x * 1000) / 1000;
/** Index drawn with probability weights[i] / sum (sum > 0). */
export function pickWeighted(weights: readonly number[], rng: Rng): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i];
    if (x < 0 && weights[i] > 0) return i;
  }
  for (let i = weights.length - 1; i >= 0; i--) if (weights[i] > 0) return i; // float edge: x landed on the total
  return 0;
}
export const pickOne = <T>(xs: readonly T[], rng: Rng): T => xs[Math.min(xs.length - 1, Math.floor(rng() * xs.length))];
const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);

// ---------- New state ----------
export function newGearState(seed: number): GearState {
  const gems = {} as GearState['gems'];
  const codex = {} as GearState['codex'];
  for (const t of D.GEM_TYPES) { gems[t] = zeros(D.GEM_TIERS); codex[t] = 0; }
  const mats = Object.fromEntries(D.MATERIAL_IDS.map((m) => [m, 0])) as GearState['mats'];
  const pity = (): D.PityState => ({ pulls: 0, sinceEpic: 0, sinceLegend: 0, guaranteed: false });
  return {
    v: 1, seed: seed >>> 0, nextId: 1, items: [],
    equipped: { weapon: null, helm: null, armor: null, boots: null, ring1: null, ring2: null, necklace: null, relic: null },
    wallet: { skyglass: 0, glimmer: 0, starsilver: 0, skyhearts: 0, keys: 0, sigils: 0 },
    caches: { drift: 0, gale: 0, zenith: 0 }, cacheLevel: 1, gems, codex, mats,
    pity: { standard: pity(), featured: pity() },
    daily: { day: -1, quests: [], bonus: false, freePull: false, week: -1, weekly: [], weeklyBonus: false },
    login: { claimed: 0, lastDay: -1, streak: 0, bestStreak: 0 },
    clock: { hw: 0 }, drops: { day: -1, caches: 0, gems: 0, mats: 0 },
    stageFirsts: [], eliteFirsts: [], trader: { week: -1, bought: {} },
    metrics: {}, trophies: {}, title: null, color: null, autoSalvage: -1, welcomed: false,
  };
}

// ---------- Stat values (design §3.3) ----------
/** value = lerp(range[role], roll) x rarity mult x (scales ? ilvlMult : 1) x (1 + growth[role] x plus). */
export function statValue(stat: StatId, role: 'main' | 'sub', rarity: Rarity, ilvl: number, roll: number, plus: number): number {
  const s = D.STAT[stat];
  const [lo, hi] = s[role];
  return (lo + (hi - lo) * roll) * D.RARITY[rarity].mult * (s.scales ? D.ilvlMult(ilvl) : 1) * (1 + D.ENCH_GROWTH[role] * plus);
}
export const gemValue = (type: GemType, tier: number): Partial<Record<StatId, number>> => {
  const out: Partial<Record<StatId, number>> = {};
  for (const [k, v] of Object.entries(D.GEM[type].adds)) out[k as StatId] = (v as number) * D.GEM_GROWTH ** (tier - 1);
  return out;
};
export interface StatLine { stat: StatId; value: number; role: 'main' | 'sub' }
export const itemLines = (it: Item): StatLine[] => [
  { stat: it.main.stat, role: 'main', value: statValue(it.main.stat, 'main', it.rarity, it.ilvl, it.main.roll, it.plus) },
  ...it.subs.map((l): StatLine => ({ stat: l.stat, role: 'sub', value: statValue(l.stat, 'sub', it.rarity, it.ilvl, l.roll, it.plus) })),
];
/** Every stat the item adds, lines and gems together. */
export function itemStats(it: Item): Partial<Record<StatId, number>> {
  const out: Partial<Record<StatId, number>> = {};
  const add = (s: StatId, v: number) => { out[s] = (out[s] ?? 0) + v; };
  for (const l of itemLines(it)) add(l.stat, l.value);
  for (const g of it.sockets) if (g) for (const [s, v] of Object.entries(gemValue(g[0], g[1]))) add(s as StatId, v as number);
  return out;
}
export const kindOf = (it: Item): SlotKind => (it.unique ? D.UNIQUES[it.unique].kind : D.BASES[it.base].kind);
export function itemName(it: Item): string {
  if (it.unique) return D.UNIQUES[it.unique].name;
  const base = D.BASES[it.base].name;
  return it.set ? `${D.SETS[it.set].name} ${base}` : base;
}
export const socketCount = (r: Rarity, extra: boolean): number => D.RARITY[r].sockets + (extra ? 1 : 0);
/** The "Power" number on an item card; weights let a profile prefer stats (equipBest). */
export function itemScore(it: Item, weight: (s: StatId) => number = () => 1): number {
  let p = 0;
  for (const [s, v] of Object.entries(itemStats(it))) p += (v as number) * D.SCORE_PER[s as StatId] * weight(s as StatId);
  if (it.set) p += D.SCORE_SET_PIECE;
  if (it.unique) p += D.SCORE_UNIQUE[it.rarity];
  return Math.round(p);
}
/** The unique's effect at the item's enchant level: breakpoints at +10 and at the rarity's cap. */
export function procOf(it: Item): GearProc | null {
  if (!it.unique) return null;
  const tier = it.plus >= D.RARITY[it.rarity].cap ? 2 : it.plus >= 10 ? 1 : 0;
  return D.UNIQUES[it.unique].procs[tier];
}

// ---------- Rolling items ----------
export interface ItemSpec {
  rarity: Rarity; ilvl: number; kind?: SlotKind; base?: string;
  /** 'roll' = SET_CHANCE; a SetId forces it; null/undefined = none. */
  set?: SetId | null | 'roll';
  /** 'roll' = a Legendary rolls UNIQUE_CHANCE; an id forces it. */
  unique?: UniqueId | null | 'roll';
}
/** A new item (id 0 until addItem). A fixed number of rng calls per branch, so seeds replay. */
export function rollItem(spec: ItemSpec, rng: Rng): Item {
  const r = spec.rarity;
  let unique: UniqueId | null = spec.unique && spec.unique !== 'roll' ? spec.unique : null;
  if (spec.unique === 'roll' && r === 4 && rng() < D.UNIQUE_CHANCE) unique = pickOne(D.LEGEND_UNIQUE_IDS, rng);
  const u = unique ? D.UNIQUES[unique] : null;
  const kind: SlotKind = u ? u.kind : spec.kind ?? pickOne(D.SLOT_KINDS, rng);
  const base = unique ?? spec.base ?? pickOne(D.BASE_IDS.filter((b) => D.BASES[b].kind === kind), rng);
  const maxed = r === D.CELESTIAL;
  const mainStat = u ? u.main : pickOne(D.MAIN_POOL[kind], rng);
  const main: Line = { stat: mainStat, roll: maxed ? 1 : round3(rng()) };
  let subs: Line[];
  if (u?.subs) subs = u.subs.map((stat) => ({ stat, roll: maxed ? 1 : round3(rng()) }));
  else {
    subs = [];
    const pool = D.STAT_IDS.filter((s) => s !== mainStat);
    for (let i = 0; i < D.RARITY[r].subs; i++) {
      const left = pool.filter((s) => !subs.some((l) => l.stat === s));
      const stat = left[pickWeighted(left.map((s) => D.STAT[s].weight), rng)];
      subs.push({ stat, roll: round3(rng()) });
    }
  }
  let set: SetId | null = u?.set ?? null;
  if (!set && spec.set === 'roll') set = rng() < D.SET_CHANCE[r] ? pickOne(D.SET_IDS, rng) : null;
  else if (!set && spec.set && spec.set !== 'roll') set = spec.set;
  return {
    id: 0, base, rarity: r, ilvl: Math.min(D.MAX_ILVL, Math.max(1, Math.floor(spec.ilvl))), main, subs, set, unique,
    plus: 0, fails: 0, reshapes: 0, spent: { glimmer: 0, starsilver: 0 }, sockets: Array.from({ length: socketCount(r, false) }, () => null),
    extraSocket: false, locked: false, fresh: true,
  };
}

// ---------- Inventory ----------
export const itemById = (g: GearState, id: number): Item | undefined => g.items.find((i) => i.id === id);
export const isEquipped = (g: GearState, id: number): boolean => D.SLOT_IDS.some((s) => g.equipped[s] === id);
export const ownsUnique = (g: GearState, u: UniqueId): boolean => g.items.some((i) => i.unique === u);
export function salvageValue(it: Item): { glimmer: number; starsilver: number } {
  const [gl, ss] = D.RARITY[it.rarity].salvage;
  return {
    glimmer: Math.round(gl * (1 + it.ilvl / 100)) + Math.round(D.SALVAGE_REFUND * it.spent.glimmer),
    starsilver: ss + Math.round(D.SALVAGE_REFUND * it.spent.starsilver),
  };
}
/** Salvage items (never equipped or locked ones; those ids are skipped). Gems return to the pouch. */
export function salvageItems(g: GearState, ids: readonly number[], ev: GearEvent[], auto?: 'cap' | 'setting'): number[] {
  const done: number[] = [];
  let glimmer = 0;
  let starsilver = 0;
  for (const id of ids) {
    const it = itemById(g, id);
    if (!it || it.locked || isEquipped(g, id)) continue;
    const v = salvageValue(it);
    glimmer += v.glimmer;
    starsilver += v.starsilver;
    for (const s of it.sockets) if (s) g.gems[s[0]][s[1] - 1]++;
    g.items = g.items.filter((i) => i.id !== id);
    done.push(id);
  }
  if (!done.length) return done;
  addCur(g, 'glimmer', glimmer, ev);
  addCur(g, 'starsilver', starsilver, ev);
  ev.push({ t: 'salvage', ids: done, glimmer, starsilver, ...(auto ? { auto } : {}) });
  bump(g, 'salvage', done.length, ev);
  return done;
}
/** Adds a rolled item: a duplicate unique converts to dust; auto-salvage and the inventory cap apply. Returns the stored item. */
export function addItem(g: GearState, it: Item, src: string, ev: GearEvent[]): Item | null {
  if (it.unique && ownsUnique(g, it.unique)) {
    addCur(g, 'glimmer', D.DUPE_DUST.glimmer, ev);
    addCur(g, 'starsilver', D.DUPE_DUST.starsilver, ev);
    ev.push({ t: 'salvage', ids: [], glimmer: D.DUPE_DUST.glimmer, starsilver: D.DUPE_DUST.starsilver, auto: 'dupe' });
    return null;
  }
  it.id = g.nextId++;
  bump(g, 'items', 1, ev);
  if (it.rarity >= 3) bump(g, 'epicItems', 1, ev);
  if (it.rarity >= 4) bump(g, 'legendaryItems', 1, ev);
  g.items.push(it);
  ev.push({ t: 'item', id: it.id, rarity: it.rarity, src });
  const keep = it.set || it.unique;
  if (!keep && it.rarity <= g.autoSalvage) { salvageItems(g, [it.id], ev, 'setting'); return null; }
  if (g.items.length > D.INVENTORY_CAP) { salvageItems(g, [it.id], ev, 'cap'); return null; }
  return it;
}

// ---------- Wallet ----------
export function addCur(g: GearState, cur: Currency, n: number, ev: GearEvent[]): void {
  if (!(n > 0)) return;
  const before = g.wallet[cur];
  g.wallet[cur] = Math.min(D.CURRENCY_CAP, before + Math.floor(n));
  if (g.wallet[cur] !== before) ev.push({ t: 'cur', cur, n: g.wallet[cur] - before });
}
export type Cost = readonly (readonly [Currency, number])[];
export const canPay = (g: GearState, cost: Cost): boolean => cost.every(([c, n]) => g.wallet[c] >= n);
/** Takes the whole cost or nothing. */
export function pay(g: GearState, cost: Cost, ev: GearEvent[]): boolean {
  if (!canPay(g, cost)) return false;
  for (const [c, n] of cost) if (n > 0) { g.wallet[c] -= n; ev.push({ t: 'cur', cur: c, n: -n }); }
  return true;
}
/** Skyheart prices charged outside the gear layer (e.g. the Sky Atlas re-pick). */
export function spendSkyhearts(g: GearState, what: keyof typeof D.SKYHEART_PRICE): Res {
  const ev: GearEvent[] = [];
  return pay(g, [['skyhearts', D.SKYHEART_PRICE[what]]], ev) ? { ok: true, events: ev } : { ok: false, events: [], error: 'Not enough Skyhearts' };
}

// ---------- Gems in the pouch (shared by drops, rewards, crafting) ----------
export function addGem(g: GearState, type: GemType, tier: number, n: number, src: string, ev: GearEvent[]): void {
  if (n <= 0) return;
  const bit = 1 << (tier - 1);
  const first = (g.codex[type] & bit) === 0;
  g.gems[type][tier - 1] = Math.min(D.CURRENCY_CAP, g.gems[type][tier - 1] + n);
  g.codex[type] |= bit;
  ev.push({ t: 'gem', gem: type, tier, n, src, first });
  if (first) bump(g, 'codex', codexCount(g), ev);
  if (tier === D.GEM_TIERS) bump(g, 't8Gem', 1, ev);
}
export const codexCount = (g: GearState): number =>
  D.GEM_TYPES.reduce((t, k) => { let b = g.codex[k], c = 0; while (b) { c += b & 1; b >>= 1; } return t + c; }, 0);

// ---------- Rewards ----------
/** Grants rewards. `mult` scales Skyglass, Glimmer, Starsilver and gold (the login streak bonus). res.gold = minutes. */
export function grant(g: GearState, rewards: readonly Reward[], ctx: GearCtx, rng: Rng, src: string, mult = 1): Res {
  const ev: GearEvent[] = [];
  let gold = 0;
  for (const r of rewards) {
    if (r.t === 'gold') gold += r.minutes * mult;
    else if (r.t === 'cur') addCur(g, r.cur, r.cur === 'skyglass' || r.cur === 'glimmer' || r.cur === 'starsilver' ? Math.round(r.n * mult) : r.n, ev);
    else if (r.t === 'cache') { g.caches[r.grade] = Math.min(D.CURRENCY_CAP, g.caches[r.grade] + r.n); ev.push({ t: 'cache', grade: r.grade, n: r.n }); }
    else if (r.t === 'gem') for (let i = 0; i < r.n; i++) addGem(g, r.gem === 'any' ? pickOne(D.GEM_TYPES, rng) : r.gem, r.tier, 1, src, ev);
    else if (r.t === 'item') {
      const set = r.set === 'featured' ? D.featuredFor(g.daily.week).set : r.set ?? 'roll';
      let unique: UniqueId | 'roll' | null = 'roll';
      if (r.unique) { const free = D.LEGEND_UNIQUE_IDS.filter((u) => !ownsUnique(g, u)); unique = pickOne(free.length ? free : D.LEGEND_UNIQUE_IDS, rng); }
      addItem(g, rollItem({ rarity: r.rarity, ilvl: D.ilvlFor(ctx.bestFloor), set, unique }, rng), src, ev);
    }
  }
  if (gold > 0) ev.push({ t: 'gold', minutes: gold });
  return { ok: true, events: ev, gold };
}

// ---------- Caches (design §9.1; research L2: levels raise the odds, auto-open with stop filters) ----------
/** Rarity weights of a cache grade at a cache level (index = rarity 0..4; below the grade's minimum = 0). */
export function cacheWeights(level: number, grade: CacheGrade): number[] {
  const L = Math.min(D.CACHE_LEVEL_MAX, Math.max(1, Math.floor(level)));
  const k = (L - 1) / (D.CACHE_LEVEL_MAX - 1);
  return D.CACHE_WEIGHTS_L1.map((w, r) => (r < D.CACHE[grade].min ? 0 : w + (D.CACHE_WEIGHTS_MAX[r] - w) * k));
}
/** Odds (0..1 by rarity) now and at the next level, for the cache screen. */
export function cacheOdds(level: number, grade: CacheGrade): { now: number[]; next: number[] | null } {
  const norm = (w: number[]) => { const t = w.reduce((a, b) => a + b, 0); return w.map((x) => x / t); };
  return { now: norm(cacheWeights(level, grade)), next: level >= D.CACHE_LEVEL_MAX ? null : norm(cacheWeights(level + 1, grade)) };
}
export function openCache(g: GearState, grade: CacheGrade, ctx: GearCtx, rng: Rng): Res<Item | null> {
  if (g.caches[grade] < 1) return { ok: false, events: [], error: 'No cache' };
  const ev: GearEvent[] = [];
  if (!pay(g, [['keys', 1]], ev)) return { ok: false, events: [], error: 'No Cache Key' };
  g.caches[grade]--;
  ev.push({ t: 'cache', grade, n: -1 });
  const rarity = pickWeighted(cacheWeights(g.cacheLevel, grade), rng) as Rarity;
  const it = addItem(g, rollItem({ rarity, ilvl: D.ilvlFor(ctx.bestFloor), set: 'roll', unique: 'roll' }, rng), `cache:${grade}`, ev);
  addCur(g, 'glimmer', D.CACHE[grade].glimmer, ev);
  bump(g, 'cacheOpen', 1, ev);
  return { ok: true, events: ev, value: it };
}
/** Auto-open: opens up to `max` caches of a grade, stopping early at an item of rarity >= stop.rarity or with stop.stat. */
export function openCaches(g: GearState, grade: CacheGrade, max: number, stop: { rarity?: Rarity; stat?: StatId }, ctx: GearCtx, rng: Rng): Res<Item | null> {
  const ev: GearEvent[] = [];
  for (let i = 0; i < max; i++) {
    const r = openCache(g, grade, ctx, rng);
    if (!r.ok) return { ok: i > 0, events: ev, error: r.error, value: null };
    ev.push(...r.events);
    const it = r.value;
    if (it && ((stop.rarity !== undefined && it.rarity >= stop.rarity) || (stop.stat && [it.main, ...it.subs].some((l) => l.stat === stop.stat)))) {
      return { ok: true, events: ev, value: it };
    }
  }
  return { ok: true, events: ev, value: null };
}
export function upgradeCacheLevel(g: GearState): Res {
  if (g.cacheLevel >= D.CACHE_LEVEL_MAX) return { ok: false, events: [], error: 'Max level' };
  const c = D.cacheLevelCost(g.cacheLevel);
  if ((g.metrics.cacheOpen ?? 0) < c.opened) return { ok: false, events: [], error: `Open ${c.opened} caches first` };
  const ev: GearEvent[] = [];
  if (!pay(g, [['glimmer', c.glimmer]], ev)) return { ok: false, events: [], error: 'Not enough Glimmer' };
  g.cacheLevel++;
  ev.push({ t: 'cacheLevel', level: g.cacheLevel });
  return { ok: true, events: ev };
}

// ---------- Equipping ----------
export function equip(g: GearState, slot: SlotId, id: number): Res {
  const it = itemById(g, id);
  if (!it) return { ok: false, events: [], error: 'No such item' };
  if (kindOf(it) !== D.kindOfSlot(slot)) return { ok: false, events: [], error: 'Wrong slot' };
  const ev: GearEvent[] = [];
  for (const s of D.SLOT_IDS) if (g.equipped[s] === id && s !== slot) { g.equipped[s] = null; ev.push({ t: 'equip', slot: s, id: null }); }
  g.equipped[slot] = id;
  it.fresh = false;
  ev.push({ t: 'equip', slot, id });
  if (Object.values(setCounts(g)).some((n) => n >= 4)) bump(g, 'fullSet', 1, ev);
  return { ok: true, events: ev };
}
export function unequip(g: GearState, slot: SlotId): Res {
  if (g.equipped[slot] === null) return { ok: false, events: [], error: 'Empty slot' };
  g.equipped[slot] = null;
  return { ok: true, events: [{ t: 'equip', slot, id: null }] };
}
export const equippedItems = (g: GearState): Item[] =>
  D.SLOT_IDS.map((s) => g.equipped[s]).filter((id): id is number => id !== null).map((id) => itemById(g, id)).filter((i): i is Item => !!i);
/** Equips the best-scoring item per slot (both rings: the top two). Ignores sets; the UI's "Auto-equip". */
export function equipBest(g: GearState, weight: (s: StatId) => number = () => 1): Res {
  const ev: GearEvent[] = [];
  for (const kind of D.SLOT_KINDS) {
    const ranked = g.items.filter((i) => kindOf(i) === kind).sort((a, b) => itemScore(b, weight) - itemScore(a, weight) || a.id - b.id);
    const slots: SlotId[] = kind === 'ring' ? ['ring1', 'ring2'] : [kind as SlotId];
    slots.forEach((s, i) => {
      const pick = ranked[i];
      if (pick && g.equipped[s] !== pick.id) ev.push(...equip(g, s, pick.id).events);
    });
  }
  return { ok: true, events: ev };
}
export function setCounts(g: GearState): Record<SetId, number> {
  const c = { tempest: 0, hearthguard: 0, wyrmfire: 0, gilded: 0 } as Record<SetId, number>;
  for (const it of equippedItems(g)) if (it.set) c[it.set]++;
  return c;
}

// ---------- GearMods (design §3.5) ----------
const STAT_TO_MOD: Record<StatId, keyof ModPatch> = {
  tap: 'tap', crew: 'crew', gold: 'gold', offline: 'offlineGold', hp: 'hp', abilityPower: 'abilityPower', dragon: 'dragon',
  critChance: 'critChance', critDmg: 'critMult', comboTime: 'comboTime', comboCap: 'comboCap', regen: 'regen', dr: 'damageReduction',
  guardianTime: 'guardianTime', cdr: 'cooldown',
};
const MULT_KEYS: readonly (keyof ModPatch)[] = ['tap', 'crew', 'gold', 'offlineGold', 'hp', 'abilityPower', 'dragon', 'breathEvery'];
/** Every equipped stat, gem, set bonus and unique effect as one object the engine multiplies in. */
export function gearMods(g: GearState): GearMods {
  const acc: Record<string, number> = {};
  const add = (k: keyof ModPatch, v: number) => { acc[k] = (acc[k] ?? 0) + v; };
  const procs: GearProc[] = [];
  const addProc = (p: GearProc) => {
    const same = procs.find((q) => q.t === p.t);
    if (!same) procs.push({ ...p });
    else if (same.t === 'critCdr' && p.t === 'critCdr') same.seconds += p.seconds; // the one kind with two sources
  };
  for (const it of equippedItems(g)) {
    for (const [s, v] of Object.entries(itemStats(it))) add(STAT_TO_MOD[s as StatId], v as number);
    const p = procOf(it);
    if (p) addProc(p);
  }
  for (const [set, n] of Object.entries(setCounts(g)) as [SetId, number][]) {
    if (n >= 2) for (const [k, v] of Object.entries(D.SETS[set].two.add)) add(k as keyof ModPatch, v as number);
    if (n >= 4) {
      for (const [k, v] of Object.entries(D.SETS[set].four.add)) add(k as keyof ModPatch, v as number);
      if (D.SETS[set].four.proc) addProc(D.SETS[set].four.proc!);
    }
  }
  const a = (k: string) => acc[k] ?? 0;
  const m: GearMods = { ...D.NEUTRAL_GEAR_MODS, procs };
  for (const k of MULT_KEYS) (m as unknown as Record<string, number>)[k] = 1 + a(k);
  m.crew = Math.min(D.CAPS.crew, m.crew);
  m.dragon = Math.min(D.CAPS.dragon, m.dragon);
  m.breathEvery = Math.max(0.5, m.breathEvery);
  m.cooldown = 1 - Math.min(D.CAPS.cdr, a('cooldown'));
  m.critChance = Math.min(D.CAPS.critChance, a('critChance'));
  m.critMult = Math.min(D.CAPS.critDmg, a('critMult'));
  m.comboTime = Math.min(D.CAPS.comboTime, a('comboTime'));
  m.comboCap = Math.min(D.CAPS.comboCap, a('comboCap'));
  m.regen = Math.min(D.CAPS.regen, a('regen'));
  m.damageReduction = Math.min(D.CAPS.dr, a('damageReduction'));
  m.guardianTime = Math.min(D.CAPS.guardianTime, a('guardianTime'));
  m.goldRushTime = a('goldRushTime');
  return m;
}
/** Gear events that change GearMods. The engine keeps the last GearMods and recomputes only after one of these (or a load):
 *  never per tick (PERF-BUDGET). */
const MOD_EVENTS: ReadonlySet<GearEvent['t']> = new Set(['equip', 'enchant', 'socket', 'rebind', 'reshape', 'welcome']);
export const modsChanged = (events: readonly GearEvent[]): boolean => events.some((e) => MOD_EVENTS.has(e.t));
const modsMemo = new WeakMap<GearState, { sig: string; mods: GearMods }>();
/** gearMods memoised on a signature of the equipped items (8 short strings): safe to call often, cheap when nothing changed. */
export function gearModsCached(g: GearState): GearMods {
  const sig = D.SLOT_IDS.map((s) => {
    const it = g.equipped[s] === null ? undefined : itemById(g, g.equipped[s]!);
    return it ? `${it.id}.${it.plus}.${it.ilvl}.${it.main.roll}.${it.subs.map((l) => l.stat + l.roll).join()}.${it.sockets.map((x) => (x ? x[0] + x[1] : '-')).join()}` : '';
  }).join('|');
  const hit = modsMemo.get(g);
  if (hit && hit.sig === sig) return hit.mods;
  const mods = gearMods(g);
  modsMemo.set(g, { sig, mods });
  return mods;
}
/** The gear "Power" total on the Hero screen. */
export const gearScore = (g: GearState): number => equippedItems(g).reduce((t, it) => t + itemScore(it), 0);

// ---------- Power multiples (design §9.2; the budget the sim checks) ----------
const BASE_CRIT = 0.05;
const BASE_CRIT_MULT = 5;
const OD = { mult: 3, duration: 10, cooldown: 60 };
const DRAGON_SHARE = 0.28; // a full-grown Vesper's breath share (balance K.dragonPower top)
const critFactor = (c: number, m: number) => 1 + Math.min(1, c) * (m - 1);
const odFactor = (power: number, cd: number) => 1 + Math.min(1, OD.duration / (OD.cooldown * cd)) * (OD.mult * power - 1);
/** Tap damage with crits and Overdrive uptime, x over no gear. */
export const activeMult = (m: GearMods): number =>
  m.tap * (critFactor(BASE_CRIT + m.critChance, BASE_CRIT_MULT + m.critMult) / critFactor(BASE_CRIT, BASE_CRIT_MULT)) *
  (odFactor(m.abilityPower, m.cooldown) / odFactor(1, 1));
/** Crew damage plus the dragon's share of it, x over no gear: what an idle player gets. */
export const idleMult = (m: GearMods): number => m.crew * (1 + DRAGON_SHARE * m.dragon) / (1 + DRAGON_SHARE);
export const survivalMult = (m: GearMods): number => m.hp / (1 - m.damageReduction);

// ---------- Metrics: one counter feeds trophies and quests ----------
let trophyIndex: Map<string, D.TrophyDef[]> | null = null;
const trophiesFor = (metric: string): D.TrophyDef[] => {
  if (!trophyIndex) {
    trophyIndex = new Map();
    for (const t of D.TROPHIES) trophyIndex.set(t.metric, [...(trophyIndex.get(t.metric) ?? []), t]);
  }
  return trophyIndex.get(metric) ?? [];
};
/** Adds n to a metric (or raises a best-value metric to n), unlocks trophies and advances quests counting it. */
export function bump(g: GearState, metric: string, n: number, ev: GearEvent[]): void {
  if (!(n > 0) || !Number.isFinite(n)) return;
  const max = D.MAX_METRICS.has(metric);
  const v = Math.min(D.CURRENCY_CAP * 1e3, max ? Math.max(g.metrics[metric] ?? 0, n) : (g.metrics[metric] ?? 0) + n);
  g.metrics[metric] = v;
  for (const t of trophiesFor(metric)) if (!g.trophies[t.id] && v >= t.target) { g.trophies[t.id] = 1; ev.push({ t: 'trophy', id: t.id, what: 'unlock' }); }
  for (const [kind, list] of [['daily', g.daily.quests], ['weekly', g.daily.weekly]] as const) {
    list.forEach((q, index) => {
      const def = kind === 'daily' ? D.QUESTS[q.id] : D.WEEKLY[q.id];
      if (!def || def.metric !== metric || q.progress >= q.target) return;
      q.progress = Math.min(q.target, kind === 'daily' && D.QUESTS[q.id].max ? Math.max(q.progress, n) : q.progress + n);
      if (q.progress >= q.target) ev.push({ t: 'quest', kind, index, what: 'done' });
    });
  }
}

// ---------- Welcome gift (design §10: every v0.1 save and every new game, once) ----------
export const WELCOME: readonly Reward[] = [
  { t: 'cur', cur: 'skyglass', n: 300 }, { t: 'cur', cur: 'sigils', n: 5 }, { t: 'cur', cur: 'keys', n: 3 },
  { t: 'cache', grade: 'drift', n: 2 }, { t: 'cur', cur: 'glimmer', n: 600 }, { t: 'cur', cur: 'skyhearts', n: 2 },
];
export function welcome(g: GearState, ctx: GearCtx, rng: Rng): Res {
  if (g.welcomed) return { ok: false, events: [], error: 'Already welcomed' };
  g.welcomed = true;
  const ev: GearEvent[] = [{ t: 'welcome' }];
  const ilvl = D.ilvlFor(ctx.bestFloor);
  const w = addItem(g, rollItem({ rarity: 3, ilvl, kind: 'weapon', set: 'tempest', unique: null }, rng), 'welcome', ev);
  const a = addItem(g, rollItem({ rarity: 2, ilvl, kind: 'armor', set: 'hearthguard', unique: null }, rng), 'welcome', ev);
  if (w) ev.push(...equip(g, 'weapon', w.id).events);
  if (a) ev.push(...equip(g, 'armor', a.id).events);
  const r = grant(g, WELCOME, ctx, rng, 'welcome');
  return { ok: true, events: [...ev, ...r.events], gold: r.gold };
}

// ---------- INT-CORE: the gear UI's missing core functions ----------
/** "1st", "2nd", "22nd", "11th" (the one home; effect templates say "{every}th": fixOrdinals corrects them). */
export const ordinal = (n: number): string => {
  const t = Math.abs(n) % 100;
  return `${n}${t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[Math.abs(n) % 10] ?? 'th'}`;
};
export const fixOrdinals = (text: string): string => text.replace(/\b(\d+)th\b/g, (_, n: string) => ordinal(Number(n)));
/** The inventory's "new" dots: mark these items (all when omitted) as seen. */
export function markSeen(g: GearState, ids?: readonly number[]): Res {
  for (const it of g.items) if (it.fresh && (!ids || ids.includes(it.id))) it.fresh = false;
  return { ok: true, events: [] };
}
/** Auto-salvage of new non-set items at or below a rarity (-1 off, 0 Common, 1 Uncommon). */
export function setAutoSalvage(g: GearState, upTo: -1 | 0 | 1): Res {
  if (upTo !== -1 && upTo !== 0 && upTo !== 1) return { ok: false, events: [], error: 'Auto-salvage covers Common or Uncommon only' };
  g.autoSalvage = upTo;
  return { ok: true, events: [] };
}
