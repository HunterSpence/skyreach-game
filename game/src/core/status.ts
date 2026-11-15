/**
 * STATUS (order 124; Hunter: "Bosses to give debuffs and burning and acid and frozen if you dont block it"). Party-wide debuffs an
 * UNGUARDED Guardian or elite landing leaves (a GOOD or PERFECT Guard prevents them; a whiff does not), cleansed on every floor
 * clear, floor change and party down. Pure numbers + a tiny mutable run state (one object per climb, mutated in place: no per-frame
 * allocation). The engine owns the timing (tick sub-steps end where a status ends, so elapse() stays partition-invariant).
 *
 * Idle budget: a full Burn (3 stacks for its whole duration) costs 6% of max HP; the closed-form survival maths (crewSurvives) has no
 * statuses, which the cutover gate test checks still holds (an idle party with no Guard keeps its floor).
 */
import type { AttackKind, GameEvent } from './api';
import { ELITE_STATUS_OF_KIND, MOVE_STATUS, STATUS_OF_KIND } from './bosses';
import type { StatusKind } from './bosses';

export type { StatusKind };
export const STATUS_KINDS: readonly StatusKind[] = ['burn', 'acid', 'frozen', 'weaken'];

export const STATUS = {
  /** Damage over time: perStack x max HP per second per stack; each unguarded hit adds a stack (max 3) and refreshes the timer. */
  burn: { name: 'Burning', seconds: 5, maxStacks: 3, perStack: 0.004 },
  /** Hits (party and allies) deal `taken` more. */
  acid: { name: 'Acid', seconds: 6, maxStacks: 1, taken: 0.2 },
  /** Allies attack `slow` slower; Guard windows shrink by `guard` (GOOD never below 110 ms). */
  frozen: { name: 'Frozen', seconds: 3.5, maxStacks: 1, slow: 0.25, guard: 0.2 },
  /** Allies deal `cut` less damage. */
  weaken: { name: 'Weakened', seconds: 5, maxStacks: 1, cut: 0.15 },
} as const;

const pct = (x: number): string => `${+(x * 100).toFixed(1)}%`;
export const STATUS_TEXT: Readonly<Record<StatusKind, (stacks: number) => string>> = {
  burn: (n) => `Loses ${pct(STATUS.burn.perStack * n)} max HP per second (${n}/${STATUS.burn.maxStacks} stacks). Guard fire moves to stop it.`,
  acid: () => `Takes ${pct(STATUS.acid.taken)} more damage from hits. Guard venom moves to stop it.`,
  frozen: () => `Allies attack ${pct(STATUS.frozen.slow)} slower; Guard windows ${pct(STATUS.frozen.guard)} narrower. Guard ice and stun moves.`,
  weaken: () => `Allies deal ${pct(STATUS.weaken.cut)} less damage. Guard shadow moves to stop it.`,
};

/** Seconds left per status (0 = off) and Burn's stacks. */
export interface StatusRun { left: Record<StatusKind, number>; stacks: number }
export const newStatusRun = (): StatusRun => ({ left: { burn: 0, acid: 0, frozen: 0, weaken: 0 }, stacks: 0 });

/** The status an unguarded landing applies: a Guardian move by its id (then its kind), an elite by its kind, minions never. */
export function statusOfHit(source: 'guardian' | 'elite' | 'minion', moveId: string | null, kind: AttackKind): StatusKind | null {
  if (source === 'minion' || kind === 'charge') return null; // a Charge cannot be Guarded, so it never afflicts
  if (source === 'elite') return ELITE_STATUS_OF_KIND[kind] ?? null;
  return (moveId ? MOVE_STATUS[moveId] : undefined) ?? STATUS_OF_KIND[kind] ?? null;
}
/** Apply (or refresh) a status; Burn stacks. True when it was off (the 'status on' event). */
export function afflict(r: StatusRun, k: StatusKind): boolean {
  const was = r.left[k] > 0;
  r.left[k] = STATUS[k].seconds;
  if (k === 'burn') r.stacks = was ? Math.min(STATUS.burn.maxStacks, r.stacks + 1) : 1;
  return !was;
}
export const burnDps = (r: StatusRun, maxHp: number): number => (r.left.burn > 0 ? r.stacks * STATUS.burn.perStack * maxHp : 0);
/** Allies' damage per second x (Frozen slows their attacks, Weaken cuts their hits). */
export const crewStatusMult = (r: StatusRun): number => (r.left.frozen > 0 ? 1 - STATUS.frozen.slow : 1) * (r.left.weaken > 0 ? 1 - STATUS.weaken.cut : 1);
export const takenMult = (r: StatusRun): number => (r.left.acid > 0 ? 1 + STATUS.acid.taken : 1);
export const guardStatusMult = (r: StatusRun): number => (r.left.frozen > 0 ? 1 - STATUS.frozen.guard : 1);
/** Seconds to the next status ending (Infinity: none on). */
export function nextStatusEnd(r: StatusRun): number {
  let m = Infinity;
  for (const k of STATUS_KINDS) if (r.left[k] > 0 && r.left[k] < m) m = r.left[k];
  return m;
}
export const anyStatus = (r: StatusRun): boolean => r.left.burn > 0 || r.left.acid > 0 || r.left.frozen > 0 || r.left.weaken > 0;
/** A catch-up batch (many ticks at once): only each status's last start / end survives, never a spam of on/off pairs. */
export function coalesceStatus(ev: GameEvent[]): GameEvent[] {
  let n = 0;
  for (const e of ev) if (e.t === 'status') n++;
  if (n <= 1) return ev;
  const last = new Map<string, GameEvent>();
  for (const e of ev) if (e.t === 'status') last.set(e.id, e);
  return ev.filter((e) => e.t !== 'status' || last.get(e.id) === e);
}
