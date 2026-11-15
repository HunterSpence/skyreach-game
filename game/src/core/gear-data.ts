/**
 * Gear + live-ops layer (v0.2 slice-gear): every type and every number. Design: docs/design/2026-11-14-gear-and-liveops.md.
 * Pure data. Reducers: gear.ts, gems.ts, enchant.ts, gacha.ts, daily.ts, achievements.ts, forge.ts; stages in stages.ts.
 * Rule: no import of engine.ts / balance.ts / codec.ts (wave 2 makes the engine import gear; a back import would cycle).
 */

// ---------- Ids ----------
/** 0 Common .. 4 Legendary drop; 5 Celestial is craft-only (the Forge): never from summons, caches or enemies. */
export type Rarity = 0 | 1 | 2 | 3 | 4 | 5;
export const RARITIES: readonly Rarity[] = [0, 1, 2, 3, 4, 5];
export const DROP_RARITIES: readonly Rarity[] = [0, 1, 2, 3, 4];
export const CELESTIAL: Rarity = 5;
export type SlotKind = 'weapon' | 'helm' | 'armor' | 'boots' | 'ring' | 'necklace' | 'relic';
export const SLOT_KINDS: readonly SlotKind[] = ['weapon', 'helm', 'armor', 'boots', 'ring', 'necklace', 'relic'];
export type SlotId = 'weapon' | 'helm' | 'armor' | 'boots' | 'ring1' | 'ring2' | 'necklace' | 'relic';
export const SLOT_IDS: readonly SlotId[] = ['weapon', 'helm', 'armor', 'boots', 'ring1', 'ring2', 'necklace', 'relic'];
export const kindOfSlot = (s: SlotId): SlotKind => (s === 'ring1' || s === 'ring2' ? 'ring' : s);

export type StatId =
  | 'tap' | 'crew' | 'critChance' | 'critDmg' | 'comboTime' | 'comboCap' | 'hp' | 'regen' | 'dr' | 'gold' | 'cdr'
  | 'abilityPower' | 'dragon' | 'offline' | 'guardianTime';
export const STAT_IDS: readonly StatId[] = [
  'tap', 'crew', 'critChance', 'critDmg', 'comboTime', 'comboCap', 'hp', 'regen', 'dr', 'gold', 'cdr', 'abilityPower',
  'dragon', 'offline', 'guardianTime',
];
export type SetId = 'tempest' | 'hearthguard' | 'wyrmfire' | 'gilded'; // = the Sky Atlas route ids (atlas owns the routes)
export const SET_IDS: readonly SetId[] = ['tempest', 'hearthguard', 'wyrmfire', 'gilded'];
export type LegendUniqueId =
  | 'thunderclap' | 'twinfang' | 'farsight' | 'embermantle' | 'galestriders' | 'gildgrasp' | 'stormecho' | 'wyrmheart'
  | 'hearthward' | 'sunsand';
export type CelestialId = 'skysunder' | 'emberward' | 'vesperfang' | 'dawnwake' | 'polaris' | 'eventide';
export type UniqueId = LegendUniqueId | CelestialId;
/** Legendary uniques: the only uniques that drop. */
export const LEGEND_UNIQUE_IDS: readonly LegendUniqueId[] = [
  'thunderclap', 'twinfang', 'farsight', 'embermantle', 'galestriders', 'gildgrasp', 'stormecho', 'wyrmheart', 'hearthward',
  'sunsand',
];
export const CELESTIAL_IDS: readonly CelestialId[] = ['skysunder', 'emberward', 'vesperfang', 'dawnwake', 'polaris', 'eventide'];
export const UNIQUE_IDS: readonly UniqueId[] = [...LEGEND_UNIQUE_IDS, ...CELESTIAL_IDS];
export type GemType = 'ruby' | 'sapphire' | 'topaz' | 'emerald' | 'amethyst' | 'diamond';
export const GEM_TYPES: readonly GemType[] = ['ruby', 'sapphire', 'topaz', 'emerald', 'amethyst', 'diamond'];
export const GEM_TIERS = 8;
export type CacheGrade = 'drift' | 'gale' | 'zenith';
export const CACHE_GRADES: readonly CacheGrade[] = ['drift', 'gale', 'zenith'];
export type BannerId = 'standard' | 'featured';
export type Currency = 'skyglass' | 'glimmer' | 'starsilver' | 'skyhearts' | 'keys' | 'sigils';
export const CURRENCIES: readonly Currency[] = ['skyglass', 'glimmer', 'starsilver', 'skyhearts', 'keys', 'sigils'];
export type MaterialId =
  | 'meadowShard' | 'meadowBar' | 'cloudShard' | 'cloudBolt' | 'stormShard' | 'stormIngot' | 'auroraShard' | 'auroraPrism'
  | 'orbitShard' | 'orbitPlate' | 'starShard' | 'starCore' | 'cometShard' | 'cometHeart' | 'crownShard' | 'crownSigil';
export type TrophyTier = 0 | 1 | 2 | 3; // Bronze, Silver, Gold, Platinum

// ---------- State (plain JSON; the optional `gear` field of the save body) ----------
export interface Line { stat: StatId; roll: number } // roll in [0, 1], 3 decimals; the value is always recomputed
export interface Item {
  id: number;
  base: string; // BASES key (uniques and Celestials use their own id as the base)
  rarity: Rarity;
  ilvl: number;
  main: Line;
  subs: Line[];
  set: SetId | null;
  unique: UniqueId | null;
  plus: number; // enchant level
  fails: number; // enchant failures since the last success (the pity)
  reshapes: number;
  /** Glimmer and Starsilver spent on it (salvage refunds a share; a rebind moves it). */
  spent: { glimmer: number; starsilver: number };
  /** Socketed gems ([type, tier]) or null for an empty socket. Length = sockets of the rarity (+1 if opened). */
  sockets: ([GemType, number] | null)[];
  extraSocket: boolean;
  locked: boolean;
  /** Not yet seen in the inventory (the UI's "new" dot). */
  fresh: boolean;
}
export interface PityState { pulls: number; sinceEpic: number; sinceLegend: number; guaranteed: boolean }
export interface QuestState { id: string; target: number; progress: number; claimed: boolean }
export interface GearState {
  v: 1;
  /** Seed of the per-day quest draw (set once at creation). */
  seed: number;
  nextId: number;
  items: Item[];
  equipped: Record<SlotId, number | null>;
  wallet: Record<Currency, number>;
  caches: Record<CacheGrade, number>;
  /** Cache level 1..CACHE_LEVEL_MAX: raises the rarity odds of every cache. */
  cacheLevel: number;
  /** gems[type][tier - 1] = count. */
  gems: Record<GemType, number[]>;
  /** Bit (tier - 1) set = that type and tier was ever obtained. */
  codex: Record<GemType, number>;
  mats: Record<MaterialId, number>;
  pity: Record<BannerId, PityState>;
  daily: {
    day: number; quests: QuestState[]; bonus: boolean; freePull: boolean;
    week: number; weekly: QuestState[]; weeklyBonus: boolean;
  };
  login: { claimed: number; lastDay: number; streak: number; bestStreak: number };
  /** Trusted-time high-water mark (epoch ms). */
  clock: { hw: number };
  /** Per-day drop counters (anti-farm caps). */
  drops: { day: number; caches: number; gems: number; mats: number };
  /** Stages whose boss / elite was beaten at least once (ascending). */
  stageFirsts: number[];
  eliteFirsts: number[];
  trader: { week: number; bought: Record<string, number> };
  metrics: Record<string, number>;
  /** Trophy id -> 1 unlocked (claimable) or 2 claimed. */
  trophies: Record<string, 1 | 2>;
  title: string | null;
  color: string | null;
  autoSalvage: -1 | 0 | 1; // auto-salvage new non-set items at or below this rarity (-1 off)
  welcomed: boolean;
}

// ---------- Inputs and outputs ----------
/** One game happening, mapped by wave 2 from GameEvent (design §8). */
export type LiveEvent =
  | { t: 'tap'; n: number }
  | { t: 'kill'; n: number }
  | { t: 'eliteKill'; floor: number }
  | { t: 'guardianKill'; floor: number }
  | { t: 'guardianFail' }
  | { t: 'floor'; floor: number }
  | { t: 'ability' }
  | { t: 'combo'; chain: number }
  | { t: 'breath'; n: number }
  | { t: 'reforge' }
  | { t: 'atlasCapstone' }
  | { t: 'partyDown' }
  | { t: 'play'; seconds: number }
  | { t: 'clanJoin' };
/** What the reducers need from the game. gold/goldPerMin only for the Forge (gold prices are minutes of income). */
export interface GearCtx { bestFloor: number; dragon?: boolean; abilities?: boolean; gold?: number; goldPerMin?: number }
export type Reward =
  | { t: 'gold'; minutes: number }
  | { t: 'cur'; cur: Currency; n: number }
  | { t: 'cache'; grade: CacheGrade; n: number }
  | { t: 'gem'; gem: GemType | 'any'; tier: number; n: number }
  | { t: 'item'; rarity: Rarity; set?: SetId | 'featured'; unique?: boolean };
export type GearEvent =
  | { t: 'item'; id: number; rarity: Rarity; src: string }
  | { t: 'salvage'; ids: number[]; glimmer: number; starsilver: number; auto?: 'cap' | 'setting' | 'dupe' }
  | { t: 'cur'; cur: Currency; n: number } // + gained, - spent
  | { t: 'gold'; minutes: number }
  | { t: 'cache'; grade: CacheGrade; n: number } // + dropped, - opened
  | { t: 'gem'; gem: GemType; tier: number; n: number; src: string; first: boolean }
  | { t: 'mat'; mat: MaterialId; n: number; src: string }
  | { t: 'enchant'; id: number; ok: boolean; plus: number; chance: number; ward: boolean }
  | { t: 'rebind'; from: number; to: number; plus: number }
  | { t: 'reshape'; id: number; index: number; from: StatId; to: StatId }
  | { t: 'socket'; id: number; index: number; gem: GemType | null; tier: number }
  | { t: 'equip'; slot: SlotId; id: number | null }
  | { t: 'quest'; kind: 'daily' | 'weekly'; index: number; what: 'done' | 'claim' | 'auto' }
  | { t: 'bonus'; kind: 'daily' | 'weekly' }
  | { t: 'reset'; kind: 'daily' | 'weekly'; day: number }
  | { t: 'login'; day: number; streak: number; monthFirst: boolean }
  | { t: 'trophy'; id: string; what: 'unlock' | 'claim' }
  | { t: 'stageFirst'; stage: number; skyhearts: number }
  | { t: 'eliteFirst'; stage: number }
  | { t: 'cacheLevel'; level: number }
  | { t: 'trade'; id: string }
  | { t: 'forge'; recipe: string; id: number }
  | { t: 'welcome' };
/** Every reducer returns one. gold = minutes of income granted (wave 2 converts); goldCost = gold to take (Forge only). */
export interface Res<T = undefined> { ok: boolean; events: GearEvent[]; gold?: number; goldCost?: number; error?: string; value?: T }

/** What wave 2 multiplies into the engine (design §3.5). Neutral: multipliers 1, additions 0, procs []. */
export interface GearMods {
  tap: number; crew: number; gold: number; offlineGold: number; hp: number; abilityPower: number; dragon: number;
  /** Dragon breath interval multiplier (< 1 = more often). */
  breathEvery: number;
  /** Ability cooldown multiplier (>= 1 - CAPS.cdr). */
  cooldown: number;
  critChance: number; critMult: number; comboTime: number; comboCap: number; regen: number; damageReduction: number;
  guardianTime: number; goldRushTime: number;
  procs: GearProc[];
}
/** Effects that need engine code: wave 2 implements one `switch` over t. Each t appears at most once (critCdr sums). */
export type GearProc =
  | { t: 'lightning'; every: number; mult: number }
  | { t: 'echoTap'; every: number }
  | { t: 'guardianCrit'; mult: number }
  | { t: 'lastStand'; below: number; dr: number; seconds: number; every: number }
  | { t: 'comboHold'; fade: number }
  | { t: 'bounty'; chance: number; mult: number }
  | { t: 'critCdr'; seconds: number }
  | { t: 'breathCrit'; critBonus: number }
  | { t: 'firstBlock'; strikes: number }
  | { t: 'guardianOverdrive'; seconds: number }
  // Celestial signatures (all reward active play: taps, combo, bosses)
  | { t: 'chainStorm'; every: number; fast: number; comboAt: number; mult: number }
  | { t: 'tapHeal'; share: number; fullHpTap: number }
  | { t: 'breathCharge'; tapCharge: number; comboAt: number; breathMult: number }
  | { t: 'comboGold'; comboAt: number; gold: number; guardianTapGold: number }
  | { t: 'guardianCritTime'; seconds: number; cap: number; tapPerCrit: number; tapCap: number }
  | { t: 'killStack'; comboAt: number; perKill: number; cap: number };
export const NEUTRAL_GEAR_MODS: Readonly<GearMods> = Object.freeze({
  tap: 1, crew: 1, gold: 1, offlineGold: 1, hp: 1, abilityPower: 1, dragon: 1, breathEvery: 1, cooldown: 1,
  critChance: 0, critMult: 0, comboTime: 0, comboCap: 0, regen: 0, damageReduction: 0, guardianTime: 0, goldRushTime: 0,
  procs: [] as GearProc[],
});

// ---------- Rarity (Hunter 2026-11-14: five drop classes with the conventional colours; tokens used by every screen) ----------
export const PANEL_BG = '#141a2e';
/** color = name text, frame and beam; dark = item tile fill; glow = box-shadow on dark panels; edge = Celestial's gold rim. */
export const RARITY = [
  { name: 'Common', color: '#b8bec9', dark: '#262a33', glow: 'rgba(184,190,201,0.35)', edge: null, mult: 1, subs: 1, sockets: 0, cap: 5, costMult: 0.5, salvage: [5, 0] },
  { name: 'Uncommon', color: '#4fd06a', dark: '#12301b', glow: 'rgba(79,208,106,0.45)', edge: null, mult: 1.3, subs: 2, sockets: 1, cap: 10, costMult: 0.75, salvage: [12, 0] },
  { name: 'Rare', color: '#4aa3ff', dark: '#0f2742', glow: 'rgba(74,163,255,0.5)', edge: null, mult: 1.7, subs: 3, sockets: 1, cap: 15, costMult: 1, salvage: [30, 1] },
  { name: 'Epic', color: '#b36bff', dark: '#2a1745', glow: 'rgba(179,107,255,0.55)', edge: null, mult: 2.2, subs: 4, sockets: 2, cap: 15, costMult: 1.5, salvage: [80, 4] },
  { name: 'Legendary', color: '#ffa53a', dark: '#3d2408', glow: 'rgba(255,165,58,0.6)', edge: null, mult: 2.8, subs: 4, sockets: 3, cap: 15, costMult: 2, salvage: [200, 10] },
  { name: 'Celestial', color: '#8ff7ff', dark: '#0b2b30', glow: 'rgba(143,247,255,0.6)', edge: '#ffe9a8', mult: 3.6, subs: 4, sockets: 3, cap: 20, costMult: 3, salvage: [400, 25] },
] as const;
/** Chance that a dropped item of this rarity is a set piece (featured banner: FEATURED_SET_RATE). */
export const SET_CHANCE = [0, 0, 0.25, 0.4, 0.5, 0] as const;
/** Chance that a dropped Legendary carries a unique (the old Mythic top end, rarer inside the tier). */
export const UNIQUE_CHANCE = 0.3;
export const MAX_ILVL = 400;
/** x1 at item level 1, x1.41 at 80, x1.77 at 220, approaching x2 (tuned with sim/gear-econ.ts against the design §9.2 budget). */
export const ilvlMult = (ilvl: number): number => 1 + (1 - Math.exp(-(Math.min(Math.max(ilvl, 1), MAX_ILVL) - 1) / 150));
export const ilvlFor = (bestFloor: number): number => Math.min(MAX_ILVL, Math.max(1, Math.floor(bestFloor) || 1));
export const INVENTORY_CAP = 150;
export const CURRENCY_CAP = 1e9;

// ---------- Stats (ranges are our own: no public data exists; justified in design §3.3) ----------
/** unit: pct = %, pts = % points, x = "+0.25x", s = seconds. scales = item level scales it. weight = substat draw weight. */
export const STAT: Record<StatId, { name: string; unit: 'pct' | 'pts' | 'x' | 's'; main: [number, number]; sub: [number, number]; scales: boolean; weight: number }> = {
  tap: { name: 'Tap damage', unit: 'pct', main: [0.04, 0.06], sub: [0.015, 0.025], scales: true, weight: 10 },
  crew: { name: 'Crew damage', unit: 'pct', main: [0.02, 0.03], sub: [0.008, 0.012], scales: true, weight: 4 },
  critChance: { name: 'Crit chance', unit: 'pts', main: [0.01, 0.015], sub: [0.004, 0.006], scales: false, weight: 8 },
  critDmg: { name: 'Crit damage', unit: 'x', main: [0.1, 0.15], sub: [0.04, 0.06], scales: false, weight: 8 },
  comboTime: { name: 'Combo time', unit: 's', main: [0.3, 0.5], sub: [0.1, 0.2], scales: false, weight: 5 },
  comboCap: { name: 'Combo cap', unit: 'x', main: [0.1, 0.2], sub: [0.04, 0.08], scales: false, weight: 4 },
  hp: { name: 'Party HP', unit: 'pct', main: [0.06, 0.09], sub: [0.02, 0.035], scales: true, weight: 8 },
  regen: { name: 'Regen per kill', unit: 'pct', main: [0.01, 0.015], sub: [0.004, 0.006], scales: false, weight: 5 },
  dr: { name: 'Damage reduction', unit: 'pct', main: [0.02, 0.03], sub: [0.008, 0.012], scales: false, weight: 5 },
  gold: { name: 'Gold', unit: 'pct', main: [0.04, 0.06], sub: [0.015, 0.025], scales: true, weight: 8 },
  cdr: { name: 'Ability cooldown', unit: 'pct', main: [0.02, 0.035], sub: [0.008, 0.012], scales: false, weight: 5 },
  abilityPower: { name: 'Ability power', unit: 'pct', main: [0.04, 0.06], sub: [0.015, 0.025], scales: true, weight: 6 },
  dragon: { name: 'Dragon power', unit: 'pct', main: [0.04, 0.06], sub: [0.015, 0.025], scales: true, weight: 5 },
  offline: { name: 'Offline gold', unit: 'pct', main: [0.08, 0.12], sub: [0.03, 0.05], scales: true, weight: 4 },
  guardianTime: { name: 'Guardian timer', unit: 's', main: [1, 1.5], sub: [0.3, 0.5], scales: false, weight: 4 },
};
/** Enchant growth per level: value x (1 + ENCH_GROWTH[role] x plus). */
export const ENCH_GROWTH = { main: 0.1, sub: 0.05 } as const;
/** Caps on the summed stats in GearMods (crew: the multiplier's maximum, so gear cannot carry an idle player). */
export const CAPS = { crew: 1.35, dragon: 1.6, critChance: 0.25, critDmg: 2, comboTime: 3, comboCap: 2, regen: 0.08, dr: 0.5, cdr: 0.3, guardianTime: 12 } as const;
export const MAIN_POOL: Record<SlotKind, readonly StatId[]> = {
  weapon: ['tap'], helm: ['critDmg', 'hp'], armor: ['hp', 'dr'], boots: ['comboTime', 'cdr'], ring: ['critChance', 'gold', 'crew'],
  necklace: ['abilityPower', 'dragon', 'regen'], relic: ['guardianTime', 'offline', 'comboCap'],
};

// ---------- Bases (looks), sets, uniques, Celestials ----------
export const BASES: Record<string, { kind: SlotKind; name: string }> = {
  stormglassEdge: { kind: 'weapon', name: 'Stormglass Edge' }, emberFang: { kind: 'weapon', name: 'Ember Fang' },
  cirrusSpike: { kind: 'weapon', name: 'Cirrus Spike' }, duskwireHook: { kind: 'weapon', name: 'Duskwire Hook' },
  aviatorCowl: { kind: 'helm', name: 'Aviator Cowl' }, gullcrestHelm: { kind: 'helm', name: 'Gullcrest Helm' },
  starveilCirclet: { kind: 'helm', name: 'Starveil Circlet' },
  galeCuirass: { kind: 'armor', name: 'Gale Cuirass' }, ropewovenVest: { kind: 'armor', name: 'Ropewoven Vest' },
  auroraPlate: { kind: 'armor', name: 'Aurora Plate' },
  cloudstepBoots: { kind: 'boots', name: 'Cloudstep Boots' }, cragGrips: { kind: 'boots', name: 'Crag Grips' },
  zephyrGreaves: { kind: 'boots', name: 'Zephyr Greaves' },
  driftBand: { kind: 'ring', name: 'Drift Band' }, sunwheelRing: { kind: 'ring', name: 'Sunwheel Ring' },
  cometLoop: { kind: 'ring', name: 'Comet Loop' }, thornglassSignet: { kind: 'ring', name: 'Thornglass Signet' },
  featherTorc: { kind: 'necklace', name: 'Feather Torc' }, lanternLocket: { kind: 'necklace', name: 'Lantern Locket' },
  starfallChain: { kind: 'necklace', name: 'Starfall Chain' },
  brassCompass: { kind: 'relic', name: 'Brass Compass' }, orreryShard: { kind: 'relic', name: 'Orrery Shard' },
  windBell: { kind: 'relic', name: 'Wind Bell' },
};
export const BASE_IDS: readonly string[] = Object.keys(BASES);
export type ModPatch = Partial<Omit<GearMods, 'procs'>>;
/** Set bonuses: additions to the summed stats (multipliers as their +share, e.g. hp 0.25 = +25 %; breathEvery -0.2 = 20 % sooner). */
export const SETS: Record<SetId, { name: string; color: string; two: { text: string; add: ModPatch }; four: { text: string; add: ModPatch; proc?: GearProc } }> = {
  tempest: { name: 'Tempest', color: '#8f7bff',
    two: { text: '+3% crit chance', add: { critChance: 0.03 } },
    four: { text: 'Each crit cuts ability cooldowns by 0.25 s; ability power +25%', add: { abilityPower: 0.25 }, proc: { t: 'critCdr', seconds: 0.25 } } },
  hearthguard: { name: 'Hearthguard', color: '#ff8a5c',
    two: { text: 'Party HP +20%', add: { hp: 0.2 } },
    four: { text: 'Damage reduction +12%; regen +2% per kill', add: { damageReduction: 0.12, regen: 0.02 } } },
  wyrmfire: { name: 'Wyrmfire', color: '#ff5d6c',
    two: { text: 'Dragon power +20%', add: { dragon: 0.2 } },
    four: { text: 'Vesper breathes 20% more often; dragon power +20%', add: { dragon: 0.2, breathEvery: -0.2 } } },
  gilded: { name: 'Gilded Winds', color: '#ffd45c',
    two: { text: 'Gold +10%', add: { gold: 0.1 } },
    four: { text: 'Offline gold +40%; Gold Rush +5 s', add: { offlineGold: 0.4, goldRushTime: 5 } } },
};
/** Uniques. procs = [below +10, from +10, at the rarity's cap] (effects upgrade at enchant breakpoints). Celestials carry
 *  fixed, maxed substats (`subs`, roll 1). */
export const UNIQUES: Record<UniqueId, { name: string; kind: SlotKind; main: StatId; text: string; procs: readonly [GearProc, GearProc, GearProc]; subs?: readonly StatId[]; set?: SetId }> = {
  thunderclap: { name: 'Thunderclap Charm', kind: 'weapon', main: 'tap', text: 'Every {every}th tap calls lightning for {mult}x tap damage',
    procs: [{ t: 'lightning', every: 50, mult: 30 }, { t: 'lightning', every: 45, mult: 35 }, { t: 'lightning', every: 40, mult: 40 }] },
  twinfang: { name: 'Twinfang Charm', kind: 'weapon', main: 'tap', text: 'Every {every}th tap strikes twice',
    procs: [{ t: 'echoTap', every: 8 }, { t: 'echoTap', every: 7 }, { t: 'echoTap', every: 6 }] },
  farsight: { name: 'Farsight Crown', kind: 'helm', main: 'critDmg', text: 'Crits on Guardians hit x{mult}',
    procs: [{ t: 'guardianCrit', mult: 2 }, { t: 'guardianCrit', mult: 2.25 }, { t: 'guardianCrit', mult: 2.5 }] },
  embermantle: { name: 'Embermantle', kind: 'armor', main: 'hp', text: 'Under 30% HP: -{dr} damage taken for {seconds} s (once per 30 s)',
    procs: [{ t: 'lastStand', below: 0.3, dr: 0.5, seconds: 5, every: 30 }, { t: 'lastStand', below: 0.3, dr: 0.55, seconds: 6, every: 30 }, { t: 'lastStand', below: 0.3, dr: 0.6, seconds: 7, every: 30 }] },
  galestriders: { name: 'Galestriders', kind: 'boots', main: 'comboTime', text: 'Your combo fades {fade} as fast',
    procs: [{ t: 'comboHold', fade: 0.5 }, { t: 'comboHold', fade: 0.4 }, { t: 'comboHold', fade: 0.3 }] },
  gildgrasp: { name: 'Gildgrasp Loop', kind: 'ring', main: 'gold', text: 'Kills have a {chance} chance to pay x{mult} gold',
    procs: [{ t: 'bounty', chance: 0.04, mult: 10 }, { t: 'bounty', chance: 0.05, mult: 10 }, { t: 'bounty', chance: 0.06, mult: 10 }] },
  stormecho: { name: 'Echo of the Storm', kind: 'ring', main: 'critChance', text: 'Each crit cuts ability cooldowns by {seconds} s',
    procs: [{ t: 'critCdr', seconds: 0.5 }, { t: 'critCdr', seconds: 0.6 }, { t: 'critCdr', seconds: 0.75 }] },
  wyrmheart: { name: 'Wyrmheart Locket', kind: 'necklace', main: 'dragon', text: "Vesper's breath can crit (+{critBonus}x crit damage)",
    procs: [{ t: 'breathCrit', critBonus: 0 }, { t: 'breathCrit', critBonus: 1 }, { t: 'breathCrit', critBonus: 2 }] },
  hearthward: { name: 'Hearthward Pendant', kind: 'necklace', main: 'regen', text: 'Blocks the first {strikes} enemy strike(s) on every floor',
    procs: [{ t: 'firstBlock', strikes: 1 }, { t: 'firstBlock', strikes: 1 }, { t: 'firstBlock', strikes: 2 }] },
  sunsand: { name: 'Sunsand Hourglass', kind: 'relic', main: 'guardianTime', text: 'Each Guardian fight starts with {seconds} s of Overdrive',
    procs: [{ t: 'guardianOverdrive', seconds: 5 }, { t: 'guardianOverdrive', seconds: 6 }, { t: 'guardianOverdrive', seconds: 8 }] },
  // Celestial weapons (craft-only, design §5b). Signature effects reward taps, the combo and boss fights.
  skysunder: { name: 'Skysunder', kind: 'weapon', main: 'tap', set: 'tempest', subs: ['critChance', 'critDmg', 'comboCap', 'cdr'],
    text: 'Every {every}th tap calls a chain storm for {mult}x tap damage; every {fast}th while your combo is {comboAt}+',
    procs: [{ t: 'chainStorm', every: 25, fast: 15, comboAt: 50, mult: 40 }, { t: 'chainStorm', every: 25, fast: 14, comboAt: 50, mult: 55 }, { t: 'chainStorm', every: 22, fast: 12, comboAt: 50, mult: 75 }] },
  emberward: { name: 'Emberward Blade', kind: 'weapon', main: 'tap', set: 'hearthguard', subs: ['hp', 'dr', 'regen', 'critDmg'],
    text: 'Each tap heals {share} of max HP; at full HP taps deal +{fullHpTap}',
    procs: [{ t: 'tapHeal', share: 0.002, fullHpTap: 0.5 }, { t: 'tapHeal', share: 0.003, fullHpTap: 0.75 }, { t: 'tapHeal', share: 0.004, fullHpTap: 1 }] },
  vesperfang: { name: 'Vesperfang', kind: 'weapon', main: 'tap', set: 'wyrmfire', subs: ['dragon', 'critDmg', 'comboTime', 'critChance'],
    text: 'Taps charge Vesper {tapCharge}x as fast; a breath during a {comboAt}+ combo hits x{breathMult}',
    procs: [{ t: 'breathCharge', tapCharge: 2, comboAt: 30, breathMult: 2 }, { t: 'breathCharge', tapCharge: 2.5, comboAt: 30, breathMult: 2.5 }, { t: 'breathCharge', tapCharge: 3, comboAt: 30, breathMult: 3 }] },
  dawnwake: { name: 'Dawnwake Scepter', kind: 'weapon', main: 'tap', set: 'gilded', subs: ['gold', 'comboTime', 'abilityPower', 'critChance'],
    text: 'Kills during a {comboAt}+ combo pay +{gold} gold; a Guardian finished by a tap pays x{guardianTapGold}',
    procs: [{ t: 'comboGold', comboAt: 20, gold: 1, guardianTapGold: 3 }, { t: 'comboGold', comboAt: 20, gold: 1.5, guardianTapGold: 4 }, { t: 'comboGold', comboAt: 20, gold: 2, guardianTapGold: 5 }] },
  polaris: { name: 'Polaris Lance', kind: 'weapon', main: 'tap', subs: ['critChance', 'critDmg', 'guardianTime', 'abilityPower'],
    text: 'In Guardian fights each crit adds {seconds} s to the timer (up to +{cap} s) and +{tapPerCrit} tap damage (up to +{tapCap})',
    procs: [{ t: 'guardianCritTime', seconds: 0.5, cap: 10, tapPerCrit: 0.02, tapCap: 0.6 }, { t: 'guardianCritTime', seconds: 0.6, cap: 12, tapPerCrit: 0.025, tapCap: 0.8 }, { t: 'guardianCritTime', seconds: 0.75, cap: 15, tapPerCrit: 0.03, tapCap: 1 }] },
  eventide: { name: 'Eventide Scythe', kind: 'weapon', main: 'tap', subs: ['comboCap', 'comboTime', 'critChance', 'critDmg'],
    text: 'While your combo is {comboAt}+, each kill adds +{perKill} tap damage until it breaks (up to +{cap})',
    procs: [{ t: 'killStack', comboAt: 40, perKill: 0.01, cap: 0.6 }, { t: 'killStack', comboAt: 40, perKill: 0.015, cap: 0.8 }, { t: 'killStack', comboAt: 40, perKill: 0.02, cap: 1 }] },
};
/** Points per unit of each stat for the "Power" score shown in the UI (a Common ilvl-1 main is about 10). */
export const SCORE_PER: Record<StatId, number> = Object.fromEntries(
  STAT_IDS.map((s) => [s, 10 / ((STAT[s].main[0] + STAT[s].main[1]) / 2)]),
) as Record<StatId, number>;
export const SCORE_SET_PIECE = 15;
export const SCORE_UNIQUE = [0, 0, 0, 0, 60, 150] as const; // by rarity

// ---------- Gems (sources: bosses and elites only; design §4) ----------
export const GEM: Record<GemType, { name: string; color: string; adds: Partial<Record<StatId, number>> }> = {
  ruby: { name: 'Ruby', color: '#ff4d6a', adds: { tap: 0.015 } },
  sapphire: { name: 'Sapphire', color: '#4d7cff', adds: { crew: 0.006 } },
  topaz: { name: 'Topaz', color: '#ffc23d', adds: { gold: 0.015 } },
  emerald: { name: 'Emerald', color: '#3ddc84', adds: { hp: 0.03 } },
  amethyst: { name: 'Amethyst', color: '#b06bff', adds: { critDmg: 0.06 } },
  diamond: { name: 'Diamond', color: '#e8f4ff', adds: { tap: 0.006, crew: 0.003, gold: 0.006, hp: 0.012 } },
};
export const GEM_GROWTH = 1.5;
/** Gems a slot kind accepts (Diamond fits everywhere). Socketing and unsocketing are free (research L2: free swaps). */
export const SOCKET_TYPES: Record<SlotKind, readonly GemType[]> = {
  weapon: ['ruby', 'amethyst', 'diamond'], helm: ['amethyst', 'emerald', 'diamond'], armor: ['emerald', 'sapphire', 'diamond'],
  boots: ['ruby', 'sapphire', 'diamond'], ring: ['ruby', 'topaz', 'amethyst', 'diamond'],
  necklace: ['sapphire', 'topaz', 'emerald', 'diamond'], relic: GEM_TYPES,
};
export const GEM_CRAFT_IN = 3;
export const gemCraftCost = (fromTier: number): number => 10 * 2 ** (fromTier - 1);
export const EXTRA_SOCKET_SKYHEARTS = 5;
/** Boss/elite gem drop chance by kind; stage bosses also roll a second gem. Daily cap on gem drops. */
export const GEM_DROP = { warden: 0.2, keeper: 0.35, stageBoss: 1, stageBossSecond: 0.35, elite: 0.25, dailyCap: 40 } as const;
/** By stage (index 0 = stage 1; the last row repeats): unlocked gem types and tier weights (index 0 = T1). */
export const GEM_STAGE: { types: readonly GemType[]; tiers: readonly number[] }[] = [
  { types: ['ruby', 'emerald'], tiers: [100] },
  { types: ['ruby', 'emerald', 'topaz'], tiers: [80, 20] },
  { types: ['ruby', 'emerald', 'topaz', 'sapphire'], tiers: [60, 35, 5] },
  { types: ['ruby', 'emerald', 'topaz', 'sapphire', 'amethyst'], tiers: [45, 40, 15] },
  { types: ['ruby', 'emerald', 'topaz', 'sapphire', 'amethyst'], tiers: [0, 50, 40, 10] },
  { types: GEM_TYPES, tiers: [0, 35, 45, 20] },
  { types: GEM_TYPES, tiers: [0, 0, 50, 40, 10] },
  { types: GEM_TYPES, tiers: [0, 0, 30, 50, 20] },
  { types: GEM_TYPES, tiers: [0, 0, 0, 50, 40, 10] },
  { types: GEM_TYPES, tiers: [0, 0, 0, 30, 50, 20] },
  { types: GEM_TYPES, tiers: [0, 0, 0, 0, 50, 40, 10] },
  { types: GEM_TYPES, tiers: [0, 0, 0, 0, 30, 50, 20] },
];
export const GEM_TYPE_WEIGHT: Record<GemType, number> = { ruby: 20, sapphire: 20, topaz: 20, emerald: 20, amethyst: 20, diamond: 8 };

// ---------- Enchanting, rebinding, reshaping, salvage ----------
/** Base success chance to reach level index + 1 (index 0 = +0 -> +1). +16..+20 exist for Celestials only (cap 20). */
export const ENCHANT_CHANCE = [1, 1, 1, 1, 1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.22, 0.2, 0.18, 0.16, 0.15] as const;
export const ENCHANT_PITY_STEP = 0.5;
export const enchantGlimmer = (plus: number, r: Rarity): number => Math.round(20 * 1.3 ** plus * RARITY[r].costMult);
export const enchantStarsilver = (plus: number): number => (plus < 7 ? 0 : Math.round(2 * 1.4 ** (plus - 7)));
/** Skyhearts for a Ward (a certain success) on the attempt from `plus`; null below +7 (no risk to protect against). */
export const wardCost = (plus: number): number | null => (plus < 7 ? null : plus < 10 ? 1 : plus < 13 ? 2 : plus < 15 ? 3 : 4);
/** Moving an item's enchant level to another item of the same slot kind costs this share of the Glimmer spent on it. */
export const REBIND_SHARE = 0.2;
export const reshapeCost = (r: Rarity, reshapes: number): { glimmer: number; starsilver: number } =>
  ({ glimmer: Math.round(100 * RARITY[r].costMult), starsilver: Math.min(15, 3 + 2 * reshapes) });
export const SALVAGE_REFUND = 0.6;
export const DUPE_DUST = { glimmer: 300, starsilver: 15 } as const;

// ---------- Caches (boss drops; their level raises the odds) ----------
/** Drift-cache rarity weights at level 1 and at CACHE_LEVEL_MAX; level L is the straight line between them. */
export const CACHE_WEIGHTS_L1 = [600, 260, 100, 34, 6] as const;
export const CACHE_WEIGHTS_MAX = [250, 330, 270, 120, 30] as const;
export const CACHE_LEVEL_MAX = 10;
/** Glimmer and caches opened needed to raise the cache level from L to L + 1. */
export const cacheLevelCost = (level: number): { glimmer: number; opened: number } => ({ glimmer: Math.round(400 * 1.6 ** (level - 1)), opened: 8 * level });
export const CACHE: Record<CacheGrade, { name: string; min: Rarity; glimmer: number }> = {
  drift: { name: 'Drift Cache', min: 0, glimmer: 20 },
  gale: { name: 'Gale Cache', min: 2, glimmer: 60 },
  zenith: { name: 'Zenith Cache', min: 3, glimmer: 150 },
};
/** Guardian kills drop caches (a daily cap keeps Reforge loops from farming them). */
export const CACHE_DROP = { warden: 0.12, keeper: 0.25, keeperGale: 0.2, dailyCap: 6 } as const;
/** Each daily reset tops Cache Keys up to this (a top-up, not a stack: the comeback loop without hoarding). */
export const DAILY_KEY_TOPUP = 3;

// ---------- Summons (earned currency only; no purchase of any kind) ----------
export const SUMMON_ODDS = [0, 0.55, 0.335, 0.1, 0.015] as const; // by rarity; sums to 1; never Common, never Celestial
export const PITY = { epic: 10, legendSoft: 45, legendHard: 60, softStep: 0.06 } as const;
export const BANNER: Record<BannerId, { name: string; cur: Currency; cost: number; ten: number; sigils: boolean }> = {
  standard: { name: 'Skyward Summon', cur: 'skyglass', cost: 100, ten: 1000, sigils: true },
  featured: { name: 'Featured Summon', cur: 'skyhearts', cost: 1, ten: 9, sigils: false },
};
export const FEATURED_SET_RATE = 0.75;
export const FEATURED_ROTATION: readonly { set: SetId; unique: LegendUniqueId }[] = [
  { set: 'tempest', unique: 'thunderclap' }, { set: 'hearthguard', unique: 'embermantle' },
  { set: 'wyrmfire', unique: 'wyrmheart' }, { set: 'gilded', unique: 'gildgrasp' },
];
export const featuredFor = (week: number) => FEATURED_ROTATION[((week % 4) + 4) % 4];
export const SELECTOR_SKYHEARTS = 60;
/** Skyheart prices other systems charge through spendSkyhearts (the atlas re-pick logic lives in the engine). */
export const SKYHEART_PRICE = { atlasRepick: 3 } as const;

// ---------- Weekly trader (scarce goods, weekly caps; research L2) ----------
export const TRADER: readonly { id: string; give: [Currency, number][]; get: Reward; cap: number }[] = [
  { id: 'keys', give: [['glimmer', 150]], get: { t: 'cur', cur: 'keys', n: 1 }, cap: 10 },
  { id: 'sigil', give: [['glimmer', 400]], get: { t: 'cur', cur: 'sigils', n: 1 }, cap: 3 },
  { id: 'starsilver', give: [['glimmer', 300]], get: { t: 'cur', cur: 'starsilver', n: 5 }, cap: 6 },
  { id: 'gale', give: [['glimmer', 800]], get: { t: 'cache', grade: 'gale', n: 1 }, cap: 2 },
  { id: 'skyheart', give: [['glimmer', 1500], ['starsilver', 20]], get: { t: 'cur', cur: 'skyhearts', n: 1 }, cap: 1 },
];

// ---------- Quests ----------
export type QuestGroup = 'active' | 'steady' | 'gear';
/** metric: the LiveEvent / gear action it counts; max = progress is a best value, not a sum. targets by progress band;
 *  a target below 1 is a share of the best floor. */
export const QUESTS: Record<string, { group: QuestGroup; text: string; metric: string; targets: readonly number[]; max?: boolean; needs?: 'dragon' | 'abilities' }> = {
  taps: { group: 'active', text: 'Tap {n} times', metric: 'tap', targets: [400, 800, 1200, 1600] },
  combo: { group: 'active', text: 'Chain {n} taps in one combo', metric: 'combo', targets: [20, 30, 45, 60], max: true },
  abilities: { group: 'active', text: 'Use abilities {n} times', metric: 'ability', targets: [5, 8, 12, 16], needs: 'abilities' },
  elites: { group: 'active', text: 'Defeat {n} elites', metric: 'eliteKill', targets: [2, 4, 6, 8] },
  kills: { group: 'steady', text: 'Defeat {n} Sentinels', metric: 'kill', targets: [150, 300, 500, 800] },
  guardians: { group: 'steady', text: 'Beat {n} Guardians', metric: 'guardianKill', targets: [3, 5, 8, 10] },
  floor: { group: 'steady', text: 'Reach floor {n}', metric: 'floor', targets: [10, 0.8, 0.8, 0.8], max: true },
  play: { group: 'steady', text: 'Play for {n} minutes', metric: 'play', targets: [10, 15, 20, 20] },
  breaths: { group: 'steady', text: 'Let Vesper breathe {n} times', metric: 'breath', targets: [20, 40, 60, 80], needs: 'dragon' },
  enchant: { group: 'gear', text: 'Enchant {n} times', metric: 'enchant', targets: [1, 2, 3, 3] },
  summon: { group: 'gear', text: 'Summon {n} times', metric: 'pull', targets: [1, 2, 3, 3] },
  craft: { group: 'gear', text: 'Craft {n} gem', metric: 'craft', targets: [1, 1, 1, 2] },
  salvage: { group: 'gear', text: 'Salvage {n} items', metric: 'salvage', targets: [2, 3, 5, 5] },
  opens: { group: 'gear', text: 'Open {n} caches', metric: 'cacheOpen', targets: [1, 2, 3, 3] },
};
export const DAILY_PLAN: readonly QuestGroup[] = ['active', 'active', 'steady', 'gear'];
export const WEEKLY: Record<string, { text: string; metric: string; targets: readonly number[] }> = {
  wGuardians: { text: 'Beat {n} Guardians', metric: 'guardianKill', targets: [25, 40, 60, 80] },
  wTaps: { text: 'Tap {n} times', metric: 'tap', targets: [5000, 8000, 12000, 15000] },
  wDailies: { text: 'Finish {n} daily quests', metric: 'dailyDone', targets: [12, 14, 16, 18] },
  wEnchant: { text: 'Enchant {n} times', metric: 'enchant', targets: [6, 10, 14, 18] },
  wSummon: { text: 'Summon {n} times', metric: 'pull', targets: [10, 20, 30, 30] },
  wElites: { text: 'Defeat {n} elites', metric: 'eliteKill', targets: [10, 20, 30, 40] },
};
export const WEEKLY_COUNT = 3;
/** Progress band from the best floor (quest targets and Glimmer scale with it). */
export const progressBand = (bestFloor: number): number => (bestFloor < 20 ? 0 : bestFloor < 60 ? 1 : bestFloor < 150 ? 2 : 3);
export const dailyReward = (band: number, group: QuestGroup): Reward[] => [
  { t: 'cur', cur: 'skyglass', n: 40 }, { t: 'cur', cur: 'glimmer', n: Math.round(40 * (1 + 0.5 * band)) },
  ...(group === 'active' ? [{ t: 'cur', cur: 'keys', n: 1 } as Reward] : []),
];
export const DAILY_BONUS: readonly Reward[] = [{ t: 'cur', cur: 'skyglass', n: 100 }, { t: 'cache', grade: 'gale', n: 1 }, { t: 'cur', cur: 'keys', n: 1 }];
export const WEEKLY_REWARD: readonly Reward[] = [
  { t: 'cur', cur: 'skyglass', n: 300 }, { t: 'cur', cur: 'keys', n: 2 }, { t: 'cur', cur: 'sigils', n: 1 }, { t: 'cur', cur: 'starsilver', n: 10 },
];
export const WEEKLY_BONUS: readonly Reward[] = [{ t: 'cur', cur: 'skyhearts', n: 2 }];

// ---------- Login calendar (28 days, cumulative, claimed by tap; front-loaded days 2-5) ----------
const C = (cur: Currency, n: number): Reward => ({ t: 'cur', cur, n });
export const LOGIN: readonly (readonly Reward[])[] = [
  [{ t: 'gold', minutes: 30 }, C('skyglass', 50)], [C('sigils', 1), C('skyglass', 100)], [C('glimmer', 300), C('keys', 2)],
  [{ t: 'item', rarity: 2, set: 'featured' }], [C('skyglass', 150), C('sigils', 1)], [C('keys', 2), { t: 'cache', grade: 'drift', n: 1 }],
  [{ t: 'item', rarity: 3 }, C('skyhearts', 3)],
  [{ t: 'gold', minutes: 60 }], [C('skyglass', 150)], [C('starsilver', 10)], [C('sigils', 1)],
  [C('glimmer', 500), C('keys', 1)], [C('glimmer', 600)], [{ t: 'cache', grade: 'gale', n: 2 }, C('keys', 2), C('skyhearts', 3)],
  [{ t: 'gold', minutes: 90 }], [C('skyglass', 200)], [C('sigils', 2)], [C('starsilver', 20)],
  [{ t: 'cache', grade: 'drift', n: 2 }, C('keys', 2)], [C('skyglass', 250)], [{ t: 'item', rarity: 3, set: 'featured' }, C('skyhearts', 3)],
  [{ t: 'gold', minutes: 120 }], [C('glimmer', 1000)], [C('sigils', 3)], [{ t: 'cache', grade: 'zenith', n: 1 }, C('keys', 1)],
  [C('skyglass', 300)], [C('starsilver', 30)], [{ t: 'item', rarity: 4, unique: true }, C('skyhearts', 5)],
];
export const LOGIN_DAYS = LOGIN.length;
/** Cycle days (1-based) that pay Skyhearts, and the extra on the 1st of a real month. */
export const SKYHEART_DAYS: readonly number[] = [7, 14, 21, 28];
export const MONTH_FIRST: readonly Reward[] = [C('skyhearts', 3)];
export const STREAK_STEP = 0.05;
export const STREAK_MAX = 10;
export const streakMult = (streak: number): number => 1 + STREAK_STEP * Math.min(Math.max(streak, 0), STREAK_MAX);

// ---------- Stage materials (the Forge; design §5b) ----------
/** Shards drop from bosses/elites of their stage range only; 5 shards refine into the bar of the same row. */
export const MATERIALS: Record<MaterialId, { name: string; stages: [number, number]; refined?: MaterialId; from?: MaterialId }> = {
  meadowShard: { name: 'Meadowstone Shard', stages: [1, 1], refined: 'meadowBar' }, meadowBar: { name: 'Meadowstone Bar', stages: [1, 1], from: 'meadowShard' },
  cloudShard: { name: 'Cloudsilk Strand', stages: [2, 2], refined: 'cloudBolt' }, cloudBolt: { name: 'Cloudsilk Bolt', stages: [2, 2], from: 'cloudShard' },
  stormShard: { name: 'Storm-forged Shard', stages: [3, 3], refined: 'stormIngot' }, stormIngot: { name: 'Storm-forged Ingot', stages: [3, 3], from: 'stormShard' },
  auroraShard: { name: 'Aurora Glass Shard', stages: [4, 4], refined: 'auroraPrism' }, auroraPrism: { name: 'Aurora Prism', stages: [4, 4], from: 'auroraShard' },
  orbitShard: { name: 'Orbit Alloy Scrap', stages: [5, 5], refined: 'orbitPlate' }, orbitPlate: { name: 'Orbit Alloy Plate', stages: [5, 5], from: 'orbitShard' },
  starShard: { name: 'Starfire Ember', stages: [6, 6], refined: 'starCore' }, starCore: { name: 'Starfire Core', stages: [6, 6], from: 'starShard' },
  cometShard: { name: 'Comet Dust', stages: [7, 9], refined: 'cometHeart' }, cometHeart: { name: 'Comet Heart', stages: [7, 9], from: 'cometShard' },
  crownShard: { name: 'Crownlight Mote', stages: [10, Infinity], refined: 'crownSigil' }, crownSigil: { name: 'Crownlight Sigil', stages: [10, Infinity], from: 'crownShard' },
};
export const MATERIAL_IDS = Object.keys(MATERIALS) as MaterialId[];
export const SHARD_IDS = MATERIAL_IDS.filter((m) => MATERIALS[m].refined);
/** Shard drops: stage boss = `stageBoss[0]` + one more with chance `stageBoss[1]`; elite and other Guardians: one with chance. */
export const MAT_DROP = { stageBoss: [2, 0.5] as const, elite: 0.6, guardian: 0.25, dailyCap: 60 } as const;
export const REFINE_IN = 5;
export const refineGlimmer = (stage: number): number => 10 * Math.min(stage, 10);

// ---------- Forge recipes (design §5b). Level = all-time best floor (justified in the doc). ----------
export interface Recipe {
  id: string;
  name: string;
  out: { rarity: Rarity; base: string; set?: SetId; unique?: UniqueId };
  floor: number;
  /** Stages whose boss / elite must have been beaten. */
  bosses: readonly number[];
  elites: readonly number[];
  gems: readonly (readonly [GemType, number, number])[]; // type, tier, count
  mats: readonly (readonly [MaterialId, number])[];
  goldMinutes: number;
  skyhearts: number;
  /** A Legendary weapon may be given up instead of half (rounded up) of every material. */
  ascend?: boolean;
  /** The recipe is shown once this stage's boss is beaten (0 = from the start); before that a "???" silhouette + hint. */
  reveal: number;
}
export const RECIPES: readonly Recipe[] = [
  { id: 'emberfang-e', name: 'Wyrmfire Ember Fang', out: { rarity: 3, base: 'emberFang', set: 'wyrmfire' }, floor: 12, bosses: [1], elites: [1],
    gems: [['ruby', 1, 2], ['emerald', 1, 1]], mats: [['meadowBar', 2]], goldMinutes: 20, skyhearts: 0, reveal: 0 },
  { id: 'stormglass-e', name: 'Tempest Stormglass Edge', out: { rarity: 3, base: 'stormglassEdge', set: 'tempest' }, floor: 25, bosses: [2], elites: [2, 3],
    gems: [['ruby', 2, 1], ['topaz', 1, 2]], mats: [['cloudBolt', 2], ['stormShard', 3]], goldMinutes: 30, skyhearts: 0, reveal: 1 },
  { id: 'cirrus-e', name: 'Gilded Cirrus Spike', out: { rarity: 3, base: 'cirrusSpike', set: 'gilded' }, floor: 30, bosses: [3], elites: [3],
    gems: [['topaz', 2, 2], ['sapphire', 1, 1]], mats: [['stormIngot', 1], ['cloudBolt', 1]], goldMinutes: 30, skyhearts: 0, reveal: 2 },
  { id: 'duskwire-l', name: 'Hearthguard Duskwire Hook', out: { rarity: 4, base: 'duskwireHook', set: 'hearthguard' }, floor: 45, bosses: [4], elites: [4],
    gems: [['emerald', 3, 2], ['topaz', 2, 1]], mats: [['auroraPrism', 1], ['stormIngot', 2]], goldMinutes: 45, skyhearts: 2, reveal: 3 },
  { id: 'twinfang-l', name: 'Twinfang Charm', out: { rarity: 4, base: 'twinfang', unique: 'twinfang' }, floor: 45, bosses: [3, 4], elites: [4],
    gems: [['ruby', 3, 2], ['amethyst', 2, 1], ['emerald', 2, 1]], mats: [['stormIngot', 2], ['auroraPrism', 1]], goldMinutes: 60, skyhearts: 3, reveal: 3 },
  { id: 'thunderclap-l', name: 'Thunderclap Charm', out: { rarity: 4, base: 'thunderclap', unique: 'thunderclap' }, floor: 55, bosses: [5], elites: [5],
    gems: [['ruby', 3, 2], ['amethyst', 3, 1], ['sapphire', 2, 1]], mats: [['auroraPrism', 2], ['orbitPlate', 1]], goldMinutes: 60, skyhearts: 5, reveal: 4 },
  { id: 'skysunder', name: 'Skysunder', out: { rarity: 5, base: 'skysunder', set: 'tempest', unique: 'skysunder' }, floor: 100, bosses: [6, 7], elites: [6, 7],
    gems: [['ruby', 5, 2], ['amethyst', 4, 1], ['sapphire', 4, 1], ['topaz', 4, 1]], mats: [['starCore', 2], ['cometHeart', 1], ['stormIngot', 3]],
    goldMinutes: 120, skyhearts: 25, ascend: true, reveal: 6 },
  { id: 'emberward', name: 'Emberward Blade', out: { rarity: 5, base: 'emberward', set: 'hearthguard', unique: 'emberward' }, floor: 110, bosses: [7], elites: [6, 7],
    gems: [['emerald', 5, 2], ['ruby', 4, 1], ['diamond', 3, 1]], mats: [['cometHeart', 2], ['auroraPrism', 3], ['meadowBar', 3]],
    goldMinutes: 120, skyhearts: 25, ascend: true, reveal: 6 },
  { id: 'vesperfang', name: 'Vesperfang', out: { rarity: 5, base: 'vesperfang', set: 'wyrmfire', unique: 'vesperfang' }, floor: 120, bosses: [7, 8], elites: [7],
    gems: [['ruby', 5, 2], ['amethyst', 5, 1], ['diamond', 4, 1]], mats: [['starCore', 3], ['cometHeart', 2], ['cloudBolt', 3]],
    goldMinutes: 150, skyhearts: 30, ascend: true, reveal: 7 },
  { id: 'dawnwake', name: 'Dawnwake Scepter', out: { rarity: 5, base: 'dawnwake', set: 'gilded', unique: 'dawnwake' }, floor: 130, bosses: [8], elites: [7, 8],
    gems: [['topaz', 5, 2], ['ruby', 5, 1], ['sapphire', 5, 1]], mats: [['cometHeart', 3], ['orbitPlate', 3]],
    goldMinutes: 150, skyhearts: 30, ascend: true, reveal: 7 },
  { id: 'polaris', name: 'Polaris Lance', out: { rarity: 5, base: 'polaris', unique: 'polaris' }, floor: 160, bosses: [9, 10], elites: [9],
    gems: [['ruby', 6, 2], ['amethyst', 5, 1], ['diamond', 5, 1], ['emerald', 5, 1]], mats: [['cometHeart', 4], ['starCore', 3]],
    goldMinutes: 200, skyhearts: 40, ascend: true, reveal: 9 },
  { id: 'eventide', name: 'Eventide Scythe', out: { rarity: 5, base: 'eventide', unique: 'eventide' }, floor: 200, bosses: [11], elites: [10, 11],
    gems: [['ruby', 7, 2], ['amethyst', 6, 1], ['diamond', 6, 1], ['topaz', 6, 1], ['sapphire', 6, 1]], mats: [['crownSigil', 2], ['cometHeart', 3]],
    goldMinutes: 300, skyhearts: 50, ascend: true, reveal: 10 },
];

// ---------- Trophies (design §7.4) ----------
export const TROPHY_TIER = [
  { name: 'Bronze', color: '#d08a4e', score: 10 }, { name: 'Silver', color: '#c9d3e0', score: 25 },
  { name: 'Gold', color: '#ffd45c', score: 50 }, { name: 'Platinum', color: '#9ff0ff', score: 100 },
] as const;
export const TROPHY_REWARD: readonly (readonly Reward[])[] = [
  [C('skyglass', 10), { t: 'gold', minutes: 10 }],
  [C('skyglass', 25), C('keys', 1), { t: 'gold', minutes: 30 }],
  [C('skyglass', 50), C('keys', 1), C('skyhearts', 1)],
  [C('skyglass', 100), C('skyhearts', 3)],
];
/** Boss trophies also pay gems of this tier (boss feats are the one non-drop gem source; design §4). */
export const BOSS_TROPHY_GEM_TIER = [1, 2, 3, 4] as const;
/** 'max' metrics keep the best value; every other metric is a running sum. */
export const MAX_METRICS: ReadonlySet<string> = new Set([
  'bestFloor', 'bestCombo', 'stagesCleared', 'bestEnchant', 'codex', 'bestStreak', 'fullSet', 't8Gem', 'doubleLegend', 'nightOwl', 'clanJoined',
]);
export interface TrophyDef { id: string; name: string; text: string; tier: TrophyTier; metric: string; target: number; hidden?: boolean; title?: string; boss?: boolean }
const LINES: { id: string; name: string; text: string; metric: string; targets: [number, number, number, number]; title: string; boss?: boolean }[] = [
  { id: 'slayer', name: 'Guardian Slayer', text: 'Beat {n} Guardians', metric: 'guardianKill', targets: [10, 100, 1000, 5000], title: 'Guardianbane', boss: true },
  { id: 'stages', name: 'Gatebreaker', text: 'Clear stage {n}', metric: 'stagesCleared', targets: [2, 4, 6, 9], title: 'Gatebreaker', boss: true },
  { id: 'altitude', name: 'High Climber', text: 'Reach floor {n}', metric: 'bestFloor', targets: [25, 60, 120, 200], title: 'Skywalker' },
  { id: 'elites', name: 'Elite Hunter', text: 'Defeat {n} elites', metric: 'eliteKill', targets: [5, 50, 300, 1500], title: 'Elitebreaker', boss: true },
  { id: 'combo', name: 'Unbroken', text: 'Chain {n} taps in one combo', metric: 'bestCombo', targets: [25, 60, 120, 250], title: 'the Relentless' },
  { id: 'taps', name: 'Quick Hands', text: 'Tap {n} times', metric: 'tap', targets: [1000, 10000, 100000, 1000000], title: 'Thousandfold' },
  { id: 'reforge', name: 'Reforged', text: 'Reforge {n} times', metric: 'reforge', targets: [1, 5, 20, 60], title: 'Twice-Born' },
  { id: 'atlas', name: 'Pathfinder', text: 'Reach {n} Sky Atlas capstones', metric: 'atlasCapstone', targets: [1, 4, 10, 25], title: 'Chartmaster' },
  { id: 'items', name: 'Collector', text: 'Find {n} items', metric: 'items', targets: [10, 50, 200, 600], title: 'the Hoarder' },
  { id: 'epics', name: 'Violet Luck', text: 'Find {n} Epic or better items', metric: 'epicItems', targets: [1, 5, 20, 60], title: 'Violet-Touched' },
  { id: 'legends', name: 'Living Legend', text: 'Find {n} Legendary items', metric: 'legendaryItems', targets: [1, 3, 8, 15], title: 'Legend' },
  { id: 'enchant', name: 'Runesmith', text: 'Enchant an item to +{n}', metric: 'bestEnchant', targets: [5, 10, 13, 15], title: 'Runesmith' },
  { id: 'craft', name: 'Gemcutter', text: 'Craft {n} gems', metric: 'craft', targets: [1, 10, 50, 150], title: 'Gemcutter' },
  { id: 'codex', name: 'Gem Codex', text: 'Fill {n} gem codex entries', metric: 'codex', targets: [5, 15, 30, 48], title: 'Lapidarist' },
  { id: 'streak', name: 'Faithful', text: 'Log in {n} days in a row', metric: 'bestStreak', targets: [3, 7, 14, 28], title: 'the Faithful' },
  { id: 'lifetime', name: 'Old Friend', text: 'Claim {n} login rewards', metric: 'loginDays', targets: [30, 100, 365, 1000], title: 'Old Friend' },
  { id: 'pulls', name: 'Wishmaker', text: 'Summon {n} times', metric: 'pull', targets: [10, 50, 200, 500], title: 'Wishmaker' },
  { id: 'dailies', name: 'Dutiful', text: 'Finish {n} daily quests', metric: 'dailyDone', targets: [5, 30, 100, 300], title: 'Dutiful' },
  { id: 'forge', name: 'Starsmith', text: 'Forge {n} items', metric: 'forged', targets: [1, 3, 6, 12], title: 'Starsmith' },
  { id: 'kills', name: 'Shardbreaker', text: 'Defeat {n} Sentinels', metric: 'kill', targets: [500, 5000, 50000, 500000], title: 'Shardbreaker' },
];
/** First kills of the 12 named Guardian designs (guardianSlot 0..11): Bronze for the first 4, then Silver, then Gold. */
export const GUARDIAN_TROPHY_NAMES: readonly string[] = [
  'Mossback Warden', 'Dawnspire Keeper', 'Cumulus Ram', 'Nimbus Colossus', 'Galecaller', 'Thunder Bastion',
  'Aurora Wyrm', 'Prism Sovereign', 'Orrery Sentinel', 'Eclipse Engine', 'Comet Titan', 'The Last Light',
];
const HIDDEN: TrophyDef[] = [
  { id: 'h-stubborn', name: 'Stubborn', text: 'Fail 25 Guardian fights', tier: 1, metric: 'guardianFail', target: 25, hidden: true },
  { id: 'h-rise', name: 'Back on My Feet', text: 'Get knocked down 10 times', tier: 1, metric: 'partyDown', target: 10, hidden: true },
  { id: 'h-double', name: 'Lightning Twice', text: 'Two Legendaries in one x10 summon', tier: 2, metric: 'doubleLegend', target: 1, hidden: true, title: 'Starblessed' },
  { id: 'h-t8', name: 'Heart of the Sky', text: 'Craft a Tier 8 gem', tier: 3, metric: 't8Gem', target: 1, hidden: true, title: 'Gemheart' },
  { id: 'h-set', name: 'Matched', text: 'Wear a full 4-piece set', tier: 1, metric: 'fullSet', target: 1, hidden: true },
  { id: 'h-owl', name: 'Night Owl', text: 'Claim a login reward between midnight and 4 am', tier: 0, metric: 'nightOwl', target: 1, hidden: true },
];
export const TROPHIES: readonly TrophyDef[] = [
  ...LINES.flatMap((l) => l.targets.map((n, i): TrophyDef => ({
    id: `${l.id}-${i + 1}`, name: `${l.name} ${['I', 'II', 'III', 'IV'][i]}`, text: l.text.replace('{n}', n.toLocaleString('en-US')),
    tier: i as TrophyTier, metric: l.metric, target: n, title: i === 3 ? l.title : undefined, boss: l.boss,
  }))),
  ...GUARDIAN_TROPHY_NAMES.map((name, i): TrophyDef => ({
    id: `boss-${i + 1}`, name: `Felled: ${name}`, text: `Defeat ${name} for the first time`, tier: (i < 4 ? 0 : i < 8 ? 1 : 2) as TrophyTier,
    metric: `boss${i}`, target: 1, boss: true,
  })),
  { id: 'clan-1', name: 'Roped Together', text: 'Join a clan', tier: 0, metric: 'clanJoined', target: 1 },
  ...HIDDEN,
];
/** Name colours unlocked by trophy score (chat + leaderboard). */
export const NAME_COLORS: readonly { id: string; color: string; score: number }[] = [
  { id: 'sky', color: '#7fd4ff', score: 500 }, { id: 'ember', color: '#ff9b5c', score: 1500 }, { id: 'aurora', color: '#9dffb0', score: 3000 },
];
