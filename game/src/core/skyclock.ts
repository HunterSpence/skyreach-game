/**
 * THE SKY CLOCK (v0.2 slice-bosses; Hunter: "day and night give you different abilities ... so you have to fight at day or
 * night to beat some bosses or get extra damage to them ... make that cool"). Pure: no DOM, no fetch, no Date.now().
 * - The phase comes from the player's REAL local time: SERVER ms (GET /__time, anchored to performance.now() by serverClock, so
 *   changing the device clock does nothing) in the device's IANA zone (Intl), a zone change honoured at most once per 24 h.
 * - The moon is the real one (Meeus low-precision elongation; within hours of the published times).
 * Spec: docs/design/2026-11-14-bosses.md "The Sky Clock". Boss affinity data lives with the movesets (bosses.ts).
 */
export { bossAffinityMods, trialMods, type AffinityMods } from './bosses';

export type SkyPhase = 'dawn' | 'day' | 'dusk' | 'night';
export type MoonPhase = 'new' | 'waxing' | 'full' | 'waning';
export const SKY_PHASES: readonly SkyPhase[] = ['dawn', 'day', 'dusk', 'night'];
/** Local hours [start, end); night wraps midnight (20 -> 29 = 05 next day). */
export const PHASE_HOURS: Readonly<Record<SkyPhase, readonly [number, number]>> = { dawn: [5, 8], day: [8, 17], dusk: [17, 20], night: [20, 29] };
const NEXT: Readonly<Record<SkyPhase, SkyPhase>> = { dawn: 'day', day: 'dusk', dusk: 'night', night: 'dawn' };

export const SYNODIC_DAYS = 29.530588853;
/** Full / New = within this many days of the exact moment (about 3 nights a month each: rare, but every month). */
export const MOON_EVENT_DAYS = 1.5;
const DAY_MS = 86_400_000;

// ---------- Local wall time (Intl) ----------
const fmts = new Map<string, Intl.DateTimeFormat>();
export function isValidTz(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    fmts.set(tz, f);
  }
  return f;
}
/** The local wall-clock time encoded as if it were UTC (ms), so plain UTC maths reads local hours and dates. */
export function wallMs(ms: number, tz: string): number {
  const v: Record<string, number> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') v[p.type] = Number(p.value);
  return Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second) + (ms % 1000 + 1000) % 1000;
}
/** UTC ms of a local wall time (two passes: right across DST changes; our boundaries never fall in a DST gap). */
function utcOfWall(wall: number, tz: string, guessOffset: number): number {
  let utc = wall - guessOffset;
  utc = wall - (wallMs(utc, tz) - utc);
  return utc;
}

// ---------- The moon ----------
export interface MoonNow { moon: MoonPhase; age: number; illum: number; waxing: boolean }
const RAD = Math.PI / 180;
/** Meeus (Astronomical Algorithms ch. 48) low-precision phase: the mean elongation plus its largest periodic terms, so the
 *  published full and new moons land within a few hours (the plain mean month alone drifts by up to ~0.6 d). */
export function moonAt(ms: number): MoonNow {
  const d = (ms - Date.UTC(2000, 0, 1, 12)) / DAY_MS;
  const D = (297.8501921 + 12.19074912 * d) * RAD, M = (357.5291092 + 0.98560028 * d) * RAD, Mp = (134.9633964 + 13.06499295 * d) * RAD;
  const elong = D / RAD + 6.289 * Math.sin(Mp) - 2.1 * Math.sin(M) + 1.274 * Math.sin(2 * D - Mp) + 0.658 * Math.sin(2 * D) + 0.214 * Math.sin(2 * Mp) + 0.11 * Math.sin(D);
  const age = ((((elong / 360) * SYNODIC_DAYS) % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS;
  const half = SYNODIC_DAYS / 2;
  const moon: MoonPhase = age <= MOON_EVENT_DAYS || age >= SYNODIC_DAYS - MOON_EVENT_DAYS ? 'new'
    : Math.abs(age - half) <= MOON_EVENT_DAYS ? 'full' : age < half ? 'waxing' : 'waning';
  return { moon, age, illum: (1 - Math.cos((2 * Math.PI * age) / SYNODIC_DAYS)) / 2, waxing: age < half };
}

// ---------- The phase ----------
export interface SkyNow {
  phase: SkyPhase;
  /** 0..1 through the phase. */
  t: number;
  moon: MoonPhase; moonAge: number; illum: number; waxing: boolean;
  isFullMoon: boolean; isNewMoon: boolean;
  next: SkyPhase;
  /** Real ms until the next phase starts (DST-correct). */
  nextInMs: number;
}
export function phaseAtHour(h: number): SkyPhase {
  return h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 17 ? 'day' : h >= 17 && h < 20 ? 'dusk' : 'night';
}
export function skyPhase(nowMs: number, tz: string): SkyNow {
  const zone = isValidTz(tz) ? tz : 'UTC';
  const wall = wallMs(nowMs, zone), offset = wall - nowMs;
  const dayStart = Math.floor(wall / DAY_MS) * DAY_MS, h = (wall - dayStart) / 3_600_000;
  const phase = phaseAtHour(h);
  const [a, b] = PHASE_HOURS[phase];
  // a night's small hours belong to the night that began at 20:00 the day before
  const sWall = (phase === 'night' && h < 5 ? dayStart - DAY_MS : dayStart) + a * 3_600_000;
  const eWall = sWall + (b - a) * 3_600_000;
  const sUtc = utcOfWall(sWall, zone, offset), eUtc = utcOfWall(eWall, zone, offset);
  const m = moonAt(nowMs);
  return {
    phase, t: Math.min(1, Math.max(0, (nowMs - sUtc) / (eUtc - sUtc))),
    moon: m.moon, moonAge: m.age, illum: m.illum, waxing: m.waxing,
    isFullMoon: m.moon === 'full', isNewMoon: m.moon === 'new',
    next: NEXT[phase], nextInMs: Math.max(0, eUtc - nowMs),
  };
}

// ---------- The clock source and the zone rule ----------
/** One GET /__time sample ({ now: server ms }) with the performance.now() before and after the request. */
export interface TimeSample { serverMs: number; sentPerf: number; recvPerf: number }
/** A clock anchored to the server: performance.now() is monotonic, so a changed device clock cannot move it. */
export function serverClock(s: TimeSample): (perfNow: number) => number {
  const anchor = s.serverMs + Math.max(0, s.recvPerf - s.sentPerf) / 2;
  return (perfNow: number) => anchor + (perfNow - s.recvPerf);
}
/** Stored in the save: the zone in force and the SERVER ms it was adopted. */
export interface ClockState { tz: string; tzAt: number }
export const TZ_COOLDOWN_MS = DAY_MS;
/** The zone to use: the device's on first run; a changed device zone only once TZ_COOLDOWN_MS has passed (server time). */
export function resolveTz(st: ClockState | null, deviceTz: string, nowMs: number): { state: ClockState; changed: boolean; nextChangeAt: number } {
  const dev = isValidTz(deviceTz) ? deviceTz : 'UTC';
  if (!st || !st.tz || !isValidTz(st.tz)) return { state: { tz: dev, tzAt: nowMs }, changed: true, nextChangeAt: nowMs + TZ_COOLDOWN_MS };
  const ready = st.tzAt + TZ_COOLDOWN_MS;
  if (dev === st.tz) return { state: st, changed: false, nextChangeAt: ready };
  if (nowMs >= ready) return { state: { tz: dev, tzAt: nowMs }, changed: true, nextChangeAt: nowMs + TZ_COOLDOWN_MS };
  return { state: st, changed: false, nextChangeAt: ready };
}

// ---------- Phase powers ----------
/** Multipliers (1 = neutral) + additives (0 = neutral), in the atlas/gear modifier style. */
export interface SkyMods {
  power: 'solar' | 'lunar' | 'twilight';
  tap: number; critDamage: number; gold: number; skyfall: number; crew: number; dragon: number;
  /** Venom damage taken x; combo decay speed x (< 1 = slower); enemy HP / damage x; loot x; in-round elite chance x. */
  venomTaken: number; comboDecay: number; enemyHp: number; enemyDamage: number; loot: number; eliteChance: number;
  /** Added to BOTH Guard windows (PERFECT and GOOD), ms. */
  guardMs: number;
  /** Full Moon night: Moonlit elites with special drops. New Moon night: Shadow enemies. */
  moonlit: boolean; shadow: boolean;
  label: string;
}
export const SKY_POWER = {
  solar: { critDamage: 1.25, gold: 1.1, skyfall: 1.3 },
  lunar: { crew: 1.15, dragon: 1.2, guardMs: 20, venomTaken: 0.7 },
  twilight: { comboDecay: 0.75 },
  fullMoon: { lunarX: 2, eliteChance: 3 },
  newMoon: { enemyHp: 1.25, enemyDamage: 1.15, loot: 1.5 },
} as const;
const NEUTRAL: Omit<SkyMods, 'power' | 'label'> = {
  tap: 1, critDamage: 1, gold: 1, skyfall: 1, crew: 1, dragon: 1, venomTaken: 1, comboDecay: 1, enemyHp: 1, enemyDamage: 1, loot: 1, eliteChance: 1,
  guardMs: 0, moonlit: false, shadow: false,
};
/** k x a multiplier's effect: 1.2 at k 2 -> 1.4; at k 0.5 -> 1.1. */
const scale = (m: number, k: number): number => 1 + (m - 1) * k;

export function phaseMods(phase: SkyPhase, moon: MoonPhase): SkyMods {
  const S = SKY_POWER;
  if (phase === 'day') return { ...NEUTRAL, power: 'solar', label: 'Solar', critDamage: S.solar.critDamage, gold: S.solar.gold, skyfall: S.solar.skyfall };
  if (phase === 'dawn' || phase === 'dusk') {
    // Twilight: combo decays slower, and the two minor buffs (Solar gold, Lunar crew) at half strength.
    return { ...NEUTRAL, power: 'twilight', label: 'Twilight', comboDecay: S.twilight.comboDecay, gold: scale(S.solar.gold, 0.5), crew: scale(S.lunar.crew, 0.5) };
  }
  const k = moon === 'full' ? S.fullMoon.lunarX : 1;
  const m: SkyMods = {
    ...NEUTRAL, power: 'lunar', label: moon === 'full' ? 'Full Moon' : moon === 'new' ? 'New Moon' : 'Lunar',
    crew: scale(S.lunar.crew, k), dragon: scale(S.lunar.dragon, k), guardMs: S.lunar.guardMs * k, venomTaken: scale(S.lunar.venomTaken, k),
  };
  if (moon === 'full') { m.moonlit = true; m.eliteChance = S.fullMoon.eliteChance; }
  if (moon === 'new') { m.shadow = true; m.enemyHp = S.newMoon.enemyHp; m.enemyDamage = S.newMoon.enemyDamage; m.loot = S.newMoon.loot; }
  return m;
}

/** Forge materials that drop in one light only (gear-data MaterialId). Everything else: 1 in every phase. */
export const PHASE_MATERIALS: Readonly<Record<string, 'day' | 'night'>> = { crownShard: 'day', cometShard: 'night' };
export function phaseDropMult(materialId: string, phase: SkyPhase): number {
  const need = PHASE_MATERIALS[materialId];
  return need ? (phase === need ? 1 : 0) : 1;
}

// ---------- HUD chip ----------
export const PHASE_ICON: Readonly<Record<SkyPhase, string>> = { dawn: '🌅', day: '☀', dusk: '🌇', night: '🌙' };
export const PHASE_NAME: Readonly<Record<SkyPhase, string>> = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' };
/** "Dusk in 1h 12m" (minutes when under an hour). */
export function phaseChip(s: SkyNow): { icon: string; label: string; next: string } {
  const min = Math.ceil(s.nextInMs / 60_000), h = Math.floor(min / 60);
  const label = s.phase === 'night' && s.isFullMoon ? 'Full Moon' : s.phase === 'night' && s.isNewMoon ? 'New Moon' : PHASE_NAME[s.phase];
  return { icon: PHASE_ICON[s.phase], label, next: `${PHASE_NAME[s.next]} in ${h ? `${h}h ${min % 60}m` : `${min}m`}` };
}
