import { defineConfig, devices } from '@playwright/test';

/** slice-identity: tests/e2e/identity.spec.ts against the dev-only identity-lab.html (vite dev server: the lab page is not in the build),
 *  so portraits / titles / frames are checked before the app shell's tabs merge. Four iPhone sizes + a 1440x900 laptop. PW_PORT from heavy.mjs. */
const PORT = process.env.PW_PORT ?? '4181';
const phone = (name: string, width: number, height: number, tab = false) => ({
  name,
  use: { ...devices['iPhone 17 Pro'], viewport: { width, height }, ...(tab ? {} : { screen: { width, height } }) },
});

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: /identity\.spec\.ts/,
  workers: 3,
  retries: 0,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-identity.json' }]],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    phone('iphone-375', 375, 667),
    phone('iphone-402', 402, 874),
    phone('iphone-440', 440, 956),
    phone('safari-402', 402, 681, true),
    { name: 'chrome-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/identity-lab.html`, reuseExistingServer: false, timeout: 120_000 },
});
