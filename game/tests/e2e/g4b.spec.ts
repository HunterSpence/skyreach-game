/**
 * G4b (gates file). Four viewports are the config projects (G4b.1); every G4 spec runs on all of them.
 *
 * DESIGN DECISIONS FROM THE @probe RUN (WebKit 2370 on Windows, Playwright 1.64.1, 2026-11-13). No fallback was needed:
 * - page.clock works. After install the clock keeps running in real time; pauseAt freezes it at an exact instant; runFor(2000) on the
 *   16 ms grid delivers exactly 125 frames and lands on the last one; fastForward('02:00:00') moves Date.now AND performance.now by
 *   exactly 7.2e6 ms and delivers ONE rAF whose timestamp jumped by the whole gap (the lid-closed case); setSystemTime moves Date.now
 *   backward. So G4.4 and G4.8 are re-run through the REAL timer / REAL resume path, not through hook stepping.
 * - WebGL2 and WEBGL_lose_context exist. The restore flag is set only after the webglcontextlost listener returns, so restoreContext()
 *   must wait one task after the lost event (G4b.9 does).
 * - navigator.serviceWorker exists on localhost and a worker reaches `activated`, but `ready` resolves while it is still `activating`:
 *   G4b.7 waits for the state itself. No Chromium project is needed.
 * - mouse.wheel is unsupported in mobile WebKit: list scrolling is set programmatically (layout.ts).
 * - No AudioContext and maxTouchPoints = 0: music is never attempted (G8.2 amendment) and taps use locator.tap().
 * Clock rule for these specs: boot paused (`paused=1`) when the state must not drift, and call page.clock.resume() after a
 * fastForward when the DOM must re-render (a frozen clock also freezes the app's own render timers).
 */
import { FAULT_SEAMS } from '../../src/core/api';
import { readdirSync, readFileSync } from 'node:fs';
import {
  CLOCK_BASE, clone, engine, expect, expectClose, fireResume, freezeClock, gotoGame, openTab, S, setVisibility, tapBattle, TABS, test,
  TID, twoFrames, waitForHook, type GameEvent, type GameState, type UnitId, PANELS } from './fixture';
import { checkLayout, SAFE_INSETS } from './layout';

const offline = (ev: GameEvent[]) => ev.filter((e): e is Extract<GameEvent, { t: 'offline' }> => e.t === 'offline');

/** A mid-game state through the real UI: floor 30, every unit on the Climb list (v0.3: the Climber + the active allies) bought
 *  as far as gold allows. */
async function midGame(page: import('@playwright/test').Page) {
  await S.setFloor(page, 30);
  await page.getByTestId(TID.tab('climb')).click();
  await page.getByTestId(TID.buyMode('max')).click();
  for (const u of (await S.view(page)).units.filter((x) => x.unlocked).map((x) => x.id) as UnitId[]) {
    await S.grant(page, 1e12);
    const before = await S.state(page);
    await expect(page.getByTestId(TID.buy(u))).toBeEnabled();
    await page.getByTestId(TID.buy(u)).click();
    await expect.poll(async () => (await S.state(page)).gold).toBeLessThan(before.gold + 1e12);
  }
}

test('G4b.1 the project viewport is really applied (4th viewport: 402x681 Safari tab) @g4b.1', async ({ page }, info) => {
  await gotoGame(page);
  const vp = info.project.use.viewport!;
  const dims = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  expect(dims).toEqual({ w: vp.width, h: vp.height });
  if (info.project.name === 'safari-402') expect(dims).toEqual({ w: 402, h: 681 });
});

test('G4b.2 real Guardian timer: fastForward past it drops to floor 49 and pays Embers @g4b.2', async ({ page }) => {
  await gotoGame(page, { clock: true, paused: false });
  await S.setFloor(page, 50);
  const pre = await S.state(page);
  expect(pre.guardianTimeLeft).toBeGreaterThan(0);
  const exp = clone(pre);
  engine.failGuardian(exp);
  await page.clock.fastForward(35_000); // < 60 s: the replay path; the 30 s timer runs out inside it
  await expect.poll(async () => (await S.state(page)).floor).toBe(49);
  const post = await S.state(page);
  expect(post.farming).toBe(true);
  expect(post.embers).toBeGreaterThan(0);
  expect(post.embers).toBe(exp.embers);
  expect(post.stats.guardianFails).toBe(pre.stats.guardianFails + 1);
  expect((await S.events(page)).some((e) => e.t === 'guardianFail' && e.floor === 50 && e.embers > 0)).toBe(true);
});

test('G4b.2 real resume: hidden, fastForward 2 h, visible shows Welcome-back @g4b.2', async ({ page }) => {
  await gotoGame(page, { clock: true, paused: false });
  await freezeClock(page); // no frame between the snapshot and the lid closing
  const pre = await S.state(page);
  await setVisibility(page, 'hidden');
  await page.clock.fastForward('02:00:00');
  await page.clock.resume();
  await setVisibility(page, 'visible');
  await expect(page.getByTestId(TID.welcome)).toBeVisible();
  const off = offline(await S.events(page));
  expect(off, 'one offline payout').toHaveLength(1);
  expect(off[0].seconds).toBeGreaterThanOrEqual(7200);
  expect(off[0].seconds).toBeLessThan(7200 + 5);
  const exp = engine.offlineEarnings(pre, off[0].seconds);
  expectClose({ gold: off[0].gold, floorsGained: off[0].floorsGained }, { gold: exp.gold, floorsGained: exp.floorsGained }, 'offline payout vs the core');
  expect(exp.gold).toBeGreaterThan(0);
});

test('G4b.3 the view is a pure function of the state, within 1e-9 @g4b.3', async ({ page }) => {
  await gotoGame(page);
  await midGame(page);
  expectClose(await S.view(page), engine.view(await S.state(page)), 'view on a farming-free mid-game state');
  await S.setFloor(page, 50);
  await S.forceGuardianFail(page); // farming: coach line, retry button
  expectClose(await S.view(page), engine.view(await S.state(page)), 'view while farming');
});

test('G4b.3 offline payouts equal the core for 30 s (none), 60 s .. 100 h (capped) @g4b.3', async ({ page }) => {
  await gotoGame(page);
  await midGame(page);
  await S.setFloor(page, 12); // best floor stays 30: the crew can climb back
  expect(await S.advance(page, 30), 'under OFFLINE_MIN_SECONDS').toBeNull();
  const capSeconds = (await S.view(page)).offlineCapHours * 3600;
  for (const away of [60, 600, 3600, 8 * 3600, 100 * 3600]) {
    const pre = await S.state(page);
    const res = await S.advance(page, away);
    expect(res, `${away} s away`).not.toBeNull();
    expectClose(res, engine.offlineEarnings(pre, res!.awaySeconds), `offline result for ${away} s`);
    const post = await S.state(page);
    expectClose(post.gold, pre.gold + res!.gold, 'gold paid');
    expect(post.floor).toBe(res!.toFloor);
    expect(res!.toFloor).toBeLessThanOrEqual(pre.bestFloor);
    if (away >= capSeconds) {
      expect(res!.capped).toBe(true);
      expect(res!.seconds).toBe(capSeconds);
    }
    await expect(page.getByTestId(TID.welcome)).toBeVisible();
    await page.getByTestId(TID.welcomeDismiss).click();
    await expect(page.getByTestId(TID.welcome)).toBeHidden();
  }
});

test('G4b.4 a double resume (pageshow + visibilitychange) pays once @g4b.4', async ({ page }) => {
  await gotoGame(page, { clock: true });
  const pre = await S.state(page);
  await page.clock.fastForward('01:00:00');
  await expect(page.getByTestId(TID.welcome)).toBeVisible();
  const first = await S.state(page);
  expect(first.gold).toBeGreaterThan(pre.gold);
  await fireResume(page);
  await fireResume(page);
  await twoFrames(page);
  expect((await S.state(page)).gold, 'second resume pays nothing').toBe(first.gold);
  expect(offline(await S.events(page)), 'one offline event').toHaveLength(1);
});

test('G4b.4 a backward clock pays 0 @g4b.4', async ({ page }) => {
  await gotoGame(page, { clock: true });
  const pre = await S.state(page);
  await page.clock.setSystemTime(CLOCK_BASE - 86_400_000);
  await fireResume(page);
  await twoFrames(page);
  expect((await S.state(page)).gold).toBe(pre.gold);
  expect(offline(await S.events(page))).toHaveLength(0);
  await expect(page.getByTestId(TID.welcome)).toBeHidden();
  expect(await S.advance(page, -3600), 'hook: negative away').toBeNull();
  expect((await S.state(page)).gold).toBe(pre.gold);
  await expect(page.getByTestId(TID.welcome)).toBeHidden();
});

test('G4b.5 no forced actions and no fixed sleeps in any spec @g4b.5', async ({}, info) => {
  const dir = info.project.testDir;
  const forced = new RegExp('force' + '\\s*:\\s*true');
  const sleep = new RegExp('waitFor' + 'Timeout\\s*\\(');
  const bad: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    readFileSync(`${dir}/${f}`, 'utf8').split('\n').forEach((line, i) => {
      if (forced.test(line) || sleep.test(line)) bad.push(`${f}:${i + 1}`);
    });
  }
  expect(bad).toEqual([]);
});

test('G4b.6 every FAULT_SEAMS family has a tagged G4 spec for the planted-fault run @g4b.6', async ({}, info) => {
  const dir = info.project.testDir;
  const titles = readdirSync(dir).filter((n) => n.endsWith('.spec.ts'))
    .flatMap((f) => readFileSync(`${dir}/${f}`, 'utf8').split('\n')).filter((l) => l.startsWith('test('));
  for (const [id, seam] of Object.entries(FAULT_SEAMS)) {
    const tag = new RegExp(seam.family.replace('.', '\\.') + '(?!\\d)');
    expect(titles.some((l) => tag.test(l)), `seam ${id}: a test titled ${seam.family}`).toBe(true);
  }
});

test('G4b.7 the web manifest is valid and its icons resolve @g4b.7', async ({ page }) => {
  await gotoGame(page);
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href, 'a <link rel=manifest>').toBeTruthy();
  const r = await page.evaluate(async (h) => {
    const png = async (url: string) => {
      const res = await fetch(url);
      const b = new DataView(await res.arrayBuffer());
      return { ok: res.ok, type: res.headers.get('content-type'), w: b.getUint32(16), h: b.getUint32(20) };
    };
    const base = new URL(h, location.href);
    const mf = await (await fetch(base)).json();
    const icons: Record<string, unknown> = {};
    for (const n of [192, 512]) {
      const ic = (mf.icons ?? []).find((i: { sizes: string }) => i.sizes === `${n}x${n}`);
      icons[n] = ic ? await png(new URL(ic.src, base).href) : null;
    }
    const touch = document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href');
    icons[180] = touch ? await png(new URL(touch, location.href).href) : null;
    return { name: mf.name, display: mf.display, icons };
  }, href!);
  expect(r.name).toBe('Skyreach');
  expect(r.display).toBe('standalone');
  for (const n of [180, 192, 512]) {
    expect(r.icons[n], `${n}px icon resolves`).toMatchObject({ ok: true, type: 'image/png', w: n, h: n });
  }
});

test('G4b.7 the apple meta tags are present @g4b.7', async ({ page }) => {
  await gotoGame(page);
  const meta = (n: string) => page.locator(`meta[name="${n}"]`).getAttribute('content');
  expect(await meta('apple-mobile-web-app-capable')).toBe('yes');
  expect(await meta('apple-mobile-web-app-status-bar-style')).toBe('black-translucent');
  expect(await meta('theme-color')).toBeTruthy();
  expect(await meta('viewport')).toContain('viewport-fit=cover');
  expect(await page.title()).toBe('Skyreach');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
});

test('G4b.7 the service worker reaches activated @g4b.7', async ({ page }) => {
  await gotoGame(page);
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? 'none'), { timeout: 20_000 })
    .toBe('activated');
});

test('G4b.7 after setOffline(true) a reload boots with zero errors @g4b.7', async ({ page, context }) => {
  await gotoGame(page);
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? 'none'), { timeout: 20_000 })
    .toBe('activated');
  await page.reload(); // the first controlled load fills any runtime cache
  await waitForHook(page);
  await context.setOffline(true);
  try {
    await page.reload();
    await waitForHook(page);
    await expect(page.getByTestId(TID.battle)).toBeVisible();
    await expect(page.getByTestId(TID.bottomPanel)).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test('G4b.8 the renderer is webgl on WebKit @g4b.8', async ({ page }) => {
  await gotoGame(page);
  await expect.poll(() => S.renderer(page)).toBe('webgl');
});

test('G4b.9 WEBGL_lose_context lose then restore: no errors, taps still damage, still webgl @g4b.9', async ({ page }) => {
  await gotoGame(page);
  await expect.poll(() => S.renderer(page)).toBe('webgl');
  const r = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="battle"] canvas');
    if (!canvas) return { error: 'no <canvas> inside [data-testid=battle]' };
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGL2RenderingContext | null;
    const ext = gl?.getExtension('WEBGL_lose_context');
    if (!gl || !ext) return { error: 'no WebGL context or WEBGL_lose_context on the battle canvas' };
    const once = (type: string, act: () => void) =>
      Promise.race([
        new Promise<boolean>((res) => { canvas.addEventListener(type, () => res(true), { once: true }); act(); }),
        new Promise<boolean>((res) => setTimeout(() => res(false), 5000)), // a bound for a missing event, not a sync sleep
      ]);
    const lost = await once('webglcontextlost', () => ext.loseContext());
    await new Promise<void>((res) => setTimeout(res, 0)); // WebKit allows restore only after the lost listener's task has ended
    const restored = await once('webglcontextrestored', () => ext.restoreContext());
    return { lost, restored, stillLost: gl.isContextLost() };
  });
  expect(r, 'context loss round trip').toEqual({ lost: true, restored: true, stillLost: false });
  await twoFrames(page);
  const before = await S.state(page);
  await tapBattle(page);
  const after = await S.state(page);
  expect(after.stats.taps).toBe(before.stats.taps + 1);
  expect(after.enemyHp < before.enemyHp || after.stats.kills > before.stats.kills, 'the tap still damages').toBe(true);
  expect(await S.renderer(page)).toBe('webgl');
});

test('G4b.10 G4.9 again with &safe=59,34 (iPhone standalone insets, ASSUMED) @g4b.10', async ({ page }, info) => {
  await gotoGame(page, { safe: SAFE_INSETS });
  await checkLayout(page, info, 'safe', SAFE_INSETS);
});

test('G4b.11 every touch target in the bottom panel and the ability bar is at least 44x44 @g4b.11', async ({ page }) => {
  await gotoGame(page);
  await S.setFloor(page, 30); // every ability unlocked, every crew row present
  const small: string[] = [];
  const measure = (scope: string) =>
    page.evaluate((sel) => {
      const out: string[] = [];
      for (const root of Array.from(document.querySelectorAll(sel))) {
        const els = root.matches('button,[role="button"],[role="tab"],input,select,a[href]')
          ? [root]
          : Array.from(root.querySelectorAll('button,[role="button"],[role="tab"],input,select,a[href]'));
        for (const el of els) {
          if (el.closest('[hidden]') || el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden') continue;
          // the touch target: the box, grown by a hit-area ::after that sticks out of it (a 34 px pill with a 44 px hit area)
          const b = el.getBoundingClientRect(), a = getComputedStyle(el, '::after'), px = (v: string) => Math.min(0, parseFloat(v) || 0);
          const grows = a.content !== 'none' && a.content !== 'normal' && a.position === 'absolute' && a.pointerEvents !== 'none';
          const r = grows ? { width: b.width - px(a.left) - px(a.right), height: b.height - px(a.top) - px(a.bottom) } : b;
          if (r.width < 43.9 || r.height < 43.9) out.push(`${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 12) ?? ''}] ${r.width.toFixed(1)}x${r.height.toFixed(1)}`);
        }
      }
      return out;
    }, scope);
  small.push(...(await measure('[data-testid^="ability-"]')));
  for (const t of PANELS) {
    await openTab(page, t);
    small.push(...(await measure('[data-testid="bottom-panel"]')).map((x) => `${t}: ${x}`));
  }
  for (const id of ['overdrive', 'goldRush', 'skyfall'] as const) await expect(page.getByTestId(TID.ability(id))).toBeVisible();
  expect(small, 'touch targets under 44x44 CSS px').toEqual([]);
});

test('G4b.12 sub-tick: with no taps, runFor(2000) drops enemy HP by crewDps x 2 @g4b.12', async ({ page }) => {
  await gotoGame(page, { clock: true, paused: false });
  await S.setFloor(page, 12); // sentinel HP is in the thousands, Brann deals ~4/s: no kill can land in 2 s
  await freezeClock(page);
  const [s0, v0] = [await S.state(page), await S.view(page)];
  await page.clock.runFor(2000); // 125 frames of 16 ms: every one of them is a sub-tick step
  const s1 = await S.state(page);
  expect(s1.floor).toBe(s0.floor);
  expect(s1.enemyIndex, 'no kill landed').toBe(s0.enemyIndex);
  expect(v0.crewDps).toBeGreaterThan(0);
  expectClose(s1.stats.playSeconds - s0.stats.playSeconds, 2, 'game time elapsed');
  expectClose(s0.enemyHp - s1.enemyHp, v0.crewDps * 2, 'enemy HP dropped by crewDps x 2');
});
