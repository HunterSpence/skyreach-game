/**
 * v0.2 panels (Hunter, 2026-11-14): PA1 the tab bar on the bottom edge, PA2 complete upgrade rows, PA3 the FPS number,
 * PA4 overflow / buy buttons / toasts / five tabs (v0.2 INT-UI nav), an overlap pass over every screen (screenshots of each), Battle Focus,
 * auto-buy attribution and hold-to-buy. Screenshots: artifacts/panels/<project>/, or PANELS_SHOTS=<dir>/<project>/.
 */
import type { Page, TestInfo } from '@playwright/test';
import { artifact, expect, gotoGame, GROUP, openTab, pace, S, settled, TABS, test, TID, type SubId } from './fixture';
import { completeRows, expectNoOverlaps, SAFE_INSETS } from './layout';

// @focus routes /__* (its ticker turns on Ranks, whose score reporter posts /__score): the prod service worker would take those
// requests away from page.route and the preview answers 404 (a console error)
test.use({ serviceWorkers: 'block' });

const standalone = (info: TestInfo): [number, number] | undefined => (info.project.name === 'safari-402' ? undefined : SAFE_INSETS);
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  await settled(page);
  const dir = process.env.PANELS_SHOTS;
  await page.screenshot({ path: dir ? `${dir}/${info.project.name}/${name}.png` : artifact(info, 'panels', info.project.name, `${name}.png`) });
}
// v0.2: the gear opens the Settings menu (ui/settings-menu.ts; the v0.1 sheet is retired). Its own spec covers every control.
async function openSettings(page: Page, cat = 'graphics'): Promise<void> {
  await page.getByTestId(TID.openSettings).click();
  await expect(page.getByTestId('sm-root')).toBeVisible();
  await page.getByTestId(`sm-nav-${cat}`).click();
  await expect(page.getByTestId(`sm-page-${cat}`)).toBeVisible();
}
async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('sm-close').click();
  await expect(page.getByTestId('sm-root')).toBeHidden();
}
const fpsOn = (page: Page) => page.getByTestId('sm-showFps').click(); // a toggle: on by default (V02-PLAN 83)
const textSize = (page: Page, v: 's' | 'm' | 'l' | 'xl') => page.getByTestId(`sm-opt-textSize-${v}`).click();
/** What wave 2 will add to the top-right cluster: three round buttons (one with a count, one with a dot) and the currency chip. */
const fillCluster = (page: Page) => page.evaluate(() => {
  const c = (window as unknown as { __hudCluster: { add(b: HTMLElement, o: number): (v: number | boolean | null) => void; chip(): { set(n: number): void } } }).__hudCluster;
  ['Calendar', 'Trophies', 'Gems'].forEach((n, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', n);
    b.innerHTML = '<svg viewBox="0 0 24 24" class="ic" aria-hidden="true"><path d="M5 5h14v14H5z"/></svg>';
    c.add(b, 10 + i)(i === 1 ? 12 : i === 0 ? true : null);
  });
  c.chip().set(1.23e15);
});

test('PA1 the tab bar sits on the bottom edge; its colour runs through the home-indicator strip @pa1', async ({ page }) => {
  for (const safe of [undefined, SAFE_INSETS]) {
    await gotoGame(page, { rscale: 2, safe });
    const m = await page.evaluate(() => {
      const nav = document.querySelector('.tabs')!, cs = getComputedStyle(nav);
      return {
        bottom: nav.getBoundingClientRect().bottom, ih: innerHeight, pad: parseFloat(cs.paddingBottom), bg: cs.backgroundColor,
        canvas: getComputedStyle(document.documentElement).backgroundColor,
        labels: Math.max(...Array.from(document.querySelectorAll('[role="tab"]')).map((t) => t.getBoundingClientRect().bottom)),
      };
    });
    expect(Math.abs(m.bottom - m.ih), `bar bottom ${m.bottom} vs viewport ${m.ih}`).toBeLessThanOrEqual(1);
    expect(m.bg, 'an opaque bar').toMatch(/^rgb\(/);
    expect(m.canvas, 'the page canvas is the bar colour: a strip the OS leaves under the app reads as the bar').toBe(m.bg);
    if (safe) {
      expect(m.pad, 'the home-indicator inset is inside the bar').toBeGreaterThanOrEqual(safe[1]);
      expect(m.labels, 'tabs above the home indicator').toBeLessThanOrEqual(m.ih - safe[1] + 0.5);
    }
  }
  // iOS 26: the layout ends 34 px above the screen's bottom. The bar keeps its place on the app's bottom and drops its own inset
  // (the strip below already clears the home indicator), so the labels are not lifted twice.
  await page.evaluate(() => { document.body.style.height = 'calc(100% - 34px)'; dispatchEvent(new Event('resize')); });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gap-bottom').trim())).toBe('34px');
  const g = await page.evaluate(() => {
    const nav = document.querySelector('.tabs')!;
    return { pad: parseFloat(getComputedStyle(nav).paddingBottom), bottom: nav.getBoundingClientRect().bottom, body: document.body.getBoundingClientRect().bottom };
  });
  expect(g.pad, 'no second home-indicator inset').toBeLessThanOrEqual(4);
  expect(Math.abs(g.bottom - g.body)).toBeLessThanOrEqual(1);
});

test('PA2 the Climb tab shows complete upgrade rows: every row (up to 5 at 402x874, 3 in a Safari tab) @pa2', async ({ page }, info) => {
  const min = ({ 'iphone-402': 5, 'iphone-440': 5, 'safari-402': 3, 'iphone-375': 3 } as Record<string, number>)[info.project.name] ?? 3;
  for (const safe of info.project.name === 'safari-402' ? [undefined] : [undefined, SAFE_INSETS]) {
    await gotoGame(page, { rscale: 2, safe });
    await S.setFloor(page, 46); // every crew row unlocked
    await S.grant(page, 5e9);
    await openTab(page, 'climb');
    await settled(page);
    const n = await completeRows(page);
    // v0.3 roster (INT-CORE): the list holds the Climber + the active pair (2-3 rows, was 6), so PA2 reads "every row present is
    // complete, up to the gate's count", and the swap entry under them is whole too.
    const total = await page.locator('[data-testid="unit-list"] .row').count();
    test.info().annotations.push({ type: 'PA2', description: `${info.project.name}${safe ? ' standalone insets' : ''}: ${n} of ${total} rows complete` });
    expect(n, `complete rows${safe ? ' with the standalone insets' : ''}`).toBeGreaterThanOrEqual(Math.min(min, total));
    const sw = await page.getByTestId('swap-allies').evaluate((el) => { const r = el.getBoundingClientRect(), l = el.parentElement!.getBoundingClientRect(); return r.bottom <= l.bottom + 0.5 && r.bottom <= innerHeight; });
    expect(sw, 'the swap-allies entry is whole').toBe(true);
    const h = await page.locator('.row').first().evaluate((r) => r.getBoundingClientRect().height);
    expect(h, 'a compact row').toBeLessThanOrEqual(62);
  }
});

test('PA3 Show FPS is one number top-left, no panel; ?perf=1 keeps the detailed overlay @pa3', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  const fps = page.getByTestId(TID.fps); // V02-PLAN 83 (Hunter 11-14): on by default, one number top-left; Settings can hide it
  await expect(fps).toBeVisible();
  await openSettings(page);
  await fpsOn(page); // the toggle: off ...
  await closeSettings(page);
  await expect(fps).toBeHidden();
  await openSettings(page);
  await fpsOn(page); // ... and on again
  await closeSettings(page);
  await expect(fps).toBeVisible();
  await expect(fps).toHaveText(/^\d{1,3}$/);
  const m = await fps.evaluate((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const label = document.querySelector('[data-testid="floor-label"]')!.getBoundingClientRect();
    return { nodes: el.childNodes.length, type: el.firstChild?.nodeType, x: r.left, y: r.top, W: innerWidth, labelBottom: label.bottom, fs: parseFloat(cs.fontSize), bg: cs.backgroundColor, border: cs.borderTopWidth, mono: /mono|Menlo|Consolas/i.test(cs.fontFamily) };
  });
  expect(m.nodes, 'a single text node').toBe(1);
  expect(m.type).toBe(3);
  expect(m.x, 'left edge').toBeLessThan(m.W * 0.15);
  expect(m.y, 'top row of the HUD').toBeLessThanOrEqual(m.labelBottom);
  expect(m.fs).toBeGreaterThanOrEqual(11);
  expect(m.fs).toBeLessThanOrEqual(12.5);
  expect([m.bg, m.border, m.mono], 'no box, monospace').toEqual(['rgba(0, 0, 0, 0)', '0px', true]);
  await expect(page.getByTestId(TID.perfOverlay)).toBeHidden();
  await expectNoOverlaps(page, 'FPS on');

  await gotoGame(page, { rscale: 2, query: 'perf=1' });
  await expect(page.getByTestId(TID.perfOverlay)).toBeVisible();
  await expect(page.getByTestId(TID.perfOverlay)).toContainText('p95');
  await expect(page.getByTestId(TID.fps)).toBeHidden();
});

test('PA4 no horizontal overflow; buy buttons >= 40 px; toasts never over the lists; five tabs, Chat (badge) and Ranks under Social @pa4', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  // v0.2 nav (INT-UI): five main tabs (Climb, Atlas, Hero, Social, Menu); Chat and Ranks are Social's sub-tabs (was six flat tabs)
  await expect(page.locator('.tabs [role="tab"]')).toHaveCount(5);
  for (const t of TABS) await expect(page.getByTestId(TID.tab(t))).toBeVisible();
  await openTab(page, 'chat');
  for (const t of ['ranks', 'chat', 'clan', 'arena', 'raid'] as const) await expect(page.getByTestId(TID.subTab(t))).toBeVisible();
  await expect(page.getByTestId(TID.tabBadge('chat')), 'the unread badge is mounted (hidden at 0)').toHaveCount(1);
  await expect(page.getByTestId(TID.tabBadge('social')), 'and its sum on the Social tab').toHaveCount(1);
  await openTab(page, 'climb');
  await S.setFloor(page, 30); // milestone toasts
  await S.grant(page, 1e9);
  const toast = page.getByTestId(TID.toast);
  await expect(toast).toBeVisible();
  await settled(page); // its bounce-in has landed
  const g = await page.evaluate(() => {
    const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const t = r('[data-testid="toast"]'), list = r('[data-testid="unit-list"]'), panel = r('[data-testid="bottom-panel"]'), hud = r('.hud-top'), dock = r('.hud');
    const hit = (a: DOMRect, c: DOMRect) => !(a.right <= c.left || c.right <= a.left || a.bottom <= c.top || c.bottom <= a.top);
    return { list: hit(t, list), panel: hit(t, panel), hud: hit(t, hud), top: t.top, bottom: t.bottom, dockTop: dock.top, dockBottom: dock.bottom, sw: document.documentElement.scrollWidth, iw: innerWidth };
  });
  // v0.2: a toast lands on the dock's goal line: the battle's top lane is the floor banner's and the damage numbers'
  expect([g.list, g.panel, g.hud], 'the toast misses the unit list, the panel and the top HUD').toEqual([false, false, false]);
  expect(g.top, 'on the dock').toBeGreaterThanOrEqual(g.dockTop);
  expect(g.bottom, 'on the dock').toBeLessThanOrEqual(g.dockBottom + 1);
  expect(g.sw).toBeLessThanOrEqual(g.iw);
  const heights = await page.locator('[data-testid^="buy-"]:visible').evaluateAll((els) => els.filter((e) => !e.dataset.testid!.startsWith('buy-mode')).map((e) => e.getBoundingClientRect().height));
  // v0.3 roster: one buy button per Climb row (the Climber + the active allies; was 6 crew rows at floor 30)
  expect(heights.length).toBeGreaterThanOrEqual((await S.view(page)).units.filter((u) => u.unlocked).length);
  for (const hh of heights) expect(hh).toBeGreaterThanOrEqual(40);
});

test('every screen: no overlaps, no spilled or cut text; screenshots of each @overlap', async ({ page }, info) => {
  test.setTimeout(240_000);
  await gotoGame(page, { rscale: 2, safe: standalone(info), query: 'picker=1' });
  await expect(page.getByTestId(TID.classPicker)).toBeVisible();
  await expectNoOverlaps(page, 'class picker', '[data-testid="class-picker"]');
  await shot(page, info, 'class-picker');
  await page.getByTestId(TID.classOption('breaker')).click();
  await expect(page.getByTestId(TID.classPicker)).toBeHidden();

  await S.setFloor(page, 46);
  await S.grant(page, 5e30); // the longest numbers the HUD shows
  for (const t of Object.keys(GROUP) as SubId[]) { // every panel: the five tabs and their sub-tabs
    await openTab(page, t);
    await expectNoOverlaps(page, `tab ${t}`);
    await shot(page, info, `tab-${t}`);
  }
  await page.getByTestId(TID.panel('menu')).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expectNoOverlaps(page, 'menu, scrolled to the end');
  await shot(page, info, 'tab-menu-end');

  // The Climb row parts: name, class badge, level, effect, milestone label, Best tag (the known v0.1 offenders) at text size L too.
  await openSettings(page);
  await shot(page, info, 'settings-top'); // its layout (every category, 0 overlaps) is settings-menu.spec's (the FPS number is on by default)
  await page.getByTestId('sm-nav-access').click();
  await textSize(page, 'l');
  await closeSettings(page);
  for (const t of ['climb', 'summit', 'menu'] as const) {
    await openTab(page, t);
    await expectNoOverlaps(page, `tab ${t}, text size L`);
    await shot(page, info, `large-${t}`);
  }
  await openSettings(page, 'access');
  await textSize(page, 'm');
  await closeSettings(page);

  // The real v0.2 cluster (Gems, Trophies, Calendar, Focus, Settings + the Skyhearts chip; INT-UI mounts the gear's) beside the
  // title, the FPS number and a 4-digit floor (was a stand-in fill before the gear UI was wired).
  await expect(page.getByTestId('gx-hc-gems')).toBeVisible();
  await S.setFloor(page, 1234);
  await openTab(page, 'climb');
  await expectNoOverlaps(page, 'full cluster');
  await shot(page, info, 'cluster-full');
  await S.setFloor(page, 46);

  await openTab(page, 'menu');
  await page.getByTestId(TID.backupsOpen).click();
  await expect(page.getByTestId(TID.backupRow).first()).toBeVisible();
  await expectNoOverlaps(page, 'backups', '[data-testid="backups-sheet"]');
  await shot(page, info, 'backups');
  await page.getByTestId(TID.backupsClose).click();

  // v0.2: a Guardian win earns a Sky Atlas pick (the atlas replaced the Boon offer; the Boons tab became the Atlas tab)
  await S.setFloor(page, 50);
  await openTab(page, 'climb');
  await page.getByTestId(TID.buyMode('max')).click();
  await page.getByTestId(TID.buy('climber')).click();
  for (let i = 0; i < 40 && !(await S.view(page)).atlas.canPick; i++) await page.getByTestId(TID.tapArea).tap();
  expect((await S.view(page)).atlas.canPick, 'the Guardian paid a pick').toBe(true);
  await openTab(page, 'atlas');
  await expect(page.getByTestId(TID.tabBadge('atlas')), 'a pick waits: the Atlas tab says so').toBeVisible();
  await page.getByTestId(TID.atlasPanelOpen).click();
  await expect(page.getByTestId('atlas')).toBeVisible();
  await expectNoOverlaps(page, 'sky atlas', '[data-testid="atlas"]');
  await shot(page, info, 'atlas-pick');
  await page.getByTestId('atlas-close').click();
  await expect(page.getByTestId('atlas')).toBeHidden();

  await S.advance(page, 3600);
  await expect(page.getByTestId(TID.welcome)).toBeVisible();
  await expectNoOverlaps(page, 'welcome back', '[data-testid="welcome-back"]');
  await shot(page, info, 'welcome');
  await page.getByTestId(TID.welcomeDismiss).click();

  await openTab(page, 'climb');
  await page.getByTestId(TID.focusToggle).click();
  await expect(page.getByTestId(TID.bottomPanel)).toBeHidden();
  await expectNoOverlaps(page, 'battle focus');
  await shot(page, info, 'focus');
});

test('Battle Focus: the fight fills the screen, the panels slide away, the ticker stays; leaving restores tab and scroll @focus', async ({ page }, info) => {
  const safe = standalone(info);
  // the ticker is the global chat's: on with chat (&chat=1); the host is a quiet stand-in (no messages yet)
  await page.route('**/__*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ player: 'me', msgs: [] }) }));
  await gotoGame(page, { rscale: 2, safe, query: 'chat=1' });
  await S.setFloor(page, 46); // abilities up, every row present
  await openTab(page, 'climb');
  const list = page.getByTestId(TID.unitList);
  const top0 = await list.evaluate((el) => { el.scrollTop = 40; return el.scrollTop; });
  await page.getByTestId(TID.focusToggle).click();
  await expect(page.getByTestId(TID.bottomPanel)).toBeHidden();
  await expect(page.locator('.tabs')).toBeHidden();
  await expect(page.locator('.hud')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.dataset.focus)).toBe('1');
  await expect.poll(() => page.evaluate(() => {
    const c = document.querySelector('[data-testid="battle"] canvas');
    return c ? c.getBoundingClientRect().height / innerHeight : 0;
  }), { message: 'the battle canvas fills >= 85% of the screen' }).toBeGreaterThanOrEqual(0.85);
  const ticker = page.getByTestId(TID.tickerSlot);
  await expect(ticker).toBeVisible();
  const t = await page.evaluate(() => {
    const k = document.querySelector('[data-testid="ticker-slot"]')!.getBoundingClientRect();
    const ab = Array.from(document.querySelectorAll('.ab')).filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getBoundingClientRect());
    return { bottom: k.bottom, top: k.top, ih: innerHeight, hit: ab.some((a) => !(a.bottom <= k.top || k.bottom <= a.top || a.right <= k.left || k.right <= a.left)), abs: ab.length };
  });
  expect(t.abs, 'abilities showing').toBeGreaterThan(0);
  expect(t.hit, 'the ticker clears the ability buttons').toBe(false);
  expect(t.bottom, 'the ticker sits at the bottom').toBeGreaterThanOrEqual(t.ih - (safe?.[1] ?? 0) - 16);
  expect(t.bottom).toBeLessThanOrEqual(t.ih - (safe?.[1] ?? 0) + 0.5);
  await expect(page.getByTestId(TID.ability('overdrive'))).toBeVisible();
  await expect(page.getByTestId(TID.floorLabel)).toBeVisible();
  await expect(page.getByTestId(TID.hudCluster)).toBeVisible();
  await expectNoOverlaps(page, 'focus');
  expect(await page.evaluate(() => localStorage.getItem('skyreach.focus'))).toBe('1');

  await page.getByTestId(TID.focusToggle).click();
  await expect(page.getByTestId(TID.panel('climb'))).toBeVisible();
  await expect(page.getByTestId(TID.tab('climb'))).toHaveAttribute('aria-selected', 'true');
  expect(await list.evaluate((el) => el.scrollTop), 'the list scroll survives').toBe(top0);
  expect(await page.evaluate(() => document.documentElement.dataset.focus)).toBeUndefined();
  await expect(ticker).toBeHidden();

  // Swipe down on the dock enters it; swipe up on the ticker leaves it; the choice survives a reload; the tab is kept.
  await openTab(page, 'menu');
  const swipe = (sel: string, dy: number) => page.evaluate(({ sel, dy }) => {
    const el = document.querySelector(sel)!, r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 10;
    el.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: 7, bubbles: true }));
    el.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y + dy, pointerId: 7, bubbles: true }));
  }, { sel, dy });
  await swipe('.hud', 80);
  await expect(page.getByTestId(TID.bottomPanel)).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => window.__sky !== undefined);
  await expect(page.getByTestId(TID.bottomPanel), 'remembered across a reload').toBeHidden();
  await swipe('[data-testid="ticker-slot"]', -80);
  await expect(page.getByTestId(TID.bottomPanel)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('skyreach.focus'))).toBe('0');
});

test('auto-buy: each buy flashes the row of the unit it bought (never a list position); levels match the core @autobuy', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  await S.setFloor(page, 30);
  const auto = page.getByTestId(TID.autoBuy);
  await expect(auto, 'shown from the start').toBeVisible();
  await expect(auto, 'order 90: open from the start, no Summit gate').toBeEnabled();
  await expect(page.locator('.head-hint')).not.toContainText('Steady Hands');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.auto-chip')).toBeVisible();

  const flashes = () => page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll<HTMLElement>('[data-testid="unit-list"] .row')).map((r) => [r.dataset.unit!, Number(r.dataset.bought ?? 0)])));
  const f0 = await flashes();
  const n0 = (await S.events(page)).length;
  await S.grant(page, 1e8);
  await S.step(page, 4.2); // two auto-buy passes
  const all = await S.events(page);
  expect(all.length, 'the event ring kept every event of the pass').toBeGreaterThan(n0);
  const ev = all.slice(n0).filter((e) => e.t === 'buy');
  const f1 = await flashes();
  expect(ev.length, 'auto-buy bought something').toBeGreaterThan(0);
  const per: Record<string, number> = {};
  for (const e of ev) if (e.t === 'buy') per[e.unit] = (per[e.unit] ?? 0) + 1;
  for (const id of Object.keys(f1)) expect(f1[id] - (f0[id] ?? 0), `flashes on ${id}`).toBe(per[id] ?? 0);
  const v = await S.view(page);
  for (const u of v.units.filter((x) => x.unlocked)) await expect(page.getByTestId(TID.unitLevel(u.id)), `${u.id} level`).toHaveText(`Lv ${u.level}`);
});

test('hold-to-buy repeats, stops at the first level it cannot pay, and a drag buys nothing @hold', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  await S.setFloor(page, 30);
  await S.grant(page, 2e4); // a few dozen levels of Brann (v0.3: crew1 is the roster's brann)
  await openTab(page, 'climb');
  const lvl = async () => (await S.state(page)).crew.brann;
  const btn = page.getByTestId(TID.buy('brann'));
  // one tap = one level
  await page.getByTestId(TID.buyMode(1)).click();
  const a = await lvl();
  await btn.click();
  expect(await lvl()).toBe(a + 1);
  // how many single levels the gold pays for (Max mode's quote), then a long hold buys exactly those and stops
  await page.getByTestId(TID.buyMode('max')).click();
  const can = (await S.view(page)).units.find((u) => u.id === 'brann')!.count;
  await page.getByTestId(TID.buyMode(1)).click();
  expect(can, 'the gold pays for several levels').toBeGreaterThan(3);
  const b = (await btn.boundingBox())!;
  const before = await lvl();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await expect.poll(lvl, { timeout: 15_000, message: 'the hold keeps buying' }).toBe(before + can);
  await page.mouse.up();
  await expect(btn).toBeDisabled();
  expect(await lvl(), 'nothing past the gold').toBe(before + can);
  // a drag (a list scroll) is not a hold
  await S.grant(page, 1e7);
  const c = await lvl();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 30, { steps: 4 });
  await pace(900); // the finger rests on the dragged button past the hold delay
  await page.mouse.up();
  expect(await lvl(), 'a drag buys nothing').toBe(c);
});

test('drawer layout on a wide screen: the fight fills it, a tab opens a sheet, the same tab / Esc / a tap outside closes it @drawer', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one run is enough: the mode follows the window shape');
  await gotoGame(page, { rscale: 2 });
  await S.setFloor(page, 46);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.layout)).toBe('drawer');
  const panel = page.getByTestId(TID.panel('climb'));
  await expect(panel, 'closed at first').toBeHidden();
  await expect.poll(() => page.evaluate(() => document.querySelector('[data-testid="battle"]')!.getBoundingClientRect().height / innerHeight)).toBeGreaterThanOrEqual(0.99);
  const abBefore = await page.getByTestId(TID.ability('overdrive')).boundingBox();
  await page.getByTestId(TID.tab('atlas')).click(); // v0.2 nav: a main tab (Summit is a Climb sub-tab now)
  await expect(page.getByTestId(TID.panel('atlas'))).toBeVisible();
  const h = await page.getByTestId(TID.panel('atlas')).evaluate((el) => el.getBoundingClientRect().height / innerHeight);
  expect(h).toBeGreaterThan(0.35);
  expect(h).toBeLessThan(0.55);
  expect(await page.getByTestId(TID.ability('overdrive')).boundingBox(), 'the fight does not move when the sheet opens').toEqual(abBefore);
  await expectNoOverlaps(page, 'drawer open');
  await page.getByTestId(TID.tab('atlas')).click();
  await expect(page.getByTestId(TID.panel('atlas')), 'the same tab closes it').toBeHidden();
  await page.getByTestId(TID.tab('climb')).click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel, 'Esc closes it').toBeHidden();
  await page.getByTestId(TID.tab('climb')).click();
  const taps = (await S.state(page)).stats.taps;
  const b = (await page.getByTestId(TID.battle).boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.3);
  await expect(panel, 'a tap on the fight closes it').toBeHidden();
  expect((await S.state(page)).stats.taps, 'that tap was not a strike').toBe(taps);
  await page.setViewportSize({ width: 402, height: 874 });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.layout)).toBeUndefined();
  await expect(panel, 'docked again on a phone').toBeVisible();
});

test('ability info: a hold shows what it does with the view numbers, a tap still casts, hover and the name open it, the codex lists all @abinfo', async ({ page }, info) => {
  await gotoGame(page, { rscale: 2, safe: standalone(info) });
  const v0 = await S.view(page);
  const first = (['overdrive', 'goldRush', 'skyfall'] as const).reduce((m, id) => (v0.abilities[id].unlockFloor < v0.abilities[m].unlockFloor ? id : m));
  await S.setFloor(page, v0.abilities[first].unlockFloor);
  const hint = page.getByTestId(TID.abilityHint);
  await expect(hint, 'the one-time unlock hint').toBeVisible();
  await expect(hint).toContainText(`${v0.abilities[first].name} unlocked: hold to see what it does`);
  expect(await page.evaluate(() => localStorage.getItem('skyreach.abilityHints'))).toContain(first);
  await S.setFloor(page, 46);

  const card = page.getByTestId(TID.abilityCard);
  const hold = (id: string, type: 'pointerdown' | 'pointerup') => page.getByTestId(TID.ability(id as 'overdrive')).dispatchEvent(type, { pointerType: 'touch', pointerId: 9, isPrimary: true });
  await hold('overdrive', 'pointerdown');
  await expect(card, 'a 400 ms hold opens the card').toBeVisible();
  const ab = (await S.view(page)).abilities.overdrive;
  await expect(card).toContainText(ab.name);
  await expect(card).toContainText(ab.text);
  await expect(card.locator('[data-k="Cooldown"] b'), 'the numbers are the view\'s').toHaveText(`${Math.round(ab.cooldownTotal)} s`);
  const [c, b] = await Promise.all([card.boundingBox(), page.getByTestId(TID.ability('overdrive')).boundingBox()]);
  expect(c!.y + c!.height <= b!.y || b!.y + b!.height <= c!.y, 'the card never covers its button').toBe(true);
  await expectNoOverlaps(page, 'ability card', `[data-testid="${TID.abilityCard}"]`);
  await shot(page, info, 'ability-card');
  await hold('overdrive', 'pointerup');
  await expect(card, 'release closes it').toBeHidden();
  expect((await S.view(page)).abilities.overdrive.active, 'a hold is not a cast').toBe(0);

  await page.getByTestId(TID.ability('overdrive')).tap();
  await expect.poll(async () => (await S.view(page)).abilities.overdrive.active, { message: 'a tap still casts' }).toBeGreaterThan(0);

  await page.getByTestId(TID.ability('goldRush')).hover();
  await expect(card, 'hover (mouse) opens it').toContainText((await S.view(page)).abilities.goldRush.name);
  await page.mouse.move(5, 5);
  await expect(card).toBeHidden();
  await page.locator('.ab-name', { hasText: (await S.view(page)).abilities.skyfall.name }).click();
  await expect(card, 'a tap on the name opens it').toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card, 'Esc closes it').toBeHidden();

  await openTab(page, 'atlas'); // v0.2 nav: the Abilities codex sits on the Atlas tab (panels.ts), beside Guard and Combo
  await page.getByTestId(TID.codexOpen).click();
  await expect(page.getByTestId(TID.codexSheet)).toBeVisible();
  for (const id of ['overdrive', 'goldRush', 'skyfall'] as const) await expect(page.getByTestId(TID.codexRow(id))).toContainText((await S.view(page)).abilities[id].name);
  await expectNoOverlaps(page, 'abilities codex', `[data-testid="${TID.codexSheet}"]`);
  await shot(page, info, 'abilities-codex');
  await page.getByTestId(TID.codexClose).click();
  await expect(page.getByTestId(TID.codexSheet)).toBeHidden();
});

test('the fight is the hero: 45% of the screen where full rows allow, and no HUD element covers the enemy or the crew @hero', async ({ page }, info) => {
  for (const safe of info.project.name === 'safari-402' ? [undefined] : [undefined, SAFE_INSETS]) {
    await gotoGame(page, { rscale: 2, safe, query: 'gfx=high' }); // &gfx= exposes the battle's layout hook (window.__skyFx); high pins the resolution (see ground.spec)
    await S.setFloor(page, 46);
    await S.grant(page, 1e9);
    await openTab(page, 'climb');
    await settled(page);
    const share = await page.evaluate(() => document.querySelector('[data-testid="battle"]')!.getBoundingClientRect().height / innerHeight);
    test.info().annotations.push({ type: 'battle share', description: `${info.project.name}${safe ? ' standalone insets' : ''}: ${(share * 100).toFixed(1)}%` });
    // A Home Screen app gives 34 px to the home indicator: there the fight yields what the 5 full rows need (PA2), never under 38%.
    expect(share, 'battle share of the screen').toBeGreaterThanOrEqual(safe ? 0.38 : 0.449);
    // the wave is up and has stopped sliding in (a foe mid-slide stands under GUARD's ring; QA D05 lays them out clear of it)
    let last = '';
    await expect.poll(async () => {
      const now = await page.evaluate(() => { const L = (window as unknown as { __skyFx: { state(): { layout: { alive: boolean; enemy: Record<string, number> } } } }).__skyFx.state().layout; return L.alive ? JSON.stringify(Object.values(L.enemy).map(Math.round)) : ''; });
      const still = now !== '' && now === last;
      last = now;
      return still;
    }, { message: 'the wave stands still', intervals: [250] }).toBe(true);
    const hits = await page.evaluate(() => {
      const L = (window as unknown as { __skyFx: { state(): { layout: { enemy: Record<'x0' | 'y0' | 'x1' | 'y1', number>; ground: number; k: number } } } }).__skyFx.state().layout;
      const b = document.querySelector('[data-testid="battle"]')!.getBoundingClientRect();
      const enemy = { x0: b.left + L.enemy.x0, y0: b.top + L.enemy.y0, x1: b.left + L.enemy.x1, y1: b.top + L.enemy.y1 };
      const crew = { x0: b.left, y0: b.top + L.ground - 70 * L.k, x1: Math.min(enemy.x0, b.left + b.width * 0.55), y1: b.top + L.ground }; // the crew line, feet on the ground
      const out: string[] = [];
      const els = Array.from(document.querySelectorAll('[data-testid="battle"] *, .overlays > *')).filter((el) =>
        !el.closest('.stage, [data-testid="tap-area"]') && !(el instanceof SVGElement) && (el as HTMLElement).offsetParent !== null);
      for (const el of els) {
        if (el.matches('.hud-top, .hud-row, .abilities, .overlays > .toast, .overlays > .defeat, .ab-card, .ab-hint, .scrim, .set-scrim, .sheet, .notice, .power-rush, .pop-num, .sk-vignette')) continue; // containers and transient overlays (sk-vignette: the frame-edge hit flash, opacity 0 at rest)
        if (getComputedStyle(el).visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        for (const [n, u] of [['enemy', enemy], ['crew', crew]] as const)
          if (r.right > u.x0 + 1 && u.x1 > r.left + 1 && r.bottom > u.y0 + 1 && u.y1 > r.top + 1) out.push(`${el.className || el.tagName} covers the ${n}`);
      }
      return out;
    });
    expect(hits, 'HUD over the fight').toEqual([]);
  }
});
