/**
 * Auto-buy policy (Hunter order 90, 2026-11-14). Pure: the engine hands in a snapshot of what each unit is worth (its own value
 * function: ally DPS; the Climber's tap damage x observed tap rate x crit x combo) and this module decides. It never touches state.
 * Only the Climber and the active allies come through here. Atlas nodes, Summit perks, Boons, ally slots, gear and the pet are
 * the player's choices and are never bought.
 * TODO(CORE-GOLD): add "+ pet training" as one more candidate once trainPet lands.
 */
import type { GameEvent, UnitId } from './api';
import { AUTO_LOOKAHEAD, MILESTONE_LEVELS, costOf } from './balance';

export interface AutoUnit {
  id: UnitId;
  level: number;
  /** Level-cost base (balance.levelCost). */
  base: number;
  /** DPS-equivalent power at a level; the engine's own value function, so no power maths is repeated here. */
  power(level: number): number;
}
export interface AutoEnv {
  units: readonly AutoUnit[];
  gold: number;
  /** Gold the pass never spends: autoReserve x the gold held when the pass began. */
  hold: number;
  /** Gold the next `sec` seconds should bring. */
  income(sec: number): number;
  /** Wait for a better unit only when income pays its gap within this many seconds. */
  saveSeconds: number;
}
/** `from` -> `to` is a run of levels of one unit; milestone = it reaches the unit's next x2. */
export interface AutoStep { unit: UnitId; from: number; to: number; cost: number; milestone: boolean }
export type AutoPlan =
  | { act: 'buy'; step: AutoStep }
  | { act: 'save'; step: AutoStep; seconds: number }
  | { act: 'wait'; step: AutoStep | null };

/**
 * The next move. Candidates per unit: +1 level, and, when the unit is within AUTO_LOOKAHEAD levels of its next x2 milestone, the
 * whole bundle up to it (its cost vs the doubled power), so it pushes milestones instead of spreading single levels. The target is
 * the candidate with the most power per gold. Affordable -> buy it. Not affordable: wait (`save`) when the income of the next
 * `saveSeconds` covers the gap, else buy the best candidate that IS affordable; `wait` when none is. A level that adds no power is
 * never bought.
 */
export function planAutoBuy(env: AutoEnv): AutoPlan {
  let target: AutoStep | null = null;
  let tv = 0;
  let ready: AutoStep | null = null;
  let rv = 0;
  for (const u of env.units) {
    const p0 = u.power(u.level);
    const toX2 = MILESTONE_LEVELS - (u.level % MILESTONE_LEVELS); // 1..MILESTONE_LEVELS
    for (const k of toX2 > 1 && toX2 <= AUTO_LOOKAHEAD ? [1, toX2] : [1]) {
      const cost = costOf(u.base, u.level, k);
      const v = (u.power(u.level + k) - p0) / cost;
      const step: AutoStep = { unit: u.id, from: u.level, to: u.level + k, cost, milestone: k === toX2 };
      if (v > tv) [tv, target] = [v, step];
      if (v > rv && env.gold >= cost + env.hold) [rv, ready] = [v, step];
    }
  }
  if (!target) return { act: 'wait', step: null };
  const gap = target.cost + env.hold - env.gold;
  if (gap <= 0) return { act: 'buy', step: target };
  const inc = env.income(env.saveSeconds);
  if (gap <= inc) return { act: 'save', step: target, seconds: Math.min(env.saveSeconds, Math.max(1, Math.ceil((gap * env.saveSeconds) / inc))) };
  return ready ? { act: 'buy', step: ready } : { act: 'wait', step: target };
}

type BuyEvent = Extract<GameEvent, { t: 'buy' }>;
/** Merge the auto `buy` events of one unit into one (levels and cost summed, milestone OR-ed), at the first one's place. Other
 *  events and manual buys pass through. One event per unit per pass, and per catch-up call: no event storm. */
export function coalesceAuto(ev: GameEvent[]): GameEvent[] {
  if (!ev.some((e) => e.t === 'buy' && e.auto)) return ev;
  const at = new Map<UnitId, BuyEvent>();
  const out: GameEvent[] = [];
  for (const e of ev) {
    if (e.t !== 'buy' || !e.auto) { out.push(e); continue; }
    const m = at.get(e.unit);
    if (m) {
      m.levels += e.levels;
      m.cost += e.cost;
      m.milestone ||= e.milestone;
    } else {
      const c = { ...e };
      at.set(e.unit, c);
      out.push(c);
    }
  }
  return out;
}

export interface AutoLast { unit: UnitId; levels: number; at: number }
// Transient on purpose: the view's "what auto-buy just did" is never saved (a save holds only game state).
const last = new WeakMap<object, AutoLast>();
/** Remember a pass's biggest buy (most levels) for the view; `at` = game seconds. A pass that bought nothing keeps the old one. */
export function rememberAuto(key: object, ev: GameEvent[], at: number): void {
  let best: BuyEvent | null = null;
  for (const e of ev) if (e.t === 'buy' && (!best || e.levels > best.levels)) best = e;
  if (best) last.set(key, { unit: best.unit, levels: best.levels, at });
}
export const lastAuto = (key: object): AutoLast | null => last.get(key) ?? null;
