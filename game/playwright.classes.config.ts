import { defineConfig, devices } from '@playwright/test';

/** G4c (class pick) and G4d (dragon) specs: their own config until the orchestrator folds them into the main suite.
 *  Same four iPhone projects as playwright.config.ts; a separate port so it never collides with a main-suite run. */
const phone = (name: string, width: number, height: number, tab = false) => ({
  name,
  use: { ...devices['iPhone 17 Pro'], viewport: { width, height }, ...(tab ? {} : { screen: { width, height } }) },
});
const npmRun = process.env.SKY_PREBUILT === '1' ? '' : 'npm run build && ';

export default defineConfig({
  testDir: 'tests/e2e-classes',
  testMatch: '**/*.spec.ts',
  workers: 1,
  retries: 0,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-classes.json' }]],
  use: { baseURL: 'http://localhost:4175', trace: 'retain-on-failure' },
  projects: [phone('iphone-402', 402, 874), phone('iphone-440', 440, 956), phone('iphone-375', 375, 667), phone('safari-402', 402, 681, true)],
  webServer: { command: `${npmRun}npm run preview -- --port 4175 --strictPort`, url: 'http://localhost:4175', reuseExistingServer: false, timeout: 240_000 },
});
