/**
 * The FLOOR STRUCTURE (v0.2 slice-bosses; Hunter: "other sub enemy rounds to get to a boss every 5 levels, or mini boss").
 * Every 5-floor block: x1-x4 are ROUNDS (3-5 waves of 1-4 minions each), x5 is a MINI-BOSS (the Warden Guardian, 0-2
 * escorts), x0 is a BOSS (the Keeper Guardian, with its arena intro). Spec + integration: docs/design/2026-11-14-bosses.md.
 * Pure and stateless: every draw is a hash of (seed, floor, wave, slot), so a plan never depends on play history.
 * HP is in NORMAL ENEMIES: multiply by balance.sentinelHp(floor). The ENCOUNTER knobs move into balance.K at merge (plan D3).
 */
import { BAND_KEYS, GUARDIAN_COUNT, guardianSlot, type BandKey } from './assets';
import { GUARDIAN_NAMES, K, bandIndex, isGuardianFloor, isKeeperFloor } from './balance';
import { isElite } from './stages';
import { introOf, type IntroCard } from './bosses';

/** The rhythm lives in balance.ts K.encounter (plan D3; the sim re-tune moves it there). Same shape as slice-bosses' table. */
export const ENCOUNTER = K.encounter;

export type FloorKind = 'round' | 'miniboss' | 'boss';
export type Badge = 'ROUND' | 'MINI-BOSS' | 'BOSS';
/** One enemy to spawn. `hp` is in normal enemies (x sentinelHp(floor)). */
export interface Spawn {
  id: string;
  hp: number;
  elite: boolean;
  /** Sky Clock variants (skyclock.ts): a Full Moon night's Moonlit elite, a New Moon night's Shadow enemies. */
  variant?: 'moonlit' | 'shadow';
  /** Delay before this enemy's first wind-up: a group never attacks in sync (150-250 ms apart, video lane V1). */
  startMs: number;
}
export interface Wave { index: number; spawns: Spawn[] }
export interface BossSpec {
  slot: number;
  name: string;
  tier: 'warden' | 'keeper';
  badge: 'MINI-BOSS' | 'BOSS';
  sprite: string;
  /** Normal enemies (x sentinelHp(floor)). */
  hp: number;
  escorts: Spawn[];
  intro: IntroCard;
  /** How many times the 12 designs have cycled (art hue shift; bosses.ts shortens wind-ups inside each tier). */
  cycle: number;
}
export interface FloorPlan {
  floor: number;
  kind: FloorKind;
  /** 1..5 inside the 5-floor block (5 = the Guardian floor). */
  place: number;
  round: { n: number; of: number } | null;
  rounds: Wave[];
  boss?: BossSpec;
  /** Total HP in normal enemies (escorts included). */
  hp: number;
}
/** Optional Sky Clock inputs (skyclock.ts phaseMods): elite chance multiplier and the night variants. */
export interface PlanMods { eliteChance?: number; moonlit?: boolean; shadow?: boolean }

/** A pure 32-bit hash to [0, 1): one independent draw per (seed, floor, wave, slot). */
export function draw(seed: number, floor: number, wave: number, slot: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (const v of [floor, wave, slot]) {
    h = Math.imul(h ^ (v >>> 0), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
  }
  return h / 4294967296;
}

/** Member i's first-attack delay: the sum of i gaps, each 150-250 ms. */
export function staggerMs(seed: number, floor: number, wave: number, i: number): number {
  const [lo, hi] = ENCOUNTER.stagger;
  let t = 0;
  for (let j = 1; j <= i; j++) t += Math.round(lo + draw(seed, floor, wave, 40 + j) * (hi - lo));
  return t;
}
const clampFloor = (f: number): number => Math.max(1, Math.floor(f));
export const bandKeyOf = (floor: number): BandKey => BAND_KEYS[Math.min(BAND_KEYS.length - 1, bandIndex(floor))];
/** 1..5: the floor's place in its 5-floor block. */
export const placeOf = (floor: number): number => ((clampFloor(floor) - 1) % 5) + 1;
export const kindOf = (floor: number): FloorKind => {
  const f = clampFloor(floor);
  return isKeeperFloor(f) ? 'boss' : isGuardianFloor(f) ? 'miniboss' : 'round';
};
export const cycleOf = (floor: number): number => Math.floor((Math.max(1, Math.floor(clampFloor(floor) / 5)) - 1) / GUARDIAN_COUNT);

function roundWaves(f: number, seed: number, mods: PlanMods): Wave[] {
  const place = placeOf(f), band = bandKeyOf(f);
  const [lo, hi] = ENCOUNTER.group[place - 1];
  const n = ENCOUNTER.waves[place - 1];
  // v0.3: every floor ending in 7 (stages.ts isElite: the named stage elite, gear's eliteKill drops) always has one; elsewhere the
  // rare in-round elite from the second band.
  const eliteOn = isElite(f) || (f >= ENCOUNTER.eliteFromFloor && place >= 2 && draw(seed, f, 99, 0) < ENCOUNTER.eliteChance * (mods.eliteChance ?? 1));
  const raw: { id: string; w: number; elite: boolean }[][] = [];
  for (let w = 0; w < n; w++) {
    // floor 1's first wave is a single minion: the first fight teaches before it tests
    const size = f === 1 && w === 0 ? 1 : lo + Math.floor(draw(seed, f, w, 0) * (hi - lo + 1));
    const g: { id: string; w: number; elite: boolean }[] = [];
    for (let i = 0; i < size; i++) {
      const m = Math.floor(draw(seed, f, w, i + 1) * 4);
      g.push({ id: `minion-${band}-${m + 1}`, w: ENCOUNTER.minionWeight[m], elite: false });
    }
    if (eliteOn && w === n - 1) {
      if (g.length >= 4) g.pop();
      g.push({ id: `elite-${band}`, w: ENCOUNTER.eliteWeight, elite: true });
    }
    raw.push(g);
  }
  // The floor's HP total is fixed by the rhythm whatever the draw: each spawn takes its weight's share.
  let sum = 0;
  for (const g of raw) for (const s of g) sum += s.w;
  const k = ENCOUNTER.roundHp[place - 1] / sum;
  const variant = mods.shadow ? 'shadow' : undefined;
  return raw.map((g, index) => ({
    index,
    spawns: g.map((s, i) => {
      const v = s.elite && mods.moonlit ? 'moonlit' : variant;
      return { id: s.id, hp: s.w * k, elite: s.elite, startMs: staggerMs(seed, f, index, i), ...(v ? { variant: v } : {}) };
    }),
  }));
}

function bossOf(f: number, seed: number, mods: PlanMods): BossSpec {
  const slot = guardianSlot(f), keeper = isKeeperFloor(f), band = bandKeyOf(f);
  // Wardens bring 0-2 escorts (none on the very first one, floor 5); Keepers fight alone in their arena.
  const escortsN = keeper || f < 15 ? 0 : 1 + Math.floor(draw(seed, f, 50, 0) * 2);
  const escorts: Spawn[] = [];
  for (let i = 0; i < escortsN; i++) {
    const m = Math.floor(draw(seed, f, 50, i + 1) * 4);
    escorts.push({ id: `minion-${band}-${m + 1}`, hp: ENCOUNTER.escortHp, elite: false, startMs: staggerMs(seed, f, 50, i + 1), ...(mods.shadow ? { variant: 'shadow' as const } : {}) });
  }
  return {
    slot, name: GUARDIAN_NAMES[slot], tier: keeper ? 'keeper' : 'warden', badge: keeper ? 'BOSS' : 'MINI-BOSS',
    sprite: `guardian-${String(slot + 1).padStart(2, '0')}`, hp: keeper ? ENCOUNTER.keeperHp : ENCOUNTER.wardenHp,
    escorts, intro: introOf(slot), cycle: cycleOf(f),
  };
}

/** The whole floor: its rounds (x1-x4) or its Guardian (x5 mini-boss, x0 boss). Deterministic per (floor, seed, mods). */
export function floorPlan(floor: number, seed: number, mods: PlanMods = {}): FloorPlan {
  const f = clampFloor(floor), kind = kindOf(f), place = placeOf(f);
  if (kind === 'round') {
    const rounds = roundWaves(f, seed, mods);
    return { floor: f, kind, place, round: { n: place, of: 4 }, rounds, hp: ENCOUNTER.roundHp[place - 1] };
  }
  const boss = bossOf(f, seed, mods);
  return { floor: f, kind, place, round: null, rounds: [], boss, hp: boss.hp + boss.escorts.length * ENCOUNTER.escortHp };
}

/** Wave `index` of a round floor (null past the last wave, or on a Guardian floor). */
export function waveOf(floor: number, index: number, seed = 0, mods: PlanMods = {}): Wave | null {
  return floorPlan(floor, seed, mods).rounds[index] ?? null;
}

export interface FloorLabel { badge: Badge; text: string; name: string | null }
/** The floor's label: "Round 2/4", or the Guardian's badge and name. */
export function labelOf(floor: number): FloorLabel {
  const f = clampFloor(floor), kind = kindOf(f);
  if (kind === 'round') return { badge: 'ROUND', text: `Round ${placeOf(f)}/4`, name: null };
  const name = GUARDIAN_NAMES[guardianSlot(f)];
  return kind === 'boss' ? { badge: 'BOSS', text: 'BOSS', name } : { badge: 'MINI-BOSS', text: 'MINI-BOSS', name };
}

/** The view contract for the HUD: "Round 2/4" + "Wave 3/5", or the Guardian plate (badge + name). */
export interface EncounterView { badge: Badge; round: string | null; wave: string | null; name: string | null; elite: boolean }
export function encounterView(floor: number, waveIndex: number, seed = 0, mods: PlanMods = {}): EncounterView {
  const p = floorPlan(floor, seed, mods), l = labelOf(floor);
  if (p.kind !== 'round') return { badge: l.badge, round: null, wave: null, name: l.name, elite: false };
  const i = Math.max(0, Math.min(p.rounds.length - 1, Math.floor(waveIndex)));
  return { badge: 'ROUND', round: l.text, wave: `Wave ${i + 1}/${p.rounds.length}`, name: null, elite: p.rounds[i].spawns.some((s) => s.elite) };
}
