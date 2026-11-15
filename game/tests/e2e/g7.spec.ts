/**
 * G7 (60-second first impression) and G7b (clutter budget, measured in that same 60 s frame), 402x874.
 * A fresh save in real time, no hook time control. The scripted player taps 3/s and clicks the best-value unit's buy button whenever
 * it is enabled. Machine checks only; the frames go to game/artifacts/g7/ for the blue-verify rubric review.
 * Checks use expect.soft so one run reports every failing line, not just the first.
 */
import type { Page } from '@playwright/test';
import { artifact, expect, gotoGame, openTab, pace, S, TABS, test, TID, PANELS } from './fixture';

test.describe.configure({ timeout: 120_000 });

interface Rec { kills: number[]; gold: number[]; banners: number[]; clears: number[]; bannerText: string }

/** In-page recorder: one rAF sample per frame, so a floater that lives 600 ms cannot be missed by a Node-side poll. */
const record = (page: Page) =>
  page.evaluate(() => {
    const rec: Rec = { kills: [], gold: [], banners: [], clears: [], bannerText: '' };
    (window as unknown as { __g7: Rec }).__g7 = rec;
    const t0 = performance.now();
    const vis = (el: Element) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return !el.closest('[hidden]') && cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
    };
    let kills = 0;
    let floor = 1;
    let prevGold = new Set<Element>();
    let bannerUp = false;
    const frame = () => {
      const now = performance.now() - t0;
      const s = window.__sky!.state();
      for (; kills < s.stats.kills; kills++) rec.kills.push(now);
      if (s.floor > floor) rec.clears.push(now);
      floor = s.floor;
      const cur = new Set(Array.from(document.querySelectorAll('[data-testid="floater"][data-kind="gold"]')).filter(vis));
      for (const el of cur) if (!prevGold.has(el)) rec.gold.push(now);
      prevGold = cur;
      const b = document.querySelector('[data-testid="floor-banner"]');
      const up = !!b && vis(b);
      if (up && !bannerUp) { rec.banners.push(now); rec.bannerText = b!.textContent ?? ''; }
      bannerUp = up;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

/** G7b, computed in-page over elements whose box is visible and inside the viewport. */
const clutter = (page: Page) =>
  page.evaluate(() => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const list = document.querySelector('[data-testid="unit-list"]');
    const hidden = (el: Element) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (e.hasAttribute('hidden') || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return true;
      }
      return false;
    };
    /** The box after every overflow-clipping ancestor; null when nothing of it is left inside the viewport. */
    const seen = (el: Element, r: DOMRect) => {
      let [x0, y0, x1, y1] = [Math.max(r.left, 0), Math.max(r.top, 0), Math.min(r.right, W), Math.min(r.bottom, H)];
      for (let a = el.parentElement; a; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        [x0, y0, x1, y1] = [Math.max(x0, ar.left), Math.max(y0, ar.top), Math.min(x1, ar.right), Math.min(y1, ar.bottom)];
      }
      return x1 - x0 > 0.5 && y1 - y0 > 0.5 ? { x0, y0, x1, y1 } : null;
    };
    const texts: { name: string; size: number; box: { x0: number; y0: number; x1: number; y1: number }; list: boolean; floater: boolean }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.textContent?.trim() || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName) || hidden(el)) continue;
      const rg = document.createRange();
      rg.selectNodeContents(n);
      // a range box is the font's whole content area: a tight line-height block (the HUD's ENEMIES / 3, WAVE / 1/5 stacks, order
      // 128) shows its glyphs inside its own line box, so clip vertically to it
      let tr = rg.getBoundingClientRect();
      if (getComputedStyle(el).display !== 'inline') {
        const eb = el.getBoundingClientRect(), y0 = Math.max(tr.top, eb.top), y1 = Math.min(tr.bottom, eb.bottom);
        tr = new DOMRect(tr.left, y0, tr.width, y1 - y0);
      }
      const box = seen(el, tr);
      if (!box) continue;
      texts.push({
        name: `${el.getAttribute('data-testid') ?? el.tagName.toLowerCase()}: "${n.textContent.trim().slice(0, 24)}"`,
        size: parseFloat(getComputedStyle(el).fontSize), box, list: !!list && list.contains(el), floater: !!el.closest('[data-testid="floater"]'),
      });
    }
    const controls = Array.from(document.querySelectorAll('button,[role="button"],input'))
      .filter((el) => !hidden(el) && seen(el, el.getBoundingClientRect()) && !(list && list.contains(el)))
      .map((el) => el.getAttribute('data-testid') ?? el.tagName.toLowerCase());
    const overlaps: string[] = [];
    const live = texts.filter((t) => !t.floater);
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const [a, b] = [live[i].box, live[j].box];
        if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 2 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 2) overlaps.push(`${live[i].name} x ${live[j].name}`);
      }
    }
    return {
      textNodesOutsideList: texts.filter((t) => !t.list).length,
      controlsOutsideList: controls,
      small: texts.filter((t) => t.size < 12).map((t) => `${t.name} ${t.size}px`), // v0.2 type floor: secondary 12 px, primary 14 (Hunter: smaller words)
      overlaps,
    };
  });

test('G7 the first 60 seconds read as a finished game; G7b the frame is not cluttered @g7 @g7b', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'G7 is defined at 402x874 only');
  await gotoGame(page, { paused: false, rscale: 2 });
  await record(page);

  // ---- the scripted player ----
  const marks = [0, 10, 30, 60];
  const t0 = Date.now();
  let next = 0;
  let nextTap = t0;
  let firstBuy: number | null = null;
  let buys = 0;
  let missed = 0;
  let picks = 0;
  let blocked = 0;
  let frame60: Awaited<ReturnType<typeof clutter>> | null = null;
  while (next < marks.length) {
    const el = (Date.now() - t0) / 1000;
    if (el >= marks[next]) {
      await page.screenshot({ path: artifact(info, 'g7', `frame-${marks[next]}s.png`) });
      if (marks[next] === 60) frame60 = await clutter(page);
      next++;
      continue;
    }
    // A player takes the Boon pick when it appears (the sim's rule: option 0); the overlay may cover the battle until then.
    const pick = async () => {
      if (!(await page.getByTestId(TID.boonOffer).isVisible())) return false;
      await page.getByTestId(TID.boonOption(0)).click({ timeout: 3000 });
      picks++;
      return true;
    };
    await pick();
    const go = page.getByTestId('floor-next'); // BREAK (order 109): a player presses NEXT FLOOR on the break card
    if ((await go.isVisible()) && (await go.isEnabled())) await go.click({ timeout: 1500 }).catch(() => undefined); // it can close first
    const best = (await S.view(page)).bestBuy;
    const btn = best ? page.getByTestId(TID.buy(best)) : null;
    if (btn && (await btn.isVisible()) && (await btn.isEnabled())) {
      try {
        await btn.click({ timeout: 1500 });
        firstBuy ??= (Date.now() - t0) / 1000;
        buys++;
      } catch (e) {
        if (!(e instanceof Error) || e.name !== 'TimeoutError') throw e; // gold was spent between the check and the click: a player misses too
        missed++;
      }
    }
    if (Date.now() >= nextTap) {
      nextTap += 333;
      try {
        await page.getByTestId(TID.tapArea).tap({ timeout: 1500 });
      } catch (e) {
        if (!(e instanceof Error) || e.name !== 'TimeoutError') throw e;
        if (!(await pick())) blocked++; // the Boon overlay opened as the tap fired: not a fault; anything else covering the battle is
      }
    } else await pace(25);
  }
  console.log(`G7 player: first buy ${firstBuy}s, buys ${buys}, boon picks ${picks}, missed clicks ${missed}, blocked taps ${blocked}, ${Math.round((Date.now() - t0) / 1000)} s played`);

  // ---- machine checks ----
  const rec = (await page.evaluate(() => (window as unknown as { __g7: Rec }).__g7));
  expect.soft(blocked, 'taps blocked by an overlay the player could not dismiss').toBe(0);
  expect.soft(firstBuy, 'a buy happened').not.toBeNull();
  expect.soft(firstBuy ?? 99, 'first buy lands within 10 s').toBeLessThanOrEqual(10);
  expect.soft(rec.kills.length, 'at least 3 kills in 60 s').toBeGreaterThanOrEqual(3);
  rec.kills.slice(0, 3).forEach((k, i) =>
    expect.soft(rec.gold.some((g) => g >= k - 50 && g <= k + 1000), `a gold floater within 1 s of kill ${i + 1}`).toBe(true));
  expect.soft(rec.clears.length, 'a floor was cleared').toBeGreaterThan(0);
  expect.soft(rec.banners.some((b) => b >= rec.clears[0] - 50 && b <= rec.clears[0] + 1500), 'a floor-banner after the first clear').toBe(true);
  expect.soft(rec.bannerText.trim().length, 'floor-banner has text').toBeGreaterThan(0);

  // G7b on the 60 s frame
  expect(frame60, 'the 60 s frame was measured').not.toBeNull();
  expect.soft(frame60!.textNodesOutsideList, 'visible text nodes outside the list (<= 30)').toBeLessThanOrEqual(30);
  // v0.2 (Hunter 2026-11-14) added five controls by name: the Ranks and Chat tabs, the settings gear, the Battle Focus toggle
  // and the auto-buy toggle (shown, disabled, before it unlocks). The v0.1 budget of 12 grows by exactly those five.
  expect.soft(frame60!.controlsOutsideList.length, `visible controls outside the list (<= 17): ${frame60!.controlsOutsideList.join(', ')}`).toBeLessThanOrEqual(17);
  expect.soft(frame60!.small, 'visible text under 12 px').toEqual([]);
  expect.soft(frame60!.overlaps, 'intersecting text boxes (floaters excluded)').toEqual([]);

  // every tab: visible text >= 20 characters plus a control or an explainer
  for (const t of PANELS) {
    const panel = await openTab(page, t);
    const m = await panel.evaluate((el) => {
      const ctrls = Array.from(el.querySelectorAll('button,[role="button"],input,textarea,select')).filter((c) => !c.closest('[hidden]') && c.getClientRects().length > 0);
      const all = (el as HTMLElement).innerText.trim();
      const inCtrl = ctrls.map((c) => ((c as HTMLElement).innerText ?? '').trim()).join(' ').trim();
      return { len: all.length, controls: ctrls.length, other: all.length - inCtrl.length };
    });
    expect.soft(m.len, `tab ${t}: visible text`).toBeGreaterThanOrEqual(20);
    expect.soft(m.controls >= 1 || m.other >= 20, `tab ${t}: a control or an explainer`).toBe(true);
  }
  await openTab(page, 'climb');

  // the Guardian frame
  await S.setFloor(page, 5);
  // v0.3 (the core always sends a group): the Guardian wears its name tag over its head (QA N13: the whole name); the v0.2 plate
  // (name + epithet) shows only without a group
  const g = (await S.view(page)).guardian!;
  expect(g.name.length, 'Guardian name').toBeGreaterThan(0);
  expect(g.tag.length, 'Guardian tag').toBeGreaterThan(0);
  await expect(page.getByTestId('enemy-tag').filter({ hasText: g.name })).toBeVisible();
  await page.screenshot({ path: artifact(info, 'g7', 'guardian.png') });
});
