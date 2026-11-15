/** @break (Hunter orders 109 + 127), at 402x874 (iphone-402) and 1920x1080 (chrome-1920):
 *  - a floor clear pauses on the break card until NEXT FLOOR (the button, Enter or N); nothing moves meanwhile and the AFK countdown
 *    runs; Settings > Gameplay > Auto-continue skips the card;
 *  - &camp=1: the session opens in CAMP (no fight, time stands still) until FIGHT (the button or Enter). */
import { expect, gotoGame, openTab, pace, S, test, TID } from './fixture';
import type { Page, TestInfo } from '@playwright/test';

const SHOTS = process.env.BREAK_SHOTS ?? 'test-results/break';
const SIZES: Record<string, string> = { 'iphone-402': '402x874', 'chrome-1920': '1920x1080' };
const sizeOf = (info: TestInfo): string => SIZES[info.project.name] ?? '';
const desktop = (info: TestInfo): boolean => info.project.name.startsWith('chrome');
const hit = (page: Page, info: TestInfo) => (desktop(info) ? page.getByTestId(TID.tapArea).click({ timeout: 1500 }) : page.getByTestId(TID.tapArea).tap({ timeout: 1500 }));

async function clearOne(page: Page, info: TestInfo): Promise<number> {
  const next = page.getByTestId('floor-next');
  for (let i = 0; i < 300 && !(await next.isVisible()); i++) await hit(page, info).catch(() => undefined);
  await expect(next).toBeVisible();
  return (await S.state(page)).floor;
}

test('@break the break card waits for NEXT FLOOR; Enter/N work; Auto-continue skips it', async ({ page }, info) => {
  test.skip(!sizeOf(info), 'one pass per size: iphone-402 and chrome-1920');
  test.setTimeout(180_000);
  await gotoGame(page, { paused: false, rscale: 1, query: 'dev=1&speed=8' });
  // A maxed Climber fells a foe per tap: a floor clears in a bounded handful of taps (it took hundreds of slow taps on a loaded PC)
  await S.grant(page, 1e12);
  await openTab(page, 'climb');
  await page.getByTestId(TID.buyMode('max')).click();
  await page.getByTestId(TID.buy('climber')).click();
  await expect.poll(async () => (await S.state(page)).climberLevel).toBeGreaterThan(50);
  if (desktop(info)) await page.keyboard.press('Escape'); // the drawer sheet closes over the fight
  const next = page.getByTestId('floor-next');
  const card = page.getByTestId('floor-clear');

  // 1) the first clear stops on the card: the floor holds, the AFK countdown runs
  const f = await clearOne(page, info);
  await expect(card).toContainText(`FLOOR ${f}`);
  await expect(next).toBeEnabled();
  expect((await S.view(page)).clearHold).toBe(Infinity);
  await pace(2600);
  expect((await S.state(page)).floor, 'the break holds the floor').toBe(f);
  await expect(card).toContainText(/Auto-continue in 5\ds/);
  await page.screenshot({ path: `${SHOTS}/break-${sizeOf(info)}.png` });

  // 2) NEXT FLOOR (Enter on desktop, the button on a phone) starts the next floor and closes the card
  if (desktop(info)) await page.keyboard.press('Enter');
  else await next.click();
  await expect(next).toBeHidden();
  await expect.poll(async () => (await S.state(page)).floor).toBe(f + 1);
  expect((await S.view(page)).clearHold).toBe(0);

  // 3) N works too
  const f2 = await clearOne(page, info);
  await expect(next).toBeEnabled();
  await page.keyboard.press('n');
  await expect(next).toBeHidden();
  await expect.poll(async () => (await S.state(page)).floor).toBe(f2 + 1);

  // 4) Settings > Gameplay > Auto-continue: the next clear never shows the card
  await page.evaluate(() => {
    const w = window as unknown as { __breakSeen: number };
    w.__breakSeen = 0;
    new MutationObserver(() => { if (document.querySelector('[data-testid="floor-next"]')) w.__breakSeen++; })
      .observe(document.body, { childList: true, subtree: true });
  });
  await page.getByTestId(TID.openSettings).click();
  await page.getByTestId('sm-nav-gameplay').click();
  const tg = page.getByTestId('sm-autoContinue');
  await tg.click();
  await expect(tg).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('sm-close').click();
  const f3 = (await S.state(page)).floor;
  for (let i = 0; i < 400 && (await S.state(page)).floor < f3 + 1; i++) await hit(page, info).catch(() => undefined);
  expect((await S.state(page)).floor, 'a floor climbed with Auto-continue').toBeGreaterThanOrEqual(f3 + 1);
  expect(await page.evaluate(() => (window as unknown as { __breakSeen: number }).__breakSeen), 'no break card').toBe(0);
});

test('@break camp: the session opens calm, nothing moves until FIGHT', async ({ page }, info) => {
  test.skip(!sizeOf(info), 'one pass per size: iphone-402 and chrome-1920');
  test.setTimeout(90_000);
  await gotoGame(page, { paused: false, rscale: 1, query: 'camp=1' });
  const camp = page.getByTestId('camp');
  await expect(camp).toBeVisible();
  await expect(camp).toContainText('FLOOR 1');
  await expect(page.getByTestId('camp-go-climb')).toBeVisible();
  const a = await S.state(page);
  expect((await S.view(page)).camp).toBe(true);
  await pace(2000);
  const b = await S.state(page);
  expect(b.stats.playSeconds, 'camp time stands still').toBe(a.stats.playSeconds);
  expect(b.stats.kills).toBe(a.stats.kills);
  await page.screenshot({ path: `${SHOTS}/camp-${sizeOf(info)}.png` });
  const fight = page.getByTestId('camp-fight');
  await expect(fight).toBeEnabled();
  if (desktop(info)) await page.keyboard.press('Enter');
  else await fight.click();
  await expect(camp).toBeHidden();
  expect((await S.view(page)).camp).toBe(false);
  await expect.poll(async () => (await S.state(page)).stats.playSeconds).toBeGreaterThan(a.stats.playSeconds + 0.5);
});
