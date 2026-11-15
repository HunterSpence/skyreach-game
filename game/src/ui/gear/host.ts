/**
 * The contract between the gear/live-ops screens and the game (v0.2 slice-gearui). The screens never touch GameState: they
 * read the GearState through `gear()` and change it only through `run()`, which the game implements once (wave 2 merge).
 */
import type { Rng } from '../../core/api';
import type { LiveClock } from '../../core/daily';
import type { GearCtx, GearState, Res } from '../../core/gear-data';

/** Every sound the screens ask for (the game maps them onto its SFX bank; unknown kinds may be ignored). */
export type GearSfx =
  | 'tap' | 'open' | 'close' | 'equip' | 'unequip' | 'lock' | 'salvage' | 'error'
  | 'strike' | 'success' | 'fail' | 'reshape'
  | 'socket' | 'merge' | 'craft'
  | 'anvil' | 'forge' | 'celestial'
  | 'portal' | 'flip' | 'flipRare' | 'legendary'
  | 'claim' | 'chest' | 'coin';

/** A manifest image: url, and the frame count when it is a horizontal sprite strip (frame 0 is shown). */
export interface ArtRef { url: string; frames?: number }

export interface GearUiHost {
  /** The live GearState (the save's `gear` field). The screens only read it; every change goes through run(). */
  gear(): GearState;
  /** Reducer context: all-time best floor, dragon/abilities unlocked, current gold and gold income per minute (Forge prices). */
  ctx(): GearCtx;
  /**
   * Trusted time for resets and countdowns: the host's time from GET /__time, kept running with performance.now() between
   * fetches (`host: true`), else the device clock (`host: false`). tz = minutes east of UTC at that instant (-getTimezoneOffset()).
   */
  now(): LiveClock;
  /**
   * The one mutation entry. The game calls fn(liveGearState, ctx(), its Rng) and then, before returning res: adds res.gold
   * (minutes of current income) as gold, takes res.goldCost gold (Forge), recomputes GearMods when modsChanged(res.events),
   * persists the save and notifies subscribe() listeners. A failed res (ok: false) changes nothing.
   */
  run<T>(fn: (g: GearState, ctx: GearCtx, rng: Rng) => Res<T>): Res<T>;
  /** Changes made outside run() (boss drops, quest progress from play, a daily reset). Returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  /** Manifest art by id: icons without the "icon-" prefix (`gear-emberFang`, `gem-ruby-2`, `cur-skyhearts` …), sprites by
   *  id (`climber-breaker`). null = not generated yet: the screens draw their procedural placeholder. */
  art(id: string): ArtRef | null;
  /** Sprite ids for the Hero portrait, preferred first (e.g. ['climber-breaker', 'climber']). */
  climber(): readonly string[];
  sfx(kind: GearSfx): void;
  /** True when motion must be cut: the in-game reduce-motion setting or the OS preference. */
  reducedMotion(): boolean;
  /** A Guardian fight is running: the login calendar never pops up on its own then. Optional (default false). */
  inFight?(): boolean;
  /** Where sheets mount (default document.body). */
  root?: HTMLElement;
}

/** Screens the UI can open. `arg` carries an item id (item, enchant), a recipe id (forge) or a tab name. */
export type GearScreen =
  | 'hero' | 'inventory' | 'item' | 'enchant' | 'gems' | 'forge' | 'summon' | 'quests' | 'calendar' | 'trophies'
  | 'caches' | 'trader' | 'skyhearts' | 'hub';
