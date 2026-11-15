import { defineConfig, devices } from '@playwright/test';

/** STATS slice (Hunter order 87): tests/e2e/stats.spec.ts against the dev-only stats-lab.html (vite dev server: the lab page is not in
 *  the build), so the stat sheet is checked before INT-UI mounts it under Hero. iPhone Pro Max-class phone + a 1920x1080 laptop. */
const PORT = process.env.PW_PORT ?? '4191';
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: /stats\.spec\.ts/,
  workers: 2,
  retries: 0,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-stats.json' }]],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    { name: 'iphone-402', use: { ...devices['iPhone 17 Pro'], viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 } } },
    { name: 'chrome-1920', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } } },
  ],
  webServer: { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/stats-lab.html`, reuseExistingServer: false, timeout: 120_000 },
});
