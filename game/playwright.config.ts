import { defineConfig, devices } from '@playwright/test';

/** One iPhone 17 Pro descriptor per project, viewport overridden (plan §6). `screen` follows the viewport except for
 *  safari-402, which models a real Safari tab (402x681 viewport inside the 402x874 screen). */
const phone = (name: string, width: number, height: number, tab = false) => ({
  name,
  use: {
    ...devices['iPhone 17 Pro'],
    viewport: { width, height },
    ...(tab ? {} : { screen: { width, height } }),
  },
});

/** heavy.mjs gives every job its own free port, so e2e runs in different worktrees never queue on one preview server. */
const PORT = process.env.PW_PORT ?? '4173';
const npmRun = process.env.SKY_PREBUILT === '1' ? '' : 'npm run build && ';
/** heavy.mjs hands every job its own free port, so e2e runs in different worktrees never queue on one port. */

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  testIgnore: /identity\.spec\.ts/, // its own config: playwright.identity.config.ts (the dev-only identity-lab.html is not in the build)
  workers: 1,
  retries: 0,
  fullyParallel: false,
  timeout: 60_000, // @g6 / @g7 raise it to 120 s inside their spec files
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    phone('iphone-402', 402, 874),
    phone('iphone-440', 440, 956),
    phone('iphone-375', 375, 667),
    phone('safari-402', 402, 681, true),
    // ---- slice-settings (2026-11-14): laptop Chrome, Hunter: "Make Google chrome the default PC browser". Only the Settings
    //      spec runs here for now; a slice that makes its screen laptop-ready adds its spec to this testMatch. ----
    ...([['chrome-1366', 1366, 768], ['chrome-1920', 1920, 1080]] as const).map(([name, width, height]) => ({
      name,
      testMatch: /(settings-menu|polish|break)\.spec\.ts/, // polish (orders 107-112/126) + break (orders 109/127)
      use: { ...devices['Desktop Chrome'], viewport: { width, height } },
    })),
  ],
  // SKY_NO_SERVER=1: no server at all (the @probe specs need none). SKY_PREBUILT=1: preview only (planted-fault.ts builds first).
  webServer:
    process.env.SKY_NO_SERVER === '1'
      ? undefined
      : {
          command: `${npmRun}npm run preview -- --port ${PORT} --strictPort`,
          url: `http://localhost:${PORT}`,
          reuseExistingServer: false,
          timeout: 240_000,
        },
});
