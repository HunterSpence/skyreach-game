/**
 * The enemy HP curve: ONE home for the game core (game/src/core/balance.ts imports K.hpBase / K.hpGrowth from here) and the
 * host (raid.mjs's plausibility bound). A .mjs in tools/serve so the deploy ships it beside serve.mjs (deploy copies *.mjs).
 * Tune the curve HERE; the unit test raid.test.ts proves the host bound covers every floor the game can build.
 */
/** Sentinel (one normal enemy) HP on floor 1. */
export const HP_BASE = 25;
/** Piecewise growth: [lastFloorOfSegment, growth per floor]; the step into floor f uses the first segment with f <= last. */
export const HP_GROWTH = [[5, 1.8], [20, 1.51], [Infinity, 2]];
/** Most HP one floor holds, in normal enemies: the v0.3 rhythm puts up to 6.75 on a floor (x4 rounds) or 8 (the Keeper), and x1.25 on New Moon
 *  Shadow nights, so 8 x 1.25 = 10. raid.test.ts proves it bounds balance.ts floorHp on every floor and raid.test.mjs pins the composition,
 *  so a bigger floor cannot ship without raising this. */
export const FLOOR_HP_MAX = 10;
/** Normal-enemy HP on floor f (the same piecewise walk as balance.ts). */
export function sentinelHpAt(f) {
  let v = HP_BASE, at = 1;
  for (const [last, g] of HP_GROWTH) {
    if (f <= at) break;
    const to = Math.min(f, last);
    if (to > at) { v *= g ** (to - at); at = to; }
  }
  return v;
}
