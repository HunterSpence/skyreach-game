// R2-BATTLE: the pure lane rules behind the QA overlap fixes (D01/D26 callouts, D05 foes under GUARD).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CALL_LIFE, HIT_MERGE_S, calloutLaneH, calloutWins, foeRightEdge } from '../../src/battle/fx';

test('callouts: one at a time, a Guardian move is never replaced by a crew move, a held lane takes nothing', () => {
  assert.equal(calloutWins(-1, 0), true); // nothing up
  assert.equal(calloutWins(0, 0), true); // a newer crew move replaces an older one
  assert.equal(calloutWins(2, 0), false); // HOOK & HAUL never covers JEWEL BEAM
  assert.equal(calloutWins(1, 2), true); // a Guardian move replaces a status callout
  assert.equal(calloutWins(3, 2), false); // a signature caption holds the lane
  assert.ok(CALL_LIFE < 1.05 && CALL_LIFE >= 0.6, 'shorter than the old 1.05 s, still readable');
  assert.ok(HIT_MERGE_S > 0 && HIT_MERGE_S < 0.5);
});

test('callout lane grows with the text scale', () => {
  assert.ok(calloutLaneH(1) >= 26 && calloutLaneH(1) <= 30);
  assert.ok(calloutLaneH(3) > calloutLaneH(1));
});

test('foes stay left of GUARD when it stands in the fight band (402x874), ignore controls above it or below the ground', () => {
  const guard = { x0: 330, y0: 250, x1: 402, y1: 340 }, star = { x0: 352, y0: 100, x1: 400, y1: 142 }, low = { x0: 300, y0: 320, x1: 400, y1: 380 };
  assert.equal(foeRightEdge(396, [guard], 201, 220, 305), 330);
  assert.equal(foeRightEdge(396, [star], 201, 220, 305), 396); // the Atlas star up by the HUD is not in the way
  assert.equal(foeRightEdge(396, [low], 201, 220, 305), 396); // a row under the ground line is not in the way
  assert.equal(foeRightEdge(396, [{ x0: 40, y0: 250, x1: 90, y1: 340 }], 201, 220, 305), 396); // left half: not the foes' side
  assert.equal(foeRightEdge(396, undefined, 201, 220, 305), 396);
});
