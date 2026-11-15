/**
 * Title lab (dev only, title-lab.html; not in the production build): mounts the start screen and the floor-cleared banner outside the
 * app shell so tests/e2e/title.spec.ts can check them. ?returning=1 &name=Ace &rm=1 (Reduce motion) &fc=round|mini|boss &ms=N (no title: fire
 * the banner at once) &notitle=1. window.__titleLab.started counts onStart calls.
 */
import { BUILD } from '../app/build-info';
import { showFloorClear, type FloorClearEvent } from './floor-clear';
import { mountTitle } from './title';

const q = new URLSearchParams(location.search);
const rm = q.get('rm') === '1';
const lab: { started: number; settings: number; destroy?: () => void } = { started: 0, settings: 0 };
(window as unknown as { __titleLab: typeof lab }).__titleLab = lab;

const battle = document.getElementById('battle') as HTMLElement;
const bar = document.getElementById('bar') as HTMLElement;
const SAMPLE: Record<'round' | 'mini' | 'boss', FloorClearEvent> = {
  round: { t: 'floorClear', floor: 47, label: 'ROUND', gold: 12_840, bounty: 2_350, dmg: 1_482_000, kills: 14, crits: 9, bestHit: 96_400, timeMs: 38_000, combo: 7.5 },
  mini: { t: 'floorClear', floor: 50, label: 'MINI-BOSS', gold: 48_900, bounty: 9_000, dmg: 6_240_000, kills: 22, crits: 17, bestHit: 410_000, timeMs: 61_000, combo: 9.5 },
  boss: { t: 'floorClear', floor: 100, label: 'BOSS', gold: 2_310_000, bounty: 450_000, dmg: 88_500_000, kills: 31, crits: 40, bestHit: 7_300_000, timeMs: 94_000, combo: 12.5 },
};
type Kind = keyof typeof SAMPLE;
const ms = Number(q.get('ms')) || undefined; // ?ms=6000: hold the banner longer (tests read its geometry)
const fire = (k: Kind): void => { showFloorClear(battle, SAMPLE[k], { reduceMotion: rm, ms }); };
for (const k of ['round', 'mini', 'boss'] as const) {
  const b = document.createElement('button');
  b.textContent = k;
  b.dataset.testid = `fc-${k}`;
  b.addEventListener('click', () => fire(k));
  bar.append(b);
}

const fc = q.get('fc') as Kind | null;
if (fc && fc in SAMPLE) fire(fc);
else if (q.get('notitle') !== '1') {
  const t = mountTitle(document.body, {
    build: BUILD, returning: q.get('returning') === '1', playerName: q.get('name') ?? undefined, reduceMotion: rm,
    onStart: () => { lab.started++; },
    onSettings: () => { lab.settings++; },
  });
  lab.destroy = t.destroy;
}
