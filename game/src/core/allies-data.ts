/**
 * Roster layer (v0.2 slice-roster): ally ids, the 12-ally table, duos, the shared gold curve and the RosterMods contract.
 * Design: docs/design/2026-11-14-roster-pets-talents.md. Pure data; reducers live in allies.ts, pets.ts and talents.ts.
 * Rule: no import of engine.ts / balance.ts / codec.ts (wave 2 makes the engine import the roster; a back import would cycle).
 */

// ---------- Ids ----------
export type AllyId = 'brann' | 'wren' | 'lumen' | 'kesh' | 'astra' | 'marro' | 'sela' | 'nix' | 'hale' | 'corin' | 'dagny' | 'sorrel';
export const ALLY_IDS: readonly AllyId[] = ['brann', 'wren', 'lumen', 'kesh', 'astra', 'marro', 'sela', 'nix', 'hale', 'corin', 'dagny', 'sorrel'];
/** v0.1 crew1..crew5 → the five original allies (names kept). */
export const CREW_TO_ALLY = { crew1: 'brann', crew2: 'wren', crew3: 'lumen', crew4: 'kesh', crew5: 'astra' } as const satisfies Record<string, AllyId>;
/** Same values as slice-atlas api.ts AttackKind (this base predates it; wave 2 swaps in the import). */
export type AttackKind = 'strike' | 'volley' | 'slam' | 'venom' | 'stun' | 'charge';
export const ATTACK_KINDS: readonly AttackKind[] = ['strike', 'volley', 'slam', 'venom', 'stun', 'charge'];
export type DmgType = 'physical' | 'wind' | 'light' | 'storm' | 'star' | 'shadow' | 'sound' | 'fire' | 'moon' | 'frost' | 'water';
export type Phase = 'day' | 'night';
/** Who an ally hits first (the horde slice picks targets from it). */
export type Target = 'front' | 'back' | 'all' | 'boss' | 'low';
export type Slot = 0 | 1;

// ---------- The modifier contract (same shape convention as GearMods) ----------
/** Numeric RosterMods keys. Multipliers (1 neutral): tap crew gold offlineGold hp abilityPower cooldown petPower petEvery bossDamage
 *  strikeEvery. Additives (0 neutral): the rest. */
export type NumKey =
  | 'tap' | 'crew' | 'gold' | 'offlineGold' | 'hp' | 'abilityPower' | 'cooldown' | 'petPower' | 'petEvery' | 'bossDamage' | 'strikeEvery'
  | 'critChance' | 'critMult' | 'comboTime' | 'comboCap' | 'regen' | 'damageReduction' | 'guardianTime' | 'goldRushTime' | 'guardWindowMs';
export const MULT_KEYS: readonly NumKey[] = ['tap', 'crew', 'gold', 'offlineGold', 'hp', 'abilityPower', 'cooldown', 'petPower', 'petEvery', 'bossDamage', 'strikeEvery'];
export const ADD_KEYS: readonly NumKey[] = ['critChance', 'critMult', 'comboTime', 'comboCap', 'regen', 'damageReduction', 'guardianTime', 'goldRushTime', 'guardWindowMs'];
/** Patch keys: every NumKey (multipliers as their +share: tap 0.03 = +3 %, cooldown -0.01 = 1 % shorter) plus roster-only
 *  shares: allyHp (both allies' HP), duoBoost (duo numbers), answer (every answer's cut), petBuff (the pet's buff size). */
export type PatchKey = NumKey | 'allyHp' | 'duoBoost' | 'answer' | 'petBuff';
export type Patch = Partial<Record<PatchKey, number>>;
/** An ally's own tree keys: own (its DPS share), ownHp, speed (attack interval -share), sig (signature power), ownBoss. */
export type OwnKey = 'own' | 'ownHp' | 'speed' | 'sig' | 'ownBoss';
export type OwnPatch = Partial<Record<OwnKey, number>>;

/** Talent keystone effects that need engine code (one `switch`; each t at most once, numbers add when merged). */
export type TalentProc =
  | { t: 'doubleTap'; share: number } // every tap strikes twice at `share` each
  | { t: 'counter'; mult: number } // a PERFECT Guard counters for mult x tap
  | { t: 'comboFade'; mult: number } // the combo fades mult x as fast
  | { t: 'solo'; dps: number; hp: number } // slot B closes; slot A x dps, x hp
  | { t: 'allyCombo'; perStep: number; below: number; penalty: number }; // allies +perStep per combo step; -penalty under `below`
/** An ally's signature (per ally, never merged; numbers already scaled by its signature power). */
export type AllyProc =
  | { t: 'stagger'; every: number; seconds: number }
  | { t: 'split'; every: number; extra: number; share: number }
  | { t: 'splash'; share: number }
  | { t: 'chain'; jumps: number; falloff: number }
  | { t: 'bossHit'; mult: number; firstHit: number }
  | { t: 'cleave'; targets: number; perKill: number; stacks: number; seconds: number }
  | { t: 'weakPoint'; crit: number; bossCritMult: number; interrupts: number }
  | { t: 'bleed'; share: number; seconds: number }
  | { t: 'taunt'; share: number; cut: number; slamBlocks: number }
  | { t: 'song'; healPerSec: number; comboAt: number }
  | { t: 'comboDamage'; perStep: number; cap: number }
  | { t: 'execute'; below: number; mult: number };
/** A pet's extra (numbers already scaled by its Instinct skill). */
export type PetExtra =
  | { t: 'petCrit' } // its attacks roll the party's crit chance and multiplier
  | { t: 'petGold'; chance: number; mult: number } // a hit drops mult x kill gold
  | { t: 'chill'; seconds: number } // each hit pushes the enemy's next strike back
  | { t: 'nightGuard'; ms: number } // Guard half-windows + ms at Night
  | { t: 'stagger'; every: number; seconds: number } // every Nth attack staggers a boss
  | { t: 'petHeal'; share: number } // each attack heals share of max HP
  | { t: 'petCombo'; steps: number } // each attack adds combo steps
  | { t: 'bleed'; share: number; seconds: number }
  | { t: 'petCdr'; seconds: number }; // each attack cuts every ability cooldown

export interface AllyCombat {
  id: AllyId;
  slot: Slot;
  /** x on allyDps(level) (role x rank x its tree x duo x Vanguard); the engine also applies RosterMods.crew. */
  dpsMult: number;
  /** x on the crew HP of slice-atlas (role x rank x its tree x allyHp x Vanguard). */
  hpMult: number;
  /** Seconds between attacks (cosmetic rhythm for the battle; DPS is continuous). */
  every: number;
  type: DmgType;
  target: Target;
  /** Signature power (1 = the table's numbers; its tree raises it). */
  sigPower: number;
  signature: AllyProc;
  /** Extra damage x in one sky phase (the Skyclock), or null. */
  phase: { phase: Phase; mult: number } | null;
  /** Extra damage x to bosses and elites from its own tree (on top of RosterMods.bossDamage). */
  boss: number;
}
export interface PetCombat {
  id: string;
  trigger: 'timer' | 'taps';
  /** Seconds (timer) or taps between attacks, after petEvery and its Signature skill. */
  every: number;
  /** Share of the team damage since its last attack (charge) each attack deals, before petPower. */
  share: number;
  /** x on Guardians. */
  guardianMult: number;
  type: DmgType;
  phase: { phase: Phase; mult: number } | null;
  extra: PetExtra | null;
}
export interface RosterMods extends Record<NumKey, number> {
  /** Damage cut per enemy attack kind, 0..ROSTER_CAPS.answer (the active allies' answers + duos + talents). */
  answers: Record<AttackKind, number>;
  procs: TalentProc[];
  allies: AllyCombat[];
  pet: PetCombat | null;
  duo: { id: DuoId; name: string; text: string } | null;
}
const zeroAnswers = (): Record<AttackKind, number> => ({ strike: 0, volley: 0, slam: 0, venom: 0, stun: 0, charge: 0 });
export const neutralRosterMods = (): RosterMods => ({
  tap: 1, crew: 1, gold: 1, offlineGold: 1, hp: 1, abilityPower: 1, cooldown: 1, petPower: 1, petEvery: 1, bossDamage: 1, strikeEvery: 1,
  critChance: 0, critMult: 0, comboTime: 0, comboCap: 0, regen: 0, damageReduction: 0, guardianTime: 0, goldRushTime: 0, guardWindowMs: 0,
  answers: zeroAnswers(), procs: [], allies: [], pet: null, duo: null,
});
/** Clamp of the summed RosterMods ([min, max]). The idle axes (crew, offlineGold) are capped low on purpose: Hunter's
 *  die-if-you-don't-attack rule means the roster can never carry a player who does not tap. */
export const ROSTER_CAPS: Record<NumKey, readonly [number, number]> & { answer: number } = {
  tap: [0.5, 1e6], crew: [0.5, 1.8], gold: [1, 3], offlineGold: [1, 1.8], hp: [0.5, 4], abilityPower: [1, 3], cooldown: [0.7, 1.5],
  petPower: [0, 3], petEvery: [0.6, 1], bossDamage: [1, 2.5], strikeEvery: [1, 1.3],
  critChance: [0, 0.15], critMult: [-1, 1.5], comboTime: [0, 1.5], comboCap: [-0.5, 1], regen: [0, 0.05], damageReduction: [0, 0.35],
  guardianTime: [-4, 10], goldRushTime: [0, 10], guardWindowMs: [0, 30],
  answer: 0.6,
};

// ---------- The shared ally gold curve (one curve for every ally: the choice is role, never tier) ----------
/** cost(L -> L+1) = cost x growth^L; dps(L) = dps x L x 2^floor(L/25) x breakMult^(breakthroughs passed). Calibrated so two allies
 *  at equal gold track v0.1's best 5-crew DPS (test roster-allies: geometric mean 1.0 from 1e2 to 1e100 gold; pointwise 0.45-1.65,
 *  the x2 milestones of two units land in step where five staggered them). */
export const ALLY_CURVE = {
  dps: 4, cost: 10, growth: 1.07, milestoneEvery: 25,
  breakthroughs: [75, 110, 150, 200, 260, 330] as readonly number[],
  breakMult: 1.75,
} as const;

// ---------- Rank (permanent) ----------
export const ALLY_RANK_MAX = 15;
/** Ally XP for rank r -> r + 1. Rank 5 ≈ day 1, 10 ≈ day 7, 15 ≈ day 15-30 for an ally kept active. */
export const allyXpToNext = (rank: number): number => 250 * rank;
export const ALLY_RANK = { dps: 0.015, hp: 0.03 } as const; // rank 15 = x1.21 DPS: ranks are idle-axis power, kept small (budget §4.2)
export const ALLY_XP = { kill: 1, guardian: 10, dupe: 800 } as const;
/** Ally respec: free while rank <= ALLY_FREE_RESPEC_RANK, else max(min, minutes x gold per minute). */
export const ALLY_RESPEC = { freeRank: 3, minutes: 10, min: 200 } as const;

// ---------- Sources ----------
export type Source =
  | { t: 'start' }
  | { t: 'floor'; floor: number }
  | { t: 'stageBoss'; stage: number }
  | { t: 'trophy'; id: string }
  | { t: 'summon' }
  | { t: 'forge'; recipe: string }
  | { t: 'firstGuardian' }
  | { t: 'den' };
export const sourceText = (s: Source): string => {
  switch (s.t) {
    case 'start': return 'Starts with you';
    case 'floor': return `Reach floor ${s.floor}`;
    case 'stageBoss': return `Beat the stage ${s.stage} boss`;
    case 'trophy': return 'Earn a trophy';
    case 'summon': return 'Summons';
    case 'forge': return 'Forge recipe';
    case 'firstGuardian': return 'Your first Guardian';
    case 'den': return 'Den eggs';
  }
};

// ---------- The 12 allies ----------
const pct = (x: number): string => `${Math.round(x * 100)}%`;
const r2 = (x: number): number => Math.round(x * 100) / 100;
export interface AllyDef {
  id: AllyId;
  name: string;
  short: string;
  weapon: string;
  role: string;
  type: DmgType;
  target: Target;
  /** Seconds between attacks. */
  every: number;
  /** Role DPS and HP multipliers (support roles trade DPS for the party). */
  dps: number;
  hp: number;
  color: string;
  signature: { name: string; proc: (p: number) => AllyProc; text: (p: number) => string };
  phase: { phase: Phase; mult: number } | null;
  answer: { kind: AttackKind; cut: number };
  sources: readonly Source[];
  /** Tree branch names: [Edge, Craft, Bond] themed to the ally; capstone name, text and own patch. */
  branches: readonly [string, string, string];
  capstone: { name: string; text: string; own: OwnPatch; add?: Patch };
}
export const ALLIES: Record<AllyId, AllyDef> = {
  brann: {
    id: 'brann', name: 'Brann Ropewright', short: 'Brann', weapon: 'Grapnel Anchor', role: 'Bruiser', type: 'physical', target: 'front',
    every: 1.2, dps: 1.1, hp: 1.3, color: '#e0773a',
    signature: { name: 'Hook & Haul', proc: (p) => ({ t: 'stagger', every: 4, seconds: r2(0.4 * p) }), text: (p) => `Every 4th swing hauls the target off balance for ${r2(0.4 * p)} s` },
    phase: null, answer: { kind: 'charge', cut: 0.25 }, sources: [{ t: 'start' }],
    branches: ['Anchorwork', 'Haul Lines', 'Rope Team'],
    capstone: { name: 'Anchor Drop', text: 'Signature power +50%, own DPS +12%', own: { sig: 0.5, own: 0.12 } },
  },
  wren: {
    id: 'wren', name: 'Wren Skyarrow', short: 'Wren', weapon: 'Windrune Longbow', role: 'Archer', type: 'wind', target: 'back',
    every: 0.8, dps: 1, hp: 0.8, color: '#5fcf6b',
    signature: { name: 'Split Wind', proc: (p) => ({ t: 'split', every: 5, extra: 2, share: r2(0.5 * p) }), text: (p) => `Every 5th arrow splits into 2 more at ${pct(0.5 * p)} damage` },
    phase: null, answer: { kind: 'volley', cut: 0.3 }, sources: [{ t: 'floor', floor: 5 }],
    branches: ['Fletching', 'Windrunes', 'Lookout'],
    capstone: { name: 'Gale Quiver', text: 'Signature power +50%, attacks 10% faster', own: { sig: 0.5, speed: 0.1 } },
  },
  lumen: {
    id: 'lumen', name: 'Lumen Vael', short: 'Lumen', weapon: 'Sunlantern Staff', role: 'Mage', type: 'light', target: 'all',
    every: 1.6, dps: 0.95, hp: 0.8, color: '#ffc94d',
    signature: { name: 'Daybreak Flare', proc: (p) => ({ t: 'splash', share: r2(0.4 * p) }), text: (p) => `Flares splash ${pct(0.4 * p)} damage to every other enemy` },
    phase: { phase: 'day', mult: 1.15 }, answer: { kind: 'venom', cut: 0.4 }, sources: [{ t: 'floor', floor: 12 }],
    branches: ['Sunfire', 'Lanternlore', 'Dawnward'],
    capstone: { name: 'High Noon', text: 'Signature power +50%, own DPS +10%', own: { sig: 0.5, own: 0.1 } },
  },
  kesh: {
    id: 'kesh', name: 'Kesh Tempest', short: 'Kesh', weapon: 'Thunder Chains', role: 'Chain caster', type: 'storm', target: 'all',
    every: 1, dps: 1, hp: 0.85, color: '#a879ff',
    signature: { name: 'Arc Chain', proc: (p) => ({ t: 'chain', jumps: p >= 1.5 ? 3 : 2, falloff: r2(Math.min(0.9, 0.6 * p)) }), text: (p) => `Each hit arcs to ${p >= 1.5 ? 3 : 2} more enemies at ${pct(Math.min(0.9, 0.6 * p))}, then less` },
    phase: null, answer: { kind: 'stun', cut: 0.5 }, sources: [{ t: 'floor', floor: 20 }],
    branches: ['Overload', 'Conduction', 'Grounding'],
    capstone: { name: 'Thunderhead', text: 'Signature power +50%, own DPS +10%', own: { sig: 0.5, own: 0.1 } },
  },
  astra: {
    id: 'astra', name: 'Astra Vey', short: 'Astra', weapon: 'Comet Lance', role: 'Lancer', type: 'star', target: 'boss',
    every: 1.4, dps: 0.95, hp: 1.2, color: '#6f8fff',
    signature: { name: 'Comet Charge', proc: (p) => ({ t: 'bossHit', mult: r2(1 + 0.3 * p), firstHit: 3 }), text: (p) => `+${pct(0.3 * p)} damage to bosses and elites; her first hit on a boss lands x3` },
    phase: null, answer: { kind: 'slam', cut: 0.25 }, sources: [{ t: 'floor', floor: 30 }],
    branches: ['Lancework', 'Starfall', 'Oathguard'],
    capstone: { name: 'Falling Star', text: 'Signature power +50%, boss damage +20%', own: { sig: 0.5, ownBoss: 0.2 } },
  },
  marro: {
    id: 'marro', name: 'Marro Stonewake', short: 'Marro', weapon: 'Ridgebreaker Greatsword', role: 'Cleaver', type: 'physical', target: 'front',
    every: 1.5, dps: 1.1, hp: 1.2, color: '#c9a27a',
    signature: { name: 'Ridge Cleave', proc: (p) => ({ t: 'cleave', targets: 2, perKill: r2(0.05 * p), stacks: 3, seconds: 5 }), text: (p) => `Cleaves the front two; each kill +${pct(0.05 * p)} damage for 5 s (x3)` },
    phase: null, answer: { kind: 'strike', cut: 0.2 }, sources: [{ t: 'stageBoss', stage: 2 }],
    branches: ['Ridgeblade', 'Landslide', 'Stonewall'],
    capstone: { name: 'Mountain Split', text: 'Signature power +50%, own DPS +12%', own: { sig: 0.5, own: 0.12 } },
  },
  sela: {
    id: 'sela', name: 'Sela Farshot', short: 'Sela', weapon: 'Long-sight Arbalest', role: 'Sniper', type: 'physical', target: 'boss',
    every: 2.2, dps: 1.1, hp: 0.75, color: '#4fc3c9',
    signature: { name: 'Weak Point', proc: (p) => ({ t: 'weakPoint', crit: r2(Math.min(0.4, 0.2 * p)), bossCritMult: r2(1 * p), interrupts: 1 }), text: (p) => `+${pct(Math.min(0.4, 0.2 * p))} crit chance, +${r2(p)}x crit damage on bosses; interrupts one charge-up per fight` },
    phase: null, answer: { kind: 'volley', cut: 0.3 }, sources: [{ t: 'floor', floor: 45 }, { t: 'summon' }],
    branches: ['Steady Aim', 'Weak Spots', 'Overwatch'],
    capstone: { name: 'Killshot', text: 'Signature power +50%, boss damage +20%', own: { sig: 0.5, ownBoss: 0.2 } },
  },
  nix: {
    id: 'nix', name: 'Nix Duskfeather', short: 'Nix', weapon: 'Dusk Fangs', role: 'Skirmisher', type: 'shadow', target: 'low',
    every: 0.5, dps: 1.05, hp: 0.8, color: '#8b6cd9',
    signature: { name: 'Nightbleed', proc: (p) => ({ t: 'bleed', share: r2(0.2 * p), seconds: 3 }), text: (p) => `Every hit bleeds ${pct(0.2 * p)} more over 3 s` },
    phase: { phase: 'night', mult: 1.15 }, answer: { kind: 'stun', cut: 0.5 }, sources: [{ t: 'stageBoss', stage: 4 }, { t: 'summon' }],
    branches: ['Fangwork', 'Dusk Arts', 'Shadowstep'],
    capstone: { name: 'Thousand Nights', text: 'Signature power +50%, attacks 10% faster', own: { sig: 0.5, speed: 0.1 } },
  },
  hale: {
    id: 'hale', name: 'Hale Ironwall', short: 'Hale', weapon: 'Cliffwall Tower Shield', role: 'Tank', type: 'physical', target: 'front',
    every: 1.8, dps: 0.6, hp: 2.2, color: '#9fb3c8',
    signature: { name: 'Bulwark', proc: (p) => ({ t: 'taunt', share: r2(Math.min(0.6, 0.35 * p)), cut: 0.5, slamBlocks: 1 }), text: (p) => `Takes ${pct(Math.min(0.6, 0.35 * p))} of strikes aimed at the party at half damage; blocks one slam per boss` },
    phase: null, answer: { kind: 'strike', cut: 0.2 }, sources: [{ t: 'stageBoss', stage: 1 }],
    branches: ['Shield Bash', 'Holdfast', 'Shelter'],
    capstone: { name: 'Unbreakable', text: 'Signature power +50%, own HP +30%', own: { sig: 0.5, ownHp: 0.3 } },
  },
  corin: {
    id: 'corin', name: 'Corin Lilt', short: 'Corin', weapon: 'Galewood Lute', role: 'Bard', type: 'sound', target: 'all',
    every: 1.2, dps: 0.55, hp: 0.9, color: '#ff8fb1',
    signature: { name: 'Hearthsong', proc: (p) => ({ t: 'song', healPerSec: r2(0.015 * p * 100) / 100, comboAt: 1.5 }), text: (p) => `While your combo is x1.5 or more the party heals ${r2(1.5 * p)}% max HP per second` },
    phase: null, answer: { kind: 'venom', cut: 0.4 }, sources: [{ t: 'trophy', id: 'guardPerfect25' }, { t: 'floor', floor: 35 }],
    branches: ['Bright Chords', 'Hearthsong', 'Ballad'],
    capstone: { name: 'Encore', text: 'Signature power +50%, combo time +0.2 s', own: { sig: 0.5 }, add: { comboTime: 0.2 } },
  },
  dagny: {
    id: 'dagny', name: 'Dagny Emberhand', short: 'Dagny', weapon: 'Rune Gauntlets', role: 'Brawler', type: 'fire', target: 'front',
    every: 0.7, dps: 1, hp: 1.1, color: '#ff6a3d',
    signature: { name: 'Rune Rhythm', proc: (p) => ({ t: 'comboDamage', perStep: r2(0.04 * p), cap: r2(0.4 * p) }), text: (p) => `+${pct(0.04 * p)} damage per combo step above x1 (max +${pct(0.4 * p)})` },
    phase: null, answer: { kind: 'slam', cut: 0.25 }, sources: [{ t: 'forge', recipe: 'runeGauntlets' }, { t: 'summon' }],
    branches: ['Knuckles', 'Runecraft', 'Ember Heart'],
    capstone: { name: 'Forgefire', text: 'Signature power +50%, own DPS +10%', own: { sig: 0.5, own: 0.1 } },
  },
  sorrel: {
    id: 'sorrel', name: 'Sorrel Mournwind', short: 'Sorrel', weapon: 'Harvest Moon Scythe', role: 'Reaper', type: 'moon', target: 'low',
    every: 1.6, dps: 1, hp: 1, color: '#9fd4ff',
    signature: { name: 'Reap', proc: (p) => ({ t: 'execute', below: 0.25, mult: r2(1 + 1 * p) }), text: (p) => `+${pct(p)} damage to enemies under 25% HP` },
    phase: { phase: 'night', mult: 1.1 }, answer: { kind: 'charge', cut: 0.25 }, sources: [{ t: 'stageBoss', stage: 5 }, { t: 'summon' }],
    branches: ['Harvest', 'Moonreap', 'Mourning Wind'],
    capstone: { name: 'Last Harvest', text: 'Signature power +50%, own DPS +10%', own: { sig: 0.5, own: 0.1 } },
  },
};
/** Allies a summon can give. */
export const SUMMON_ALLIES: readonly AllyId[] = ALLY_IDS.filter((a) => ALLIES[a].sources.some((s) => s.t === 'summon'));
/** Summon odds by gear rarity index (3 Epic, 4 Legendary): ally, pet egg. */
export const SUMMON_ODDS = { ally: [0, 0, 0, 0.05, 0.25], pet: [0, 0, 0, 0.03, 0.12] } as const;

// ---------- Ally talent tree (19 nodes, generated) ----------
/** Node index: branch b (0 Edge, 1 Craft, 2 Bond) x 6 + step, then 18 = the capstone. Stored as a 19-bit mask. */
export const ALLY_TREE_STEPS = 6;
export const ALLY_CAPSTONE = 18;
export const ALLY_TREE_SIZE = 19;
export const ALLY_CAPSTONE_NEEDS = 12;
/** [own patch, global patch, label] per step; step 5 is the branch's notable. */
export const ALLY_TREE: readonly (readonly { own?: OwnPatch; add?: Patch; label: string }[])[] = [
  [
    { own: { own: 0.03 }, label: 'DPS +3%' }, { own: { own: 0.03 }, label: 'DPS +3%' }, { own: { speed: 0.05, own: 0.03 }, label: 'Attacks 5% faster (+3% DPS)' },
    { own: { ownBoss: 0.08 }, label: 'Boss damage +8%' }, { own: { own: 0.03 }, label: 'DPS +3%' }, { own: { own: 0.08 }, label: 'Mastery: DPS +8%' },
  ],
  [
    { own: { sig: 0.1 }, label: 'Signature +10%' }, { own: { sig: 0.1 }, label: 'Signature +10%' }, { own: { sig: 0.1 }, label: 'Signature +10%' },
    { own: { sig: 0.1 }, label: 'Signature +10%' }, { own: { sig: 0.1 }, label: 'Signature +10%' }, { own: { sig: 0.25 }, label: 'Signature +25%' },
  ],
  [
    { own: { ownHp: 0.08 }, label: 'HP +8%' }, { add: { answer: 0.05 }, label: 'Answer +5 pts' }, { add: { tap: 0.02 }, label: 'Party tap +2%' },
    { own: { ownHp: 0.08 }, label: 'HP +8%' }, { add: { comboTime: 0.05 }, label: 'Combo time +0.05 s' }, { add: { duoBoost: 0.25 }, label: 'Duo bonus +25%' },
  ],
];

// ---------- Duos (both allies active) ----------
export type DuoId = 'wallSong' | 'crossfire' | 'ropeRidge' | 'stormlight' | 'duskreap' | 'starwall' | 'emberBallad' | 'liveWire';
export interface DuoDef {
  id: DuoId; name: string; pair: readonly [AllyId, AllyId]; text: string;
  add?: Patch; own?: OwnPatch; answers?: Partial<Record<AttackKind, number>>; phase?: { phase: Phase; mult: number };
}
export const DUOS: readonly DuoDef[] = [
  { id: 'wallSong', name: 'Wall & Song', pair: ['hale', 'corin'], text: 'Party HP +20%, regen +0.5% per kill', add: { hp: 0.2, regen: 0.005 } },
  { id: 'crossfire', name: 'Crossfire', pair: ['wren', 'sela'], text: 'Crit chance +3 pts; both deal +10%', add: { critChance: 0.03 }, own: { own: 0.1 } },
  { id: 'ropeRidge', name: 'Rope & Ridge', pair: ['brann', 'marro'], text: 'Both deal +8%', own: { own: 0.08 } },
  { id: 'stormlight', name: 'Stormlight', pair: ['lumen', 'kesh'], text: 'Signatures +25%; both deal +6%', own: { sig: 0.25, own: 0.06 } },
  { id: 'duskreap', name: 'Duskreap', pair: ['nix', 'sorrel'], text: 'Both deal +15% at Night', phase: { phase: 'night', mult: 0.15 } },
  { id: 'starwall', name: 'Starwall', pair: ['astra', 'hale'], text: 'Slams hit 20% softer; Guard windows +8 ms', answers: { slam: 0.2 }, add: { guardWindowMs: 8 } },
  { id: 'emberBallad', name: 'Ember Ballad', pair: ['dagny', 'corin'], text: 'Combo cap +0.2x', add: { comboCap: 0.2 } },
  { id: 'liveWire', name: 'Live Wire', pair: ['kesh', 'dagny'], text: 'Both deal +8%; combo time +0.2 s', own: { own: 0.08 }, add: { comboTime: 0.2 } },
];
export const duoOf = (a: AllyId | null, b: AllyId | null): DuoDef | null =>
  a && b ? DUOS.find((d) => (d.pair[0] === a && d.pair[1] === b) || (d.pair[0] === b && d.pair[1] === a)) ?? null : null;
export const duosWith = (a: AllyId): DuoDef[] => DUOS.filter((d) => d.pair.includes(a));

// ---------- Team tags (leaderboard team-comp banner; slice-chat teamArchetype() maps them; ids and tags are stable) ----------
export type TeamTag = 'tank' | 'healer' | 'ranged' | 'melee' | 'mage' | 'beast' | 'support';
const ALLY_TAGS: Record<AllyId, readonly TeamTag[]> = {
  brann: ['melee'], wren: ['ranged'], lumen: ['mage', 'ranged'], kesh: ['mage'], astra: ['melee'], marro: ['melee'], sela: ['ranged'],
  nix: ['melee'], hale: ['tank', 'melee'], corin: ['healer', 'support'], dagny: ['melee'], sorrel: ['melee'],
};
/** Tags of an ally ([] for an unknown id). */
export const allyTags = (id: string): TeamTag[] => [...(ALLY_TAGS[id as AllyId] ?? [])];
