/** Art background layers never tile vertically (the Storm/Aurora/Starfield seam, 2026-11-13): src/battle/bg-layout.ts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RISE_U, artPlace, bandU } from '../../src/battle/bg-layout';

const EPS = 1e-6;

test('far always covers the view and mid always reaches its bottom; neither shows past its texture edge', () => {
  for (let H = 240; H <= 960; H += 7) for (let u = 0; u <= 1 + EPS; u += 0.05) {
    const P = artPlace(H, 1024, 1024, u);
    assert.ok(P.far.y <= EPS && P.far.y + P.far.h >= H - EPS, `far covers 0..${H} at u=${u}: ${JSON.stringify(P.far)}`);
    assert.ok(P.mid.y + P.mid.h >= H - EPS, `mid bottom at H=${H} u=${u}`);
    for (const L of [P.far, P.mid]) {
      assert.ok(L.tileY >= 1 - EPS, 'a texel of margin at the top edge');
      assert.ok(L.tileY + L.h / P.scale <= 1024 - 1 + EPS, 'and at the bottom edge: no wrap');
    }
  }
});

test('the parallax has room: at least 20% of the view of far slack on any phone, and u moves the layers the right way', () => {
  for (const H of [300, 403, 440, 600, 900]) {
    const a = artPlace(H, 1024, 1024, 0), b = artPlace(H, 1024, 1024, 1);
    assert.ok(b.far.y - a.far.y >= 0.2 * H - 1, `far travel at H=${H}`);
    assert.ok(b.mid.y > a.mid.y, 'climbing sinks the scenery');
  }
});

test('band progress: the rise share is reserved, floors 1-60 stay inside it, each band climbs monotonically', () => {
  for (let f = 1; f <= 60; f++) {
    const u = bandU(f);
    assert.ok(u >= RISE_U - EPS && u <= 1 + EPS, `floor ${f}: ${u}`);
    if (f % 10 !== 0) assert.ok(u > bandU(f - 1) - EPS || (f - 1) % 10 === 9, `floor ${f} climbs`);
  }
});
