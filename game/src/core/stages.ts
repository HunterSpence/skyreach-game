/**
 * Stages (v0.2 slice-gear, design §8): the climb in named stages, each ending in a stage boss (the Keeper on its last floor,
 * guarding the gate to the next band), with elites (sub-bosses) inside. Pure. Wave 2's enemy-groups slice wires these in.
 */
import { guardianSlot } from './assets';
import { GUARDIAN_TROPHY_NAMES } from './gear-data';

/** bg = the stage's own background set (far/mid/near layers; ids 1-6 are the sky-band sets already shipped). */
export interface Stage { n: number; name: string; first: number; last: number; band: number; bg: string }
/** The named stages. The first six match the sky bands (10 floors each); later stages grow longer. */
export const STAGES: readonly Stage[] = [
  { n: 1, name: 'Meadow Gate', first: 1, last: 10, band: 0, bg: 'meadow' },
  { n: 2, name: 'Cloud Sea', first: 11, last: 20, band: 1, bg: 'cloud' },
  { n: 3, name: 'Storm Front', first: 21, last: 30, band: 2, bg: 'storm' },
  { n: 4, name: 'Aurora Reach', first: 31, last: 40, band: 3, bg: 'aurora' },
  { n: 5, name: 'High Orbit', first: 41, last: 50, band: 4, bg: 'orbit' },
  { n: 6, name: 'Starfield', first: 51, last: 60, band: 5, bg: 'star' },
  { n: 7, name: 'Comet Road', first: 61, last: 80, band: 5, bg: 'comet' },
  { n: 8, name: 'Nebula Deep', first: 81, last: 100, band: 5, bg: 'nebula' },
  { n: 9, name: 'Pulsar Steps', first: 101, last: 130, band: 5, bg: 'pulsar' },
  { n: 10, name: 'Eventide Rim', first: 131, last: 160, band: 5, bg: 'eventide' },
  { n: 11, name: 'Crown of Stars', first: 161, last: 200, band: 5, bg: 'crown' },
];
/** Past the table: "Endless Sky I, II …", 50 floors each, cycling these background sets. */
export const ENDLESS_FLOORS = 50;
export const ENDLESS_BGS: readonly string[] = ['drift', 'rift', 'halo'];
const LAST = STAGES[STAGES.length - 1];
const roman = (n: number): string => {
  const r: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = '';
  for (const [v, t] of r) while (n >= v) { s += t; n -= v; }
  return s;
};

/** The stage a floor belongs to (floor >= 1; any finite floor). */
export function stageOf(floor: number): Stage {
  const f = Math.max(1, Math.floor(floor) || 1);
  const hit = STAGES.find((s) => f <= s.last);
  if (hit) return hit;
  const k = Math.floor((f - LAST.last - 1) / ENDLESS_FLOORS); // 0 = Endless Sky I
  const first = LAST.last + 1 + k * ENDLESS_FLOORS;
  return { n: STAGES.length + 1 + k, name: `Endless Sky ${roman(k + 1)}`, first, last: first + ENDLESS_FLOORS - 1, band: 5, bg: ENDLESS_BGS[k % ENDLESS_BGS.length] };
}
/** Stage n (1-based) by number. */
export function stageByNumber(n: number): Stage {
  if (n <= STAGES.length) return STAGES[Math.max(1, n) - 1];
  return stageOf(LAST.last + 1 + (n - STAGES.length - 1) * ENDLESS_FLOORS);
}
/** The stage boss: the Guardian on the stage's last floor (always a Keeper floor: every last is a multiple of 10). */
export function stageBoss(n: number): { stage: number; floor: number; name: string } {
  const s = stageByNumber(n);
  return { stage: s.n, floor: s.last, name: GUARDIAN_TROPHY_NAMES[guardianSlot(s.last)] };
}
export const isStageBossFloor = (floor: number): boolean => stageOf(floor).last === Math.floor(floor);
/** Elites: the last Sentinel (index ELITE_INDEX) on every floor ending in 7. */
export const ELITE_INDEX = 4;
export const isElite = (floor: number): boolean => Math.floor(floor) % 10 === 7;
/** One named elite per stage (INT-CORE fix: stages 7+ repeated stage 6's name). Endless Sky stages cycle them with a numeral. */
const ELITE_NAMES = [
  'Mossling Alpha', 'Gust Wisp Matriarch', 'Thunder Hound Packlord', 'Prism Moth Empress', 'Satellite Overseer', 'Nebula Wraithlord',
  'Comet Tail Outrider', 'Deepcloud Leviathan', 'Pulsar Beacon Knight', 'Eventide Lantern Sage', 'Starcrown Herald',
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
export const eliteName = (floor: number): string => {
  const n = stageOf(floor).n;
  if (n <= ELITE_NAMES.length) return ELITE_NAMES[n - 1];
  const k = n - ELITE_NAMES.length - 1; // Endless Sky stages
  return `${ELITE_NAMES[k % ELITE_NAMES.length]} ${ROMAN[Math.floor(k / ELITE_NAMES.length) % ROMAN.length]}`;
};
/** Skyhearts for the first-ever kill of stage n's boss: 1 for the six sky-band stages, 2 after (scarce by design). */
export const stageFirstSkyhearts = (n: number): number => (n <= 6 ? 1 : 2);

// ---------- Eras: Reforge count re-themes every stage (Hunter: "different backgrounds when you prestige") ----------
/** An era swaps the far sky layer for its own and applies one colour grade + weather + particle preset to every stage, so
 *  5 eras x N stages never needs 5N paintings: the stage keeps its mid and near layers. Era 1 keeps the stage's own far layer. */
export interface Era {
  n: number; name: string; from: number;
  /** null = the stage's own far layer. */
  far: string | null;
  /** CSS-filter-like grade for the battle's post pass: hue shift (deg), saturation and brightness multipliers, and a tint wash. */
  grade: { hue: number; sat: number; bright: number; tint: string; tintAlpha: number };
  weather: 'none' | 'lanterns' | 'starfall' | 'ash' | 'aurora';
  particles: 'motes' | 'embers' | 'stars' | 'cinders' | 'ribbons';
}
export const ERAS: readonly Era[] = [
  { n: 1, name: 'Dawn', from: 0, far: null, grade: { hue: 0, sat: 1, bright: 1, tint: '#ffffff', tintAlpha: 0 }, weather: 'none', particles: 'motes' },
  { n: 2, name: 'Dusk', from: 1, far: 'dusk', grade: { hue: -12, sat: 1.1, bright: 0.85, tint: '#ff9a5c', tintAlpha: 0.18 }, weather: 'lanterns', particles: 'embers' },
  { n: 3, name: 'Starfall', from: 5, far: 'starfall', grade: { hue: 10, sat: 0.9, bright: 0.75, tint: '#6f7dff', tintAlpha: 0.2 }, weather: 'starfall', particles: 'stars' },
  { n: 4, name: 'Eclipse', from: 15, far: 'eclipse', grade: { hue: -20, sat: 0.7, bright: 0.6, tint: '#ff4d6a', tintAlpha: 0.15 }, weather: 'ash', particles: 'cinders' },
  { n: 5, name: 'Celestial', from: 40, far: 'celestial', grade: { hue: 0, sat: 1.2, bright: 1.05, tint: '#8ff7ff', tintAlpha: 0.15 }, weather: 'aurora', particles: 'ribbons' },
];
/** The era of a Reforge count (0 Reforges = Dawn). */
export function eraOf(reforges: number): Era {
  const r = Math.max(0, Math.floor(reforges) || 0);
  let e = ERAS[0];
  for (const x of ERAS) if (r >= x.from) e = x;
  return e;
}
/** The layers and preset the battle draws for a stage in an era. Layer ids follow the shipped `bg-<id>-<layer>` naming. */
export function stageBg(stage: number, era: number): { bg: string; far: string; mid: string; near: string; era: Era } {
  const s = stageByNumber(stage);
  const e = ERAS[Math.min(ERAS.length, Math.max(1, Math.floor(era) || 1)) - 1];
  return { bg: s.bg, far: e.far ? `bg-${e.far}-far` : `bg-${s.bg}-far`, mid: `bg-${s.bg}-mid`, near: `bg-${s.bg}-near`, era: e };
}
