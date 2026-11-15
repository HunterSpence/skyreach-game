/**
 * @settings: the real app's ways into the v0.2 Settings menu (HUD gear, Menu -> Settings) and the four UI layout fixes (@ui).
 * Spec: docs/design/graphics-and-settings.md. Run on iphone-402 and iphone-375 only. The resolved settings are read from
 * window.__sky.gfx() (additive, ?test=1 only); values are asserted against the pinned preset table in src/core/gfx.ts.
 */
import type { Page } from '@playwright/test';
import type { ResolvedGfx } from '../../src/core/gfx';
import { artifact, expect, gotoGame, openTab, S, settled, test, TID } from './fixture';

test.beforeEach(({}, info) => { test.skip(!['iphone-402', 'iphone-375'].includes(info.project.name), 'settings are defined for iphone-402 and iphone-375'); });

const gfx = (p: Page): Promise<ResolvedGfx> => p.evaluate(() => (window.__sky as unknown as { gfx(): ResolvedGfx }).gfx());
const rootHas = (p: Page, cls: string): Promise<boolean> => p.evaluate((c) => document.documentElement.classList.contains(c), cls);

// v0.2 (INT-UI): the v0.1 Settings sheet (ui/settings.ts) is retired; the HUD gear and Menu > Settings open the v0.2 menu
// (ui/settings-menu.ts). settings-menu.spec.ts owns every control (presets, live resolution, persistence, 120 fps, Auto, keys,
// data); the three v0.1 sheet tests that stood here are replaced by this one, which proves the REAL app's entry points reach it.
test('@settings the HUD gear and Menu > Settings open the v0.2 menu; a choice applies live, Esc closes, a reload keeps it', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  expect((await gfx(page)).preset, 'a first run is Auto').toBe('auto');
  await page.getByTestId(TID.openSettings).click();
  await expect(page.getByTestId('sm-root')).toBeVisible();
  await page.getByTestId('sm-opt-preset-battery').click();
  expect((await gfx(page)).preset).toBe('battery');
  expect(await rootHas(page, 'fps30'), 'the 30 fps cap reaches the CSS animations').toBe(true);
  await expect(page.getByTestId(TID.fps), 'V02-PLAN 83: the FPS number is on by default').toBeVisible();
  await page.getByTestId('sm-showFps').click(); // off
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sm-root')).toBeHidden();
  await expect(page.getByTestId(TID.fps), 'Settings can hide it').toBeHidden();
  await expect(page.getByTestId(TID.perfOverlay)).toBeHidden();
  const before = await gfx(page);
  await page.reload();
  await page.waitForFunction(() => window.__sky !== undefined);
  expect(await gfx(page)).toEqual(before);
  await openTab(page, 'menu');
  await page.getByTestId(TID.settingsOpen).click();
  await expect(page.getByTestId('sm-root')).toBeVisible();
  await page.getByTestId('sm-opt-preset-auto').click();
  await page.getByTestId('sm-showFps').click(); // on again
  await page.getByTestId('sm-close').click();
  await expect(page.getByTestId('sm-root')).toBeHidden();
  await expect(page.getByTestId(TID.fps), 'one number, top-left').toBeVisible();
  expect(await rootHas(page, 'fps30')).toBe(false);
});

test('@ui layout fixes: toast clear of the enemy, ability labels whole, list rows inside the list, a paint-free overlay layer', async ({ page }, info) => {
  await gotoGame(page, { rscale: 2 });
  await S.setFloor(page, 30);
  await S.grant(page, 1e9);

  // (2) The "Floor 25 reached" toast never overlaps the battle (so never the enemy, nor the floor banner and damage numbers in
  // its top lane) and never the lists: v0.2 lands it on the dock's goal line, above the panel.
  const toast = page.getByTestId(TID.toast);
  await expect(toast).toBeVisible();
  await settled(page); // the bounce-in has landed
  const [t, b, panel] = await Promise.all([toast.boundingBox(), page.getByTestId(TID.battle).boundingBox(), page.getByTestId(TID.bottomPanel).boundingBox()]);
  expect(t!.y, 'toast starts below the battle area').toBeGreaterThanOrEqual(b!.y + b!.height - 13); // the dock rises 12 px over the battle's edge
  expect(t!.y + t!.height, 'toast ends above the panel').toBeLessThanOrEqual(panel!.y + 1);
  await settled(page);
  await page.screenshot({ path: artifact(info, 'ui', info.project.name, 'toast.png') });

  // (3) Ability labels: every word whole (no ellipsis cut), inside the screen, at both text sizes.
  for (const size of ['m', 'l'] as const) {
    if (size === 'l') { await page.getByTestId(TID.openSettings).click(); await page.getByTestId('sm-nav-access').click(); await page.getByTestId('sm-opt-textSize-l').click(); await page.getByTestId('sm-close').click(); await openTab(page, 'climb'); }
    const labels = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.ab-name')).filter((e) => e.offsetParent).map((e) => {
      const r = e.getBoundingClientRect();
      return { text: e.textContent, clipped: e.scrollWidth > e.clientWidth, left: r.left, right: r.right, iw: innerWidth };
    }));
    expect(labels.length, 'abilities are showing at floor 30').toBeGreaterThanOrEqual(3);
    for (const l of labels) {
      expect(l.clipped, `"${l.text}" is cut at text size ${size}`).toBe(false);
      expect(l.left).toBeGreaterThanOrEqual(0);
      expect(l.right).toBeLessThanOrEqual(l.iw);
    }
  }
  await settled(page);
  await page.screenshot({ path: artifact(info, 'ui', info.project.name, 'abilities-large.png') });

  // (1) List rows stay inside the list at the right and the bottom, including the reveal and buy animations.
  await openTab(page, 'climb');
  const list = page.getByTestId(TID.unitList);
  const g = await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const L = el.getBoundingClientRect();
    const rows = Array.from(el.querySelectorAll<HTMLElement>('.row')).map((r) => r.getBoundingClientRect());
    const cs = getComputedStyle(el);
    const anim = Array.from(document.getAnimations()).map((a) => (a as CSSAnimation).animationName);
    const rightGap = Math.min(...rows.map((r) => L.right - r.right));
    const last = rows[rows.length - 1];
    return { rightGap, bottomGap: L.bottom - last.bottom, padR: parseFloat(cs.paddingRight), padB: parseFloat(cs.paddingBottom), anim };
  });
  expect(g.rightGap, 'a row ends inside the list with its padding').toBeGreaterThanOrEqual(11);
  expect(g.bottomGap, 'the last row clears the tab bar').toBeGreaterThanOrEqual(16);
  expect(g.padB).toBeGreaterThanOrEqual(16);
  await settled(page);
  await page.screenshot({ path: artifact(info, 'ui', info.project.name, 'list-end.png') });
  // The row animations never paint outside the row: the row clips (overflow hidden), and (v0.2 PERF-BUDGET: transform/opacity
  // only, no box-shadow animation) every row keyframe animates transform or opacity alone; the ring is a static inset layer.
  const rings = await page.evaluate(() => {
    const out: string[] = [];
    const row = document.querySelector('[data-testid="unit-list"] .row');
    if (!row || getComputedStyle(row).overflow !== 'hidden') out.push('the row does not clip');
    const names = new Set(['ring', 'ring-2', 'burst', 'burst-2', 'unlock', 'sweep', 'sweep-2', 'bought']);
    for (const s of Array.from(document.styleSheets)) for (const r of Array.from(s.cssRules)) {
      if (!(r instanceof CSSKeyframesRule) || !names.has(r.name)) continue;
      for (const k of Array.from(r.cssRules)) {
        const st = (k as CSSKeyframeRule).style;
        for (let i = 0; i < st.length; i++) if (!['transform', 'opacity'].includes(st[i])) out.push(`${r.name} ${(k as CSSKeyframeRule).keyText} animates ${st[i]}`);
      }
    }
    const before = row ? getComputedStyle(row, '::before').boxShadow : '';
    if (!/inset/.test(before)) out.push(`the ring layer is not an inset shadow: ${before}`);
    return out;
  });
  expect(rings, 'row animations that could paint outside the row or animate paint properties').toEqual([]);

  // (4) The full-screen overlay layer paints nothing of its own.
  const ov = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.overlays')!);
    return { bg: cs.backgroundColor, img: cs.backgroundImage, shadow: cs.boxShadow, border: cs.borderTopWidth, events: cs.pointerEvents };
  });
  expect(ov).toEqual({ bg: 'rgba(0, 0, 0, 0)', img: 'none', shadow: 'none', border: '0px', events: 'none' });
});
