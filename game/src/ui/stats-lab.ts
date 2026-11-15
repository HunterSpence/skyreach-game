/**
 * Stats lab (dev only, stats-lab.html; not in the production build): the stat sheet over a seeded mid-game state, outside the app
 * shell, so tests/e2e/stats.spec.ts can check it before INT-UI mounts it under Hero. ?unit=hero|ally1|ally2|pet, ?class=<id>,
 * ?solo=1 (one ally, no pet), ?level=<hero level> (default 14). window.__stats exposes the state and the engine's sheet.
 */
import '../style.css';
import { engine } from '../core/index';
import * as E from '../core/engine';
import { welcome } from '../core/gear';
import { CLASS_IDS } from '../core/api';
import type { ClassId, GameState } from '../core/api';
import type { SheetUnit } from '../core/statsheet';
import { openStatsSheet } from './stats-sheet';

const q = new URLSearchParams(location.search);
const cls = (CLASS_IDS as readonly string[]).includes(q.get('class') ?? '') ? (q.get('class') as ClassId) : 'breaker';
const solo = q.get('solo') === '1';

function sample(): GameState {
  const s = engine.newGame(7);
  engine.pickClass(s, cls);
  for (const id of ['brann', 'corin'] as const) s.roster.allies[id].owned = true;
  s.roster.active = solo ? ['brann', null] : ['brann', 'corin'];
  s.roster.allies.brann.rank = 6;
  s.roster.allies.corin.rank = 4;
  s.crew.brann = 140; s.crew.corin = 95; s.climberLevel = 180;
  s.bestFloor = s.climbBestFloor = 64;
  if (!solo) Object.assign(s.roster.pets.vesper, { owned: true, hatch: 0, level: 14, xp: 0 }), (s.roster.pet = 'vesper');
  s.roster.rev++;
  E.gearAct(s, (g, ctx, r) => welcome(g, ctx, r), E.rng(3));
  const eq = Object.values(s.gear.equipped).filter((x): x is number => x !== null).map((id) => s.gear.items.find((i) => i.id === id)!);
  if (eq[0]) { eq[0].plus = 7; if (eq[0].sockets.length) eq[0].sockets[0] = ['ruby', 2]; }
  for (const it of eq) it.set = 'tempest';
  s.sparks = 9;
  s.atlas.path = ['tempest1'];
  s.gold = 2.5e6;
  s.roster.hero.level = Math.max(1, Number(q.get('level') ?? 14) || 14);
  engine.setSky(s, Date.UTC(2026, 10, 14, 13), 'UTC');
  engine.allocAttr(s, 'str', 12);
  engine.allocAttr(s, 'agi', 6);
  engine.allocAttr(s, 'con', 4);
  E.modsChanged();
  return s;
}

const state = sample();
const unit = (['hero', 'ally1', 'ally2', 'pet'] as const).find((u) => u === q.get('unit')) ?? 'hero';
const handle = openStatsSheet({
  state: () => state,
  act: (run) => run(state),
  portrait: () => null,
}, { unit: unit as SheetUnit });
(window as unknown as { __stats: unknown }).__stats = {
  state: () => JSON.parse(JSON.stringify(state)) as GameState,
  sheet: (u: SheetUnit) => engine.sheet(state, u),
  handle,
};
