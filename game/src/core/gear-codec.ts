/**
 * GearState save codec (v0.2 slice-gear, design §10). The state is plain JSON stored as the optional `gear` field of the save
 * body. decodeGear never throws: a missing field is the "no gear yet" migration (welcome gift pending), a damaged field is
 * repaired or dropped with a note (one bad item never costs the rest), anything else is a fresh state plus a note.
 * validateGear = the notes a decode of the state would produce (empty = valid).
 */
import * as D from './gear-data';
import type { GearState, Item, QuestState, Rarity } from './gear-data';
import { newGearState, socketCount } from './gear';

export const GEAR_VERSION = 1;
export interface Decoded { gear: GearState; notes: string[]; /** true when the stored copy is from a newer version: do not overwrite it. */ future?: boolean }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const TIME_MAX = 8.64e15; // the largest Date

export const encodeGear = (g: GearState): GearState => JSON.parse(JSON.stringify(g)) as GearState;

export function decodeGear(x: unknown, seedForNew = 0): Decoded {
  const notes: string[] = [];
  if (x === undefined || x === null) return { gear: newGearState(seedForNew), notes: ['No gear yet: a new gear state with the welcome gift'] };
  if (!isObj(x)) return { gear: newGearState(seedForNew), notes: ['Gear data is not an object: reset'] };
  if (typeof x.v === 'number' && x.v > GEAR_VERSION) return { gear: newGearState(seedForNew), notes: [`Gear data is from a newer version (${x.v})`], future: true };
  if (x.v !== GEAR_VERSION) notes.push(`Unknown gear version ${String(x.v)}: repaired as v${GEAR_VERSION}`);
  const seed = typeof x.seed === 'number' && Number.isInteger(x.seed) && x.seed >= 0 && x.seed <= 0xffffffff ? x.seed : (notes.push('seed repaired'), seedForNew >>> 0);
  const g = newGearState(seed);

  const int = (v: unknown, lo: number, hi: number, def: number, path: string): number => {
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) return v;
    notes.push(`${path} repaired`);
    return def;
  };
  const num = (v: unknown, lo: number, hi: number, def: number, path: string): number => {
    if (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) return v;
    notes.push(`${path} repaired`);
    return def;
  };
  const bool = (v: unknown, def: boolean, path: string): boolean => (typeof v === 'boolean' ? v : (notes.push(`${path} repaired`), def));
  const rec = <K extends string>(v: unknown, keys: readonly K[], path: string, f: (val: unknown, p: string) => number): Record<K, number> => {
    const o = isObj(v) ? v : (notes.push(`${path} repaired`), {} as Record<string, unknown>);
    if (isObj(v)) for (const k of Object.keys(v)) if (!keys.includes(k as K)) notes.push(`${path}.${k} dropped`);
    return Object.fromEntries(keys.map((k) => [k, f(o[k], `${path}.${k}`)])) as Record<K, number>;
  };
  const count = (v: unknown, p: string) => int(v, 0, D.CURRENCY_CAP, 0, p);

  // ----- items -----
  const items: Item[] = [];
  const ids = new Set<number>();
  const uniques = new Set<string>(); // Sets keep the decode linear in the item count (PERF-BUDGET: 500+ items)
  if (!Array.isArray(x.items)) notes.push('items repaired');
  else for (const [i, raw] of x.items.entries()) {
    const it = toItem(raw);
    if (typeof it === 'string') { notes.push(`items[${i}] dropped: ${it}`); continue; }
    if (ids.has(it.id)) { notes.push(`items[${i}] dropped: duplicate id`); continue; }
    if (it.unique && uniques.has(it.unique)) { notes.push(`items[${i}] dropped: second copy of a unique`); continue; }
    if (items.length >= D.INVENTORY_CAP) { notes.push(`items[${i}] dropped: over the inventory cap`); continue; }
    ids.add(it.id);
    if (it.unique) uniques.add(it.unique);
    items.push(it);
  }
  g.items = items;
  const maxId = items.reduce((m, i) => Math.max(m, i.id), 0);
  g.nextId = int(x.nextId, maxId + 1, Number.MAX_SAFE_INTEGER, maxId + 1, 'nextId');
  // ----- equipped -----
  const eq = isObj(x.equipped) ? x.equipped : (notes.push('equipped repaired'), {});
  const used = new Set<number>();
  for (const s of D.SLOT_IDS) {
    const id = eq[s];
    if (id === null || id === undefined) { if (id === undefined) notes.push(`equipped.${s} repaired`); continue; }
    const it = ids.has(id as number) ? items.find((i) => i.id === id) : undefined;
    const kind = it && (it.unique ? D.UNIQUES[it.unique].kind : D.BASES[it.base]?.kind);
    if (!it || kind !== D.kindOfSlot(s) || used.has(it.id)) { notes.push(`equipped.${s} cleared`); continue; }
    used.add(it.id);
    g.equipped[s] = it.id;
  }
  // ----- currencies, caches, gems, materials -----
  g.wallet = rec(x.wallet, D.CURRENCIES, 'wallet', count);
  g.caches = rec(x.caches, D.CACHE_GRADES, 'caches', count);
  g.cacheLevel = int(x.cacheLevel, 1, D.CACHE_LEVEL_MAX, 1, 'cacheLevel');
  const gems = isObj(x.gems) ? x.gems : (notes.push('gems repaired'), {} as Record<string, unknown>);
  for (const t of D.GEM_TYPES) {
    const a = gems[t];
    if (!Array.isArray(a) || a.length !== D.GEM_TIERS) { notes.push(`gems.${t} repaired`); continue; }
    g.gems[t] = Array.from(a, (v, i) => count(v, `gems.${t}[${i}]`));
  }
  g.codex = rec(x.codex, D.GEM_TYPES, 'codex', (v, p) => int(v, 0, 2 ** D.GEM_TIERS - 1, 0, p));
  for (const t of D.GEM_TYPES) g.gems[t].forEach((n, i) => { if (n > 0) g.codex[t] |= 1 << i; }); // owning a gem = it was obtained
  g.mats = rec(x.mats, D.MATERIAL_IDS, 'mats', count);
  // ----- summon pity -----
  const pity = isObj(x.pity) ? x.pity : (notes.push('pity repaired'), {} as Record<string, unknown>);
  for (const b of ['standard', 'featured'] as const) {
    const p = isObj(pity[b]) ? pity[b] as Record<string, unknown> : (notes.push(`pity.${b} repaired`), {} as Record<string, unknown>);
    const sinceLegend = int(p.sinceLegend, 0, D.PITY.legendHard - 1, 0, `pity.${b}.sinceLegend`);
    g.pity[b] = {
      pulls: int(p.pulls, 0, Number.MAX_SAFE_INTEGER, 0, `pity.${b}.pulls`),
      sinceEpic: int(p.sinceEpic, 0, Math.min(D.PITY.epic - 1, sinceLegend), 0, `pity.${b}.sinceEpic`),
      sinceLegend, guaranteed: bool(p.guaranteed, false, `pity.${b}.guaranteed`),
    };
  }
  // ----- daily / weekly / login / time -----
  const dl = isObj(x.daily) ? x.daily : (notes.push('daily repaired'), {} as Record<string, unknown>);
  const quests = (v: unknown, table: Record<string, unknown>, max: number, path: string): QuestState[] => {
    if (!Array.isArray(v) || v.length > max) { notes.push(`${path} repaired`); return []; }
    const out: QuestState[] = [];
    for (const [i, q] of v.entries()) {
      if (!isObj(q) || typeof q.id !== 'string' || !(q.id in table) || out.some((o) => o.id === q.id)) { notes.push(`${path}[${i}] dropped`); continue; }
      const target = num(q.target, 1, 1e9, 1, `${path}[${i}].target`);
      out.push({ id: q.id, target, progress: num(q.progress, 0, target, 0, `${path}[${i}].progress`), claimed: bool(q.claimed, false, `${path}[${i}].claimed`) });
    }
    return out;
  };
  g.daily = {
    day: int(dl.day, -1, 1e8, -1, 'daily.day'), quests: quests(dl.quests, D.QUESTS, D.DAILY_PLAN.length, 'daily.quests'),
    bonus: bool(dl.bonus, false, 'daily.bonus'), freePull: bool(dl.freePull, false, 'daily.freePull'),
    week: int(dl.week, -1, 1e8, -1, 'daily.week'), weekly: quests(dl.weekly, D.WEEKLY, D.WEEKLY_COUNT, 'daily.weekly'),
    weeklyBonus: bool(dl.weeklyBonus, false, 'daily.weeklyBonus'),
  };
  const lg = isObj(x.login) ? x.login : (notes.push('login repaired'), {} as Record<string, unknown>);
  const streak = int(lg.streak, 0, 1e8, 0, 'login.streak');
  g.login = {
    claimed: int(lg.claimed, 0, 1e8, 0, 'login.claimed'), lastDay: int(lg.lastDay, -1, 1e8, -1, 'login.lastDay'), streak,
    bestStreak: int(lg.bestStreak, streak, 1e8, streak, 'login.bestStreak'),
  };
  g.clock = { hw: num(isObj(x.clock) ? x.clock.hw : undefined, 0, TIME_MAX, 0, 'clock.hw') };
  const dr = isObj(x.drops) ? x.drops : (notes.push('drops repaired'), {} as Record<string, unknown>);
  g.drops = { day: int(dr.day, -1, 1e8, -1, 'drops.day'), caches: count(dr.caches, 'drops.caches'), gems: count(dr.gems, 'drops.gems'), mats: count(dr.mats, 'drops.mats') };
  const stages = (raw: unknown, path: string): number[] => {
    const v = Array.isArray(raw) ? Array.from(raw) : raw; // holes -> undefined: every/map skip holes in sparse arrays
    if (!Array.isArray(v) || !v.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 1e6)) { notes.push(`${path} repaired`); return []; }
    const s = [...new Set(v as number[])].sort((a, b) => a - b);
    if (s.length !== v.length || s.some((n, i) => n !== v[i])) notes.push(`${path} sorted`);
    return s;
  };
  g.stageFirsts = stages(x.stageFirsts, 'stageFirsts');
  g.eliteFirsts = stages(x.eliteFirsts, 'eliteFirsts');
  const tr = isObj(x.trader) ? x.trader : (notes.push('trader repaired'), {} as Record<string, unknown>);
  const bought = isObj(tr.bought) ? tr.bought : (notes.push('trader.bought repaired'), {} as Record<string, unknown>);
  g.trader = { week: int(tr.week, -1, 1e8, -1, 'trader.week'), bought: {} };
  for (const [k, v] of Object.entries(bought)) {
    const offer = D.TRADER.find((o) => o.id === k);
    if (!offer) { notes.push(`trader.bought.${k} dropped`); continue; }
    g.trader.bought[k] = int(v, 0, offer.cap, offer.cap, `trader.bought.${k}`);
  }
  // ----- trophies and metrics -----
  const mt = isObj(x.metrics) ? x.metrics : (notes.push('metrics repaired'), {} as Record<string, unknown>);
  for (const [k, v] of Object.entries(mt)) {
    if (k.length > 40) { notes.push('metrics key dropped'); continue; }
    g.metrics[k] = num(v, 0, D.CURRENCY_CAP * 1e3, 0, `metrics.${k}`);
  }
  const tp = isObj(x.trophies) ? x.trophies : (notes.push('trophies repaired'), {} as Record<string, unknown>);
  for (const [k, v] of Object.entries(tp)) {
    if (!D.TROPHIES.some((t) => t.id === k) || (v !== 1 && v !== 2)) { notes.push(`trophies.${k} dropped`); continue; }
    g.trophies[k] = v;
  }
  const titles = D.TROPHIES.filter((t) => t.title && g.trophies[t.id] === 2).map((t) => t.title);
  g.title = x.title === null || x.title === undefined ? (x.title === undefined && notes.push('title repaired'), null)
    : typeof x.title === 'string' && titles.includes(x.title) ? x.title : (notes.push('title cleared'), null);
  g.color = x.color === null ? null : typeof x.color === 'string' && D.NAME_COLORS.some((c) => c.id === x.color) ? x.color : (notes.push('color cleared'), null);
  g.autoSalvage = x.autoSalvage === -1 || x.autoSalvage === 0 || x.autoSalvage === 1 ? x.autoSalvage : (notes.push('autoSalvage repaired'), -1);
  g.welcomed = bool(x.welcomed, false, 'welcomed');
  for (const k of Object.keys(x)) if (!(k in g)) notes.push(`${k} dropped`);
  return { gear: g, notes };
}

/** One item from untrusted JSON, or the reason it is unreadable. Values are bounded by what play can produce. */
function toItem(x: unknown): Item | string {
  if (!isObj(x)) return 'not an object';
  const keys = ['id', 'base', 'rarity', 'ilvl', 'main', 'subs', 'set', 'unique', 'plus', 'fails', 'reshapes', 'spent', 'sockets', 'extraSocket', 'locked', 'fresh'];
  if (Object.keys(x).some((k) => !keys.includes(k)) || keys.some((k) => !(k in x))) return 'unexpected fields';
  const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  if (!isInt(x.id, 1, Number.MAX_SAFE_INTEGER) || !isInt(x.rarity, 0, 5) || !isInt(x.ilvl, 1, D.MAX_ILVL)) return 'bad id, rarity or level';
  const rarity = x.rarity as Rarity;
  const unique = x.unique === null ? null : D.UNIQUE_IDS.find((u) => u === x.unique);
  if (unique === undefined) return 'unknown unique';
  if ((rarity === D.CELESTIAL) !== (!!unique && (D.CELESTIAL_IDS as readonly string[]).includes(unique))) return 'Celestial mismatch';
  if (unique && rarity < 4) return 'a unique below Legendary';
  if (unique ? x.base !== unique : !(typeof x.base === 'string' && x.base in D.BASES)) return 'unknown base';
  const kind = unique ? D.UNIQUES[unique].kind : D.BASES[x.base as string].kind;
  const line = (v: unknown) => isObj(v) && D.STAT_IDS.includes(v.stat as D.StatId) && typeof v.roll === 'number' && v.roll >= 0 && v.roll <= 1 && Object.keys(v).length === 2;
  if (!line(x.main)) return 'bad main stat';
  const main = x.main as { stat: D.StatId; roll: number };
  if (unique ? main.stat !== D.UNIQUES[unique].main : !D.MAIN_POOL[kind].includes(main.stat)) return 'main stat does not fit';
  const rawSubs = Array.isArray(x.subs) ? Array.from(x.subs) : null; // holes -> undefined
  if (!rawSubs || rawSubs.length > D.RARITY[rarity].subs || !rawSubs.every(line)) return 'bad substats';
  const subs = rawSubs as { stat: D.StatId; roll: number }[];
  if (new Set([main.stat, ...subs.map((s) => s.stat)]).size !== subs.length + 1) return 'repeated stat';
  if (rarity === D.CELESTIAL && (main.roll !== 1 || subs.some((s) => s.roll !== 1))) return 'Celestial stats are fixed';
  if (x.set !== null && !D.SET_IDS.includes(x.set as D.SetId)) return 'unknown set';
  if (!isInt(x.plus, 0, D.RARITY[rarity].cap) || !isInt(x.fails, 0, 64) || !isInt(x.reshapes, 0, 1e6)) return 'bad enchant data';
  const spent = x.spent;
  if (!isObj(spent) || Object.keys(spent).length !== 2 || !isInt(spent.glimmer, 0, D.CURRENCY_CAP) || !isInt(spent.starsilver, 0, D.CURRENCY_CAP)) return 'bad spent';
  if (typeof x.extraSocket !== 'boolean' || (x.extraSocket && rarity < 2)) return 'bad extra socket';
  if (!Array.isArray(x.sockets) || x.sockets.length !== socketCount(rarity, x.extraSocket)) return 'bad sockets';
  const seen = new Set<string>();
  for (const s of x.sockets) {
    if (s === null) continue;
    if (!Array.isArray(s) || s.length !== 2 || !D.SOCKET_TYPES[kind].includes(s[0]) || !isInt(s[1], 1, D.GEM_TIERS) || seen.has(s[0])) return 'bad gem';
    seen.add(s[0]);
  }
  if (typeof x.locked !== 'boolean' || typeof x.fresh !== 'boolean') return 'bad flags';
  return {
    id: x.id, base: x.base as string, rarity, ilvl: x.ilvl, main: { stat: main.stat, roll: main.roll }, subs: subs.map((s) => ({ stat: s.stat, roll: s.roll })),
    set: x.set as D.SetId | null, unique, plus: x.plus, fails: x.fails, reshapes: x.reshapes,
    spent: { glimmer: spent.glimmer as number, starsilver: spent.starsilver as number },
    sockets: Array.from(x.sockets as ([D.GemType, number] | null)[], (s) => (s ? [s[0], s[1]] : null)),
    extraSocket: x.extraSocket, locked: x.locked, fresh: x.fresh,
  };
}

export const validateGear = (g: GearState): string[] => decodeGear(encodeGear(g)).notes;
