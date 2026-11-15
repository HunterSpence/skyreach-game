/**
 * @save: the player's progress is hard to lose. Two tabs (B), import confirm + undo (C), unreadable saves (D) with the Backups
 * screen (E), the cloud client against a routed /__save (A) and the offline clock (F). iphone-402 and iphone-375 only;
 * each new sheet is screenshotted at 375x667 into artifacts/save/.
 */
import type { Page, Route, TestInfo } from '@playwright/test';
import { fnv1a32 } from '../../src/core/codec';
import {
  artifact, engine, expect, fireResume, gotoGame, noStamp, openTab, S, settled, setVisibility, test, TID, waitForHook,
} from './fixture';
import type { GameState } from './fixture';

// The PROD service worker would take over /__save requests after the first load and bypass page.route (Playwright docs).
test.use({ serviceWorkers: 'block' });
test.beforeEach(({}, info) => { test.skip(!['iphone-402', 'iphone-375'].includes(info.project.name), '@save runs on iphone-402 and iphone-375'); });

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  if (info.project.name !== 'iphone-375') return;
  await settled(page);
  await page.screenshot({ path: artifact(info, 'save', `${name}.png`) });
}

/** playSeconds of the save the slot pointer names, decoded by the same core the app ships. */
async function storedPlay(p: Page): Promise<number> {
  const code = await p.evaluate(() => localStorage.getItem(`skyreach.slot.${localStorage.getItem('skyreach.slot.ptr') === 'b' ? 'b' : 'a'}`));
  const r = engine.importSave(code ?? '');
  if (!r.ok) throw new Error(`stored save unreadable: ${r.error}`);
  return r.state.stats.playSeconds;
}

function makeSave(floor: number, play: number): { code: string; state: GameState } {
  const s = engine.newGame();
  s.classPending = false;
  engine.setFloor(s, floor);
  s.stats.playSeconds = play;
  return { code: engine.exportSave(s), state: s };
}

/** A save from a newer build: a valid checksum around a key this version rejects (red team: bothcorrupt.mts). */
function newerBuild(s: GameState): string {
  const b = JSON.parse(atob(engine.exportSave(s).split(':')[1])) as Record<string, unknown>;
  b.futureField = 1;
  const nb = btoa(JSON.stringify(b));
  return `SKY1:${nb}:${fnv1a32(nb)}`;
}

const rowsOf = (page: Page, kind: string) => page.locator(`[data-testid="${TID.backupRow}"][data-kind="${kind}"]`);

// ---------- B ----------
test('@save B two tabs: the older tab goes passive and never overwrites the newer save', async ({ page, context }, info) => {
  await gotoGame(page, { rscale: 2 });
  await S.step(page, 100);
  const newer = await context.newPage();
  await gotoGame(newer, { rscale: 2 });
  await expect(page.getByTestId(TID.tabPassive), 'the older tab stops at once').toBeVisible();
  await expect(newer.getByTestId(TID.tabPassive)).toBeHidden();

  await S.step(newer, 300);
  expect(await storedPlay(newer)).toBeCloseTo(400, 0);
  await S.step(page, 5); // the old tab still runs: a step saves, and so does hiding it
  await setVisibility(page, 'hidden');
  await setVisibility(page, 'visible');
  expect(await storedPlay(newer), 'the newer tab’s progress survives the old tab').toBeCloseTo(400, 0);
  await shot(page, info, 'passive');

  await Promise.all([page.waitForEvent('load'), page.getByTestId(TID.tabPlayHere).click()]); // reload: now the newest
  await waitForHook(page);
  await expect(newer.getByTestId(TID.tabPassive)).toBeVisible();
  expect((await S.state(page)).stats.playSeconds).toBeCloseTo(400, 0);
  await newer.close();
});

// ---------- C + E ----------
test('@save C import asks first; Replace keeps an undo copy; Undo restores; Backups lists it', async ({ page }, info) => {
  await gotoGame(page, { rscale: 2 });
  await S.setFloor(page, 20);
  await S.step(page, 120); // two minutes played: something to lose
  const before = await S.state(page);
  const inc = makeSave(3, 40);

  await openTab(page, 'menu');
  await page.getByTestId(TID.saveImportInput).fill(inc.code);
  await page.getByTestId(TID.saveImport).click();
  const sheet = page.getByTestId(TID.importConfirm);
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Replace your progress?');
  await expect(sheet).toContainText(String(before.floor));
  expect(noStamp(await S.state(page)), 'nothing changes before the confirm').toEqual(noStamp(before));
  await shot(page, info, 'import-confirm');

  await page.getByTestId(TID.importCancel).click();
  await expect(sheet).toBeHidden();
  expect(noStamp(await S.state(page)), 'Cancel changes nothing').toEqual(noStamp(before));

  await page.getByTestId(TID.saveImport).click();
  await page.getByTestId(TID.importReplace).click();
  await expect(page.getByTestId(TID.saveImportStatus)).toContainText('Loaded');
  expect((await S.state(page)).floor).toBe(3);
  await expect(page.getByTestId(TID.notice)).toBeVisible();
  await expect(page.getByTestId(TID.noticeAction)).toHaveText('Undo');
  await shot(page, info, 'undo-notice');

  await page.getByTestId(TID.noticeAction).click();
  await expect.poll(async () => noStamp(await S.state(page)), 'Undo brings the old progress back').toEqual(noStamp(before));
  expect(await storedPlay(page), 'and it is the stored save').toBeCloseTo(before.stats.playSeconds, 3);

  await page.getByTestId(TID.backupsOpen).click();
  await expect(page.getByTestId(TID.backupsSheet)).toBeVisible();
  await expect(rowsOf(page, 'undo'), 'the replaced (imported) save is the undo copy now').toContainText('Floor 3');
  await expect(rowsOf(page, 'slot')).toHaveCount(2);
  await shot(page, info, 'backups');
  await rowsOf(page, 'undo').getByTestId(TID.backupRestore).click(); // Restore goes through the same confirm
  await expect(sheet).toBeVisible();
  await page.getByTestId(TID.importCancel).click();
  expect(noStamp(await S.state(page))).toEqual(noStamp(before));
});

// ---------- D + E ----------
test('@save D both slots unreadable: a notice, both kept and listed in Backups, nothing destroyed over two reloads', async ({ page }, info) => {
  await gotoGame(page, { rscale: 2 });
  const s0 = await S.state(page);
  s0.stats.playSeconds = 900;
  const newer = newerBuild(s0);
  const junk = 'SKY1:not-a-save:00000000';
  await page.addInitScript(([a, b]) => { // once, before the app boots (the old page's pagehide save has run by then)
    if (sessionStorage.getItem('planted')) return;
    sessionStorage.setItem('planted', '1');
    localStorage.setItem('skyreach.slot.a', a);
    localStorage.setItem('skyreach.slot.b', b);
  }, [newer, junk]);
  await page.reload();
  await waitForHook(page);

  await expect(page.getByTestId(TID.notice)).toContainText('couldn’t be read');
  expect((await S.state(page)).stats.playSeconds, 'a new game').toBeLessThan(5);
  await shot(page, info, 'corrupt-notice');
  await page.getByTestId(TID.noticeAction).click(); // "Backups"
  await expect(page.getByTestId(TID.backupsSheet)).toBeVisible();
  const rows = rowsOf(page, 'corrupt');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Can’t be read by this version');
  await expect(rows.first().getByTestId(TID.backupRestore)).toBeDisabled();
  await shot(page, info, 'backups-corrupt');

  for (let i = 0; i < 2; i++) { await page.reload(); await waitForHook(page); }
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('skyreach.corrupt.')).map((k) => localStorage.getItem(k)).sort());
  expect(kept, 'the unreadable data is still there, once each').toEqual([newer, junk].sort());
  await expect(page.getByTestId(TID.notice), 'the notice is one-time').toBeHidden();
});

// ---------- A (routed: no real host is ever contacted) ----------
type Put = { code: string; playSeconds: number; force?: boolean };
async function cloudRoute(page: Page, get: () => unknown, put: (b: Put) => { status: number; json: unknown }) {
  const seen = { gets: 0, puts: [] as Put[] };
  await page.route('**/__save', (r: Route) => {
    if (r.request().method() === 'GET') { seen.gets++; return r.fulfill({ status: 200, json: get() }); }
    const b = r.request().postDataJSON() as Put;
    seen.puts.push(b);
    const res = put(b);
    return r.fulfill({ status: res.status, json: res.json });
  });
  return seen;
}
/** The browser's own line for a 4xx fetch (not ours): allowed for /__save only. */
const allowCloudStatus = (allow: { url: RegExp; text?: RegExp }[]) => allow.push({ url: /./, text: /__save|status of 40[49]/ });

test('@save A(i) a 404 from /__save means cloud off, silently', async ({ page, allow }) => {
  allowCloudStatus(allow);
  let hits = 0;
  await page.route('**/__save', (r) => { hits++; return r.fulfill({ status: 404, body: 'not found' }); });
  await gotoGame(page, { query: 'cloud=1' });
  await expect.poll(() => hits).toBe(1);
  await openTab(page, 'menu');
  await expect(page.getByTestId(TID.cloudStatus)).toHaveText('Cloud save: off');
  await S.step(page, 40);
  await expect(page.getByTestId(TID.errorLog)).toHaveText('No errors logged');
  expect(hits, 'no uploads once off').toBe(1);
});

test('@save A(ii) a newer cloud save loads silently over a fresh game', async ({ page }) => {
  const cloud = makeSave(25, 5000);
  const seen = await cloudRoute(page, () => ({ player: 'hunter', save: { code: cloud.code, playSeconds: 5000, savedAt: Date.now() - 60_000 } }),
    () => ({ status: 200, json: { savedAt: Date.now() } }));
  await gotoGame(page, { query: 'cloud=1' });
  await expect.poll(async () => (await S.state(page)).stats.playSeconds).toBe(5000);
  expect((await S.state(page)).floor).toBe(25);
  await expect(page.getByTestId(TID.cloudConflict)).toBeHidden();
  expect(seen.puts.every((p) => !p.force), 'never a forced upload').toBe(true);
  await gotoGame(page); // no cloud param: the local save now holds it
  expect((await S.state(page)).floor).toBe(25);
});

test('@save A(iii) a newer cloud save over real progress asks; Use cloud loads it; Keep this device uploads with force', async ({ page }, info) => {
  await gotoGame(page, { rscale: 2 });
  await S.setFloor(page, 4);
  await S.step(page, 120);
  let cloud = makeSave(25, 5000);
  const seen = await cloudRoute(page, () => ({ player: 'hunter', save: { code: cloud.code, playSeconds: cloud.state.stats.playSeconds, savedAt: Date.now() } }),
    () => ({ status: 200, json: { savedAt: Date.now() } }));
  await gotoGame(page, { query: 'cloud=1', rscale: 2 });
  const sheet = page.getByTestId(TID.cloudConflict);
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Newer progress in the cloud');
  await shot(page, info, 'cloud-conflict');
  expect(seen.puts, 'nothing is uploaded while the player decides').toEqual([]);
  await page.getByTestId(TID.cloudUse).click();
  await expect.poll(async () => (await S.state(page)).floor).toBe(25);
  expect((await S.state(page)).stats.playSeconds).toBe(5000);

  cloud = makeSave(30, 9000); // the other device moved on again
  await gotoGame(page, { query: 'cloud=1', rscale: 2 });
  await expect(sheet).toBeVisible();
  await page.getByTestId(TID.cloudKeep).click();
  await expect.poll(() => seen.puts.filter((p) => p.force === true).length).toBe(1);
  expect(seen.puts.find((p) => p.force)!.playSeconds).toBe(5000);
  expect((await S.state(page)).floor, 'this device kept its progress').toBe(25);
  await openTab(page, 'menu');
  await expect(page.getByTestId(TID.cloudStatus)).toContainText('on as hunter');
});

test('@save A(iv) a 409 on upload shows the newer-cloud sheet', async ({ page, allow }) => {
  allowCloudStatus(allow);
  const newer = makeSave(30, 9000);
  let held: unknown = null;
  const seen = await cloudRoute(page, () => ({ player: 'hunter', save: held }), () => {
    held = { code: newer.code, playSeconds: 9000, savedAt: Date.now() };
    return { status: 409, json: { playSeconds: 9000, savedAt: Date.now() } };
  });
  await gotoGame(page, { query: 'cloud=1' });
  await openTab(page, 'menu');
  await expect(page.getByTestId(TID.cloudStatus)).toHaveText('Cloud save: on as hunter');
  await S.setFloor(page, 4);
  await S.step(page, 120); // saves, so it uploads; the cloud answers 409
  await expect(page.getByTestId(TID.cloudConflict)).toBeVisible();
  expect(seen.puts.length).toBe(1);
  expect(seen.gets).toBe(2);
});

// ---------- F ----------
test('@save F the clock moved back then forward never pays the same offline window twice', async ({ page }) => {
  await gotoGame(page, { clock: true });
  const t0 = await page.evaluate(() => Date.now());
  const offline = async () => (await S.events(page)).filter((e) => e.t === 'offline').length;
  const at = async (t: number) => { await page.clock.setSystemTime(t); await fireResume(page); };
  await at(t0 + 13 * 3600_000);
  await expect.poll(offline, 'the first jump pays').toBe(1);
  const gold = (await S.state(page)).gold;
  await at(t0 + 60_000); // back
  await at(t0 + 13 * 3600_000); // forward over the window that was just paid
  await at(t0 + 120_000);
  await at(t0 + 13 * 3600_000);
  expect(await offline(), 'no second payment').toBe(1);
  expect((await S.state(page)).gold).toBe(gold);
});
