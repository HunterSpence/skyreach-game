/** Shared helpers for the gear*.test.ts files (not a test file itself: the npm glob only runs *.test.ts). */
import * as D from '../../src/core/gear-data';
import type { GearState, Item, Rarity } from '../../src/core/gear-data';
import { newGearState, socketCount } from '../../src/core/gear';
import { seeded } from '../../src/core/daily';

export const rng = (seed = 1) => seeded(seed);
/** A scripted Rng: returns the given values in a loop. */
export const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };
export const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
export const ctx = (bestFloor = 50, extra: Partial<D.GearCtx> = {}): D.GearCtx => ({ bestFloor, dragon: true, abilities: true, ...extra });

export function mk(p: Partial<Item> & Pick<Item, 'base' | 'rarity' | 'main'>): Item {
  const r = p.rarity as Rarity;
  return {
    id: 0, ilvl: 1, subs: [], set: null, unique: null, plus: 0, fails: 0, reshapes: 0, spent: { glimmer: 0, starsilver: 0 },
    sockets: Array.from({ length: socketCount(r, false) }, () => null), extraSocket: false, locked: false, fresh: false, ...p,
  };
}
export function put(g: GearState, it: Item): Item { it.id = g.nextId++; g.items.push(it); return it; }
export const fresh = (seed = 7): GearState => newGearState(seed);
/** WCAG 2 contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** A GMT clock at a UTC date (y, m 1-12, d, h) with a tz offset in minutes east. */
export const at = (y: number, m: number, d: number, h = 12, tz = 0, host = false) => ({ now: Date.UTC(y, m - 1, d, h) - tz * 60000, tz, host });
