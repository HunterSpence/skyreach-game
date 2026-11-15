/**
 * Shared e2e fixture. Specs are written from the frozen contracts only (api.ts, assets.ts, testids.ts), never from B1/B2 code.
 * - `test` fails any test on a console `error` or `pageerror`; `allow` is the per-test allowlist (G8's deliberate 404 only).
 * - `gotoGame` opens /?test=1&... and waits for window.__sky.
 * - `S` wraps the SkyTestHook; numbers are always read from the hook, never from DOM text.
 * - The core runs in Node here too, so exact expectations come from the same engine the app ships (`engine`).
 */
import { expect, test as base, type Locator, type Page, type TestInfo } from '@playwright/test';
import { engine } from '../../src/core/index';
import type { GameEvent, GameState, GameView, OfflineResult, UnitId } from '../../src/core/api';
import { GROUP, SUBS, TABS, TID, type SubId, type TabId } from '../../src/ui/testids';

export { engine, expect, GROUP, SUBS, TABS, TID };
/** Every panel (v0.2 nav): the five main tabs' own panels and the sub-tab panels. */
export const PANELS = Object.keys(GROUP) as SubId[];
export type { GameEvent, GameState, GameView, OfflineResult, SubId, TabId, UnitId };

// ---------- errors: any console error or page error fails the test ----------
export interface ErrorAllow { url: RegExp; text?: RegExp }

export const test = base.extend<{ allow: ErrorAllow[]; errorWatch: void }>({
  allow: async ({}, use) => {
    await use([]);
  },
  errorWatch: [
    async ({ page, allow }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const url = m.location().url;
        const text = m.text();
        if (allow.some((a) => a.url.test(url) && (!a.text || a.text.test(text)))) return;
        errors.push(`console.error: ${text} (${url})`);
      });
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      await use();
      expect(errors, 'console errors and page errors').toEqual([]);
    },
    { auto: true },
  ],
});

// ---------- opening the game ----------
export interface GameOpts {
  /** Boot with live ticking paused (default true: deterministic). Real-time specs pass false. */
  paused?: boolean;
  /** &safe=T,B: iPhone standalone insets in CSS px. */
  safe?: [number, number];
  renderer?: 'canvas';
  /** Install page.clock (frozen base, frame-aligned) before loading. Needed for fastForward / runFor / setSystemTime. */
  clock?: boolean;
  /** &rscale=<1..2>: pin the battle's backing scale (the Windows WebKit build stops presenting a WebGL canvas after a resize). */
  rscale?: number;
  /** Extra query params, e.g. `dev=1&speed=10`. */
  query?: string;
}

/** A multiple of 16 ms: the fake clock fires rAF on a 16 ms grid, so frame times land on whole frames (see @probe). */
export const CLOCK_BASE = Math.floor(Date.UTC(2026, 10, 13, 12, 0, 0) / 16) * 16;

export async function gotoGame(page: Page, o: GameOpts = {}): Promise<void> {
  if (o.clock) await page.clock.install({ time: CLOCK_BASE });
  const q = new URLSearchParams({ test: '1' });
  if (o.paused ?? true) q.set('paused', '1');
  if (o.safe) q.set('safe', `${o.safe[0]},${o.safe[1]}`);
  if (o.renderer) q.set('renderer', o.renderer);
  if (o.rscale) q.set('rscale', String(o.rscale));
  await page.goto(`/?${q}${o.query ? `&${o.query}` : ''}`);
  await waitForHook(page);
}

export const waitForHook = (page: Page) => page.waitForFunction(() => window.__sky !== undefined);

// ---------- the hook ----------
export const S = {
  state: (p: Page): Promise<GameState> => p.evaluate(() => window.__sky!.state()),
  view: (p: Page): Promise<GameView> => p.evaluate(() => window.__sky!.view()),
  events: (p: Page): Promise<GameEvent[]> => p.evaluate(() => window.__sky!.events()),
  grant: (p: Page, gold: number) => p.evaluate((g) => window.__sky!.grant(g), gold),
  setFloor: (p: Page, n: number) => p.evaluate((f) => window.__sky!.setFloor(f), n),
  forceGuardianFail: (p: Page) => p.evaluate(() => window.__sky!.forceGuardianFail()),
  advance: (p: Page, seconds: number): Promise<OfflineResult | null> => p.evaluate((s) => window.__sky!.advance(s), seconds),
  step: (p: Page, seconds: number) => p.evaluate((s) => window.__sky!.step(s), seconds),
  pause: (p: Page, v: boolean) => p.evaluate((x) => window.__sky!.pause(x), v),
  renderer: (p: Page) => p.evaluate(() => window.__sky!.renderer()),
  assets: (p: Page) => p.evaluate(() => window.__sky!.assets()),
};

// ---------- driving the UI ----------
export const tapBattle = (page: Page) => page.getByTestId(TID.tapArea).tap();

/** Tap until `done(state)` holds. Bounded: a loop that cannot end is a failing spec, not a hang. */
export async function tapUntil(page: Page, done: (s: GameState) => boolean, max = 80): Promise<GameState> {
  let s = await S.state(page);
  for (let i = 0; i < max && !done(s); i++) {
    await tapBattle(page);
    s = await S.state(page);
  }
  expect(done(s), `condition not reached after ${max} taps`).toBe(true);
  return s;
}

/** Opens a panel: its main tab, then (Climb and Social) the sub-tab (v0.2 nav: summit sits in Climb; ranks, chat, clan, arena and
 *  raid in Social). Returns the panel. */
export async function openTab(page: Page, t: SubId): Promise<Locator> {
  const g = GROUP[t];
  const main = page.getByTestId(TID.tab(g));
  // desktop drawer: a selected tab can sit closed; a click opens its sheet
  const closedDrawer = await page.evaluate(() => document.documentElement.dataset.layout === 'drawer' && !document.querySelector('#app.drawer-open'));
  if (closedDrawer || await main.getAttribute('aria-selected') !== 'true') await main.click();
  await expect(main).toHaveAttribute('aria-selected', 'true');
  if (SUBS[g].length > 1) {
    await page.getByTestId(TID.subTab(t)).click();
    await expect(page.getByTestId(TID.subTab(t))).toHaveAttribute('aria-selected', 'true');
  }
  const panel = page.getByTestId(TID.panel(t));
  await expect(panel).toBeVisible();
  return panel;
}

/** Pacing for a scripted real-time player (G6/G7): "one tap every 333 ms". Never used to wait for the app. */
export const pace = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The app's visibility, as a phone would report it (Playwright cannot hide a page). */
export const setVisibility = (page: Page, v: 'hidden' | 'visible') =>
  page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, v);

/** Both resume events a returning tab can send, back to back. */
export const fireResume = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
  });

/** Freeze the fake clock a short hop ahead, on the 16 ms frame grid (a small jump, so no offline-sized rAF delta is delivered).
 *  Returns the frozen instant. Time moves again only through runFor / fastForward / resume. */
export async function freezeClock(page: Page): Promise<number> {
  const now = await page.evaluate(() => Date.now());
  const at = Math.ceil((now + 400) / 16) * 16;
  await page.clock.pauseAt(at);
  return at;
}

/** Let one-shot animations (a sheet's entrance, a toast) finish before a screenshot; endless loops are left running. `skip`: CSS
 *  animation names not waited for (a banner's exit that is scheduled after its hold). */
export const settled = (page: Page, skip?: RegExp) =>
  page.evaluate((src) => {
    const re = src ? new RegExp(src) : null;
    return Promise.all(document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity && !(re && re.test((a as CSSAnimation).animationName ?? '')))
      .map((a) => a.finished.catch(() => undefined)));
  }, skip?.source);

/** The finite animations on this element and inside it have run out (a narrower `settled`). */
export const animDone = (l: Locator) =>
  l.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));

/** A review shot of an entrance mid-way: every finite animation is held at `ms` after its start (no wall-clock race); `resume` lets
 *  them run on. */
export const holdAnimations = (page: Page, ms: number) =>
  page.evaluate((t) => { for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().iterations !== Infinity) { a.pause(); a.currentTime = t; } }, ms);
export const resumeAnimations = (page: Page) =>
  page.evaluate(() => { for (const a of document.getAnimations()) if (a.playState === 'paused') a.play(); });

/** Counts the page's fetch() calls to URLs matching `re` at the moment they are made (a route handler counts later, asynchronously, so
 *  a count read right after clock.runFor could miss one). Call before the page loads; read with `fetches`. */
export const countFetches = (page: Page, re: RegExp) =>
  page.addInitScript((src) => {
    const r = new RegExp(src), w = window as unknown as { __fetches: number }, f = window.fetch.bind(window);
    w.__fetches = 0;
    window.fetch = (i, o) => { if (r.test(typeof i === 'string' ? i : i instanceof URL ? i.href : i.url)) w.__fetches++; return f(i, o); };
  }, re.source);
export const fetches = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __fetches: number }).__fetches);

/** Two animation frames: a real frame boundary to wait on (not a sleep) after dispatching an event the app may react to. */
export const twoFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

// ---------- exact values ----------
/** Differences between two plain-JSON values; numbers compare within `rel` relative error (JSC vs V8 may differ by an ulp). */
export function diffClose(a: unknown, b: unknown, rel = 1e-9, path = '$'): string[] {
  if (typeof a === 'number' && typeof b === 'number') {
    if (a === b || Object.is(a, b)) return [];
    return Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b)) ? [] : [`${path}: ${a} vs ${b}`];
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [`${path}: length ${a.length} vs ${b.length}`];
    return a.flatMap((x, i) => diffClose(x, b[i], rel, `${path}[${i}]`));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap((k) => diffClose((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], rel, `${path}.${k}`));
  }
  return Object.is(a, b) ? [] : [`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
}
export function expectClose(actual: unknown, expected: unknown, label = 'values', rel = 1e-9): void {
  expect(diffClose(actual, expected, rel), `${label} differ (relative tolerance ${rel})`).toEqual([]);
}

/** The state as the core would leave it: a copy, so the Node-side engine call never touches the page's snapshot. */
export const clone = <T>(x: T): T => structuredClone(x);
/** lastSeenMs and gear.clock.hw (the wall clock's high-water mark, daily.ts) are wall-clock stamping the app does on its own
 *  schedule (a load stamps hw again); they are never part of a value comparison. */
export const noStamp = (s: GameState): GameState =>
  ({ ...s, lastSeenMs: 0, ...(s.gear ? { gear: { ...s.gear, clock: { ...s.gear.clock, hw: 0 } } } : {}) });

// ---------- evidence ----------
/** game/artifacts/<parts>: gitignored; Playwright wipes test-results/ on every run. */
export const artifact = (info: TestInfo, ...parts: string[]) => `${info.project.testDir}/../../artifacts/${parts.join('/')}`;
