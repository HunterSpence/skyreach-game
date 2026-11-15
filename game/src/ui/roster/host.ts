/**
 * The roster screens' only door to the game (slice-roster). Wave 2's app implements it over the engine; the lab harness
 * implements it over a seeded sample state. Every write goes through act(), which runs core rosterAct() and saves.
 */
import type { RosterAction, RosterCtx, RosterResult, RosterState } from '../../core/roster-codec';
import type { AllyId, Source } from '../../core/allies-data';

export type RosterScreen = 'allies' | 'pets' | 'tree';
export interface RosterUiHost {
  /** Current state (read-only for the UI). */
  state(): RosterState;
  /** bestFloor, boss (swaps refused), day (free respec), gold, goldPerMin (respec prices), Skyclock phase. */
  ctx(): RosterCtx;
  /** Runs core rosterAct(state, action, ctx), deducts `gold` when present, saves, re-renders, and returns the result. */
  act(a: RosterAction): RosterResult;
  /** Called after every change (from act() or from the game: XP, unlocks). Returns the unsubscribe. */
  onChange(cb: () => void): () => void;
  /** Painted art URL for an asset id (ally-<id>, pet-<id>-<tier>, talent-<branch>, keystone-<id>) or null → built-in SVG. */
  art(id: string): string | null;
  /** engine.formatNumber (3 significant digits, K/M/B…). */
  fmt(x: number): string;
  /** Close the roster (back to the game). */
  close(): void;
  /** Optional: how an unowned ally unlocks now (QA R3-3: the partner not picked waits longer); absent = its data sources. */
  sources?(id: AllyId): readonly Source[];
  /** Optional: the climber class id, for the party strip. */
  climber?(): { name: string; className: string } | null;
}
export interface RosterHandle {
  show(screen: RosterScreen, arg?: string): void;
  update(): void;
  destroy(): void;
}
