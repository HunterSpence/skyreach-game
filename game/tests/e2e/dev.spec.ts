/**
 * @dev: the dev/test params (api.ts DEV_PARAMS) and the hidden dev panel, on the real build WITHOUT ?test=1 where that matters.
 * The first rule: dev mode never reads or writes the real save (separate localStorage keys, prefix skyreach.dev.).
 * iphone-402 and iphone-375 only. Speed bounds are generous: wall time on a shared PC is noisy.
 */
import type { Page } from '@playwright/test';
import { artifact, engine, expect, gotoGame, openTab, pace, S, settled, test, TID } from './fixture';

test.beforeEach(({}, info) => { test.skip(!['iphone-402', 'iphone-375'].includes(info.project.name), 'dev params are defined for iphone-402 and iphone-375'); });

const NORMAL_KEYS = ['skyreach.slot.a', 'skyreach.slot.b', 'skyreach.slot.ptr'];
const DEV_KEYS = ['skyreach.dev.slot.a', 'skyreach.dev.slot.b', 'skyreach.dev.slot.ptr'];
const keys = (p: Page, names: string[]): Promise<Record<string, string | null>> =>
  p.evaluate((ks) => Object.fromEntries(ks.map((k) => [k, localStorage.getItem(k)])), names);

/** Game seconds, gold and floor gained over `wallMs` of real time. */
async function gained(page: Page, wallMs: number) {
  const a = await S.state(page);
  const t0 = Date.now();
  await pace(wallMs);
  const b = await S.state(page);
  return { wall: (Date.now() - t0) / 1000, play: b.stats.playSeconds - a.stats.playSeconds, gold: b.gold - a.gold, floors: b.floor - a.floor };
}

test('@dev &speed=<n> multiplies game time (10x ~ ten times speed=1, 50x stays responsive, the clamp holds)', async ({ page }) => {
  test.setTimeout(120_000);
  const WALL = 3500;
  await gotoGame(page, { paused: false, rscale: 2, query: 'dev=1&speed=1' });
  const x1 = await gained(page, WALL);
  expect(x1.play, 'speed=1 is real time').toBeGreaterThan(x1.wall * 0.5);
  expect(x1.play).toBeLessThan(x1.wall * 1.5);

  await gotoGame(page, { paused: false, rscale: 2, query: 'dev=1&speed=10' });
  const x10 = await gained(page, WALL);
  expect(x10.play / x10.wall, 'game seconds per wall second at speed=10').toBeGreaterThan(5);
  expect(x10.play / x10.wall).toBeLessThan(15);
  expect(x10.play, 'about ten times the speed=1 progress').toBeGreaterThan(x1.play * 5);
  expect(x10.gold, 'gold keeps pace').toBeGreaterThan(x1.gold * 3);
  expect(x10.floors).toBeGreaterThanOrEqual(x1.floors);

  await gotoGame(page, { paused: false, rscale: 2, query: 'dev=1&speed=50' });
  const x50 = await gained(page, WALL);
  expect(x50.play / x50.wall, 'speed=50 runs and the page answers').toBeGreaterThan(15);
  expect(x50.play / x50.wall).toBeLessThan(60);

  await gotoGame(page, { paused: false, rscale: 2, query: 'dev=1&speed=9999' });
  const big = await gained(page, 2000);
  expect(big.play / big.wall, 'speed is clamped to 50').toBeLessThan(60);
});

test('@dev ?dev=1&floor=30&gold=1000000 boots there, without ?test=1, in the dev slot', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?dev=1&floor=30&gold=1000000&class=breaker&rscale=2');
  await expect(page.getByTestId(TID.floorLabel)).toContainText('Floor 30');
  await expect(page.getByTestId(TID.devButton)).toBeVisible();
  expect(await page.evaluate(() => window.__sky), 'no test hook without ?test=1').toBeUndefined();
  const dev = await keys(page, DEV_KEYS);
  const slot = dev['skyreach.dev.slot.ptr'] === 'b' ? dev['skyreach.dev.slot.b'] : dev['skyreach.dev.slot.a'];
  expect(slot, 'the dev slot was written at boot').toBeTruthy();
  const r = engine.importSave(slot!);
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.state.floor).toBe(30);
    expect(r.state.bestFloor).toBeGreaterThanOrEqual(30);
    expect(r.state.gold).toBeGreaterThanOrEqual(1_000_000);
    expect(r.state.climberClass).toBe('breaker');
  }
  expect(Object.values(await keys(page, NORMAL_KEYS)).every((v) => v === null), 'the real save keys were never created').toBe(true);
  await page.screenshot({ path: artifact(info, 'ui', info.project.name, 'dev-boot.png') });
  expect(errors).toEqual([]);
});

/** Without ?test=1 a session opens on the title (slice-title: any key skips a splash, Enter starts), then the CAMP (order 127,
 *  FIGHT starts), where a waiting partner pick (D11: offered at a calm moment) can open: a player passes them before the DEV button. */
async function pastTitleAndCamp(page: Page): Promise<void> {
  const title = page.getByTestId('title');
  await expect(title).toBeVisible();
  for (let i = 0; i < 4 && (await title.count()); i++) {
    await page.keyboard.press('Enter');
    await title.waitFor({ state: 'detached', timeout: 2000 }).catch(() => undefined);
  }
  await expect(title).toHaveCount(0);
  const later = page.getByTestId('pick-later');
  if (await later.isVisible()) await later.click();
  const fight = page.getByTestId('camp-fight');
  if (await fight.isVisible()) await fight.click();
  await expect(page.getByTestId('camp')).toBeHidden();
}

test('@dev dev mode never touches the real save, in either direction', async ({ page }) => {
  // A normal session with some progress.
  await gotoGame(page, { rscale: 2 });
  await S.grant(page, 1234);
  await S.step(page, 2); // step() saves
  const realFloor = (await S.state(page)).floor;
  // Dev session on top of the same origin.
  await page.goto('/?dev=1&floor=30&gold=1000000&embers=7&class=breaker&rscale=2');
  await expect(page.getByTestId(TID.floorLabel)).toContainText('Floor 30');
  const snap = await keys(page, NORMAL_KEYS); // the normal page has unloaded and saved by now
  expect(snap['skyreach.slot.ptr']).not.toBeNull();
  await pastTitleAndCamp(page);
  await page.getByTestId(TID.devButton).click();
  await page.getByTestId(TID.dev('embers')).click(); // saves the dev slot
  await page.getByTestId(TID.dev('guardian')).click();
  await page.getByTestId(TID.dev('close')).click();
  expect(await keys(page, NORMAL_KEYS), 'dev actions and saves left the real keys exactly as they were').toEqual(snap);
  const dev = await keys(page, DEV_KEYS);
  expect(dev['skyreach.dev.slot.ptr']).not.toBeNull();
  // Back to the normal build: the real progress is intact and dev's floor 30 is nowhere in it.
  await page.goto('/?test=1&paused=1&rscale=2');
  await page.waitForFunction(() => window.__sky !== undefined);
  const s = await S.state(page);
  expect(s.floor).toBe(realFloor);
  expect(s.gold).toBeGreaterThanOrEqual(1234);
  expect(s.gold).toBeLessThan(1_000_000);
  expect(s.embers).toBe(0);
  await expect(page.getByTestId(TID.devButton)).toHaveCount(0);
});

test('@dev the dev panel: speed, gold, embers, floors, Guardian, +1 h, class, FPS, reset', async ({ page }, info) => {
  await gotoGame(page, { rscale: 2, query: 'dev=1' });
  await page.getByTestId(TID.devButton).click();
  const panel = page.getByTestId(TID.devPanel);
  await expect(panel).toBeVisible();
  await settled(page);
  await page.screenshot({ path: artifact(info, 'ui', info.project.name, 'dev-panel.png') });

  await page.getByTestId(TID.dev('speed-5')).click();
  await expect(page.getByTestId(TID.dev('speed-5'))).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId(TID.dev('speed-1'))).toHaveAttribute('aria-pressed', 'false');

  const g0 = (await S.state(page)).gold;
  await page.getByTestId(TID.dev('gold')).click();
  const g1 = (await S.state(page)).gold;
  expect(g1, '+gold is at least 1e6').toBeGreaterThanOrEqual(g0 + 1e6 - 1);
  await page.getByTestId(TID.dev('gold')).click();
  expect((await S.state(page)).gold, 'and ten times the current gold').toBeGreaterThanOrEqual(g1 * 10 - 1);
  const e0 = (await S.state(page)).embers;
  await page.getByTestId(TID.dev('embers')).click();
  expect((await S.state(page)).embers).toBe(e0 + 100);

  await page.getByTestId(TID.dev('floor-input')).fill('12');
  await page.getByTestId(TID.dev('floor-go')).click();
  expect((await S.state(page)).floor).toBe(12);
  await page.getByTestId(TID.dev('guardian')).click();
  expect((await S.state(page)).floor, 'next Guardian from 12').toBe(15);
  await page.getByTestId(TID.dev('guardian')).click();
  expect((await S.state(page)).floor, 'from a Guardian floor to the next one').toBe(20);

  await page.getByTestId(TID.dev('class-captain')).click();
  expect((await S.state(page)).climberClass).toBe('captain');

  // V02-PLAN 83: the FPS number is on by default, so the toggle turns it off, then back on
  await expect(page.getByTestId(TID.dev('fps'))).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId(TID.dev('fps')).click();
  await expect(page.getByTestId(TID.dev('fps'))).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId(TID.dev('fps')).click();
  await expect(page.getByTestId(TID.dev('fps'))).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId(TID.dev('close')).click();
  await expect(page.getByTestId(TID.fps)).toBeVisible(); // v0.2: Show FPS is one number (TID.fps); ?perf=1 keeps perf-overlay

  await page.getByTestId(TID.devButton).click();
  await page.getByTestId(TID.dev('hour')).click(); // the real resume path: an hour away
  await page.getByTestId(TID.dev('close')).click();
  await expect(page.getByTestId(TID.welcome)).toBeVisible();
  await page.getByTestId(TID.welcomeDismiss).click();

  await page.getByTestId(TID.devButton).click();
  await page.getByTestId(TID.dev('reset')).click();
  await page.getByTestId(TID.dev('reset-confirm')).click();
  const s = await S.state(page);
  expect([s.floor, s.gold, s.embers], 'a new dev game').toEqual([1, 0, 0]);
  await page.getByTestId(TID.dev('close')).click();
  await openTab(page, 'climb');
});

test('@dev the build label, tapped 7 times in the Menu, switches dev mode on and off without a URL', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  await expect(page.getByTestId(TID.devButton)).toHaveCount(0);
  await openTab(page, 'menu');
  const label = page.getByTestId(TID.buildLabel);
  await label.scrollIntoViewIfNeeded();
  for (let i = 0; i < 6; i++) await label.click();
  await pace(200);
  await expect(page.getByTestId(TID.devButton), 'six taps do nothing').toHaveCount(0);
  await label.click();
  await expect(page.getByTestId(TID.devButton), 'the 7th reloads into dev mode').toBeVisible();
  await page.waitForFunction(() => window.__sky !== undefined);
  expect(await page.evaluate(() => localStorage.getItem('skyreach.devflag'))).toBe('1');
  const real = await keys(page, NORMAL_KEYS); // the normal session saved on its way out
  expect(real['skyreach.slot.ptr']).not.toBeNull();
  await S.grant(page, 5);
  await S.step(page, 1); // saves into the DEV slot only
  expect(await keys(page, NORMAL_KEYS), 'dev mode left the real save exactly as it was').toEqual(real);
  expect((await keys(page, DEV_KEYS))['skyreach.dev.slot.ptr']).not.toBeNull();

  await openTab(page, 'menu');
  const label2 = page.getByTestId(TID.buildLabel);
  await label2.scrollIntoViewIfNeeded();
  for (let i = 0; i < 7; i++) await label2.click();
  await expect(page.getByTestId(TID.devButton), 'seven more taps leave dev mode').toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('skyreach.devflag'))).toBeNull();
});
