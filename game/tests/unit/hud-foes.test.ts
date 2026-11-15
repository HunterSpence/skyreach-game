// Hunter 113: the enemies banner (alive / total in the wave, the wave or a Guardian's escorts), live as foes die.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enemyCount } from '../../src/ui/hud';
import type { EnemyView, GameView } from '../../src/core/api';

const foe = (kind: EnemyView['kind'], alive = true): EnemyView => ({ slot: 0, sprite: '', kind, name: '', hp: 1, maxHp: 1, focused: false, alive });
const v = (label: GameView['encounter']['label'], enemies: EnemyView[], wave = 2, waves = 3): Pick<GameView, 'enemies' | 'encounter'> =>
  ({ enemies, encounter: { label, round: 1, rounds: 4, wave, waves } });

test('enemies banner: a round counts the standing foes of the wave out of all of them, with the wave', () => {
  assert.deepEqual(enemyCount(v('ROUND', [foe('minion'), foe('minion', false), foe('elite'), foe('minion')])),
    { kind: 'round', cap: 'ENEMIES', alive: 3, total: 4, side: ['WAVE', '2/3'] });
  assert.deepEqual(enemyCount(v('ROUND', [foe('minion', false)], 1, 1)), { kind: 'round', cap: 'ENEMIES', alive: 0, total: 1, side: null });
});
test('enemies banner: a mini-boss counts itself and its escorts; a boss names the escorts still standing', () => {
  assert.deepEqual(enemyCount(v('MINI-BOSS', [foe('warden'), foe('minion')], 1, 1)), { kind: 'mini', cap: 'MINI-BOSS', alive: 2, total: 2, side: null });
  assert.deepEqual(enemyCount(v('BOSS', [foe('keeper')], 1, 1)), { kind: 'boss', cap: 'BOSS', alive: 1, total: 1, side: null });
  assert.deepEqual(enemyCount(v('BOSS', [foe('keeper'), foe('minion'), foe('minion', false)])).side, ['ESCORT', '1']);
  assert.deepEqual(enemyCount(v('BOSS', [foe('keeper'), foe('minion'), foe('elite')])).side, ['ESCORTS', '2']);
});
