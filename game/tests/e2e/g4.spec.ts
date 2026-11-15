/** G4.1-G4.9 (gates file). Each title carries its family tag; scripts/planted-fault.ts greps `@g4.N` per FAULT_SEAMS entry. */
import {
  clone, engine, expect, expectClose, gotoGame, noStamp, openTab, S, tapBattle, tapUntil, test, TID, waitForHook,
  type GameEvent, type GameState,
} from './fixture';
import { checkLayout } from './layout';

const hits = (ev: GameEvent[]) => ev.filter((e): e is Extract<GameEvent, { t: 'hit' }> => e.t === 'hit' && e.src === 'tap');
const sumGold = (ev: GameEvent[]) =>
  ev.reduce((a, e) => (e.t === 'gold' && (e.src === 'kill' || e.src === 'lucky') ? a + e.amount : a), 0);
const spend = (s: GameState) => ({ gold: s.gold, climberLevel: s.climberLevel, crew: s.crew });

test('G4.1 boots with zero console errors and zero page errors @g4.1', async ({ page }) => {
  await gotoGame(page);
  await expect(page.getByTestId(TID.battle)).toBeVisible();
  await expect(page.getByTestId(TID.bottomPanel)).toBeVisible();
  await page.waitForLoadState('networkidle'); // late loads (manifest, service worker) must be quiet too; the fixture asserts at teardown
  expect((await S.view(page)).floor).toBe(1);
});

test('G4.2 tapping the battle area damages the enemy; kills raise gold @g4.2', async ({ page }) => {
  await gotoGame(page);
  await expect(page.getByTestId(TID.gold)).toBeVisible();
  const v0 = await S.view(page);
  const s0 = await S.state(page);
  await tapBattle(page);
  const s1 = await S.state(page);
  const h = hits(await S.events(page));
  expect(h, 'exactly one tap hit event').toHaveLength(1);
  expect(h[0].amount).toBeGreaterThan(0);
  // view.tapDamage has no combo or crit (api.ts); the tap itself is the combo's first step, x(1 + (cap - 1) / comboTaps).
  if (!h[0].crit) expectClose(h[0].amount, v0.tapDamage * (await S.view(page)).combo.mult, 'tap damage = view.tapDamage x the combo after the tap');
  expect(s1.stats.taps).toBe(s0.stats.taps + 1);
  expectClose(s0.enemyHp - s1.enemyHp, h[0].amount, 'HP lost equals the hit');

  const mark = (await S.events(page)).length;
  const after = await tapUntil(page, (s) => s.stats.kills > s1.stats.kills);
  const fresh = (await S.events(page)).slice(mark);
  expect(fresh.some((e) => e.t === 'kill')).toBe(true);
  expect(after.gold).toBeGreaterThan(s1.gold);
  expectClose(after.gold - s1.gold, sumGold(fresh), 'gold gained equals the kill gold events');
});

test('G4.3 buying a level spends gold and raises tap damage or DPS @g4.3', async ({ page }) => {
  await gotoGame(page);
  await page.getByTestId(TID.tab('climb')).click();
  await expect(page.getByTestId(TID.buy('climber')), 'cannot buy with no gold').toBeDisabled();
  await page.getByTestId(TID.buyMode(1)).click();
  await S.grant(page, await costOf(page, ['climber', 'brann'])); // costs come from the view, never hard-coded (balance.ts moves)
  for (const u of ['climber', 'brann'] as const) {
    const pre = await S.state(page);
    const v0 = await S.view(page);
    const btn = page.getByTestId(TID.buy(u));
    await expect(btn).toBeEnabled();
    await btn.click();
    await expect.poll(async () => (await S.state(page)).gold, { message: `${u}: gold spent` }).toBeLessThan(pre.gold);
    const post = await S.state(page);
    const v1 = await S.view(page);
    const exp = clone(pre);
    engine.buy(exp, u);
    expectClose(spend(post), spend(exp), `${u}: state after buy`);
    expect(u === 'climber' ? v1.tapDamage : v1.crewDps).toBeGreaterThan(u === 'climber' ? v0.tapDamage : v0.crewDps);
    expectClose({ t: v1.tapDamage, c: v1.crewDps }, { t: engine.view(exp).tapDamage, c: engine.view(exp).crewDps }, `${u}: view after buy`);
  }
});

test('G4.4 a Guardian fail drops back one floor and pays Embers @g4.4', async ({ page }) => {
  await gotoGame(page);
  await S.setFloor(page, 50); // Guardians are soft before floor 20; 50 is a Keeper floor
  const pre = await S.state(page);
  expect(pre.floor).toBe(50);
  expect(pre.guardianTimeLeft).toBeGreaterThan(0);
  await S.forceGuardianFail(page);
  const post = await S.state(page);
  const exp = clone(pre);
  engine.failGuardian(exp);
  expect(post.floor).toBe(49);
  expect(post.farming).toBe(true);
  expect(post.embers).toBeGreaterThan(pre.embers);
  expect(post.embers).toBe(exp.embers);
  expect(post.stats.guardianFails).toBe(pre.stats.guardianFails + 1);
  expect((await S.events(page)).some((e) => e.t === 'guardianFail' && e.embers > 0)).toBe(true);
  await expect(page.getByTestId(TID.fight)).toBeVisible();
  await expect(page.getByTestId(TID.coach)).toBeVisible();

  const retry = clone(post);
  engine.challenge(retry);
  await page.getByTestId(TID.fight).click();
  await expect.poll(async () => (await S.state(page)).farming).toBe(false);
  expect((await S.state(page)).floor).toBe(retry.floor);
  await expect(page.getByTestId(TID.fight)).toBeHidden();
});

// v0.2 (slice-atlas): the 3-card Boon offer is gone; a Guardian kill pays a Sky Atlas pick. INT-UI + INT-CORE merged ports: the core
// facts (one atlasPoint, no Boon offer, the Boons the path grants) and the pick made through the real UI (badge, tab, chart, Ride).
test('G4.5 a Guardian kill earns a Sky Atlas pick (v0.2 replaced the 3-option Boon offer); the Atlas tab opens the chart and riding a current applies that node @g4.5', async ({ page }) => {
  await gotoGame(page);
  await S.setFloor(page, 5); // the first Guardian
  await S.grant(page, 1e7);
  await page.getByTestId(TID.buyMode('max')).click();
  await page.getByTestId(TID.buy('climber')).click();
  await expect.poll(async () => (await S.state(page)).climberLevel).toBeGreaterThan(10);
  const killed = await tapUntil(page, (s) => s.atlas.points >= 1, 40);
  expect(killed.atlas.points, 'one pick per Guardian beaten').toBe(1);
  expect(killed.boonOffer, 'the engine never offers Boons any more').toBeNull();
  const evs = await S.events(page);
  expect(evs.some((e) => e.t === 'guardianKill' && e.floor === 5)).toBe(true);
  expect(evs.filter((e) => e.t === 'atlasPoint')).toEqual([{ t: 'atlasPoint', floor: 5, points: 1 }]);
  await expect(page.getByTestId(TID.tabBadge('atlas')), 'the Atlas tab says a pick waits').toBeVisible();

  await openTab(page, 'atlas');
  await page.getByTestId(TID.atlasPanelOpen).click();
  await expect(page.getByTestId('atlas')).toBeVisible();
  const reach = (await S.view(page)).atlas.nodes.filter((n) => n.state === 'reachable');
  expect(reach.length, 'more than one way to go').toBeGreaterThan(1);
  const id = reach[1].id;
  const exp = clone(await S.state(page));
  engine.pickAtlas(exp, id);
  await page.getByTestId(`atlas-node-${id}`).locator('.sk-isle').click(); // the island is the target (atlas.spec does the same)
  await page.getByTestId('atlas-take').click();
  await expect.poll(async () => (await S.state(page)).atlas.path).toEqual([id]);
  const post = await S.state(page);
  expect(post.atlas.points).toBe(0);
  expect(post.boons, 'the Boons the path grants apply').toEqual(exp.boons);
  const [v, ev] = [await S.view(page), engine.view(exp)];
  expect(v.atlas.nodes.find((n) => n.id === id)!.state).toBe('taken');
  expectClose({ t: v.tapDamage, c: v.crewDps, k: v.critChance }, { t: ev.tapDamage, c: ev.crewDps, k: ev.critChance }, 'view after the pick');
});

test('G4.6 Reforge at floor >= 20 resets the climb and keeps Sparks and best floor @g4.6', async ({ page }) => {
  await gotoGame(page);
  await S.grant(page, await costOf(page, ['climber', 'brann']));
  await page.getByTestId(TID.buy('climber')).click();
  await page.getByTestId(TID.buy('brann')).click();
  await expect.poll(async () => (await S.state(page)).climberLevel).toBe(1);
  await openTab(page, 'summit');
  await expect(page.getByTestId(TID.reforgePreview), 'the Reforge card waits for floor 15 (Hunter order 104)').toBeHidden();
  await S.setFloor(page, 16);
  await expect(page.getByTestId(TID.reforgePreview)).toBeVisible();
  await expect(page.getByTestId(TID.reforge), 'locked below floor 20').toBeDisabled();
  await S.setFloor(page, 27);
  await expect(page.getByTestId(TID.reforge)).toBeEnabled();

  const pre = await S.state(page);
  expect(pre.sparks).toBe(0);
  expect(pre.gold).toBeGreaterThan(0);
  await page.getByTestId(TID.reforge).click();
  await expect(page.getByTestId(TID.reforgeConfirm), 'second tap required').toBeVisible();
  expect((await S.state(page)).floor, 'nothing happens on the first tap').toBe(27);
  await page.getByTestId(TID.reforgeConfirm).click();
  await expect.poll(async () => (await S.state(page)).sparks).toBeGreaterThan(0);

  const post = await S.state(page);
  const exp = clone(pre);
  engine.reforge(exp);
  const keep = (s: GameState) => ({
    floor: s.floor, gold: s.gold, climberLevel: s.climberLevel, crew: s.crew, boons: s.boons, farming: s.farming,
    sparks: s.sparks, embers: s.embers, bestFloor: s.bestFloor, climbBestFloor: s.climbBestFloor, milestones: s.milestones, summit: s.summit,
  });
  expectClose(keep(post), keep(exp), 'state after Reforge');
  expect(post.sparks).toBe(pre.sparks + engine.sparksFor(pre));
  expect(post.bestFloor).toBe(27);
  expect(post.floor).toBeLessThan(27);
  expect(post.gold).toBe(0);
  expect(post.climberLevel).toBe(0);
  await expect(page.getByTestId(TID.reforgeConfirm)).toBeHidden();
});

test('G4.7 reload restores the same state; export then import round-trips @g4.7', async ({ page }) => {
  await gotoGame(page);
  await S.setFloor(page, 12);
  await S.grant(page, 5000);
  await page.getByTestId(TID.buy('brann')).click(); // a real buy: every buy saves
  await expect.poll(async () => (await S.state(page)).crew.brann).toBe(2);
  const pre = await S.state(page);

  await page.reload();
  await waitForHook(page);
  expect(noStamp(await S.state(page)), 'state after reload').toEqual(noStamp(pre));

  await openTab(page, 'menu');
  await page.getByTestId(TID.saveExport).click();
  const code = await page.getByTestId(TID.saveCode).inputValue();
  expect(code.startsWith('SKY1:')).toBe(true);
  const imported = engine.importSave(code);
  expect(imported.ok, 'the export decodes in the core').toBe(true);
  if (!imported.ok) return;
  expect(noStamp(imported.state)).toEqual(noStamp(await S.state(page)));

  await S.grant(page, 777); // diverge, then import the old code
  await page.getByTestId(TID.saveImportInput).fill(code);
  await page.getByTestId(TID.saveImport).click();
  await expect(page.getByTestId(TID.saveImportStatus)).toContainText('Loaded');
  await expect.poll(async () => noStamp(await S.state(page))).toEqual(noStamp(imported.state));

  await page.getByTestId(TID.saveImportInput).fill('SKY1:not-a-save:00000000');
  await page.getByTestId(TID.saveImport).click();
  await expect(page.getByTestId(TID.saveImportStatus)).not.toContainText('Loaded');
  await expect(page.getByTestId(TID.saveImportStatus)).not.toBeEmpty();
  expect(noStamp(await S.state(page)), 'a rejected import leaves the state alone').toEqual(noStamp(imported.state));
});

test('G4.8 advance(3600) then a resume shows the Welcome-back screen with gold > 0 @g4.8', async ({ page }) => {
  await gotoGame(page);
  const pre = await S.state(page);
  const res = await S.advance(page, 3600);
  expect(res, 'an hour away is past OFFLINE_MIN_SECONDS').not.toBeNull();
  expect(res!.gold).toBeGreaterThan(0);
  expect(res!.awaySeconds).toBeGreaterThanOrEqual(3600);
  expect(res!.awaySeconds).toBeLessThan(3600 + 30);
  expectClose(res, engine.offlineEarnings(pre, res!.awaySeconds), 'offline result vs the core');
  expectClose((await S.state(page)).gold, pre.gold + res!.gold, 'gold paid');
  await expect(page.getByTestId(TID.welcome)).toBeVisible();
  await expect(page.getByTestId(TID.welcomeGold)).toBeVisible();
  await page.getByTestId(TID.welcomeDismiss).click();
  await expect(page.getByTestId(TID.welcome)).toBeHidden();
});

test('G4.9 nothing overflows horizontally, the list scrolls inside its panel, every tab renders @g4.9', async ({ page }, info) => {
  await gotoGame(page);
  await checkLayout(page, info, 'plain');
});

/** Gold that covers one x1 level of each unit, read from the live view (+10% margin), so balance changes never break the spec. */
async function costOf(page: import('@playwright/test').Page, ids: string[]): Promise<number> {
  const v = await S.view(page);
  const need = ids.reduce((sum, id) => sum + (v.units.find((u) => u.id === id)?.cost ?? 0), 0);
  return Math.ceil(need * 1.1);
}
