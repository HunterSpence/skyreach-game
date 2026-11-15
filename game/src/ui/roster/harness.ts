/**
 * Roster lab harness (slice-roster): mounts the screens over a seeded sample state with a mock host. Wave 2 wires `/?roster=1` to
 * mountRosterHarness (one line in the app boot); today it runs from src/ui/roster/lab.html on the dev server.
 * Params: screen=allies|ally|pets|tree · ally=<id> · pet=<id> · node=<talent id> · boss=1 (swaps refused) · fresh=1 (a new player).
 * window.__roster exposes state() and act() for e2e.
 */
import { mountRoster } from './index';
import type { RosterScreen, RosterUiHost } from './host';
import { allyTalent, rosterAct, swap } from '../../core/allies';
import { newRoster } from '../../core/roster-codec';
import type { RosterAction, RosterCtx, RosterResult, RosterState } from '../../core/roster-codec';
import { heroPoints, recommendedPath } from '../../core/talents';
import { engine } from '../../core/index';

/** A mid-game player: 9 allies (Hale + Corin active = the Wall & Song duo), 5 pets (Vesper a Sky Dragon), hero Lv 42. */
export function sampleRoster(): RosterState {
  const r = newRoster();
  const lv: [string, number, number][] = [['brann', 160, 9], ['wren', 140, 7], ['lumen', 120, 6], ['kesh', 110, 5], ['astra', 96, 4], ['hale', 150, 11], ['corin', 132, 8], ['marro', 80, 3], ['dagny', 60, 2]];
  for (const [id, level, rank] of lv) Object.assign(r.allies[id as 'brann'], { owned: true, level, rank, xp: rank * 90 });
  swap(r, 0, 'hale', { boss: false });
  swap(r, 1, 'corin', { boss: false });
  for (const n of [0, 1, 2, 6, 7, 12, 13, 14, 15, 16, 17]) allyTalent(r, 'hale', n);
  for (const n of [6, 7, 8, 12, 13, 14, 0, 1]) allyTalent(r, 'corin', n);
  for (const n of [0, 1, 2, 3, 4, 5, 6, 7]) allyTalent(r, 'brann', n);
  Object.assign(r.pets.vesper, { owned: true, hatch: 0, level: 22, xp: 600, skills: [3, 2, 2, 0] });
  Object.assign(r.pets.emberfox, { owned: true, hatch: 0, level: 12, xp: 240, skills: [2, 1, 1, 0] });
  Object.assign(r.pets.ironboar, { owned: true, hatch: 0, level: 6, xp: 100, skills: [1, 1, 0, 0] });
  Object.assign(r.pets.stormhawk, { owned: true, hatch: 0, level: 3, xp: 40 });
  Object.assign(r.pets.cliffgoat, { owned: true, hatch: 6 });
  r.pet = 'vesper';
  r.treats = 7;
  Object.assign(r.hero, { level: 42, xp: 900, stages: [1, 2, 3, 4, 5], trophy: 2 });
  r.hero.talents.push(...recommendedPath('striker', heroPoints(r.hero) - 6));
  r.rev = 1;
  return r;
}

export function mountRosterHarness(el: HTMLElement, params = new URLSearchParams(location.search)): RosterUiHost {
  let state = params.get('fresh') === '1' ? newRoster() : sampleRoster();
  const ctx: RosterCtx = { bestFloor: 64, boss: params.get('boss') === '1', day: 30, gold: 5e6, goldPerMin: 2e4, phase: 'day' };
  const subs = new Set<() => void>();
  const notify = () => { for (const f of subs) f(); };
  const host: RosterUiHost = {
    state: () => state,
    ctx: () => ctx,
    act(a: RosterAction): RosterResult {
      const res = rosterAct(state, a, ctx);
      if (res.ok) {
        if (res.gold) ctx.gold = Math.max(0, ctx.gold - res.gold);
        state = { ...state }; // a new reference, as the app's save + reload would give
        notify();
      }
      return res;
    },
    onChange: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    art: () => null,
    fmt: (x) => engine.formatNumber(x),
    close: () => { document.documentElement.dataset.rosterClosed = '1'; },
  };
  const screen = params.get('screen') ?? 'allies';
  const s: RosterScreen = screen === 'pets' ? 'pets' : screen === 'tree' ? 'tree' : 'allies';
  const arg = screen === 'ally' ? params.get('ally') ?? 'hale' : s === 'pets' ? params.get('pet') ?? undefined : s === 'tree' ? params.get('node') ?? undefined : undefined;
  const handle = mountRoster(el, host, { screen: s, arg });
  (window as unknown as { __roster: unknown }).__roster = { state: () => state, act: host.act, ctx, show: handle.show };
  document.documentElement.dataset.rosterReady = '1';
  return host;
}
