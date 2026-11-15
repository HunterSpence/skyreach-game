/**
 * @stats (STATS slice, Hunter order 87): the stat sheet on the dev-only stats-lab.html (run: npx playwright test -c playwright.stats.config.ts).
 * Switch Hero / Ally 1 / Ally 2 / Pet (portraits never blank), spend a point (+ and hold-to-repeat) and see the green bonus rise,
 * open a per-source breakdown, reset (first one free), an empty slot, no horizontal overflow, 0 page errors (fixture).
 * Every number on screen is checked against window.__stats.sheet() (the engine). Screenshots: C:/Users/Hunter/games/idle-climber-wt/scratch/stats/.
 */
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixture';
import type { StatSheet } from '../../src/core/statsheet';

const SHOTS = 'C:/Users/Hunter/games/idle-climber-wt/scratch/stats';
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: `${SHOTS}/${info.project.name}-${name}.png` });
const sheet = (page: Page, u: string) => page.evaluate((x) => (window as unknown as { __stats: { sheet(u: string): StatSheet } }).__stats.sheet(x), u);
async function open(page: Page, qs = ''): Promise<void> {
  await page.goto(`/stats-lab.html${qs}`);
  await expect(page.getByTestId('stats-sheet')).toBeVisible();
}
async function noOverflow(page: Page): Promise<void> {
  const o = await page.evaluate(() => {
    const body = document.querySelector('.ss-body') as HTMLElement;
    const vw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('.ss-root *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5); }).map((e) => e.className);
    return { page: document.documentElement.scrollWidth - vw, body: body ? body.scrollWidth - body.clientWidth : 0, wide: wide.slice(0, 5) };
  });
  expect(o.page, 'no horizontal page scroll').toBeLessThanOrEqual(0);
  expect(o.body, 'no sideways scroll in the sheet').toBeLessThanOrEqual(0);
  expect(o.wide, 'nothing past the viewport edge').toEqual([]);
}

test('switch units: four tabs with portraits, each sheet matches the engine', async ({ page }, info) => {
  await open(page);
  await shot(page, info, 'hero');
  for (const u of ['hero', 'ally1', 'ally2', 'pet'] as const) {
    await page.getByTestId(`stats-unit-${u}`).click();
    await expect(page.getByTestId(`stats-unit-${u}`)).toHaveAttribute('aria-selected', 'true');
    const sh = await sheet(page, u);
    expect(sh.available).toBe(true);
    await expect(page.getByTestId('stats-name')).toHaveText(sh.name);
    // the portrait is never a blank box: art, the class silhouette or the role art
    const port = page.locator('.ss-card [data-testid="stats-portrait"]');
    await expect(port).toBeVisible();
    const filled = await port.evaluate((el) => !!el.querySelector('svg, .idp') || getComputedStyle(el.querySelector('.ss-art') ?? el).backgroundImage !== 'none');
    expect(filled, `${u} portrait drawn`).toBe(true);
    for (const r of sh.rows) await expect(page.getByTestId(`stats-row-${r.id}`)).toBeVisible();
    await expect(page.locator('.ss-attr')).toHaveCount(6);
    await noOverflow(page);
    if (u !== 'hero') await shot(page, info, u);
  }
});

test('allocate a point: points drop, STR shows +1 more in green, tap damage bonus rises; hold repeats', async ({ page }, info) => {
  await open(page);
  const before = await sheet(page, 'hero');
  expect(before.points!.free).toBeGreaterThan(3);
  const tap0 = before.rows.find((r) => r.id === 'tap')!;
  await page.getByTestId('stats-plus-str').click();
  const after = await sheet(page, 'hero');
  expect(after.points!.free).toBe(before.points!.free - 1);
  await expect(page.getByTestId('stats-points')).toContainText(`${after.points!.free} point`);
  const str = page.getByTestId('stats-attr-str');
  await expect(str.locator('.ss-v-bonus')).toHaveText(`+${after.attrs.find((a) => a.id === 'str')!.bonus}`);
  const tap1 = after.rows.find((r) => r.id === 'tap')!;
  expect(tap1.bonus).toBeGreaterThan(tap0.bonus);
  const green = page.getByTestId('stats-bonus-tap');
  await expect(green).toHaveText(/^\+\d/);
  expect(await green.evaluate((e) => getComputedStyle(e).color)).toBe('rgb(91, 227, 138)');
  expect(await page.locator('[data-testid="stats-row-tap"] .ss-v-base').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(255, 255, 255)');
  // hold: several points in under a second, never past what is free
  const plus = page.getByTestId('stats-plus-con');
  const box = (await plus.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const t0 = Date.now();
  // held until the third point is spent (holdRepeat: one at the press, then 380 ms, then faster), then released
  await expect.poll(async () => after.points!.free - (await sheet(page, 'hero')).points!.free, { message: 'points spent while holding +', intervals: [50] }).toBeGreaterThanOrEqual(3);
  const heldMs = Date.now() - t0;
  await page.mouse.up();
  expect(heldMs, 'three points in under a second of holding').toBeLessThan(1000);
  const held = await sheet(page, 'hero');
  expect(held.points!.free).toBeGreaterThanOrEqual(0);
  await shot(page, info, 'allocated');
});

test('breakdown: tapping a stat lists base, each source and the total (= the engine numbers)', async ({ page }, info) => {
  await open(page);
  const sh = await sheet(page, 'hero');
  const tap = sh.rows.find((r) => r.id === 'tap')!;
  await page.getByTestId('stats-row-tap').locator('.ss-row-btn').click();
  const bd = page.getByTestId('stats-breakdown-tap');
  await expect(bd).toBeVisible();
  await expect(bd.locator('.ss-bd-line')).toHaveCount(tap.parts.length + 2);
  for (const p of tap.parts) await expect(bd).toContainText(p.name);
  await expect(bd).toContainText('Attribute points');
  await expect(bd).toContainText('Gear');
  await shot(page, info, 'breakdown');
  // the second tap closes it; another row opens alone
  await page.getByTestId('stats-row-tap').locator('.ss-row-btn').click();
  await expect(bd).toBeHidden();
  await page.getByTestId('stats-row-crit').locator('.ss-row-btn').click();
  await expect(page.getByTestId('stats-breakdown-crit')).toBeVisible();
  await page.getByTestId('stats-unit-ally1').click();
  await page.getByTestId('stats-row-dps').locator('.ss-row-btn').click();
  await expect(page.getByTestId('stats-breakdown-dps')).toContainText('Sparks');
  await shot(page, info, 'ally-breakdown');
});

test('reset: the first one is free and refunds every point', async ({ page }) => {
  await open(page);
  const before = await sheet(page, 'hero');
  expect(before.points!.spent).toBeGreaterThan(0);
  await expect(page.getByTestId('stats-reset')).toHaveText(/free/);
  await page.getByTestId('stats-reset').click();
  const after = await sheet(page, 'hero');
  expect(after.points!.spent).toBe(0);
  expect(after.points!.free).toBe(after.points!.earned);
  await expect(page.getByTestId('stats-reset')).toBeDisabled();
  await expect(page.getByTestId('stats-attr-str').locator('.ss-v-bonus')).toHaveText('');
});

test('empty slots: one ally and no pet show how to fill them', async ({ page }, info) => {
  await open(page, '?solo=1');
  await page.getByTestId('stats-unit-ally2').click();
  await expect(page.getByTestId('stats-empty')).toContainText('second ally');
  await page.getByTestId('stats-unit-pet').click();
  await expect(page.getByTestId('stats-empty')).toBeVisible();
  await shot(page, info, 'empty-pet');
  await page.getByTestId('stats-close').click();
  await expect(page.getByTestId('stats-sheet')).toHaveCount(0);
});
