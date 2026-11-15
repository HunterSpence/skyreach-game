/**
 * @polish (Hunter orders 107, 111, 112, 2026-11-14): the cloud-load notice leaves on its own, Space guards on the desktop game
 * (Enter taps), and a Soundtrack pick in Settings switches the music engine at once. chrome-1920 and iphone-402.
 */
import type { Page, Route } from '@playwright/test';
import { engine, expect, gotoGame, S, test, TID } from './fixture';

test.use({ serviceWorkers: 'block' }); // page.route must see /__save and the music files
test.beforeEach(({}, info) => { test.skip(!['chrome-1920', 'iphone-402'].includes(info.project.name), '@polish runs on chrome-1920 and iphone-402'); });

const SHOTS = 'C:/Users/Hunter/games/idle-climber-wt/scratch/polish';
const desktop = (name: string) => name.startsWith('chrome');

function makeSave(floor: number, play: number): string {
  const s = engine.newGame();
  s.classPending = false;
  engine.setFloor(s, floor);
  s.stats.playSeconds = play;
  return engine.exportSave(s);
}

/** cloud=1 also turns on the score/chat posts: the preview server has no host behind them. */
const allowHost = (allow: { url: RegExp; text?: RegExp }[]) => allow.push({ url: /./, text: /__score|__chat|__time|status of 40[49]/ });

test('107: "Cloud save loaded" is gone within 5 s and, on desktop, never covers the abilities or the Guard', async ({ page, allow }, info) => {
  allowHost(allow);
  await gotoGame(page, { query: 'class=breaker' });
  await S.setFloor(page, 4);
  await S.step(page, 120); // real progress: a newer cloud save asks
  const cloud = makeSave(25, 5000);
  await page.route('**/__save', (r: Route) => r.fulfill(r.request().method() === 'GET'
    ? { status: 200, json: { player: 'hunter', save: { code: cloud, playSeconds: 5000, savedAt: Date.now() } } }
    : { status: 200, json: { savedAt: Date.now() } }));
  await gotoGame(page, { query: 'cloud=1&class=breaker' });
  await page.getByTestId(TID.cloudUse).click();
  const notice = page.getByTestId(TID.notice);
  await expect(notice).toContainText('Cloud save loaded');
  const hits = await page.evaluate(() => {
    const n = document.querySelector('[data-testid="notice"]')!.getBoundingClientRect();
    return [...document.querySelectorAll('.ab, [data-testid="guard"]')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && n.left < r.right && r.left < n.right && n.top < r.bottom && r.top < n.bottom;
    }).map((e) => e.className);
  });
  expect(hits, 'the notice covers a control').toEqual([]);
  if (desktop(info.project.name)) await page.screenshot({ path: `${SHOTS}/${info.project.name}-cloud-notice.png` });
  await expect(notice).toBeHidden({ timeout: 5000 });
});

test('107: the toast path ("Loaded your cloud save" over a fresh game) is gone within 5 s too', async ({ page, allow }) => {
  allowHost(allow);
  const cloud = makeSave(25, 5000);
  await page.route('**/__save', (r: Route) => r.fulfill(r.request().method() === 'GET'
    ? { status: 200, json: { player: 'hunter', save: { code: cloud, playSeconds: 5000, savedAt: Date.now() } } }
    : { status: 200, json: { savedAt: Date.now() } }));
  await gotoGame(page, { query: 'cloud=1&class=breaker' });
  const toast = page.getByTestId(TID.toast);
  await expect(toast).toContainText('Loaded your cloud save');
  await expect(toast).toBeHidden({ timeout: 5000 });
});

test('111: Space guards, Enter taps; the Guard button shows its key on desktop', async ({ page }, info) => {
  await gotoGame(page, { query: 'class=breaker' });
  await page.waitForFunction(() => window.__sky?.guard !== undefined);
  const guards = async () => (await S.events(page)).filter((e) => e.t === 'guard').length;
  const g0 = await guards();
  await page.keyboard.press('Space');
  await expect.poll(guards, 'Space pressed Guard').toBeGreaterThan(g0);
  expect(await page.evaluate(() => scrollY), 'Space never scrolls').toBe(0);
  const t0 = (await S.state(page)).stats.taps;
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await S.state(page)).stats.taps, 'Enter tapped').toBeGreaterThan(t0);
  const key = page.getByTestId('guard-key');
  if (desktop(info.project.name)) {
    await expect(key).toHaveText('Space');
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-guard-key.png` });
  } else await expect(key).toBeHidden();
});

type Music = { musicStyle: string; musicFile: string | null; musicWant: string | null; audio: string };
const music = (page: Page): Promise<Music | null> => page.evaluate(() => (window as unknown as { __sky: { music(): Music | null } }).__sky.music());
/** The file the music engine is PLAYING (a decoded track started on the music bus), not just the one it wants. */
const playing = (page: Page) => async (): Promise<string> => (await music(page))?.musicFile ?? '';

test('112: a Soundtrack pick switches the music engine and survives a reload; Settings shows Space for Guard', async ({ page }, info) => {
  await gotoGame(page, { query: 'class=breaker&settings=1' });
  await expect(page.getByTestId('sm-root')).toBeVisible();
  await page.getByTestId('sm-nav-audio').click();
  expect((await music(page))?.musicStyle).toBe('hybrid');
  await page.getByTestId('sm-opt-style-metal').click(); // a pointer gesture: it also unlocks the audio (iOS)
  await expect.poll(async () => (await music(page))?.musicStyle).toBe('metal');
  await expect.poll(async () => (await music(page))?.musicWant ?? '', 'the wanted track is the metal file').toMatch(/^music\/metal\//);
  if (desktop(info.project.name)) {
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-settings-audio.png` });
    await page.getByTestId('sm-nav-controls').click();
    await expect(page.getByTestId('sm-key-guard-0')).toHaveText('Space');
    await expect(page.getByTestId('sm-key-guard-1')).toHaveText('C');
    await expect(page.getByTestId('sm-key-tap-0')).toHaveText('Enter');
    await expect(page.getByTestId('sm-key-tap-1')).toHaveText('A');
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-settings-controls.png` });
  }
  await page.reload();
  await page.waitForFunction(() => window.__sky !== undefined);
  expect((await music(page))?.musicStyle, 'the pick persists').toBe('metal');
});

test('112 (+Hunter: "I dont hear titles soundtrack changing"): on the title screen the PLAYING title theme swaps style', async ({ page }) => {
  await gotoGame(page, { query: 'class=breaker&title=1' });
  test.skip((await music(page))?.audio === 'none', 'no Web Audio in this browser build (the Windows WebKit): chrome-1920 plays it');
  await expect(page.getByTestId('title')).toBeVisible();
  await page.getByTestId('title').click({ position: { x: 20, y: 300 } }); // splash -> title; the gesture unlocks the audio
  await expect(page.getByTestId('title-settings')).toBeVisible();
  await expect.poll(playing(page), { timeout: 15_000 }).toMatch(/^music\/hybrid\/music-title\./);
  await page.getByTestId('title-settings').click();
  await page.getByTestId('sm-nav-audio').click();
  await page.getByTestId('sm-opt-style-synth').click();
  await expect.poll(playing(page), { timeout: 5000, message: 'synth title theme playing' }).toMatch(/^music\/synth\/music-title\./);
});

test('112: in the fight the PLAYING band theme swaps style too', async ({ page }) => {
  await gotoGame(page, { query: 'class=breaker' });
  test.skip((await music(page))?.audio === 'none', 'no Web Audio in this browser build (the Windows WebKit): chrome-1920 plays it');
  await page.getByTestId(TID.tapArea).click(); // the first tap: the climb's band theme, and the audio unlocks
  await expect.poll(playing(page), { timeout: 15_000 }).toMatch(/^music\/hybrid\/music-(?!title)/);
  await page.keyboard.press('Escape'); // Menu / close: opens Settings
  await page.getByTestId('sm-nav-audio').click();
  await page.getByTestId('sm-opt-style-classic').click();
  await expect.poll(playing(page), { timeout: 5000, message: 'classic band theme playing' }).toMatch(/^music\/classic\/music-(?!title)/);
});

test('126: a newer build on the host shows the update banner; tapping it saves and reloads', async ({ page }, info) => {
  await page.route('**/version.json', (r) => r.fulfill({ status: 200, json: { sha: 'newer00', date: '2026-11-14' } }));
  await gotoGame(page, { query: 'class=breaker&update=1' });
  const banner = page.getByTestId('update-banner');
  await expect(banner).toHaveText(desktop(info.project.name) ? 'Update ready \u2014 click to refresh' : 'Update ready \u2014 tap to refresh');
  const hidden = await page.evaluate(() => {
    const n = document.querySelector('[data-testid="update-banner"]')!.getBoundingClientRect();
    // what the player sees: buttons and leaf text (not the full-width row boxes around them)
    return [...document.querySelectorAll('.hud-top *')].filter((e) => e.tagName === 'BUTTON' || (e.childElementCount === 0 && !!e.textContent?.trim())).filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && n.left < r.right && r.left < n.right && n.top < r.bottom && r.top < n.bottom;
    }).map((e) => e.getAttribute('data-testid') ?? e.className);
  });
  expect(hidden, 'the banner covers a HUD control').toEqual([]);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-update-banner.png` });
  await page.evaluate(() => { (window as unknown as { __old?: number }).__old = 1; });
  await banner.click();
  await page.waitForFunction(() => window.__sky !== undefined && !(window as unknown as { __old?: number }).__old);
  await expect(page.getByTestId('update-banner'), 'still newer after the reload: shown again').toBeVisible();
});

test('126: the same build never shows the banner', async ({ page }) => {
  let asked = 0;
  await page.route('**/version.json', async (r) => { asked++; const res = await r.fetch(); return r.fulfill({ response: res }); }); // the build's own file
  await gotoGame(page, { query: 'class=breaker&update=1' });
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  await expect(page.getByTestId('update-banner')).toHaveCount(0);
});
