/**
 * Gear + live-ops screens (slice-gearui) through the harness page (src/ui/gear/harness.ts, ?gearui=1). The spec runs its own
 * Vite dev server (worker-scoped) so it needs neither the game build nor main.ts; SKY_NO_SERVER=1 skips the preview server.
 * Flows: equip, enchant success/fail, gem craft, socket, forge checklist + craft, x10 summon reveal with skip, quest claim,
 * calendar claim, trophy claim, salvage. Layout: overlap / spill / overflow checks on every screen at every phone project and
 * at 1440x900. Perf: the inventory grid with 500 items. GEARUI_SHOTS=<dir> also screenshots every screen and state.
 */
import { expect, test as base, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import type { GearHarness } from '../../src/ui/gear/harness';

// the game dir from this file's URL (no node:url: the repo has no @types/node)
const SHOTS = process.env.GEARUI_SHOTS;

declare global { interface Window { __gearui: GearHarness } }

const test = base.extend<{ errs: string[] }, { gearUrl: string }>({
  // INT-UI: the harness runs on the app's own build (main.ts `?gearui=1`, the preview server, the shipped CSS); '' = baseURL.
  gearUrl: [async ({}, use) => { await use(''); }, { scope: 'worker' }],
  errs: [async ({ page }, use) => {
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
    await use(errs);
    expect(errs, 'page and console errors').toEqual([]);
  }, { auto: true }],
});

async function open(page: Page, url: string, q = 'rm=1'): Promise<void> {
  await page.goto(`${url}/?gearui=1&nav=0&${q}`);
  await page.waitForFunction(() => document.documentElement.dataset.gearui === 'ready', null, { timeout: 30_000 });
}
const H = <T>(page: Page, fn: (h: GearHarness) => T | Promise<T>): Promise<T> => page.evaluate(`(${fn.toString()})(window.__gearui)`) as Promise<T>;
const sheet = (page: Page, id: string) => page.getByTestId(`gx-sheet-${id}`);
/** Waits until every finite animation has ended (entrances landed), then a beat. Infinite loops (glows) are ignored. */
const settle = async (page: Page, ms = 60): Promise<void> => {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(ms);
};
async function shot(page: Page, name: string, still = true): Promise<void> {
  if (!SHOTS) return;
  const dir = `${SHOTS}/${test.info().project.name}${page.viewportSize()!.width >= 900 ? '-desktop' : ''}`;
  mkdirSync(dir, { recursive: true });
  if (still) await settle(page, 250); // mid-animation shots (a reveal in flight) skip the settle
  await page.screenshot({ path: `${dir}/${name}.png` });
}

// ---------- layout checker: overlaps, text spills, horizontal overflow inside a scope ----------
interface Layout { overlaps: string[]; spills: string[]; overflow: string[]; checked: number }
const layout = (page: Page, scope: string): Promise<Layout> => page.evaluate((scope) => {
  const root = document.querySelector(scope);
  if (!root) return { overlaps: [`scope ${scope} missing`], spills: [], overflow: [], checked: 0 };
  const W = innerWidth, Hh = innerHeight;
  const shown = (el: Element): boolean => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if ((e as HTMLElement).hidden || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
    }
    return true;
  };
  const ownText = (el: Element) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
  const BADGE = 'button,[role="button"],[role="tab"],[role="switch"],.gx-hcbadge,.gx-tbadge,.gx-rchip,.gx-cost,.gx-wchip,.gx-plus,.gx-mark';
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    let [x0, y0, x1, y1] = [Math.max(r.left, 0), Math.max(r.top, 0), Math.min(r.right, W), Math.min(r.bottom, Hh)];
    for (let a = el.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const ar = a.getBoundingClientRect();
      [x0, y0, x1, y1] = [Math.max(x0, ar.left), Math.max(y0, ar.top), Math.min(x1, ar.right), Math.min(y1, ar.bottom)];
    }
    return x1 - x0 > 0.5 && y1 - y0 > 0.5 ? { x0, y0, x1, y1 } : null;
  };
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : typeof el.className === 'string' && el.className ? `.${el.className.split(' ')[0]}` : ''}"${(el.textContent ?? '').trim().slice(0, 20)}"`;
  const items: { el: Element; b: { x0: number; y0: number; x1: number; y1: number } }[] = [];
  const spills: string[] = [], overflow: string[] = [];
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el instanceof SVGElement || !(el.matches(BADGE) || ownText(el)) || !shown(el)) continue;
    const b = box(el);
    if (!b) continue;
    items.push({ el, b });
    const cs = getComputedStyle(el);
    if (ownText(el) && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !(cs.overflowX !== 'visible' && cs.textOverflow === 'ellipsis') && cs.webkitLineClamp === 'none') {
      spills.push(`${name(el)} ${el.scrollWidth} > ${el.clientWidth}`);
    }
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 && b.x1 >= W - 0.5 && cs.position !== 'fixed') {
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible' && a.getBoundingClientRect().right <= W + 1) { clipped = true; break; }
      if (!clipped) overflow.push(`${name(el)} right ${Math.round(r.right)} > ${W}`);
    }
  }
  const overlaps: string[] = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const [a, b] = [items[i], items[j]];
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.b.x1, b.b.x1) - Math.max(a.b.x0, b.b.x0), hh = Math.min(a.b.y1, b.b.y1) - Math.max(a.b.y0, b.b.y0);
    if (w > 1 && hh > 1) overlaps.push(`${name(a.el)} x ${name(b.el)} (${w.toFixed(1)}x${hh.toFixed(1)})`);
  }
  if (document.documentElement.scrollWidth > W + 1) overflow.push(`document ${document.documentElement.scrollWidth} > ${W}`);
  return { overlaps, spills, overflow, checked: items.length };
}, scope);
async function clean(page: Page, label: string, scope: string): Promise<void> {
  await settle(page);
  const r = await layout(page, scope);
  expect(r.checked, `${label}: elements checked`).toBeGreaterThan(0);
  expect(r.overlaps, `${label}: overlaps`).toEqual([]);
  expect(r.spills, `${label}: text past its box`).toEqual([]);
  expect(r.overflow, `${label}: horizontal overflow`).toEqual([]);
}
/** The top sheet's scope selector. */
const top = (id: string) => `[data-testid="gx-sheet-${id}"]`;

/** Every screen and tab, each checked for overlaps and screenshotted (when GEARUI_SHOTS is set). */
async function everyScreen(page: Page, url: string): Promise<void> {
  await open(page, url);
  await clean(page, 'hud cluster', '.gxh-hud');
  if (page.viewportSize()!.width < 900) await clean(page, 'hero panel', '[data-testid="gx-hero-panel"]');
  await shot(page, '00-home');
  const go = async (scr: string, arg: string | number | undefined, sid: string, label: string) => {
    await H(page, (h) => h.ui.closeAll());
    await settle(page, 120);
    await page.evaluate(([s, a]) => window.__gearui.ui.open(s as never, a as never), [scr, arg] as const);
    await expect(sheet(page, sid)).toBeVisible();
    await clean(page, label, top(sid));
    await shot(page, label);
  };
  const ids = await H(page, (h) => {
    const g = h.g;
    const worn = new Set(Object.values(g.equipped));
    const spare = g.items.find((i) => !worn.has(i.id) && i.rarity >= 3)!;
    return { spare: spare.id, weapon: g.equipped.weapon!, helm: g.equipped.helm! };
  });
  await go('hero', undefined, 'hero', '01-hero');
  await go('inventory', undefined, 'inventory', '02-inventory');
  await go('item', ids.spare, 'item', '03-item-compare');
  await go('item', ids.weapon, 'item', '04-item-celestial');
  for (const t of ['enchant', 'reshape', 'rebind']) await go('enchant', `${ids.helm}:${t}`, 'enchant', `05-enchant-${t}`);
  for (const t of ['codex', 'pouch', 'craft', 'drops']) await go('gems', t, 'gems', `06-gems-${t}`);
  await go('forge', undefined, 'forge', '07-forge');
  await go('forge', 'refine', 'forge', '07-forge-refine');
  await H(page, (h) => h.ui.closeAll());
  await settle(page, 120);
  await H(page, (h) => h.ui.open('forge', 'skysunder'));
  await expect(sheet(page, 'recipe')).toBeVisible();
  await clean(page, '08-recipe-celestial', top('recipe'));
  await shot(page, '08-recipe-celestial');
  await go('summon', undefined, 'summon', '09-summon');
  await go('summon', 'featured', 'summon', '09-summon-featured');
  await page.getByTestId('gx-odds').click();
  await expect(sheet(page, 'odds')).toBeVisible();
  await clean(page, '10-odds', top('odds'));
  await shot(page, '10-odds');
  await go('quests', 'daily', 'quests', '11-quests-daily');
  await go('quests', 'weekly', 'quests', '11-quests-weekly');
  await go('calendar', undefined, 'calendar', '12-calendar');
  await go('trophies', undefined, 'trophies', '13-trophies');
  await page.getByTestId('gx-trophy-titles').click(); // order 125: the one Titles menu (every title, locked ones greyed)
  await expect(page.getByTestId('identity-screen')).toBeVisible();
  await expect(page.getByTestId('identity-tab-titles')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-testid="identity-item"][data-key="climber"]:not(.is-locked)')).toBeVisible();
  await shot(page, '13-titles');
  await page.getByTestId('identity-close').click();
  await go('caches', undefined, 'caches', '14-caches');
  await go('trader', undefined, 'trader', '15-trader');
  await go('hub', undefined, 'hub', '16-hub');
  await go('skyhearts', undefined, 'skyhearts', '17-skyhearts');
  await go('inventory', undefined, 'inventory', '18-inventory-select');
  await page.getByTestId('gx-inv-select').click();
  const loose = page.locator('.gx-vt:not([hidden])').filter({ hasNot: page.locator('.gx-mark[data-m="eq"], .gx-mark[data-m="lock"]') });
  await loose.nth(2).click();
  await loose.nth(3).click();
  await clean(page, '18-inventory-select', top('inventory'));
  await shot(page, '18-inventory-select');
  await page.getByTestId('gx-inv-salvage').click();
  await expect(page.getByTestId('gx-sheet-gx-confirm-salvage')).toBeVisible();
  await clean(page, '19-confirm', '[data-testid="gx-sheet-gx-confirm-salvage"]');
  await shot(page, '19-confirm');
}

test.describe('gear UI', () => {
  test('every screen: no overlaps, spills or overflow; screenshots', async ({ page, gearUrl }) => {
    test.setTimeout(180_000);
    await everyScreen(page, gearUrl);
  });

  test('cluster: badges show what waits, and each button opens its screen', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    const s = await H(page, (h) => ({ claimable: Object.values(h.g.trophies).filter((v) => v === 1).length, hearts: h.g.wallet.skyhearts }));
    await expect(page.getByTestId('gx-hc-trophies-badge')).toHaveText(s.claimable > 9 ? '9+' : String(s.claimable));
    await expect(page.getByTestId('gx-hc-calendar-badge')).toBeVisible();
    await expect(page.getByTestId('gx-hc-skyhearts-n')).toHaveText(String(s.hearts));
    for (const [btn, id] of [['gx-hc-gems', 'gems'], ['gx-hc-trophies', 'trophies'], ['gx-hc-calendar', 'calendar'], ['gx-hc-skyhearts', 'skyhearts']] as const) {
      await page.getByTestId(btn).click();
      await expect(sheet(page, id)).toBeVisible();
      await page.getByTestId(`gx-close-${id}`).click();
      await expect(sheet(page, id)).toHaveCount(0);
    }
    // the codex dot clears once the codex is seen
    await expect(page.getByTestId('gx-hc-gems-badge')).toBeHidden();
  });

  test('equip from the inventory: compare card, then the slot changes', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    await page.getByTestId('gx-open-inventory').click();
    await page.getByTestId('gx-inv-kind-helm').click();
    const pick = await H(page, (h) => h.g.items.find((i) => i.base in { aviatorCowl: 1, gullcrestHelm: 1, starveilCirclet: 1 } && h.g.equipped.helm !== i.id && !i.unique)!.id);
    await page.getByTestId(`gx-inv-item-${pick}`).click();
    await expect(page.getByTestId('gx-cmp-equipped')).toBeVisible();
    await expect(page.getByTestId('gx-item-new')).toBeVisible();
    await expect(page.locator('[data-testid="gx-item-stats"] .gx-delta.up, [data-testid="gx-item-stats"] .gx-delta.down').first()).toBeVisible();
    await page.getByTestId('gx-item-equip').click();
    await expect.poll(() => H(page, (h) => h.g.equipped.helm)).toBe(pick);
    await expect(page.getByTestId('gx-item-equip')).toHaveText('Unequip');
  });

  test('enchant: a failure costs the materials and raises Resolve; a success adds a level', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    const id = await H(page, (h) => {
      const caps = [5, 10, 15, 15, 15, 20];
      const it = h.g.items.find((i) => i.plus >= 5 && i.plus < caps[i.rarity] && i.fails === 0)!;
      return it.id;
    });
    await H(page, (h) => h.ui.closeAll());
    await page.evaluate((i) => window.__gearui.ui.open('enchant', `${i}:enchant`), id);
    const pre = await page.evaluate((i) => { const it = window.__gearui.g.items.find((x) => x.id === i)!; return { plus: it.plus, fails: it.fails, gl: window.__gearui.g.wallet.glimmer }; }, id);
    await H(page, (h) => { h.queue.push(0.9999); });
    await page.getByTestId('gx-ench-go').click();
    await expect(page.locator('.gx-float')).toContainText('Resolve');
    await shot(page, '23-enchant-fail');
    const fail = await page.evaluate((i) => { const it = window.__gearui.g.items.find((x) => x.id === i)!; return { plus: it.plus, fails: it.fails, gl: window.__gearui.g.wallet.glimmer }; }, id);
    expect(fail.plus).toBe(pre.plus);
    expect(fail.fails).toBe(pre.fails + 1);
    expect(fail.gl).toBeLessThan(pre.gl);
    await expect(page.getByTestId('gx-ench-resolve')).toContainText(/1 \/|certain/);
    await H(page, (h) => { h.queue.push(0.0); });
    await page.getByTestId('gx-ench-go').click();
    await expect.poll(() => page.evaluate((i) => window.__gearui.g.items.find((x) => x.id === i)!.plus, id)).toBe(pre.plus + 1);
    await expect(page.getByTestId('gx-ench-step')).toContainText(`+${pre.plus + 1}`);
    await shot(page, '24-enchant-success');
  });

  test('gems: craft 3 -> 1 with the merge, and socket from the item card', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    await H(page, (h) => h.ui.open('gems', 'craft'));
    await page.getByTestId('gx-craft-type-ruby').click();
    await page.getByTestId('gx-craft-tier-1').click();
    const pre = await H(page, (h) => [h.g.gems.ruby[0], h.g.gems.ruby[1]]);
    await page.getByTestId('gx-craft-go').click();
    await expect.poll(() => H(page, (h) => [h.g.gems.ruby[0], h.g.gems.ruby[1]])).toEqual([pre[0] - 3, pre[1] + 1]);
    await shot(page, '25-gem-crafted');
    // socket: an item with an empty socket that takes a gem we hold
    const t = await H(page, (h) => {
      const fit: Record<string, string[]> = { weapon: ['ruby', 'amethyst', 'diamond'], helm: ['amethyst', 'emerald', 'diamond'] };
      for (const it of h.g.items) {
        const kind = it.base in { emberFang: 1, stormglassEdge: 1, cirrusSpike: 1, duskwireHook: 1 } ? 'weapon' : it.base in { aviatorCowl: 1, gullcrestHelm: 1, starveilCirclet: 1 } ? 'helm' : null;
        const i = it.sockets.findIndex((s) => s === null);
        if (!kind || i < 0) continue;
        for (const g of fit[kind]) for (let tier = 8; tier >= 1; tier--) if (h.g.gems[g as 'ruby'][tier - 1] > 0 && !it.sockets.some((s) => s?.[0] === g)) return { id: it.id, i, g, tier };
      }
      return null;
    });
    expect(t).not.toBeNull();
    await H(page, (h) => h.ui.closeAll());
    await page.evaluate((x) => window.__gearui.ui.open('item', x.id), t!);
    await page.getByTestId(`gx-socket-${t!.i}`).click();
    await expect(sheet(page, 'socket')).toBeVisible();
    await clean(page, 'socket picker', top('socket'));
    await shot(page, '26-socket-picker');
    await page.getByTestId(`gx-gem-${t!.g}-${t!.tier}`).click();
    await expect.poll(() => page.evaluate((x) => window.__gearui.g.items.find((i) => i.id === x.id)!.sockets[x.i], t!)).toEqual([t!.g, t!.tier]);
  });

  test('forge: the checklist matches forgeStatus, and a craft plays and hands over the item', async ({ page, gearUrl }) => {
    await open(page, gearUrl, 'rm=0');
    await H(page, (h) => h.ui.open('forge'));
    await expect(page.getByTestId('gx-recipe-emberfang-e')).toBeVisible();
    await page.getByTestId('gx-recipe-emberfang-e').click();
    await expect(sheet(page, 'recipe')).toBeVisible();
    await expect(page.locator('[data-testid="gx-checklist"] .gx-req')).toHaveCount(8);
    await expect(page.locator('[data-testid="gx-checklist"] .gx-req.met')).toHaveCount(8);
    await page.getByTestId('gx-forge-go').click();
    await expect(page.getByTestId('gx-forge-fx')).toBeVisible();
    await shot(page, '20-forge-fx', false);
    await page.getByTestId('gx-forge-skip').click({ force: true, timeout: 2000 }).catch(() => { /* the craft already played out */ });
    await expect(sheet(page, 'item')).toBeVisible();
    await expect(page.getByTestId('gx-item-name')).toHaveText('Wyrmfire Ember Fang');
    expect(await H(page, (h) => h.g.metrics['forge:emberfang-e'])).toBe(1);
    // a locked recipe shows its silhouette and hint
    await H(page, (h) => h.ui.open('forge'));
    await expect(page.locator('.gx-reciperow.locked').first()).toContainText('to reveal');
  });

  test('summon x10: the reveal flips 10 cards, Skip lands every face, the summary offers again', async ({ page, gearUrl }) => {
    await open(page, gearUrl, 'rm=0');
    await H(page, (h) => h.ui.open('summon'));
    const pre = await H(page, (h) => ({ pulls: h.g.pity.standard.pulls, items: h.g.items.length }));
    await page.getByTestId('gx-pull-10').click();
    await expect(page.getByTestId('gx-reveal')).toBeVisible();
    await expect(page.locator('[data-testid="gx-reveal-grid"] .gx-rcard')).toHaveCount(10);
    await shot(page, '21-reveal-charge', false);
    await page.getByTestId('gx-reveal-skip').click({ force: true }); // it animates: skip mid-sequence
    await expect(page.locator('.gx-rcard.flip')).toHaveCount(10);
    await expect(page.getByTestId('gx-reveal-summary')).toBeVisible();
    await shot(page, '22-reveal-done');
    await clean(page, 'reveal summary', '[data-testid="gx-reveal"]');
    expect(await H(page, (h) => h.g.pity.standard.pulls)).toBe(pre.pulls + 10);
    await page.getByTestId('gx-reveal-done').click();
    await expect(page.getByTestId('gx-reveal')).toHaveCount(0);
    // x1 with the free daily pull, quick reveal
    await page.getByTestId('gx-skip-reveal').click();
    await page.getByTestId('gx-pull-1').click();
    await expect(page.getByTestId('gx-reveal-summary')).toBeVisible();
    await page.getByTestId('gx-reveal-done').click();
    expect(await H(page, (h) => h.g.daily.freePull)).toBe(false);
  });

  test('quests: claim a finished daily; the row moves to claimed and the wallet grows', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    await H(page, (h) => h.ui.open('quests'));
    const i = await H(page, (h) => h.g.daily.quests.findIndex((q) => !q.claimed && q.progress >= q.target));
    expect(i).toBeGreaterThanOrEqual(0);
    const sg = await H(page, (h) => h.g.wallet.skyglass);
    await page.getByTestId(`gx-quest-claim-daily-${i}`).click();
    await expect.poll(() => page.evaluate((k) => window.__gearui.g.daily.quests[k].claimed, i)).toBe(true);
    expect(await H(page, (h) => h.g.wallet.skyglass)).toBe(sg + 40);
    await expect(page.getByTestId(`gx-quest-daily-${i}`)).toHaveClass(/claimed/);
    await expect(page.getByTestId('gx-quests-timer')).toContainText('New quests in');
  });

  test('calendar: claim today; the cell checks and the card says come back tomorrow', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    await page.getByTestId('gx-hc-calendar').click();
    const day = await H(page, (h) => h.g.login.claimed % 28 + 1);
    await expect(page.getByTestId(`gx-cal-day-${day}`)).toHaveClass(/today/);
    await page.getByTestId('gx-cal-claim').click();
    await expect(page.getByTestId(`gx-cal-day-${day}`)).toHaveClass(/claimed/);
    await expect(page.getByTestId('gx-cal-later')).toContainText('Come back tomorrow');
    await expect(page.getByTestId('gx-hc-calendar-badge')).toBeHidden();
    await clean(page, 'calendar claimed', top('calendar'));
    await shot(page, '27-calendar-claimed');
    expect(await H(page, (h) => h.g.login.lastDay === h.g.daily.day)).toBe(true);
  });

  test('trophies: claim one, then Claim all; score rises and badges clear', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    await page.getByTestId('gx-hc-trophies').click();
    const first = page.locator('.gx-trow.claimable:not([hidden])').first();
    const id = (await first.getAttribute('data-testid'))!.replace('gx-trophy-', '');
    await first.locator('.gx-btn').click();
    await expect.poll(() => page.evaluate((t) => window.__gearui.g.trophies[t], id)).toBe(2);
    await page.getByTestId('gx-trophy-claimall').click();
    await expect.poll(() => H(page, (h) => Object.values(h.g.trophies).filter((v) => v === 1).length)).toBe(0);
    await expect(page.getByTestId('gx-hc-trophies-badge')).toBeHidden();
    await page.getByTestId('gx-trophy-cat-hidden').click();
    await expect(page.locator('.gx-trow:not([hidden])').first()).toContainText('???');
    await shot(page, '28-trophies-hidden');
  });

  test('inventory: multi-select salvage asks first and pays what it showed', async ({ page, gearUrl }) => {
    await open(page, gearUrl);
    await H(page, (h) => h.ui.open('inventory'));
    await page.getByTestId('gx-inv-r0').click();
    await page.getByTestId('gx-inv-select').click();
    const tiles = page.locator('.gx-vt:not([hidden])').filter({ hasNot: page.locator('.gx-mark[data-m="eq"], .gx-mark[data-m="lock"]') });
    const n = Math.min(3, await tiles.count());
    for (let k = 0; k < n; k++) await tiles.nth(k).click();
    const pre = await H(page, (h) => ({ items: h.g.items.length, gl: h.g.wallet.glimmer }));
    await page.getByTestId('gx-inv-salvage').click();
    await page.getByTestId('gx-confirm-yes').click();
    await expect.poll(() => H(page, (h) => h.g.items.length)).toBe(pre.items - n);
    expect(await H(page, (h) => h.g.wallet.glimmer)).toBeGreaterThan(pre.gl);
  });

  test('perf: the inventory grid with 500 items keeps a fixed tile pool and a small per-frame cost', async ({ page, gearUrl }) => {
    test.skip(test.info().project.name !== 'iphone-402', 'measured once');
    await open(page, gearUrl, 'rm=1&state=big&screen=inventory');
    const r = await page.evaluate(async () => {
      const h = window.__gearui;
      h.gridStats.length = 0;
      const grid = document.querySelector('[data-testid="gx-inv-grid"]') as HTMLElement;
      const gaps: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 180; i++) {
        grid.scrollTop += 36;
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        const t = performance.now(); gaps.push(t - last); last = t;
      }
      const s = [...h.gridStats].sort((a, b) => a - b);
      const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
      return { items: h.g.items.length, updates: s.length, p50: q(s, 0.5), p95: q(s, 0.95), max: s[s.length - 1], tiles: grid.querySelectorAll('.gx-vt').length, frameP95: q(gaps.sort((a, b) => a - b), 0.95) };
    });
    console.log(`GEARUI-PERF ${JSON.stringify(r)}`);
    test.info().annotations.push({ type: 'perf', description: JSON.stringify(r) });
    expect(r.items).toBe(500);
    expect(r.updates).toBeGreaterThan(100);
    expect(r.tiles, 'pooled tiles, never one per item').toBeLessThan(120);
    expect(r.p95, 'grid update ms per scroll frame (p95)').toBeLessThan(4);
  });
});

test.describe('gear UI desktop 1440x900', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  test('every screen in the drawer layout: no overlaps; screenshots', async ({ page, gearUrl }) => {
    test.skip(test.info().project.name !== 'iphone-402', 'desktop runs once');
    test.setTimeout(180_000);
    await everyScreen(page, gearUrl);
    const w = await page.getByTestId('gx-sheet-inventory').evaluate((el) => el.getBoundingClientRect().width);
    expect(w, 'drawer sheet width').toBeLessThanOrEqual(762);
  });
});
