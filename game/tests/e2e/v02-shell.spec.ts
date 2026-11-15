/**
 * @v02 the v0.2 shell in the REAL app (INT-UI): the five-tab nav and its sub-tabs, the gear cluster + Hero tab, the roster
 * from Hero and the Climb party chips, the settings menu from the gear, the keys, the Atlas tab's chart + info cards, and the
 * Skyclock phase chip (shown only once the host clock answers). The screens' own behaviour is in their specs (gear-ui, roster,
 * settings-menu, atlas, chat, ranks, clans, pvp, raid); this spec proves the app wires each one.
 */
import { expect, gotoGame, openTab, PANELS, S, TABS, test, TID } from './fixture';
import { expectNoOverlaps } from './layout';

// The Skyclock test's second load: once the first load's prod service worker controls the page, /__time skips page.route and hits
// the preview (404, no chip) - flaky by how fast the worker claimed the page. Blocked, the route always answers.
test.use({ serviceWorkers: 'block' });

test('@v02 nav: five main tabs fit the width, every panel opens, sub-tab bars only where they belong, no overlaps', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  const bar = await page.locator('.tabs').evaluate((el) => ({ w: el.getBoundingClientRect().width, sw: el.scrollWidth, iw: innerWidth }));
  expect(bar.sw, 'the tab bar never scrolls sideways').toBeLessThanOrEqual(bar.w + 0.5);
  for (const t of TABS) {
    const b = (await page.getByTestId(TID.tab(t)).boundingBox())!;
    expect(b.width, `tab ${t} is a full target`).toBeGreaterThanOrEqual(44);
    expect(b.x + b.width).toBeLessThanOrEqual(bar.iw + 0.5);
  }
  for (const p of PANELS) {
    await openTab(page, p);
    await expect(page.locator('.subtabs.sub-climb')).toBeVisible({ visible: p === 'climb' || p === 'summit' });
    await expect(page.locator('.subtabs.sub-social')).toBeVisible({ visible: ['ranks', 'chat', 'clan', 'arena', 'raid'].includes(p) });
    await expectNoOverlaps(page, `panel ${p}`);
  }
  // order 93: no double-tap zoom inside scroll containers (html's manipulation does not cross them)
  expect(await page.locator('[data-testid="unit-list"] .row').first().evaluate((el) => getComputedStyle(el).touchAction)).toBe('pan-x pan-y');
  // Tap a main tab that is already showing: back to its first panel (Climb's upgrades).
  await openTab(page, 'summit');
  await page.getByTestId(TID.tab('climb')).click();
  await expect(page.getByTestId(TID.panel('climb'))).toBeVisible();
  // Badges only for something claimable: a new game has no Atlas pick and no unread chat.
  await expect(page.getByTestId(TID.tabBadge('atlas'))).toBeHidden();
  await expect(page.getByTestId(TID.tabBadge('social'))).toBeHidden();
});

test('@v02 gear: the top-right cluster opens its sheets; the Hero tab mounts the paper-doll and its Inventory', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  const cluster = page.getByTestId(TID.hudCluster);
  for (const id of ['gems', 'trophies', 'calendar']) await expect(cluster.getByTestId(`gx-hc-${id}`)).toBeVisible();
  await expect(cluster.getByTestId('gx-hc-skyhearts').or(page.getByTestId('gx-hc-skyhearts'))).toBeVisible();
  await expectNoOverlaps(page, 'cluster with the gear buttons');
  await page.getByTestId('gx-hc-gems').click();
  await expect(page.getByTestId('gx-sheet-gems')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('gx-sheet-gems')).toBeHidden();
  await openTab(page, 'hero');
  await expect(page.getByTestId('gx-hero-panel')).toBeVisible();
  await expect(page.getByTestId('hero-loading')).toHaveCount(0);
  await page.getByTestId('gx-open-inventory').click();
  await expect(page.getByTestId('gx-sheet-inventory')).toBeVisible();
  await expectNoOverlaps(page, 'inventory', '[data-testid="gx-sheet-inventory"]');
});

test('@v02 roster: Hero and the Climb party chips open the full-screen roster; it closes back to the fight', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  for (const sc of ['allies', 'pets', 'tree'] as const) {
    await openTab(page, 'hero');
    await page.getByTestId(TID.rosterOpen(sc)).click();
    await expect(page.getByTestId('roster')).toBeVisible();
    await expect(page.getByTestId(`roster-tab-${sc}`)).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('roster-close').click();
    await expect(page.getByTestId('roster')).toHaveCount(0);
  }
  const v = await S.view(page);
  await openTab(page, 'climb');
  const chip = page.getByTestId(TID.allyChip(0));
  await expect(chip, 'the first active ally').toBeVisible();
  await expect(chip).toHaveAttribute('aria-label', `Ally: ${v.allies[0].name}`);
  await chip.click();
  await expect(page.getByTestId('roster-tab-allies')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('roster')).toHaveCount(0);
  await expect(page.getByTestId('sm-root'), 'Esc closed the roster and did not open the settings menu').toHaveCount(0);
  await page.getByTestId('swap-allies').click();
  await expect(page.getByTestId('roster-tab-allies')).toHaveAttribute('aria-selected', 'true');
});

test('@v02 settings and keys: the gear opens the v0.2 menu; F = Battle Focus, Tab = next tab, Esc = menu', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  await page.getByTestId(TID.openSettings).click();
  await expect(page.getByTestId('sm-root')).toBeVisible();
  await page.getByTestId('sm-close').click();
  await expect(page.getByTestId('sm-root')).toBeHidden();
  await page.mouse.click(5, 5); // focus the page (no text field)
  await page.keyboard.press('KeyF');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.focus)).toBe('1');
  await page.keyboard.press('KeyF');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.focus ?? '')).toBe('');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId(TID.tab('atlas'))).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId(TID.tab('climb'))).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sm-root')).toBeVisible();
});

test('@v02 atlas tab: the chart opens from it; the Guard and Combo cards carry the view numbers', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  await openTab(page, 'atlas');
  await page.getByTestId(TID.atlasPanelOpen).click();
  await expect(page.getByTestId('atlas')).toBeVisible();
  await page.getByTestId('atlas-close').click();
  await expect(page.getByTestId('atlas')).toBeHidden();
  const v = await S.view(page);
  const card = page.getByTestId(TID.abilityCard);
  await page.getByTestId('guard-info').click();
  await expect(card).toBeVisible();
  await expect(card).toContainText(`±${v.guard.perfectMs} ms`);
  await page.keyboard.press('Escape');
  await page.getByTestId('combo-info').click();
  await expect(card).toContainText(`×${v.combo.cap.toFixed(2)}`);
  await page.keyboard.press('Escape');
  await page.getByTestId(TID.codexOpen).click();
  await expect(page.getByTestId(TID.codexSheet)).toBeVisible();
});

test('@v02 HUD: the Skyclock phase chip waits for the host clock, then names the phase', async ({ page }) => {
  await gotoGame(page, { rscale: 2 });
  await expect(page.getByTestId(TID.phaseChip), 'no host clock (preview): no phase claimed').toBeHidden();
  await page.route('**/__time', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ now: Date.UTC(2026, 10, 14, 12, 0, 0), tz: 'UTC' }) }));
  await gotoGame(page, { rscale: 2, query: 'clock=1' });
  await expect(page.getByTestId(TID.phaseChip)).toBeVisible();
  await expect(page.getByTestId(TID.phaseChip)).toHaveText(/^(Dawn|Day|Dusk|Night)$/);
  expect((await S.state(page)).sky.phase, 'engine.setSky ran with the host time').not.toBe('');
  await expectNoOverlaps(page, 'HUD with the phase chip');
});

test('@v02 pick card (Hunter 85): the floor-5 partner choice opens with two portraits and roles; Later keeps it on the Hero tab; a choice resolves it', async ({ page }) => {
  await gotoGame(page, { rscale: 2, query: 'pick=1' }); // without &pick=1 the test mode takes options[0] by itself
  await S.setFloor(page, 6);
  await expect.poll(async () => (await S.view(page)).pick?.id ?? null).toBe('partner');
  const card = page.getByTestId('pick-card');
  // D11: never mid-fight; the Hero tab (or the camp / floor-clear break) is the calm moment that offers it. The badge comes from the
  // same render that would have opened the card, so once it shows, the card had its chance
  await expect(page.getByTestId(TID.tabBadge('hero'))).toBeVisible();
  await expect(card, 'mid-fight: the card waits').toBeHidden();
  await openTab(page, 'hero');
  await expect(card).toBeVisible();
  const v = await S.view(page);
  expect(v.pick!.options).toHaveLength(2);
  for (const o of v.pick!.options) await expect(page.getByTestId(`pick-option-${o.id}`)).toContainText(o.role.toUpperCase());
  await expectNoOverlaps(page, 'pick card', '[data-testid="pick-card"]');
  await page.getByTestId('pick-later').click();
  await expect(card).toBeHidden();
  await expect(page.getByTestId(TID.tabBadge('hero')), 'a waiting choice: the Hero tab says so').toBeVisible();
  await page.getByTestId('pick-reopen').click();
  await expect(card).toBeVisible();
  const choice = v.pick!.options[1].id;
  await page.getByTestId(`pick-option-${choice}`).click();
  await expect.poll(async () => (await S.view(page)).pick).toBeNull();
  expect((await S.state(page)).roster.allies[choice as 'wren'].owned, 'the chosen partner joined').toBe(true);
  await expect(card).toBeHidden();
});
