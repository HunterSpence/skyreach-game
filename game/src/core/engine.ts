/**
 * Skyreach engine mechanics (slice A). Pure TS: no DOM, no clock, no Math.random. Every number comes from balance.ts.
 * Functions mutate the state they get and return the events they caused (api.ts conventions).
 * v0.2 (slice-atlas 2026-11-14): tap combo, party HP with enemy strikes / downs / holds, the Sky Atlas, auto-buy rules.
 * v0.3 (INT-CORE 2026-11-14): ONE core for the wave-1 slices.
 * - Horde: a floor is waves of 1-4 foes (encounters.ts floorPlan); x5 = Warden + escorts, x0 = Keeper. Each active ally hits its
 *   own target (front / back / boss / lowest; mage splash, chain, cleave, split); taps hit the focused foe; Skyfall hits all.
 *   The group's attacks share ONE clock and rotate over the living foes (every foe strikes in turn, joining 150-250 ms apart), so
 *   Guard windows never overlap and one landing resolves at a time.
 * - Guardians: bosses.ts scripts drive the attack scheduler (signature moves, phases at 50/25%, shield / charge-up / bomb / mirror).
 * - Roster: 2 active allies + the Climber + 1 pet (Vesper = the v0.1 dragon) with RosterMods; hero XP; unlocks.
 * - Gear: GearMods; feed() gets every game happening (quests, trophies, boss drops).
 * - Sky Clock: phaseMods + boss affinity from the phase the app sets from host time.
 * - Soft caps: every damage / gold / survival axis = softCap(gear x roster x atlas x sky, knee) (allies.ts SOFT_KNEE).
 */
import { ABILITY_IDS, ATLAS_NODE_IDS, ATLAS_ROUTE_IDS, ATLAS_TIERS, BOON_IDS, CLASS_IDS, CREW_IDS, GOLD_SINKS, SUMMIT_IDS, UNIT_IDS } from './api';
import type {
  AbilityId, AtlasNodeId, AtlasStat, AtlasView, AttackKind, BoonId, ClassId, ComboView, CrewId, DragonView, ElapseResult, EnemyView, Foe,
  GameEvent, GameState, GameView, GoldSink, GuardResult, GuardTier, OfflineResult, PartyView, PickId, Rng, StatusView, SummitId, UnitId, UnitView,
} from './api';
import * as B from './balance';
import { floorPlan, labelOf } from './encounters';
import type { FloorPlan, Spawn } from './encounters';
import { bossAffinityMods, bossScript, guardian as guardianDef, introOf, newBossState, phaseOf, resolveMechanic, shieldAfter } from './bosses';
import type { BossScript, BossStep } from './bosses';
import { moonAt, phaseMods, resolveTz, skyPhase } from './skyclock';
import type { MoonPhase, SkyMods } from './skyclock';
import { activeAllies, checkUnlocks, forgeUnlock, gainXp, petBuffNow, recruit, reforgeRoster, rosterAct as rosterReduce, rosterModsCached, rosterSummon, softCap, SOFT_KNEE } from './allies';
import { heroFree } from './talents';
import { heroXpToNext } from './talents-data';
import type { XpEvent } from './allies';
import type { AllyCombat, RosterMods, Source } from './allies-data';
import { ALLIES } from './allies-data';
import { DRAGON_TO_PET_LEVEL, PETS, petTier } from './pets-data';
import { grantPet, nextEgg, petName } from './pets';
import type { PetId } from './pets-data';
import { newRoster } from './roster-codec';
import type { RosterAction, RosterCtx, RosterEvent } from './roster-codec';
import { bump, gearModsCached, gearScore, newGearState } from './gear';
import { feed } from './achievements';
import { NEUTRAL_GEAR_MODS } from './gear-data';
import type { GearCtx, GearEvent, GearMods, GearState, LiveEvent, Res } from './gear-data';
import { eraOf, eliteName, isStageBossFloor, stageBg, stageBoss, stageOf } from './stages';
import { guardianSlot } from './assets';
import { coalesceAuto, lastAuto, planAutoBuy, rememberAuto } from './autobuy'; // AUTOBUY (order 90)
import type { AutoEnv, AutoPlan } from './autobuy';
// STATS (order 87): attributes fold into the modifier axes; allies / the pet scale their own numbers.
import { ATTR_RESPEC, allocate as allocAttrPts, allyAttrMult, attrFree, heroAttrMods, newAttrs, petAttrMult, respec as respecAttrs, respecCost, trimAttrs } from './attributes';
import type { AttrId, AttrMods } from './attributes';
import { afflict, anyStatus, burnDps, coalesceStatus, crewStatusMult, guardStatusMult, newStatusRun, nextStatusEnd, STATUS, STATUS_KINDS, STATUS_TEXT, statusOfHit, takenMult } from './status'; // STATUS (order 124)
import type { StatusRun } from './status';

// ---------- Rng ----------
/** mulberry32: uniform in [0, 1). */
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A climb's encounter seed: the save's seed mixed with the climb count (a climb is stable, a new climb differs). */
export const encSeed = (seed: number, climbs: number): number => (Math.imul((seed ^ (climbs * 0x9e3779b1)) >>> 0, 2654435761) >>> 0) || 1;

// ---------- New game ----------
export const newCombo = (): GameState['combo'] => ({ heat: 0, chain: 0, since: 0, sky: 1 });
export const newCrewHp = (hp = B.K.crewHp): GameState['party']['crew'] =>
  Object.fromEntries(CREW_IDS.map((c) => [c, { hp, down: 0, stun: false }])) as GameState['party']['crew'];
export const newParty = (): GameState['party'] => ({
  hp: B.K.partyHp, strikeIn: B.attackGap(B.attackPattern(1)[0], 1), down: 0, hold: 0, holdDps: 0,
  attack: 0, pend: 0, pendKind: '', landMs: 0, guardAt: -1, off: 0, stagger: 0, venom: 0, venomDps: 0, crew: newCrewHp(),
  tele: B.teleOf(B.attackPattern(1)[0], 1), pendTier: '', hits: 0,
  from: 0, rot: 0, boss: null, step: null, recover: 0, bossSky: '', armour: 0, mirror: 0, reflected: 0, taps: 0, pstep: null, pfrom: 0,
});
export const newAtlas = (): GameState['atlas'] => ({ path: [], points: 0, paidTo: 0 });
export const newCrewLevels = (): GameState['crew'] => {
  const c = Object.fromEntries(CREW_IDS.map((a) => [a, 0])) as GameState['crew'];
  c.brann = 1;
  return c;
};
export function newGame(seed = 1): GameState {
  const gear = newGearState(seed);
  const s: GameState = {
    v: 3,
    floor: 1,
    enemyIndex: 0,
    enemyHp: 0,
    enemyMaxHp: 0,
    guardianTimeLeft: 0,
    farming: false,
    farmClears: 0,
    gold: 0,
    climberLevel: 0,
    crew: newCrewLevels(),
    buyMode: 1,
    abilities: { overdrive: { active: 0, cooldown: 0 }, goldRush: { active: 0, cooldown: 0 }, skyfall: { active: 0, cooldown: 0 } },
    boons: [],
    boonOffer: null,
    bestFloor: 1,
    climbBestFloor: 1,
    sparks: 0,
    embers: 0,
    embersPaidTo: 0,
    summit: { basecamp: 0, longWatch: 0, steadyHands: 0 },
    milestones: [],
    autoBuy: false,
    autoReserve: 0, // AUTOBUY (order 90)
    settings: { music: 0.6, sfx: 0.8, muted: false },
    stats: { playSeconds: 0, climbSeconds: 0, climbs: 0, taps: 0, kills: 0, guardianKills: 0, guardianFails: 0 },
    lastSeenMs: 0,
    climberClass: CLASS_IDS[0],
    classPending: true,
    combo: newCombo(),
    party: newParty(),
    atlas: newAtlas(),
    guardTip: false,
    foes: [],
    enc: { wave: 0, waves: 1, seed: encSeed(gear.seed, 0), pause: 0, tally: newTally(0) },
    pick: null,
    picked: {},
    focus: 0,
    roster: newRoster(),
    gear,
    sky: newSky(),
    attrs: newAttrs(), // STATS (order 87)
  };
  for (const c of CREW_IDS) s.party.crew[c].hp = crewMaxHp(s, c);
  spawnWave(s, [], 0);
  return s;
}

export const newTally = (startMs: number): GameState['enc']['tally'] => ({ gold: 0, bounty: 0, dmg: 0, kills: 0, crits: 0, bestHit: 0, start: startMs, combo: 0 });
export const newSky = (): GameState['sky'] => ({ tz: '', tzSetAt: 0, phase: '', t: 0, moon: '', nextInMs: 0, at: 0 });

// ---------- Modifier axes (gear x roster x atlas x Sky Clock, soft-capped once per axis) ----------
const has = (s: GameState, b: BoonId): boolean => s.boons.includes(b);
/** The climb's class modifiers (G3c). */
export const mods = (s: GameState): B.ClassMods => B.classMods(s.climberClass);
/** The climb's Sky Atlas modifiers (path + set bonuses). */
export const am = (s: GameState): B.AtlasMods => B.atlasMods(s.atlas.path);
const NEUTRAL_SKY: SkyMods = { ...phaseMods('day', 'waxing'), power: 'solar', label: '', critDamage: 1, gold: 1, skyfall: 1 };
const skyMemo = new Map<string, SkyMods>();
/** The Sky Clock's powers now (neutral until the app has set a phase from host time). */
export function skyMods(s: GameState): SkyMods {
  if (!s.sky || s.sky.phase === '') return NEUTRAL_SKY;
  const key = `${s.sky.phase}|${s.sky.moon}`;
  let m = skyMemo.get(key);
  if (!m) skyMemo.set(key, (m = phaseMods(s.sky.phase, (s.sky.moon || 'waxing') as MoonPhase)));
  return m;
}
export const gearModsOf = (s: GameState): GearMods => (s.gear ? gearModsCached(s.gear) : NEUTRAL_GEAR_MODS);
export const rosterModsOf = (s: GameState): RosterMods => rosterModsCached(s.roster);
interface Axes {
  g: GearMods; r: RosterMods; k: SkyMods;
  tap: number; crew: number; gold: number; hp: number; dr: number;
  crit: number; critMult: number; comboTime: number; comboCap: number; regen: number; cooldown: number; power: number;
  guardianTime: number; goldRushTime: number; guardMs: number; offlineGold: number;
  /** STATS (order 87): the hero's attribute patch, heal power (x) and the lucky-kill chance it adds. */
  t: AttrMods; heal: number; luck: number;
}
let axMemo: { s: GameState | null; key: string; ax: Axes | null } = { s: null, key: '', ax: null };
/** Bumped by every public engine entry: the axes are recomputed at most once per call (gear's signature is not free). */
let stamp = 0;
let axStamp = -1;
/** Call after changing state.gear / state.roster outside the engine (the gear and roster screens): the next read recomputes. */
export const modsChanged = (): void => { stamp++; };
function axes(s: GameState): Axes {
  if (axMemo.s === s && axStamp === stamp && axMemo.ax) return axMemo.ax;
  const g = gearModsOf(s);
  const r = rosterModsOf(s);
  const k = skyMods(s);
  const a = am(s);
  const p = s.attrs?.pts; // STATS (order 87)
  const key = `${s.atlas.path.length}|${s.atlas.path[s.atlas.path.length - 1] ?? ''}|${s.boons.length}|${s.roster.rev}|${s.sky?.phase}|${s.sky?.moon}|${s.climberClass}|${p ? `${p.str},${p.agi},${p.con},${p.int},${p.spi},${p.lck}` : ''}`;
  if (axMemo.s === s && axMemo.key === key && axMemo.ax && axMemo.ax.g === g && axMemo.ax.r === r) { axStamp = stamp; return axMemo.ax; }
  const atlasTap = (has(s, 'heavyHand') ? B.BOON.heavyHand.tap : 1) * a.tap * a.all;
  const atlasCrew = (has(s, 'rallyCry') ? B.BOON.rallyCry.crew : 1) * a.crew * a.all;
  const atlasGold = (has(s, 'goldVein') ? B.BOON.goldVein.gold : 1) * a.gold;
  const t = heroAttrMods(s.attrs?.pts ?? NO_PTS); // STATS (order 87): spent points only (innate values are the class's base)
  const hpRaw = a.hp * g.hp * r.hp * t.hp;
  const dr = 1 - (1 - g.damageReduction) * (1 - r.damageReduction) * (1 - t.dr);
  const surv = hpRaw / ((1 - dr) * a.strike);
  const ax: Axes = {
    g, r, k,
    tap: softCap(atlasTap * g.tap * r.tap * k.tap * t.tap, SOFT_KNEE.tap),
    crew: softCap(atlasCrew * g.crew * r.crew * k.crew, SOFT_KNEE.crew),
    gold: softCap(atlasGold * g.gold * r.gold * k.gold * t.gold, SOFT_KNEE.gold),
    hp: hpRaw * (softCap(surv, SOFT_KNEE.survival) / surv),
    dr,
    crit: g.critChance + r.critChance + t.crit,
    critMult: g.critMult + r.critMult + t.critMult,
    comboTime: g.comboTime + r.comboTime + t.comboTime,
    comboCap: g.comboCap + r.comboCap,
    regen: g.regen + r.regen + t.regen,
    cooldown: g.cooldown * r.cooldown * t.cooldown,
    power: g.abilityPower * r.abilityPower * t.power,
    guardianTime: g.guardianTime + r.guardianTime,
    goldRushTime: g.goldRushTime + r.goldRushTime,
    guardMs: r.guardWindowMs + k.guardMs,
    offlineGold: g.offlineGold * r.offlineGold,
    t, heal: t.heal, luck: t.luck, // STATS (order 87)
  };
  axMemo = { s, key, ax };
  axStamp = stamp;
  return ax;
}
/** The gear proc of kind t, if an equipped item carries it. */
function proc<T extends GearMods['procs'][number]['t']>(s: GameState, t: T): Extract<GearMods['procs'][number], { t: T }> | null {
  for (const p of axes(s).g.procs) if (p.t === t) return p as Extract<GearMods['procs'][number], { t: T }>;
  return null;
}

// ---------- Derived numbers ----------
export const sparkMultOf = (s: GameState): number => B.sparkMult(s.sparks);
export const critChance = (s: GameState): number =>
  B.K.critChance + (has(s, 'keenEye') ? B.BOON.keenEye.crit : 0) + mods(s).crit + am(s).crit + axes(s).crit;
export const critMult = (s: GameState): number =>
  (has(s, 'brightCore') ? B.BOON.brightCore.critMult : B.K.critMult) + mods(s).critMult + am(s).critMult + axes(s).critMult;
/** A tap's crit multiplier now (Solar: tap crits x1.25; a Guardian-crit gear proc). */
const tapCritMult = (s: GameState): number =>
  critMult(s) * axes(s).k.critDamage * (B.isGuardianFloor(s.floor) ? proc(s, 'guardianCrit')?.mult ?? 1 : 1);
const overdriveOn = (s: GameState): boolean => s.abilities.overdrive.active > 0;
const crewBoonMult = (s: GameState): number => axes(s).crew * (am(s).bulwark && overdriveOn(s) ? B.K.bulwarkCrew : 1);
/** An ability's multiplier with the class's burst and ability power (Overdrive tap x, Gold Rush gold x). */
export const abilityMult = (s: GameState, id: 'overdrive' | 'goldRush'): number => B.ABILITY[id].mult * mods(s).burst * axes(s).power;
/** Tap damage: the Climber's own strike plus its share of crew DPS (G3h, v0.2 G10.2), with Sparks, boons, atlas, gear, roster and
 *  class, no crit and no combo; Overdrive only when `live`. */
export function tapDamage(s: GameState, live = true, level = s.climberLevel): number {
  const od = live && overdriveOn(s) ? abilityMult(s, 'overdrive') : 1;
  const share = B.tapCrewShare(level);
  return (B.climberBaseTap(level) * sparkMultOf(s) + (share > 0 ? share * crewDps(s) : 0)) * axes(s).tap * mods(s).tap * od;
}
/** The active ally's combat numbers (slot order), or null for a benched ally. */
export const combatOf = (s: GameState, u: CrewId): AllyCombat | null => {
  for (const c of axes(s).r.allies) if (c.id === u) return c;
  return null;
};
/** An ally's DPS at a level: the shared curve x its role (and, when active, rank, trees, duo) x every crew multiplier. */
export function unitDps(s: GameState, u: UnitId, level: number): number {
  if (u === 'climber') return 0;
  const c = combatOf(s, u);
  const phase = c?.phase && s.sky?.phase === c.phase.phase ? c.phase.mult : 1;
  return B.crewBaseDps(u, level) * (c ? c.dpsMult : ALLIES[u].dps) * phase * sparkMultOf(s) * crewBoonMult(s) * mods(s).crew * allyAttrMult(u, s.roster.allies[u].rank).dps; // STATS (order 87): * its attributes (rank growth)
}
/** Level cost base of unit u for this climb's class (Captain hires crew cheaper). */
export const unitCostBase = (s: GameState, u: UnitId): number => B.unitBaseCost(u) * (u === 'climber' ? 1 : mods(s).crewCost);
/** The fighting allies (2 active slots; one with the Solo keystone). */
export const fighters = (s: GameState): CrewId[] => activeAllies(s.roster);
export function crewDps(s: GameState): number {
  let d = 0;
  for (const c of fighters(s)) if (s.crew[c] > 0) d += unitDps(s, c, s.crew[c]);
  return d;
}
/** Crew DPS dealt right now: knocked-out and stunned allies deal nothing. */
export function liveCrewDps(s: GameState): number {
  let d = 0;
  for (const c of fighters(s)) if (s.crew[c] > 0 && s.party.crew[c].down <= 0) d += unitDps(s, c, s.crew[c]);
  return d;
}
/** Permanent gold multiplier (no Gold Rush). */
export const baseGoldMult = (s: GameState): number => sparkMultOf(s) * mods(s).gold * axes(s).gold;
/** The Guardian timer on floor f: base + Boons + gear/roster, plus the intro card's seconds (the design pauses the timer while the
 *  intro shows; folding it in keeps the ring <= 100%). */
export const guardianSecondsOn = (s: GameState, f: number): number =>
  B.K.guardianSeconds + (has(s, 'stillAir') ? B.BOON.stillAir.seconds : 0) + axes(s).guardianTime + (B.isGuardianFloor(f) ? introOf(guardianSlot(f)).ms / 1000 : 0);
export const guardianSeconds = (s: GameState): number => guardianSecondsOn(s, s.floor);
export const abilityCooldown = (s: GameState, id: AbilityId): number =>
  B.ABILITY[id].cooldown * (has(s, 'tailwind') ? B.BOON.tailwind.cooldown : 1) * mods(s).cooldown * am(s).cooldown * axes(s).cooldown;
const abilityDuration = (s: GameState, id: AbilityId): number =>
  B.ABILITY[id].duration + (id === 'overdrive' && has(s, 'quickHands') ? B.BOON.quickHands.seconds : 0) + (id === 'goldRush' ? axes(s).goldRushTime : 0);
const skyfallRate = (s: GameState): number =>
  (B.ABILITY.skyfall.mult * (has(s, 'downpour') ? B.BOON.downpour.skyfall : 1) * mods(s).burst * am(s).skyfall * (am(s).starfall ? s.combo.sky : 1) *
    axes(s).power * axes(s).k.skyfall) / B.ABILITY.skyfall.duration;
export const unitLevel = (s: GameState, u: UnitId): number => (u === 'climber' ? s.climberLevel : s.crew[u]);
/** The Climber always; an ally while it is owned and in an active slot (only those fight and level). */
export const unitUnlocked = (s: GameState, u: UnitId): boolean => u === 'climber' || fighters(s).includes(u);
/** Unlock floor of an ability for this climb's class (Stormcaller unlocks sooner). */
export const abilityUnlockFloor = (s: GameState, id: AbilityId): number =>
  id === 'goldRush' && mods(s).goldRushAt > 0 ? Math.min(mods(s).goldRushAt, B.K.abilityUnlock[id]) : B.K.abilityUnlock[id];
export const abilityUnlocked = (s: GameState, id: AbilityId): boolean => s.bestFloor >= abilityUnlockFloor(s, id);
/** Observed taps per second. Before TAP_RATE_AFTER s of play: DEFAULT_TAP_RATE once the player has tapped, 0 before (G13: an
 *  idle start must not over-weight the Climber). */
export const tapRate = (s: GameState): number =>
  s.stats.playSeconds >= B.TAP_RATE_AFTER ? s.stats.taps / s.stats.playSeconds : s.stats.taps > 0 ? B.DEFAULT_TAP_RATE : 0;

// ---------- Combo (v0.2) ----------
export const comboGrace = (s: GameState): number => B.K.comboGrace + am(s).comboGrace + axes(s).comboTime;
export const comboCap = (s: GameState): number => B.comboMult(1, am(s).comboMax + axes(s).comboCap);
/** The tap damage multiplier now. */
export const comboMultOf = (s: GameState): number => B.comboMult(s.combo.heat, am(s).comboMax + axes(s).comboCap);
/** Seconds the combo takes to fade after its grace (Twilight slows it; a comboHold item or the comboFade talent changes it). */
export const comboFade = (s: GameState): number => {
  const t = axes(s).r.procs.find((p) => p.t === 'comboFade') as { mult: number } | undefined;
  return (B.K.comboFade * (proc(s, 'comboHold')?.fade ?? 1)) / axes(s).k.comboDecay / (t ? t.mult : 1);
};
/** The combo a steady tapper holds: the cap when taps come faster than the grace window, else 1 (best-value maths). */
const expectedCombo = (s: GameState): number => (tapRate(s) * comboGrace(s) >= 1 ? comboCap(s) : 1);
/** Time passes for the combo: it holds for the grace window after the last tap, then fades linearly (partition invariant). */
function stepCombo(s: GameState, dt: number): void {
  const c = s.combo;
  const grace = comboGrace(s);
  const before = c.since;
  c.since = Math.min(B.COUNT_LIMIT, c.since + dt);
  if (c.heat <= 0) return;
  const over = Math.max(0, c.since - grace) - Math.max(0, before - grace);
  if (over <= 0) return;
  c.heat = Math.max(0, c.heat - over / comboFade(s));
  if (c.heat === 0) {
    c.chain = 0;
    endStack(s);
  }
}
const breakCombo = (s: GameState): void => {
  s.combo.heat = 0;
  s.combo.chain = 0;
  endStack(s);
};
/** Legendary procs' runtime state. Not saved: a reload resets a kill stack and the per-floor counters (shortcut: they are seconds
 *  to minutes of play; save them if a player ever loses a 60-kill stack to a reload). */
type ProcRun = { blocks: number; critTime: number; critTap: number; stack: number; standUntil: number; standReady: number };
const procRuns = new WeakMap<GameState, ProcRun>();
function runOf(s: GameState): ProcRun {
  let r = procRuns.get(s);
  if (!r) procRuns.set(s, (r = { blocks: 0, critTime: 0, critTap: 0, stack: 0, standUntil: -1, standReady: 0 }));
  return r;
}
// STATUS (order 124): the party's debuffs (status.ts). Runtime only, like the proc runs: a reload cleanses them (seconds of play).
const statusRuns = new WeakMap<GameState, StatusRun>();
export function statusOf(s: GameState): StatusRun { // exported for tests and the sim
  let r = statusRuns.get(s);
  if (!r) statusRuns.set(s, (r = newStatusRun()));
  return r;
}
/** Every debuff off (a floor clear, a floor change, a party down, an offline gap), one 'status' end event each. */
function cleanse(s: GameState, ev: GameEvent[]): void {
  const r = statusRuns.get(s);
  if (!r) return;
  for (const k of STATUS_KINDS) if (r.left[k] > 0) { r.left[k] = 0; ev.push({ t: 'status', id: k, kind: 'debuff', on: false }); }
  r.stacks = 0;
}
const endStack = (s: GameState): void => {
  const r = procRuns.get(s);
  if (r) r.stack = 0;
};
/** A tap's legendary bonuses: Emberward at full HP, Polaris's Guardian crit stack, Eventide's kill stack. */
function tapProcMult(s: GameState): number {
  let m = 1;
  const th = proc(s, 'tapHeal');
  if (th && s.party.hp >= partyMaxHp(s) * (1 - 1e-9)) m += th.fullHpTap;
  const r = procRuns.get(s);
  if (r) m += r.stack + (B.isGuardianFloor(s.floor) ? r.critTap : 0);
  return m;
}
/** True while tap() resolves its hits (Dawnwake: a Guardian finished by a tap). */
let tapping = false;

// ---------- Party ----------
export const partyMaxHp = (s: GameState): number => B.K.partyHp * axes(s).hp;
export const regenShare = (s: GameState): number => B.K.regen + am(s).regen + axes(s).regen;
const strikeEveryOn = (s: GameState, f: number): number => (B.isGuardianFloor(f) ? B.K.guardianStrikeEvery : B.K.strikeEvery) * axes(s).r.strikeEvery;
/** Damage of one strike by the enemy on floor f: atlas defence, gear and roster damage reduction, the New Moon's Shadow. */
export function strikeOn(s: GameState, f: number): number {
  const a = am(s);
  const x = axes(s);
  return B.strikeDamage(f) * a.strike * (B.isGuardianFloor(f) ? B.K.guardianStrike * a.guardianStrike : 1) * (1 - x.dr) * x.k.enemyDamage;
}
/** An ally's max HP (v0.3: per ally, its role and tree x the party's survival axis). */
export const crewMaxHp = (s: GameState, u?: CrewId): number =>
  B.K.crewHp * axes(s).hp * (u ? (combatOf(s, u)?.hpMult ?? ALLIES[u].hp) * allyAttrMult(u, s.roster.allies[u].rank).hp : 1); // STATS (order 87): * its CON
type HealSrc = 'ally' | 'pet' | 'song' | 'regen';
/** Heals the battle shows (Hunter 85): tagged heals pool here per source and leave as `heal` events, <= K.healEventsPerSec. */
const heals = { s: null as GameState | null, at: 0, allow: B.K.healEventsPerSec, pool: new Map<string, { src: HealSrc; who: string; amount: number; targets: Set<string> }>() };
const heal = (s: GameState, share: number, crewToo = false, src?: HealSrc, who = ''): void => {
  if (!(share > 0) || s.party.down > 0) return;
  share *= axes(s).heal; // STATS (order 87): heal power (SPI)
  const before = s.party.hp;
  s.party.hp = Math.min(partyMaxHp(s), s.party.hp + share * partyMaxHp(s));
  let healed = s.party.hp - before;
  const targets: string[] = healed > 0 ? ['climber'] : [];
  if (crewToo) for (const c of fighters(s)) {
    const m = s.party.crew[c];
    const max = crewMaxHp(s, c);
    if (m.down > 0) continue;
    const h = Math.min(max, m.hp + share * max) - m.hp;
    m.hp += h;
    if (h > 0) { healed += h; targets.push(c); }
  }
  if (!src || !(healed > 0)) return;
  if (heals.s !== s) { heals.s = s; heals.pool.clear(); heals.at = s.stats.playSeconds; heals.allow = B.K.healEventsPerSec; }
  const key = src + ':' + who;
  const e = heals.pool.get(key) ?? { src, who, amount: 0, targets: new Set<string>() };
  e.amount += healed;
  for (const t of targets) e.targets.add(t);
  heals.pool.set(key, e);
};
/** Sends the pooled heals the per-second budget allows (the rest wait and merge). */
function flushHeals(s: GameState, ev: GameEvent[]): void {
  if (heals.s !== s || heals.pool.size === 0) return;
  const now = s.stats.playSeconds;
  heals.allow = Math.min(B.K.healEventsPerSec, heals.allow + Math.max(0, now - heals.at) * B.K.healEventsPerSec);
  heals.at = now;
  for (const [k, e] of heals.pool) {
    if (heals.allow < 1) break;
    heals.allow -= 1;
    heals.pool.delete(k);
    ev.push({ t: 'heal', src: e.src, who: e.who, amount: e.amount, targets: [...e.targets] });
  }
}

// ---------- Foes (v0.3 horde) ----------
const alive = (f: Foe | undefined): f is Foe => !!f && f.hp > 0;
export const livingFoes = (s: GameState): number => s.foes.reduce((n, f) => n + (f.hp > 0 ? 1 : 0), 0);
const firstAlive = (s: GameState, from = 0): number => {
  for (let i = 0; i < s.foes.length; i++) {
    const j = (from + i) % s.foes.length;
    if (alive(s.foes[j])) return j;
  }
  return -1;
};
const bossSlot = (s: GameState): number => s.foes.findIndex((f) => f.boss && f.hp > 0);
/** A direct write to enemyHp (the dev panel, tests, a v0.2 caller) lands on the focused foe before the engine acts. */
const mirrored = new WeakMap<GameState, number>(); // the enemyHp value the engine itself last wrote
function pullMirror(s: GameState): void {
  const f = s.foes[s.focus];
  const was = mirrored.get(s);
  if (f && f.hp > 0 && was !== undefined && s.enemyHp !== was && Number.isFinite(s.enemyHp)) f.hp = Math.max(0, Math.min(f.max, s.enemyHp));
}
/** The focused foe's HP mirrors into enemyHp / enemyMaxHp (the HP bar and the v0.2 callers). */
function mirror(s: GameState): void {
  if (!alive(s.foes[s.focus])) {
    const i = firstAlive(s);
    if (i >= 0) s.focus = i;
  }
  const f = s.foes[s.focus];
  s.enemyHp = f ? Math.max(0, f.hp) : 0;
  s.enemyMaxHp = f ? f.max : 0;
  mirrored.set(s, s.enemyHp);
}
let planMemo: { key: string; plan: FloorPlan } | null = null;
/** The floor's encounter plan for this climb (cached: pure in floor, seed and the Sky Clock's night variants). */
export function planOf(s: GameState, f = s.floor): FloorPlan {
  const k = skyMods(s);
  const key = `${f}|${s.enc.seed}|${k.eliteChance}|${k.moonlit}|${k.shadow}`;
  if (planMemo?.key === key) return planMemo.plan;
  const plan = floorPlan(f, s.enc.seed, { eliteChance: k.eliteChance, moonlit: k.moonlit, shadow: k.shadow });
  planMemo = { key, plan };
  return plan;
}
const foeOf = (sp: Spawn, unit: number, boss = false): Foe => ({
  id: sp.id, hp: sp.hp * unit, max: sp.hp * unit, elite: sp.elite, boss, variant: sp.variant ?? '',
});
/** A foe's display name: the Guardian, the stage's named elite, or the band's minion. */
export function foeName(s: GameState, f: Foe): string {
  if (f.boss) return B.guardianName(s.floor);
  if (f.elite) return eliteName(s.floor);
  return `${B.bandName(s.floor)} ${B.TAG_SENTINEL}`;
}
export const enemyViews = (s: GameState): EnemyView[] =>
  s.foes.map((f, slot) => ({
    slot, sprite: f.id, kind: f.boss ? (B.isKeeperFloor(s.floor) ? 'keeper' : 'warden') : f.elite ? 'elite' : 'minion', name: foeName(s, f),
    hp: Math.max(0, f.hp), maxHp: f.max, focused: slot === s.focus, alive: f.hp > 0,
  }));

let spawnSeq = 0; // counts waves, so a tick sub-step knows whether its enemies changed
/** Wave w of the floor appears (a Guardian floor: the Guardian body + a Warden's escorts). The group's attack clock restarts with
 *  the first foe's join delay (encounters.ts startMs: 150-250 ms apart, never in sync). */
function spawnWave(s: GameState, ev: GameEvent[], w: number): void {
  const f = s.floor;
  const plan = planOf(s, f);
  const unit = B.sentinelHp(f) * skyMods(s).enemyHp;
  const g = B.isGuardianFloor(f);
  if (plan.kind === 'round') {
    const wave = plan.rounds[Math.min(w, plan.rounds.length - 1)];
    s.foes = wave.spawns.map((sp) => foeOf(sp, unit));
    s.enc.waves = plan.rounds.length;
  } else {
    const b = plan.boss!;
    const body: Foe = { id: b.sprite, hp: B.guardianHp(f) * skyMods(s).enemyHp, max: B.guardianHp(f) * skyMods(s).enemyHp, elite: false, boss: true, variant: '' };
    s.foes = [body, ...b.escorts.map((sp) => foeOf(sp, unit))];
    s.enc.waves = 1;
  }
  s.enc.wave = Math.min(w, s.enc.waves - 1);
  s.focus = 0;
  s.enemyIndex = s.enc.wave;
  const p = s.party;
  p.attack = 0;
  p.rot = 0;
  p.from = 0;
  schedule(s);
  const first = plan.kind === 'round' ? plan.rounds[s.enc.wave].spawns[0]?.startMs ?? 0 : 0;
  p.strikeIn += first / 1000;
  if (p.pend <= 0) p.guardAt = -1;
  spawnSeq++;
  mirror(s);
  ev.push({ t: 'spawn', floor: f, index: s.enc.wave, guardian: g, maxHp: s.foes[0]?.max ?? 0 });
  ev.push({ t: 'waveSpawn', wave: s.enc.wave, slots: s.foes.map((_, i) => i) });
}
/** After a load (codec): rebuild a missing or mismatched wave (keeping the Guardian timer), re-schedule a Guardian's script (a
 *  stored step is never trusted), drop a script off a Guardian floor, and clamp HP to the live maximum. */
export function resume(s: GameState): void {
  stamp++;
  const p = s.party;
  const g = B.isGuardianFloor(s.floor);
  const plan = planOf(s);
  const waves = plan.kind === 'round' ? plan.rounds.length : 1;
  const bodyOk = g ? s.foes.length >= 1 && s.foes[0].boss : s.foes.length >= 1 && !s.foes.some((f) => f.boss);
  if (!bodyOk || s.enc.wave >= waves || s.foes.every((f) => f.hp <= 0)) {
    const left = s.guardianTimeLeft;
    const strike = p.strikeIn;
    spawnWave(s, [], Math.min(s.enc.wave, waves - 1));
    if (g && left > 0) s.guardianTimeLeft = left;
    p.strikeIn = Math.min(p.strikeIn, Math.max(strike, 0.2));
  }
  s.enc.waves = waves;
  if (!g) p.boss = null;
  else if (!p.boss) p.boss = newBossState();
  if (p.boss && !p.step) {
    const strike = p.strikeIn;
    schedule(s);
    p.strikeIn = Math.min(p.strikeIn, Math.max(strike, p.tele));
  }
  if (s.focus >= s.foes.length) s.focus = 0;
  p.hp = Math.min(p.hp, partyMaxHp(s));
  for (const c of CREW_IDS) p.crew[c].hp = Math.min(p.crew[c].hp, crewMaxHp(s, c));
  mirror(s);
}
/** Taps hit this foe from now on (a tap on an enemy). */
export function focus(s: GameState, slot: number): GameEvent[] {
  stamp++;
  if (!Number.isInteger(slot) || !alive(s.foes[slot]) || slot === s.focus) return [];
  s.focus = slot;
  mirror(s);
  return [{ t: 'focus', slot }];
}

// ---------- Guardian scripts (bosses.ts) ----------
let scriptMemo: { key: string; sc: BossScript } | null = null;
function scriptOf(s: GameState): BossScript {
  const f = s.floor;
  const key = `${f}|${s.party.bossSky}`;
  if (scriptMemo?.key === key) return scriptMemo.sc;
  const sc = bossScript(guardianSlot(f), f, s.party.bossSky || undefined);
  scriptMemo = { key, sc };
  return sc;
}
/** The script's choices come from a pure hash of (climb seed, floor, move count): save-safe and partition-invariant. */
const bossRng = (s: GameState): Rng => rng((s.enc.seed ^ Math.imul(s.floor, 2654435761) ^ Math.imul((s.party.boss?.count ?? 0) + 1, 40503)) >>> 0);
/** Seconds before a Guardian's opener: its intro card (Keeper 1.2 s, Warden 0.9 s) plus a beat. */
const introDelay = (f: number): number => introOf(guardianSlot(f)).ms / 1000 + 0.5;
const hex = (c: number): string => `#${(c >>> 0).toString(16).padStart(6, '0')}`;
const toMove = (st: BossStep): B.AttackMove => ({ kind: st.kind, guard: st.guard, ...(st.twist ? { twist: st.twist } : {}) }) as B.AttackMove;

// ---------- Enemy attacks ----------
/** The move the enemy side lands next (a double's second hit is the same move). */
export const nextMove = (s: GameState): B.AttackMove => {
  if (s.party.boss && s.party.step) return toMove(s.party.step);
  const pat = B.attackPattern(s.floor);
  return pat[s.party.attack % pat.length];
};
export const nextAttack = (s: GameState): AttackKind => nextMove(s).kind;
const hired = (s: GameState, c: CrewId): boolean => s.crew[c] > 0 && fighters(s).includes(c);
/** Guard windows of a tier now: the base windows + the roster's and the Sky Clock's extra ms (GOOD never below +-110 ms). */
export function guardWin(s: GameState, tier: GuardTier): { perfect: number; good: number } {
  const w = B.K.guardTiers[tier];
  const extra = axes(s).guardMs / 1000 + petNightGuard(s);
  const r = statusRuns.get(s);
  const f = r ? guardStatusMult(r) : 1; // STATUS (order 124): Frozen narrows the windows
  return { perfect: (w.perfect + extra) * f, good: Math.max(0.11, (w.good + extra) * f) };
}
/** Who an attack kind hits now: the Climber, the rearmost standing ally, the strongest one, or everyone. */
export function attackTargets(s: GameState, kind: AttackKind): UnitId[] | 'all' {
  if (kind === 'slam') return 'all';
  if (kind === 'volley' || kind === 'stun') {
    let pick: CrewId | null = null;
    let best = -1;
    const fs = fighters(s);
    for (let i = 0; i < fs.length; i++) {
      const c = fs[i];
      if (!hired(s, c) || s.party.crew[c].down > 0) continue;
      const v = kind === 'volley' ? i : unitDps(s, c, s.crew[c]);
      if (v > best) [best, pick] = [v, c];
    }
    return pick ? [pick] : kind === 'volley' ? ['climber'] : [];
  }
  return ['climber'];
}
/** A Guardian step's targets ('climber' | 'back' | 'strongest' | 'all') on the party. */
function stepTargets(s: GameState, st: BossStep): UnitId[] | 'all' {
  if (st.targets === 'all') return 'all';
  if (st.targets === 'climber') return ['climber'];
  return attackTargets(s, st.targets === 'back' ? 'volley' : 'stun');
}
/** A Guardian script's rhythm normalised like a floor pattern (B.patternScale): its party damage per second over a long run of
 *  moves (phase 1 rotation, the same pure rng) equals the plain Guardian rhythm's, so the scripts change HOW a Guardian hits (moves,
 *  combos, signatures) and never how hard it hits per second (the atlas-tuned G10 balance). */
const scaleMemo = new Map<string, number>();
export function scriptScale(f: number, sky: GameState['party']['bossSky']): number {
  const key = `${f}|${sky}`;
  let v = scaleMemo.get(key);
  if (v !== undefined) return v;
  const sc = bossScript(guardianSlot(f), f, sky || undefined);
  const st = newBossState();
  const r = rng(f * 7919 + 1);
  let dmg = 0;
  let time = 0;
  let recover = introDelay(f) * 0; // steady state: the intro is a one-off
  for (let i = 0; i < 40; i++) {
    st.hp = 1 - i / 40; // a whole fight: phases 2 and 3 (ENRAGE) included, so the closed-form survival maths (crewSurvives) sees
    // the same average the fight deals (with phase 1 only, Idle's hold trusted Keeper 10 and looped downs there: 7 in 10 min)
    const m = sc.nextMove(st, r);
    dmg += B.K.attacks[m.kind].party * m.power * (m.twist === 'double' ? 1 : 1);
    time += recover + m.teleMs / 1000 + (m.twist === 'double' ? B.K.doubleGap : 0);
    recover = m.recoverMs / 1000;
  }
  v = dmg > 0 ? time / (B.K.guardianStrikeEvery * dmg) : 1;
  scaleMemo.set(key, v);
  return v;
}
const scaleOf = (s: GameState, f: number): number => (s.party.boss && B.isGuardianFloor(f) ? scriptScale(f, s.party.bossSky) : B.patternScale(f));
/** Party damage of a move landing on floor f now (pattern- or script-scaled, atlas defence and Guardian weight; a double splits
 *  it). */
export const attackDamage = (s: GameState, m: B.AttackMove, f = s.floor): number =>
  (strikeOn(s, f) * scaleOf(s, f) * B.K.attacks[m.kind].party) / (m.twist === 'double' ? 2 : 1);
const crewAttackDamage = (s: GameState, m: B.AttackMove, f = s.floor): number =>
  (strikeOn(s, f) * scaleOf(s, f) * B.K.attacks[m.kind].crew) / (m.twist === 'double' ? 2 : 1);
function koCrew(s: GameState, c: CrewId, seconds: number, stun: boolean, ev: GameEvent[]): void {
  const m = s.party.crew[c];
  const was = m.down > 0;
  m.down = Math.max(m.down, seconds);
  m.stun = stun && (!was || m.stun);
  if (!stun) m.hp = 0;
  if (!was) ev.push(stun ? { t: 'unitDown', unit: c, stun: true } : { t: 'unitDown', unit: c });
}
function reviveCrew(s: GameState, ev: GameEvent[]): void {
  for (const c of CREW_IDS) {
    const m = s.party.crew[c];
    if (m.down > 0 && hired(s, c)) ev.push({ t: 'unitUp', unit: c });
    m.down = 0;
    m.stun = false;
    m.hp = crewMaxHp(s, c);
  }
}
/** Schedule the next landing from now: a Guardian's next script step (its recovery, then its wind-up), else the floor pattern's
 *  move (its cooldown, then its wind-up; a jitter twist's offset from a pure hash). */
function schedule(s: GameState): void {
  const p = s.party;
  p.hits = 0;
  const bs = bossSlot(s);
  if (p.boss && bs >= 0) {
    const body = s.foes[bs];
    p.boss.hp = body.max > 0 ? body.hp / body.max : 1;
    const st = scriptOf(s).nextMove(p.boss, bossRng(s));
    p.step = st;
    p.tele = Math.max(0.2, st.teleMs / 1000);
    p.strikeIn = Math.max(0, p.recover) + p.tele;
    p.recover = st.recoverMs / 1000;
    return;
  }
  p.step = null;
  const m = nextMove(s);
  p.tele = Math.max(0.2, B.teleOf(m, s.floor) + (m.twist === 'jitter' ? B.jitterOf(s.floor * 7919 + s.stats.kills * 31 + p.attack) : 0));
  p.strikeIn = B.K.attacks[m.kind].cd * axes(s).r.strikeEvery + p.tele;
}
/** The foe that throws the next landing: the rotation's next living foe (a Guardian floor: the Guardian). */
function attacker(s: GameState): number {
  if (s.party.boss) {
    const b = bossSlot(s);
    if (b >= 0) return b;
  }
  const i = firstAlive(s, s.party.rot % Math.max(1, s.foes.length));
  return i < 0 ? 0 : i;
}
/** The wind-up starts: the telegraph (and the one-time Guard coach line). */
function telegraph(s: GameState, ev: GameEvent[]): void {
  const p = s.party;
  const m = nextMove(s);
  const st = p.boss ? p.step : null;
  p.from = attacker(s);
  p.taps = 0;
  const e: GameEvent = {
    t: 'enemyTelegraph', kind: m.kind, from: p.from, ms: Math.round(p.tele * 1000), targets: st ? stepTargets(s, st) : attackTargets(s, m.kind), guard: m.guard,
    ...((st ? st.unblockable : B.K.attacks[m.kind].unblockable) ? { unblockable: true } : {}),
    ...(m.twist ? { twist: m.twist } : {}),
    ...(m.twist === 'feint' ? { feintMs: st?.feintMs ?? Math.max(0, Math.round((p.tele - B.K.feintLead) * 1000)) } : {}),
    ...(st ? { move: st.name, vfx: st.vfx, signature: st.signature, palette: st.palette, ...(st.pulses ? { pulses: st.pulses } : {}) } : {}),
  };
  if (st) ev.push({ t: 'bossMove', move: st.moveId, name: st.name, vfx: st.vfx, palette: st.palette.map(hex).join(','), signature: st.signature });
  ev.push(e);
  // The shield rises with the move's signature cast (the phase-2 entry), never refilled by a later cast in the rotation: measured,
  // a refill every ~2.5 s left a 5-taps/s Active player hitting x0.25 for the rest of the fight (Keeper 10 downed it at par).
  if (st?.mechanic?.t === 'shield' && st.signature && p.armour === 0) {
    p.armour = st.mechanic.armour;
    ev.push({ t: 'shield', armour: p.armour, broken: false });
  }
  if (!s.guardTip) {
    s.guardTip = true;
    ev.push({ t: 'coach', id: 'guard', text: B.TEXT.guardTip });
  }
}
/** An attack lands: it resolves one GOOD window later (a Guard may still come late); then the next landing is scheduled (a double
 *  lands its second hit K.doubleGap later, with its own window). */
function land(s: GameState, atMs: number, ev: GameEvent[]): void {
  const p = s.party;
  const m = nextMove(s);
  p.pendKind = m.kind;
  p.pendTier = m.guard;
  p.pend = guardWin(s, m.guard).good;
  p.landMs = atMs;
  p.pstep = p.boss ? p.step : null;
  p.pfrom = p.from;
  if (m.twist === 'double' && p.hits === 0) {
    p.hits = 1;
    p.tele = B.K.doubleGap;
    p.strikeIn = B.K.doubleGap;
    ev.push({ t: 'enemyTelegraph', kind: m.kind, from: p.from, ms: Math.round(B.K.doubleGap * 1000), targets: p.pstep ? stepTargets(s, p.pstep) : attackTargets(s, m.kind), guard: m.guard, twist: 'double' });
    return;
  }
  if (!p.boss) p.attack = (p.attack + 1) % B.attackPattern(s.floor).length;
  p.rot++;
  schedule(s);
}
/** The Guard result for the pending attack: PERFECT / GOOD by the distance between the armed Guard and the landing. */
function guardResult(s: GameState): GuardResult {
  const p = s.party;
  if (p.guardAt < 0 || !p.pendTier) return 'none';
  const w = guardWin(s, p.pendTier);
  const d = Math.abs(p.guardAt - p.landMs) / 1000;
  return d <= w.perfect + 1e-9 ? 'perfect' : d <= w.good + 1e-9 ? 'good' : 'none';
}
/** The pending attack resolves: Guard result, mechanics, damage to the party and allies, venom, stun, knock-outs, a counter. */
function resolveAttack(s: GameState, r: Rng, ev: GameEvent[]): void {
  const p = s.party;
  const kind = p.pendKind as AttackKind;
  const st = p.pstep;
  const move: B.AttackMove = st ? toMove(st) : { kind, guard: (p.pendTier || 'normal') as B.AttackMove['guard'], twist: undefined };
  if (!st) {
    const orig = B.attackPattern(s.floor).find((x) => x.kind === kind && x.guard === move.guard);
    if (orig?.twist === 'double') move.twist = 'double';
  }
  const blocked = guardResult(s);
  const from = p.pfrom;
  p.pend = 0;
  p.pendKind = '';
  p.pendTier = '';
  p.guardAt = -1;
  p.pstep = null;
  const a = B.K.attacks[kind];
  const x = axes(s);
  const wall = am(s).bulwark && overdriveOn(s); // Bulwark: Overdrive blocks every strike
  let mult = wall || blocked === 'perfect' ? 0 : (blocked === 'good' ? 1 - B.K.guardGoodCut : 1) * (p.off > 0 ? B.K.offBalanceTaken : 1);
  if (st?.mechanic) {
    const o = resolveMechanic(st.mechanic, blocked, p.taps);
    if (o.cancel) {
      mult = 0;
      p.stagger = B.K.staggerSeconds;
      ev.push({ t: 'bossMech', what: 'cancel' });
    }
    if (o.mirrorMs > 0) {
      p.mirror = o.mirrorMs / 1000;
      p.reflected = 0;
      ev.push({ t: 'bossMech', what: 'mirror', ms: o.mirrorMs });
    }
  }
  if (blocked === 'perfect' && p.armour > 0) {
    p.armour = shieldAfter(p.armour, 'perfect');
    ev.push({ t: 'shield', armour: 0, broken: true });
  }
  if (blocked !== 'none') ev.push({ t: 'guardResult', result: blocked });
  if (blocked === 'perfect' && s.gear) { // the 'perfectParry' metric (identity's parry titles, trophies and quests read it)
    const ge: GearEvent[] = [];
    bump(s.gear, 'perfectParry', 1, ge);
    for (const e of ge) ev.push({ t: 'gear', e });
  }
  const fb = mult > 0 ? proc(s, 'firstBlock') : null;
  if (fb && runOf(s).blocks < fb.strikes) { // Hearthward: the first strike(s) on every floor are blocked
    runOf(s).blocks++;
    mult = 0;
  }
  const ls = proc(s, 'lastStand');
  if (ls && s.stats.playSeconds < runOf(s).standUntil) mult *= 1 - ls.dr; // Embermantle's last stand
  const targets = st ? stepTargets(s, st) : attackTargets(s, kind);
  const power = (st ? st.power : 1) * (s.foes[from]?.elite ? B.K.eliteStrike : 1) * (1 - (x.r.answers[kind] ?? 0));
  const sr = statusRuns.get(s);
  const taken = sr ? takenMult(sr) : 1; // STATUS (order 124): Acid (the hit that applies it is not amplified by it)
  let dmg = attackDamage(s, move) * mult * power * taken;
  // Taunt (Hale's Bulwark): takes a share of the strikes aimed at the Climber, at a cut.
  let tauntDmg = 0;
  const taunt = x.r.allies.find((c) => c.signature.t === 'taunt' && s.party.crew[c.id].down <= 0 && s.crew[c.id] > 0);
  if (taunt && taunt.signature.t === 'taunt' && dmg > 0 && kind !== 'venom' && (targets === 'all' || targets.includes('climber'))) {
    tauntDmg = dmg * taunt.signature.share * (1 - taunt.signature.cut);
    dmg *= 1 - taunt.signature.share;
  }
  let crewDmg = 0;
  if (kind === 'venom') {
    if (dmg > 0) {
      const v = dmg * x.k.venomTaken;
      p.venomDps = Math.max(p.venom > 0 ? p.venomDps : 0, v / B.K.venomSeconds);
      p.venom = B.K.venomSeconds;
    }
    dmg = 0; // it lands over time
  } else p.hp = Math.max(0, p.hp - dmg);
  if (ls && p.hp > 0 && p.hp < ls.below * partyMaxHp(s)) { // Embermantle: under 30% HP, damage taken falls for a few seconds
    const pr = runOf(s);
    const now = s.stats.playSeconds;
    if (now >= pr.standReady) {
      pr.standUntil = now + ls.seconds;
      pr.standReady = now + ls.every;
    }
  }
  const cd = crewAttackDamage(s, move) * mult * power * taken;
  for (const c of fighters(s)) {
    if (!hired(s, c) || p.crew[c].down > 0) continue;
    const hitBy = cd > 0 && (targets === 'all' || targets.includes(c));
    const extra = taunt?.id === c ? tauntDmg : 0;
    if (!hitBy && !extra) continue;
    const m = p.crew[c];
    const d = (hitBy ? cd : 0) + extra;
    m.hp = Math.max(0, m.hp - d);
    crewDmg += d;
    if (m.hp <= 1e-9) koCrew(s, c, B.K.koSeconds, false, ev);
  }
  if (a.stun > 0 && mult > 0 && targets !== 'all') for (const t of targets) if (t !== 'climber') koCrew(s, t, a.stun, true, ev);
  ev.push({ t: 'enemyStrike', dmg, hp: p.hp, maxHp: partyMaxHp(s), from, kind, targets, blocked, crewDmg });
  // STATUS (order 124): an UNGUARDED Guardian / elite landing afflicts the party; a GOOD or PERFECT Guard, a block or a cancel stops it
  if (blocked === 'none' && mult > 0 && p.hp > 1e-9) {
    const foe = s.foes[from];
    const k = statusOfHit(st || foe?.boss ? 'guardian' : foe?.elite ? 'elite' : 'minion', st ? st.moveId : null, kind);
    if (k && afflict(statusOf(s), k)) ev.push({ t: 'status', id: k, kind: 'debuff', on: true });
  }
  if (blocked === 'perfect' && !wall) { // the counter: the enemy staggers (a Guardian's timer stops too), the combo jumps, a big crit
    p.stagger = B.K.staggerSeconds;
    const c = s.combo;
    c.heat = Math.min(1, c.heat + B.K.counterHeat);
    c.since = 0;
    c.chain++;
    const talent = x.r.procs.find((q) => q.t === 'counter') as { mult: number } | undefined;
    const amount = tapDamage(s) * comboMultOf(s) * tapCritMult(s) * B.K.counterMult * (talent ? talent.mult : 1);
    const to = targetSlot(s);
    ev.push({ t: 'hit', src: 'tap', amount, crit: true, to });
    charge(s, amount);
    hit(s, amount, r, ev, to);
  }
  if (p.hp <= 1e-9) partyDown(s, ev);
}

/** Guard windows (s) of the attack a press at game ms `atMs` is meant for, and its landing time. */
function guardTarget(s: GameState): { landAt: number; move: B.AttackMove } {
  const p = s.party;
  if (p.pend > 0) return { landAt: p.landMs, move: { kind: p.pendKind as AttackKind, guard: (p.pendTier || 'normal') as B.AttackMove['guard'] } };
  return { landAt: (s.stats.playSeconds + p.stagger + p.strikeIn) * 1000, move: nextMove(s) };
}
/** Guard (Hunter: "a really hard to use block"). See SkyEngine.guard. */
export function guard(s: GameState, atMs: number): GameEvent[] {
  stamp++;
  const p = s.party;
  if (p.down > 0 || p.off > 0 || !Number.isFinite(atMs)) return [{ t: 'guard', result: 'locked' }];
  const { landAt, move } = guardTarget(s);
  const unblockable = p.pend <= 0 && p.boss && p.step ? p.step.unblockable : B.K.attacks[move.kind].unblockable;
  const inWindow = Math.abs(atMs - landAt) <= guardWin(s, move.guard).good * 1000 + 1e-6;
  if (!inWindow || p.guardAt >= 0 || unblockable) { // early, late, a second press, or an unblockable attack
    p.off = B.K.offBalance;
    p.guardAt = -1;
    return [{ t: 'guard', result: 'whiff' }, { t: 'guardResult', result: 'whiff' }];
  }
  p.guardAt = atMs;
  return [{ t: 'guard', result: 'armed' }];
}

// ---------- The pet (v0.3: any animal; Vesper = the v0.1 dragon) ----------
/** The active, hatched pet's combat numbers, or null. */
export const petOf = (s: GameState) => axes(s).r.pet;
export const dragonHatched = (s: GameState): boolean => petOf(s) !== null;
const petNightGuard = (s: GameState): number => {
  const p = axes(s).r.pet;
  return p?.extra?.t === 'nightGuard' && s.sky?.phase === 'night' ? p.extra.ms / 1000 : 0;
};
/** Seconds (or taps) between the pet's attacks: its own rhythm x gear and atlas breath speed. */
export const breathEvery = (s: GameState): number => {
  const p = petOf(s);
  if (!p) return B.K.dragonBreathEvery * am(s).breathEvery;
  return p.trigger === 'taps' ? p.every : p.every * am(s).breathEvery * axes(s).g.breathEvery;
};
/** A pet attack's share of the team damage since the last one (atlas, gear, roster pet power, the Lunar night). */
export const breathPower = (s: GameState): number => {
  const p = petOf(s);
  if (!p) return 0;
  const x = axes(s);
  const phase = p.phase && s.sky?.phase === p.phase.phase ? p.phase.mult : 1;
  return p.share * x.r.petPower * x.g.dragon * am(s).dragon * x.k.dragon * phase;
};
/** Damage of the next pet attack if it landed now. */
export const breathDamage = (s: GameState): number => breathPower(s) * s.roster.run.charge;
const guardianBreathMult = (s: GameState): number => (petOf(s)?.guardianMult ?? B.K.dragonGuardianMult) * am(s).guardianBreath;
/** Team damage feeds the pet's next attack (taps, allies and Skyfall; never the attack itself). */
const charge = (s: GameState, amount: number): void => {
  if (petOf(s)) s.roster.run.charge = Math.min(B.LIMIT, s.roster.run.charge + amount);
};

/** Power (tap damage or DPS, no Overdrive) of unit u at a level. */
function unitPower(s: GameState, u: UnitId, level: number): number {
  return u === 'climber' ? tapDamage(s, false, level) : unitDps(s, u, level);
}
/** Best value: max over unlocked units (affordable ones only with `affordable`) of (DPS-equivalent gain of +1 level) / cost.
 *  A Climber level is worth its tap gain x the observed tap rate x crit x the combo a steady tapper holds. Ties: UNIT_IDS order. */
export function bestBuy(s: GameState, affordable = false): UnitId | null {
  let best: UnitId | null = null;
  let bestV = -1;
  const tapFactor = tapRate(s) * (1 + critChance(s) * (critMult(s) - 1)) * expectedCombo(s);
  for (const u of UNIT_IDS) {
    if (!unitUnlocked(s, u)) continue;
    const l = unitLevel(s, u);
    const cost = B.levelCost(unitCostBase(s, u), l);
    if (affordable && !(s.gold >= cost)) continue;
    const gain = unitPower(s, u, l + 1) - unitPower(s, u, l);
    const v = (u === 'climber' ? gain * tapFactor : gain) / cost;
    if (v > bestV) {
      bestV = v;
      best = u;
    }
  }
  return best;
}

/** Team DPS now as the economy sees it: allies plus taps at the observed rate (crit, steady combo). */
const teamDps = (s: GameState): number =>
  crewDps(s) + tapRate(s) * tapDamage(s, false) * (1 + critChance(s) * (critMult(s) - 1)) * expectedCombo(s);
/** Gold the next `sec` seconds should bring: kill gold arrives at kills, so on a Guardian only its fall inside the window counts
 *  (a Guardian floor pays nothing until then); on a round floor, gold per HP x team DPS. */
export function incomeWithin(s: GameState, sec: number): number {
  const dps = teamDps(s);
  if (!(dps > 0)) return 0;
  const f = s.floor;
  if (B.isGuardianFloor(f)) {
    const b = bossSlot(s);
    return b >= 0 && s.foes[b].hp / dps <= sec ? B.enemyGold(f) * baseGoldMult(s) : 0;
  }
  return dps * sec * (B.floorGold(f) / B.floorHp(f)) * baseGoldMult(s);
}
// AUTOBUY (order 90). The policy is autobuy.ts (pure); this is its snapshot of the state, built from the engine's own value function.
/** What auto-buy sees: each unlocked unit's power (the Climber's tap damage x observed tap rate x crit x combo, as bestBuy values it). */
function autoEnv(s: GameState, hold: number): AutoEnv {
  const tapFactor = tapRate(s) * (1 + critChance(s) * (critMult(s) - 1)) * expectedCombo(s);
  return {
    gold: s.gold,
    hold,
    units: UNIT_IDS.filter((u) => unitUnlocked(s, u)).map((id) => ({
      id,
      level: unitLevel(s, id),
      base: unitCostBase(s, id),
      power: (level: number) => unitPower(s, id, level) * (id === 'climber' ? tapFactor : 1),
    })),
    income: (sec) => incomeWithin(s, sec),
    saveSeconds: B.K.autoSaveSeconds,
  };
}
export const autoBuyPlan = (s: GameState, hold = s.autoReserve * s.gold): AutoPlan => planAutoBuy(autoEnv(s, hold));
/** Auto-buy's next move (G13, order 90): see planAutoBuy. `buy` = the unit it would buy a run of levels of now, `saving` = the unit it
 *  is waiting on because the next K.autoSaveSeconds of income covers the gap. */
export function autoBuyTarget(s: GameState): { buy: UnitId | null; saving: UnitId | null } {
  const p = autoBuyPlan(s);
  return { buy: p.act === 'buy' ? p.step.unit : null, saving: p.act === 'save' ? p.step.unit : null };
}
/** Set the share of gold auto-buy never spends. Only the allowed fractions (balance AUTO_RESERVES) take; anything else is ignored. */
export function setAutoReserve(s: GameState, r: number): void {
  if ((B.AUTO_RESERVES as readonly number[]).includes(r)) s.autoReserve = r;
}

/** Levels and gold the current buy mode would buy for unit u. */
export function buyQuote(s: GameState, u: UnitId): { count: number; cost: number } {
  const base = unitCostBase(s, u);
  const l = unitLevel(s, u);
  if (s.buyMode === 'max') {
    const n = B.maxAffordable(base, l, s.gold);
    return { count: n, cost: n === 0 ? B.levelCost(base, l) : B.costOf(base, l, n) };
  }
  return { count: s.buyMode, cost: B.costOf(base, l, s.buyMode) };
}

export const canReforge = (s: GameState): boolean => s.bestFloor >= B.REFORGE_FLOOR && sparksFor(s) >= 1;
export const sparksFor = (s: GameState): number => B.sparksForFloor(s.climbBestFloor);

// ---------- Floors, kills ----------
function raiseBest(s: GameState, floor: number, ev: GameEvent[]): void {
  if (floor > s.climbBestFloor) s.climbBestFloor = floor;
  if (floor <= s.bestFloor) return;
  const old = s.bestFloor;
  s.bestFloor = floor;
  ev.push({ t: 'newBest', floor });
  for (const c of CREW_IDS) {
    const f = B.unitUnlockFloor(c);
    if (f > 1 && f > old && f <= floor) ev.push({ t: 'unlock', what: 'crew', id: c });
  }
  for (const a of ABILITY_IDS) {
    const f = abilityUnlockFloor(s, a);
    if (f > old && f <= floor) ev.push({ t: 'unlock', what: 'ability', id: a });
  }
  if (B.REFORGE_FLOOR > old && B.REFORGE_FLOOR <= floor) ev.push({ t: 'unlock', what: 'reforge', id: 'reforge' });
  for (const m of B.K.milestones) {
    if (m.floor <= floor && !s.milestones.includes(m.floor)) {
      s.milestones.push(m.floor);
      s.embers += m.embers;
      ev.push({ t: 'milestone', floor: m.floor, embers: m.embers });
    }
  }
}

/** Arrive on a floor: wave 0, fresh Guardian timer and script, full party HP, records. */
function arrive(s: GameState, floor: number, ev: GameEvent[]): void {
  floor = Math.min(floor, B.maxFloor()); // a forged farming save at the top floor must not challenge past it
  s.floor = floor;
  s.enc.pause = 0;
  s.enc.tally = newTally(s.stats.playSeconds * 1000);
  const pr = procRuns.get(s);
  if (pr) { pr.blocks = 0; pr.critTime = 0; pr.critTap = 0; } // Hearthward and Polaris count per floor / per Guardian fight
  const g = B.isGuardianFloor(floor);
  const p = s.party;
  s.guardianTimeLeft = g ? guardianSeconds(s) : 0;
  if (p.down <= 0) p.hp = partyMaxHp(s);
  p.venom = 0;
  cleanse(s, ev); // STATUS (order 124)
  p.stagger = 0;
  p.armour = 0;
  p.mirror = 0;
  p.reflected = 0;
  if (p.pstep) { // a Guardian's landing still in its Guard window when the floor changes: the Guardian is gone, the attack fizzles
    p.pend = 0;
    p.pendKind = '';
    p.pendTier = '';
    p.pstep = null;
    p.guardAt = -1;
  }
  p.boss = g ? newBossState() : null;
  p.step = null;
  p.bossSky = g ? s.sky?.phase ?? '' : '';
  p.recover = g ? introDelay(floor) : 0;
  reviveCrew(s, ev);
  raiseBest(s, floor, ev);
  spawnWave(s, ev, 0);
  if (g) {
    ev.push({ t: 'guardianStart', floor, seconds: s.guardianTimeLeft });
    const slot = guardianSlot(floor);
    const card = introOf(slot);
    ev.push({ t: 'bossIntro', slot, name: card.name, title: card.title, teaser: card.teaser });
    const od = proc(s, 'guardianOverdrive');
    if (od && abilityUnlocked(s, 'overdrive')) s.abilities.overdrive.active = Math.max(s.abilities.overdrive.active, od.seconds);
  }
}

/** The floor-clear hold for the live loop (runtime; the app sets it, 0 = none: tests, sims that opt out, catch-up batches). */
let clearHoldMs = 0;
/** BREAK (order 109): Infinity = the manual break (the next floor waits for startNextFloor); disarming it (0 or a timed hold)
 *  ends a break already on screen at the next tick, so catch-up batches and Auto-continue never stall on one. */
export function setClearHold(ms: number): void {
  clearHoldMs = ms === Infinity ? Infinity : Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5000) : 0;
}
/** BREAK (order 127): the CAMP before the first fight of a session. Runtime only (a reload camps again, so a save taken in camp is the
 *  plain fight state): nothing ticks, taps do nothing, the view hides the foes; startNextFloor starts the floor afresh. */
const camps = new WeakSet<GameState>();
export function setCamp(s: GameState, on: boolean): void {
  if (on) camps.add(s);
  else camps.delete(s);
}
/** BREAK (order 109): the player's NEXT FLOOR (also ends a timed hold early); in camp (order 127), FIGHT: this floor afresh.
 *  [] when nothing is waiting. */
export function startNextFloor(s: GameState): GameEvent[] {
  stamp++;
  const ev: GameEvent[] = [];
  if (camps.delete(s) && !(s.enc.pause > 0)) arrive(s, s.floor, ev);
  else if (s.enc.pause > 0) afterClear(s, ev);
  return ev;
}
/** Tally sums stay finite (the save codec refuses Infinity): capped at the game's LIMIT. */
const capT = (x: number): number => (x < B.LIMIT ? x : B.LIMIT);
/** Share of a kill's gold held back for the Floor Bounty on this floor (round x1, mini-boss x2, boss x3). */
const bountyShareOf = (floor: number): number => B.K.bountyShare * B.K.bountyMult[labelOf(floor).badge];
function clearFloor(s: GameState, ev: GameEvent[]): void {
  cleanse(s, ev); // STATUS (order 124): a clear cleanses every debuff (before the CLEARED beat)
  const t = s.enc.tally;
  const label = labelOf(s.floor).badge;
  const bounty = Math.max(0, Math.min(B.horizon().gold - s.gold, t.bounty));
  if (bounty > 0) {
    s.gold += bounty;
    t.gold = capT(t.gold + bounty);
    ev.push({ t: 'gold', amount: bounty, src: 'bounty' });
  }
  t.combo = Math.max(t.combo, s.combo.chain);
  ev.push({ t: 'floorClear', floor: s.floor, label, gold: t.gold, bounty, dmg: t.dmg, kills: t.kills, crits: t.crits, bestHit: t.bestHit,
    timeMs: Math.max(0, Math.round(s.stats.playSeconds * 1000 - t.start)), combo: t.combo });
  ev.push({ t: 'encounterClear', label });
  if (clearHoldMs > 0) { // the CLEARED beat: everything stands still, the next floor spawns when it ends (tick)
    for (const f of s.foes) f.hp = 0; // escorts scatter now
    s.enc.pause = clearHoldMs / 1000;
    return;
  }
  afterClear(s, ev);
}
/** Where a clear leads (the hold floor, a farming repeat, the next floor); at the clear or at the end of its hold. */
function afterClear(s: GameState, ev: GameEvent[]): void {
  s.enc.pause = 0;
  const hold = s.party.hold;
  if (hold > 0 && s.floor >= hold) { // holding after a down: repeat the hold floor until a tap or more crew power
    s.farming = false;
    s.farmClears = 0;
    return arrive(s, hold, ev);
  }
  if (s.farming) {
    s.farmClears++;
    if (s.farmClears >= B.K.autoRetryClears) {
      s.farming = false;
      s.farmClears = 0;
      arrive(s, s.floor + 1, ev);
    } else arrive(s, s.floor, ev);
  } else arrive(s, Math.min(s.floor + 1, B.maxFloor()), ev); // the top floor repeats as farming
}

/** Base gold of one foe: a round floor's gold split by HP, the Guardian's own, an escort's half-Sentinel. */
function foeGold(s: GameState, f: Foe): number {
  const fl = s.floor;
  if (f.boss) return B.enemyGold(fl);
  if (B.isGuardianFloor(fl)) return B.sentinelGold(fl) * B.K.encounter.escortHp;
  return (B.floorGold(fl) * f.max) / (B.floorHp(fl) * skyMods(s).enemyHp);
}

function killFoe(s: GameState, i: number, r: Rng, ev: GameEvent[]): void {
  const f = s.foes[i];
  const fl = s.floor;
  f.hp = 0;
  s.stats.kills++;
  ev.push({ t: 'kill', floor: fl, guardian: f.boss, slot: i, elite: f.elite, id: f.id });
  // Regen per kill scales with the foe's worth in normal enemies (<= 1): a wave of four small minions heals what one Sentinel did,
  // so a floor heals as much as the v0.2 floor of 5 Sentinels whatever its group sizes.
  heal(s, regenShare(s) * Math.min(1, f.max / (B.sentinelHp(fl) * skyMods(s).enemyHp)), true, 'regen', 'party');
  const combo = proc(s, 'comboGold');
  let amount = foeGold(s, f) * baseGoldMult(s) * (s.abilities.goldRush.active > 0 ? abilityMult(s, 'goldRush') : 1) *
    (combo && s.combo.chain >= combo.comboAt ? 1 + combo.gold : 1);
  let src: 'kill' | 'lucky' = 'kill';
  const lucky = luckyChance(s); // STATS (order 87): the Lucky Find Boon + LCK
  if (lucky > 0 && r() < lucky) {
    amount *= B.BOON.luckyFind.mult;
    src = 'lucky';
  }
  const bounty = proc(s, 'bounty');
  if (bounty && r() < bounty.chance) amount *= bounty.mult;
  if (f.boss && tapping && combo) amount *= combo.guardianTapGold; // Dawnwake: a Guardian finished by a tap
  const ks = proc(s, 'killStack');
  if (ks) {
    const pr = runOf(s);
    if (s.combo.chain >= ks.comboAt) pr.stack = Math.min(ks.cap, pr.stack + ks.perKill); // Eventide: until the combo breaks
  }
  const t = s.enc.tally;
  amount = Math.min(amount, B.horizon().gold); // past the horizon a kill can be Infinity: Infinity - Infinity would be NaN
  const held = amount * bountyShareOf(fl); // the Floor Bounty share, paid at the clear
  t.bounty = capT(t.bounty + held);
  amount -= held;
  t.kills++;
  t.gold = capT(t.gold + amount);
  s.gold += amount; // FAULT-SEAM:gold-award
  s.gold = Math.min(s.gold, B.horizon().gold);
  ev.push({ t: 'gold', amount, src });
  if (f.boss) {
    s.stats.guardianKills++;
    ev.push({ t: 'guardianKill', floor: fl });
    if (fl > s.atlas.paidTo) { // one Sky Atlas pick per Guardian floor per climb (G11.2)
      s.atlas.paidTo = fl;
      s.atlas.points += 1; // FAULT-SEAM:boon-offer
      ev.push({ t: 'atlasPoint', floor: fl, points: s.atlas.points });
    }
    return clearFloor(s, ev); // the escorts scatter
  }
  if (livingFoes(s) > 0) return mirror(s);
  if (s.enc.wave + 1 < s.enc.waves) return spawnWave(s, ev, s.enc.wave + 1);
  clearFloor(s, ev);
}

/** The foe a tap (or a pet attack, or a counter) hits: the focused one, else the first living one. */
const targetSlot = (s: GameState, slot = s.focus): number => (alive(s.foes[slot]) ? slot : firstAlive(s));
/** Damage a foe takes per point dealt: the Guardian's Sky Clock affinity and shield, bosses and elites x the roster's bossDamage. */
function takeOf(s: GameState, f: Foe): number {
  let t = 1;
  if (f.boss) {
    if (s.party.bossSky) t *= bossAffinityMods(guardianSlot(s.floor), s.party.bossSky).damageTaken || 1;
    if (s.party.armour > 0) {
      const st = s.party.step ?? s.party.pstep;
      t *= st?.mechanic?.t === 'shield' ? st.mechanic.take : 0.25;
    }
  }
  if (f.boss || f.elite) t *= axes(s).r.bossDamage;
  return t;
}
/** A discrete hit (a tap, a pet attack, a counter) with overkill carry to the next living foe, wave and floor (<= KILLS_PER_CALL
 *  kills). */
function hit(s: GameState, amount: number, r: Rng, ev: GameEvent[], slot = s.focus): void {
  if (s.enc.pause > 0 || !(amount > 0)) return;
  s.enc.tally.dmg = capT(s.enc.tally.dmg + amount);
  s.enc.tally.bestHit = capT(Math.max(s.enc.tally.bestHit, amount));
  let kills = 0;
  let to = slot;
  while (amount > 0 && kills < B.KILLS_PER_CALL) {
    const i = targetSlot(s, to);
    if (i < 0) break;
    const f = s.foes[i];
    const take = takeOf(s, f);
    const before = f.boss ? f.hp / f.max : 1;
    if (amount * take < f.hp) {
      f.hp -= amount * take;
      if (f.boss) bossPhaseCheck(s, before, f, ev);
      break;
    }
    amount -= f.hp / take;
    killFoe(s, i, r, ev);
    kills++;
    to = s.focus;
  }
  mirror(s);
}
function bossPhaseCheck(_s: GameState, before: number, f: Foe, ev: GameEvent[]): void {
  const a = phaseOf(before);
  const b = phaseOf(f.hp / f.max);
  if (b > a) ev.push({ t: 'bossPhase', phase: b as 2 | 3 });
}

// ---------- Continuous damage: every ally on its own target (exact sub-steps end at the first foe death) ----------
const RATE = new Float64Array(16);
/** The foe an ally aims at now, by its role's target (front / back / boss-or-elite / lowest HP). */
function aimOf(s: GameState, target: string): number {
  const n = s.foes.length;
  if (target === 'back') {
    for (let i = n - 1; i >= 0; i--) if (alive(s.foes[i])) return i;
    return -1;
  }
  if (target === 'boss') {
    for (let i = 0; i < n; i++) if (alive(s.foes[i]) && (s.foes[i].boss || s.foes[i].elite)) return i;
  }
  if (target === 'low') {
    let pick = -1;
    let low = Infinity;
    for (let i = 0; i < n; i++) {
      const f = s.foes[i];
      if (alive(f) && f.hp / f.max < low) [low, pick] = [f.hp / f.max, i];
    }
    return pick;
  }
  return firstAlive(s);
}
/** Fills RATE (damage per second each foe takes now, take multipliers applied); returns the allies' raw DPS (for the crew hit and
 *  the pet's charge) and the Skyfall DPS. A signature that spreads damage (splash, chain, cleave, split) adds rates to other foes. */
function fillRates(s: GameState, out: { crew: number; sky: number; limit: number }): void {
  const n = s.foes.length;
  for (let i = 0; i < n; i++) RATE[i] = 0;
  out.crew = 0;
  out.sky = 0;
  out.limit = Infinity;
  const x = axes(s);
  const combo = comboMultOf(s);
  const ac = x.r.procs.find((p) => p.t === 'allyCombo') as { perStep: number; below: number; penalty: number } | undefined;
  const allyCombo = ac ? (combo >= ac.below ? 1 + ac.perStep * (combo - 1) * 10 : 1 - ac.penalty) : 1;
  const sr = statusRuns.get(s);
  const sm = sr ? crewStatusMult(sr) : 1; // STATUS (order 124): Frozen and Weaken
  for (const c of x.r.allies) {
    if (!(s.crew[c.id] > 0) || s.party.crew[c.id].down > 0) continue;
    const dps = unitDps(s, c.id, s.crew[c.id]) * sm;
    if (!(dps > 0)) continue;
    const t = aimOf(s, c.target);
    if (t < 0) continue;
    out.crew += dps;
    const sig = c.signature;
    let main = dps * allyCombo;
    const tf = s.foes[t];
    swing(s, c, dps * allyCombo, t);
    if ((tf.boss || tf.elite) && c.boss !== 1) main *= c.boss;
    if (sig.t === 'bossHit' && (tf.boss || tf.elite)) main *= sig.mult;
    if (sig.t === 'bleed') main *= 1 + sig.share;
    if (sig.t === 'comboDamage') main *= 1 + Math.min(sig.cap, sig.perStep * (combo - 1) * 10);
    if (sig.t === 'execute') {
      // At or within float slack of the threshold counts as under it: a foe that lands exactly on 25% (or 1 ulp above) would
      // otherwise make the step to the threshold 0 s long, every sub-step, and freeze the fight (red-team 2026-11-14, CRITICAL).
      if (tf.hp <= sig.below * tf.max * (1 + 1e-9)) main *= sig.mult;
      else if (main > 0) out.limit = Math.min(out.limit, (tf.hp - sig.below * tf.max) / (main * takeOf(s, tf))); // the rate jumps there
    }
    RATE[t] += main * takeOf(s, tf);
    if (sig.t === 'splash' || sig.t === 'chain' || sig.t === 'split' || sig.t === 'cleave') {
      let k = 0;
      for (let j = 0; j < n; j++) {
        if (j === t || !alive(s.foes[j])) continue;
        let share = 0;
        if (sig.t === 'splash') share = sig.share;
        else if (sig.t === 'chain') share = k < sig.jumps ? sig.falloff ** (k + 1) : 0;
        else if (sig.t === 'split') share = k < sig.extra ? sig.share / sig.every : 0;
        else share = k < sig.targets - 1 ? 1 : 0;
        k++;
        if (share > 0) RATE[j] += dps * share * takeOf(s, s.foes[j]);
      }
    }
  }
  if (s.abilities.skyfall.active > 0 && out.crew > 0) { // Skyfall: the meteor storm hits the whole group
    out.sky = liveCrewDps(s) * skyfallRate(s);
    for (let j = 0; j < n; j++) if (alive(s.foes[j])) RATE[j] += out.sky * takeOf(s, s.foes[j]);
  }
}
const RATES_OUT = { crew: 0, sky: 0, limit: Infinity };
/** Cosmetic swings (contract allyAttack): runtime only, never saved. Each active ally banks its DPS and target per sub-step; tick()
 *  emits one allyAttack per `every` seconds of its rhythm with the damage banked since the last one. */
interface Swing { id: string; every: number; t: number; d: number; to: number; rate: number }
const swings = new WeakMap<GameState, Swing[]>();
function swing(s: GameState, c: AllyCombat, dps: number, to: number): void {
  let list = swings.get(s);
  if (!list) swings.set(s, (list = []));
  let w = list.find((x) => x.id === c.id);
  if (!w) list.push((w = { id: c.id, every: c.every, t: 0, d: 0, to, rate: 0 }));
  w.every = c.every;
  w.to = to;
  w.rate = dps;
}
function swingStep(s: GameState, step: number, ev: GameEvent[]): void {
  const list = swings.get(s);
  if (!list) return;
  for (const w of list) {
    if (!(w.rate > 0)) continue;
    w.t += step;
    w.d += w.rate * step;
    if (w.t >= w.every) {
      ev.push({ t: 'allyAttack', ally: w.id, dmg: w.d, target: w.to });
      w.t -= w.every * Math.floor(w.t / w.every);
      w.d = 0;
    }
    w.rate = 0;
  }
}

// ---------- Guardian fail and party down ----------
/** Embers for a lost Guardian (once per Guardian floor per climb) and the stat. */
function payGuardianLoss(s: GameState, g: number): { embers: number; dealt: number } {
  const b = bossSlot(s);
  const body = b >= 0 ? s.foes[b] : null;
  const dealt = body ? Math.min(1, Math.max(0, 1 - body.hp / body.max)) : 1;
  let embers = 0;
  if (g > s.embersPaidTo) {
    embers = Math.max(1, Math.floor(B.K.embersPerFail * dealt));
    s.embers += embers;
    s.embersPaidTo = g;
  }
  s.stats.guardianFails++;
  return { embers, dealt };
}

/** The timer-expiry path (public: the app's test hook and the sim feed its events to gear and the roster). */
export function failGuardian(s: GameState): GameEvent[] {
  const ev = failGuardianInner(s);
  afterCall(s, ev, () => 0.5, 0);
  return ev;
}
function failGuardianInner(s: GameState): GameEvent[] {
  stamp++;
  if (!B.isGuardianFloor(s.floor)) throw new Error(`failGuardian: floor ${s.floor} is not a Guardian floor`);
  const ev: GameEvent[] = [];
  const g = s.floor;
  const { embers, dealt } = payGuardianLoss(s, g);
  s.farming = true;
  s.farmClears = 0;
  s.floor = g - 1; // FAULT-SEAM:fail-drop
  ev.push({ t: 'guardianFail', floor: g, embers, dealt });
  arrive(s, s.floor, ev);
  return ev;
}

/** The highest floor below `from` that the crew survives alone (1 at worst). */
/** HP reached 0: knock back K.knockback floors (0: a down costs time, never floors), clear the combo, and pause combat for the
 *  Downed moment. The hold is set to the floor it fell on: with no tap since, the party holds the line there (HP never under
 *  K.holdLineHp, so an idle phone never chains downs or loses a floor) and climbs on only into floors the crew survives alone. A
 *  Guardian lost this way pays its Embers like a timer fail. */
function partyDown(s: GameState, ev: GameEvent[]): void {
  if (s.party.hold > 0 && s.floor <= s.party.hold) { // holding the line (a tap clears the hold: active fights can still be lost)
    s.party.hp = Math.max(s.party.hp, partyMaxHp(s) * B.K.holdLineHp);
    return;
  }
  const from = s.floor;
  if (B.isGuardianFloor(from)) {
    payGuardianLoss(s, from);
    ev.push({ t: 'guardianFail', floor: from, embers: 0, dealt: 0 }); // feeds quests/eggs; the Embers were paid above
    ev.pop();
  }
  const to = Math.max(1, from - B.K.knockback);
  breakCombo(s);
  cleanse(s, ev); // STATUS (order 124)
  s.farming = false;
  s.farmClears = 0;
  s.party.hold = Math.max(1, from - B.K.knockback);
  s.party.holdDps = crewDps(s);
  ev.push({ t: 'partyDown', fromFloor: from, toFloor: to });
  const p = s.party;
  p.pend = 0;
  p.pendKind = '';
  p.pstep = null;
  p.guardAt = -1;
  p.off = 0;
  arrive(s, to, ev);
  p.hp = 0;
  p.down = B.K.downSeconds;
}
function partyUp(s: GameState, ev: GameEvent[]): void {
  s.party.down = 0;
  if (s.party.hold > 0 && s.floor > s.party.hold) arrive(s, s.party.hold, ev); // no tap: park on the safe floor
  s.party.hp = partyMaxHp(s);
  s.party.attack = 0;
  schedule(s);
  reviveCrew(s, ev);
  ev.push({ t: 'partyUp', floor: s.floor });
}
/** Crew-only DPS for survival maths: no taps or abilities; the pet's attacks as a steady share. */
export const crewAloneDps = (s: GameState): number => crewDps(s) * (1 + breathPower(s));
/** Holding = a safe climb: the party moves on only to floors its crew survives alone (G12; an idle phone never loops downs). */
function raiseHold(s: GameState): void {
  const p = s.party;
  const dps = crewAloneDps(s);
  for (let i = 0; i < 10 && p.hold < B.maxFloor() && crewSurvives(s, p.hold + 1, dps); i++) p.hold++;
}
// ---------- Time ----------
function stepAbilities(s: GameState, dt: number, ev: GameEvent[]): void {
  for (const id of ABILITY_IDS) {
    const a = s.abilities[id];
    if (a.active > 0) {
      a.active = Math.max(0, a.active - dt);
      if (a.active === 0) ev.push({ t: 'abilityEnd', id });
    }
    if (a.cooldown > 0) {
      a.cooldown = Math.max(0, a.cooldown - dt);
      if (a.cooldown === 0) ev.push({ t: 'abilityReady', id });
    }
  }
}
function cutCooldowns(s: GameState, seconds: number, ev: GameEvent[]): void {
  for (const id of ABILITY_IDS) {
    const a = s.abilities[id];
    if (a.cooldown > 0) {
      a.cooldown = Math.max(0, a.cooldown - seconds);
      if (a.cooldown === 0) ev.push({ t: 'abilityReady', id });
    }
  }
}

const SUB_EPS = 1e-12;
/** Loop guard: a tick never runs more sub-steps than this (a real one needs a handful; a forged or degenerate state could ask
 *  for endless zero-length steps). The rest of that tick's time is dropped. */
export const MAX_SUBSTEPS = 1000;
/** Sub-steps the last tick ran (a diagnostic for tests and the perf line). */
export let lastSubsteps = 0;

/** The pet attacks now: the team's damage since its last attack times its power (x on Guardians), plus its extra. */
function breathe(s: GameState, r: Rng, ev: GameEvent[], mult = 1): void {
  const pet = petOf(s);
  const crit = proc(s, 'breathCrit');
  const petCrit = pet?.extra?.t === 'petCrit' || !!crit;
  const isCrit = petCrit && r() < critChance(s) + (crit?.critBonus ?? 0);
  const bc = proc(s, 'breathCharge');
  const amount = breathDamage(s) * mult * (B.isGuardianFloor(s.floor) ? guardianBreathMult(s) : 1) * (isCrit ? critMult(s) : 1) *
    (bc && s.combo.chain >= bc.comboAt ? bc.breathMult : 1);
  s.roster.run.charge = 0;
  if (!(amount > 0) || !pet) return;
  ev.push({ t: 'breath', amount, pet: pet.id }, { t: 'petAttack', dmg: amount });
  heal(s, am(s).breathHeal, false, 'pet', pet.id);
  const x = pet.extra;
  if (x?.t === 'petHeal') heal(s, x.share * petAttrs(s).heal, false, 'pet', pet.id); // STATS (order 87): * its SPI
  if (x?.t === 'petCombo') {
    s.combo.heat = Math.min(1, s.combo.heat + x.steps / B.K.comboTaps);
    s.combo.since = 0;
  }
  if (x?.t === 'petCdr') cutCooldowns(s, x.seconds, ev);
  if (x?.t === 'chill') s.party.strikeIn += x.seconds;
  if (x?.t === 'petGold' && r() < x.chance) {
    const g = B.sentinelGold(s.floor) * x.mult * baseGoldMult(s);
    s.gold = Math.min(B.horizon().gold, s.gold + g);
    ev.push({ t: 'gold', amount: g, src: 'kill' });
  }
  hit(s, amount, r, ev, targetSlot(s));
}

export function tick(s: GameState, dt: number, r: Rng): GameEvent[] {
  stamp++;
  const ev: GameEvent[] = [];
  if (!(dt > 0) || camps.has(s)) return ev; // BREAK (order 127): the camp stands still until FIGHT
  dt = Math.min(dt, 1);
  pullMirror(s);
  if (s.enc.pause === Infinity && clearHoldMs !== Infinity) afterClear(s, ev); // BREAK (order 109): the break was disarmed
  const playBefore = s.stats.playSeconds;
  s.stats.playSeconds += dt;
  s.stats.climbSeconds += dt;
  stepCombo(s, Math.max(0, dt - s.enc.pause)); // the floor-clear hold freezes combo decay
  // One crew 'hit' per tick, first in order; its amount is the crew damage actually dealt (filled in below).
  const crewHit: GameEvent & { t: 'hit' } = { t: 'hit', src: 'crew', amount: 0, crit: false };
  ev.push(crewHit);
  // Sub-steps end where something changes the damage rate or a timer fires, so elapse() is partition-invariant.
  let left = dt;
  let steps = 0;
  const R = RATES_OUT;
  while (left > SUB_EPS && steps++ < MAX_SUBSTEPS) {
    const p = s.party;
    if (s.enc.pause > 0) { // the floor-clear hold: combat, the Guardian timer and every fight timer stand still
      const step = Math.min(left, s.enc.pause);
      s.enc.pause = s.enc.pause - step <= SUB_EPS ? 0 : s.enc.pause - step;
      left -= step;
      if (s.enc.pause === 0) afterClear(s, ev);
      continue;
    }
    if (p.down > 0) { // the Downed moment: no damage either way, timers frozen except ability cooldowns
      const step = Math.min(left, p.down);
      p.down -= step;
      stepAbilities(s, step, ev);
      if (p.down <= SUB_EPS) partyUp(s, ev);
      left -= step;
      continue;
    }
    if (p.hold > 0) raiseHold(s);
    fillRates(s, R);
    const onGuardian = B.isGuardianFloor(s.floor);
    const stag = p.stagger > 0; // a perfect Guard's stagger: the enemy (and a Guardian's timer) stand still
    const sky = s.abilities.skyfall.active;
    const rush = s.abilities.goldRush.active;
    const od = s.abilities.overdrive.active;
    const pet = petOf(s);
    const timerPet = pet !== null && pet.trigger === 'timer';
    let step = left;
    if (onGuardian && !stag) step = Math.min(step, Math.max(0, s.guardianTimeLeft));
    if (stag) step = Math.min(step, p.stagger);
    if (p.pend > 0) step = Math.min(step, p.pend);
    if (p.venom > 0) step = Math.min(step, p.venom, p.venomDps > 0 ? p.hp / p.venomDps : Infinity);
    // STATUS (order 124): a status ending changes the crew rate / Guard windows; Burn (with venom) may down the party mid-step
    const sr = statusRuns.get(s);
    const burn = sr && sr.left.burn > 0 ? burnDps(sr, partyMaxHp(s)) : 0;
    if (sr && anyStatus(sr)) step = Math.min(step, nextStatusEnd(sr), burn > 0 ? p.hp / (burn + (p.venom > 0 ? p.venomDps : 0)) : Infinity);
    if (p.mirror > 0) step = Math.min(step, p.mirror);
    for (const c of CREW_IDS) if (p.crew[c].down > 0) step = Math.min(step, p.crew[c].down);
    if (!stag && p.strikeIn > p.tele + SUB_EPS) step = Math.min(step, p.strikeIn - p.tele); // the wind-up starts
    if (sky > 0) step = Math.min(step, sky);
    if (rush > 0) step = Math.min(step, rush);
    if (od > 0) step = Math.min(step, od); // Overdrive changes the crew rate (Bulwark) and the counter
    if (timerPet) step = Math.min(step, Math.max(0, s.roster.run.petIn));
    step = Math.min(step, Math.max(SUB_EPS, R.limit)); // a rate change always lies ahead: never a 0-length step
    for (let i = 0; i < s.foes.length; i++) if (RATE[i] > 0 && s.foes[i].hp > 0) step = Math.min(step, s.foes[i].hp / RATE[i]); // the first death
    if (!stag) step = Math.min(step, Math.max(0, p.strikeIn));
    const clockMs = (playBefore + (dt - left) + step) * 1000; // game time at this sub-step's end
    if (R.sky > 0) ev.push({ t: 'hit', src: 'skyfall', amount: R.sky * step, crit: false });
    crewHit.amount += R.crew * step;
    s.enc.tally.dmg = capT(s.enc.tally.dmg + (R.crew + R.sky) * step);
    let timerSpent = onGuardian && !stag ? step : 0;
    const seq = spawnSeq;
    const floorBefore = s.floor;
    if (step > 0 && (R.crew > 0 || R.sky > 0)) {
      charge(s, (R.crew + R.sky) * step);
      // Apply every foe's rate; the ones that reach 0 die now, front first (a wave or a floor may end here).
      const bs = bossSlot(s);
      const before = bs >= 0 ? s.foes[bs].hp / s.foes[bs].max : 1;
      const foes = s.foes;
      for (let i = 0; i < foes.length; i++) if (RATE[i] > 0 && foes[i].hp > 0) foes[i].hp -= RATE[i] * step;
      if (bs >= 0 && foes[bs].hp > 0) bossPhaseCheck(s, before, foes[bs], ev);
      for (let i = 0; i < foes.length; i++) {
        if (s.foes !== foes || s.floor !== floorBefore || s.enc.pause > 0) break; // a wave or floor ended: the rest scattered with it
        // RATE > 0 = it was alive when the step began; at or under 1e-9 of its max = the step ended on its death (float slack)
        if (RATE[i] > 0 && foes[i].hp <= 1e-9 * foes[i].max) killFoe(s, i, r, ev);
      }
      mirror(s);
    }
    const held = s.enc.pause > 0; // this sub-step ended on a floor clear: its hold starts now
    if (s.floor !== floorBefore || held) timerSpent = 0;
    const seqHit = spawnSeq;
    if (B.isGuardianFloor(s.floor) && !held) {
      s.guardianTimeLeft = Math.max(0, s.guardianTimeLeft - timerSpent);
      if (s.guardianTimeLeft <= 1e-9) ev.push(...failGuardianInner(s)); // tick's own afterCall feeds it
    }
    // Timers that end on this sub-step's boundary.
    if (p.off > 0) p.off = Math.max(0, p.off - step);
    if (p.mirror > 0) p.mirror = p.mirror - step <= SUB_EPS ? 0 : p.mirror - step;
    if (stag) p.stagger = p.stagger - step <= SUB_EPS ? 0 : p.stagger - step;
    for (const c of CREW_IDS) {
      const m = p.crew[c];
      if (m.down > 0 && (m.down -= step) <= SUB_EPS) {
        m.down = 0;
        m.stun = false;
        m.hp = crewMaxHp(s, c);
        if (hired(s, c)) ev.push({ t: 'unitUp', unit: c });
      }
    }
    // Corin's song: the party heals while the combo burns high.
    for (const c of axes(s).r.allies) {
      if (c.signature.t === 'song' && s.crew[c.id] > 0 && p.crew[c.id].down <= 0 && comboMultOf(s) >= c.signature.comboAt) heal(s, c.signature.healPerSec * step * allyAttrMult(c.id, s.roster.allies[c.id].rank).heal, false, 'song', c.id); // STATS (order 87): * its SPI
    }
    if (p.venom > 0 && p.down <= 0) {
      p.hp = Math.max(0, p.hp - p.venomDps * step);
      p.venom = p.venom - step <= SUB_EPS ? 0 : p.venom - step;
      if (p.hp <= 1e-9) partyDown(s, ev);
    }
    if (sr && anyStatus(sr)) { // STATUS (order 124): Burn's damage, then the timers (a down or a clear already cleansed them)
      if (burn > 0 && p.down <= 0) {
        p.hp = Math.max(0, p.hp - burn * step);
        if (p.hp <= 1e-9) partyDown(s, ev);
      }
      for (const k of STATUS_KINDS) {
        const t = sr.left[k];
        if (t <= 0) continue;
        if (t - step > SUB_EPS) { sr.left[k] = t - step; continue; }
        sr.left[k] = 0;
        if (k === 'burn') sr.stacks = 0;
        ev.push({ t: 'status', id: k, kind: 'debuff', on: false });
      }
    }
    // A landed attack resolves when its Guard window closes.
    if (p.pend > 0 && p.down <= 0 && !held && (p.pend -= step) <= SUB_EPS) resolveAttack(s, r, ev);
    // The group's attack clock: the same wave all step, or a new one that started at the step's end.
    if (p.down <= 0 && !stag && !held && spawnSeq === seq && seqHit === seq) {
      const before = p.strikeIn;
      p.strikeIn -= step;
      if (before > p.tele + SUB_EPS && p.strikeIn <= p.tele + SUB_EPS && p.hits === 0) telegraph(s, ev);
      if (p.strikeIn <= SUB_EPS) land(s, clockMs, ev);
    }
    swingStep(s, step, ev);
    stepAbilities(s, step, ev);
    if (timerPet && petOf(s)) {
      // The pet attacks at its exact moment (a sub-step boundary), so elapse() stays partition-invariant.
      s.roster.run.petIn -= step;
      if (s.roster.run.petIn <= SUB_EPS) {
        const every = breathEvery(s);
        s.roster.run.petIn = Math.min(every, s.roster.run.petIn + every); // 1e-13 early + 3 would be 3.0000000000001: past the codec's bound
        // Dragonfall: an attack during Skyfall (Skyfall sets it off at once) lands at x dragonfallMult.
        if (s.party.down <= 0) breathe(s, r, ev, am(s).dragonfall && s.abilities.skyfall.active > 0 ? B.K.dragonfallMult : 1);
      }
    }
    left -= step;
  }
  lastSubsteps = Math.min(steps, MAX_SUBSTEPS);
  if (!(crewHit.amount > 0)) ev.splice(ev.indexOf(crewHit), 1);
  // AUTOBUY (order 90): open from the start; Steady Hands makes the passes 4x as frequent
  const autoEvery = s.summit.steadyHands >= 1 ? B.AUTO_BUY_EVERY_STEADY : B.AUTO_BUY_EVERY;
  if (s.autoBuy && Math.floor(s.stats.playSeconds / autoEvery) > Math.floor(playBefore / autoEvery)) {
    ev.push(...buyBestWhileAffordable(s));
  }
  const whole = Math.floor(s.stats.playSeconds) - Math.floor(playBefore);
  afterCall(s, ev, r, whole);
  return ev;
}

/** One auto-buy pass (the sim's bots use it too): buys per autoBuyTarget (single levels, or a run up to a x2 milestone) until it stops;
 *  it spends at most (1 - autoReserve) of the gold held at the start. Coalesced: one `buy` event per unit with the pass's total levels
 *  and cost, `auto: true`, milestone if any x2 level was crossed. Never touches atlas nodes, Summit perks, Boons, allies' slots,
 *  gear or the pet: those are the player's choices. */
export function buyBestWhileAffordable(s: GameState): GameEvent[] {
  const mode = s.buyMode;
  s.buyMode = 1;
  const hold = s.autoReserve * s.gold;
  const bought: GameEvent[] = [];
  for (let i = 0; i < 10000; i++) {
    const p = autoBuyPlan(s, hold);
    if (p.act !== 'buy') break;
    let n = 0;
    for (let l = p.step.from; l < p.step.to; l++) {
      const e = buy(s, p.step.unit);
      if (e.length === 0) break;
      bought.push({ ...(e[0] as GameEvent & { t: 'buy' }), auto: true });
      n++;
    }
    if (n === 0) break;
  }
  s.buyMode = mode;
  const ev = coalesceAuto(bought);
  rememberAuto(s, ev, s.stats.playSeconds);
  return ev;
}

export function elapse(s: GameState, seconds: number, r: Rng): ElapseResult {
  if (!(seconds > 0)) return { events: [], offline: null };
  if (seconds < B.OFFLINE_MIN_SECONDS) {
    const ev: GameEvent[] = [];
    const n = Math.floor(seconds / B.TICK + 1e-9);
    for (let i = 0; i < n; i++) ev.push(...tick(s, B.TICK, r));
    const rest = seconds - n * B.TICK;
    if (rest > 1e-9) ev.push(...tick(s, rest, r));
    return { events: coalesceStatus(coalesceAuto(ev)), offline: null }; // AUTOBUY (order 90): one auto buy event per unit for the whole catch-up
  }
  stamp++;
  const ev: GameEvent[] = [];
  if (s.enc.pause > 0) afterClear(s, ev); // offline has no CLEARED beat
  const { result: off, farming, hold } = offlinePlan(s, seconds);
  stepAbilities(s, off.awaySeconds, ev);
  s.gold = Math.min(s.gold + off.gold, B.horizon().gold);
  breakCombo(s);
  s.combo.since = Math.min(B.COUNT_LIMIT, s.combo.since + off.awaySeconds);
  const wasDown = s.party.down > 0;
  const p = s.party;
  p.down = 0;
  p.pend = 0;
  p.pendKind = '';
  p.pendTier = '';
  p.pstep = null;
  p.guardAt = -1;
  p.off = 0;
  p.stagger = 0;
  p.venom = 0;
  cleanse(s, ev); // STATUS (order 124): the closed-form offline step has no statuses (crewSurvives); the gap ends them
  p.mirror = 0;
  reviveCrew(s, ev);
  if (hold !== s.party.hold) {
    s.party.hold = hold;
    s.party.holdDps = crewDps(s);
  }
  if (off.toFloor !== s.floor || farming !== s.farming || wasDown) {
    s.farming = farming;
    s.farmClears = 0;
    s.floor = off.toFloor;
    s.guardianTimeLeft = B.isGuardianFloor(s.floor) ? guardianSeconds(s) : 0;
    if (s.floor > s.climbBestFloor) s.climbBestFloor = s.floor;
    p.boss = B.isGuardianFloor(s.floor) ? newBossState() : null;
    p.bossSky = p.boss ? s.sky?.phase ?? '' : '';
    p.recover = p.boss ? introDelay(s.floor) : 0;
    p.armour = 0;
    spawnWave(s, ev, 0);
    if (B.isGuardianFloor(s.floor)) ev.push({ t: 'guardianStart', floor: s.floor, seconds: s.guardianTimeLeft });
  }
  s.party.hp = partyMaxHp(s);
  if (off.gold > 0) ev.push({ t: 'gold', amount: off.gold, src: 'offline' });
  ev.push({ t: 'offline', seconds: off.seconds, gold: off.gold, floorsGained: off.floorsGained });
  // Offline kills feed hero / ally / pet XP at the roster's offline share.
  const kills = Math.floor((off.seconds * crewAloneDps(s)) / Math.max(1e-300, B.sentinelHp(off.toFloor)));
  if (kills > 0) for (const e of gainXp(s.roster, [{ t: 'offline', kills: Math.min(kills, 1e6), floor: off.toFloor }])) ev.push({ t: 'roster', e });
  if (s.autoBuy) ev.push(...buyBestWhileAffordable(s)); // AUTOBUY (order 90): the away gold is spent by one coalesced pass
  return { events: ev, offline: off };
}

/** elapse() with a catch-up budget: at most `maxTicks` TICK steps now; `carry` = the seconds still owed (the app adds them to the
 *  next frame). Running it until carry is 0 equals one elapse() of the whole span; an offline gap (>= OFFLINE_MIN_SECONDS) is
 *  one closed-form step and never carries. */
export function elapseSome(s: GameState, seconds: number, r: Rng, maxTicks: number): ElapseResult & { carry: number } {
  if (!(seconds > 0)) return { events: [], offline: null, carry: 0 };
  if (seconds >= B.OFFLINE_MIN_SECONDS) return { ...elapse(s, seconds, r), carry: 0 };
  const n = Math.floor(seconds / B.TICK + 1e-9);
  const k = Math.min(n, Math.max(0, Math.floor(Number.isFinite(maxTicks) ? maxTicks : n)));
  const ev: GameEvent[] = [];
  for (let i = 0; i < k; i++) ev.push(...tick(s, B.TICK, r));
  if (k < n) return { events: coalesceStatus(coalesceAuto(ev)), offline: null, carry: seconds - k * B.TICK };
  const rest = seconds - n * B.TICK;
  if (rest > 1e-9) ev.push(...tick(s, rest, r));
  return { events: coalesceStatus(coalesceAuto(ev)), offline: null, carry: 0 };
}

/** Offline cap in hours: Long Watch rank plus the class bonus. */
export const offlineCap = (s: GameState): number => B.offlineCapHours(s.summit.longWatch, mods(s).offlineHours);

export const GUARDIAN_KO_SHARE = 0.8;
/** Pure. Can the crew alone (DPS `dps`, no taps) clear floor f from full HP: every wave dies before the group's strikes empty the
 *  party (regen per kill) and a Guardian inside its timer? Conservative: no splash or chain, every ally on one foe at a time. */
export function crewSurvives(s: GameState, f: number, dps: number): boolean {
  if (!(dps > 0)) return false;
  const max = partyMaxHp(s);
  const every = strikeEveryOn(s, f);
  const dmg = strikeOn(s, f);
  const g = B.isGuardianFloor(f);
  const unit = B.sentinelHp(f) * skyMods(s).enemyHp;
  // A Guardian's volleys and stuns knock allies out for seconds (the closed form has no KOs): it counts on GUARDIAN_KO_SHARE of the
  // crew's DPS there. Measured: without it Idle's hold trusted Keeper 10 and looped 4-7 downs in 10 min (G10.7).
  if (g) dps *= GUARDIAN_KO_SHARE;
  const bodies: number[] = [];
  if (g) bodies.push(B.guardianHp(f) * skyMods(s).enemyHp);
  else for (const w of planOf(s, f).rounds) for (const sp of w.spawns) bodies.push(sp.hp * unit);
  let hp = max;
  let time = 0;
  let carry = 0; // seconds since the last strike, carried across foes (one shared clock)
  for (const b of bodies) {
    const t = b / dps;
    time += t;
    const strikes = Math.floor((carry + t) / every + 1e-9);
    carry = carry + t - strikes * every;
    hp -= strikes * dmg;
    if (hp <= 1e-9) return false;
    hp = Math.min(max, hp + regenShare(s) * Math.min(1, b / unit) * max);
  }
  return !(g && time > guardianSecondsOn(s, f));
}

/** Pure. Crew-only climbing (the pet still attacks) from the highest floor at or below the current one that the crew
 *  survives alone, never past bestFloor or a hold, then farming there; gold x the class offline rate. A floor the crew cannot
 *  survive stops the climb on the floor below and holds there (G12: an idle phone never loops downs). */
export const offlineEarnings = (s: GameState, awaySeconds: number): OfflineResult => offlinePlan(s, awaySeconds).result;

function offlinePlan(s: GameState, awaySeconds: number): { result: OfflineResult; farming: boolean; hold: number } {
  const away = awaySeconds > 0 ? awaySeconds : 0;
  const cap = offlineCap(s) * 3600;
  const seconds = Math.min(away, cap);
  const dps = crewAloneDps(s); // no taps while away; the pet still attacks
  const gm = baseGoldMult(s) * mods(s).offlineRate * axes(s).offlineGold;
  let f = s.floor;
  let farming = s.farming;
  let hold = s.party.hold;
  let t = seconds;
  let gold = 0;
  let farmFloor = f;
  if (dps > 0) {
    if (!crewSurvives(s, f, dps)) { // the crew holds the line here, as live idle does after a down (never loses a floor)
      farming = false;
      hold = f;
    }
    for (;;) {
      const top = Math.min(s.bestFloor, hold > 0 ? hold : Infinity);
      if (f >= top) {
        farmFloor = B.isGuardianFloor(f) && f > 1 ? f - 1 : f;
        break;
      }
      const clear = B.floorHp(f) / dps;
      if (clear > t) {
        farmFloor = B.isGuardianFloor(f) && f > 1 ? f - 1 : f;
        break;
      }
      if (!crewSurvives(s, f + 1, dps)) { // the next floor would down the crew: hold here
        hold = f;
        farming = false;
        farmFloor = f;
        break;
      }
      t -= clear;
      gold += B.floorGold(f) * gm;
      f += 1;
      farming = false;
    }
    gold += (B.floorGold(farmFloor) / B.floorHp(farmFloor)) * dps * gm * t;
  }
  return {
    result: { awaySeconds: away, seconds, capped: away > cap, gold, floorsGained: Math.max(0, f - s.floor), toFloor: f },
    farming,
    hold,
  };
}

// ---------- Player actions ----------
// Counted-tap cap (GCAP "Idle By Design": not rewarding faster clicks): a token bucket on the WALL clock, which the app injects
// (the core never reads a clock). Tokens refill K.tapCap per second up to K.tapBurst. Unset (tests, the sim, test mode) = no cap.
// Runtime only: wall-clock pacing is not game state, so it is never saved.
let tapClock: (() => number) | null = null;
let tapTokens = 0;
let tapLast = 0;
export function setTapClock(fn: (() => number) | null): void {
  tapClock = fn;
  tapTokens = B.K.tapBurst;
  tapLast = fn ? fn() : 0;
}
function countTap(): boolean {
  if (!tapClock) return true;
  const now = tapClock();
  tapTokens = Math.min(B.K.tapBurst, tapTokens + (Math.max(0, now - tapLast) / 1000) * B.K.tapCap);
  tapLast = now;
  if (tapTokens < 1) return false;
  tapTokens -= 1;
  return true;
}
export function tap(s: GameState, r: Rng): GameEvent[] {
  stamp++;
  s.party.hold = 0; // a tap means the player is fighting: the climb continues
  if (s.party.down > 0 || s.enc.pause > 0 || camps.has(s)) return []; // downed, the floor-clear beat, or the camp (BREAK, order 127)
  if (!countTap()) return []; // past the counted-tap cap: the tap animates (battle.tapAt) but deals nothing
  pullMirror(s);
  const c = s.combo;
  const p = s.party;
  const ev: GameEvent[] = [];
  s.stats.taps++;
  c.chain++;
  s.enc.tally.combo = Math.max(s.enc.tally.combo, c.chain);
  c.since = 0;
  c.heat = Math.min(1, c.heat + 1 / B.K.comboTaps);
  p.taps++; // a charge-up counts the taps of its wind-up
  if (p.armour > 0) { // the shield: each tap chips its armour
    p.armour = shieldAfter(p.armour, 'tap');
    ev.push({ t: 'shield', armour: p.armour, broken: p.armour === 0 });
  }
  if (p.mirror > 0) { // mirror facets: taps reflect a share of a strike, capped
    const st = p.step ?? p.pstep;
    const m = st?.mechanic?.t === 'mirror' ? st.mechanic : { reflect: 0.08, cap: 1 };
    if (p.reflected < m.cap) {
      const share = Math.min(m.reflect, m.cap - p.reflected);
      p.reflected += share;
      const dmg = strikeOn(s, s.floor) * share;
      p.hp = Math.max(0, p.hp - dmg);
      ev.push({ t: 'enemyStrike', dmg, hp: p.hp, maxHp: partyMaxHp(s), from: Math.max(0, bossSlot(s)), kind: 'strike', targets: ['climber'], blocked: 'none', crewDmg: 0 });
      if (p.hp <= 1e-9) {
        partyDown(s, ev);
        afterCall(s, ev, r, 0);
        return ev;
      }
    }
  }
  const combo = comboMultOf(s);
  const talent = axes(s).r.procs.find((q) => q.t === 'doubleTap') as { share: number } | undefined;
  const echo = proc(s, 'echoTap');
  const twin = (has(s, 'twinStrike') && s.stats.taps % B.BOON.twinStrike.every === 0) || (echo !== null && s.stats.taps % echo.every === 0);
  const rolls = twin ? 2 : 1;
  tapping = true;
  for (let i = 0; i < rolls + (talent ? 1 : 0); i++) {
    const crit = r() < critChance(s);
    if (crit) s.enc.tally.crits++;
    const amount = tapDamage(s) * combo * (crit ? tapCritMult(s) : 1) * (i >= rolls && talent ? talent.share : 1) * tapProcMult(s);
    const pol = crit && B.isGuardianFloor(s.floor) ? proc(s, 'guardianCritTime') : null;
    if (pol) { // Polaris: each crit on a Guardian adds timer seconds (capped per fight) and tap damage (capped)
      const pr = runOf(s);
      const add = Math.max(0, Math.min(pol.seconds, pol.cap - pr.critTime));
      pr.critTime += add;
      s.guardianTimeLeft += add;
      pr.critTap = Math.min(pol.tapCap, pr.critTap + pol.tapPerCrit);
    }
    const to = targetSlot(s);
    ev.push({ t: 'hit', src: 'tap', amount, crit, to });
    charge(s, amount);
    if (crit && has(s, 'stormCharge') && s.abilities.overdrive.cooldown > 0) {
      const a = s.abilities.overdrive;
      a.cooldown = Math.max(0, a.cooldown - B.BOON.stormCharge.seconds);
      if (a.cooldown === 0) ev.push({ t: 'abilityReady', id: 'overdrive' });
    }
    const cdr = proc(s, 'critCdr');
    if (crit && cdr) cutCooldowns(s, cdr.seconds, ev);
    if (crit) heal(s, am(s).critHeal);
    const th = proc(s, 'tapHeal');
    if (th) heal(s, th.share);
    hit(s, amount, r, ev, to);
    if (s.party.down > 0) break;
  }
  // Items: a lightning strike every N taps; the Celestial chain storm hits the whole group.
  const lightning = proc(s, 'lightning');
  if (lightning && s.stats.taps % lightning.every === 0) {
    const amount = tapDamage(s) * lightning.mult;
    const to = targetSlot(s);
    ev.push({ t: 'hit', src: 'tap', amount, crit: false, to });
    hit(s, amount, r, ev, to);
  }
  const storm = proc(s, 'chainStorm');
  if (storm && s.stats.taps % (s.combo.chain >= storm.comboAt ? storm.fast : storm.every) === 0) {
    const amount = tapDamage(s) * storm.mult;
    for (let i = 0; i < s.foes.length; i++) if (alive(s.foes[i])) {
      ev.push({ t: 'hit', src: 'tap', amount, crit: false, to: i });
      hit(s, amount, r, ev, i);
    }
  }
  tapping = false;
  const bc = proc(s, 'breathCharge');
  if (bc && petOf(s)) charge(s, tapDamage(s) * bc.tapCharge);
  // A taps-trigger pet attacks every N taps.
  const pet = petOf(s);
  if (pet && pet.trigger === 'taps' && s.party.down <= 0) {
    s.roster.run.petIn -= 1;
    if (s.roster.run.petIn <= 0) {
      s.roster.run.petIn = breathEvery(s);
      breathe(s, r, ev);
    }
  }
  afterCall(s, ev, r, 0);
  return ev;
}

export function buy(s: GameState, u: UnitId): GameEvent[] {
  stamp++;
  if (!unitUnlocked(s, u)) return [];
  const q = buyQuote(s, u);
  if (q.count <= 0 || !(s.gold >= q.cost)) return [];
  const before = unitLevel(s, u);
  s.gold = Math.max(0, s.gold - q.cost);
  const after = before + q.count;
  if (u === 'climber') s.climberLevel = after;
  else setAllyLevel(s, u, after);
  const milestone = Math.floor(after / B.MILESTONE_LEVELS) > Math.floor(before / B.MILESTONE_LEVELS);
  return [{ t: 'buy', unit: u, levels: q.count, cost: q.cost, milestone }];
}
/** The roster's copy of the climb levels follows state.crew (the source) after every engine call. */
export function syncLevels(s: GameState): void {
  const al = s.roster.allies;
  for (const c of CREW_IDS) {
    if (al[c].owned) { if (al[c].level !== s.crew[c]) al[c].level = s.crew[c]; } else if (s.crew[c] !== 0) s.crew[c] = 0;
  }
}
/** Climb levels live in state.crew; the roster's copy is a mirror for its screens. */
function setAllyLevel(s: GameState, u: CrewId, level: number): void {
  s.crew[u] = level;
  if (s.roster.allies[u].owned) s.roster.allies[u].level = level;
}

export function useAbility(s: GameState, id: AbilityId): GameEvent[] {
  stamp++;
  const a = s.abilities[id];
  if (!abilityUnlocked(s, id) || a.cooldown > 0) return [];
  a.cooldown = abilityCooldown(s, id);
  a.active = abilityDuration(s, id);
  const ev: GameEvent[] = [{ t: 'abilityStart', id }];
  const m = am(s);
  if (id === 'skyfall') {
    s.combo.sky = m.starfall ? comboMultOf(s) : 1; // Starfall Chain: the meteor storm keeps the combo it started with
    if (m.dragonfall && dragonHatched(s) && petOf(s)?.trigger === 'timer') s.roster.run.petIn = 0; // Dragonfall: the pet attacks at once
  }
  if (id === 'goldRush' && m.midas && s.abilities.overdrive.active <= 0) {
    s.abilities.overdrive.active = abilityDuration(s, 'overdrive');
    ev.push({ t: 'abilityStart', id: 'overdrive' });
  }
  afterCall(s, ev, () => 0.5, 0);
  return ev;
}

export function pickBoon(s: GameState, index: number): GameEvent[] {
  stamp++;
  const offer = s.boonOffer;
  if (!offer || !Number.isInteger(index) || index < 0 || index >= offer.length) return [];
  const id = offer[index];
  s.boons.push(id);
  s.boonOffer = null;
  return [{ t: 'boonPick', id }];
}

// ---------- Sky Atlas ----------
export const atlasCurrent = (s: GameState): AtlasNodeId | 'origin' => s.atlas.path[s.atlas.path.length - 1] ?? 'origin';
/** The nodes the next pick may take: children of the path's end (Jetstream while ranks remain). */
export function atlasReachable(s: GameState): AtlasNodeId[] {
  const jet = s.atlas.path.filter((p) => p === 'jetstream').length;
  return B.atlasChildren(atlasCurrent(s)).filter((id) => id !== 'jetstream' || jet < B.K.jetstreamMax);
}
export function pickAtlas(s: GameState, id: AtlasNodeId): GameEvent[] {
  stamp++;
  if (!(s.atlas.points >= 1) || !atlasReachable(s).includes(id)) return [];
  const before = partyMaxHp(s);
  s.atlas.path.push(id);
  s.atlas.points -= 1;
  const b = B.ATLAS_NODES[id].boon;
  if (b && !s.boons.includes(b)) s.boons.push(b);
  stamp++;
  if (s.party.down <= 0) s.party.hp = Math.min(partyMaxHp(s), s.party.hp + Math.max(0, partyMaxHp(s) - before));
  const ev: GameEvent[] = [{ t: 'atlasPick', id }];
  afterCall(s, ev, () => 0.5, 0);
  return ev;
}

export function challenge(s: GameState): GameEvent[] {
  stamp++;
  if (!s.farming) return [];
  const ev: GameEvent[] = [];
  s.farming = false;
  s.farmClears = 0;
  arrive(s, s.floor + 1, ev);
  return ev;
}

export function buySummit(s: GameState, id: SummitId): GameEvent[] {
  stamp++;
  const costs = B.summitCosts(id);
  const rank = s.summit[id];
  if (rank >= costs.length || s.embers < costs[rank]) return [];
  s.embers -= costs[rank];
  s.summit[id] = rank + 1;
  if (id === 'steadyHands') s.autoBuy = true; // buying the perk switches it on; the player can still toggle it
  return [{ t: 'summit', id, rank: rank + 1 }];
}

export function reforge(s: GameState): GameEvent[] {
  stamp++;
  if (!canReforge(s)) return [];
  const gained = sparksFor(s);
  s.sparks += gained; // FAULT-SEAM:reforge-keep
  s.sparks = Math.min(s.sparks, B.horizon().sparks);
  const ev: GameEvent[] = [];
  s.gold = 0;
  s.climberLevel = 0;
  reforgeRoster(s.roster); // every ally back to 0, the first active ally at Lv 1
  for (const c of CREW_IDS) s.crew[c] = s.roster.allies[c].owned ? s.roster.allies[c].level : 0;
  s.boons = [];
  s.boonOffer = null;
  for (const id of ABILITY_IDS) s.abilities[id] = { active: 0, cooldown: 0 };
  s.farming = false;
  s.farmClears = 0;
  s.embersPaidTo = 0;
  s.stats.climbSeconds = 0;
  s.stats.climbs++;
  s.enc.seed = encSeed(s.gear.seed, s.stats.climbs);
  s.classPending = true; // a free re-pick for the new climb; the old class stays until then
  const start = B.climbStartFloor(s.summit.basecamp, s.bestFloor);
  const skipped = Math.floor((start - 1) / B.GUARDIAN_EVERY); // Basecamp's skipped Guardians still pay their picks
  s.atlas = { path: [], points: skipped, paidTo: skipped * B.GUARDIAN_EVERY };
  s.combo = newCombo();
  stamp++;
  s.party = { ...newParty(), hp: partyMaxHp(s) };
  s.climbBestFloor = start;
  ev.push({ t: 'reforge', sparksGained: gained, startFloor: start });
  if (skipped > 0) ev.push({ t: 'atlasPoint', floor: start - 1, points: skipped });
  arrive(s, start, ev);
  afterCall(s, ev, () => 0.5, 0);
  return ev;
}

export function pickClass(s: GameState, id: ClassId): GameEvent[] {
  stamp++;
  if (!s.classPending || !CLASS_IDS.includes(id)) return [];
  const before = ABILITY_IDS.filter((a) => abilityUnlocked(s, a));
  s.climberClass = id;
  s.classPending = false;
  stamp++;
  const ev: GameEvent[] = [{ t: 'classPick', id }];
  for (const a of ABILITY_IDS) if (abilityUnlocked(s, a) && !before.includes(a)) ev.push({ t: 'unlock', what: 'ability', id: a });
  return ev;
}

/** Vesper's dragon level (1..10): the highest mapped level her pet level has reached (0 = no hatched Vesper). */
export function vesperLevel(s: GameState): number {
  const v = s.roster.pets.vesper;
  if (!v.owned || v.hatch > 0) return 0;
  let d = 0;
  for (let i = 0; i < DRAGON_TO_PET_LEVEL.length; i++) if (v.level >= DRAGON_TO_PET_LEVEL[i]) d = i + 1;
  return d;
}
/** v0.1's dragon growth, kept for Vesper (the sim measured it: without it she is a third as strong at Keeper 10, G3g.3 / G10.3):
 *  Embers lift her to the next mapped dragon level (pet levels 1, 4, 7 ... 30); fight XP and treats still level her in between. */
export function growDragon(s: GameState): GameEvent[] {
  stamp++;
  const d = vesperLevel(s);
  const cost = d >= 1 ? B.dragonCost(d) : null;
  if (cost === null || s.embers < cost) return [];
  s.embers -= cost;
  const v = s.roster.pets.vesper;
  v.level = DRAGON_TO_PET_LEVEL[d];
  v.xp = 0;
  s.roster.rev++;
  stamp++;
  const ev: GameEvent[] = [{ t: 'dragon', what: 'grow', stage: B.dragonStageOf(false, d + 1)!, level: d + 1 }, { t: 'roster', e: { t: 'petLevel', id: 'vesper', level: v.level } }];
  return ev;
}

export function grant(s: GameState, gold: number): GameEvent[] {
  stamp++;
  if (!(gold > 0) || !Number.isFinite(gold)) return [];
  s.gold = Math.min(B.horizon().gold, s.gold + gold);
  return [{ t: 'gold', amount: gold, src: 'grant' }];
}

export function setFloor(s: GameState, floor: number): GameEvent[] {
  stamp++;
  const f = Math.max(1, Math.min(B.maxFloor(), Math.floor(Number.isFinite(floor) ? floor : 1)));
  const ev: GameEvent[] = [];
  s.farming = false;
  s.farmClears = 0;
  s.party.hold = 0;
  s.party.down = 0;
  arrive(s, f, ev);
  // a jump (dev panel, test hook) still recruits the allies its floor unlocks (no XP, no gear feed: nothing was fought)
  unlocks(s, ev, [], false);
  return ev;
}

// ---------- Picks (Hunter 85): the floor-5 partner and the first-Guardian pet ----------
/** Each pick's options, in card order (option 0 = the default the test harness and the bots take). */
// PETS (order 106): three starter pets (damage, healer, guard); the unpicked keep their own sources (Vesper: the next Guardian kill,
// the Calf: den eggs and summons, the Owl: the stage 6 boss and summons).
export const PICK_OPTIONS: Readonly<Record<PickId, readonly string[]>> = { partner: ['wren', 'corin'], firstPet: ['vesper', 'whalecalf', 'moonowl'] };
/** The role line on each starter pet's card (PETS order 106). */
const FIRST_PET_ROLE: Readonly<Record<string, string>> = { vesper: 'Damage', whalecalf: 'Healer', moonowl: 'Guard' };
const PICKS: Record<PickId, { options: readonly string[] }> = { partner: { options: PICK_OPTIONS.partner }, firstPet: { options: PICK_OPTIONS.firstPet } };
/** The unpicked partner arrives at Corin's old floor (Corin, when Wren was picked, keeps its own sources). */
const PARTNER_LATER_FLOOR = 35;
const owns = (s: GameState, id: PickId, o: string): boolean => (id === 'partner' ? s.roster.allies[o as CrewId].owned : s.roster.pets[o as PetId].owned);
/** QA R3-3: how an unowned ally really unlocks. The partner not picked waits for PARTNER_LATER_FLOOR (pickSkips), so its own
 *  floor (Wren: 5) would read "Reach floor 5" while standing on floor 5. */
export function allySources(s: GameState, id: CrewId): readonly Source[] {
  const src = ALLIES[id].sources, p = s.picked.partner;
  if (p === undefined || p === id || !PICK_OPTIONS.partner.includes(id)) return src;
  return src.map((x) => (x.t === 'floor' ? { ...x, floor: Math.max(x.floor, PARTNER_LATER_FLOOR) } : x));
}
/** Made, or moot (an old save already owns one of the options). */
const pickDone = (s: GameState, id: PickId): boolean => s.picked[id] !== undefined || PICKS[id].options.some((o) => owns(s, id, o));
/** Ids whose own unlock sources wait on a pick. */
function pickSkips(s: GameState): string[] {
  const skip: string[] = [];
  if (!pickDone(s, 'partner')) skip.push(...PICKS.partner.options);
  else if (s.picked.partner === 'corin' && s.bestFloor < PARTNER_LATER_FLOOR) skip.push('wren');
  if (!pickDone(s, 'firstPet')) skip.push(...PICKS.firstPet.options);
  // the unpicked pets: Vesper hatches from the next Guardian kill (its own source); the Calf and the Owl keep theirs
  return skip;
}
/** Progress unlocks (allies, pets) plus the picks they open. */
function unlocks(s: GameState, ev: GameEvent[], trophies: readonly string[], firstGuardian: boolean): void {
  const re = checkUnlocks(s.roster, { bestFloor: s.bestFloor, trophies, firstGuardian, skip: pickSkips(s) });
  if (re.length) {
    stamp++;
    rosterFollow(s, re);
    for (const e of re) ev.push({ t: 'roster', e });
  }
  openPicks(s, ev);
}
function openPicks(s: GameState, ev: GameEvent[]): void {
  if (s.pick) return;
  const due: PickId | null = !pickDone(s, 'partner') && s.bestFloor >= (ALLIES.wren.sources[0] as { floor: number }).floor ? 'partner'
    : !pickDone(s, 'firstPet') && s.stats.guardianKills > 0 ? 'firstPet' : null;
  if (!due) return;
  s.pick = { id: due, options: [...PICKS[due].options] };
  ev.push({ t: 'pick', id: due, what: 'open' });
}
/** Resolves the pending pick: the partner joins (the free slot), the pet arrives as an egg (Vesper's usual hatch). */
export function pick(s: GameState, id: PickId, optionId: string): GameEvent[] {
  stamp++;
  if (!s.pick || s.pick.id !== id || !s.pick.options.includes(optionId)) return [];
  s.pick = null;
  s.picked[id] = optionId;
  const ev: GameEvent[] = [{ t: 'pick', id, what: 'made', option: optionId }];
  const re: RosterEvent[] = [];
  if (id === 'partner') recruit(s.roster, optionId as CrewId, 'pick', re);
  else grantPet(s.roster, optionId as PetId, 'pick', re);
  stamp++;
  rosterFollow(s, re);
  for (const e of re) ev.push({ t: 'roster', e });
  openPicks(s, ev); // the next one, if it is due already
  return ev;
}

// ---------- Gold sinks (Hunter 86): priced in minutes of current income ----------
/** Gold a minute now: team DPS at this floor's gold per HP (steady between round and Guardian floors), floored at a Sentinel. */
const goldPerMinute = (s: GameState): number =>
  Math.max(teamDps(s) * 60 * (B.floorGold(s.floor) / B.floorHp(s.floor)) * baseGoldMult(s), B.sentinelGold(Math.max(1, s.bestFloor)));
export const goldCost = (s: GameState, sink: GoldSink): number => Math.ceil(B.K.sinkMinutes[sink] * goldPerMinute(s));
/** Charges a sink's price (false when short); the spend counts toward the gold quests in minutes of income. */
function spend(s: GameState, sink: GoldSink, ev: GameEvent[]): boolean {
  const g = goldCost(s, sink);
  if (!(s.gold >= g)) return false;
  s.gold -= g;
  ev.push({ t: 'spend', sink, gold: g });
  if (s.gear) {
    const ge: GearEvent[] = [];
    bump(s.gear, 'goldSpent', B.K.sinkMinutes[sink], ge);
    for (const e of ge) ev.push({ t: 'gear', e });
  }
  return true;
}
/** Atlas reroll: the path clears, its points and boons return to the pool (boons come only from the Atlas: boonOffer is never set). */
export function atlasReroll(s: GameState): GameEvent[] {
  stamp++;
  if (s.atlas.path.length === 0) return [];
  const ev: GameEvent[] = [];
  if (!spend(s, 'atlasReroll', ev)) return [];
  for (const id of s.atlas.path) {
    const b = B.ATLAS_NODES[id].boon;
    const i = b ? s.boons.indexOf(b) : -1;
    if (i >= 0) s.boons.splice(i, 1);
  }
  s.atlas.points += s.atlas.path.length;
  s.atlas.path = [];
  stamp++;
  s.party.hp = Math.min(s.party.hp, partyMaxHp(s));
  return ev;
}
/** Which sink a roster action pays: a swap into an occupied slot (recruit = the ally has never fought). Pet training: CORE-GOLD. */
function sinkOf(s: GameState, a: RosterAction): GoldSink | null {
  // QA R3-7: an ally already in the other slot only trades places (free); it read as a 15-min "new recruit" fee (Corin, rank 1, 0 XP)
  if (a.t !== 'swap' || !a.ally || s.roster.active[a.slot] === null || s.roster.active.includes(a.ally)) return null;
  const st = s.roster.allies[a.ally];
  return st.rank <= 1 && st.xp === 0 ? 'allyRecruit' : 'allySwap';
}

/** ORDER 110: the gold a roster action costs before it runs (a swap into a taken slot, a new recruit); 0 = free. The roster screens
 *  check it first: rosterAct refuses a short purse with no events, and the pure reducer's dry run cannot see the fee. */
export function rosterPrice(s: GameState, a: RosterAction): number {
  const sink = sinkOf(s, a);
  return sink ? goldCost(s, sink) : 0;
}

// ---------- Roster, Sky Clock (v0.3) ----------
/** The context the roster reducers need from the game. */
export function rosterCtx(s: GameState): RosterCtx {
  return {
    bestFloor: s.bestFloor,
    // QA R3-7: a felled Guardian's floor keeps its timer through the CLEARED hold and the break card (enc.pause), and the camp has
    // no fight: neither is a boss fight, so a swap there is allowed (it was refused "Not during a boss fight")
    boss: B.isGuardianFloor(s.floor) && s.guardianTimeLeft > 0 && !(s.enc.pause > 0) && !camps.has(s),
    day: Math.floor((s.gear?.clock.hw ?? 0) / 86_400_000),
    gold: s.gold,
    goldPerMin: incomeWithin(s, 60),
    ...(s.sky?.phase ? { phase: s.sky.phase } : {}),
  };
}
/** Applies roster events the engine must follow: new allies get full HP, a paid respec takes its gold. */
function rosterFollow(s: GameState, evs: readonly RosterEvent[]): void {
  for (const e of evs) {
    if (e.t === 'allyUnlock' || e.t === 'swap') {
      const id = e.t === 'allyUnlock' ? e.id : e.id;
      if (id) s.party.crew[id] = { hp: crewMaxHp(s, id), down: 0, stun: false };
    }
  }
  for (const c of CREW_IDS) if (s.roster.allies[c].owned) s.roster.allies[c].level = s.crew[c];
}
export function rosterAct(s: GameState, a: RosterAction): GameEvent[] {
  stamp++;
  const sink = sinkOf(s, a);
  if (sink && !(s.gold >= goldCost(s, sink))) return [];
  const res = rosterReduce(s.roster, a, rosterCtx(s));
  if (!res.ok) return [];
  if (res.gold && res.gold > 0) s.gold = Math.max(0, s.gold - res.gold);
  const ev: GameEvent[] = [];
  if (sink) spend(s, sink, ev);
  stamp++;
  rosterFollow(s, res.events);
  return [...ev, ...res.events.map((e) => ({ t: 'roster', e }) as GameEvent)];
}
/** The active pair [a, b] (b may be null), between fights only. */
export function setAllies(s: GameState, pair: [CrewId, CrewId | null]): GameEvent[] {
  const [a, b] = pair;
  if (!a || a === b) return [];
  const ev: GameEvent[] = [];
  if (s.roster.active[0] !== a) {
    // Move a into slot 0 (if a sits in slot 1, swap the two first so slot 1 never holds it twice).
    if (s.roster.active[1] === a) ev.push(...rosterAct(s, { t: 'swap', slot: 1, ally: s.roster.active[0] }));
    ev.push(...rosterAct(s, { t: 'swap', slot: 0, ally: a }));
    if (s.roster.active[0] !== a) return ev;
  }
  if (s.roster.active[1] !== b) ev.push(...rosterAct(s, { t: 'swap', slot: 1, ally: b }));
  return ev;
}
export const setPet = (s: GameState, id: PetId): GameEvent[] => rosterAct(s, { t: 'pet', pet: id });
/** PETS (order 106): names an owned pet (1-16 letters, digits, spaces, - or '; blank = the species name). [] when refused. */
export const renamePet = (s: GameState, id: PetId, nick: string): GameEvent[] => rosterAct(s, { t: 'rename', pet: id, nick });
/** Runs a pure gear reducer on s.gear (the gear screens' actions) and applies its results to the game. */
export function gearAct(s: GameState, run: (g: GearState, ctx: GearCtx, rng: Rng) => Res<unknown>, r: Rng, sink?: GoldSink): GameEvent[] {
  stamp++;
  if (sink && !(s.gold >= goldCost(s, sink))) return []; // the fee first: a refused reducer below is never charged
  const ctx = gearCtx(s);
  const res = run(s.gear, ctx, r);
  stamp++;
  const ev: GameEvent[] = res.events.map((e) => ({ t: 'gear', e }) as GameEvent);
  if (!res.ok) return ev;
  if (sink) spend(s, sink, ev);
  if (res.goldCost && res.goldCost > 0) s.gold = Math.max(0, s.gold - res.goldCost);
  if (res.gold && res.gold > 0) { // rewards in minutes of current income
    const g = Math.min(B.horizon().gold - s.gold, res.gold * Math.max(ctx.goldPerMin ?? 0, B.sentinelGold(s.bestFloor)));
    if (g > 0) { s.gold += g; ev.push({ t: 'gold', amount: g, src: 'grant' }); }
  }
  // Roster hooks: every Epic+ item pulled may bring an ally or a pet egg; a forged recipe may recruit (Dagny's gauntlets).
  for (const e of res.events) {
    if (e.t === 'item' && e.src.startsWith('summon:') && e.rarity >= 3) for (const x of rosterSummon(s.roster, e.rarity, r)) ev.push({ t: 'roster', e: x });
    if (e.t === 'item' && e.src.startsWith('forge:')) for (const x of forgeUnlock(s.roster, e.src.slice(6))) ev.push({ t: 'roster', e: x });
  }
  rosterFollow(s, ev.flatMap((e) => (e.t === 'roster' ? [e.e] : [])));
  return ev;
}
/** The Sky Clock from HOST time and the device zone (a zone change once per 24 h). Takes effect on the next fight. */
export function setSky(s: GameState, nowMs: number, tz: string): GameEvent[] {
  stamp++;
  if (!Number.isFinite(nowMs)) return [];
  const st = resolveTz(s.sky?.tz ? { tz: s.sky.tz, tzAt: s.sky.tzSetAt } : null, tz, nowMs).state;
  const now = skyPhase(nowMs, st.tz);
  s.sky = { tz: st.tz, tzSetAt: st.tzAt, phase: now.phase, t: now.t, moon: moonAt(nowMs).moon, nextInMs: now.nextInMs, at: nowMs };
  return [];
}

// ---------- Live feed: gear (quests, trophies, drops) and roster (XP, unlocks) hear every game happening ----------
function gearCtx(s: GameState): GearCtx {
  return { bestFloor: s.bestFloor, dragon: dragonHatched(s), abilities: abilityUnlocked(s, 'overdrive'), gold: s.gold, goldPerMin: incomeWithin(s, 60) };
}
/** Maps this call's GameEvents to gear LiveEvents and roster XP, runs them, and appends their events ({t:'gear'} / {t:'roster'}). */
function afterCall(s: GameState, ev: GameEvent[], r: Rng, playSeconds: number): void {
  syncLevels(s);
  let taps = 0;
  let kills = 0;
  let unlock = false;
  let firstGuardian = false;
  let live: LiveEvent[] | null = null;
  let xp: XpEvent[] | null = null;
  const n = ev.length;
  for (let i = 0; i < n; i++) {
    const e = ev[i];
    switch (e.t) {
      case 'hit': if (e.src === 'tap') taps++; break;
      case 'kill':
        kills++;
        (xp ??= []).push({ t: 'kill', floor: e.floor, guardian: e.guardian });
        if (e.elite) (live ??= []).push({ t: 'eliteKill', floor: e.floor });
        break;
      case 'guardianKill':
        (live ??= []).push({ t: 'guardianKill', floor: e.floor });
        if (isStageBossFloor(e.floor)) (xp ??= []).push({ t: 'stageBoss', stage: stageOf(e.floor).n });
        firstGuardian = true;
        unlock = true;
        break;
      case 'guardianFail': (live ??= []).push({ t: 'guardianFail' }); (xp ??= []).push({ t: 'fail' }); break;
      case 'newBest': (live ??= []).push({ t: 'floor', floor: e.floor }); unlock = true; break;
      case 'abilityStart': (live ??= []).push({ t: 'ability' }); break;
      case 'breath': (live ??= []).push({ t: 'breath', n: 1 }); break;
      case 'reforge': (live ??= []).push({ t: 'reforge' }); break;
      case 'partyDown': (live ??= []).push({ t: 'partyDown' }); break;
      case 'atlasPick': if (B.atlasPos(e.id).tier === ATLAS_TIERS) (live ??= []).push({ t: 'atlasCapstone' }); break;
    }
  }
  if (taps > 0) (live ??= []).push({ t: 'tap', n: taps }, { t: 'combo', chain: s.combo.chain });
  if (kills > 0) (live ??= []).push({ t: 'kill', n: kills });
  if (playSeconds > 0) (live ??= []).push({ t: 'play', seconds: playSeconds });
  if (live && s.gear) {
    const ctx = gearCtx(s);
    for (const l of live) for (const g of feed(s.gear, l, ctx, r)) ev.push({ t: 'gear', e: g });
  }
  if (xp) {
    const re = gainXp(s.roster, xp);
    for (const e of re) ev.push({ t: 'roster', e });
    if (re.length) stamp++;
  }
  if (unlock) unlocks(s, ev, Object.keys(s.gear?.trophies ?? {}).filter((k) => (s.gear.trophies[k] ?? 0) >= 1), firstGuardian);
  flushHeals(s, ev);
}

// ---------- View ----------
function nextGoal(s: GameState): { text: string; progress: number } {
  if (s.farming) {
    const g = s.floor + 1;
    return { text: B.TEXT.goalGuardian(g), progress: Math.min(1, s.farmClears / B.K.autoRetryClears) };
  }
  if (s.party.hold > 0 && s.floor >= s.party.hold) return { text: B.TEXT.goalHold(s.party.hold + 1), progress: s.floor / (s.party.hold + 1) };
  // Hunter 104 ("hide this reforge button better, it shouldnt be right there in the beginning"): early on, the goal is the next Guardian
  if (s.bestFloor < 15) { const g = Math.max(10, Math.ceil((s.floor + 1) / 10) * 10); return { text: B.TEXT.goalGuardian(g), progress: Math.min(1, s.floor / g) }; }
  if (s.bestFloor < B.REFORGE_FLOOR)
    return { text: B.TEXT.goalReforgeUnlock(B.REFORGE_FLOOR), progress: s.bestFloor / B.REFORGE_FLOOR };
  if (canReforge(s)) {
    const now = sparksFor(s);
    let next: number | null = null;
    for (let f = s.climbBestFloor + 1; f <= B.maxFloor(); f++) {
      if (B.sparksForFloor(f) > now) {
        next = f;
        break;
      }
    }
    return { text: B.TEXT.goalReforge(now, next), progress: next === null ? 1 : s.climbBestFloor / next };
  }
  for (const u of UNIT_IDS) {
    if (!unitUnlocked(s, u)) continue;
    const l = unitLevel(s, u);
    const m = B.nextMilestoneLevel(l);
    if (l > 0 && m - l <= 5)
      return { text: B.TEXT.goalMilestoneLevel(B.UNIT[u].short, m), progress: 1 - (m - l) / B.MILESTONE_LEVELS };
  }
  for (const c of CREW_IDS) {
    const f = B.unitUnlockFloor(c);
    if (f > 1 && s.bestFloor < f && !s.roster.allies[c].owned) return { text: B.TEXT.goalCrew(f, B.UNIT[c].name), progress: s.bestFloor / f };
  }
  for (const m of B.K.milestones) {
    if (!s.milestones.includes(m.floor)) return { text: B.TEXT.goalMilestoneFloor(m.floor, m.embers), progress: s.bestFloor / m.floor };
  }
  return { text: B.TEXT.goalClimb(s.bestFloor + 1), progress: s.floor / (s.bestFloor + 1) };
}

function comboView(s: GameState): ComboView {
  const c = s.combo;
  const cap = comboCap(s);
  const grace = comboGrace(s);
  const fade = comboFade(s);
  return {
    chain: c.heat > 0 ? c.chain : 0,
    mult: comboMultOf(s),
    max: cap,
    heat: c.heat,
    graceLeft: c.heat > 0 ? Math.max(0, grace - c.since) : 0,
    cap,
    graceS: grace,
    fadeS: fade,
    decayS: grace + fade,
    tapsToCap: B.K.comboTaps,
    frenzyAt: null,
    text: B.TEXT.comboInfo(+cap.toFixed(2), B.K.comboTaps, +grace.toFixed(2), +fade.toFixed(2)),
  };
}
/** Live ability numbers and text for the info cards, with what is changing them. */
function abilityLive(s: GameState, id: AbilityId): { text: string; mult: number; duration: number; sources: string[] } {
  const m = am(s);
  const sources: string[] = [];
  const cls = B.K.classes[s.climberClass];
  if (cls.cooldown !== undefined || cls.burst !== undefined || (id === 'goldRush' && cls.goldRushAt)) sources.push(B.CLASS[s.climberClass].name);
  if (has(s, 'tailwind')) sources.push(B.BOON.tailwind.name);
  for (const r of ATLAS_ROUTE_IDS) if (B.K.atlasSets[r].cooldown && B.atlasRouteCount(s.atlas.path, r) >= B.K.atlasSetNeed) sources.push(B.ATLAS_SET_NAMES[r]);
  const x = axes(s);
  if (x.cooldown !== 1 || x.power !== 1) sources.push('Gear and roster');
  const duration = abilityDuration(s, id);
  if (id === 'overdrive') {
    const mult = abilityMult(s, 'overdrive');
    if (has(s, 'quickHands')) sources.push(B.BOON.quickHands.name);
    if (has(s, 'stormCharge')) sources.push(B.BOON.stormCharge.name);
    if (m.bulwark) sources.push(B.ATLAS_NODES.hearthguard6.name);
    return { mult, duration, sources, text: B.TEXT.overdriveInfo(mult, duration, m.bulwark ? B.K.bulwarkCrew : 0) };
  }
  if (id === 'goldRush') {
    const mult = abilityMult(s, 'goldRush');
    if (m.midas) sources.push(B.ATLAS_NODES.gilded6.name);
    return { mult, duration, sources, text: B.TEXT.goldRushInfo(mult, duration, m.midas > 0) };
  }
  const mult = skyfallRate(s) * B.ABILITY.skyfall.duration;
  if (has(s, 'downpour')) sources.push(B.BOON.downpour.name);
  if (m.starfall) sources.push(B.ATLAS_NODES.tempest6.name);
  if (m.dragonfall) sources.push(B.ATLAS_NODES.wyrmfire6.name);
  if (x.k.skyfall !== 1) sources.push(x.k.label);
  return { mult, duration, sources, text: B.TEXT.skyfallInfo(+mult.toFixed(1), duration, m.starfall > 0, m.dragonfall ? B.K.dragonfallMult : 0) };
}
function guardView(s: GameState): GameView['guard'] {
  const tiers = {} as GameView['guard']['tiers'];
  for (const [t, w] of Object.entries(B.K.guardTiers) as [GuardTier, (typeof B.K.guardTiers)['easy']][]) {
    const g = guardWin(s, t);
    tiers[t] = { perfectMs: Math.round(g.perfect * 1000), goodMs: Math.round(g.good * 1000), windupMs: [Math.round(w.tele[0] * 1000), Math.round(w.tele[1] * 1000)] };
  }
  const next = tiers[nextMove(s).guard];
  return {
    perfectMs: next.perfectMs, goodMs: next.goodMs, offBalanceS: B.K.offBalance, offBalanceTaken: B.K.offBalanceTaken, tiers,
    text: B.TEXT.guardInfo(next.perfectMs, next.goodMs, B.K.offBalance),
  };
}
function partyView(s: GameState): PartyView {
  const p = s.party;
  return {
    hp: p.hp,
    maxHp: partyMaxHp(s),
    down: p.down > 0,
    downLeft: p.down,
    holding: p.hold > 0,
    holdFloor: p.hold,
    strike: am(s).bulwark && overdriveOn(s) ? 0 : strikeOn(s, s.floor),
    strikeEvery: strikeEveryOn(s, s.floor),
    strikeIn: p.strikeIn,
    units: fighters(s).filter((c) => hired(s, c)).map((c) => {
      const m = p.crew[c];
      return { id: c, hp: m.hp, maxHp: crewMaxHp(s, c), down: m.down > 0, stun: m.stun, downLeft: m.down };
    }),
    next: (() => {
      const m = nextMove(s);
      const w = guardWin(s, m.guard);
      const st = p.boss ? p.step : null;
      return {
        kind: m.kind, landIn: p.stagger + p.strikeIn, tele: p.tele, targets: st ? stepTargets(s, st) : attackTargets(s, m.kind),
        unblockable: st ? st.unblockable : B.K.attacks[m.kind].unblockable,
        telegraphing: p.strikeIn <= p.tele + 1e-9, guard: m.guard, twist: m.twist ?? null, perfect: w.perfect, good: w.good,
      };
    })(),
    guard: { armed: p.guardAt >= 0, offBalance: p.off, stagger: p.stagger },
    venom: p.venom,
    regen: regenShare(s),
  };
}

/** The numbers an atlas pick can change, as the view shows them. */
function atlasMetrics(s: GameState): [string, number, AtlasStat['unit']][] {
  return [
    ['Tap damage', tapDamage(s), ''],
    ['Crit chance', critChance(s) * 100, '%'],
    ['Crit damage', critMult(s), 'x'],
    ['Combo cap', comboCap(s), 'x'],
    ['Combo hold', comboGrace(s), 's'],
    ['Crew DPS', crewDps(s), ''],
    ['Party HP', partyMaxHp(s), 'hp'],
    ['Heal per kill', regenShare(s) * 100, '%'],
    ['Enemy strike', strikeOn(s, s.floor), 'hp'],
    ['Guardian strike', strikeOn(s, Math.ceil(s.floor / B.GUARDIAN_EVERY) * B.GUARDIAN_EVERY), 'hp'],
    ['Gold', baseGoldMult(s), 'x'],
    ['Guardian timer', guardianSeconds(s), 's'],
    ['Overdrive time', abilityDuration(s, 'overdrive'), 's'],
    ['Cooldowns', abilityCooldown(s, 'overdrive'), 's'],
    ['Skyfall burst', skyfallRate(s) * B.ABILITY.skyfall.duration, 'x'],
    ['Breath power', breathPower(s) * 100, '%'],
    ['Breath every', breathEvery(s), 's'],
  ];
}
/** Exact before/after of every number a pick would change now (a pick on a copy of the state). */
export function atlasPreview(s: GameState, id: AtlasNodeId): AtlasStat[] {
  const before = atlasMetrics(s);
  const t = JSON.parse(JSON.stringify(s)) as GameState;
  t.atlas.points = Math.max(1, t.atlas.points);
  pickAtlas(t, id);
  const after = atlasMetrics(t);
  stamp++;
  const out: AtlasStat[] = [];
  for (let i = 0; i < before.length; i++) {
    const [label, b, unit] = before[i];
    const a = after[i][1];
    if (Math.abs(a - b) > 1e-12 * Math.max(1, Math.abs(b))) out.push({ label, before: b, after: a, unit });
  }
  return out;
}
let atlasViewCache: { key: string; v: AtlasView } | null = null;
function atlasView(s: GameState): AtlasView {
  const key = JSON.stringify([s.atlas, s.climberLevel, s.crew, s.sparks, s.climberClass, s.boons, s.floor, s.roster.rev, s.roster.active, overdriveOn(s), s.combo.sky, s.party.down > 0, s.sky?.phase]);
  if (atlasViewCache?.key === key) return atlasViewCache.v;
  const path = s.atlas.path;
  const current = atlasCurrent(s);
  const reach = atlasReachable(s);
  const curTier = current === 'origin' ? 0 : B.atlasPos(current).tier;
  const nodes = ATLAS_NODE_IDS.map((id) => {
    const pos = B.atlasPos(id);
    const n = B.ATLAS_NODES[id];
    const taken = path.includes(id);
    const reachable = reach.includes(id);
    const state = reachable ? 'reachable' : taken ? 'taken' : pos.tier <= curTier ? 'passed' : 'locked';
    return {
      id, route: pos.route, tier: pos.tier, lane: pos.lane, name: n.name, text: B.atlasNodeText(id), icon: n.icon,
      capstone: pos.tier === ATLAS_TIERS, state, rank: path.filter((p) => p === id).length,
      preview: reachable ? atlasPreview(s, id) : null,
    } as AtlasView['nodes'][number];
  });
  const routes = ATLAS_ROUTE_IDS.map((r) => {
    const count = B.atlasRouteCount(path, r);
    return { id: r, name: B.ATLAS_ROUTES[r].name, short: B.ATLAS_ROUTES[r].short, text: B.ATLAS_ROUTES[r].text, count, need: B.K.atlasSetNeed, bonus: count >= B.K.atlasSetNeed, bonusText: B.atlasSetText(r) };
  });
  const v: AtlasView = {
    points: s.atlas.points,
    current,
    canPick: s.atlas.points >= 1 && reach.length > 0,
    nodes,
    edges: B.atlasEdges(),
    routes,
    nextPickFloor: Math.max(s.atlas.paidTo + B.GUARDIAN_EVERY, Math.ceil(s.floor / B.GUARDIAN_EVERY) * B.GUARDIAN_EVERY),
  };
  atlasViewCache = { key, v };
  return v;
}

function autoBuyHint(s: GameState): string {
  if (!s.autoBuy) return B.TEXT.autoOff;
  const p = autoBuyPlan(s);
  if (p.act === 'save') return B.TEXT.autoSaving(B.UNIT[p.step.unit].short, p.step.to, p.step.milestone, p.seconds);
  return p.act === 'buy' ? B.TEXT.autoBuying : B.TEXT.autoWaiting;
}

function bossView(s: GameState): GameView['boss'] {
  const b = bossSlot(s);
  if (!s.party.boss || b < 0) return null;
  const slot = guardianSlot(s.floor);
  const def = guardianDef(slot);
  const body = s.foes[b];
  const st = s.party.step;
  return {
    name: def.name, title: def.title, phase: phaseOf(body.hp / body.max), shield: s.party.armour,
    signature: st?.signature ? st.name : s.party.boss.enraged ? moveName(def, def.enrage) : null, affinity: def.affinity,
  };
}
const moveName = (def: ReturnType<typeof guardianDef>, id: string): string => def.moves.find((m) => m.id === id)?.name ?? id;
const PHASE_LABEL = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' } as const;
function skyView(s: GameState): GameView['sky'] {
  const k = skyMods(s);
  const mods: string[] = [];
  if (s.sky?.phase) {
    if (k.critDamage !== 1) mods.push(`Tap crits x${k.critDamage}`);
    if (k.gold !== 1) mods.push(`Gold x${+k.gold.toFixed(3)}`);
    if (k.skyfall !== 1) mods.push(`Skyfall x${k.skyfall}`);
    if (k.crew !== 1) mods.push(`Allies x${+k.crew.toFixed(3)}`);
    if (k.dragon !== 1) mods.push(`Pet x${+k.dragon.toFixed(2)}`);
    if (k.guardMs) mods.push(`Guard windows +${k.guardMs} ms`);
    if (k.venomTaken !== 1) mods.push(`Venom taken x${+k.venomTaken.toFixed(2)}`);
    if (k.comboDecay !== 1) mods.push('Combo fades slower');
    if (k.shadow) mods.push('Shadow enemies: HP x1.25, hits x1.15, loot x1.5');
    if (k.moonlit) mods.push('Moonlit elites x3');
  }
  return {
    phase: s.sky?.phase || 'day', t: s.sky?.t ?? 0, moon: (s.sky?.moon || 'waxing') as MoonPhase, nextInMs: s.sky?.nextInMs ?? 0,
    mods: s.sky?.phase ? [`${k.label || PHASE_LABEL[s.sky.phase]}`, ...mods] : mods,
  };
}
/** The art id an ally / pet draws with (the battle falls back to the v0.1 crew / dragon sprites when the manifest lacks it). */
export const allySprite = (id: CrewId): string => `ally-${id}`;
export const petSprite = (id: string, tier: number): string => `pet-${id}-${tier}`;
function alliesView(s: GameState): GameView['allies'] {
  return fighters(s).map((id) => {
    const m = s.party.crew[id];
    return {
      id, name: ALLIES[id].name, sprite: allySprite(id), weapon: ALLIES[id].weapon, hp: m.hp, maxHp: crewMaxHp(s, id),
      downUntil: m.down, dps: s.crew[id] > 0 ? unitDps(s, id, s.crew[id]) : 0,
    };
  });
}
function petView(s: GameState): GameView['pet'] {
  const id = s.roster.pet;
  if (!id || !s.roster.pets[id]?.owned || s.roster.pets[id].hatch > 0) return null;
  const p = s.roster.pets[id];
  const tier = (petTier(p.level) + 1) as 1 | 2 | 3;
  const def = PETS[id];
  return { id, name: petName(s.roster, id), sprite: petSprite(id, tier), tier, level: p.level, buff: def.buff.text(petBuffNow(s.roster, id)) }; // PETS (order 106): its nick
}
// STATUS (order 124 + the data half of 123, CONTRACT 123/124; order 129 Second Wind): everything on the party, debuffs first.
const PHASE_ICON = { dawn: 'day', day: 'day', dusk: 'night', night: 'night' } as const;
function statusesView(s: GameState, abilities: GameView['abilities']): StatusView[] {
  const out: StatusView[] = [];
  const sr = statusRuns.get(s);
  if (sr) for (const k of STATUS_KINDS) {
    if (sr.left[k] > 0) out.push({ id: k, kind: 'debuff', name: STATUS[k].name, icon: k, stacks: k === 'burn' ? sr.stacks : 1, msLeft: Math.ceil(sr.left[k] * 1000), text: STATUS_TEXT[k](sr.stacks) });
  }
  for (const id of ABILITY_IDS) {
    const a = abilities[id];
    if (a.active > 0) out.push({ id, kind: 'buff', name: a.name, icon: id, stacks: 1, msLeft: Math.ceil(a.active * 1000), text: a.text });
  }
  if (am(s).bulwark && overdriveOn(s)) out.push({ id: 'bulwark', kind: 'buff', name: 'Bulwark', icon: 'shield', stacks: 1, msLeft: Math.ceil(s.abilities.overdrive.active * 1000), text: 'Overdrive blocks every strike.' });
  const ls = proc(s, 'lastStand');
  const stand = ls ? runOf(s).standUntil - s.stats.playSeconds : 0;
  if (ls && stand > 0) out.push({ id: 'lastStand', kind: 'buff', name: 'Last Stand', icon: 'shield', stacks: 1, msLeft: Math.ceil(stand * 1000), text: `Damage taken -${Math.round(ls.dr * 100)}%.` });
  if (s.sky?.phase) {
    const sv = skyView(s);
    out.push({ id: 'sky', kind: 'buff', name: sv.mods[0], icon: PHASE_ICON[s.sky.phase], stacks: 1, msLeft: null /* set once a minute from host time: a ring would jump */, text: sv.mods.slice(1).join(' · ') || 'No phase powers now.' });
  }
  const pv = petView(s);
  if (pv) out.push({ id: 'pet', kind: 'buff', name: pv.name, icon: 'pet', stacks: 1, msLeft: null, text: pv.buff });
  const heal = regenShare(s) * axes(s).heal; // order 129: what a kill heals (full-size foe; Spirit, talents, pets, atlas included)
  if (heal > 0) out.push({ id: 'secondWind', kind: 'buff', name: 'Second Wind', icon: 'heal', stacks: 1, msLeft: null, text: `Each kill heals your party ${+(heal * 100).toFixed(1)}% HP.` });
  for (const r of ATLAS_ROUTE_IDS) {
    const n = B.atlasRouteCount(s.atlas.path, r);
    if (n >= B.K.atlasSetNeed) out.push({ id: `atlas-${r}`, kind: 'buff', name: `${B.ATLAS_ROUTES[r].name} set`, icon: 'atlas', stacks: n, msLeft: null, text: B.atlasSetText(r) });
  }
  return out;
}

export function view(s: GameState): GameView {
  stamp++;
  const best = bestBuy(s);
  const units: UnitView[] = UNIT_IDS.map((u) => {
    const level = unitLevel(s, u);
    const unlocked = unitUnlocked(s, u);
    const q = buyQuote(s, u);
    return {
      id: u,
      name: B.UNIT[u].name,
      role: B.UNIT[u].role,
      level,
      unlocked,
      unlockFloor: B.unitUnlockFloor(u),
      count: q.count,
      cost: q.cost,
      affordable: unlocked && q.count > 0 && s.gold >= q.cost,
      power: u === 'climber' ? tapDamage(s) : unitDps(s, u, level),
      nextMilestone: B.nextMilestoneLevel(level),
      best: u === best,
    };
  });
  const isG = B.isGuardianFloor(s.floor);
  const abilities = {} as GameView['abilities'];
  for (const id of ABILITY_IDS) {
    const a = s.abilities[id];
    const unlocked = abilityUnlocked(s, id);
    const live = abilityLive(s, id);
    abilities[id] = {
      ...live,
      name: B.ABILITY[id].name,
      unlocked,
      unlockFloor: abilityUnlockFloor(s, id),
      ready: unlocked && a.cooldown <= 0,
      active: a.active,
      cooldown: a.cooldown,
      cooldownTotal: abilityCooldown(s, id),
    };
  }
  const summit = {} as GameView['summit'];
  for (const id of SUMMIT_IDS) {
    const costs = B.summitCosts(id);
    const rank = s.summit[id];
    const nextCost = rank < costs.length ? costs[rank] : null;
    summit[id] = {
      name: B.SUMMIT[id].name,
      text: B.SUMMIT[id].text,
      rank,
      maxRank: costs.length,
      nextCost,
      affordable: nextCost !== null && s.embers >= nextCost,
    };
  }
  const named = (b: BoonId) => ({ id: b, name: B.BOON[b].name, text: B.BOON[b].text });
  const namedClass = (c: ClassId) => ({ id: c, name: B.CLASS[c].name, text: B.CLASS[c].text() });
  const goal = nextGoal(s);
  const label = labelOf(s.floor);
  const g = axes(s).g;
  const st = stageOf(s.floor);
  const era = eraOf(s.stats.climbs);
  const bg = stageBg(st.n, era.n);
  const sb = stageBoss(st.n);
  return {
    floor: s.floor,
    maxFloor: B.maxFloor(),
    altitude: s.floor * B.METRES_PER_FLOOR,
    band: B.bandName(s.floor),
    bandIndex: B.bandIndex(s.floor),
    isGuardian: isG,
    guardian: isG ? { name: B.guardianName(s.floor), tag: B.guardianTag(s.floor) } : null,
    enemyIndex: s.enemyIndex,
    enemyHp: s.enemyHp,
    enemyMaxHp: s.enemyMaxHp,
    guardianTimeLeft: s.guardianTimeLeft,
    guardianSeconds: guardianSeconds(s),
    farming: s.farming,
    gold: s.gold,
    tapDamage: tapDamage(s),
    critChance: critChance(s),
    crewDps: crewDps(s),
    units,
    bestBuy: best,
    abilities,
    boons: s.boons.map(named),
    boonOffer: s.boonOffer ? s.boonOffer.map(named) : null,
    canReforge: canReforge(s),
    reforgeFloor: B.REFORGE_FLOOR,
    reforgeSparks: sparksFor(s),
    sparks: s.sparks,
    sparkMult: sparkMultOf(s),
    embers: s.embers,
    summit,
    autoBuyAvailable: true, // AUTOBUY (order 90): open from the start; Steady Hands only speeds it up
    autoBuy: s.autoBuy,
    autoReserve: s.autoReserve,
    autoBuyLast: lastAuto(s),
    offlineCapHours: offlineCap(s),
    milestones: B.K.milestones.map((m) => ({ floor: m.floor, reward: B.TEXT.milestoneReward(m.embers), reached: s.milestones.includes(m.floor) })),
    nextGoal: goal.text,
    nextGoalProgress: Math.min(1, Math.max(0, goal.progress)),
    coach: s.farming && best ? B.TEXT.coach(B.UNIT[best].name) : null,
    climberClass: namedClass(s.climberClass),
    classPending: s.classPending,
    classes: CLASS_IDS.map(namedClass),
    dragon: dragonView(s),
    combo: comboView(s),
    party: partyView(s),
    atlas: atlasView(s),
    autoBuyHint: autoBuyHint(s),
    guard: guardView(s),
    enemies: enemyViews(s),
    encounter: {
      label: label.badge,
      round: label.badge === 'ROUND' ? ((s.floor - 1) % B.GUARDIAN_EVERY) + 1 : 0,
      rounds: label.badge === 'ROUND' ? B.GUARDIAN_EVERY - 1 : 0,
      wave: s.enc.wave + 1,
      waves: s.enc.waves,
    },
    boss: bossView(s),
    sky: skyView(s),
    allies: alliesView(s),
    pet: petView(s),
    petEgg: ((e) => (e ? { id: e, name: petName(s.roster, e), hatch: s.roster.pets[e].hatch } : null))(nextEgg(s.roster)), // R2-UI D23
    hero: { level: s.roster.hero.level, xp: s.roster.hero.xp, xpNext: heroXpToNext(s.roster.hero.level), points: heroFree(s.roster.hero) },
    attrPoints: s.attrs ? attrFree(s.attrs, s.roster.hero.level) : 0, // STATS (order 87)
    stageBg: bg.bg,
    era: era.n,
    stage: { n: st.n, name: st.name, first: st.first, last: st.last, bossFloor: sb.floor, bossName: sb.name, layers: { far: bg.far, mid: bg.mid, near: bg.near } },
    gear: { score: s.gear ? gearScore(s.gear) : 0, tap: g.tap, crew: g.crew, gold: g.gold, hp: g.hp },
    pick: pickView(s),
    goldCosts: Object.fromEntries(GOLD_SINKS.map((k) => [k, goldCost(s, k)])) as Record<GoldSink, number>,
    bounty: floorBounty(s),
    clearHold: s.enc.pause,
    statuses: statusesView(s, abilities), // STATUS (order 124)
    camp: camps.has(s), // BREAK (order 127)
  };
}
function pickView(s: GameState): GameView['pick'] {
  if (!s.pick) return null;
  const id = s.pick.id;
  return {
    id,
    options: s.pick.options.map((o) => {
      if (id === 'partner') {
        const a = ALLIES[o as CrewId];
        return { id: o, name: a.name, role: a.role, sprite: allySprite(o as CrewId), text: a.signature.text(1) };
      }
      const p = PETS[o as PetId];
      return { id: o, name: p.name, role: FIRST_PET_ROLE[o] ?? p.animal, sprite: petSprite(o as PetId, 0), text: `${p.buff.text(p.buff.from)}. ${p.extraText}` }; // PETS (order 106): 0 = the hatchling art the manifest holds
    }),
  };
}
/** The Floor Bounty a clear of this floor pays: what the kills so far hold back, or the floor's expected share before then. */
function floorBounty(s: GameState): number {
  const f = s.floor;
  const expected = (B.isGuardianFloor(f) ? B.enemyGold(f) : B.floorGold(f)) * baseGoldMult(s) * bountyShareOf(f);
  return Math.max(s.enc.tally.bounty, expected);
}

/** The active pet as the v0.2 dragon card (Vesper keeps its stage names; other pets their own tiers). null with no pet or egg. */
function dragonView(s: GameState): DragonView | null {
  const r = s.roster;
  const id = (r.pet ?? (r.pets.vesper.owned ? 'vesper' : null)) as PetId | null;
  if (!id || !r.pets[id].owned) return null;
  const p = r.pets[id];
  const egg = p.hatch > 0;
  const tier = petTier(p.level);
  const stage = egg ? 'egg' : (['hatchling', 'drake', 'skyDragon'] as const)[tier];
  const power = egg ? 0 : breathPower(s);
  const every = breathEvery(s);
  return {
    name: petName(r, id), // PETS (order 106)
    stage,
    stageName: egg ? 'Egg' : PETS[id].tiers[tier],
    level: egg ? 0 : p.level,
    maxLevel: 30,
    hatchKills: egg ? PETS[id].hatch - p.hatch : 0,
    hatchNeed: PETS[id].hatch,
    breathEvery: every,
    breathIn: egg ? 0 : r.run.petIn,
    breathDamage: egg ? 0 : breathDamage(s),
    power,
    nextPower: id === 'vesper' && !egg && vesperLevel(s) < 10 ? B.dragonPower(vesperLevel(s) + 1) * (power / Math.max(1e-12, B.dragonPower(vesperLevel(s)) || 1e-12)) : null,
    nextCost: id === 'vesper' && !egg ? B.dragonCost(vesperLevel(s)) : null,
    affordable: id === 'vesper' && !egg && B.dragonCost(vesperLevel(s)) !== null && s.embers >= (B.dragonCost(vesperLevel(s)) ?? Infinity),
    text: egg ? B.DRAGON.eggText(Math.max(0, p.hatch)) : B.DRAGON.text(+every.toFixed(2), power),
  };
}

// ---------- STATS (order 87): attribute actions + the numbers the stat sheet reads (the same ones the engine uses) ----------
const NO_PTS = { str: 0, agi: 0, con: 0, int: 0, spi: 0, lck: 0 } as const;
const petAttrs = (s: GameState): { heal: number } => {
  const id = s.roster.pet;
  return id && s.roster.pets[id] ? petAttrMult(id, s.roster.pets[id].level) : { heal: 1 };
};
export const damageReduction = (s: GameState): number => axes(s).dr;
export const healPower = (s: GameState): number => axes(s).heal;
export const abilityPower = (s: GameState): number => axes(s).power;
/** Chance a kill pays lucky gold (x the Lucky Find multiplier): the Boon's chance plus LCK. */
export const luckyChance = (s: GameState): number => (has(s, 'luckyFind') ? B.BOON.luckyFind.chance : 0) + axes(s).luck;
export function allocAttr(s: GameState, attr: AttrId, n: number): GameEvent[] {
  stamp++;
  s.attrs ??= newAttrs();
  const res = allocAttrPts(s.attrs, attr, n, s.roster.hero.level);
  if (!res.ok) return [];
  stamp++;
  return [{ t: 'attrs', what: 'alloc', attr, n: res.n, cost: 0 }];
}
/** Gold for the next attribute reset: 0 the first time, then ATTR_RESPEC minutes of current income (the sinks' income measure). */
export const attrRespecCost = (s: GameState): number => respecCost(s.attrs ?? newAttrs(), goldPerMinute(s));
export function resetAttrs(s: GameState): GameEvent[] {
  stamp++;
  s.attrs ??= newAttrs();
  trimAttrs(s.attrs, s.roster.hero.level);
  const res = respecAttrs(s.attrs, s.gold, goldPerMinute(s));
  if (!res.ok) return [];
  s.gold = Math.max(0, s.gold - res.cost);
  stamp++;
  const ev: GameEvent[] = [{ t: 'attrs', what: 'reset', n: res.n, cost: res.cost }];
  if (res.cost > 0 && s.gear) { // a paid reset counts toward the gold quests like every other sink (order 86)
    const ge: GearEvent[] = [];
    bump(s.gear, 'goldSpent', ATTR_RESPEC.minutes, ge);
    for (const e of ge) ev.push({ t: 'gear', e });
  }
  return ev;
}

// Self-check (module load): BOON_IDS all have a home on the chart, so the atlas can grant every v0.1 Boon effect.
for (const b of BOON_IDS) if (!ATLAS_NODE_IDS.some((id) => B.ATLAS_NODES[id].boon === b)) throw new Error(`Boon ${b} has no atlas node`);
