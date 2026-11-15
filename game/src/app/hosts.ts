/** The app's side of the v0.2 screen contracts: GearUiHost (gear + live-ops) and RosterUiHost (allies, pets, hero tree), both
 *  over the live GameState through the engine (engine.gearAct / engine.rosterAct), plus the host clock (GET /__time). */
import { engine } from '../core';
import { rosterAct as rosterReduce } from '../core/allies';
import { allySources, incomeWithin, rosterCtx, rosterPrice } from '../core/engine';
import { sentinelGold } from '../core/balance';
import { serverClock } from '../core/skyclock';
import type { GameEvent, GameState, Rng } from '../core/api';
import type { AssetManifest } from '../core/assets';
import type { GearCtx } from '../core/gear-data';
import type { RosterAction, RosterResult } from '../core/roster-codec';
import { ASSET_BASE } from '../core/assets';
import type { ArtRef, GearUiHost } from '../ui/gear/host';
import type { RosterUiHost } from '../ui/roster/host';

// ---------- rewards priced in minutes of income ----------
/** Gold for a reward given in "minutes of current income" (raid mail, chests): the GOLD the climb earns per minute (the same measure
 *  engine.gearAct uses, floored at one Sentinel's gold), never damage per second (red-team 11-14 #2: minutes x 60 x crewDps paid
 *  16,000x too much at floor 70). */
export function rewardGold(s: GameState, minutes: number): number {
  if (!(minutes > 0) || !Number.isFinite(minutes)) return 0;
  return minutes * Math.max(incomeWithin(s, 60), sentinelGold(s.bestFloor));
}

// ---------- the host clock ----------
/** Server ms anchored to performance.now() (a changed device clock cannot move it); null until the first answer (offline, vite). */
export interface HostClock { now(): number | null; ready: Promise<boolean> }
const TIME_EVERY_MS = 10 * 60_000;
export function createHostClock(enabled: boolean): HostClock {
  let clock: ((p: number) => number) | null = null;
  async function sample(): Promise<boolean> {
    try {
      const sentPerf = performance.now();
      const r = await fetch('/__time', { cache: 'no-store', credentials: 'same-origin' });
      const recvPerf = performance.now();
      if (!r.ok) return false;
      const j = await r.json() as { now?: unknown };
      if (typeof j.now !== 'number' || !Number.isFinite(j.now)) return false;
      clock = serverClock({ serverMs: j.now, sentPerf, recvPerf });
      return true;
    } catch { return false; }
  }
  const ready = enabled ? sample() : Promise.resolve(false);
  if (enabled) setInterval(() => { if (!document.hidden) void sample(); }, TIME_EVERY_MS);
  return { now: () => (clock ? clock(performance.now()) : null), ready };
}
export const deviceTz = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

// ---------- art ----------
export function artRef(m: AssetManifest | null, id: string): ArtRef | null {
  if (!m) return null;
  const sp = (m.sprites as Record<string, { file: string; frames?: { count: number } } | undefined>)[id];
  if (sp) return { url: `${ASSET_BASE}${sp.file}`, frames: sp.frames?.count };
  const ic = (m.icons as Record<string, { file: string } | undefined>)[id];
  return ic ? { url: `${ASSET_BASE}${ic.file}` } : null;
}

/** What both hosts need from the app. */
export interface HostDeps {
  state(): GameState;
  rng: Rng;
  /** The app's emit(): records, feeds the battle, re-renders on notable events. */
  emit(ev: readonly GameEvent[]): void;
  save(): void;
  manifest(): AssetManifest | null;
  clock: HostClock;
  reduced(): boolean;
  inFight(): boolean;
  /** The Trophies sheet picked a title / name colour (gear names): mirror it to the shared profile (identity). */
  onCosmetics?(title: string | null, color: string | null): void;
}

// ---------- gear ----------
export function createGearHost(d: HostDeps): GearUiHost & { notify(): void } {
  const subs = new Set<() => void>();
  const notify = (): void => { for (const f of subs) f(); };
  /** The engine's own reducer context, read through a refused no-op call (one home for the rule: engine.gearCtx). */
  function ctx(): GearCtx {
    let got: GearCtx | null = null;
    engine.gearAct(d.state(), (_g, c) => { got = c; return { ok: false, events: [] }; }, d.rng);
    return got!;
  }
  return {
    gear: () => d.state().gear,
    ctx,
    now() {
      const host = d.clock.now();
      const now = host ?? Date.now();
      return { now, tz: -new Date(now).getTimezoneOffset(), host: host !== null };
    },
    run(fn) {
      let res: ReturnType<typeof fn> | null = null;
      const g0 = d.state().gear, title = g0.title, color = g0.color;
      const ev = engine.gearAct(d.state(), (g, c, r) => (res = fn(g, c, r)), d.rng);
      d.emit(ev);
      if (res!.ok) {
        d.save();
        notify();
        const g = d.state().gear;
        if (g.title !== title || g.color !== color) d.onCosmetics?.(g.title, g.color); // the Trophies sheet's title / colour: the shared profile
      }
      return res!;
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    art: (id) => artRef(d.manifest(), id),
    climber: () => [`climber-${d.state().climberClass}`, 'climber'],
    sfx: () => undefined, // shortcut: the battle exposes no SFX port yet; the screens stay silent until INT-BATTLE adds one
    reducedMotion: d.reduced,
    inFight: d.inFight,
    notify,
  };
}

// ---------- roster ----------
export function createRosterHost(d: HostDeps, close: () => void): RosterUiHost & { notify(): void } {
  const subs = new Set<() => void>();
  const notify = (): void => { for (const f of subs) f(); };
  return {
    state: () => d.state().roster,
    ctx: () => rosterCtx(d.state()),
    act(a: RosterAction): RosterResult {
      const s = d.state();
      // The pure reducer is deterministic: a dry run on a copy gives the refusal text (engine.rosterAct returns [] on a refusal).
      const dry = rosterReduce(structuredClone(s.roster), a, rosterCtx(s));
      if (!dry.ok) return dry;
      // ORDER 110: a swap / recruit fee the dry run cannot see. Short gold used to return the dry run's ok (a "joins" toast) while the
      // engine refused: nothing changed. Now the refusal says the price.
      const price = rosterPrice(s, a);
      if (price > 0 && !(s.gold >= price)) return { ok: false, events: [], error: `Need ${engine.formatNumber(price)} gold (you have ${engine.formatNumber(s.gold)})` };
      d.emit(engine.rosterAct(s, a));
      d.save();
      notify();
      return dry;
    },
    onChange(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    art: (id) => artRef(d.manifest(), id)?.url ?? null,
    fmt: (x) => engine.formatNumber(x),
    close,
    sources: (id) => allySources(d.state(), id),
    climber() {
      const s = d.state();
      const c = engine.view(s).classes.find((x) => x.id === s.climberClass);
      return { name: 'Climber', className: c?.name ?? '' };
    },
    notify,
  };
}
