/** v0.3 test helpers (INT-CORE): the crew are roster allies; only the active pair fights. */
import type { CrewId, GameState } from '../../src/core/api';
import * as E from '../../src/core/engine';
/** Owns and activates [a, b] directly (a test shortcut past the unlock rules), with full HP. */
export function pair(s: GameState, a: CrewId = 'brann', b: CrewId | null = 'wren'): GameState {
  for (const id of [a, b]) if (id) s.roster.allies[id].owned = true;
  s.roster.active = [a, b];
  s.roster.rev++;
  E.modsChanged();
  for (const id of [a, b]) if (id) s.party.crew[id] = { hp: E.crewMaxHp(s, id), down: 0, stun: false };
  return s;
}
import { DRAGON_TO_PET_LEVEL } from '../../src/core/pets-data';
import * as B from '../../src/core/balance';
/** v0.3: the v0.1 dragon at level d (1..10) is Vesper, the active pet, at the mapped pet level (v0.2 tests' hatched()). */
export function vesper(s: GameState, d: number, charge = 0): GameState {
  const v = s.roster.pets.vesper;
  Object.assign(v, { owned: true, hatch: 0, level: DRAGON_TO_PET_LEVEL[Math.max(1, Math.min(10, d)) - 1], xp: 0, skills: [0, 0, 0, 0] });
  s.roster.pet = 'vesper';
  s.roster.run = { petIn: B.K.dragonBreathEvery, charge };
  s.roster.rev++;
  E.modsChanged();
  return s;
}
/** v0.2's "enemyIndex = ENEMIES_PER_FLOOR - 1": the floor's last wave with only its front foe standing (the next kill clears it). */
export function lastStanding(s: GameState): GameState {
  s.enc.wave = s.enc.waves - 1;
  s.enemyIndex = s.enc.wave;
  for (let i = 1; i < s.foes.length; i++) s.foes[i].hp = 0;
  if (!(s.foes[0].hp > 0)) s.foes[0].hp = s.foes[0].max;
  s.focus = 0;
  s.enemyHp = s.foes[0].hp;
  s.enemyMaxHp = s.foes[0].max;
  return s;
}
