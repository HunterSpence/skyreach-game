// vqa scenes: one entry per screen. Format (docs/qa/vqa.md has the long version):
// {
//   id: 'kebab-id',                      // unique; also the screenshot/contact-sheet name
//   params: { floor: 46, picker: 1 },    // extra URL params on top of BASE (test=1&paused=1&rscale=2&safe=<size>)
//   path: '/__vqa__/x.html',             // instead of the game (a fixture page; set game: false)
//   game: false,                         // do not wait for window.__sky
//   steps: [                             // run in order after boot
//     { tab: 'summit' },                 //   open a tab (clicks tab-<id>)
//     { tap: 'reforge-button' },         //   click a data-testid (waits for it to be visible first)
//     { hook: 'setFloor', args: [27] },  //   window.__sky[hook](...args)
//     { js: '() => window.__sky.step(16)' }, // any page function (string or function; may be async)
//     { tapUntil: 'tap-area', js: '() => window.__sky.state().boonOffer !== null', max: 40 },
//     { wait: 'boon-offer' },            //   wait until a data-testid is visible
//   ],
//   expect: ['boon-offer'],              // test ids that MUST be visible (non-zero rect, on screen, not covered)
//   expectCanvas: true,                  // the battle canvas must exist and not be blank
//   storage: { key: 'value' },           // localStorage before boot (default BASE_STORAGE; {} = a first-ever visit)
//   sizes: ['iphone-402'],               // optional: restrict to these sizes
//   control: true,                       // positive control: `planted` lists the finding kinds that MUST fire
// }

/** Seen on every game screen (v0.2 nav: Climb, Atlas, Hero, Social, Menu). */
const SHELL = ['battle', 'floor-label', 'gold', 'tab-climb', 'tab-atlas', 'tab-hero', 'tab-social', 'tab-menu'];
const ABILITIES = ['ability-overdrive', 'ability-goldRush', 'ability-skyfall'];
/** Social's sub-tabs live inside the Social tab: open it, then the sub-tab (the runner's `tab` step waits for panel-<id>). */
const social = (sub) => [{ tap: 'tab-social' }, { tap: `tab-${sub}` }, { wait: `panel-${sub}` }];

/** Buy max of every unit on the Climb list (v0.3: the Climber + the active allies) with a huge grant. Runs in the page. */
const POWER_UP = `() => {
  const k = window.__sky, q = (t) => document.querySelector('[data-testid="' + t + '"]');
  k.setFloor(30); k.grant(1e40);
  q('buy-mode-max')?.click();
  for (const u of k.view().units.filter((x) => x.unlocked).map((x) => x.id)) q('buy-' + u)?.click();
  q('buy-mode-1')?.click();
}`;
/** The first Guardian (floor 5) with a strong Climber: each tap is one kill, so a scene can stop at an exact event. */
const FIRST_GUARDIAN = [{ hook: 'setFloor', args: [5] }, { hook: 'grant', args: [1e7] }, { tap: 'buy-mode-max' }, { tap: 'buy-climber' }];
/** The gear UI mounts lazily (dynamic import) a moment after boot. */
const GEAR_READY = { wait: 'gx-hc-gems' };

export const SCENES = [
  // ----- tabs on a fresh game -----
  { id: 'tab-climb', expect: [...SHELL, 'unit-list', 'unit-row-climber', 'buy-climber', 'next-goal', 'swap-allies'], expectCanvas: true },
  { id: 'tab-summit', steps: [{ tab: 'summit' }], expect: [...SHELL, 'panel-summit', 'reforge-preview', 'reforge-button'], expectCanvas: true },
  { id: 'tab-atlas', steps: [{ tab: 'atlas' }], expect: [...SHELL, 'panel-atlas', 'atlas-panel-open', 'abilities-open', 'guard-info'], expectCanvas: true },
  { id: 'tab-hero', steps: [GEAR_READY, { tab: 'hero' }, { wait: 'gx-hero-panel' }], expect: [...SHELL, 'panel-hero', 'roster-open-allies', 'gx-hero-panel', 'gx-open-inventory'], expectCanvas: true },
  { id: 'tab-menu', steps: [{ tab: 'menu' }], expect: [...SHELL, 'panel-menu', 'settings-open', 'backups-open', 'save-export'], expectCanvas: true },
  // ----- Social (vite preview has no host: each sub-tab explains itself; the e2e specs drive them against mocked hosts) -----
  ...['ranks', 'chat', 'clan', 'arena', 'raid'].map((sub) => ({ id: `social-${sub}`, steps: social(sub), expect: [...SHELL, `panel-${sub}`, `tab-${sub}`], expectCanvas: true })),
  // ----- the v0.2 settings menu (code-split; the gear opens it) -----
  { id: 'settings', steps: [{ tap: 'open-settings' }, { wait: 'sm-root' }], expect: ['sm-root', 'sm-nav-graphics', 'sm-close', 'sm-page-graphics'] },
  { id: 'settings-access', steps: [{ tap: 'open-settings' }, { wait: 'sm-root' }, { tap: 'sm-nav-access' }], expect: ['sm-root', 'sm-page-access'] },
  { id: 'backups', steps: [{ tab: 'menu' }, { tap: 'backups-open' }], expect: ['backups-sheet', 'backups-close'] },
  // ----- gear + live-ops (the top-right cluster and the Hero tab) -----
  { id: 'gear-cluster', steps: [GEAR_READY], expect: [...SHELL, 'hud-cluster', 'gx-hc-gems', 'gx-hc-trophies', 'gx-hc-calendar', 'gx-hc-skyhearts'], expectCanvas: true },
  ...[['gems', 'gx-hc-gems'], ['trophies', 'gx-hc-trophies'], ['calendar', 'gx-hc-calendar']].map(([id, btn]) => ({ id: `gear-${id}`, steps: [GEAR_READY, { tap: btn }, { wait: `gx-sheet-${id}` }], expect: [`gx-sheet-${id}`] })),
  { id: 'gear-inventory', steps: [GEAR_READY, { tab: 'hero' }, { tap: 'gx-open-inventory' }, { wait: 'gx-sheet-inventory' }], expect: ['gx-sheet-inventory'] },
  ...['summon', 'forge', 'quests'].map((id) => ({ id: `gear-${id}`, steps: [GEAR_READY, { tab: 'hero' }, { tap: `gx-hero-${id}` }, { wait: `gx-sheet-${id}` }], expect: [`gx-sheet-${id}`] })),
  // ----- the roster (full screen from the Hero tab or the Climb party chips) -----
  ...[['allies', 'allies'], ['pets', 'pets'], ['tree', 'tree']].map(([id, scr]) => ({ id: `roster-${id}`, steps: [{ tab: 'hero' }, { tap: `roster-open-${scr}` }, { wait: 'roster' }], expect: ['roster', 'roster-close', `roster-tab-${scr}`] })),
  // ----- the Sky Atlas (a Guardian win earns a pick) -----
  { id: 'atlas-chart', steps: [...FIRST_GUARDIAN, { tapUntil: 'tap-area', js: '() => window.__sky.view().atlas.canPick', max: 40 }, { tab: 'atlas' }, { tap: 'atlas-panel-open' }, { wait: 'atlas' }], expect: ['atlas', 'atlas-map', 'atlas-close'] },
  { id: 'welcome-back', steps: [{ hook: 'setFloor', args: [12] }, { hook: 'advance', args: [3600] }, { wait: 'welcome-back' }], expect: ['welcome-back', 'welcome-gold', 'welcome-dismiss'] },
  { id: 'class-picker', params: { picker: 1 }, steps: [{ wait: 'class-picker' }], expect: ['class-picker', 'class-option-breaker', 'class-option-stormcaller'] },
  { id: 'reforge-confirm', steps: [{ hook: 'setFloor', args: [27] }, { tab: 'summit' }, { tap: 'reforge-button' }], expect: [...SHELL, 'reforge-confirm'], expectCanvas: true },
  { id: 'install-tip', storage: {}, steps: [{ wait: 'toast' }], expect: [...SHELL, 'toast'], expectCanvas: true },
  { id: 'dev-panel', params: { dev: 1 }, steps: [{ tap: 'dev-button' }], expect: ['dev-panel'] },
  // ----- battle states -----
  { id: 'guardian', steps: [{ hook: 'setFloor', args: [5] }, { wait: 'guardian-plate' }], expect: [...SHELL, 'guardian-plate'], expectCanvas: true },
  { id: 'guardian-failed', steps: [{ hook: 'setFloor', args: [10] }, { hook: 'forceGuardianFail' }], expect: [...SHELL, 'fight-button', 'coach-line'], expectCanvas: true },
  { id: 'abilities-ready', steps: [{ hook: 'setFloor', args: [30] }], expect: [...SHELL, ...ABILITIES, 'guard'], expectCanvas: true },
  { id: 'abilities-active', steps: [{ hook: 'setFloor', args: [30] }, ...ABILITIES.map((a) => ({ tap: a }))], expect: [...SHELL, ...ABILITIES], expectCanvas: true },
  { id: 'abilities-cooldown', steps: [{ hook: 'setFloor', args: [30] }, ...ABILITIES.map((a) => ({ tap: a })), { hook: 'step', args: [16] }], expect: [...SHELL, ...ABILITIES], expectCanvas: true },
  // ----- Battle Focus (the fight fills the screen; the chat ticker strip stays) -----
  { id: 'focus', steps: [{ hook: 'setFloor', args: [30] }, { tap: 'focus-toggle' }], expect: ['battle', 'floor-label', 'focus-toggle', ...ABILITIES], expectCanvas: true },
  // ----- desktop drawer (wide screens: the fight fills the window, a tab pops a sheet up from the bottom) -----
  ...[['climb', 'tab-climb', 'panel-climb'], ['hero', 'tab-hero', 'panel-hero'], ['social', 'tab-social', 'panel-ranks']].map(([id, tab, panel]) => ({
    id: `drawer-${id}`, sizes: ['desktop', 'laptop-1366', 'desktop-1920', 'desktop-2560'], steps: [GEAR_READY, { hook: 'setFloor', args: [30] }, { tap: tab }, { wait: panel }], expect: [...SHELL, panel], expectCanvas: true,
  })),
  { id: 'drawer-closed', sizes: ['desktop', 'laptop-1280', 'laptop-1366', 'desktop-1920', 'desktop-2560'], steps: [GEAR_READY, { hook: 'setFloor', args: [30] }], expect: [...SHELL, ...ABILITIES, 'guard'], expectCanvas: true },
  // ----- progression states -----
  { id: 'mid-game', steps: [{ hook: 'setFloor', args: [46] }, { hook: 'grant', args: [1e12] }], expect: [...SHELL, 'unit-list', 'swap-allies', ...ABILITIES], expectCanvas: true },
  { id: 'late-game', steps: [{ js: POWER_UP }, { hook: 'grantEmbers', args: [500] }, { hook: 'setFloor', args: [140] }, { hook: 'grant', args: [1e45] }], expect: [...SHELL, 'unit-list', ...ABILITIES], expectCanvas: true },

  // ----- positive control (always runs once per run unless --no-control): every planted fault MUST be flagged -----
  {
    id: 'planted-fault', control: true, game: false, path: '/__vqa__/planted.html', sizes: ['iphone-402'],
    expect: ['planted-ok', 'planted-hidden'],
    planted: [
      { check: 'overlap', selector: 'planted-overlap' },
      { check: 'clipped-text', selector: 'planted-clip' },
      { check: 'missing-asset', selector: 'planted-img' },
      { check: 'expected-visible', selector: 'planted-hidden' },
    ],
  },
];

// Screen sizes. engine = the default browser for that size (--engines overrides it for every size). safe = the &safe=T,B
// insets the Home Screen app has there (ASSUMED values, same as tests/e2e/layout.ts SAFE_INSETS); a Safari tab has none.
export const SIZES = {
  'iphone-402': { w: 402, h: 874, touch: true, safe: [59, 34], engine: 'webkit' },
  'iphone-375': { w: 375, h: 667, touch: true, safe: [20, 0], engine: 'webkit' },
  'iphone-440': { w: 440, h: 956, touch: true, safe: [59, 34], engine: 'webkit' },
  'safari-402': { w: 402, h: 681, screenH: 874, touch: true, safe: [0, 0], engine: 'webkit' },
  desktop: { w: 1440, h: 900, touch: false, engine: 'chromium' },
  // v0.2 desktop slice sizes (not in the default set): --sizes laptop-1366,desktop-1920
  'laptop-1280': { w: 1280, h: 720, touch: false, engine: 'chromium' },
  'laptop-1366': { w: 1366, h: 768, touch: false, engine: 'chromium' },
  'desktop-1920': { w: 1920, h: 1080, touch: false, engine: 'chromium' },
  'desktop-2560': { w: 2560, h: 1440, touch: false, engine: 'chromium' },
};
export const DEFAULT_SIZES = ['iphone-402', 'iphone-375', 'iphone-440', 'safari-402', 'desktop'];
/** URL params every game scene boots with: the test hook, no live ticking (deterministic), a pinned backing scale, the High tier
 *  (PERF-BUDGET: the default on the target phones). */
export const BASE_PARAMS = { test: 1, paused: 1, rscale: 2, gfx: 'high' }; // gfx=<preset> also exposes window.__skyFx (enemy bounds, ground line)
/** localStorage seeded before every game scene (a scene's own `storage` replaces it). The one-time "Add to Home Screen" tip
 *  toast lands 600 ms after boot, so it would make every screenshot timing-dependent; the install-tip scene shows it. */
export const BASE_STORAGE = { 'skyreach.ui': '{"welcomedHome":true}' };
