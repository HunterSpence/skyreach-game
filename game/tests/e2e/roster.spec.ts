/** Roster screens (slice-roster) through the lab harness on their own Vite dev server, so the spec runs before wave 2 wires
 *  `/?roster=1` and needs no build. INT-UI: it now runs against the app build's `/?roster=1` (preview server).
 *  Swaps (tap, drag, boss refusal), ally talents, pets, the hero tree (hit-test tap, path learn, search, plan, pan, respec), and
 *  layout at every project size: 0 page errors, no horizontal overflow, no text overlaps, no text under 12 px. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// INT-UI: the harness runs on the app's own build (main.ts `?roster=1`, the preview server, the shipped CSS); it was a Vite dev
// server on src/ui/roster/lab.html before the merge.
const base = '/?roster=1';

async function open(page: Page, q: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}&${q.replace(/^\?/, '')}`);
  await page.waitForSelector('html[data-roster-ready="1"]');
  return errors;
}
const state = (page: Page) => page.evaluate(() => (window as unknown as { __roster: { state(): any } }).__roster.state());

/** Horizontal overflow, text-box overlaps outside the map, and text under 12 px (the map's labels are checked by their own rule). */
const layout = (page: Page) => page.evaluate(() => {
  const W = innerWidth, H = innerHeight;
  const vis = (el: Element) => { const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W; };
  const texts = [...document.querySelectorAll('.ro *')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && vis(el) && !el.closest('.rt-world') && !el.closest('.ro-toast'));
  const small = texts.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 11.99).map((el) => el.className);
  const clip = (el: Element, r: DOMRect) => { const sc = el.closest('.ro-sheet') ?? el.closest('.ro-body'); if (!sc) return r; const s = sc.getBoundingClientRect(); const top = Math.max(r.top, s.top); return { left: r.left, right: r.right, top, bottom: Math.max(top, Math.min(r.bottom, s.bottom)) }; };
  const boxes = texts.map((el) => ({ el, r: clip(el, el.getBoundingClientRect()) }));
  const over: string[] = [];
  const layer = (el: Element) => (el.closest('.ro-sheet, .rt-card, .rt-plan, .rt-zoom, .rt-bar') ? 1 : 0);
  const inl = (el: Element) => getComputedStyle(el).display === 'inline';
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.el.contains(b.el) || b.el.contains(a.el) || layer(a.el) !== layer(b.el)) continue;
    if (inl(a.el) && inl(b.el) && a.el.parentElement === b.el.parentElement) continue;
    if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 2 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 2)
      over.push(`${a.el.textContent!.slice(0, 24)} x ${b.el.textContent!.slice(0, 24)}`);
  }
  return { sw: document.documentElement.scrollWidth, W, small, over };
});
async function expectClean(page: Page, errors: string[], label: string): Promise<void> {
  const l = await layout(page);
  expect(errors, `${label}: page errors`).toEqual([]);
  expect(l.sw, `${label}: horizontal overflow`).toBeLessThanOrEqual(l.W);
  expect(l.over, `${label}: overlapping text`).toEqual([]);
  expect(l.small, `${label}: text under 12 px`).toEqual([]);
}

test('allies: 2 slots, tap a slot then an ally to swap, refused mid-boss, detail tree learns a node', async ({ page }) => {
  const errors = await open(page, '?screen=allies');
  await expect(page.getByTestId('roster-slot-a')).toContainText('Hale Ironwall');
  await expect(page.getByTestId('roster-slot-b')).toContainText('Corin Lilt');
  await expect(page.getByTestId('roster-duo')).toContainText('Wall & Song');
  await expectClean(page, errors, 'allies');
  await page.getByTestId('roster-slot-b').click();
  await page.getByTestId('roster-card-wren').click();
  await expect(page.getByTestId('roster-slot-b')).toContainText('Wren Skyarrow');
  expect((await state(page)).active).toEqual(['hale', 'wren']);
  await expect(page.locator('[data-testid="roster-card-hale"] .ro-badge')).toHaveText('Slot A');
  await page.getByTestId('roster-card-brann').click();
  await expect(page.getByTestId('roster-detail-brann')).toBeVisible();
  await expectClean(page, errors, 'ally detail');
  const before = (await state(page)).allies.brann.tal;
  await page.getByTestId('roster-anode-12').click();
  await page.getByTestId('roster-anode-learn').click();
  await expect(page.getByTestId('roster-ally-points')).toHaveText('9 / 9 points');
  expect((await state(page)).allies.brann.tal).toBe(before | (1 << 12));
  await page.getByTestId('roster-detail-close').click();
  await expect(page.getByTestId('roster-sheet-wrap')).toBeHidden();

  const boss = await open(page, '?screen=allies&boss=1');
  await page.getByTestId('roster-slot-a').click();
  await page.getByTestId('roster-card-wren').click();
  await expect(page.getByTestId('roster-toast')).toHaveText('Not during a boss fight');
  expect((await state(page)).active).toEqual(['hale', 'corin']);
  expect(boss).toEqual([]);
});

test('allies: a mouse drag of a card onto a slot swaps it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = await open(page, '?screen=allies');
  const card = page.locator('[data-testid="roster-card-lumen"] .ro-art');
  const slot = page.getByTestId('roster-slot-a');
  const a = (await card.boundingBox())!, b = (await slot.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + (b.x + b.width / 2 - a.x) * (i / 8), a.y + (b.y + b.height / 2 - a.y) * (i / 8));
  await page.mouse.up();
  await expect(slot).toContainText('Lumen Vael');
  expect((await state(page)).active[0]).toBe('lumen');
  await expectClean(page, errors, 'allies desktop');
  await ctx.close();
});

test('pets: live buff and attack, set active, feed a treat, raise a skill, evolution preview at 3 sizes', async ({ page }) => {
  const errors = await open(page, '?screen=pets&pet=emberfox');
  await expect(page.getByTestId('roster-pet-buff')).toContainText('gold');
  await expect(page.getByTestId('roster-pet-attack')).toContainText('every 2.5 s');
  await expect(page.locator('[data-testid="roster-pet-evo"] .ro-evo-step')).toHaveCount(3);
  await expectClean(page, errors, 'pets');
  await page.getByTestId('roster-pet-activate').click();
  expect((await state(page)).pet).toBe('emberfox');
  const xp = (await state(page)).pets.emberfox.xp;
  await page.getByTestId('roster-pet-feed').click();
  const after = await state(page);
  expect(after.treats).toBe(6);
  expect(after.pets.emberfox.xp).toBe(xp + 150);
  await expect(page.getByTestId('roster-pet-skill-0')).toBeDisabled(); // 4 of 4 points spent at Lv 12
  await page.getByTestId('roster-pet-stormhawk').click();
  await page.getByTestId('roster-pet-skill-0').click();
  expect((await state(page)).pets.stormhawk.skills[0]).toBe(1);
  await expect(page.getByTestId('roster-pet-points')).toHaveText('1 / 1 points');
  await page.getByTestId('roster-pet-frostlynx').click();
  await expect(page.getByTestId('roster-pet-show')).toContainText('Find it');
  await expect(page.getByTestId('roster-pet-activate')).toHaveCount(0);
});

test('hero tree: tap a node by hit-test, learn its path, search, plan, pan, respec; labels never under 12 px', async ({ page }) => {
  const errors = await open(page, '?screen=tree');
  await expect(page.locator('.tn')).toHaveCount(199);
  await expectClean(page, errors, 'tree');
  const n0: number = (await state(page)).hero.talents.length;
  // Select a node two steps past the learned area via the card from the URL, then learn the whole path.
  await page.goto(`${base}&screen=tree&node=warband.s2`);
  await page.waitForSelector('html[data-roster-ready="1"]');
  await expect(page.getByTestId('roster-tree-card')).toContainText('Drill');
  await expect(page.getByTestId('roster-tree-learn')).toContainText('Learn path · 2 points');
  await page.getByTestId('roster-tree-learn').click();
  expect((await state(page)).hero.talents).toEqual(expect.arrayContaining(['warband.s1', 'warband.s2']));
  expect((await state(page)).hero.talents.length).toBe(n0 + 2);
  // A tap on a node's screen position selects it (the hit-test, not the DOM target).
  const box = (await page.getByTestId('tn-warband.s3').boundingBox())!;
  await page.getByTestId('roster-tree-view').click({ position: await page.getByTestId('roster-tree-view').evaluate((v, b) => { const r = v.getBoundingClientRect(); return { x: b.x + b.width / 2 - r.left, y: b.y + b.height / 2 - r.top }; }, box) });
  await expect(page.getByTestId('tn-warband.s3')).toHaveClass(/sel/);
  await expect(page.getByTestId('roster-tree-effect')).toContainText('ally damage');
  // Search.
  await page.getByTestId('roster-tree-search').fill('keystone');
  await expect(page.locator('.tn.hit')).toHaveCount(12);
  await page.getByTestId('roster-tree-search').fill('');
  // Plan.
  await page.getByTestId('roster-tree-preset-warden').click();
  await expect(page.getByTestId('roster-tree-plan')).toBeVisible();
  expect(await page.locator('.tn.plan').count()).toBeGreaterThan(0);
  await page.getByTestId('roster-tree-learnplan').click();
  await expect(page.getByTestId('roster-tree-points')).toContainText(' 0 free');
  // Pan: a drag moves the world transform.
  const t0 = await page.getByTestId('roster-tree-world').evaluate((w) => (w as HTMLElement).style.transform);
  const v = (await page.getByTestId('roster-tree-view').boundingBox())!;
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2);
  await page.mouse.down();
  await page.mouse.move(v.x + v.width / 2 + 60, v.y + v.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.getByTestId('roster-tree-world').evaluate((w) => (w as HTMLElement).style.transform)).not.toBe(t0);
  // Labels render at 12 px or more on screen whatever the zoom.
  for (const zoom of ['roster-tree-zoomout', 'roster-tree-zoomin']) {
    await page.getByTestId(zoom).click();
    const tiny = await page.locator('.tn-label').evaluateAll((ls) => ls.filter((l) => getComputedStyle(l).display !== 'none' && l.getBoundingClientRect().height > 0 && l.getBoundingClientRect().height < 12).length);
    expect(tiny).toBe(0);
  }
  // Respec: the first is free and leaves only the hub.
  await page.getByTestId('roster-tree-respec').click();
  await page.getByTestId('roster-tree-respec-yes').click();
  expect((await state(page)).hero.talents).toEqual(['hub']);
  expect(errors).toEqual([]);
});
