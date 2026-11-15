/**
 * GROUND3 (Hunter 129: "floor 36 the reptile is just hovering"): every sprite in the manifest (crew, allies, pets, the dragon, every
 * minion, elite, Sentinel and Guardian) stands on its FEET: stance "ground" and anchor y = its measured feet row (tests/e2e/feet.ts, the
 * rule tools/assets/ground_all.py writes) within 1% of the frame height. Before the fix the newt's anchor was its tail tip (legs 15% of
 * its height in the air), guardian-05's its tail feathers and sentinel-orbit-2's a loose shard; the Vesper pet was "hover" at 0.5.
 * Decodes the SHIPPED webp files in the page from data URLs, so it needs no server and no build.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { feetCols, feetInPage } from './feet';

type Sprite = { file: string; w: number; h: number; anchor: [number, number]; stance: string };
const TOL = 0.01;

test('every manifest sprite: anchor y = its feet row (+-1% of the frame), stance ground @ground @feet', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'pure asset data: one project is enough');
  const assets = `${info.project.testDir}/../../public/assets`, cols = feetCols(info.project.testDir);
  const sprites = (JSON.parse(readFileSync(`${assets}/manifest.json`, 'utf8')) as { sprites: Record<string, Sprite> }).sprites;
  for (const id of Object.keys(cols)) expect(sprites[id], `feet.json names a manifest sprite: ${id}`).toBeTruthy();
  await page.setContent('<!doctype html><title>feet</title>');
  const ids = Object.keys(sprites);
  expect(ids.length, 'the manifest lists sprites').toBeGreaterThan(80);
  const data = new Map<string, string>();
  for (const id of ids) {
    const s = sprites[id];
    const src = data.get(s.file) ?? `data:image/webp;base64,${readFileSync(`${assets}/${s.file}`).toString('base64')}`;
    data.set(s.file, src);
    const feet = await page.evaluate(feetInPage, { src, fw: s.w, fh: s.h, cols: cols[id] ?? null });
    expect.soft(s.stance, `${id}: stance`).toBe('ground');
    expect.soft(Math.abs(s.anchor[1] - feet), `${id}: anchor y ${s.anchor[1]} vs measured feet ${feet.toFixed(3)} (${s.file})`).toBeLessThanOrEqual(TOL);
  }
});
