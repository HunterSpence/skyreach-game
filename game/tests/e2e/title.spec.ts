/**
 * @title (slice-title): the start screen and the floor-cleared banner on the dev-only title-lab.html, at 402x874 (WebKit, an iPhone 17 Pro
 * context) and 1920x1080 (Chromium). The lab page is not in the build, so this spec starts its own Vite dev server (the page is served
 * with the real vite.config.ts `define`, so the version in the footer is package.json's) and launches its own browsers; it runs once,
 * from the iphone-402 project. Screenshots: C:/Users/Hunter/games/idle-climber-wt/scratch/title/.
 * Run: SKY_NO_SERVER=1 npx playwright test tests/e2e/title.spec.ts --project=iphone-402   (SKY_NO_SERVER skips the app build/preview)
 */
import { chromium, devices, expect as pwExpect, test, webkit, type Browser, type Page } from '@playwright/test';
import type { ViteDevServer } from 'vite';
import { engine } from '../../src/core/index';
import { animDone, settled } from './fixture';

const expect = pwExpect;
const SHOTS = 'C:/Users/Hunter/games/idle-climber-wt/scratch/title';
type Kind = 'phone' | 'desktop';
const SIZE = { phone: { width: 402, height: 874 }, desktop: { width: 1920, height: 1080 } } as const;
type Lab = { started: number; settings: number; destroy?: () => void };
declare global { interface Window { __titleLab: Lab; __raf: number } }

let server: ViteDevServer | undefined;
let base = '';
const browsers: Partial<Record<Kind, Browser>> = {};

test.beforeAll(async () => {
  test.skip(test.info().project.name !== 'iphone-402', 'one pass: it serves the lab itself and launches its own WebKit + Chromium');
  const { createServer } = await import('vite');
  // optimizeDeps.entries: scan only the lab (the other pages pull Phaser, which this spec never loads)
  server = await createServer({ root: process.cwd(), logLevel: 'error', clearScreen: false, server: { port: 0, hmr: false, watch: null }, optimizeDeps: { entries: ['title-lab.html'] } });
  await server.listen();
  base = server.resolvedUrls?.local[0] ?? '';
  expect(base, 'the dev server is up').toMatch(/^http:\/\//);
  browsers.phone = await webkit.launch();
  browsers.desktop = await chromium.launch();
});
test.afterAll(async () => {
  await browsers.phone?.close();
  await browsers.desktop?.close();
  await server?.close();
});

/** Opens the lab in a fresh context of this kind, runs fn, then fails on any console error / page error. */
async function lab(kind: Kind, query: string, fn: (page: Page) => Promise<void>): Promise<void> {
  const s = SIZE[kind];
  const ctx = await browsers[kind]!.newContext(kind === 'phone' ? { ...devices['iPhone 17 Pro'], viewport: s, screen: s } : { viewport: s, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  await page.addInitScript(() => { window.__raf = 0; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => { window.__raf++; return raf(f); }; });
  try {
    await page.goto(`${base}title-lab.html${query}`);
    await fn(page);
  } finally { await ctx.close(); }
  expect(errors, `${kind}: console errors and page errors`).toEqual([]);
}
const shot = (page: Page, name: string): Promise<unknown> => page.screenshot({ path: `${SHOTS}/${name}.png` });
const phase = (page: Page, p: string): Promise<unknown> => page.waitForFunction((x) => document.querySelector('.sky-title')?.getAttribute('data-phase') === x, p);
const started = (page: Page): Promise<number> => page.evaluate(() => window.__titleLab.started);
/** A tap or click where the button is: it pulses forever, so Playwright's "stable" check never passes (a real thumb does not wait for that). */
const press = async (page: Page, kind: Kind): Promise<void> => {
  const b = (await page.locator('.st-go').boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
  await (kind === 'phone' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
};
const phaseIs = (page: Page, p: string): Promise<void> => expect(page.locator('.sky-title')).toHaveAttribute('data-phase', p);

for (const kind of ['phone', 'desktop'] as const) {
  test.describe(kind, () => {
    test('studio splash, then the title: badges, studio line, version; nothing clipped or overflowing @title', async () => {
      await lab(kind, '', async (page) => {
        await phase(page, 'splash');
        await expect(page.locator('.st-splash').getByText('HUNTER LEE PRODUCTIONS')).toBeVisible();
        await animDone(page.locator('.st-name')); // the studio name has risen in (0.9 s, inside the 1.1 s splash)
        await shot(page, `splash-${kind}`);
        await phase(page, 'title');
        await expect(page.locator('.st-splash')).toHaveCount(0, { timeout: 2000 }); // faded and removed
        await settled(page); // the intro finishes
        await expect(page.getByText('ALPHA BUILD')).toBeVisible();
        await expect(page.getByText('EARLY ACCESS')).toBeVisible();
        await expect(page.locator('.st-copy')).toHaveText('\u00a9 2026 Hunter Lee Productions');
        await expect(page.locator('.st-build')).toHaveText(/v0\.2\.0 \u00b7 Alpha \u00b7 build \S+ \u00b7 \d{4}-\d{2}-\d{2}/);
        await expect(page.locator('.st-go')).toHaveText(/TAP TO CLIMB/i);
        await expect(page.locator('.sky-title')).toHaveClass(/st-ready/); // the painting decoded
        const art = await page.evaluate(async () => {
          const css = getComputedStyle(document.querySelector('.st-art')!).backgroundImage;
          const url = /url\("?([^")]+)"?\)/.exec(css)?.[1] ?? '';
          const im = new Image(); im.src = url; await im.decode();
          return { url, w: im.naturalWidth };
        });
        expect(art.url, 'portrait gets the tall key art, landscape the wide one').toContain(kind === 'phone' ? 'title-keyart-tall.webp' : 'title-keyart-wide.webp');
        expect(art.w).toBe(kind === 'phone' ? 1290 : 2560);
        await shot(page, `title-${kind}`);

        const g = await page.evaluate(() => {
          const r = (s: string) => { const b = document.querySelector(s)!.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width }; };
          const fs = (s: string) => parseFloat(getComputedStyle(document.querySelector(s)!).fontSize);
          return {
            sw: document.documentElement.scrollWidth, iw: innerWidth, ih: innerHeight,
            logo: r('.st-logo'), tag: r('.st-tag'), badges: r('.st-badges'), go: r('.st-go'), copy: r('.st-copy'), build: r('.st-build'), gear: r('.st-gear'),
            buildFs: fs('.st-build'), copyFs: fs('.st-copy'), badgeFs: fs('.st-badge'), tagFs: fs('.st-tag'),
            op: getComputedStyle(document.querySelector('.st-build')!).opacity, goClip: (document.querySelector('.st-go-t') as HTMLElement).scrollWidth - (document.querySelector('.st-go-t') as HTMLElement).clientWidth,
          };
        });
        expect(g.sw, 'no horizontal overflow').toBeLessThanOrEqual(g.iw);
        for (const k of ['logo', 'tag', 'badges', 'go', 'copy', 'build', 'gear'] as const) {
          const b = g[k];
          expect(b.l, `${k} left`).toBeGreaterThanOrEqual(0); expect(b.r, `${k} right`).toBeLessThanOrEqual(g.iw);
          expect(b.t, `${k} top`).toBeGreaterThanOrEqual(0); expect(b.b, `${k} bottom`).toBeLessThanOrEqual(g.ih);
        }
        expect(g.logo.b, 'logo above the tagline').toBeLessThanOrEqual(g.tag.t + 4);
        expect(g.tag.b, 'tagline above the badges').toBeLessThanOrEqual(g.badges.t);
        expect(g.badges.b, 'badges above the button').toBeLessThanOrEqual(g.go.t);
        expect(g.go.b, 'button above the footer').toBeLessThanOrEqual(g.copy.t);
        if (kind === 'phone') expect(g.copy.b, 'studio line above the build label').toBeLessThanOrEqual(g.build.t + 2);
        else expect(g.copy.r, 'landscape: the footer splits to the corners, the party stays clear').toBeLessThan(g.build.l);
        // the party stands bottom-centre of the painting (heads 79%, feet 89% tall art / 96% wide art): no text or button over them
        const party = { l: g.iw * 0.34, r: g.iw * 0.66, t: g.ih * 0.78, b: g.ih * (kind === 'phone' ? 0.89 : 0.96) };
        const hits = (['go', 'copy', 'build', 'badges', 'tag', 'logo'] as const).filter((k) => g[k].l < party.r && g[k].r > party.l && g[k].t < party.b && g[k].b > party.t);
        expect(hits, 'nothing over the party').toEqual([]);
        const frac = g.logo.w / g.iw;
        if (kind === 'phone') { expect(frac).toBeGreaterThan(0.72); expect(frac).toBeLessThan(0.9); } else { expect(frac, 'landscape: the title block takes the open sky at the left').toBeGreaterThan(0.34); expect(frac).toBeLessThan(0.52); }
        const minFoot = kind === 'phone' ? 12 : 13;
        expect(g.buildFs, 'build label legible').toBeGreaterThanOrEqual(minFoot);
        expect(g.copyFs).toBeGreaterThanOrEqual(minFoot);
        expect(g.badgeFs).toBeGreaterThanOrEqual(12);
        expect(g.tagFs).toBeGreaterThanOrEqual(12);
        expect(g.goClip, 'button label not clipped').toBeLessThanOrEqual(1);
        expect(Number(g.op)).toBe(1);
      });
    });

    test('Enter, Space and a tap each call onStart exactly once; a splash tap only skips it @title', async () => {
      await lab(kind, '', async (page) => {
        await phase(page, 'splash');
        // a tap on the splash skips it and does not start the game
        await page.mouse.click(SIZE[kind].width / 2, SIZE[kind].height / 2);
        await phase(page, 'title');
        // a start would have switched the phase to 'exit' at once (onStart follows 350 ms later): it is still 'title'
        await phaseIs(page, 'title');
        expect(await started(page)).toBe(0);
        await page.keyboard.press('Enter');
        await expect.poll(() => started(page)).toBe(1);
        await page.keyboard.press('Enter'); await page.keyboard.press('Space');
        await expect(page.locator('.sky-title')).toHaveCount(0); // removed itself: its key listener is gone with it
        expect(await started(page), 'once').toBe(1);
      });
      await lab(kind, '?returning=1', async (page) => {
        await phase(page, 'title');
        await page.keyboard.press('Space');
        await expect.poll(() => started(page)).toBe(1);
        await expect(page.locator('.sky-title')).toHaveCount(0); // destroyed: nothing left to start it again
        expect(await started(page)).toBe(1);
      });
      await lab(kind, '?returning=1', async (page) => {
        await phase(page, 'title');
        await settled(page); // the button has risen in
        await press(page, kind);
        await page.locator('.st-go').dispatchEvent('click').catch(() => undefined); // a second click during the exit
        await expect.poll(() => started(page)).toBe(1);
        await expect(page.locator('.sky-title')).toHaveCount(0);
        expect(await started(page), 'a tap: exactly once').toBe(1);
      });
    });

    test('a returning player skips the splash and gets CONTINUE; Reduce motion is static; the gear calls onSettings @title', async () => {
      await lab(kind, '?returning=1&name=Ace', async (page) => {
        await expect(page.locator('.st-splash')).toHaveCount(0);
        expect(await page.locator('.sky-title').getAttribute('data-phase')).toBe('title');
        await expect(page.locator('.st-go')).toHaveText('CONTINUE \u00b7 Ace');
        await settled(page);
        await shot(page, `title-returning-${kind}`);
        await page.locator('.st-gear').click();
        expect(await page.evaluate(() => window.__titleLab.settings)).toBe(1);
        expect(await started(page)).toBe(0);
      });
      await lab(kind, '?returning=1&rm=1', async (page) => {
        const anim = await page.evaluate(() => ['.st-kb', '.st-go', '.st-lo .st-l', '.st-lf .st-l'].map((s) => getComputedStyle(document.querySelector(s)!).animationName));
        expect(anim, 'Reduce motion: no push-in, no pulse, no letters rising').toEqual(['none', 'none', 'none', 'none']);
        await expect(page.locator('.sky-title'), 'the painted layers are in (no fade under Reduce motion)').toHaveClass(/st-ready/);
        await shot(page, `title-reduced-${kind}`);
        await page.keyboard.press('Enter');
        await expect.poll(() => started(page)).toBe(1); // instant exit
      });
    });

    test('one rAF loop: it stops while the tab is hidden and after destroy @title', async () => {
      await lab(kind, '?returning=1', async (page) => {
        await phase(page, 'title');
        // frames requested over a window measured in the page (a rate needs a window; it is not a wait on the app)
        const count = (ms: number): Promise<number> => page.evaluate((t) => new Promise<number>((r) => { const a = window.__raf; setTimeout(() => r(window.__raf - a), t); }), ms);
        const live = kind === 'phone' ? 1 : 8; // Windows WebKit headless composites slowly (a few frames a second)
        expect(await count(500), 'the loop runs while visible').toBeGreaterThan(live);
        await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
        expect(await count(500), 'hidden: paused').toBeLessThanOrEqual(2);
        await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
        expect(await count(500), 'visible again: resumed').toBeGreaterThan(live);
        await page.evaluate(() => window.__titleLab.destroy!());
        await expect(page.locator('.sky-title')).toHaveCount(0);
        expect(await count(500), 'destroyed: no more frames').toBeLessThanOrEqual(1);
        expect(await started(page), 'destroy never starts the game').toBe(0);
      });
    });

    test('floor cleared: round, mini-boss and boss banners count up, hold, fade and never touch the Guard button @title', async () => {
      const gold = (n: number): string => `+${engine.formatNumber(n)}`;
      for (const [fc, title, g, floor] of [['round', 'FLOOR 47 CLEARED', 12_840, 47], ['mini', 'MINI-BOSS DOWN \u00b7 FLOOR 50', 48_900, 50], ['boss', 'BOSS DEFEATED \u00b7 FLOOR 100', 2_310_000, 100]] as const) {
        await lab(kind, `?fc=${fc}&ms=6000`, async (page) => { // a long hold: a screenshot and the geometry read must land inside it (the default is checked below)
          const fcl = page.locator('.sky-fc');
          await expect(fcl).toHaveCount(1);
          await expect(fcl.locator('.sf-title')).toHaveText(title);
          await expect(fcl).toContainText(gold(g), { timeout: 3000 }); // counted up to the final number
          await expect(fcl).toContainText(`Floor bounty +`);
          await settled(page, /^sf-(fade-)?out$/); // the entrance has landed; the exit waits out the hold
          await shot(page, `floor-${fc}-${kind}`);
          const geo = await page.evaluate(() => {
            const b = document.querySelector('.sky-fc')!.getBoundingClientRect(), gd = document.getElementById('guard')!.getBoundingClientRect(), ba = document.getElementById('battle')!.getBoundingClientRect();
            const labs = [...document.querySelectorAll('.sf-lab')].map((e) => parseFloat(getComputedStyle(e).fontSize)), vals = [...document.querySelectorAll('.sf-val')].map((e) => parseFloat(getComputedStyle(e).fontSize));
            const grid = document.querySelector('.sf-grid')!.getBoundingClientRect();
            return { b: [b.left, b.top, b.right, b.bottom], gd: [gd.left, gd.top, gd.right, gd.bottom], ba: [ba.left, ba.top, ba.right, ba.bottom], labs, vals, gridR: grid.right, gridL: grid.left, pe: getComputedStyle(document.querySelector('.sky-fc')!).pointerEvents, sw: document.documentElement.scrollWidth, iw: innerWidth, text: (document.querySelector('.sky-fc') as HTMLElement).innerText };
          });
          expect(geo.pe).toBe('none');
          expect(geo.sw).toBeLessThanOrEqual(geo.iw);
          expect(geo.gridL).toBeGreaterThanOrEqual(0); expect(geo.gridR).toBeLessThanOrEqual(geo.iw);
          expect(geo.b[1], 'inside the battle box, upper half').toBeGreaterThanOrEqual(geo.ba[1]); expect(geo.b[3]).toBeLessThan(geo.ba[1] + (geo.ba[3] - geo.ba[1]) * 0.8);
          const overlap = geo.b[0] < geo.gd[2] && geo.b[2] > geo.gd[0] && geo.b[1] < geo.gd[3] && geo.b[3] > geo.gd[1];
          expect(overlap, 'clear of the Guard button').toBe(false);
          expect(Math.min(...geo.labs)).toBeGreaterThanOrEqual(12);
          expect(Math.min(...geo.vals)).toBeGreaterThanOrEqual(15);
          expect(geo.text).toContain(String(floor));
          await expect(fcl).toHaveCount(0, { timeout: 7000 });
        });
      }
    });

    test('floor cleared: the default hold is ~1.1 s (boss ~1.6 s), then it is gone @title', async () => {
      await lab(kind, '?fc=round', async (page) => {
        await expect(page.locator('.sky-fc .sf-title')).toHaveText('FLOOR 47 CLEARED');
        await expect(page.locator('.sky-fc')).toHaveCount(0, { timeout: 2500 });
      });
      await lab(kind, '?fc=boss', async (page) => {
        await expect(page.locator('.sky-fc')).toHaveCount(1);
        await expect(page.locator('.sky-fc')).toHaveCount(0, { timeout: 3000 });
      });
    });

    test('floor cleared: a new banner replaces the old one at once; Reduce motion shows the final numbers immediately @title', async () => {
      await lab(kind, '?notitle=1', async (page) => {
        await page.locator('[data-testid=fc-round]').click();
        await expect(page.locator('.sky-fc')).toHaveCount(1);
        await page.locator('[data-testid=fc-boss]').click();
        await expect(page.locator('.sky-fc')).toHaveCount(1); // the round banner is gone, not stacked
        await expect(page.locator('.sky-fc .sf-title')).toContainText('BOSS DEFEATED');
        await expect(page.locator('.sky-fc.sf-boss')).toHaveCount(1);
        await expect(page.locator('.sky-fc')).toHaveCount(0, { timeout: 3000 }); // the boss hold (~1.6 s) ran out
      });
      await lab(kind, '?fc=boss&rm=1', async (page) => {
        await expect(page.locator('.sky-fc')).toContainText(`+${engine.formatNumber(2_310_000)}`, { timeout: 400 });
        await shot(page, `floor-boss-reduced-${kind}`);
      });
    });
  });
}
