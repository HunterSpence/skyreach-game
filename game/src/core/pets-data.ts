/**
 * Pets (v0.2 slice-roster): animals only. One active pet: a themed team buff, a small auto-attack, levels 1-30, three growth
 * tiers and four skill nodes. Vesper the dragon is the Legendary pet (her v0.1 breath numbers are kept exactly).
 * Design: docs/design/2026-11-14-roster-pets-talents.md §2. Pure data; reducers in pets.ts.
 */
import type { DmgType, PatchKey, PetExtra, Phase, Source, TeamTag } from './allies-data';
// INT-CORE (wave 2): Vesper reads the live dragon numbers. balance.ts imports nothing from the roster, so there is no cycle.
import { K } from './balance';
/** v0.1 dragon level d (1..10) -> Vesper's pet level (exported below as DRAGON_TO_PET_LEVEL). */
const DRAGON_TO_PET_LEVEL_: readonly number[] = [1, 4, 7, 10, 13, 16, 20, 23, 26, 30];

export type PetId =
  | 'vesper' | 'stormhawk' | 'emberfox' | 'frostlynx' | 'moonowl' | 'ironboar' | 'whalecalf' | 'cliffgoat' | 'mistwolf' | 'thunderram' | 'glasswing';
export const PET_IDS: readonly PetId[] = [
  'vesper', 'stormhawk', 'emberfox', 'frostlynx', 'moonowl', 'ironboar', 'whalecalf', 'cliffgoat', 'mistwolf', 'thunderram', 'glasswing',
];
export const PET_MAX_LEVEL = 30;
/** Growth tiers: small 1-9, medium 10-19, large 20-30 (evolutions at 10 and 20). */
export const PET_TIER_AT: readonly number[] = [1, 10, 20];
export const petTier = (level: number): 0 | 1 | 2 => (level >= 20 ? 2 : level >= 10 ? 1 : 0);
// PETS (order 106): pets level 2.5x slower (was 65 x L). Old saves keep their levels: a stored XP is always under the new need.
export const PET_XP_SLOW = 2.5;
export const petXpToNext = (level: number): number => Math.round(65 * PET_XP_SLOW * level);
export const PET_XP = { kill: 1, guardian: 10, treat: 150 } as const;
/** Battles until an egg hatches (Vesper's = the dragon's K.dragonHatchKills). */
export const PET_HATCH = 15;
/** Skill nodes: [Bond, Fang, Instinct, Signature], 3 ranks each, unlocked at these levels; points = floor(level / 3). */
export const PET_SKILL_UNLOCK: readonly number[] = [1, 5, 10, 20];
export const PET_SKILL_RANKS = 3;
export const PET_SKILL = { bond: 0.08, fang: 0.06, instinct: 0.2, instinctGuardian: 0.1, timer: 0.1, taps: 1 } as const;
export const petSkillPoints = (level: number): number => Math.floor(level / 3);
export const RARITY_NAMES = ['', 'Common', 'Rare', 'Epic', 'Legendary'] as const;
export const RARITY_COLORS = ['', '#b8bec9', '#4aa3ff', '#b36bff', '#ffa53a'] as const;

/** A buff key is a RosterMods patch key, or 'nightGuard' (Guard half-windows + ms at Night only: an extra, not a patch). */
export type BuffKey = PatchKey | 'nightGuard';
export interface PetDef {
  id: PetId;
  name: string;
  animal: string;
  rarity: 1 | 2 | 3 | 4;
  type: DmgType;
  trigger: 'timer' | 'taps';
  /** Seconds or taps between attacks. */
  every: number;
  /** Attack share at level 1 and 30 (linear), unless `knots` gives the curve. */
  share: readonly [number, number];
  knots?: readonly (readonly [number, number])[];
  guardianMult: number;
  phase: { phase: Phase; mult: number } | null;
  buff: { key: BuffKey; from: number; to: number; text: (v: number) => string };
  extra: ((instinct: number) => PetExtra) | null;
  extraText: string;
  attackName: string;
  signature: string;
  tiers: readonly [string, string, string];
  sources: readonly Source[];
  hatch: number;
  color: string;
}
const pc = (x: number): string => `${Math.round(x * 1000) / 10}%`;
const r2 = (x: number): number => Math.round(x * 100) / 100;
export const PETS: Record<PetId, PetDef> = {
  vesper: {
    id: 'vesper', name: 'Vesper', animal: 'Dragon', rarity: 4, type: 'fire', trigger: 'timer', get every() { return K.dragonBreathEvery; },
    // The LIVE dragon formula (balance.ts K.dragonPower at levels 1..10) placed on the mapped pet levels (DRAGON_TO_PET_LEVEL):
    // her breath is the dragon's whatever the tuning (INT-CORE: was a copy that drifted when atlas retuned the dragon).
    // Getters: the sim's B.tune() knobs (dragonPower, dragonHatchKills, ...) reach her too.
    get share() { return [K.dragonPower[0], K.dragonPower[K.dragonPower.length - 1]] as const; },
    get knots() { return DRAGON_TO_PET_LEVEL_.map((lv, i) => [lv, K.dragonPower[i]] as [number, number]); },
    get guardianMult() { return K.dragonGuardianMult; }, phase: null,
    buff: { key: 'bossDamage', from: 0.05, to: 0.15, text: (v) => `+${pc(v)} damage to Guardians` },
    extra: null, extraText: `Her breath hits Guardians x${K.dragonGuardianMult}`, attackName: 'Breath', signature: 'Breathes more often',
    tiers: ['Hatchling', 'Drake', 'Sky Dragon'], sources: [{ t: 'firstGuardian' }], get hatch() { return K.dragonHatchKills; }, color: '#ff7a45',
  },
  stormhawk: {
    id: 'stormhawk', name: 'Storm Hawk', animal: 'Hawk', rarity: 3, type: 'storm', trigger: 'taps', every: 8, share: [0.04, 0.18],
    guardianMult: 1, phase: null,
    buff: { key: 'critChance', from: 0.02, to: 0.06, text: (v) => `+${pc(v)} crit chance` },
    extra: () => ({ t: 'petCrit' }), extraText: 'Its dives can crit like your taps', attackName: 'Dive', signature: 'Dives sooner',
    tiers: ['Fledgling', 'Storm Hawk', 'Thunderwing'], sources: [{ t: 'den' }, { t: 'summon' }], hatch: PET_HATCH, color: '#7aa8ff',
  },
  emberfox: {
    id: 'emberfox', name: 'Ember Fox', animal: 'Fox', rarity: 2, type: 'fire', trigger: 'timer', every: 2.5, share: [0.03, 0.14],
    guardianMult: 1, phase: null,
    buff: { key: 'gold', from: 0.05, to: 0.2, text: (v) => `+${pc(v)} gold` },
    extra: (k) => ({ t: 'petGold', chance: r2(0.05 * k), mult: 3 }), extraText: 'Some bites drop x3 kill gold', attackName: 'Bite', signature: 'Bites more often',
    tiers: ['Kit', 'Ember Fox', 'Blaze Fox'], sources: [{ t: 'stageBoss', stage: 2 }], hatch: PET_HATCH, color: '#ff8a3d',
  },
  frostlynx: {
    id: 'frostlynx', name: 'Frost Lynx', animal: 'Lynx', rarity: 2, type: 'frost', trigger: 'timer', every: 2, share: [0.03, 0.14],
    guardianMult: 1, phase: null,
    buff: { key: 'strikeEvery', from: 0.04, to: 0.12, text: (v) => `Enemies strike ${pc(v)} slower` },
    extra: (k) => ({ t: 'chill', seconds: r2(0.2 * k) }), extraText: 'Each pounce chills: the next strike comes later', attackName: 'Pounce', signature: 'Pounces more often',
    tiers: ['Cub', 'Frost Lynx', 'Glacier Lynx'], sources: [{ t: 'stageBoss', stage: 4 }], hatch: PET_HATCH, color: '#8fe3ff',
  },
  moonowl: {
    id: 'moonowl', name: 'Moon Owl', animal: 'Owl', rarity: 3, type: 'moon', trigger: 'timer', every: 4, share: [0.04, 0.16],
    guardianMult: 1, phase: { phase: 'night', mult: 1.5 },
    buff: { key: 'nightGuard', from: 4, to: 12, text: (v) => `Guard windows +${Math.round(v)} ms at Night` },
    extra: null, extraText: 'Swoops hit x1.5 at Night', attackName: 'Swoop', signature: 'Swoops more often',
    tiers: ['Owlet', 'Moon Owl', 'Eclipse Owl'], sources: [{ t: 'stageBoss', stage: 6 }, { t: 'summon' }], hatch: PET_HATCH, color: '#c8b8ff',
  },
  ironboar: {
    id: 'ironboar', name: 'Iron Boar', animal: 'Boar', rarity: 1, type: 'physical', trigger: 'timer', every: 3.5, share: [0.03, 0.13],
    guardianMult: 1.2, phase: null,
    buff: { key: 'hp', from: 0.06, to: 0.24, text: (v) => `Party HP +${pc(v)}` },
    extra: (k) => ({ t: 'stagger', every: 3, seconds: r2(0.3 * k) }), extraText: 'Every 3rd charge staggers a boss', attackName: 'Charge', signature: 'Charges more often',
    tiers: ['Piglet', 'Iron Boar', 'Siege Boar'], sources: [{ t: 'stageBoss', stage: 1 }], hatch: PET_HATCH, color: '#b0a08f',
  },
  whalecalf: {
    id: 'whalecalf', name: 'Sky Whale Calf', animal: 'Whale', rarity: 3, type: 'water', trigger: 'timer', every: 5, share: [0.03, 0.13],
    guardianMult: 1, phase: null,
    buff: { key: 'offlineGold', from: 0.1, to: 0.4, text: (v) => `Offline gold +${pc(v)}` },
    extra: (k) => ({ t: 'petHeal', share: r2(0.01 * k * 100) / 100 }), extraText: 'Each spout heals the party a little', attackName: 'Spout', signature: 'Spouts more often',
    tiers: ['Calf', 'Sky Whale', 'Cloud Leviathan'], sources: [{ t: 'den' }, { t: 'summon' }], hatch: PET_HATCH, color: '#6fd0e8',
  },
  cliffgoat: {
    id: 'cliffgoat', name: 'Cliff Goat', animal: 'Goat', rarity: 1, type: 'physical', trigger: 'taps', every: 10, share: [0.04, 0.17],
    guardianMult: 1, phase: null,
    buff: { key: 'comboTime', from: 0.1, to: 0.4, text: (v) => `Combo holds +${r2(v)} s longer` },
    extra: (k) => ({ t: 'petCombo', steps: Math.max(1, Math.round(k)) }), extraText: 'Each headbutt adds a combo step', attackName: 'Headbutt', signature: 'Headbutts sooner',
    tiers: ['Kid', 'Cliff Goat', 'Summit Ram'], sources: [{ t: 'den' }], hatch: PET_HATCH, color: '#e8dcc0',
  },
  mistwolf: {
    id: 'mistwolf', name: 'Mist Wolf', animal: 'Wolf', rarity: 2, type: 'shadow', trigger: 'timer', every: 1.5, share: [0.03, 0.13],
    guardianMult: 1, phase: null,
    buff: { key: 'crew', from: 0.03, to: 0.1, text: (v) => `Allies deal +${pc(v)} damage` },
    extra: (k) => ({ t: 'bleed', share: r2(0.2 * k), seconds: 3 }), extraText: 'Bites bleed over 3 s', attackName: 'Bite', signature: 'Bites more often',
    tiers: ['Pup', 'Mist Wolf', 'Fog Alpha'], sources: [{ t: 'stageBoss', stage: 3 }], hatch: PET_HATCH, color: '#a6b4d6',
  },
  thunderram: {
    id: 'thunderram', name: 'Thunder Ram', animal: 'Ram', rarity: 3, type: 'storm', trigger: 'taps', every: 12, share: [0.05, 0.2],
    guardianMult: 1.2, phase: null,
    buff: { key: 'abilityPower', from: 0.05, to: 0.2, text: (v) => `Abilities +${pc(v)} stronger` },
    extra: (k) => ({ t: 'petCdr', seconds: r2(1 * k) }), extraText: 'Each ram cuts ability cooldowns', attackName: 'Ram', signature: 'Rams sooner',
    tiers: ['Lamb', 'Thunder Ram', 'Storm Bighorn'], sources: [{ t: 'stageBoss', stage: 7 }, { t: 'summon' }], hatch: PET_HATCH, color: '#ffd84d',
  },
  glasswing: {
    id: 'glasswing', name: 'Glass-wing Swarm', animal: 'Butterflies', rarity: 2, type: 'light', trigger: 'timer', every: 1, share: [0.02, 0.11],
    guardianMult: 1, phase: null,
    buff: { key: 'tap', from: 0.03, to: 0.12, text: (v) => `Tap damage +${pc(v)}` },
    extra: null, extraText: 'A flutter of tiny hits', attackName: 'Flutter', signature: 'Flutters more often',
    tiers: ['Brood', 'Glass-wing Swarm', 'Prism Swarm'], sources: [{ t: 'den' }, { t: 'trophy', id: 'weeklyAll' }], hatch: PET_HATCH, color: '#9ff0d8',
  },
};
/** v0.1 dragon level d (1..10) → Vesper's pet level; drake (d 4) = 10 and sky dragon (d 7) = 20 line up with the evolutions. */
export const DRAGON_TO_PET_LEVEL: readonly number[] = DRAGON_TO_PET_LEVEL_;
export const SUMMON_PETS: readonly PetId[] = PET_IDS.filter((p) => PETS[p].sources.some((s) => s.t === 'summon' || s.t === 'den'));

const PET_TAGS: Record<PetId, readonly TeamTag[]> = {
  vesper: ['beast', 'mage'], stormhawk: ['beast', 'ranged'], emberfox: ['beast', 'support'], frostlynx: ['beast', 'support'],
  moonowl: ['beast', 'support'], ironboar: ['beast', 'tank'], whalecalf: ['beast', 'healer'], cliffgoat: ['beast', 'support'],
  mistwolf: ['beast', 'melee'], thunderram: ['beast', 'mage'], glasswing: ['beast', 'support'],
};
/** Tags of a pet (every pet is a 'beast'; [] for an unknown id). */
export const petTags = (id: string): TeamTag[] => [...(PET_TAGS[id as PetId] ?? [])];
