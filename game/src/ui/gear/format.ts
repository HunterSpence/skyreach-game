/** Pure text helpers for the gear screens (no DOM: unit-tested in tests/unit/gearui.test.ts). */
import { formatNumber } from '../../core/codec';
import { weekOf } from '../../core/daily';
import * as D from '../../core/gear-data';
import type { Currency, GearMods, GearProc, Item, Reward, SlotId, SlotKind, StatId } from '../../core/gear-data';
import { procOf } from '../../core/gear';

export const DAY_MS = 86400000;

export const CUR_NAME: Record<Currency, string> = {
  skyglass: 'Skyglass', glimmer: 'Glimmer', starsilver: 'Starsilver', skyhearts: 'Skyhearts', keys: 'Cache Keys', sigils: 'Summon Sigils',
};
const CUR_ONE: Record<Currency, string> = { ...CUR_NAME, skyhearts: 'Skyheart', keys: 'Cache Key', sigils: 'Summon Sigil' };
export const KIND_NAME: Record<SlotKind, string> = {
  weapon: 'Weapon', helm: 'Helm', armor: 'Armor', boots: 'Boots', ring: 'Ring', necklace: 'Necklace', relic: 'Relic',
};
export const SLOT_NAME: Record<SlotId, string> = {
  weapon: 'Weapon', helm: 'Helm', armor: 'Armor', boots: 'Boots', ring1: 'Ring', ring2: 'Ring', necklace: 'Necklace', relic: 'Relic',
};
/** Short stat names for chips and the GearMods line. */
export const STAT_SHORT: Record<StatId, string> = {
  tap: 'Tap', crew: 'Crew', critChance: 'Crit', critDmg: 'Crit dmg', comboTime: 'Combo time', comboCap: 'Combo cap', hp: 'HP',
  regen: 'Regen', dr: 'Damage taken', gold: 'Gold', cdr: 'Cooldowns', abilityPower: 'Abilities', dragon: 'Dragon', offline: 'Offline gold',
  guardianTime: 'Guardian timer',
};

/** Whole numbers with grouping below 10,000, the game's compact notation above. */
export const fmtNum = (n: number): string =>
  !Number.isFinite(n) ? '0' : Math.abs(n) < 10000 ? Math.floor(n).toLocaleString('en-US') : formatNumber(n);

/** A percentage with 0-2 decimals by size: 0.0523 -> "5.2%", 0.0085 -> "0.85%", 0.2 -> "20%". */
export function pct(x: number): string {
  const p = x * 100;
  const a = Math.abs(p);
  const d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 1 : 2;
  return `${trim(p.toFixed(d))}%`;
}
/** Published odds: up to 2 decimals, 3 significant digits for tiny rates (0.00045 -> "0.045%"). */
export function odds(p: number): string {
  const x = p * 100;
  if (x === 0) return '0%';
  if (x < 0.1) return `${trim(x.toPrecision(2))}%`;
  return `${trim(x.toFixed(2))}%`;
}
const trim = (s: string): string => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);

/** A stat value as the item card shows it ("+5.2%", "+1.2%" crit points, "+0.12x", "+0.4 s"; cooldown as a reduction). */
export function statValueText(stat: StatId, v: number): string {
  const u = D.STAT[stat].unit;
  if (stat === 'cdr' || stat === 'dr') return `-${pct(v)}`;
  if (u === 'pct' || u === 'pts') return `+${pct(v)}`;
  if (u === 'x') return `+${trim(v.toFixed(v >= 1 ? 2 : 3).replace(/0$/, ''))}x`;
  return `+${trim(v.toFixed(v >= 10 ? 1 : 2))} s`;
}
/** A signed delta in the stat's own unit, for compare arrows ("5.2%", "0.04x", "0.2 s"), without the sign. */
export function deltaText(stat: StatId, d: number): string {
  const a = Math.abs(d);
  const u = D.STAT[stat].unit;
  if (u === 'pct' || u === 'pts') return pct(a);
  if (u === 'x') return `${trim(a.toFixed(3))}x`;
  return `${trim(a.toFixed(2))} s`;
}

/** "Rare Helm · iLv 84 · +6". */
export function itemSubline(it: Item, kind: SlotKind): string {
  const parts = [`${D.RARITY[it.rarity].name} ${KIND_NAME[kind]}`, `iLv ${it.ilvl}`];
  if (it.plus > 0) parts.push(`+${it.plus}`);
  return parts.join(' · ');
}

const ordinal = (n: number): string => {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};
/** Keys whose numbers are shares of 1 (shown as %); others print as plain numbers. */
const SHARE_KEYS = new Set(['chance', 'dr', 'fade', 'share', 'fullHpTap', 'perKill', 'tapPerCrit', 'tapCap']);
/** The unique/Celestial effect text with its numbers filled in ("Every 45th tap calls lightning for 35x tap damage"). */
export function procText(template: string, p: GearProc): string {
  const vals = p as unknown as Record<string, number>;
  const share = (k: string) => SHARE_KEYS.has(k) || (k === 'gold' && p.t === 'comboGold') || (k === 'cap' && p.t === 'killStack');
  const filled = template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vals[k];
    if (typeof v !== 'number') return k;
    return share(k) ? pct(v) : trim(String(Math.round(v * 100) / 100));
  });
  return filled.replace(/\b(\d+)th\b/g, (_, n: string) => ordinal(Number(n)));
}
/** The item's effect at its level, and the next breakpoint ("+10: every 45th tap ..."), or null for plain items. */
export function uniqueLines(it: Item): { now: string; next: string | null } | null {
  if (!it.unique) return null;
  const u = D.UNIQUES[it.unique];
  const cap = D.RARITY[it.rarity].cap;
  const now = procText(u.text, procOf(it)!);
  const tier = it.plus >= cap ? 2 : it.plus >= 10 ? 1 : 0;
  const at = tier === 0 ? Math.min(10, cap) : tier === 1 ? cap : null;
  const nextTier = tier === 0 && cap <= 10 ? 2 : tier + 1;
  return { now, next: at === null || nextTier > 2 ? null : `+${at}: ${procText(u.text, u.procs[nextTier])}` };
}

/** The GearMods line on the Hero screen: every non-neutral effect, biggest player-facing ones first. */
export function modsSummary(m: GearMods): string[] {
  const out: string[] = [];
  const mul = (label: string, v: number) => { if (Math.abs(v - 1) > 1e-6) out.push(`${label} +${pct(v - 1)}`); };
  const add = (label: string, v: number, f: (x: number) => string) => { if (v > 1e-9) out.push(`${label} ${f(v)}`); };
  mul('Tap', m.tap);
  add('Crit', m.critChance, (x) => `+${pct(x)}`);
  add('Crit dmg', m.critMult, (x) => `+${trim(x.toFixed(2))}x`);
  mul('Crew', m.crew);
  mul('Abilities', m.abilityPower);
  if (m.cooldown < 1 - 1e-6) out.push(`Cooldowns -${pct(1 - m.cooldown)}`);
  mul('Gold', m.gold);
  mul('HP', m.hp);
  add('Damage taken', m.damageReduction, (x) => `-${pct(x)}`);
  add('Regen', m.regen, (x) => `${pct(x)}/kill`);
  mul('Dragon', m.dragon);
  if (m.breathEvery < 1 - 1e-6) out.push(`Breath ${pct(1 - m.breathEvery)} sooner`);
  add('Combo time', m.comboTime, (x) => `+${trim(x.toFixed(2))} s`);
  add('Combo cap', m.comboCap, (x) => `+${trim(x.toFixed(2))}x`);
  mul('Offline gold', m.offlineGold);
  add('Guardian timer', m.guardianTime, (x) => `+${trim(x.toFixed(1))} s`);
  add('Gold Rush', m.goldRushTime, (x) => `+${trim(x.toFixed(1))} s`);
  return out;
}

/** "3 h 12 m", "12 m 05 s", "2 d 4 h". */
export function countdown(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${String(m).padStart(2, '0')} m`;
  return `${m} m ${String(s).padStart(2, '0')} s`;
}
/** ms until the local day key rises (local midnight), from a trusted now and tz (minutes east). */
export const msToMidnight = (now: number, tz: number): number => {
  const local = now + tz * 60000;
  return DAY_MS - (((local % DAY_MS) + DAY_MS) % DAY_MS);
};
/** ms until the Monday-based week rolls over. */
export function msToWeek(now: number, tz: number): number {
  const day = Math.floor((now + tz * 60000) / DAY_MS);
  let k = 1;
  while (weekOf(day + k) === weekOf(day)) k++;
  return (k - 1) * DAY_MS + msToMidnight(now, tz);
}

/** The icon id and a short label of one reward ("40", "30 min", "Rare item"). */
export interface RewardChip { icon: string; text: string; title: string; rarity?: number }
export function rewardChip(r: Reward): RewardChip {
  switch (r.t) {
    case 'gold': return { icon: 'gold', text: r.minutes >= 60 ? `${Math.round(r.minutes / 6) / 10} h` : `${Math.round(r.minutes)} min`, title: `${Math.round(r.minutes)} minutes of gold income` };
    case 'cur': return { icon: curIcon(r.cur), text: fmtNum(r.n), title: `${fmtNum(r.n)} ${r.n === 1 ? CUR_ONE[r.cur] : CUR_NAME[r.cur]}` };
    case 'cache': return { icon: `cache-${r.grade}`, text: `x${r.n}`, title: `${r.n} ${D.CACHE[r.grade].name}` };
    case 'gem': return { icon: r.gem === 'any' ? 'hud-gempouch' : gemIcon(r.gem, r.tier), text: `T${r.tier}`, title: `${r.n} Tier ${r.tier} gem` };
    case 'item': {
      const nm = D.RARITY[r.rarity].name;
      const what = r.unique ? `${nm} unique` : r.set === 'featured' ? `${nm} featured` : `${nm} item`;
      return { icon: 'gear-random', text: nm, title: what, rarity: r.rarity };
    }
  }
}
export const curIcon = (c: Currency): string => (c === 'keys' ? 'cache-key' : c === 'sigils' ? 'sigil' : `cur-${c}`);
/** Gem art: 3 cuts per type (rough T1-3, cut T4-6, radiant T7-8). */
export const gemIcon = (type: string, tier: number): string => `gem-${type}-${tier <= 3 ? 1 : tier <= 6 ? 2 : 3}`;
/** Item art id: uniques and Celestials use their own id as the base. */
export const itemIcon = (it: Pick<Item, 'base'>): string => `gear-${it.base}`;
export const roman = (n: number): string => ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'][n - 1] ?? String(n);
