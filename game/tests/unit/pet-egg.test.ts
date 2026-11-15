// R2-UI D23: choosing the first pet gives an egg; the stat sheet and the view show that egg as the pet-to-be, never "Empty".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as E from '../../src/core/engine';
import { PETS } from '../../src/core/pets-data';
import { vesper } from './v3-helpers';

test('the picked egg is the pet on the sheet and in the view until it hatches', () => {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  s.pick = { id: 'firstPet', options: ['vesper', 'whalecalf', 'moonowl'] };
  engine.pick(s, 'firstPet', 'vesper');
  const sh = engine.sheet(s, 'pet');
  assert.equal(sh.available, false);
  assert.equal(sh.name, 'Vesper');
  assert.equal(sh.egg, PETS.vesper.hatch);
  assert.match(sh.sub, /^Egg · hatches after \d+ more battles?$/);
  assert.deepEqual(E.view(s).petEgg, { id: 'vesper', name: 'Vesper', hatch: PETS.vesper.hatch });
  vesper(s, 1); // hatched and active: the full sheet, no egg
  assert.equal(engine.sheet(s, 'pet').available, true);
  assert.equal(E.view(s).petEgg, null);
});
