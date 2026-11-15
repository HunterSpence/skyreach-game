/**
 * Skyreach balance: the ONLY home of every number, formula, name and text (plan D3). Engine mechanics live in
 * engine.ts and read everything from here. `npm run sim` tunes the knobs in `K`; G2-fixed items are constants.
 */
import { ATLAS_NODE_IDS, ATLAS_ROUTE_IDS, ATLAS_TIERS, UNIT_IDS } from './api';
import type { AbilityId, AtlasNodeId, AtlasRouteId, AttackKind, AttackTwist, BoonId, ClassId, CrewId, DragonStage, GuardTier, SummitId, UnitId } from './api';
import { GUARDIAN_COUNT, guardianSlot } from './assets';
import { HP_BASE, HP_GROWTH } from '../../../tools/serve/curve.mjs';
// v0.3: the units are the roster's allies (allies-data is pure data: no import back, no cycle).
import { ALLIES, ALLY_CURVE, ALLY_IDS } from './allies-data';

// ---------- Fixed (G2, design doc, protocol) ----------
export const TICK = 0.05;
export const OFFLINE_MIN_SECONDS = 60;
/** Every number in state stays at or under this (G2 amendment). */
export const LIMIT = 1e300;
/** Counters, seconds and timestamps stay at or under this (2^53 - 1: above it whole numbers stop counting). */
export const COUNT_LIMIT = Number.MAX_SAFE_INTEGER;
export const COST_GROWTH = 1.07; // G2
export const MILESTONE_LEVELS = 25; // G2: damage x2 every 25 levels
export const ENEMIES_PER_FLOOR = 5;
export const GUARDIAN_EVERY = 5;
export const KEEPER_EVERY = 10;
export const METRES_PER_FLOOR = 12;
export const REFORGE_FLOOR = 20;
export const KILLS_PER_CALL = 50;
export const OFFLINE_RATE = 0.5;
export const OFFLINE_CAP_HOURS = [8, 16, 24] as const; // by Long Watch rank
// AUTOBUY (order 90): auto-buy is open from the start; Steady Hands (Summit) is its upgrade.
export const AUTO_BUY_EVERY = 2; // seconds between passes
export const AUTO_BUY_EVERY_STEADY = 0.5; // with Steady Hands
/** A unit within this many levels of its next x2 is valued as the whole bundle up to it. */
export const AUTO_LOOKAHEAD = 10;
/** The fractions of gold auto-buy may be told to leave alone. */
export const AUTO_RESERVES = [0, 0.1, 0.25, 0.5] as const;
export const DEFAULT_TAP_RATE = 3;
export const TAP_RATE_AFTER = 30; // seconds of play before the observed tap rate is used
/** Gold per kill at MAX_FLOOR (all multipliers maxed) stays this far under LIMIT, so a week of kills cannot overflow. */
export const GOLD_HEADROOM = 1e9;

// ---------- Tunable knobs (searched with `npm run sim`; final values are logged in the plan's §14) ----------
// Shape: floors 1-5 ramp HP fast while gold stays flat (the starting crew is ahead of the curve); floors 6-20 grow gold
// at about HP^1.3 so time per floor stays roughly constant (Idle's gaps would otherwise grow with t); from floor 21 gold
// grows far slower than HP: the wall where climbs stall and the 60 s Reforge rule fires.
export const K = {
  /** The HP curve lives in tools/serve/curve.mjs (the host's raid bound reads the same numbers). v0.2: base x2.8 (was 9) because
   *  taps with combo now add ~x2.5 to Active's damage; G3.1 keeps its 8-15 min window. */
  hpBase: HP_BASE,
  /** Piecewise growth: [lastFloorOfSegment, growth per floor]. The step into floor f uses the first segment with f <= last. */
  hpGrowth: HP_GROWTH as [number, number][], // was 1.17 flat: reached floor 20 in 12 s; 1.5 -> 1.51 (classes + taps sped the first climb past G3.1's 8 min)
  goldBase: 2.5, // was HP * 0.30 (decoupled per the re-brief)
  goldGrowth: [[5, 0.9], [20, 1.694], [Infinity, 1.15]] as [number, number][],
  /** v0.3 (INT-CORE): the encounter rhythm (slice-bosses design §1, plan D3: ENCOUNTER lives here; encounters.ts re-exports it).
   *  Rounds = the floor's TOTAL in normal enemies; the Warden 4x and the Keeper 8x ONE normal enemy (one body; the v0.2 Keeper's
   *  two cores are gone). The sim re-tune scales roundHp / wardenHp / keeperHp as one knob each, keeping the ratios. */
  encounter: {
    waves: [3, 4, 4, 5] as readonly number[],
    group: [[1, 2], [1, 3], [2, 3], [2, 4]] as readonly (readonly [number, number])[],
    roundHp: [5, 5.5, 6, 6.75] as readonly number[],
    // RE-TUNE (INT-CORE 2026-11-14, sim; docs/plan/2026-11-14-v0.2-gates.md): the design's Warden 4x / Keeper 8x walled Active at
    // par (Keeper 10: 33% dealt in its timer, 15-17 attempts); the plain Active bot never Guards, so a longer fight downs it. G10.3
    // binds both ends: the crew alone must LOSE (Warden 5 needs >= ~2.2: the welcome armour keeps a crew-only party alive) and
    // Active must WIN first try (Keeper 10 at par <= ~1.6). So x0 = 2x the Warden cannot hold either; in absolute HP the Keeper on
    // floor 10 still holds 5.4x the Warden on floor 5 (the floor curve), and the BOSS / MINI-BOSS labels stay.
    wardenHp: 2.2,
    keeperHp: 1.5,
    escortHp: 0.5,
    minionWeight: [0.7, 0.85, 1, 1.3] as readonly number[],
    eliteFromFloor: 11,
    eliteChance: 0.12,
    eliteWeight: 2.5,
    stagger: [150, 250] as readonly number[],
  },
  /** An ELITE's strike vs a minion's (labelled ELITE: it hits harder). */
  eliteStrike: 1.5,
  /** Floor-clear hold (Hunter 84): the CLEARED beat before the next floor spawns, ms; the short one with reduce-motion or speed > 1. */
  floorClearHoldMs: 1100,
  floorClearHoldShortMs: 600,
  /** Floor Bounty (Hunter 86): this share of a floor's kill gold x the label's mult is held back from the kills and paid at the clear,
   *  so a cleared floor pays exactly what it did before (gold-neutral for every gate) and a failed one forfeits the bounty. */
  bountyShare: 0.1,
  bountyMult: { ROUND: 1, 'MINI-BOSS': 2, BOSS: 3 } as Readonly<Record<'ROUND' | 'MINI-BOSS' | 'BOSS', number>>,
  /** Gold sinks (Hunter 86), priced in minutes of current income (floored at a Sentinel's gold on the best floor). */
  sinkMinutes: { petTrain: 3, enchant: 5, socket: 8, cacheLevel: 10, allyRecruit: 15, allySwap: 0, /* Hunter 110: swapping allies is free (auto-buy kept gold near 0, so every swap was refused) */ atlasReroll: 10, goldSummon: 6 } as Readonly<Record<string, number>>,
  /** Heal events the battle shows: at most this many per second (the rest still heal). */
  healEventsPerSec: 3,
  /** Share of a Keeper's HP (and gold) on core 0; core 1 holds the rest. */
  keeperSplit: 0.4,
  wardenGold: 5,
  keeperGold: 5,
  guardianSeconds: 30,
  climberCost: 3000, // was 90 (and 5 before that): at 5 taps/s the Climber was ~3x more gold-efficient than crew, so Active outran Idle 7x
  /** G3h: each Climber level adds this share of crew DPS to every tap (taps were ~0.4% of Active damage without it). */
  tapCrewPerLevel: 0.001, // v0.2: was 0.002 (the base share below now carries taps from level 0)
  /** The share's cap (reached at Climber level (tapCrewMax - tapCrewBase) / tapCrewPerLevel). */
  tapCrewMax: 0.05, // v0.2: was 0.085 (x3 combo multiplies every tap)
  crewDps: [4, 25, 180, 1.4e3, 1.2e4],
  crewCost: [10, 120, 1.5e3, 2e4, 3e5],
  crewUnlock: [1, 5, 12, 20, 30],
  critChance: 0.05,
  critMult: 5,
  abilityUnlock: { overdrive: 3, goldRush: 20, skyfall: 20 } as Record<AbilityId, number>, // was 3/8/15: G3.1 pacing
  autoRetryClears: 1, // was 3: one failed Guardian cost Idle 3 slow farm clears (> 180 s)
  /** Floor -> Embers, paid once ever on first arrival (milestone chips). Floor 5 added: it buys Steady Hands. */
  milestones: [
    { floor: 5, embers: 2 },
    { floor: 10, embers: 2 },
    { floor: 25, embers: 5 },
    { floor: 50, embers: 10 },
  ] as { floor: number; embers: number }[],
  /** Embers per rank. Steady Hands is first (was 6) so idle players get auto-buy at the first Guardian. */
  summitCosts: { basecamp: [3, 8, 20], longWatch: [5, 15], steadyHands: [2] } as Record<SummitId, number[]>,
  embersPerFail: 10,
  /** Sparks for a climb that reached climbBest c >= REFORGE_FLOOR: floor(sparkBase * growth^(c - 20)), with the growth
   *  piecewise like HP: flat to floor 26 so a first Reforge pays the same x3.5 whether it stalls at 20 or 26 (G3b.4 cap
   *  of 4 vs Idle's need for >= ~3 to re-climb in 180 s), steeper after so later ratios hold up. */
  sparkBase: 52, // was 5 * 1.12^(c-20): ratio 4e4 on Reforge 1
  sparkGrowth: [[26, 1], [30, 1.09], [Infinity, 1.12]] as [number, number][],
  /** sparkMult(S) = (1 + sparkK * S) ^ sparkP (was 1 + 0.1 S: ratios collapsed below 1.5 by Reforge 3). */
  sparkK: 0.01,
  sparkP: 3,
  // ----- Classes (G3c; slice classes 2026-11-13). Neutral = 1 (multipliers) or 0 (additions); see ClassMods. -----
  classes: {
    breaker: { crit: 0.05, critMult: 1 }, // v0.2: was +10% / +2 (crits now multiply the main damage source, combo taps)
    captain: { crew: 1.04, crewCost: 0.96 }, // v0.2 was 1.06 / 0.94: crew power now decides which floor an idle party survives (G3c.2 idle 1 h)
    seeker: { gold: 1.1, offlineRate: 0.7, offlineHours: 4 }, // v0.2 gold 1.15 -> 1.1 (same reason)
    stormcaller: { cooldown: 0.65, goldRushAt: 10 }, // all abilities sooner made floor 20 come at 5.8 min (G3.1); v0.2 0.6 -> 0.65 (G10.1: the fastest Active class)
  } as Record<ClassId, Partial<ClassMods>>,
  // ----- Dragon pet (G3g; slice classes 2026-11-13) -----
  /** Battles (kills and Guardian fails) after the egg is found until it hatches. Fails count so a player stuck at a
   *  Guardian still hatches it (G3g.1: the Failer profile). */
  dragonHatchKills: 16, // v0.2 25 -> 16: Casual's first 6-min session ends near floor 10 now (G3g.1)
  /** A breath that lands on a Guardian hits this much harder (Guardians are where climbs stall; G3g.3 needed it). */
  dragonGuardianMult: 2.4, // 2 -> 2.4 with Lv 10 0.29 -> 0.28: Idle gains most at Guardians, Active from base power
  /** Seconds between breaths. */
  dragonBreathEvery: 3,
  /** By level (index 0 = level 1): each breath deals this share of the damage the team dealt since the last breath, so
   *  the dragon's share of all damage is p / (1 + p) for every profile (G3g.2: 8-25% once grown). */
  dragonPower: [0.05, 0.08, 0.11, 0.14, 0.17, 0.2, 0.23, 0.26, 0.27, 0.28], // top 0.3 gave Idle 25.1% (G3g.2 cap 25%)
  /** Embers for growth level L -> L + 1 (index 0 = level 1 -> 2): 25 in all against the Summit's 53, bought cheapest-first.
   *  The dragon's damage early in the day compounds through Sparks, so it grows within the first 1-3 h (G3g.3). */
  dragonCost: [1, 1, 2, 2, 3, 3, 4, 4, 5],
  /** First level of each hatched stage. */
  dragonStageAt: { hatchling: 1, drake: 4, skyDragon: 7 } as Record<Exclude<DragonStage, 'egg'>, number>,
  // ----- v0.2 (slice-atlas 2026-11-14; gates docs/plan/2026-11-14-v0.2-gates.md). Hunter: taps must matter, idle must lose. -----
  /** G10.2: a tap adds this share of crew DPS at Climber level 0 (v0.1 needed Climber levels first, so the crew carried). */
  tapCrewBase: 0.026,
  /** Combo: the cap, taps from 0 to the cap, seconds it holds after the last tap, then seconds to fade to nothing. */
  comboMax: 3,
  comboTaps: 15,
  comboGrace: 1,
  comboFade: 0.5,
  /** Counted taps per second (refill) and the burst a quick double or triple tap may use (GCAP "Idle By Design": not rewarding
   *  faster clicks; TT2 caps at 20/s). The sim taps 5/s, far below it. */
  tapCap: 15,
  tapBurst: 3,
  /** Party HP (before atlas defence). */
  partyHp: 100,
  /** Seconds between enemy strikes (Sentinels; Guardians). The first strike lands one interval after the enemy appears. */
  strikeEvery: 1.5,
  guardianStrikeEvery: 2,
  /** Sentinel strike as a share of base party HP by floor: linear between the points, flat after the last. */
  strikePct: [[1, 0.02], [5, 0.04], [10, 0.04], [20, 0.042]] as [number, number][],
  /** A Guardian's strike vs a Sentinel's on the same floor. */
  guardianStrike: 1.85, // with attack patterns (2026-11-14): a stun or a jitter strike on Warden 15 downed Active players at par
  /** Share of max HP restored per kill (a new floor refills it). */
  regen: 0.1, // order 129 (Hunter: "why am I randomly healing"): was 0.25; now labelled (v.statuses Second Wind, the heal floaters)
  /** A down knocks the party back this many floors (never below 1). CUTOVER RULING (2026-11-14, coordinator: real v0.1 saves fell
   *  2-6 floors idle on first load): 0 = a down costs time (the Downed moment, the combo, a Guardian's Embers), never floors. */
  knockback: 0,
  /** Holding the line: after a down, with no tap since, the party cannot fall below this share of max HP on the floor it holds. */
  holdLineHp: 0.1,
  /** The Downed moment: combat pauses this long, then the climb continues at full HP. */
  downSeconds: 2.5,
  /** Auto-buy waits for a better unaffordable unit only if current income pays for it within this many seconds. */
  autoSaveSeconds: 10,
  /** Jetstream ranks per climb (it repeats after a capstone). */
  jetstreamMax: 10,
  /** Each node's numbers (AtlasMods keys; neutral = absent). Boon nodes also grant their Boon (ATLAS_NODES[id].boon). */
  atlasNodes: {
    tempest1: {}, // Heavy Hand (Boon)
    tempest2: {}, // Keen Eye (Boon)
    tempest3: { comboMax: 0.5 },
    tempest4: {}, // Twin Strike (Boon)
    tempest5: { critHeal: 0.02 }, // + Bright Core (Boon)
    tempest6: { starfall: 1 },
    hearthguard1: {}, // Rally Cry (Boon)
    hearthguard2: { hp: 1.3 },
    hearthguard3: { guardianStrike: 0.85 }, // + Still Air (Boon)
    hearthguard4: { regen: 0.15 },
    hearthguard5: { strike: 0.8 },
    hearthguard6: { bulwark: 1 },
    wyrmfire1: { dragon: 1.4, hatch: 6 },
    wyrmfire2: {}, // Downpour (Boon)
    wyrmfire3: { breathEvery: 0.75 },
    wyrmfire4: { guardianBreath: 1.5 },
    wyrmfire5: { breathHeal: 0.06 },
    wyrmfire6: { dragonfall: 1 },
    gilded1: {}, // Gold Vein (Boon)
    gilded2: {}, // Tailwind (Boon)
    gilded3: {}, // Lucky Find (Boon)
    gilded4: {}, // Quick Hands (Boon)
    gilded5: {}, // Storm Charge (Boon)
    gilded6: { midas: 1 },
    jetstream: { all: 1.1 },
  } as Record<AtlasNodeId, Partial<AtlasMods>>,
  /** Set bonus once 3 nodes of one route are on the path. */
  atlasSetNeed: 3,
  atlasSets: {
    tempest: { comboGrace: 0.5, crit: 0.05 },
    hearthguard: { hp: 1.25, crew: 1.1 },
    wyrmfire: { dragon: 1.25 },
    gilded: { gold: 1.25, cooldown: 0.9 },
  } as Record<AtlasRouteId, Partial<AtlasMods>>,
  /** Dragonfall: Skyfall makes Vesper breathe at once with this power multiple. Bulwark: crew x during Overdrive. */
  dragonfallMult: 3,
  bulwarkCrew: 2,
  // ----- Enemy attacks, crew HP and Guard (Hunter 2026-11-14: "different attacks ... a really hard to use block feature") -----
  /** Per kind: party / crew damage (x the floor's strike damage, before the pattern scale), recovery after landing (s), stun
   *  seconds, unblockable. Wind-ups come from the Guard tier. A pattern is scaled so its party damage per second equals the plain
   *  strike rhythm's (strikePct / strikeEvery), so the v0.2 survival balance holds whatever the mix; crew damage and stuns come on top. */
  attacks: {
    strike: { party: 1, crew: 0, cd: 0.6, stun: 0, unblockable: false },
    volley: { party: 0, crew: 1.3, cd: 0.6, stun: 0, unblockable: false },
    slam: { party: 1.4, crew: 0.6, cd: 0.8, stun: 0, unblockable: false },
    venom: { party: 1.3, crew: 0, cd: 0.8, stun: 0, unblockable: false }, // party damage spread over venomSeconds
    stun: { party: 0, crew: 0, cd: 0.6, stun: 2.5, unblockable: false },
    charge: { party: 2.4, crew: 0, cd: 0.8, stun: 0, unblockable: true }, // its red tail: Guarding it is a whiff
  } as Record<AttackKind, { party: number; crew: number; cd: number; stun: number; unblockable: boolean }>,
  /** Guard tiers (coordinator ruling 2026-11-14): wind-up range [at height, at floor 1] and windows (s, +-, inclusive). GOOD is never
   *  narrower than +-0.11 s anywhere. */
  guardTiers: {
    easy: { tele: [0.9, 1.1], perfect: 0.09, good: 0.2 },
    normal: { tele: [0.6, 0.8], perfect: 0.07, good: 0.15 },
    hard: { tele: [0.4, 0.55], perfect: 0.055, good: 0.11 },
  } as Record<GuardTier, { tele: [number, number]; perfect: number; good: number }>,
  /** Patterns. Minions: mostly easy (band 3+ adds normal). Guardians: normal with 1-2 hard moves, more hard ones higher up, never
   *  all hard. A hard move has at most one twist. Sentinel patterns go by sky band (floor / 10; the last repeats). */
  sentinelAttacks: [
    [{ kind: 'strike', guard: 'easy' }],
    [{ kind: 'strike', guard: 'easy' }, { kind: 'volley', guard: 'easy' }],
    [{ kind: 'strike', guard: 'easy' }, { kind: 'venom', guard: 'easy' }],
    [{ kind: 'volley', guard: 'easy' }, { kind: 'slam', guard: 'normal' }],
    [{ kind: 'strike', guard: 'normal' }, { kind: 'stun', guard: 'easy' }, { kind: 'volley', guard: 'easy' }],
    [{ kind: 'charge', guard: 'normal' }, { kind: 'strike', guard: 'easy' }, { kind: 'venom', guard: 'normal' }],
  ] as AttackMove[][],
  wardenAttacks: [{ kind: 'strike', guard: 'normal' }, { kind: 'slam', guard: 'normal' }, { kind: 'stun', guard: 'normal' }, { kind: 'strike', guard: 'hard', twist: 'jitter' }] as AttackMove[],
  wardenHighAttacks: [{ kind: 'strike', guard: 'normal' }, { kind: 'slam', guard: 'hard', twist: 'double' }, { kind: 'stun', guard: 'normal' }, { kind: 'strike', guard: 'hard', twist: 'jitter' }] as AttackMove[],
  keeperAttacks: [{ kind: 'charge', guard: 'normal' }, { kind: 'volley', guard: 'normal' }, { kind: 'slam', guard: 'hard', twist: 'feint' }, { kind: 'venom', guard: 'normal' }] as AttackMove[],
  keeperHighAttacks: [{ kind: 'charge', guard: 'normal' }, { kind: 'volley', guard: 'normal' }, { kind: 'slam', guard: 'hard', twist: 'feint' }, { kind: 'strike', guard: 'hard', twist: 'double' }] as AttackMove[],
  /** Guardians from this floor use the High patterns (one more hard move). */
  guardianHardFrom: 35,
  /** Wind-ups shorten with height inside their tier: lo + (hi - lo) * teleDecay^(floor - 1). */
  teleDecay: 0.97,
  /** Twists: the jitter's +- seconds, the double's gap, the feint's lead before the real landing. */
  jitter: 0.12,
  doubleGap: 0.25,
  feintLead: 0.3,
  venomSeconds: 3,
  /** Each crew member's HP (x atlas HP); a knocked-out member deals 0 DPS for koSeconds (or until the next floor). */
  crewHp: 100,
  koSeconds: 8,
  /** GOOD's damage cut, the whiff lockout and its damage-taken multiplier, the perfect counter (enemy stagger s, combo heat added, a
   *  crit tap at this multiple). */
  guardGoodCut: 0.6,
  offBalance: 1.2,
  offBalanceTaken: 1.25,
  staggerSeconds: 1,
  counterHeat: 0.3,
  counterMult: 3,
};

/** Every class modifier with its neutral value. One record per climb; nothing carries into the next climb. */
/** One move of an enemy's attack pattern. */
export interface AttackMove { kind: AttackKind; guard: GuardTier; twist?: AttackTwist }

export interface ClassMods {
  tap: number; // tap damage x
  crit: number; // crit chance +
  critMult: number; // crit damage multiplier +
  crew: number; // crew DPS x
  crewCost: number; // crew level cost x
  gold: number; // gold x (kills and offline)
  offlineRate: number; // share of gold earned while away (replaces OFFLINE_RATE)
  offlineHours: number; // offline cap + hours
  cooldown: number; // ability cooldowns x
  burst: number; // ability strength x (Overdrive and Gold Rush multipliers, Skyfall burst)
  goldRushAt: number; // Gold Rush unlocks at this floor (0 = the normal floor)
}

/** The sim's search hook: override knobs, then derived caches reset. Never called by the game. */
export function tune(over: Partial<typeof K>): void {
  Object.assign(K, over);
  maxFloorCache = 0;
  modsCache = null;
  horizonCache = null;
  atlasCache.clear();
  lastPath = null;
}

// ---------- Abilities, boons, summit ----------
export const ABILITY = {
  overdrive: { name: 'Overdrive', text: 'Tap damage x3 for 10 s', mult: 3, duration: 10, cooldown: 60 },
  goldRush: { name: 'Gold Rush', text: 'Gold x2 for 15 s', mult: 2, duration: 15, cooldown: 90 },
  skyfall: { name: 'Skyfall', text: 'A meteor burst: 28x crew DPS over 1 s', mult: 28, duration: 1, cooldown: 45 }, // was 20x: G3f (abilities +5% at 1 h) after taps took damage share
} as const;

export const BOON = {
  keenEye: { name: 'Keen Eye', text: '+10% crit chance', crit: 0.1 }, // v0.2: was +15%
  twinStrike: { name: 'Twin Strike', text: 'Every 3rd tap strikes twice', every: 3 }, // was every tap: v0.2 taps carry ~60% of damage, so x2 taps dominated
  rallyCry: { name: 'Rally Cry', text: 'Crew deal +15% damage', crew: 1.15 }, // v0.2 +20% -> +15%: taps scale with crew DPS, so it lifts both (G11.1) // was +40%: it alone made first climbs 30% faster (G3.1 spread)
  goldVein: { name: 'Gold Vein', text: '+20% gold', gold: 1.2 }, // was +30%: same reason
  stillAir: { name: 'Still Air', text: 'Guardian timer +8 s', seconds: 8 },
  stormCharge: { name: 'Storm Charge', text: 'Each crit cuts Overdrive cooldown by 1 s', seconds: 1 },
  tailwind: { name: 'Tailwind', text: 'Ability cooldowns -25%', cooldown: 0.75 },
  heavyHand: { name: 'Heavy Hand', text: 'Tap damage +30%', tap: 1.3 }, // v0.2: was +50% (taps carry ~60% of Active damage)
  brightCore: { name: 'Bright Core', text: 'Crits hit x7 instead of x5', critMult: 7 },
  downpour: { name: 'Downpour', text: 'Skyfall hits twice as hard', skyfall: 2 },
  quickHands: { name: 'Quick Hands', text: 'Overdrive lasts 5 s longer', seconds: 5 },
  luckyFind: { name: 'Lucky Find', text: '10% of kills drop x3 gold', chance: 0.1, mult: 3 }, // was x5 (+40% gold): first-climb luck
} as const satisfies Record<BoonId, { name: string; text: string; [k: string]: string | number }>;

export const SUMMIT = {
  basecamp: { name: 'Basecamp', text: 'Start each climb 5 floors higher per rank' },
  longWatch: { name: 'Long Watch', text: 'Offline cap 8 h, then 16 h, then 24 h' },
  steadyHands: { name: 'Steady Hands', text: 'Auto-buy works 4x faster: a pass every 0.5 s instead of every 2 s' },
} as const satisfies Record<SummitId, { name: string; text: string }>;
export const summitCosts = (id: SummitId): readonly number[] => K.summitCosts[id];


// ---------- Classes and the dragon: names and texts (numbers live in K) ----------
export const NEUTRAL_MODS: Readonly<ClassMods> = {
  tap: 1, crit: 0, critMult: 0, crew: 1, crewCost: 1, gold: 1, offlineRate: OFFLINE_RATE, offlineHours: 0, cooldown: 1, burst: 1,
  goldRushAt: 0,
};
let modsCache: Record<string, ClassMods> | null = null;
/** The full modifier record of a class (cached: the engine reads it in hot paths). */
export function classMods(id: ClassId): ClassMods {
  modsCache ??= {};
  return (modsCache[id] ??= { ...NEUTRAL_MODS, ...K.classes[id] });
}
const pct = (x: number): string => `${Math.round(x * 100)}%`;
const more = (x: number): string => `+${Math.round((x - 1) * 100)}%`;
/** One plain-English effect line per class, built from its numbers so a retune cannot leave the text stale. */
export const CLASS = {
  breaker: { name: 'Breaker', blurb: 'For tappers', text: () => { const m = classMods('breaker'); return `+${pct(m.crit)} crit chance, and crits hit x${K.critMult + m.critMult} instead of x${K.critMult}`; } },
  captain: { name: 'Captain', blurb: 'For idlers', text: () => { const m = classMods('captain'); return `Crew deal ${more(m.crew)} damage and cost ${pct(1 - m.crewCost)} less`; } },
  seeker: { name: 'Seeker', blurb: 'For short visits', text: () => { const m = classMods('seeker'); return `${more(m.gold)} gold; earns ${pct(m.offlineRate)} while away, cap +${m.offlineHours} h`; } },
  stormcaller: { name: 'Stormcaller', blurb: 'For ability users', text: () => { const m = classMods('stormcaller'); return `Abilities recharge ${pct(1 - m.cooldown)} faster; Gold Rush from floor ${m.goldRushAt}`; } },
} as const satisfies Record<ClassId, { name: string; blurb: string; text: () => string }>;

export const DRAGON = {
  name: 'Vesper',
  stages: { egg: 'Egg', hatchling: 'Hatchling', drake: 'Drake', skyDragon: 'Sky Dragon' } as Record<DragonStage, string>,
  found: 'A Guardian left an egg behind!',
  hatched: (name: string) => `${name} hatched! Your dragon now fights beside you.`,
  grew: (name: string, stage: string) => `${name} grew into a ${stage}!`,
  eggText: (left: number) => `Hatches after ${left} more ${left === 1 ? 'battle' : 'battles'}`,
  text: (every: number, power: number) => `Every ${every} s breathes fire for ${pct(power)} of the damage your team just dealt`,
};
export const DRAGON_MAX_LEVEL = (): number => K.dragonPower.length;
/** A breath's share of the team's damage since the last breath, at a level (0 below level 1). */
export const dragonPower = (level: number): number => (level >= 1 ? K.dragonPower[Math.min(level, K.dragonPower.length) - 1] : 0);
/** Embers for growth from `level` to level + 1, or null when fully grown or not hatched. */
export const dragonCost = (level: number): number | null =>
  level >= 1 && level < K.dragonPower.length ? K.dragonCost[level - 1] : null;
export function dragonStageOf(egg: boolean, level: number): DragonStage | null {
  if (egg) return 'egg';
  if (level < 1) return null;
  if (level >= K.dragonStageAt.skyDragon) return 'skyDragon';
  if (level >= K.dragonStageAt.drake) return 'drake';
  return 'hatchling';
}

// ---------- Sky Atlas (v0.2): numbers in K.atlasNodes / K.atlasSets, names and texts here ----------
/** Every atlas modifier with its neutral value: x keys multiply, + keys add, flags (0/1) switch a capstone on. */
export interface AtlasMods {
  tap: number; // x tap damage
  crit: number; // + crit chance
  critMult: number; // + crit damage multiplier
  comboMax: number; // + combo cap
  comboGrace: number; // + seconds the combo holds
  crew: number; // x crew DPS
  hp: number; // x party max HP
  regen: number; // + share of max HP per kill
  strike: number; // x every enemy strike
  guardianStrike: number; // x Guardian strikes
  critHeal: number; // + share of max HP per crit tap
  gold: number; // x gold
  cooldown: number; // x ability cooldowns
  dragon: number; // x breath power
  breathEvery: number; // x seconds between breaths
  breathHeal: number; // + share of max HP per breath
  guardianBreath: number; // x breath on Guardians
  hatch: number; // battles fewer to hatch the egg
  skyfall: number; // x Skyfall
  all: number; // x all damage
  starfall: number; // capstone flags
  bulwark: number;
  dragonfall: number;
  midas: number;
}
export const NEUTRAL_ATLAS: Readonly<AtlasMods> = {
  tap: 1, crit: 0, critMult: 0, comboMax: 0, comboGrace: 0, crew: 1, hp: 1, regen: 0, strike: 1, guardianStrike: 1, critHeal: 0,
  gold: 1, cooldown: 1, dragon: 1, breathEvery: 1, breathHeal: 0, guardianBreath: 1, hatch: 0, skyfall: 1, all: 1,
  starfall: 0, bulwark: 0, dragonfall: 0, midas: 0,
};
const MULT_KEYS: readonly (keyof AtlasMods)[] = ['tap', 'crew', 'hp', 'strike', 'guardianStrike', 'gold', 'cooldown', 'dragon', 'breathEvery', 'guardianBreath', 'skyfall', 'all'];
const FLAG_KEYS: readonly (keyof AtlasMods)[] = ['starfall', 'bulwark', 'dragonfall', 'midas'];

export const ATLAS_ROUTES = {
  tempest: { name: 'Tempest', short: 'Tempest', text: 'Tap power, crits and combo' },
  hearthguard: { name: 'Hearthguard', short: 'Hearth', text: 'Crew strength and party defence' },
  wyrmfire: { name: 'Wyrmfire', short: 'Wyrm', text: 'Vesper the dragon and Skyfall' },
  gilded: { name: 'Gilded Winds', short: 'Gilded', text: 'Gold and ability rhythm' },
} as const satisfies Record<AtlasRouteId, { name: string; short: string; text: string }>;

/** Names, Boon grants and icons (manifest icon ids). A Boon node carries the Boon's own name. */
export const ATLAS_NODES: Record<AtlasNodeId, { name: string; boon?: BoonId; icon: string | null; capstone?: string }> = {
  tempest1: { name: 'Heavy Hand', boon: 'heavyHand', icon: 'boon-heavyHand' },
  tempest2: { name: 'Keen Eye', boon: 'keenEye', icon: 'boon-keenEye' },
  tempest3: { name: 'Thunder Chain', icon: 'ability-overdrive' },
  tempest4: { name: 'Twin Strike', boon: 'twinStrike', icon: 'boon-twinStrike' },
  tempest5: { name: 'Siphon Core', boon: 'brightCore', icon: 'boon-brightCore' },
  tempest6: { name: 'Starfall Chain', icon: 'ability-skyfall', capstone: 'Skyfall locks in your combo: its meteor storm hits x your combo multiplier' },
  hearthguard1: { name: 'Rally Cry', boon: 'rallyCry', icon: 'boon-rallyCry' },
  hearthguard2: { name: 'Stone Skin', icon: 'summit-basecamp' },
  hearthguard3: { name: 'Still Air', boon: 'stillAir', icon: 'boon-stillAir' },
  hearthguard4: { name: 'Second Wind', icon: 'summit-longWatch' },
  hearthguard5: { name: 'Shieldwall', icon: 'summit-steadyHands' },
  hearthguard6: { name: 'Bulwark', icon: 'boon-rallyCry', capstone: '' }, // text built from K.bulwarkCrew below
  wyrmfire1: { name: 'Kindled Scales', icon: 'embers' },
  wyrmfire2: { name: 'Downpour', boon: 'downpour', icon: 'boon-downpour' },
  wyrmfire3: { name: 'Hot Wind', icon: 'boon-tailwind' },
  wyrmfire4: { name: 'Scorch', icon: 'embers' },
  wyrmfire5: { name: 'Cinder Ward', icon: 'embers' },
  wyrmfire6: { name: 'Dragonfall', icon: 'ability-skyfall', capstone: '' }, // text built from K.dragonfallMult below
  gilded1: { name: 'Gold Vein', boon: 'goldVein', icon: 'boon-goldVein' },
  gilded2: { name: 'Tailwind', boon: 'tailwind', icon: 'boon-tailwind' },
  gilded3: { name: 'Lucky Find', boon: 'luckyFind', icon: 'boon-luckyFind' },
  gilded4: { name: 'Quick Hands', boon: 'quickHands', icon: 'boon-quickHands' },
  gilded5: { name: 'Storm Charge', boon: 'stormCharge', icon: 'boon-stormCharge' },
  gilded6: { name: 'Midas Gale', icon: 'ability-goldRush', capstone: 'Gold Rush also sets off Overdrive (no cooldown spent)' },
  jetstream: { name: 'Jetstream', icon: 'sparks' },
};
export const ATLAS_SET_NAMES: Record<AtlasRouteId, string> = {
  tempest: 'Storm Rhythm', hearthguard: 'Hearth Bond', wyrmfire: 'Wyrm Pact', gilded: 'Golden Hour',
};
export const ATLAS_TEXT = {
  start: 'Windgate',
  jetstreamRank: (r: number, max: number) => `Rank ${r} of ${max}`,
};

/** Tier (1..ATLAS_TIERS, Jetstream above) and lane (route order) of a node. */
export function atlasPos(id: AtlasNodeId): { route: AtlasRouteId | null; tier: number; lane: number } {
  if (id === 'jetstream') return { route: null, tier: ATLAS_TIERS + 1, lane: 1.5 };
  const tier = Number(id.slice(-1));
  const route = id.slice(0, -1) as AtlasRouteId;
  return { route, tier, lane: ATLAS_ROUTE_IDS.indexOf(route) };
}
/** Children of a node: the same lane and the neighbour lanes one tier up; every capstone leads to Jetstream, which repeats. */
export function atlasChildren(id: AtlasNodeId | 'origin'): AtlasNodeId[] {
  if (id === 'origin') return ATLAS_ROUTE_IDS.map((r) => `${r}1` as AtlasNodeId);
  if (id === 'jetstream') return ['jetstream'];
  const { tier, lane } = atlasPos(id);
  if (tier === ATLAS_TIERS) return ['jetstream'];
  const out: AtlasNodeId[] = [];
  for (const l of [lane - 1, lane, lane + 1]) if (l >= 0 && l < ATLAS_ROUTE_IDS.length) out.push(`${ATLAS_ROUTE_IDS[l]}${tier + 1}` as AtlasNodeId);
  return out;
}
/** Every edge of the chart. */
export const atlasEdges = (): [AtlasNodeId | 'origin', AtlasNodeId][] => {
  const out: [AtlasNodeId | 'origin', AtlasNodeId][] = atlasChildren('origin').map((c) => ['origin', c]);
  for (const id of ATLAS_NODE_IDS) if (id !== 'jetstream') for (const c of atlasChildren(id)) out.push([id, c]);
  return out;
};
/** A legal path: each node a child of the one before (origin first); Jetstream at most K.jetstreamMax times. */
export function atlasPathValid(path: readonly string[]): boolean {
  let at: AtlasNodeId | 'origin' = 'origin';
  let jet = 0;
  for (const id of path) {
    if (!(ATLAS_NODE_IDS as readonly string[]).includes(id)) return false;
    if (!atlasChildren(at).includes(id as AtlasNodeId)) return false;
    if (id === 'jetstream' && ++jet > K.jetstreamMax) return false;
    at = id as AtlasNodeId;
  }
  return true;
}
/** Picks a path can hold: one per tier plus every Jetstream rank. */
export const ATLAS_MAX_PICKS = (): number => ATLAS_TIERS + K.jetstreamMax;
export const atlasRouteCount = (path: readonly AtlasNodeId[], r: AtlasRouteId): number => path.filter((p) => atlasPos(p).route === r).length;

function combine(into: AtlasMods, m: Partial<AtlasMods>): void {
  for (const [k, v] of Object.entries(m) as [keyof AtlasMods, number][]) {
    if (MULT_KEYS.includes(k)) into[k] *= v;
    else if (FLAG_KEYS.includes(k)) into[k] = Math.max(into[k], v);
    else into[k] += v;
  }
}
const atlasCache = new Map<string, AtlasMods>();
let lastPath: readonly AtlasNodeId[] | null = null;
let lastLen = -1;
let lastMods: AtlasMods = NEUTRAL_ATLAS;
/** The combined modifiers of a path, set bonuses included (cached: the engine reads it in hot paths; a path only grows). */
export function atlasMods(path: readonly AtlasNodeId[]): AtlasMods {
  if (path === lastPath && path.length === lastLen) return lastMods;
  const key = path.join();
  let m = atlasCache.get(key);
  if (m) {
    [lastPath, lastLen, lastMods] = [path, path.length, m];
    return m;
  }
  m = { ...NEUTRAL_ATLAS };
  for (const id of path) combine(m, K.atlasNodes[id]);
  for (const r of ATLAS_ROUTE_IDS) if (atlasRouteCount(path, r) >= K.atlasSetNeed) combine(m, K.atlasSets[r]);
  if (atlasCache.size > 512) atlasCache.clear();
  atlasCache.set(key, m);
  [lastPath, lastLen, lastMods] = [path, path.length, m];
  return m;
}
/** The Boons a path grants, in path order. */
export const atlasBoons = (path: readonly AtlasNodeId[]): BoonId[] =>
  path.map((p) => ATLAS_NODES[p].boon).filter((b): b is BoonId => b !== undefined);

/** One plain-English line per modifier, built from the numbers so a retune cannot leave a text stale. */
export function atlasModsText(m: Partial<AtlasMods>): string[] {
  const out: string[] = [];
  const p = (x: number) => `${Math.round(x * 100)}%`;
  const up = (x: number) => `${Math.round((x - 1) * 100)}%`;
  const down = (x: number) => `${Math.round((1 - x) * 100)}%`;
  if (m.tap) out.push(`Tap damage +${up(m.tap)}`);
  if (m.crit) out.push(`+${p(m.crit)} crit chance`);
  if (m.critMult) out.push(`Crits hit +x${m.critMult}`);
  if (m.comboMax) out.push(`Combo cap x${K.comboMax + m.comboMax}`);
  if (m.comboGrace) out.push(`Combo holds ${m.comboGrace} s longer`);
  if (m.crew) out.push(`Crew deal +${up(m.crew)} damage`);
  if (m.hp) out.push(`Party HP +${up(m.hp)}`);
  if (m.regen) out.push(`+${p(m.regen)} HP per kill`);
  if (m.strike) out.push(`Enemies strike ${down(m.strike)} softer`);
  if (m.guardianStrike) out.push(`Guardians strike ${down(m.guardianStrike)} softer`);
  if (m.critHeal) out.push(`Crit taps heal ${p(m.critHeal)} HP`);
  if (m.gold) out.push(`+${up(m.gold)} gold`);
  if (m.cooldown) out.push(`Ability cooldowns -${down(m.cooldown)}`);
  if (m.dragon) out.push(`Vesper's breath +${up(m.dragon)}`);
  if (m.breathEvery) out.push(`Vesper breathes ${Math.round((1 / m.breathEvery - 1) * 100)}% more often`);
  if (m.breathHeal) out.push(`Each breath heals ${p(m.breathHeal)} HP`);
  if (m.guardianBreath) out.push(`Breath x${m.guardianBreath} on Guardians`);
  if (m.hatch) out.push(`The egg hatches ${m.hatch} battles sooner`);
  if (m.skyfall) out.push(`Skyfall x${m.skyfall}`);
  if (m.all) out.push(`All damage +${up(m.all)}`);
  return out;
}
/** The full effect line of a node. */
export function atlasNodeText(id: AtlasNodeId): string {
  const n = ATLAS_NODES[id];
  const parts: string[] = [];
  if (n.boon) parts.push(BOON[n.boon].text);
  if (id === 'hearthguard6') parts.push(`Overdrive also makes the crew hit x${K.bulwarkCrew} and blocks every enemy strike while it lasts`);
  else if (id === 'wyrmfire6') parts.push(`Skyfall makes Vesper breathe at once at x${K.dragonfallMult} power`);
  else if (n.capstone) parts.push(n.capstone);
  parts.push(...atlasModsText(K.atlasNodes[id]));
  return parts.join('; ');
}
export const atlasSetText = (r: AtlasRouteId): string =>
  `${ATLAS_SET_NAMES[r]} (${K.atlasSetNeed} ${ATLAS_ROUTES[r].name} nodes): ${atlasModsText(K.atlasSets[r]).join(', ')}`;

// ---------- Enemy attacks (v0.2) ----------
/** The attack pattern on floor f. */
export function attackPattern(f: number): readonly AttackMove[] {
  if (isGuardianFloor(f)) {
    const high = f >= K.guardianHardFrom;
    return isKeeperFloor(f) ? (high ? K.keeperHighAttacks : K.keeperAttacks) : high ? K.wardenHighAttacks : K.wardenAttacks;
  }
  const p = K.sentinelAttacks;
  return p[Math.min(bandIndex(f), p.length - 1)];
}
/** Wind-up seconds of a move on floor f, before a jitter twist. */
export function teleOf(m: AttackMove, f: number): number {
  const [lo, hi] = K.guardTiers[m.guard].tele;
  return lo + (hi - lo) * K.teleDecay ** (f - 1);
}
/** A jitter twist's offset for a seed: in [-K.jitter, +K.jitter], a pure hash (no Rng draw, so the stream never shifts). */
export function jitterOf(seed: number): number {
  let h = (seed * 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h % 2001) / 1000 - 1) * K.jitter;
}
/** Seconds from one landing (or the enemy's arrival) to the next landing of a move, without jitter. */
export const attackGap = (m: AttackMove, f: number): number => K.attacks[m.kind].cd + teleOf(m, f);
/** The factor that makes the floor's pattern deal the plain strike rhythm's party damage per second. */
export function patternScale(f: number): number {
  const pat = attackPattern(f);
  let dmg = 0;
  let time = 0;
  for (const m of pat) {
    dmg += K.attacks[m.kind].party;
    time += attackGap(m, f) + (m.twist === 'double' ? K.doubleGap : 0);
  }
  const every = isGuardianFloor(f) ? K.guardianStrikeEvery : K.strikeEvery;
  return dmg > 0 ? time / (every * dmg) : 1;
}

// ---------- Combo and party (v0.2) ----------
/** Combo multiplier at a heat (0..1) with a cap bonus. */
export const comboMult = (heat: number, capBonus = 0): number => 1 + (K.comboMax + capBonus - 1) * heat;
/** Sentinel strike damage on floor f (before atlas defence), linear between K.strikePct points. */
export function strikeDamage(f: number): number {
  const pts = K.strikePct;
  let pct = pts[pts.length - 1][1];
  if (f <= pts[0][0]) pct = pts[0][1];
  else for (let i = 1; i < pts.length; i++) {
    if (f <= pts[i][0]) {
      const [f0, p0] = pts[i - 1];
      const [f1, p1] = pts[i];
      pct = p0 + ((p1 - p0) * (f - f0)) / (f1 - f0);
      break;
    }
  }
  return K.partyHp * pct;
}
/** The most party HP any path can give (codec bound). */
export const maxPartyHp = (): number => {
  let m = K.partyHp;
  for (const id of ATLAS_NODE_IDS) m *= Math.max(1, K.atlasNodes[id].hp ?? 1);
  for (const r of ATLAS_ROUTE_IDS) m *= Math.max(1, K.atlasSets[r].hp ?? 1);
  return m;
};
/** The largest product of one multiplicative atlas key over any legal path (horizon bound): every node's value > 1. */
function maxAtlasMult(k: keyof AtlasMods): number {
  let m = 1;
  for (const id of ATLAS_NODE_IDS) m *= Math.max(1, K.atlasNodes[id][k] ?? 1) ** (id === 'jetstream' ? K.jetstreamMax : 1);
  for (const r of ATLAS_ROUTE_IDS) m *= Math.max(1, K.atlasSets[r][k] ?? 1);
  return m;
}
const maxAtlasAdd = (k: keyof AtlasMods): number =>
  ATLAS_NODE_IDS.reduce((t, id) => t + Math.max(0, K.atlasNodes[id][k] ?? 0), 0) + ATLAS_ROUTE_IDS.reduce((t, r) => t + Math.max(0, K.atlasSets[r][k] ?? 0), 0);
/** The highest combo multiplier any path allows. */
export const maxComboMult = (): number => comboMult(1, maxAtlasAdd('comboMax'));

// ---------- Names (docs/assets/art-direction.md is canonical) ----------
/** v0.3: the Climber + the roster's 12 allies (names and roles from allies-data, our own). */
export const UNIT: Record<UnitId, { name: string; short: string; role: string }> = {
  climber: { name: 'The Climber', short: 'the Climber', role: 'Tap hero' },
  ...(Object.fromEntries(ALLY_IDS.map((a) => [a, { name: ALLIES[a].name, short: ALLIES[a].short, role: ALLIES[a].role }])) as Record<CrewId, { name: string; short: string; role: string }>),
};

export const GUARDIAN_NAMES: readonly string[] = [
  'Mossback Warden', 'Dawnspire Keeper', 'Cumulus Ram', 'Nimbus Colossus', 'Galecaller', 'Thunder Bastion',
  'Aurora Wyrm', 'Prism Sovereign', 'Orrery Sentinel', 'Eclipse Engine', 'Comet Titan', 'The Last Light',
];
if (GUARDIAN_NAMES.length !== GUARDIAN_COUNT) throw new Error('GUARDIAN_NAMES must match GUARDIAN_COUNT');
export const TAG_WARDEN = 'Warden';
export const TAG_KEEPER = 'Keeper';
/** A normal enemy's tag (v0.3 minions: "<band> Sentinel"). */
export const TAG_SENTINEL = 'Sentinel';
export const BANDS: readonly string[] = ['Meadow Dawn', 'Cloud Sea', 'Storm Front', 'Aurora Reach', 'High Orbit', 'Starfield'];
export const SUFFIXES: readonly string[] = ['', 'K', 'M', 'B', 'T'];

export const TEXT = {
  goalGuardian: (g: number) => `Beat the Guardian on floor ${g}`,
  goalReforgeUnlock: (f: number) => `Reach floor ${f} to unlock Reforge`,
  goalReforge: (n: number, next: number | null) =>
    `Reforge now: +${n} Sparks` + (next === null ? '' : ` · next Spark at floor ${next}`),
  goalMilestoneLevel: (short: string, level: number) => `Get ${short} to Lv ${level} (x2)`,
  goalCrew: (floor: number, name: string) => `Reach floor ${floor} to recruit ${name}`,
  goalMilestoneFloor: (floor: number, embers: number) => `Reach floor ${floor}: +${embers} Embers`,
  goalClimb: (floor: number) => `Climb higher: next record is floor ${floor}`,
  coach: (name: string) => `The Guardian held. Strengthen ${name}, then challenge it again.`, // own wording (G5: no echo of the reference's prompts)
  goalHold: (floor: number) => `Holding safe: tap to fight on, or grow the crew to reach floor ${floor}`,
  autoOff: 'Auto is off',
  autoBuying: 'Auto: buying',
  autoWaiting: 'Auto: waiting for gold',
  autoSaving: (short: string, level: number, x2: boolean, sec: number) => `Auto: saving for ${short} Lv ${level}${x2 ? ' (x2)' : ''} · ${sec} s`,
  guardTip: 'Tap GUARD as the strike lands!',
  overdriveInfo: (mult: number, sec: number, bulwark: number) =>
    `Tap damage x${+mult.toFixed(2)} for ${+sec.toFixed(1)} s` + (bulwark ? `; the crew hit x${bulwark} and every strike is blocked` : ''),
  goldRushInfo: (mult: number, sec: number, midas: boolean) => `Gold x${+mult.toFixed(2)} for ${+sec.toFixed(1)} s` + (midas ? '; also sets off Overdrive' : ''),
  skyfallInfo: (mult: number, sec: number, starfall: boolean, dragonfall: number) =>
    `A meteor storm: ${mult}x crew DPS over ${sec} s` + (starfall ? ', times your combo' : '') + (dragonfall ? `; Vesper breathes at once at x${dragonfall}` : ''),
  comboInfo: (cap: number, taps: number, grace: number, fade: number) =>
    `Keep tapping: each tap adds heat, up to x${cap} tap damage after ${taps} taps. It holds ${grace} s after your last tap, then fades in ${fade} s`,
  guardInfo: (perfectMs: number, goodMs: number, off: number) =>
    `Tap GUARD as the strike lands: within ${perfectMs} ms = PERFECT (no damage, counter-hit); within ${goodMs} ms = GOOD (-60%). Too early or late: off-balance ${off} s`,
  milestoneReward: (embers: number) => `+${embers} Embers`,
};

// ---------- Formulas ----------
function piecewise(base: number, segs: readonly (readonly [number, number])[], f: number, start = 1): number {
  let v = base;
  let at = start;
  for (const [last, g] of segs) {
    if (f <= at) break;
    const to = Math.min(f, last);
    if (to > at) {
      v *= g ** (to - at);
      at = to;
    }
  }
  return v;
}

export const isGuardianFloor = (f: number): boolean => f % GUARDIAN_EVERY === 0;
export const isKeeperFloor = (f: number): boolean => f % KEEPER_EVERY === 0;
/** v0.3: every Guardian is one body (the v0.2 Keeper's two cores are gone). */
export const coresOn = (_f: number): number => 1;

/** Sentinel HP on floor f. */
export const sentinelHp = (f: number): number => piecewise(K.hpBase, K.hpGrowth, f);
export const sentinelGold = (f: number): number => piecewise(K.goldBase, K.goldGrowth, f);

/** The Guardian body's HP (v0.3: the Warden 4x, the Keeper 8x a normal enemy; K.encounter). */
export function guardianHp(f: number): number {
  return sentinelHp(f) * (isKeeperFloor(f) ? K.encounter.keeperHp : K.encounter.wardenHp);
}
/** v0.3 round floors: the floor's HP total in normal enemies, by its place in the 5-floor block (x1..x4). */
export const roundShare = (f: number): number => K.encounter.roundHp[(((Math.floor(f) - 1) % GUARDIAN_EVERY) + GUARDIAN_EVERY) % GUARDIAN_EVERY] ?? K.encounter.roundHp[0];
/** HP of a normal enemy on floor f (v0.3: a foe's own HP is its spawn weight x this; kept for the v0.2 callers). */
export function enemyHp(f: number, _index = 0): number {
  return isGuardianFloor(f) ? guardianHp(f) : sentinelHp(f);
}
/** Base gold (no multipliers) for a Guardian body, or for one normal enemy's worth of HP on a round floor. */
export function enemyGold(f: number, _index = 0): number {
  if (!isGuardianFloor(f)) return sentinelGold(f);
  return sentinelGold(f) * (isKeeperFloor(f) ? K.keeperGold : K.wardenGold);
}
/** Base gold for clearing floor f (v0.3: a round floor pays ENEMIES_PER_FLOOR Sentinels' gold whatever its rhythm, split over its
 *  foes by HP; a Guardian floor pays the Guardian's). */
export const floorGold = (f: number): number => (isGuardianFloor(f) ? enemyGold(f, 0) : ENEMIES_PER_FLOOR * sentinelGold(f));
/** Total HP to clear floor f (a Warden's escorts scatter when it falls, so they are not part of it). */
export const floorHp = (f: number): number => (isGuardianFloor(f) ? guardianHp(f) : roundShare(f) * sentinelHp(f));

/** Gold for the next level (level -> level + 1). */
export const levelCost = (base: number, level: number): number => base * COST_GROWTH ** level;
/** Gold for n levels starting at `level`. */
export const costOf = (base: number, level: number, n: number): number =>
  n === 1 ? levelCost(base, level) : (levelCost(base, level) * (COST_GROWTH ** n - 1)) / (COST_GROWTH - 1);
/** Most levels affordable with `gold`, starting at `level`. Terminates for any input: gold is capped at LIMIT and the
 *  correction loops (the log estimate is off by 1 or 2) are bounded. */
export function maxAffordable(base: number, level: number, gold: number): number {
  gold = Math.min(gold, LIMIT);
  const first = levelCost(base, level);
  if (!(gold >= first)) return 0; // also NaN gold and an Infinity price
  let n = Math.floor(Math.log((gold * (COST_GROWTH - 1)) / first + 1) / Math.log(COST_GROWTH));
  for (let i = 0; i < 8 && n > 1 && costOf(base, level, n) > gold; i++) n--;
  for (let i = 0; i < 8 && costOf(base, level, n + 1) <= gold; i++) n++;
  return Math.max(1, n);
}
export const milestoneMult = (level: number): number => 2 ** Math.floor(level / MILESTONE_LEVELS);
export const nextMilestoneLevel = (level: number): number => (Math.floor(level / MILESTONE_LEVELS) + 1) * MILESTONE_LEVELS;

/** v0.3: every ally levels on ONE shared gold curve (roster design §1: the choice is about role, never tier). */
export const unitBaseCost = (u: UnitId): number => (u === 'climber' ? K.climberCost : ALLY_CURVE.cost);
/** The floor that recruits an ally (0 when another source does: a stage boss, a trophy, a summon or the Forge). */
export const unitUnlockFloor = (u: UnitId): number => {
  if (u === 'climber') return 1;
  const src = ALLIES[u].sources.find((x) => x.t === 'floor' || x.t === 'start');
  return src ? (src.t === 'floor' ? src.floor : 1) : 0;
};
/** DPS of an ally at a climb level on the shared curve (before its role and every multiplier). roster-codec re-exports it. */
export function allyDps(level: number): number {
  if (level <= 0) return 0;
  let m = 2 ** Math.floor(level / ALLY_CURVE.milestoneEvery);
  for (const b of ALLY_CURVE.breakthroughs) if (level >= b) m *= ALLY_CURVE.breakMult;
  return ALLY_CURVE.dps * level * m;
}
/** Tap damage of the Climber before Sparks, boons and abilities. */
export const climberBaseTap = (level: number): number => (1 + level) * milestoneMult(level);
/** Share of crew DPS each tap adds at a Climber level (G3h). */
export const tapCrewShare = (level: number): number => Math.min(K.tapCrewMax, K.tapCrewBase + K.tapCrewPerLevel * level);
/** DPS of one ally before its role, Sparks and boons (v0.3: the shared ally curve). */
export const crewBaseDps = (_u: UnitId, level: number): number => allyDps(level);

/** Sparks a Reforge pays for a climb that reached climbBest (integer; no fractional-power roots anywhere). */
export function sparksForFloor(climbBest: number): number {
  if (climbBest < REFORGE_FLOOR) return 0;
  return Math.floor(piecewise(K.sparkBase, K.sparkGrowth, climbBest, REFORGE_FLOOR));
}
/** The permanent damage and gold multiplier of S Sparks (G3b.4 measures this curve). */
export const sparkMult = (sparks: number): number => (1 + K.sparkK * sparks) ** K.sparkP;

export const guardianName = (f: number): string => GUARDIAN_NAMES[guardianSlot(f)];
export const guardianTag = (f: number): string => (isKeeperFloor(f) ? TAG_KEEPER : TAG_WARDEN);
export const bandIndex = (f: number): number => Math.floor(f / 10);
export const bandName = (f: number): string => BANDS[Math.min(bandIndex(f), BANDS.length - 1)];
export const offlineCapHours = (longWatchRank: number, extraHours = 0): number =>
  OFFLINE_CAP_HOURS[Math.min(longWatchRank, OFFLINE_CAP_HOURS.length - 1)] + extraHours;
/** Basecamp rank r: a climb starts at floor min(5r + 1, bestFloor), never at a Reforge floor (else Reforges would chain). */
export const climbStartFloor = (basecampRank: number, bestFloor: number): number =>
  Math.min(GUARDIAN_EVERY * basecampRank + 1, bestFloor, REFORGE_FLOOR - 1);

// ---------- Content horizon ----------
/** Every roster / gear / Sky Clock factor on one damage axis at once, bounded far above what the caps allow (horizon only). */
export const HORIZON_ROSTER = 1e3;
/** "All multipliers maxed" assumes this many Reforges, each paid at the floor being checked (years of play). */
export const MAX_REFORGES = 1e5;
/** Every permanent and temporary gold multiplier at once (Sparks excluded; they are passed in). */
export const MAX_GOLD_MULT = (): number => BOON.goldVein.gold * ABILITY.goldRush.mult * BOON.luckyFind.mult * maxAtlasMult('gold');
/** Highest level any unit can reach: its next level would cost more than LIMIT. */
export const maxLevel = (base: number): number => Math.floor(Math.log(LIMIT / base) / Math.log(COST_GROWTH));
export const maxSparks = (f: number): number => sparksForFloor(f) * MAX_REFORGES;
/** Every formula at floor f with all multipliers maxed. MAX_FLOOR is the largest f where each is <= LIMIT. */
export function horizonValues(f: number): Record<string, number> {
  const sm = sparkMult(maxSparks(f));
  const crit = Math.max(K.critMult, BOON.brightCore.critMult);
  // The strongest class on each axis, and a full-grown dragon (its breath is a share of the team's damage).
  const all = (Object.keys(K.classes) as ClassId[]).map(classMods);
  const top = (k: keyof ClassMods) => Math.max(...all.map((m) => m[k]));
  const cheapest = Math.min(...all.map((m) => m.crewCost));
  const dragon = 1 + dragonPower(DRAGON_MAX_LEVEL());
  const atlasAll = maxAtlasMult('all');
  // v0.3: 2 active allies at the top of the shared curve, x the largest role DPS, x HORIZON_ROSTER (rank, trees, duos, solo, the
  // roster and gear caps, the Sky Clock: generous on purpose; it bounds, it does not balance).
  const allyTop = maxLevel(ALLY_CURVE.cost * cheapest);
  const crew = 2 * allyDps(allyTop) * Math.max(...ALLY_IDS.map((a) => ALLIES[a].dps)) * HORIZON_ROSTER *
    sm * BOON.rallyCry.crew * top('crew') * maxAtlasMult('crew') * atlasAll * K.bulwarkCrew;
  return {
    hp: Math.max(guardianHp(f), sentinelHp(f) * K.encounter.roundHp[K.encounter.roundHp.length - 1]) * 1.25, // x the New Moon Shadow
    goldPerKillTimesHeadroom: Math.max(enemyGold(f, 0), floorGold(f)) * sm * MAX_GOLD_MULT() * top('gold') * top('burst') * GOLD_HEADROOM * HORIZON_ROSTER,
    sparks: maxSparks(f),
    sparkMult: sm,
    tapHit: (climberBaseTap(maxLevel(K.climberCost)) * sm + tapCrewShare(maxLevel(K.climberCost)) * crew) * BOON.heavyHand.tap *
      top('tap') * maxAtlasMult('tap') * atlasAll * ABILITY.overdrive.mult * top('burst') * (crit + top('critMult') + maxAtlasAdd('critMult')) * maxComboMult() * HORIZON_ROSTER,
    crewDps: crew * (1 + ABILITY.skyfall.mult * BOON.downpour.skyfall * top('burst') * maxAtlasMult('skyfall') * maxComboMult()) * dragon *
      maxAtlasMult('dragon') * maxAtlasMult('guardianBreath') * K.dragonfallMult,
  };
}
/** The most a save may hold, derived from the content horizon (not a balance number). The codec rejects above it and the
 *  engine clamps to it, so no engine state is ever rejected and no extreme import reaches Infinity. */
export interface Horizon { gold: number; sparks: number; levels: Record<UnitId, number> }
/** Safety factor between what honest play can reach and what a save may hold. */
export const HORIZON_SLACK = 1e6;
let horizonCache: Horizon | null = null;
export function horizon(): Horizon {
  if (horizonCache) return horizonCache;
  const f = maxFloor();
  const cheapest = Math.min(...(Object.keys(K.classes) as ClassId[]).map((c) => classMods(c).crewCost));
  // Gold per kill at MAX_FLOOR times a week of kills (GOLD_HEADROOM), HORIZON_SLACK over. A level costs gold, so a level
  // above maxLevel (+1: the last purchase) is unreachable with gold <= LIMIT.
  const levels = {} as Record<UnitId, number>;
  for (const u of UNIT_IDS) levels[u] = maxLevel(unitBaseCost(u) * (u === 'climber' ? 1 : cheapest)) + 1;
  return (horizonCache = { gold: horizonValues(f).goldPerKillTimesHeadroom * HORIZON_SLACK, sparks: maxSparks(f), levels });
}
export const floorWithinLimit = (f: number): boolean =>
  Object.values(horizonValues(f)).every((x) => Number.isFinite(x) && x <= LIMIT);
let maxFloorCache = 0;
/** MAX_FLOOR: computed, never hard-coded. The top floor repeats as farming. */
export function maxFloor(): number {
  if (maxFloorCache) return maxFloorCache;
  let f = 1;
  while (f < 1e6 && floorWithinLimit(f + 1)) f++;
  maxFloorCache = f;
  return f;
}
