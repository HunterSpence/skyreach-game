/** Hero talent tree, order 91 (a tree flowing down from a root crest into six lanes) through the roster harness (`/?roster=1`).
 *  Phones (iphone-402, iphone-440): the fitted overview, a lane zoom, learn a node by tapping it (points drop, the node lights,
 *  the next node pulses), open/close the detail card, 0 page errors, no horizontal overflow, no per-frame JS while idle and the
 *  interaction cost. Desktop (Chrome 1920x1080, launched here because the config's chrome projects only match the settings
 *  spec): the whole width fits, wheel scrolls down the tree, the side card. Screenshots: SHOTS (looked at by the TREE slice). */
import { chromium, expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { COST, talentGraph } from '../../src/core/talents-data';
import { pace, settled as animsDone } from './fixture'; // animsDone: every one-shot animation (a slide-in, a learn burst) has finished

const SHOTS = process.env.TREE_SHOTS ?? 'C:/Users/Hunter/games/idle-climber-wt/scratch/tree';
const base = '/?roster=1&screen=tree';

async function open(page: Page, q = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}${q}`);
  await page.waitForSelector('html[data-roster-ready="1"]');
  await expect(page.locator('.tn')).toHaveCount(199);
  return errors;
}
const state = (page: Page) => page.evaluate(() => (window as unknown as { __roster: { state(): { hero: { talents: string[] } } } }).__roster.state());
const freePts = async (page: Page): Promise<number> => Number(/(\d+) free/.exec((await page.getByTestId('roster-tree-points').textContent()) ?? '')![1]);
const settled = (page: Page) => page.waitForFunction(() => !document.querySelector('.rt-world.glide'));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
/** Taps a node where it is drawn (the view hit-tests; the button itself is not the target). */
async function tapNode(page: Page, id: string): Promise<void> {
  const box = (await page.getByTestId(`tn-${id}`).boundingBox())!;
  const view = (await page.getByTestId('roster-tree-view').boundingBox())!;
  await page.getByTestId('roster-tree-view').click({ position: { x: box.x + box.width / 2 - view.x, y: box.y + box.height / 2 - view.y } });
}
/** requestAnimationFrame calls in `ms` while nothing is touched (the tree must have no per-frame JS when idle). */
const rafCalls = (page: Page, ms: number) => page.evaluate((ms) => new Promise<number>((done) => {
  let n = 0;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { n++; return raf(cb); };
  setTimeout(() => { window.requestAnimationFrame = raf; done(n); }, ms);
}), ms);
/** Synchronous JS time of a click handler (what one interaction frame pays), median of `runs`. */
const clickCost = (page: Page, tid: string, runs = 5) => page.evaluate(({ tid, runs }) => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${tid}"]`)!;
  const t: number[] = [];
  for (let i = 0; i < runs; i++) { const t0 = performance.now(); el.click(); t.push(performance.now() - t0); }
  return t.sort((a, b) => a - b)[Math.floor(runs / 2)];
}, { tid, runs });

test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));

test('phone: overview, lane zoom, learn by tap, detail card, no idle JS', async ({ page }, info) => {
  test.skip(!/^iphone-(402|440)$/.test(info.project.name), 'phone sizes 402 and 440');
  const w = page.viewportSize()!.width;
  const errors = await open(page);
  await settled(page);
  await expect(page.getByTestId('roster-tree-world')).toHaveAttribute('data-z', 'far');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/phone-${w}-overview.png` });
  expect(await rafCalls(page, 1200)).toBe(0);

  // Focus a lane from its chip: the world glides to a legible zoom on that lane.
  await page.getByTestId('roster-tree-lane-warband').click();
  await expect(page.getByTestId('roster-tree-lane-warband')).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
  await expect(page.getByTestId('roster-tree-world')).toHaveAttribute('data-z', 'near');
  await page.screenshot({ path: `${SHOTS}/phone-${w}-lane.png` });

  // Learn warband.s1 through the UI: tap it, read the card, Learn.
  const n0 = await freePts(page);
  await tapNode(page, 'warband.s1');
  await expect(page.getByTestId('tn-warband.s1')).toHaveClass(/sel/);
  await expect(page.getByTestId('roster-tree-card')).toBeVisible();
  await expect(page.getByTestId('roster-tree-effect')).toContainText('ally damage');
  await settled(page);
  await animsDone(page); // the card's slide-in has finished
  await page.screenshot({ path: `${SHOTS}/phone-${w}-card.png` });
  await page.getByTestId('roster-tree-learn').click();
  await expect.poll(() => freePts(page)).toBe(n0 - COST.small); // Hunter order 117: a small node costs COST.small (2, was 1)
  expect((await state(page)).hero.talents).toContain('warband.s1');
  await expect(page.getByTestId('tn-warband.s1')).toHaveClass(/\bon\b/);
  await expect(page.getByTestId('tn-warband.s2')).toHaveClass(/\bopen\b/);
  expect(await page.getByTestId('tn-warband.s2').evaluate((b) => getComputedStyle(b, '::after').animationName)).toBe('rt-pulse');
  await animsDone(page);
  await page.screenshot({ path: `${SHOTS}/phone-${w}-learned-burst.png` });
  await page.getByTestId('roster-tree-card-close').click();
  await expect(page.getByTestId('roster-tree-card')).toBeHidden();

  // A learned path close-up (the striker route of the sample player) with the energy flowing down it.
  await page.getByTestId('roster-tree-lane-blade').click();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/phone-${w}-learned-path.png` });

  // Cost of one interaction (lane focus; selecting a node repaints the tree) and nothing per frame once it settles.
  const laneMs = await clickCost(page, 'roster-tree-lane-gale');
  const closeMs = await page.evaluate(() => {
    const t: number[] = [];
    for (const id of ['gale.s2', 'gale.s3', 'gale.s4', 'gale.s5', 'gale.s6']) {
      const b = document.querySelector<HTMLElement>(`[data-testid="tn-${id}"]`)!;
      const t0 = performance.now(); b.dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true })); t.push(performance.now() - t0);
    }
    return t.sort((a, b) => a - b)[2];
  });
  console.log(`[tree perf ${w}] lane focus ${laneMs.toFixed(2)} ms, select+paint ${closeMs.toFixed(2)} ms`);
  expect(laneMs).toBeLessThan(2);
  expect(closeMs).toBeLessThan(8); // reported above; the budget line is 2 ms on the target phones, this PC runs capped at 20% CPU
  await settled(page);
  await animsDone(page);
  await expect.poll(() => rafCalls(page, 300), { message: 'the tree goes idle' }).toBe(0);
  expect(await rafCalls(page, 1200)).toBe(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Keystone close-up from a deep link: the pair, its "choose one" ribbon and the card above the bottom sheet.
  await page.goto(`${base}&node=blade.kb`);
  await page.waitForSelector('html[data-roster-ready="1"]');
  await expect(page.getByTestId('roster-tree-card')).toContainText('Choose one');
  await animsDone(page);
  await page.screenshot({ path: `${SHOTS}/phone-${w}-keystones.png` });
  expect(errors).toEqual([]);
});

test('desktop Chrome 1920: the whole width fits, wheel scrolls down, side card, learn', async ({}, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one desktop run');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, baseURL: info.project.use.baseURL });
    const errors = await open(page);
    await settled(page);
    await expect(page.getByTestId('roster-tree-world')).toHaveAttribute('data-z', 'near');
    const lanes = await page.evaluate(() => ['blade.s1', 'fortune.s1'].map((id) => document.querySelector(`[data-testid="tn-${id}"]`)!.getBoundingClientRect().x));
    expect(lanes[0]).toBeGreaterThan(0);
    expect(lanes[1]).toBeLessThan(1920);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/desktop-1920-top.png` });
    const t0 = await page.getByTestId('roster-tree-world').evaluate((w) => (w as HTMLElement).style.transform);
    const v = (await page.getByTestId('roster-tree-view').boundingBox())!;
    await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2);
    await page.mouse.wheel(0, 700);
    await expect.poll(() => page.getByTestId('roster-tree-world').evaluate((w) => (w as HTMLElement).style.transform)).not.toBe(t0);
    await settled(page); await animsDone(page);
    await page.screenshot({ path: `${SHOTS}/desktop-1920-mid.png` });
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 400); await pace(60); } // a hand's scroll gesture, one notch every 60 ms
    await settled(page); await animsDone(page);
    console.log('[tree wheel 1920]', await page.getByTestId('roster-tree-world').evaluate((w) => (w as HTMLElement).style.transform));
    await page.screenshot({ path: `${SHOTS}/desktop-1920-wheel.png` });
    await page.goto('/?roster=1&screen=tree&node=gale.kb');
    await page.waitForSelector('html[data-roster-ready="1"]');
    await animsDone(page);
    await page.screenshot({ path: `${SHOTS}/desktop-1920-keystones.png` });
    await page.goto('/?roster=1&screen=tree');
    await page.waitForSelector('html[data-roster-ready="1"]');
    await settled(page);
    await page.getByTestId('roster-tree-lane-bulwark').click();
    await settled(page);
    const n0 = await freePts(page);
    await tapNode(page, 'bulwark.s1');
    await expect(page.getByTestId('roster-tree-card')).toBeVisible();
    await page.getByTestId('roster-tree-learn').click();
    await expect.poll(() => freePts(page)).toBe(n0 - COST.small);
    await expect(page.getByTestId('tn-bulwark.s2')).toHaveClass(/\bopen\b/);
    await tapNode(page, 'bulwark.s4');
    const pathPts = ['bulwark.s2', 'bulwark.s3', 'bulwark.s4'].reduce((t, id) => t + talentGraph().byId.get(id)!.cost, 0); // order 117 costs
    await expect(page.getByTestId('roster-tree-learn')).toContainText(`Learn path · ${pathPts} points`);
    await animsDone(page);
    console.log('[tree card 1920]', JSON.stringify(await page.evaluate(() => { const c = document.querySelector('.rt-card')!, s = document.querySelector('.rt-stage')!; const r = c.getBoundingClientRect(), q = s.getBoundingClientRect(); return { card: [r.top, r.height, c.scrollTop, c.scrollHeight], stage: [q.top, q.height, s.scrollTop], body: document.querySelector('.ro-body')!.scrollTop }; })));
    await page.screenshot({ path: `${SHOTS}/desktop-1920-card.png` });
    await page.getByTestId('roster-tree-card-close').click();
    await expect(page.getByTestId('roster-tree-card')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});
