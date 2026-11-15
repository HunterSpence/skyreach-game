/**
 * Identity lab (dev only, identity-lab.html; not in the production build): mounts the social surfaces slice-identity draws on, outside
 * the app shell, so tests/e2e/identity.spec.ts can check them before the panels2 / gearui / roster slices merge. The host endpoints are
 * mocked by the spec (page.route). ?view=ranks | chat | arena | duel | identity | card; the panel host mimics the app's panel height.
 */
import '../style.css';
import { mountRanks } from './ranks';
import { mountChat } from './chat';
import { mountArena } from './pvp';
import { mountProfileChip, openIdentityScreen, setIdentitySource } from './identity';
import { showPlayerCard } from './clan';
import type { DuelView } from '../app/pvp-client';

const q = new URLSearchParams(location.search), view = q.get('view') ?? 'ranks';
const app = document.getElementById('lab') as HTMLElement;
// What this lab player has unlocked: four Guardians, some gear and gems, two pets and two allies, a few perfect guards.
setIdentitySource(() => ({
  metrics: { boss0: 3, boss1: 1, boss5: 2, boss11: 1, items: 40, epicItems: 12, codex: 26, perfectParry: 140, bestCombo: 72, stagesCleared: 6 },
  trophies: { 'slayer-4': 2, 'combo-4': 2, 'clan-1': 2 }, allies: ['crew1', 'crew2', 'crew4'], pets: ['dragon-sky', 'dragon-drake'], classId: 'breaker',
  pvp: { peak: 1280, bestStreak: 4, awards: [{ season: 1, tier: 'tempest', place: 2, peak: 1280 }] },
}));

const panel = document.createElement('div');
panel.className = 'lab-panel';
panel.dataset.testid = 'lab-panel';
const chipHost = document.createElement('div');
chipHost.className = 'lab-chip';
app.append(chipHost, panel);
chipHost.append(mountProfileChip().el);

const me = { classId: 'breaker', power: 120, crew: ['crew1', 'crew2'], abilities: ['overdrive', 'skyfall'], bestFloor: 44 };
if (view === 'ranks') { const r = mountRanks({ enabled: true, bestFloor: () => 44, onPlayer: () => undefined }); panel.append(r.el); r.show(); }
else if (view === 'chat') { const c = mountChat({ enabled: true }); panel.append(c.el); c.show(); }
else if (view === 'arena') {
  panel.classList.add('scroll');
  const a = mountArena({ enabled: true, me: () => me, stakes: () => ({ gold: 5000, keys: 3, glimmer: 100, gems: {} }), onBadge: () => undefined, applySettlement: () => true, ledger: { load: () => [], save: () => undefined } });
  panel.append(a.el); a.show();
} else if (view === 'identity') openIdentityScreen((q.get('tab') as 'portraits' | 'titles' | 'colours' | 'frames' | null) ?? 'portraits');
else if (view === 'card') showPlayerCard({ displayName: 'Cousin Joe', tag: 'SKY', classId: 'seeker', bestFloor: 142, rank: 1, ident: { portraitId: 'boss-12', titleId: 'bane-12', nameColorId: 'aurora', seasonFrameId: null } });
else if (view === 'duel') {
  const now = Date.now(), side = (name: string, classId: string, crew: string[]) => ({ name, classId, crew, abilities: ['overdrive', 'skyfall'], dragon: null, hp: 2200, maxHp: 2200, applied: 0, mult: 1 });
  const strike = (n: number, at: number) => ({ n, kind: 'strike' as const, tier: 'easy' as const, teleAt: at - 1000, hitAt: at, good: 200, perfect: 90, dmg: 46, dot: 0, twist: null });
  const v: DuelView = {
    id: 'd-lab', kind: 'ghost', mode: 'fair', stake: { kind: 'gold', amount: 250 }, status: 'live', startAt: now + 3500, endAt: now + 63_500, joinBy: now, seed: 11,
    me: { ...side('Hunter', 'breaker', ['crew1', 'crew2']), key: 'a', ackSeq: 0, clipped: 0, rank: 2, ident: { portraitId: 'boss-6', titleId: 'bane-6', nameColorId: 'ember', seasonFrameId: null } },
    them: { ...side('Cousin Joe', 'seeker', ['crew3', 'crew4']), ghost: true, power: 120, rank: 1, ident: { portraitId: 'pet-dragon-sky', titleId: 'bane-12', nameColorId: 'aurora', seasonFrameId: null } },
    events: [], cursor: 0, result: null, sched: { mine: [strike(0, 9000)], theirs: [strike(0, 8000), strike(1, 20_000)] },
  };
  void import('../battle/duel-scene').then(({ openDuel }) => {
    const deps = { fetch: (u: string, i?: RequestInit) => fetch(u, i), now: () => Date.now(), setTimer: (f: () => void, ms: number) => window.setTimeout(f, ms), clearTimer: (t: unknown) => window.clearTimeout(t as number), visible: () => true };
    import('../app/assets').then(({ fetchManifest }) => {
      (window as unknown as { __duel?: unknown }).__duel = openDuel({ kind: 'ghost', view: v, me, deps: deps as never, manifest: fetchManifest(), fmt: (n) => Math.round(n).toLocaleString('en-US'), rating: 1240, onEnd: () => undefined, onClose: () => undefined });
    });
  });
}
