/** Fixture for the G4c / G4d specs: any console error or page error fails the test; the game opens under ?test=1. */
import { expect, test as base, type Page } from '@playwright/test';
import { engine } from '../../src/core/index';
import type { GameEvent, GameState, GameView } from '../../src/core/api';
import { TID } from '../../src/ui/testids';

export { engine, expect, TID };
export type { GameEvent, GameState, GameView };

export const test = base.extend<{ errorWatch: void }>({
  errorWatch: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      await use();
      expect(errors, 'console errors and page errors').toEqual([]);
    },
    { auto: true },
  ],
});

/** Opens /?test=1&paused=1&<extra> and waits for the hook. */
export async function open(page: Page, extra: Record<string, string> = {}): Promise<void> {
  const q = new URLSearchParams({ test: '1', paused: '1', ...extra });
  await page.goto(`/?${q}`);
  await page.waitForFunction(() => window.__sky !== undefined);
}

export const tid = (page: Page, id: string) => page.locator(`[data-testid="${id}"]`);
export const S = {
  state: (p: Page): Promise<GameState> => p.evaluate(() => window.__sky!.state()),
  view: (p: Page): Promise<GameView> => p.evaluate(() => window.__sky!.view()),
  events: (p: Page): Promise<GameEvent[]> => p.evaluate(() => window.__sky!.events()),
  step: (p: Page, s: number) => p.evaluate((x) => window.__sky!.step(x), s),
  grant: (p: Page, g: number) => p.evaluate((x) => window.__sky!.grant(x), g),
  grantEmbers: (p: Page, n: number) => p.evaluate((x) => window.__sky!.grantEmbers(x), n),
  setFloor: (p: Page, f: number) => p.evaluate((x) => window.__sky!.setFloor(x), f),
};
export const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);
export const shot = (page: Page, name: string, project: string) =>
  page.screenshot({ path: `artifacts/classes/${name}-${project}.png` });
