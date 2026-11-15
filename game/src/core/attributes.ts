/**
 * Attributes (STATS slice, Hunter order 87): six attributes per unit. The Climber (hero) spends points (5 at Lv 1, +3 per hero
 * level) on top of class-flavoured innate values; allies grow theirs by role with every rank, the pet with every level (no picks
 * in v0.2). Innate values are the unit's identity and are already inside its base numbers: EFFECTS come only from what is added on
 * top (points spent, growth past rank 1 / pet level 1), so a fresh game plays exactly as before this slice.
 * Pure data + maths, no engine import: the engine folds heroAttrMods into its modifier axes (soft caps included) and multiplies
 * allyAttrMult / petAttrMult into the unit's own numbers. Every effect runs through dim(): diminishing returns, never a hard wall.
 */
import type { ClassId } from './api';
import { allyTags } from './allies-data';
import type { AllyId, TeamTag } from './allies-data';
import { petTags } from './pets-data';
import type { PetId } from './pets-data';

export type AttrId = 'str' | 'agi' | 'con' | 'int' | 'spi' | 'lck';
export const ATTR_IDS: readonly AttrId[] = ['str', 'agi', 'con', 'int', 'spi', 'lck'];
export type Attrs = Record<AttrId, number>;
/** The save part (GameState.attrs): points the player put in each attribute, and paid respecs so far (the first is free). */
export interface AttrState { pts: Attrs; respecs: number }
const zero = (): Attrs => ({ str: 0, agi: 0, con: 0, int: 0, spi: 0, lck: 0 });
export const newAttrs = (): AttrState => ({ pts: zero(), respecs: 0 });

export const ATTR_START = 5;
export const ATTR_PER_LEVEL = 3;
/** Gold for a respec = minutes of current income (forge.ts pattern), at least `min`; the first one ever is free. */
export const ATTR_RESPEC = { minutes: 15, min: 500 } as const;
/** Points earned by a hero level (Lv 1 = 5). */
export const attrEarned = (heroLevel: number): number => ATTR_START + ATTR_PER_LEVEL * (Math.max(1, Math.floor(heroLevel)) - 1);
export const attrSpent = (st: AttrState): number => ATTR_IDS.reduce((n, a) => n + st.pts[a], 0);
export const attrFree = (st: AttrState, heroLevel: number): number => Math.max(0, attrEarned(heroLevel) - attrSpent(st));
export const respecCost = (st: AttrState, goldPerMin: number): number =>
  st.respecs <= 0 ? 0 : Math.max(ATTR_RESPEC.min, Math.ceil(ATTR_RESPEC.minutes * Math.max(0, goldPerMin || 0)));

export const ATTR_INFO: Record<AttrId, { name: string; short: string; hero: string; unit: string }> = {
  str: { name: 'Strength', short: 'STR', hero: 'Harder taps and heavier crits', unit: 'Raises its damage' },
  agi: { name: 'Agility', short: 'AGI', hero: 'More crits and a longer combo window', unit: 'Raises its damage' },
  con: { name: 'Constitution', short: 'CON', hero: 'More max HP and a little damage reduction', unit: 'Raises its max HP' },
  int: { name: 'Intellect', short: 'INT', hero: 'Stronger abilities that recharge sooner', unit: 'Raises its damage' },
  spi: { name: 'Spirit', short: 'SPI', hero: 'Bigger heals on every kill and stronger healing', unit: 'Raises its healing' },
  lck: { name: 'Luck', short: 'LCK', hero: 'More gold and more lucky gold drops', unit: 'Raises its damage' },
};

// ---------- Innate values ----------
/** Class-flavoured starting values (30 each): Breaker STR, Captain CON/SPI, Seeker AGI/LCK, Stormcaller INT. */
export const CLASS_BASE: Record<ClassId, Attrs> = {
  breaker: { str: 9, agi: 6, con: 5, int: 3, spi: 3, lck: 4 },
  captain: { str: 5, agi: 3, con: 8, int: 4, spi: 7, lck: 3 },
  seeker: { str: 4, agi: 9, con: 4, int: 3, spi: 3, lck: 7 },
  stormcaller: { str: 3, agi: 4, con: 4, int: 10, spi: 6, lck: 3 },
};
/** Growth per step by team role (allies: one step per rank past 1; pets: PET_STEP steps per level past 1). Several tags average. */
export const ROLE_GROWTH: Record<TeamTag, Partial<Attrs>> = {
  melee: { str: 3, con: 1 },
  ranged: { agi: 3, lck: 0.6 },
  mage: { int: 3, spi: 0.6 },
  tank: { con: 3, str: 1 },
  healer: { spi: 3, con: 1 },
  support: { lck: 1.2, spi: 1.2, agi: 0.6 },
  beast: { str: 1.5, agi: 1.5, con: 0.6 },
};
export const ROLE_BASE = 5;
export const ROLE_PRIMARY = 3;
export const PET_STEP = 0.35;
function grown(tags: readonly TeamTag[], level: number): Attrs {
  const out: Attrs = { str: ROLE_BASE, agi: ROLE_BASE, con: ROLE_BASE, int: ROLE_BASE, spi: ROLE_BASE, lck: ROLE_BASE };
  if (!tags.length) return out;
  const L = Math.max(0, level);
  for (const t of tags) {
    const g = ROLE_GROWTH[t];
    const top = (Object.entries(g) as [AttrId, number][]).sort((a, b) => b[1] - a[1])[0][0];
    out[top] += ROLE_PRIMARY / tags.length;
    for (const [a, v] of Object.entries(g) as [AttrId, number][]) out[a] += (v * L) / tags.length;
  }
  for (const a of ATTR_IDS) out[a] = Math.round(out[a] * 10) / 10;
  return out;
}
/** The hero's totals: class innate + points spent (only the points have effects: heroAttrMods(st.pts)). */
export const heroAttrs = (cls: ClassId, st: AttrState | undefined): Attrs => {
  const b = CLASS_BASE[cls] ?? CLASS_BASE.breaker;
  const p = st?.pts ?? zero();
  return { str: b.str + p.str, agi: b.agi + p.agi, con: b.con + p.con, int: b.int + p.int, spi: b.spi + p.spi, lck: b.lck + p.lck };
};
/** An ally's attributes at a rank (permanent: they survive Reforge like the hero's points). */
export const allyAttrs = (id: AllyId, rank: number): Attrs => grown(allyTags(id), Math.max(0, rank - 1));
export const petAttrs = (id: PetId, level: number): Attrs => grown(petTags(id), Math.max(0, level - 1) * PET_STEP);
/** Role innate (rank 1 / pet level 1): the white part of an ally's / pet's attribute rows; the rest came from growth. */
export const allyInnate = (id: AllyId): Attrs => grown(allyTags(id), 0);
export const petInnate = (id: PetId): Attrs => grown(petTags(id), 0);

// ---------- Effects ----------
/** Diminishing returns: effective points = v x K / (K + v). 60 points count 40, 120 count 60, 300 count ~86. */
export const ATTR_KNEE = 120;
export const dim = (v: number): number => (v > 0 ? (v * ATTR_KNEE) / (ATTR_KNEE + v) : 0);
/** Hero effect per EFFECTIVE point. Multipliers are +share; crit/dr/regen/luck are flat adds; comboTime is seconds. */
export const HERO_PER = {
  str: { tap: 0.006, critMult: 0.02 },
  agi: { crit: 0.0012, comboTime: 0.008 },
  con: { hp: 0.008, dr: 0.0008 },
  int: { power: 0.006, cooldown: 0.002 },
  spi: { regen: 0.0008, heal: 0.008 },
  lck: { gold: 0.005, luck: 0.0008 },
} as const;
/** Ally effect per effective grown point: damage from STR+AGI+INT+LCK together, HP from CON, healing from SPI. A pet's damage
 *  already grows with its level (its attack share), so its attributes add healing only (SPI). */
export const UNIT_PER = { allyDmg: 0.0025, allyHp: 0.005, heal: 0.006 } as const;

/** The hero's attribute patch. Multipliers (tap, hp, power, cooldown, gold, heal) are factors; the rest add. */
export interface AttrMods { tap: number; critMult: number; crit: number; comboTime: number; hp: number; dr: number; power: number; cooldown: number; regen: number; heal: number; gold: number; luck: number }
export const NEUTRAL_ATTR_MODS: Readonly<AttrMods> = Object.freeze({ tap: 1, critMult: 0, crit: 0, comboTime: 0, hp: 1, dr: 0, power: 1, cooldown: 1, regen: 0, heal: 1, gold: 1, luck: 0 });
export function heroAttrMods(a: Attrs): AttrMods {
  const e = { str: dim(a.str), agi: dim(a.agi), con: dim(a.con), int: dim(a.int), spi: dim(a.spi), lck: dim(a.lck) };
  return {
    tap: 1 + HERO_PER.str.tap * e.str, critMult: HERO_PER.str.critMult * e.str,
    crit: HERO_PER.agi.crit * e.agi, comboTime: HERO_PER.agi.comboTime * e.agi,
    hp: 1 + HERO_PER.con.hp * e.con, dr: HERO_PER.con.dr * e.con,
    power: 1 + HERO_PER.int.power * e.int, cooldown: 1 - HERO_PER.int.cooldown * e.int,
    regen: HERO_PER.spi.regen * e.spi, heal: 1 + HERO_PER.spi.heal * e.spi,
    gold: 1 + HERO_PER.lck.gold * e.lck, luck: HERO_PER.lck.luck * e.lck,
  };
}
const offense = (a: Attrs): number => a.str + a.agi + a.int + a.lck;
/** Grown points (total - innate) per effect group. */
export function grownPoints(total: Attrs, innate: Attrs): { off: number; con: number; spi: number } {
  return { off: Math.max(0, offense(total) - offense(innate)), con: Math.max(0, total.con - innate.con), spi: Math.max(0, total.spi - innate.spi) };
}
const allyMemo = new Map<string, { dps: number; hp: number; heal: number }>();
/** An ally's own multipliers at a rank (memoised: the engine reads it every tick). Rank 1 = x1 everywhere. */
export function allyAttrMult(id: AllyId, rank: number): { dps: number; hp: number; heal: number } {
  const key = `${id}|${rank}`;
  let m = allyMemo.get(key);
  if (!m) {
    if (allyMemo.size > 4096) allyMemo.clear();
    const g = grownPoints(allyAttrs(id, rank), allyInnate(id));
    m = { dps: 1 + UNIT_PER.allyDmg * dim(g.off), hp: 1 + UNIT_PER.allyHp * dim(g.con), heal: 1 + UNIT_PER.heal * dim(g.spi) };
    allyMemo.set(key, m);
  }
  return m;
}
export function petAttrMult(id: PetId, level: number): { heal: number } {
  const g = grownPoints(petAttrs(id, level), petInnate(id));
  return { heal: 1 + UNIT_PER.heal * dim(g.spi) };
}

// ---------- Actions (pure on AttrState; the engine wraps them with gold and the modifier refresh) ----------
export type AttrResult = { ok: true; n: number; cost: number } | { ok: false; error: string };
export function allocate(st: AttrState, attr: AttrId, n: number, heroLevel: number): AttrResult {
  if (!ATTR_IDS.includes(attr)) return { ok: false, error: 'Unknown attribute' };
  const k = Math.min(Math.floor(Number.isFinite(n) ? n : 0), attrFree(st, heroLevel));
  if (k < 1) return { ok: false, error: 'No points to spend' };
  st.pts[attr] += k;
  return { ok: true, n: k, cost: 0 };
}
export function respec(st: AttrState, gold: number, goldPerMin: number): AttrResult {
  const n = attrSpent(st);
  if (n === 0) return { ok: false, error: 'Nothing to reset' };
  const cost = respecCost(st, goldPerMin);
  if (cost > gold) return { ok: false, error: 'Not enough gold' };
  st.pts = zero();
  st.respecs += 1;
  return { ok: true, n, cost };
}
/** Repairs an untrusted save part (never throws): unknown keys dropped, bad numbers 0, an over-spend trimmed later by the engine. */
export function decodeAttrs(x: unknown): AttrState {
  const st = newAttrs();
  if (typeof x !== 'object' || x === null) return st;
  const o = x as { pts?: unknown; respecs?: unknown };
  const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(1e6, Math.floor(v)) : 0);
  if (typeof o.pts === 'object' && o.pts !== null) for (const a of ATTR_IDS) st.pts[a] = int((o.pts as Record<string, unknown>)[a]);
  st.respecs = int(o.respecs);
  return st;
}
/** Takes points back (last attribute first) when more are spent than the hero level earned (a hand-edited or repaired save). */
export function trimAttrs(st: AttrState, heroLevel: number): void {
  let over = attrSpent(st) - attrEarned(heroLevel);
  for (let i = ATTR_IDS.length - 1; i >= 0 && over > 0; i--) { const t = Math.min(over, st.pts[ATTR_IDS[i]]); st.pts[ATTR_IDS[i]] -= t; over -= t; }
}

// ---------- Suggested builds (the sim bot; a future "suggest" button) ----------
export const ATTR_PLANS: Record<ClassId | 'idle', Partial<Attrs>> = {
  breaker: { str: 0.5, agi: 0.3, con: 0.2 },
  captain: { con: 0.4, spi: 0.3, str: 0.3 },
  seeker: { agi: 0.4, lck: 0.4, str: 0.2 },
  stormcaller: { int: 0.5, spi: 0.2, str: 0.3 },
  idle: { con: 0.4, lck: 0.4, spi: 0.2 },
};
/** The next attribute a plan puts a point into: the one furthest below its share of the points spent so far (+1). */
export function planNext(st: AttrState, plan: Partial<Attrs>): AttrId {
  const total = attrSpent(st) + 1;
  let best: AttrId = 'str', gap = -Infinity;
  for (const a of ATTR_IDS) {
    const w = plan[a] ?? 0;
    if (w <= 0) continue;
    const g = w * total - st.pts[a];
    if (g > gap) { gap = g; best = a; }
  }
  return best;
}
