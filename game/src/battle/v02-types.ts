/**
 * Local typed shim of the v0.2 integration contract (INT-CONTRACT.md, 2026-11-14 19:00) for the battle. INT-CORE adds the same
 * names to core/api.ts; this file mirrors them so the battle builds before that lands. `V02View` / `V02Event` are written so they
 * stay valid after the merge: the GameView fields become required there (an intersection with Partial keeps them required) and
 * the new event kinds become members of GameEvent (a duplicate union member is harmless). Delete this file once core/api.ts
 * exports the names and the imports point there.
 */
import type { GameEvent, GameView } from '../core/api';

export type EnemyKind = 'minion' | 'elite' | 'warden' | 'keeper';
export interface EnemyView { slot: number; sprite: string; kind: EnemyKind; name: string; hp: number; maxHp: number; focused: boolean; alive: boolean }
export interface EncounterView { label: 'ROUND' | 'MINI-BOSS' | 'BOSS'; round: number; rounds: number; wave: number; waves: number }
export interface BossView { name: string; title: string; phase: 1 | 2 | 3; shield: number; signature: string | null; affinity: 'sunborn' | 'moonborn' | 'twilight' | 'none' }
/** int-core derives it from s.sky; before the app sets it the phase may be '' (treat as 'day'). */
export interface SkyView { phase: 'dawn' | 'day' | 'dusk' | 'night'; t: number; moon: 'new' | 'waxing' | 'full' | 'waning'; nextInMs: number; mods: string[] }
export interface AllyView { id: string; name: string; sprite: string; weapon: string; hp: number; maxHp: number; downUntil: number; dps: number }
export interface PetView { id: string; name: string; sprite: string; tier: 1 | 2 | 3; level: number; buff: string }
export interface HeroView { level: number; xp: number; xpNext: number; points: number }

export interface V02Fields {
  enemies: EnemyView[];
  encounter: EncounterView;
  boss: BossView | null;
  sky: SkyView;
  allies: AllyView[];
  pet: PetView | null;
  hero: HeroView;
  stageBg: string;
  era: number;
}
/** The view the battle reads: today's GameView, plus the v0.2 fields when the core fills them. */
export type V02View = GameView & Partial<V02Fields>;

export type V02NewEvent =
  | { t: 'bossIntro'; slot: number; name: string; title: string; teaser: string }
  | { t: 'bossPhase'; phase: 2 | 3 }
  | { t: 'bossMove'; move: string; name: string; vfx: string; palette: string; signature: boolean }
  | { t: 'shield'; armour: number; broken: boolean }
  | { t: 'encounterClear'; label: 'ROUND' | 'MINI-BOSS' | 'BOSS' }
  | { t: 'waveSpawn'; wave: number; slots: number[] }
  | { t: 'focus'; slot: number }
  | { t: 'petAttack'; dmg: number }
  | { t: 'allyAttack'; ally: string; dmg: number; target: number }
  | { t: 'guardResult'; result: 'perfect' | 'good' | 'whiff' }
  // int-core b2e64fe extras
  | { t: 'bossMech'; what: 'cancel' | 'mirror'; ms?: number };
/** Optional fields int-core b2e64fe adds to existing events (hit.to = the tapped foe slot, kill.slot, the telegraph's boss move). */
export interface V02EventExtras {
  to?: number; slot?: number; elite?: boolean; id?: string; pet?: string;
  move?: string; vfx?: string; pulses?: number; signature?: boolean; palette?: readonly [number, number, number];
}
export type V02Event = GameEvent | V02NewEvent;
