/**
 * The stat sheet (STATS slice, Hunter order 87): Hero / Ally 1 / Ally 2 / Pet, each with its attributes and derived stats as
 * BASE (white) + BONUS (green) and a per-source breakdown.
 *
 * It never re-implements a formula: every number is an engine getter (the same function the engine fights with) evaluated on the
 * real state and on copies with sources stripped. Sources are added back one at a time (attributes, gear, enchants, gems, sets,
 * talents, pet, atlas, Sparks, Summit, Sky Clock); each source's share is the getter's change when it comes back, so the shares
 * telescope exactly to (value - base) whatever the soft caps and multipliers do. Computed on open / on change, never per frame.
 */
import type { GameState } from './api';
import * as B from './balance';
import * as E from './engine';
import { ALLIES } from './allies-data';
import type { AllyId } from './allies-data';
import { PETS, petTier } from './pets-data';
import { nextEgg } from './pets';
import type { PetId } from './pets-data';
import type { GearState, Item } from './gear-data';
import {
  ATTR_IDS, ATTR_INFO, CLASS_BASE, HERO_PER, UNIT_PER, allyAttrMult, allyAttrs, allyInnate, attrEarned, attrFree, attrSpent, dim, grownPoints,
  heroAttrs, newAttrs, petAttrs, petInnate,
} from './attributes';
import type { AttrId, Attrs } from './attributes';

export type SheetUnit = 'hero' | 'ally1' | 'ally2' | 'pet';
export const SHEET_UNITS: readonly SheetUnit[] = ['hero', 'ally1', 'ally2', 'pet'];
export type SourceId = 'attributes' | 'gear' | 'enchants' | 'gems' | 'sets' | 'talents' | 'pet' | 'atlas' | 'sparks' | 'summit' | 'sky';
/** How a number reads: num = formatNumber, pct = x100 %, sec = seconds, mult = x1.00, rate = per second. */
export type SheetFmt = 'num' | 'pct' | 'sec' | 'mult' | 'rate';
export interface SheetPart { id: SourceId; name: string; delta: number }
export interface SheetRow {
  id: string; label: string; text: string; fmt: SheetFmt;
  /** rel: the bonus reads as +X% of base (parts are shares of base); flat: +X in the row's own units. */
  kind: 'rel' | 'flat';
  base: number; value: number;
  /** rel: value / base - 1; flat: value - base. Negative for a lower-is-better row that improved (cooldown). */
  bonus: number;
  lowerIsBetter: boolean;
  /** Non-zero sources in add-back order; they sum to `bonus` (within float error). */
  parts: SheetPart[];
}
export interface SheetAttr { id: AttrId; name: string; short: string; text: string; base: number; bonus: number; total: number; effect: string }
export interface StatSheet {
  unit: SheetUnit;
  /** False for an empty ally slot or no hatched pet (the UI shows how to fill it). */
  available: boolean;
  id: string; name: string; role: string; level: number; sub: string;
  /** Art: a manifest sprite id (may be missing: the UI falls back to the class / role art) and what it shows. */
  portrait: { kind: 'class' | 'ally' | 'pet'; ref: string; sprite: string; color: string; tier: number };
  attrs: SheetAttr[];
  rows: SheetRow[];
  /** R2-UI D23: a pet still in its egg (no hatched pet yet): battles until it hatches; the UI shows it, not an empty slot. */
  egg?: number;
  /** Hero only: attribute points and the reset price. */
  points: { free: number; earned: number; spent: number; resetCost: number; canReset: boolean; respecs: number } | null;
}

// ---------- Sources: how to take each one off a copy of the state (shallow copies; the engine getters are pure) ----------
const ZERO: Attrs = { str: 0, agi: 0, con: 0, int: 0, spi: 0, lck: 0 };
function mapEquipped(c: GameState, f: (it: Item) => Item): GameState {
  const ids = new Set(Object.values(c.gear.equipped).filter((x): x is number => x !== null));
  const gear: GearState = { ...c.gear, items: c.gear.items.map((it) => (ids.has(it.id) ? f(it) : it)) };
  return { ...c, gear };
}
const STEPS: readonly { id: SourceId; name: string; strip: (c: GameState, u: SheetUnit) => GameState }[] = [
  { id: 'attributes', name: 'Attribute points', strip: (c) => ({ ...c, attrs: { ...(c.attrs ?? newAttrs()), pts: { ...ZERO } } }) },
  { id: 'gear', name: 'Gear', strip: (c) => ({ ...c, gear: { ...c.gear, equipped: Object.fromEntries(Object.keys(c.gear.equipped).map((k) => [k, null])) as GearState['equipped'] } }) },
  { id: 'enchants', name: 'Enchants', strip: (c) => mapEquipped(c, (it) => ({ ...it, plus: 0 })) },
  { id: 'gems', name: 'Gems', strip: (c) => mapEquipped(c, (it) => ({ ...it, sockets: it.sockets.map(() => null) })) },
  { id: 'sets', name: 'Set bonuses', strip: (c) => mapEquipped(c, (it) => ({ ...it, set: null })) },
  {
    id: 'talents', name: 'Talents', strip: (c) => {
      const r = c.roster;
      return { ...c, roster: { ...r, rev: r.rev + 1e6, hero: { ...r.hero, talents: [] },
        allies: Object.fromEntries(Object.entries(r.allies).map(([k, a]) => [k, { ...a, tal: 0 }])) as typeof r.allies,
        pets: Object.fromEntries(Object.entries(r.pets).map(([k, p]) => [k, { ...p, skills: [0, 0, 0, 0] }])) as typeof r.pets } };
    },
  },
  { id: 'pet', name: 'Pet', strip: (c, u) => (u === 'pet' ? c : { ...c, roster: { ...c.roster, rev: c.roster.rev + 2e6, pet: null } }) },
  { id: 'atlas', name: 'Sky Atlas & Boons', strip: (c) => ({ ...c, atlas: { ...c.atlas, path: [] }, boons: [] }) },
  { id: 'sparks', name: 'Sparks', strip: (c) => ({ ...c, sparks: 0 }) },
  { id: 'summit', name: 'Summit', strip: (c) => ({ ...c, summit: { basecamp: 0, longWatch: 0, steadyHands: 0 } }) },
  { id: 'sky', name: 'Sky Clock', strip: (c) => ({ ...c, sky: { ...c.sky, phase: '' } }) },
];

// ---------- Rows ----------
interface RowDef { id: string; label: string; text: string; fmt: SheetFmt; kind: 'rel' | 'flat'; lower?: boolean; get: (s: GameState) => number }
const noOverdrive = (s: GameState): GameState => ({ ...s, abilities: { ...s.abilities, overdrive: { ...s.abilities.overdrive, active: 0 }, goldRush: { ...s.abilities.goldRush, active: 0 } } });
const HERO_ROWS: readonly RowDef[] = [
  { id: 'tap', label: 'Damage per tap', text: 'Each tap, before crits and combo (it includes a share of your crew\'s DPS)', fmt: 'num', kind: 'rel', get: (s) => E.tapDamage(s, false) },
  { id: 'crit', label: 'Crit chance', text: 'Chance a tap crits', fmt: 'pct', kind: 'flat', get: (s) => E.critChance(s) },
  { id: 'critDmg', label: 'Crit damage', text: 'A crit hits this much of a normal tap', fmt: 'pct', kind: 'flat', get: (s) => E.critMult(s) },
  { id: 'combo', label: 'Combo window', text: 'Seconds your combo holds after a tap', fmt: 'sec', kind: 'flat', get: (s) => E.comboGrace(s) },
  { id: 'hp', label: 'Max HP', text: 'The party\'s health', fmt: 'num', kind: 'rel', get: (s) => E.partyMaxHp(s) },
  { id: 'dr', label: 'Damage reduction', text: 'Cut from every enemy hit', fmt: 'pct', kind: 'flat', get: (s) => E.damageReduction(s) },
  { id: 'regen', label: 'Heal per kill', text: 'Share of max HP a kill restores', fmt: 'pct', kind: 'flat', get: (s) => E.regenShare(s) },
  { id: 'heal', label: 'Heal power', text: 'Every heal the party gets is multiplied by this', fmt: 'mult', kind: 'rel', get: (s) => E.healPower(s) },
  { id: 'power', label: 'Ability power', text: 'Strength of Overdrive, Gold Rush and Skyfall', fmt: 'mult', kind: 'rel', get: (s) => E.abilityMult(s, 'overdrive') / B.ABILITY.overdrive.mult },
  { id: 'cooldown', label: 'Ability cooldown', text: 'Overdrive\'s recharge (the others scale the same way)', fmt: 'sec', kind: 'rel', lower: true, get: (s) => E.abilityCooldown(s, 'overdrive') },
  { id: 'gold', label: 'Gold find', text: 'Gold from every kill and Floor Bounty', fmt: 'mult', kind: 'rel', get: (s) => E.baseGoldMult(s) },
  { id: 'luck', label: 'Lucky drops', text: `Chance a kill drops x${B.BOON.luckyFind.mult} gold`, fmt: 'pct', kind: 'flat', get: (s) => E.luckyChance(s) },
];
const allyEvery = (s: GameState, id: AllyId): number => E.combatOf(s, id)?.every ?? ALLIES[id].every;
const allyRows = (id: AllyId): RowDef[] => {
  const rows: RowDef[] = [
    { id: 'dps', label: 'DPS', text: 'Damage per second while standing', fmt: 'num', kind: 'rel', get: (s) => E.unitDps(s, id, s.crew[id]) },
    { id: 'hit', label: 'Damage per hit', text: 'One swing at its own rhythm', fmt: 'num', kind: 'rel', get: (s) => E.unitDps(s, id, s.crew[id]) * allyEvery(s, id) },
    { id: 'speed', label: 'Attack speed', text: 'Swings per second', fmt: 'rate', kind: 'rel', get: (s) => 1 / allyEvery(s, id) },
    { id: 'hp', label: 'Max HP', text: 'Its own health', fmt: 'num', kind: 'rel', get: (s) => E.crewMaxHp(s, id) },
  ];
  const sig = ALLIES[id].signature.proc(1);
  if (sig.t === 'song') {
    rows.push({ id: 'heal', label: 'Healing', text: 'Max HP per second it heals while your combo burns high', fmt: 'pct', kind: 'rel', get: (s) => {
      const c = E.combatOf(s, id)?.signature;
      return (c?.t === 'song' ? c.healPerSec : 0) * allyAttrMult(id, s.roster.allies[id].rank).heal * E.healPower(s);
    } });
  }
  return rows;
};
const petRows = (id: PetId): RowDef[] => {
  const rows: RowDef[] = [
    { id: 'power', label: 'Attack power', text: 'Share of the team\'s damage since its last attack that each attack deals', fmt: 'pct', kind: 'rel', get: (s) => E.breathPower(s) },
    { id: 'every', label: PETS[id].trigger === 'taps' ? 'Attacks every (taps)' : 'Attacks every', text: PETS[id].trigger === 'taps' ? 'Your taps between its attacks' : 'Seconds between its attacks', fmt: PETS[id].trigger === 'taps' ? 'num' : 'sec', kind: 'rel', lower: true, get: (s) => E.breathEvery(s) },
    { id: 'hit', label: 'Next attack', text: 'Damage if it attacked now (it charges from the team\'s damage)', fmt: 'num', kind: 'rel', get: (s) => E.breathDamage(s) },
  ];
  rows.push({ id: 'crit', label: 'Crit damage', text: 'Its crits use your crit damage', fmt: 'pct', kind: 'flat', get: (s) => E.critMult(s) });
  return rows;
};

function evalRows(defs: readonly RowDef[], s: GameState, unit: SheetUnit): SheetRow[] {
  const n = STEPS.length;
  const states: GameState[] = new Array(n + 1);
  let c = noOverdrive(s);
  states[n] = c;
  for (let k = n - 1; k >= 0; k--) states[k] = c = STEPS[k].strip(c, unit);
  const vals = states.map((st) => defs.map((d) => d.get(st)));
  return defs.map((d, i) => {
    const base = vals[0][i], value = vals[n][i];
    const kind = d.kind === 'rel' && !(Math.abs(base) > 1e-300) ? 'flat' : d.kind;
    const scale = kind === 'rel' ? base : 1;
    const parts: SheetPart[] = [];
    for (let k = 0; k < n; k++) {
      const delta = (vals[k + 1][i] - vals[k][i]) / scale;
      if (Number.isFinite(delta) && Math.abs(delta) > 1e-9) parts.push({ id: STEPS[k].id, name: STEPS[k].name, delta });
    }
    return { id: d.id, label: d.label, text: d.text, fmt: d.fmt, kind, base, value, bonus: kind === 'rel' ? value / base - 1 : value - base, lowerIsBetter: !!d.lower, parts };
  });
}

// ---------- Attributes ----------
const pc = (x: number): string => `${(x * 100).toFixed(x * 100 < 10 ? 1 : 0)}%`;
function heroEffect(a: AttrId, v: number): string {
  const e = dim(v);
  switch (a) {
    case 'str': return `+${pc(HERO_PER.str.tap * e)} tap damage, +${pc(HERO_PER.str.critMult * e)} crit damage`;
    case 'agi': return `+${pc(HERO_PER.agi.crit * e)} crit chance, +${(HERO_PER.agi.comboTime * e).toFixed(2)} s combo window`;
    case 'con': return `+${pc(HERO_PER.con.hp * e)} max HP, +${pc(HERO_PER.con.dr * e)} damage reduction`;
    case 'int': return `+${pc(HERO_PER.int.power * e)} ability power, -${pc(HERO_PER.int.cooldown * e)} cooldowns`;
    case 'spi': return `+${pc(HERO_PER.spi.regen * e)} heal per kill, +${pc(HERO_PER.spi.heal * e)} heal power`;
    case 'lck': return `+${pc(HERO_PER.lck.gold * e)} gold find, +${pc(HERO_PER.lck.luck * e)} lucky drops`;
  }
}
/** Ally / pet attribute effects come from growth past rank 1 / pet level 1 (the innate values are its base). */
function unitEffect(a: AttrId, total: Attrs, innate: Attrs, pet: boolean, share: number): string {
  const g = grownPoints(total, innate);
  if (a === 'spi') return `+${pc(UNIT_PER.heal * dim(g.spi))} healing`;
  if (pet) return a === 'con' ? 'Pets are never hit' : `Grows its attack share with its level (now ${pc(share)})`;
  if (a === 'con') return `+${pc(UNIT_PER.allyHp * dim(g.con))} max HP`;
  return `+${pc(UNIT_PER.allyDmg * dim(g.off))} damage (STR + AGI + INT + LCK)`;
}
const r1 = (x: number): number => Math.round(x * 10) / 10;
function attrRows(base: Attrs, total: Attrs, effect: (a: AttrId) => string, hero: boolean): SheetAttr[] {
  return ATTR_IDS.map((a) => ({
    id: a, name: ATTR_INFO[a].name, short: ATTR_INFO[a].short, text: hero ? ATTR_INFO[a].hero : ATTR_INFO[a].unit,
    base: r1(base[a]), bonus: r1(total[a] - base[a]), total: r1(total[a]), effect: effect(a),
  }));
}

// ---------- The sheet ----------
const ALLY_COLOR = (id: AllyId): string => ALLIES[id].color;
export function sheet(s: GameState, unit: SheetUnit): StatSheet {
  if (unit === 'hero') {
    const cls = s.climberClass;
    const st = s.attrs ?? newAttrs();
    const lv = s.roster.hero.level;
    const total = heroAttrs(cls, st);
    const cost = E.attrRespecCost(s);
    const spent = attrSpent(st);
    return {
      unit, available: true, id: cls, name: 'Climber', role: B.CLASS[cls].name, level: lv, sub: `Climb level ${s.climberLevel}`,
      portrait: { kind: 'class', ref: cls, sprite: `climber-${cls}`, color: '#ffd166', tier: 0 },
      attrs: attrRows(CLASS_BASE[cls], total, (a) => (st.pts[a] > 0 ? heroEffect(a, st.pts[a]) : `Each point: ${heroEffect(a, 1)}`), true),
      rows: evalRows(HERO_ROWS, s, unit),
      points: { free: attrFree(st, lv), earned: attrEarned(lv), spent, resetCost: cost, canReset: spent > 0 && s.gold >= cost, respecs: st.respecs },
    };
  }
  if (unit === 'pet') {
    const id = s.roster.pet;
    const p = id ? s.roster.pets[id] : null;
    if (!id || !p?.owned || p.hatch > 0 || !E.petOf(s)) {
      // R2-UI D23: the egg that hatches first becomes the active pet (pets.eggBattle): show it instead of "Empty"
      const egg = id && p?.owned && p.hatch > 0 ? id : nextEgg(s.roster);
      if (!egg) return empty(unit, id ?? 'none', 'No pet', 'Hatch or choose a pet in the Den');
      const n = s.roster.pets[egg].hatch;
      return { ...empty(unit, egg, s.roster.pets[egg].nick ?? PETS[egg].name, `Egg · hatches after ${n} more battle${n === 1 ? '' : 's'}`), role: PETS[egg].animal, egg: n,
        portrait: { kind: 'pet', ref: egg, sprite: '', color: PETS[egg].color, tier: 0 } };
    }
    const total = petAttrs(id, p.level);
    const tier = petTier(p.level);
    return {
      unit, available: true, id, name: p.nick ?? PETS[id].name, role: PETS[id].animal, level: p.level, sub: PETS[id].tiers[tier], // PETS (order 106): its nick
      portrait: { kind: 'pet', ref: id, sprite: E.petSprite(id, tier + 1), color: PETS[id].color, tier },
      attrs: attrRows(petInnate(id), total, (a) => unitEffect(a, total, petInnate(id), true, E.breathPower(s)), false),
      rows: evalRows(petRows(id), s, unit),
      points: null,
    };
  }
  const slot = unit === 'ally1' ? 0 : 1;
  const id = s.roster.active[slot];
  if (!id || !E.fighters(s).includes(id)) return empty(unit, 'none', `Ally ${slot + 1}`, slot === 1 ? 'Recruit a second ally to fill this slot' : 'Choose an ally on the Allies screen');
  const lv = s.crew[id];
  const rank = s.roster.allies[id].rank;
  const total = allyAttrs(id, rank);
  return {
    unit, available: true, id, name: ALLIES[id].name, role: ALLIES[id].role, level: lv, sub: `Rank ${s.roster.allies[id].rank}`,
    portrait: { kind: 'ally', ref: id, sprite: E.allySprite(id), color: ALLY_COLOR(id), tier: 0 },
    attrs: attrRows(allyInnate(id), total, (a) => unitEffect(a, total, allyInnate(id), false, 0), false),
    rows: evalRows(allyRows(id), s, unit),
    points: null,
  };
}
function empty(unit: SheetUnit, id: string, name: string, sub: string): StatSheet {
  return { unit, available: false, id, name, role: '', level: 0, sub, portrait: { kind: unit === 'pet' ? 'pet' : 'ally', ref: id, sprite: '', color: '#5d6a8a', tier: 0 }, attrs: [], rows: [], points: null };
}
