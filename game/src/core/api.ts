/**
 * Skyreach v0.1: the frozen contract between slices. Plan: docs/plan/2026-11-13-v0.1-build-plan.md.
 * Types, ids and cross-slice protocol ONLY. Every number, formula, name and text lives in src/core/balance.ts
 * (slice A). A change here is an orchestrator decision, logged in the plan's change log.
 *
 * Conventions
 * - Quantities are plain JS numbers, finite and <= 1e300 up to the content horizon (balance.ts MAX_FLOOR). No Decimal.
 * - GameState is plain JSON data: JSON.parse(JSON.stringify(s)) deep-equals s. That JSON is the save body.
 * - Engine functions MUTATE the state they get and return the events they caused (an array, maybe empty).
 * - Durations are seconds. Wall-clock stamps are epoch ms written by the app; the core never reads a clock.
 * - The core is pure TS: no DOM, no Phaser, no Date.now(), no Math.random(). Game randomness arrives as an Rng;
 *   cosmetic randomness (particles, shards) uses Math.random in slice B1 and never touches GameState.
 */
import type { GfxSource } from './gfx';
import type { AssetManifest } from './assets';
import { ALLY_IDS } from './allies-data';
import type { AllyId } from './allies-data';
import type { RosterAction, RosterEvent, RosterState } from './roster-codec';
import type { GearCtx, GearEvent, GearState, Res } from './gear-data';
import type { BossState, BossStep } from './bosses';
import type { MoonPhase, SkyPhase } from './skyclock';
import type { PetId } from './pets-data';
// STATS (order 87): hero attribute picks + the per-unit stat sheet.
import type { AttrId, AttrState } from './attributes';
import type { SheetUnit, StatSheet } from './statsheet';
export type { AttrId, AttrState, SheetUnit, StatSheet };

// ---------- Ids ----------
/** v0.3 save (INT-CORE 2026-11-14): the crew are the roster's allies (12; 2 active + the Climber + 1 pet). v0.1/v0.2 saves
 *  name the five originals 'crew1'..'crew5' (allies-data CREW_TO_ALLY); the codec migrates them. */
export type CrewId = AllyId;
export type UnitId = 'climber' | CrewId;
export const CREW_IDS: readonly CrewId[] = ALLY_IDS;
export const UNIT_IDS: readonly UnitId[] = ['climber', ...CREW_IDS];
export type { AllyId };

export type AbilityId = 'overdrive' | 'goldRush' | 'skyfall';
export const ABILITY_IDS: readonly AbilityId[] = ['overdrive', 'goldRush', 'skyfall'];

export type BoonId =
  | 'keenEye' | 'twinStrike' | 'rallyCry' | 'goldVein' | 'stillAir' | 'stormCharge'
  | 'tailwind' | 'heavyHand' | 'brightCore' | 'downpour' | 'quickHands' | 'luckyFind';
export const BOON_IDS: readonly BoonId[] = [
  'keenEye', 'twinStrike', 'rallyCry', 'goldVein', 'stillAir', 'stormCharge',
  'tailwind', 'heavyHand', 'brightCore', 'downpour', 'quickHands', 'luckyFind',
];

export type SummitId = 'basecamp' | 'longWatch' | 'steadyHands';
export const SUMMIT_IDS: readonly SummitId[] = ['basecamp', 'longWatch', 'steadyHands'];

/** The Climber's class for the current climb (G3c). Picked free at a new game and at every Reforge. CLASS_IDS[0] is the
 *  default (an old save without the field imports as it). Added 2026-11-13 (slice classes, plan §14). */
export type ClassId = 'breaker' | 'captain' | 'seeker' | 'stormcaller';
export const CLASS_IDS: readonly ClassId[] = ['breaker', 'captain', 'seeker', 'stormcaller'];

/** The dragon pet's life stages (G3g). 'egg' waits for kills; the rest attack on their own. Added 2026-11-13. */
export type DragonStage = 'egg' | 'hatchling' | 'drake' | 'skyDragon';
export const DRAGON_STAGES: readonly DragonStage[] = ['egg', 'hatchling', 'drake', 'skyDragon'];

/** Sky Atlas (added 2026-11-14, v0.2 slice-atlas; docs/design/2026-11-13-design-doc-v0.md §v0.2). Four routes, each a lane of
 *  tiers 1-5 plus a tier-6 capstone; 'jetstream' (tier 7) repeats after any capstone. */
export type AtlasRouteId = 'tempest' | 'hearthguard' | 'wyrmfire' | 'gilded';
export const ATLAS_ROUTE_IDS: readonly AtlasRouteId[] = ['tempest', 'hearthguard', 'wyrmfire', 'gilded'];
export const ATLAS_TIERS = 6;
export type AtlasNodeId = `${AtlasRouteId}${1 | 2 | 3 | 4 | 5 | 6}` | 'jetstream';
export const ATLAS_NODE_IDS: readonly AtlasNodeId[] = [
  ...ATLAS_ROUTE_IDS.flatMap((r) => [1, 2, 3, 4, 5, 6].map((t) => `${r}${t}` as AtlasNodeId)),
  'jetstream',
];

/** Enemy attack kinds (added 2026-11-14, v0.2 slice-atlas; Hunter: "make them have different attacks"). Strike: the front unit
 *  (the Climber). Volley: ranged, the back row (the rearmost crew member). Slam: everyone, slow wind-up. Venom: damage over time on
 *  the party. Stun: one crew member stops attacking. Charge: a big hit on the Climber, long telegraph, unblockable. */
export type AttackKind = 'strike' | 'volley' | 'slam' | 'venom' | 'stun' | 'charge';
export const ATTACK_KINDS: readonly AttackKind[] = ['strike', 'volley', 'slam', 'venom', 'stun', 'charge'];
/** The result of a Guard against a landing attack. */
export type GuardResult = 'perfect' | 'good' | 'none';
/** How hard an attack is to Guard (Hunter: "make some enemies harder to block but not too hard"): wind-up and windows by tier. */
export type GuardTier = 'easy' | 'normal' | 'hard';
/** A hard attack's one twist: a varied wind-up, two landings 250 ms apart, or a fake glint before the real one. */
export type AttackTwist = 'jitter' | 'double' | 'feint';

export type BuyMode = 1 | 10 | 'max';
/** Uniform in [0, 1). */
export type Rng = () => number;

// ---------- State (the save body) ----------
/** One enemy of the current wave (v0.3 horde). Slot = its index in GameState.foes (0 = the front). */
export interface Foe {
  /** Art id: minion-<band>-<1..4>, elite-<band>, or guardian-NN for the Guardian body. */
  id: string;
  hp: number;
  max: number;
  elite: boolean;
  /** The Guardian body (escorts are false). */
  boss: boolean;
  variant: '' | 'moonlit' | 'shadow';
}
export interface GameState {
  /** Save body version (codec.ts SAVE_VERSION): 1 = v0.1, 2 = v0.2, 3 = v0.3 (roster, gear, horde, bosses, sky clock).
   *  Older bodies migrate on import (codec.ts migrate). */
  v: 3;
  /** Floor being fought, 1..MAX_FLOOR. "Reaching floor n" = arriving on it. */
  floor: number;
  /** v0.3: the wave index on a round floor (0 on a Guardian floor). */
  enemyIndex: number;
  /** v0.3: the FOCUSED foe's HP and max (a mirror of foes[enc.focus], kept by the engine for the HP bar). */
  enemyHp: number;
  enemyMaxHp: number;
  /** Seconds left on a Guardian floor; 0 elsewhere. Reaching 0 inside tick() runs the fail path. */
  guardianTimeLeft: number;
  /** After a Guardian fail: floor = Guardian floor - 1 and cleared floors repeat until the retry. */
  farming: boolean;
  farmClears: number;
  gold: number;
  climberLevel: number;
  /** Climb levels of every ally (benched allies keep theirs; Reforge resets them). Only the 2 active allies fight and level. */
  crew: Record<CrewId, number>;
  /** The UI writes this field directly. */
  buyMode: BuyMode;
  /** Seconds left: active > 0 while the effect runs; cooldown > 0 until ready again. */
  abilities: Record<AbilityId, { active: number; cooldown: number }>;
  boons: BoonId[];
  /** Pending pick after a Guardian kill, or null. Never blocks progress; a later kill does not replace it. */
  boonOffer: BoonId[] | null;
  /** All-time highest floor reached. Kept on Reforge. Drives crew and ability unlocks. */
  bestFloor: number;
  /** Highest floor reached this climb. Reset on Reforge. Input to Sparks and to the G3.2 stall metric. */
  climbBestFloor: number;
  /** Permanent; never spent. All damage and gold x sparkMult(sparks), a balance.ts curve (not necessarily additive). */
  sparks: number;
  /** Summit Tree currency. */
  embers: number;
  /** Highest Guardian floor that has already paid Embers this climb (a Guardian pays once per climb). */
  embersPaidTo: number;
  summit: Record<SummitId, number>;
  /** Milestone floors already paid (kept on Reforge). */
  milestones: number[];
  /** Player toggle. Auto-buy is open from the start (AUTOBUY order 90); summit.steadyHands >= 1 only makes its passes faster. */
  autoBuy: boolean;
  // AUTOBUY (order 90): the fraction of gold auto-buy never spends (0 | 0.1 | 0.25 | 0.5, balance AUTO_RESERVES). Optional in a
  // save code: older saves import with 0. Set it with engine setAutoReserve.
  autoReserve: number;
  /** music and sfx are 0..1 volumes; muted silences both. */
  settings: { music: number; sfx: number; muted: boolean };
  stats: {
    playSeconds: number; climbSeconds: number; climbs: number; taps: number;
    kills: number; guardianKills: number; guardianFails: number;
  };
  /** Epoch ms up to which game time has been applied. Written by the app only. */
  lastSeenMs: number;
  // ----- Added 2026-11-13 (slice classes). Optional in a save code: a code without them imports with the defaults. -----
  /** The class of this climb; modifiers apply to this climb only. */
  climberClass: ClassId;
  /** True from a new game or a Reforge until pickClass(): the picker is open and the pick is free. */
  classPending: boolean;
  // ----- Added 2026-11-14 (v0.2 slice-atlas). Optional in a save code: a v0.1 code imports with the defaults (codec.ts). -----
  /** Tap combo. heat 0..1 drives the multiplier; chain = taps in the current streak; since = seconds since the last tap;
   *  sky = the combo multiplier Skyfall locked in when it started (the Starfall capstone; 1 otherwise). */
  combo: { heat: number; chain: number; since: number; sky: number };
  /** The party HP (= the Climber's; 0..max), seconds to the enemy's next attack landing, seconds left of a Downed moment, the floor
   *  it holds on after a down with no taps (0 = climbing; it rises to every floor the crew survives alone) and the crew DPS at the
   *  down. Attacks: `attack` = index into the enemy's pattern; a landed attack resolves `pend` s later (the Guard window) as
   *  `pendKind` landed at game ms `landMs`; `guardAt` = game ms of an armed Guard (-1 none); `off` = Off-balance seconds after a
   *  whiff; `stagger` = seconds the enemy (and a Guardian's timer) is stopped by a perfect Guard; `venom` / `venomDps` = poison
   *  left on the party; `crew` = each crew member's HP and knock-out / stun seconds. */
  party: {
    hp: number; strikeIn: number; down: number; hold: number; holdDps: number;
    attack: number; pend: number; pendKind: AttackKind | ''; landMs: number; guardAt: number; off: number; stagger: number;
    venom: number; venomDps: number;
    /** The next landing's wind-up seconds (jitter included: the ring shows this exact number), the tier of the attack resolving
     *  now, and the landings left of a double hit after the current one. */
    tele: number; pendTier: GuardTier | ''; hits: number;
    crew: Record<CrewId, { hp: number; down: number; stun: boolean }>;
    // ----- v0.3 (INT-CORE) -----
    /** The foe slot the next landing comes from (the group's attacks rotate over the living foes, one at a time, so Guard
     *  windows never overlap); `rot` = the rotation counter. */
    from: number; rot: number;
    /** A Guardian fight: its script state (bosses.ts), the cached step of the next landing, the recovery after the last one (s),
     *  the Sky Clock phase sampled when the fight started, the shield's armour (0 = none), the mirror's seconds left, the strikes
     *  reflected so far, and the taps landed during the current wind-up (charge-up interrupts). */
    boss: BossState | null; step: BossStep | null; recover: number; bossSky: SkyPhase | '';
    armour: number; mirror: number; reflected: number; taps: number;
    /** The landing waiting for its Guard window: its Guardian step (null for a minion) and the foe slot that threw it. */
    pstep: BossStep | null; pfrom: number;
  };
  /** This climb's Sky Atlas: the path taken (tier order), unspent picks, highest Guardian floor that already paid a pick. */
  atlas: { path: AtlasNodeId[]; points: number; paidTo: number };
  /** The one-time Guard coach line has been shown (set on the first telegraph ever; kept on Reforge). */
  guardTip: boolean;
  // ----- v0.3 (INT-CORE 2026-11-14) -----
  /** The current wave's enemies (front first). A Guardian floor: the Guardian body (+ a Warden's escorts). */
  foes: Foe[];
  /** Encounter: wave index and count on this floor, the climb's encounter seed, the floor-clear hold left (s; combat, the
   *  Guardian timer and combo decay all stand still), and this floor's running tally. */
  enc: { wave: number; waves: number; seed: number; pause: number; tally: FloorTally };
  /** A pending choice (Hunter 85): its id and option ids; the game keeps running while it waits. */
  pick: { id: PickId; options: string[] } | null;
  /** The choices made (the option ids); a made pick never opens again. */
  picked: Partial<Record<PickId, string>>;
  /** The focused foe slot (taps hit it; default 0 = the front). INT-CONTRACT. */
  focus: number;
  /** Allies (climb levels mirrored from `crew`), active pair [a, b], pets, the hero tree (roster-codec). INT-CONTRACT. */
  roster: RosterState;
  /** Gear, gems, live-ops (slice-gear; gear-codec). INT-CONTRACT. */
  gear: GearState;
  /** The Sky Clock. INT-CONTRACT: tz + tzSetAt (the 24 h zone cooldown). The rest is what the app last set from HOST time
   *  (engine.setSky): phase '' = not known yet (neutral: no phase powers); t = 0..1 through the phase; at = that host ms. */
  sky: { tz: string; tzSetAt: number; phase: SkyPhase | ''; t: number; moon: MoonPhase | ''; nextInMs: number; at: number };
  // STATS (order 87): the hero's attribute points (attributes.ts). Optional in a save: an older v3 body imports with none spent.
  attrs?: AttrState;
}
/** The per-floor tally the floorClear event reports (kept in the save so a reload mid-floor keeps it). */
export interface FloorTally { gold: number; bounty: number; dmg: number; kills: number; crits: number; bestHit: number; start: number; combo: number }
/** The two choice moments (Hunter 85): the floor-5 partner (Wren or Corin) and the first-Guardian pet (Vesper or the Sky Whale Calf). */
export type PickId = 'partner' | 'firstPet';
/** Every gold sink (Hunter 86; priced in minutes of current income so it scales with the climb). */
export type GoldSink = 'petTrain' | 'enchant' | 'socket' | 'cacheLevel' | 'allyRecruit' | 'allySwap' | 'atlasReroll' | 'goldSummon';
export const GOLD_SINKS: readonly GoldSink[] = ['petTrain', 'enchant', 'socket', 'cacheLevel', 'allyRecruit', 'allySwap', 'atlasReroll', 'goldSummon'];
/** INT-CONTRACT v.enemies[]: one per slot of the current wave (front first), dead ones included (alive false). */
export interface EnemyView {
  slot: number; sprite: string; kind: 'minion' | 'elite' | 'warden' | 'keeper'; name: string;
  hp: number; maxHp: number; focused: boolean; alive: boolean;
}

// ---------- Events (canvas + UI subscribe; sim and e2e count them) ----------
export type GameEvent =
  | { t: 'hit'; src: 'tap' | 'crew' | 'skyfall'; amount: number; crit: boolean; to?: number } // crew: one per tick; to = foe slot (taps)
  | { t: 'kill'; floor: number; guardian: boolean; slot?: number; elite?: boolean; id?: string }
  | { t: 'gold'; amount: number; src: 'kill' | 'lucky' | 'offline' | 'grant' | 'bounty' } // bounty: the Floor Bounty paid at a floor clear (86)
  | { t: 'spawn'; floor: number; index: number; guardian: boolean; maxHp: number }
  /** v0.3 (Hunter 84, 86): every floor clear, with its tally: gold earned on the floor (bounty included), the bounty, damage dealt,
   *  kills, crits, the best single hit, the floor's time (ms, the clear hold excluded) and its best combo chain. The next floor's
   *  spawn events wait for the clear hold (engine.setClearHold; 0 in offline / catch-up batches, where no floorClear is sent). */
  | { t: 'floorClear'; floor: number; label: 'ROUND' | 'MINI-BOSS' | 'BOSS'; gold: number; bounty: number; dmg: number; kills: number; crits: number; bestHit: number; timeMs: number; combo: number }
  | { t: 'newBest'; floor: number } // all-time bestFloor rose
  | { t: 'guardianStart'; floor: number; seconds: number }
  | { t: 'guardianFail'; floor: number; embers: number; dealt: number } // dealt: 0..1 of HP removed
  | { t: 'guardianKill'; floor: number }
  | { t: 'boonOffer'; options: BoonId[] }
  | { t: 'boonPick'; id: BoonId }
  | { t: 'abilityStart'; id: AbilityId }
  | { t: 'abilityEnd'; id: AbilityId }
  | { t: 'abilityReady'; id: AbilityId }
  // milestone: crossed a x2 level. auto (added 2026-11-14): one coalesced event per unit per auto-buy pass.
  | { t: 'buy'; unit: UnitId; levels: number; cost: number; milestone: boolean; auto?: boolean }
  | { t: 'unlock'; what: 'crew' | 'ability' | 'reforge'; id: string }
  | { t: 'milestone'; floor: number; embers: number }
  | { t: 'reforge'; sparksGained: number; startFloor: number }
  | { t: 'summit'; id: SummitId; rank: number }
  | { t: 'offline'; seconds: number; gold: number; floorsGained: number }
  // Added 2026-11-13 (slice classes):
  | { t: 'classPick'; id: ClassId }
  | { t: 'dragon'; what: 'egg' | 'hatch' | 'grow'; stage: DragonStage; level: number }
  | { t: 'breath'; amount: number; pet?: string } // the pet's periodic attack (v0.3: any pet; Vesper = the v0.1 dragon)
  // Added 2026-11-14 (v0.2 slice-atlas):
  // An enemy hit the party; hp after the hit. from = the striking enemy's slot (default 0; wave 2 adds groups of enemies,
  // each with its own damage and rhythm, so strikes stay per enemy, never one global enemy DPS). It is sent when the attack
  // RESOLVES, one Guard window (K.guardGood s) after it lands; dmg = damage to the party (crew damage is in crewDmg).
  | { t: 'enemyStrike'; dmg: number; hp: number; maxHp: number; from?: number; kind?: AttackKind; targets?: UnitId[] | 'all'; blocked?: GuardResult; crewDmg?: number }
  // The wind-up: the attack lands in `ms` (the Guard window is centred on the landing). unblockable: Guarding it is a whiff.
  | { t: 'enemyTelegraph'; kind: AttackKind; from?: number; ms: number; targets: UnitId[] | 'all'; unblockable?: boolean;
      /** Guard difficulty; a hard move's twist; for a feint, ms until the fake glint (the real landing is `ms`). */
      guard?: GuardTier; twist?: AttackTwist; feintMs?: number;
      /** v0.3 Guardian scripts (bosses.ts): the move name, its VFX id, a bomb's pulses, the big-banner flag, the palette. */
      move?: string; vfx?: string; pulses?: number; signature?: boolean; palette?: readonly [number, number, number] }
  | { t: 'coach'; id: 'guard'; text: string } // a one-time teaching line
  | { t: 'unitDown'; unit: UnitId; stun?: boolean } // a crew member knocked out (or stunned); the Climber going down is partyDown
  | { t: 'unitUp'; unit: UnitId }
  // A Guard press: armed (inside a window; the result comes with the attack's enemyStrike), whiff (Off-balance), locked (can't).
  | { t: 'guard'; result: 'armed' | 'whiff' | 'locked' }
  | { t: 'partyDown'; fromFloor: number; toFloor: number } // HP reached 0: knocked back; combat pauses for the Downed moment
  | { t: 'partyUp'; floor: number } // the Downed moment ended; the climb continues
  | { t: 'atlasPoint'; floor: number; points: number } // a Sky Atlas pick was earned (points = unspent after it)
  | { t: 'atlasPick'; id: AtlasNodeId }
  // ----- v0.3 (INT-CONTRACT 2026-11-14; INT-CORE emits, INT-BATTLE renders) -----
  /** A Guardian fight starts (its intro card: ≤ 1.5 s, skippable). */
  | { t: 'bossIntro'; slot: number; name: string; title: string; teaser: string }
  /** The Guardian crossed 50% (2) or 25% (3, ENRAGE). */
  | { t: 'bossPhase'; phase: 2 | 3 }
  /** A Guardian's scripted move, paired with (and right before) its enemyTelegraph. palette = '#rrggbb,#rrggbb,#rrggbb'. */
  | { t: 'bossMove'; move: string; name: string; vfx: string; palette: string; signature: boolean }
  /** The Guardian's shield: raised (armour > 0, broken false), chipped by a tap, or broken (armour 0, broken true). */
  | { t: 'shield'; armour: number; broken: boolean }
  /** A round floor's last wave, a Warden or a Keeper is cleared (the CLEAR card). */
  | { t: 'encounterClear'; label: 'ROUND' | 'MINI-BOSS' | 'BOSS' }
  /** A wave appears: its slots (front first; v.enemies has the details). */
  | { t: 'waveSpawn'; wave: number; slots: number[] }
  | { t: 'focus'; slot: number }
  /** The pet's attack (also sent as the v0.2 'breath'). */
  | { t: 'petAttack'; dmg: number }
  /** An active ally's swing on its own rhythm (cosmetic: the damage itself is continuous). target = the foe slot. */
  | { t: 'allyAttack'; ally: string; dmg: number; target: number }
  /** A Guard's outcome: whiff at the press; perfect / good when the attack resolves (INT-BATTLE: au.sfx + guardFx). */
  | { t: 'guardResult'; result: 'perfect' | 'good' | 'whiff' }
  /** Extra INT-CORE events: a charge-up cancelled by taps; mirror facets up (ms). */
  | { t: 'bossMech'; what: 'cancel' | 'mirror'; ms?: number }
  /** The gear and roster layers' own events (quests, trophies, drops; XP, unlocks), for toasts and badges. */
  | { t: 'gear'; e: GearEvent }
  | { t: 'roster'; e: RosterEvent }
  /** A heal the player should SEE (Hunter 85): an ally's song, a healer pet, regen per kill (throttled, <= 3 per second). */
  | { t: 'heal'; src: 'ally' | 'pet' | 'song' | 'regen'; who: string; amount: number; targets: string[] }
  /** A pick opened (the floor-5 partner, the first-Guardian pet) or was made. */
  | { t: 'pick'; id: PickId; what: 'open' | 'made'; option?: string }
  /** Gold spent on a sink (minutes of current income; quests count it). */
  | { t: 'spend'; sink: GoldSink; gold: number }
  // STATS (order 87): attribute points spent (n) or reset (n = points refunded, cost = gold paid).
  | { t: 'attrs'; what: 'alloc' | 'reset'; attr?: AttrId; n: number; cost: number }
  // STATUS (order 124): a party debuff (burn / acid / frozen / weaken) started or ended (v.statuses has its numbers).
  | { t: 'status'; id: string; kind: 'buff' | 'debuff'; on: boolean };

// ---------- Derived view (B2 renders it, B1 draws from it, bots decide from it) ----------
export interface UnitView {
  id: UnitId;
  name: string;
  role: string;
  level: number;
  unlocked: boolean;
  unlockFloor: number;
  /** Levels the current buyMode buys: 1, 10, or max affordable (0 when none is affordable). */
  count: number;
  /** Gold for `count` levels; for 'max' with count 0, the cost of 1 level. */
  cost: number;
  affordable: boolean;
  /** Current tap damage (climber) or DPS (crew), all multipliers applied, no crit. */
  power: number;
  /** Next level that doubles damage. */
  nextMilestone: number;
  /** True for exactly one unlocked unit: the best power gain per gold for 1 level (balance.ts rule). */
  best: boolean;
}

export interface NamedText<Id extends string> { id: Id; name: string; text: string }

export interface GameView {
  floor: number;
  maxFloor: number;
  altitude: number; // metres
  band: string; // sky band name
  /** 0 Meadow Dawn .. 5 Starfield; from floor 60 it keeps rising by 1 per 10 floors (B1 cycles the hue). */
  bandIndex: number;
  isGuardian: boolean;
  /** Non-null on a Guardian floor. tag is our own tier word (e.g. "Warden" / "Keeper"), from balance.ts. */
  guardian: { name: string; tag: string } | null;
  enemyIndex: number;
  enemyHp: number;
  enemyMaxHp: number;
  guardianTimeLeft: number;
  guardianSeconds: number; // full timer incl. boons, for the ring
  farming: boolean;
  gold: number;
  tapDamage: number;
  critChance: number;
  crewDps: number;
  units: UnitView[]; // UNIT_IDS order
  bestBuy: UnitId | null;
  abilities: Record<AbilityId, {
    /** text: built from the live numbers (v0.2: every class, Boon and atlas modifier applied). */
    name: string; text: string; unlocked: boolean; unlockFloor: number;
    ready: boolean; active: number; cooldown: number; cooldownTotal: number;
    // ----- Added 2026-11-14 (v0.2): live values for the hold-to-read info cards -----
    /** Overdrive: tap x; Gold Rush: gold x; Skyfall: the burst as a multiple of crew DPS (over `duration`). */
    mult: number;
    duration: number;
    /** Names of the class, Boons, atlas nodes and set bonuses changing it now. */
    sources: string[];
  }>;
  boons: NamedText<BoonId>[];
  boonOffer: NamedText<BoonId>[] | null;
  canReforge: boolean;
  reforgeFloor: number;
  /** Sparks a Reforge would add right now (0 below reforgeFloor). */
  reforgeSparks: number;
  sparks: number;
  sparkMult: number;
  embers: number;
  summit: Record<SummitId, {
    name: string; text: string; rank: number; maxRank: number; nextCost: number | null; affordable: boolean;
  }>;
  // AUTOBUY (order 90): auto-buy is open from the start, so autoBuyAvailable is always true (kept for the UI's contract).
  autoBuyAvailable: boolean;
  autoBuy: boolean;
  /** AUTOBUY (order 90): the fraction of gold auto-buy never spends: 0 | 0.1 | 0.25 | 0.5. */
  autoReserve: number;
  /** AUTOBUY (order 90): the latest auto pass's biggest buy (most levels); `at` = stats.playSeconds when it happened, so a change
   *  of `at` is the pulse cue. null before the first one. Every unit a pass bought also has its own `buy` event with auto: true. */
  autoBuyLast: { unit: string; levels: number; at: number } | null;
  offlineCapHours: number;
  milestones: { floor: number; reward: string; reached: boolean }[];
  /** Always non-empty, e.g. "Reach floor 20 to unlock Reforge" or "Reforge now: +6 Sparks · next Spark at floor 27";
   *  progress 0..1. */
  nextGoal: string;
  nextGoalProgress: number;
  /** Non-null while farming: names the single best next buy. */
  coach: string | null;
  // ----- Added 2026-11-13 (slice classes) -----
  climberClass: NamedText<ClassId>;
  /** The picker is open: a new game or a Reforge, not yet picked. */
  classPending: boolean;
  /** Every class in CLASS_IDS order, for the picker. */
  classes: NamedText<ClassId>[];
  /** null until the egg is found. */
  dragon: DragonView | null;
  // ----- Added 2026-11-14 (v0.2 slice-atlas). v.boons lists the Boon effects the atlas path grants; v.boonOffer stays null
  // (the atlas replaced the 3-card offer). -----
  combo: ComboView;
  party: PartyView;
  atlas: AtlasView;
  /** AUTOBUY (order 90): what auto-buy is doing, e.g. "Auto: saving for Wren Lv 25 (x2) · 6 s", "Auto: buying",
   *  "Auto: waiting for gold" or "Auto is off". Never null from this build on (the type keeps the old contract). */
  autoBuyHint: string | null;
  /** Guard numbers for the info card: the next attack's windows, every tier's, and the whiff lockout. */
  guard: GuardView;
  // ----- v0.3 (INT-CONTRACT 2026-11-14; INT-CORE fills, INT-BATTLE + INT-UI read) -----
  enemies: EnemyView[];
  encounter: { label: 'ROUND' | 'MINI-BOSS' | 'BOSS'; round: number; rounds: number; wave: number; waves: number };
  boss: null | { name: string; title: string; phase: 1 | 2 | 3; shield: number; signature: string | null; affinity: 'sunborn' | 'moonborn' | 'twilight' | 'none' };
  sky: { phase: SkyPhase; t: number; moon: MoonPhase; nextInMs: number; mods: string[] };
  /** The 2 active allies (one with the Solo keystone). downUntil = seconds until back up (0 = standing). */
  allies: { id: string; name: string; sprite: string; weapon: string; hp: number; maxHp: number; downUntil: number; dps: number }[];
  pet: null | { id: string; /** its nick, else the species name (PETS order 106) */ name: string; sprite: string; tier: 1 | 2 | 3; level: number; buff: string };
  /** R2-UI D23: no hatched pet yet: the egg that hatches first (its battles left), so the HUD and sheets show it instead of nothing. */
  petEgg?: null | { id: string; name: string; hatch: number };
  hero: { level: number; xp: number; xpNext: number; points: number };
  /** STATS (order 87): unspent hero attribute points (the Stats badge). */
  attrPoints: number;
  /** Background set id for the stage + era (stages.ts stageBg); the battle falls back to the band art when it has none. */
  stageBg: string;
  era: number;
  // ----- INT-CORE extras (additive) -----
  /** The stage (stages.ts) and its layer ids. */
  stage: { n: number; name: string; first: number; last: number; bossFloor: number; bossName: string; layers: { far: string; mid: string; near: string } };
  /** Live gear numbers (gear.ts gearModsCached) and the gear score. */
  gear: { score: number; tap: number; crew: number; gold: number; hp: number };
  // ----- v0.3 (Hunter 84-86, coordinator 2026-11-14) -----
  /** A pending choice card, or null. */
  pick: null | { id: PickId; options: { id: string; name: string; role: string; sprite: string; text: string }[] };
  /** Gold price of every sink now ("Cost: X gold"); the Floor Bounty a clear of this floor pays. */
  goldCosts: Record<GoldSink, number>;
  bounty: number;
  /** Seconds left of the floor-clear hold (the CLEARED banner), 0 while fighting; Infinity = the break card waits for NEXT FLOOR
   *  (BREAK, order 109). */
  clearHold: number;
  // STATUS (order 124 + the data half of 123; CONTRACT 123/124): party-wide buffs and debuffs, debuffs first.
  statuses: StatusView[];
  /** BREAK (order 127): the session's CAMP: no foes shown, nothing ticks until FIGHT (startNextFloor). */
  camp: boolean;
}
/** STATUS (CONTRACT 123/124): one entry of v.statuses. msLeft null = no timer (a pet buff, a set bonus). */
export interface StatusView {
  id: string; kind: 'buff' | 'debuff'; name: string;
  icon: 'burn' | 'acid' | 'frozen' | 'weaken' | 'overdrive' | 'goldRush' | 'skyfall' | 'day' | 'night' | 'pet' | 'boon' | 'atlas' | 'shield' | 'heal' | (string & {});
  stacks: number; msLeft: number | null; text: string;
}
export interface GuardView {
  perfectMs: number;
  goodMs: number;
  offBalanceS: number;
  offBalanceTaken: number;
  tiers: Record<GuardTier, { perfectMs: number; goodMs: number; windupMs: [number, number] }>;
  text: string;
}

export interface ComboView {
  /** Taps in the current streak (0 = no combo). */
  chain: number;
  /** Tap damage multiplier now (1..max). */
  mult: number;
  max: number;
  heat: number; // 0..1
  /** Seconds before the combo starts to fade (0 while fading or empty). */
  graceLeft: number;
  // ----- Added 2026-11-14 (info cards) -----
  cap: number;
  /** Seconds it holds after the last tap, then seconds to fade out; decayS = both. */
  graceS: number;
  fadeS: number;
  decayS: number;
  /** Taps from x1 to the cap at a steady rhythm. */
  tapsToCap: number;
  /** A frenzy threshold, if any build adds one (none in v0.2). */
  frenzyAt: number | null;
  text: string;
}
export interface PartyView {
  /** The Climber's HP: 0 = the party is down. */
  hp: number;
  maxHp: number;
  /** Each crew member (CREW_IDS, hired ones): HP, knocked out / stunned, seconds until back. */
  units: { id: CrewId; hp: number; maxHp: number; down: boolean; stun: boolean; downLeft: number }[];
  /** The enemy's next attack: kind, seconds to landing, wind-up length, targets, unblockable; and the Guard state. */
  next: { kind: AttackKind; landIn: number; tele: number; targets: UnitId[] | 'all'; unblockable: boolean; telegraphing: boolean;
    guard: GuardTier; twist: AttackTwist | null; perfect: number; good: number };
  guard: { armed: boolean; offBalance: number; stagger: number };
  venom: number;
  /** The Downed moment is playing (combat paused). */
  down: boolean;
  downLeft: number;
  /** Holding (not climbing past holdFloor) after a down with no taps. */
  holding: boolean;
  holdFloor: number;
  /** Damage and interval of the current enemy's strikes, and seconds to the next one. */
  strike: number;
  strikeEvery: number;
  strikeIn: number;
  /** Share of max HP restored per kill. */
  regen: number;
}
export type AtlasNodeState = 'taken' | 'reachable' | 'locked' | 'passed';
export interface AtlasStat { label: string; before: number; after: number; unit: '' | 'x' | '%' | 's' | 'hp' }
export interface AtlasNodeView {
  id: AtlasNodeId;
  /** null for Jetstream (it belongs to every route). */
  route: AtlasRouteId | null;
  tier: number; // 1..ATLAS_TIERS, Jetstream ATLAS_TIERS + 1
  lane: number; // 0..3 (route order); Jetstream 1.5
  name: string;
  text: string;
  /** A manifest icon id (boon-*, ability-*, gold, embers, sparks) the UI shows, or null for a CSS glyph. */
  icon: string | null;
  capstone: boolean;
  state: AtlasNodeState;
  /** Jetstream ranks taken (others 0/1). */
  rank: number;
  /** Reachable nodes only: every number the pick would change now, computed by the core (exact). */
  preview: AtlasStat[] | null;
}
export interface AtlasRouteView {
  id: AtlasRouteId; name: string; text: string;
  /** A short name for tight chips. */
  short: string;
  /** Nodes of this route on the path, the count for the set bonus, and whether it is active. */
  count: number; need: number; bonus: boolean; bonusText: string;
}
export interface AtlasView {
  points: number;
  /** The node the path ends on ('origin' before the first pick). */
  current: AtlasNodeId | 'origin';
  /** True when points > 0 and a node is reachable. */
  canPick: boolean;
  nodes: AtlasNodeView[]; // ATLAS_NODE_IDS order
  /** Every link of the chart, [from, to]; 'origin' is the start island. */
  edges: [AtlasNodeId | 'origin', AtlasNodeId][];
  routes: AtlasRouteView[];
  /** Floor of the next pick (the next Guardian), for the "next pick" line. */
  nextPickFloor: number;
}

export interface DragonView {
  name: string;
  stage: DragonStage;
  stageName: string;
  /** 0 while an egg. */
  level: number;
  maxLevel: number;
  /** Egg only: kills so far and kills needed to hatch. */
  hatchKills: number;
  hatchNeed: number;
  /** Seconds between breaths, and seconds to the next one. */
  breathEvery: number;
  breathIn: number;
  /** Damage of the next breath if it landed now: power x charge (0 while an egg). */
  breathDamage: number;
  /** A breath's share of the team damage since the last breath, now and after the next growth. */
  power: number;
  nextPower: number | null;
  /** Embers for the next growth; null when an egg or fully grown. */
  nextCost: number | null;
  affordable: boolean;
  /** Plain-English effect line, e.g. "Every 3 s breathes fire for 12% of the damage your team just dealt". */
  text: string;
}

export interface OfflineResult {
  awaySeconds: number; // as given, clamped to >= 0
  seconds: number; // after the cap
  capped: boolean;
  gold: number; // >= 0
  floorsGained: number; // never past bestFloor
  toFloor: number;
}
export interface ElapseResult { events: GameEvent[]; offline: OfflineResult | null }
export type ImportResult = { ok: true; state: GameState } | { ok: false; error: string };
export interface RivalCard { bestFloor: number; sparks: number; playSeconds: number }

// ---------- The engine (slice A: `export const engine: SkyEngine` from src/core/index.ts) ----------
export interface SkyEngine {
  /** floor 1, crew1 at Lv 1 (an idle player earns from t=0), everything else 0, lastSeenMs 0. */
  newGame(seed?: number): GameState;
  /** One fixed step; any dt in (0, 1] is valid. Crew damage, Guardian timer, abilities, auto-buy, retries. */
  tick(s: GameState, dt: number, rng: Rng): GameEvent[];
  /** THE time rule, shared by the live loop, resume, the test hook and the sim:
   *  seconds <= 0 → nothing (a backward clock pays 0); < OFFLINE_MIN_SECONDS → n = floor(seconds/TICK + 1e-9) full
   *  TICK steps, then one tick(seconds - n*TICK) if that remainder is > 1e-9 (so 60 × elapse(1/60) ≡ elapse(1));
   *  otherwise → offlineEarnings + apply, emitting an 'offline' event and returning it in `offline`. */
  elapse(s: GameState, seconds: number, rng: Rng): ElapseResult;
  tap(s: GameState, rng: Rng): GameEvent[];
  /** Buys per s.buyMode. Returns [] when locked or unaffordable. */
  buy(s: GameState, unit: UnitId): GameEvent[];
  useAbility(s: GameState, id: AbilityId): GameEvent[];
  /** Index into s.boonOffer; [] when there is no offer or the index is out of range. */
  pickBoon(s: GameState, index: number): GameEvent[];
  /** While farming: retry the Guardian now. [] otherwise. */
  challenge(s: GameState): GameEvent[];
  /** The timer-expiry path. Throws if not on a Guardian floor. */
  failGuardian(s: GameState): GameEvent[];
  buySummit(s: GameState, id: SummitId): GameEvent[];
  canReforge(s: GameState): boolean;
  /** Resets floor (to the Basecamp start), gold, levels (crew1 back to 1), boons, offer, abilities, farming,
   *  climbBestFloor, embersPaidTo, climbSeconds. Keeps sparks (+ gained), embers, summit, bestFloor, milestones,
   *  totals, settings, autoBuy. [] when !canReforge. */
  reforge(s: GameState): GameEvent[];
  /** Sparks a Reforge would add now. */
  sparksFor(s: GameState): number;
  /** Pure. awaySeconds < 0 counts as 0. */
  offlineEarnings(s: GameState, awaySeconds: number): OfflineResult;
  view(s: GameState): GameView;
  /** `SKY1:${base64(JSON)}:${fnv1a32 hex of the base64 part}`. Pure JS (no crypto.subtle: LAN http is insecure). */
  exportSave(s: GameState): string;
  /** Never throws. Rejects a bad prefix, checksum, JSON, version, unknown id, or a non-finite / > 1e300 number. */
  importSave(code: string): ImportResult;
  rivalCode(s: GameState): string;
  readRivalCode(code: string): RivalCard | null;
  /** 3 significant digits; K, M, B, T, then aa, ab … */
  formatNumber(x: number): string;
  /** Seeded PRNG (mulberry32). */
  rng(seed: number): Rng;
  grant(s: GameState, gold: number): GameEvent[];
  /** Jump to floor n (enemy 0, fresh HP and timer); raises bestFloor/climbBestFloor; farming = false. */
  setFloor(s: GameState, floor: number): GameEvent[];
  // ----- Added 2026-11-13 (slice classes) -----
  /** Free while s.classPending: sets the climb's class and closes the pick. [] otherwise or for an unknown id. */
  pickClass(s: GameState, id: ClassId): GameEvent[];
  /** Spends Embers on the dragon's next growth level. [] when there is no hatched dragon, it is fully grown, or
   *  Embers are short. */
  growDragon(s: GameState): GameEvent[];
  // ----- Added 2026-11-14 (v0.2 slice-atlas) -----
  /** Spends one atlas pick on a reachable node. [] with no points or an unreachable / unknown id. */
  pickAtlas(s: GameState, id: AtlasNodeId): GameEvent[];
  /** Guard at game time `atMs` (stats.playSeconds x 1000 at the press; the UI adds the ms since the last tick). Inside the window
   *  around a landing (PERFECT +-K.guardPerfect s, GOOD +-K.guardGood s) it arms and the attack resolves with the result; outside it,
   *  or against an unblockable attack, it whiffs: Off-balance for K.offBalance s (no Guard, +25% damage taken). */
  guard(s: GameState, atMs: number): GameEvent[];
  /** elapse() with a catch-up budget of `maxTicks` TICK steps; `carry` = seconds still owed (offline gaps never carry). */
  elapseSome(s: GameState, seconds: number, rng: Rng, maxTicks: number): ElapseResult & { carry: number };
  /** The same uint32 seed for every player on a UTC day ('YYYY-MM-DD' or epoch ms). */
  dailySeed(day: string | number): number;
  // ----- v0.3 (INT-CONTRACT) -----
  /** Taps hit this foe slot from now on (a tap on an enemy). [] for a dead or unknown slot. */
  focus(s: GameState, slot: number): GameEvent[];
  /** The active pair (between fights only: refused while a Guardian fight runs). b may be null. */
  setAllies(s: GameState, pair: [CrewId, CrewId | null]): GameEvent[];
  /** The active pet (a hatched, owned pet). */
  setPet(s: GameState, id: PetId): GameEvent[];
  /** PETS (order 106): names an owned pet (1-16 letters, digits, spaces, - or '; blank = back to the species name). */
  renamePet(s: GameState, id: PetId, nick: string): GameEvent[];
  /** Any roster action (swap, ally talents / respec, pet, feed, pet skill, hero tree / respec) with the game's context. */
  rosterAct(s: GameState, a: RosterAction): GameEvent[];
  /** Runs a pure gear reducer on s.gear with the game's context and rng, then applies its results to s: gold rewards (minutes of
   *  current income), gold costs, the roster hooks (summons, forge), and the modifier refresh. Returns its events as {t:'gear'}.
   *  With `sink`, the sink's gold price is charged first and refunded if the reducer refuses (enchant fee, socket, cache level,
   *  gold summon). */
  gearAct(s: GameState, run: (g: GearState, ctx: GearCtx, rng: Rng) => Res<unknown>, rng: Rng, sink?: GoldSink): GameEvent[];
  /** The Sky Clock from HOST time (never Date.now()) and the device IANA zone; a zone change is honoured once per 24 h. */
  setSky(s: GameState, nowMs: number, tz: string): GameEvent[];
  // ----- STATS (order 87) -----
  /** Spends up to n free attribute points on one attribute (hero). [] when none are free or the id is unknown. */
  allocAttr(s: GameState, attr: AttrId, n: number): GameEvent[];
  /** Refunds every spent point; the first reset is free, later ones cost gold (minutes of income). [] when refused. */
  resetAttrs(s: GameState): GameEvent[];
  /** The stat sheet of one unit (computed on demand: open / change, never per frame). */
  sheet(s: GameState, unit: SheetUnit): StatSheet;
  // ----- v0.3 (Hunter 84-86) -----
  /** Resolve a pending pick with one of its option ids. [] when none is pending or the option is unknown. */
  pick(s: GameState, id: PickId, optionId: string): GameEvent[];
  /** The floor-clear hold for the live loop (runtime, not saved): FLOOR_CLEAR_HOLD_MS 1100, 600 with reduce-motion or speed > 1,
   *  0 for catch-up batches (the app sets it around them). */
  setClearHold(ms: number): void;
  /** BREAK (order 109): setClearHold(Infinity) holds every clear on the break card until this call (or until the hold is set
   *  back to finite: catch-up, Auto-continue). Ends a timed hold early too. [] when nothing is waiting. */
  startNextFloor(s: GameState): GameEvent[];
  /** BREAK (order 127): enter / leave the CAMP (runtime, never saved). */
  setCamp(s: GameState, on: boolean): void;
  /** Gold price of a sink now (minutes of current income). */
  goldCost(s: GameState, sink: GoldSink): number;
  /** Atlas reroll for gold: the path clears and its picks return. */
  atlasReroll(s: GameState): GameEvent[];
}

// ---------- Battle seam: B2 (app) hosts, B1 (Phaser + feel) draws ----------
/** B2 owns [data-testid=battle] and its input + DOM HUD. B1 mounts its canvas and a pointer-events:none feel
 *  overlay (floaters, banners, Guardian plate) inside the element B2 hands over. */
export interface BattleHost {
  /** Latest view (B2 recomputes it at most once per frame). */
  view(): GameView;
  audio(): GameState['settings'];
  /** 'title' while the Welcome-back screen is open or before the session's first tap; else 'play'.
   *  B1 picks music from it: title theme, else the band loop or the Guardian theme (crossfade on change). */
  mood(): 'title' | 'play';
}
export interface Battle {
  /** Engine events in order, right after each engine call. Queue them; animate in Phaser's update. */
  consume(events: readonly GameEvent[]): void;
  /** A tap at element-local CSS px, called synchronously inside B2's pointerdown handler (unlock audio here). */
  tapAt(x: number, y: number): void;
  renderer(): 'webgl' | 'canvas';
  /** Added 2026-11-13 (G6 fix): the current backing scale (CSS px -> canvas px). It adapts between 1 and opts.dprCap to
   *  frame time. */
  renderScale(): number;
  /** Asset ids B1 loaded or gave up on (fell back to procedural art / silence). An asset never attempted because
   *  the platform lacks the API (e.g. music with no AudioContext in test WebKit) is in NEITHER list. */
  assets(): { loaded: string[]; failed: string[] };
  destroy(): void;
}
/** Slice B1: `export const mountBattle: MountBattle` from src/battle/index.ts. Draws procedurally at once and
 *  swaps art in as `assets` resolves (B2 resolves EMPTY_MANIFEST if the fetch fails or takes > 2 s). */
export type MountBattle = (
  el: HTMLElement,
  host: BattleHost,
  /** adaptive (added 2026-11-13, default true): false pins the backing scale at min(devicePixelRatio, dprCap). */
  /** gfx (added 2026-11-13 night): live graphics settings (src/core/gfx.ts); absent = staticGfx() defaults. */
  opts: { renderer: 'auto' | 'canvas'; dprCap: number; assets: Promise<AssetManifest>; adaptive?: boolean; gfx?: GfxSource },
) => Battle;

// ---------- Test hook (B2 installs on ?test=1; C drives) ----------
/** ?test=1 installs window.__sky and seeds the game Rng with 1. &paused=1 boots with live ticking paused.
 *  &renderer=canvas forces Phaser.CANVAS. &safe=T,B overrides the safe-area insets (CSS px).
 *  ?perf=1 shows the frame-time overlay (works without test=1). */
export const TEST_PARAMS = { test: 'test', paused: 'paused', renderer: 'renderer', safe: 'safe', perf: 'perf' } as const;
/** Added 2026-11-13 (G4c test-mode note): under ?test=1 the class picker is skipped (CLASS_IDS[0]) unless &picker=1;
 *  &class=<ClassId> skips it with that class. */
export const CLASS_TEST_PARAMS = { picker: 'picker', class: 'class' } as const;
/** Added 2026-11-13 (G6 fix): `&rscale=<1..2>` pins the battle's backing scale (adaptive scaling off). Playwright's Windows
 *  WebKit stops presenting a WebGL canvas after its backing size changes (the GL pixels stay correct), so specs that
 *  review screenshots pin the scale; G6 runs without it to measure the adaptive path. */
export const RENDER_SCALE_PARAM = 'rscale';
/** Added 2026-11-13 night (Hunter: "add testing parameters… things to speed up the test"). Work WITHOUT ?test=1, on the phone:
 *  `?dev=1` shows the hidden dev panel and switches saves to a separate dev slot (real progress is never touched);
 *  `&speed=<1..50>` scales game time; `&floor=<n>` jumps there; `&gold=<n>` / `&embers=<n>` grant once at boot;
 *  `&class=<id>` (CLASS_TEST_PARAMS) picks the class. Any of speed/floor/gold/embers implies dev=1. */
export const DEV_PARAMS = { dev: 'dev', speed: 'speed', floor: 'floor', gold: 'gold', embers: 'embers' } as const;
export const DEV_SPEED_MAX = 50;
/** Added 2026-11-14 (v0.2): under ?test=1 the Sky Atlas opens on its own only with `&atlas=1` (older specs never see it
 *  cover the panel); it can always be opened from the battle status strip. */
export const ATLAS_TEST_PARAM = 'atlas';

export interface SkyTestHook {
  /** Deep copy. */
  state(): GameState;
  view(): GameView;
  /** The last <= 500 events, oldest first. */
  events(): GameEvent[];
  /** engine.elapse-equivalent live stepping: runs TICK steps synchronously (also while paused), feeds events to
   *  the battle + UI, re-renders, saves. */
  step(seconds: number): void;
  /** Stops/starts live ticking. Rendering, taps, buys and resume/offline keep working. */
  pause(paused: boolean): void;
  /** "Phone locked for N s, then unlocked": lastSeenMs -= N*1000, then the real resume path runs at once.
   *  Returns the offline result (null when N < OFFLINE_MIN_SECONDS). */
  advance(seconds: number): OfflineResult | null;
  grant(gold: number): void;
  setFloor(n: number): void;
  /** engine.failGuardian through the app (events, UI, save). Throws if not on a Guardian floor. */
  forceGuardianFail(): void;
  renderer(): 'webgl' | 'canvas' | 'none';
  /** B1's list plus B2's DOM icons; never-attempted assets (platform lacks the API) are in neither list. */
  assets(): { loaded: string[]; failed: string[] };
  // ----- Added 2026-11-13 (slice classes, G4c/G4d) -----
  /** engine.pickClass through the app. */
  pickClass(id: ClassId): void;
  /** Adds Embers (test only), like grant() does for gold. */
  grantEmbers(n: number): void;
  /** engine.growDragon through the app. */
  growDragon(): void;
  /** The battle's current backing scale (battle.renderScale()), 0 with no battle. */
  renderScale(): number;
  // ----- Added 2026-11-14 (v0.2 slice-atlas; installed by the atlas block in app.ts) -----
  /** engine.pickAtlas through the app. */
  pickAtlas?(id: AtlasNodeId): void;
  /** Opens / closes the Sky Atlas sheet; true while it is open. */
  atlasOpen?(open?: boolean): boolean;
  /** engine.guard at game ms `atMs` through the app; with no argument, presses the on-screen Guard button now. */
  guard?(atMs?: number): readonly GameEvent[];
  // ----- v0.3 (INT-CORE; INT-UI installs them in the test hook) -----
  /** engine.setAllies through the app (events, UI, save). The playtest bot rotates the pair with it. */
  setAllies?(pair: [CrewId, CrewId | null]): readonly GameEvent[];
  /** engine.focus through the app. */
  focus?(slot: number): readonly GameEvent[];
}

declare global {
  interface Window { __sky?: SkyTestHook }
}

// ---------- Planted-fault seams (G4.10 / G4b.6) ----------
/** Each seam is ONE line holding one complete statement (or one CSS declaration) that ends with the marker
 *  `FAULT-SEAM:<id>` in a comment. scripts/planted-fault.ts replaces that whole line with `plant`; the build must
 *  still pass and the family's e2e must then FAIL on an assertion. */
export const FAULT_SEAMS = {
  'boot-error': { owner: 'B2', family: '@g4.1', plant: "console.error('planted fault: boot-error');" },
  'gold-award': { owner: 'A', family: '@g4.2', plant: '' }, // the kill-gold addition
  'buy-click': { owner: 'B2', family: '@g4.3', plant: '' }, // the buy button's call into engine.buy
  'fail-drop': { owner: 'A', family: '@g4.4', plant: '' }, // the floor - 1 on a Guardian fail
  'boon-offer': { owner: 'A', family: '@g4.5', plant: '' }, // v0.2: the atlas pick award on a Guardian kill (replaced the Boon offer)
  'reforge-keep': { owner: 'A', family: '@g4.6', plant: '' }, // the sparks += gained on Reforge
  'save-write': { owner: 'B2', family: '@g4.7', plant: '' }, // the localStorage write of the new slot
  'welcome-show': { owner: 'B2', family: '@g4.8', plant: '' }, // opening the Welcome-back screen
  'list-scroll': { owner: 'B2', family: '@g4.9', plant: '' }, // `overflow-y: auto` on the unit list
} as const;
export type FaultSeamId = keyof typeof FAULT_SEAMS;
