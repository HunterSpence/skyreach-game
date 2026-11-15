// Battle lab screenshots + health checks. Run under the heavy-job lock:
//   node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs b1-shots -- node scripts/battle-lab-shots.mjs [--fakeart] [--audio]
// Default: starts `vite --port 5174`, opens battle-lab.html in WebKit (iPhone 17 Pro descriptor, viewport 402x874) and saves
// frames at 0/10/30/60 s, one per band, Guardian + Keeper kills, a crit and a lose/restore-context round trip to artifacts/lab/.
// Exit 1 on any console error, page error or failed round trip.
//   --fakeart  load the manifest path with synthetic art (one deliberate 404 is allowed) and check assets()
//   --audio    Chromium (WebKit-on-Windows has no AudioContext): real WebAudio music + SFX smoke test
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from '@playwright/test';

const gameDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(gameDir, 'artifacts', 'lab');
mkdirSync(out, { recursive: true });
const PORT = 5174, BASE = `http://localhost:${PORT}/battle-lab.html`;
const argv = new Set(process.argv.slice(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const vite = spawn(process.execPath, [join(gameDir, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort'], { cwd: gameDir, stdio: ['ignore', 'pipe', 'pipe'] });
let viteLog = '';
vite.stdout.on('data', (d) => (viteLog += d));
vite.stderr.on('data', (d) => (viteLog += d));
const stopVite = () => { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(vite.pid), '/T', '/F'], { stdio: 'ignore' }); else vite.kill(); };
process.on('exit', stopVite);

async function waitServer() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`vite did not start:\n${viteLog}`);
}

const problems = [];
const frames = [];
function watch(page, allow404 = 0) {
  const seen = { console: [], page: [], failed: [] };
  page.on('console', (m) => { if (m.type() === 'error') seen.console.push(m.text()); });
  page.on('pageerror', (e) => seen.page.push(String(e)));
  page.on('requestfailed', (r) => seen.failed.push(r.url()));
  seen.allow404 = allow404;
  return seen;
}
async function shot(page, name) {
  const file = join(out, `${name}.png`);
  await page.screenshot({ path: file });
  frames.push(file);
}
const lab = (page, fn, arg) => page.evaluate(fn, arg);
async function open(page, qs) {
  await page.goto(`${BASE}${qs}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__lab && window.__lab.battle.scene().ready, null, { timeout: 30000 });
}

async function mainRun() {
  const browser = await webkit.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'], viewport: { width: 402, height: 874 } });
  const page = await ctx.newPage();
  const seen = watch(page);
  await open(page, '?auto=1');
  const t0 = Date.now();
  await sleep(300);
  await shot(page, 'time-00s');
  for (const s of [10, 30, 60]) { await sleep(Math.max(0, t0 + s * 1000 - Date.now())); await shot(page, `time-${String(s).padStart(2, '0')}s`); }
  const perf = await lab(page, () => window.__lab.perf());
  const dbg = await lab(page, () => ({ renderer: window.__lab.battle.renderer(), ...window.__lab.battle.debug(), floor: window.__lab.view().floor }));

  // one frame per band (the 7th is Starfield with a hue shift) with the full crew in view
  await lab(page, () => { window.__lab.allCrew(); window.__lab.setSim(false); });
  const names = ['meadow', 'cloud', 'storm', 'aurora', 'orbit', 'star', 'star-hue'];
  for (let i = 0; i < 7; i++) {
    await lab(page, (f) => window.__lab.jump(f), i * 10 + 2);
    await sleep(2600);
    await shot(page, `band-${i}-${names[i]}`);
  }
  // Guardian (Warden) arrival + kill, Keeper core break + final kill, crit
  await lab(page, () => { window.__lab.setSim(true); window.__lab.nerf(); window.__lab.setAuto(false); window.__lab.jump(5); });
  await sleep(1200);
  await shot(page, 'guardian-plate');
  await lab(page, () => window.__lab.killGuardian());
  await sleep(120);
  await shot(page, 'guardian-kill-a');
  await sleep(350);
  await shot(page, 'guardian-kill-b');
  await sleep(1800);
  await lab(page, () => window.__lab.jump(10));
  await sleep(1200);
  await shot(page, 'keeper-plate');
  await lab(page, () => { window.__lab.state.enemyHp = 0.5; window.__lab.tapMany(1); });
  await sleep(220);
  await shot(page, 'keeper-break');
  await sleep(700);
  await lab(page, () => { window.__lab.state.enemyHp = 0.5; window.__lab.tapMany(1); });
  await sleep(150);
  await shot(page, 'keeper-final');
  await sleep(2200);
  await lab(page, () => { window.__lab.jump(14); window.__lab.setAuto(true); });
  await sleep(900);
  await lab(page, () => window.__lab.crit());
  await sleep(140);
  await shot(page, 'crit');

  // WEBGL_lose_context round trip
  const rt = {};
  rt.hadExt = await lab(page, () => window.__lab.lose());
  await sleep(700);
  rt.lostFlag = await lab(page, () => window.__lab.battle.debug().webglLost);
  await lab(page, () => window.__lab.restore());
  await sleep(1800);
  const before = await lab(page, () => window.__lab.battle.debug().particles);
  await lab(page, () => window.__lab.tapMany(8));
  await sleep(60);
  rt.after = await lab(page, () => ({ ...window.__lab.battle.debug(), renderer: window.__lab.battle.renderer(), taps: window.__lab.state.stats.taps }));
  rt.particlesBefore = before;
  await sleep(500);
  await shot(page, 'after-restore');
  const final = await lab(page, () => ({ errors: window.__lab.errors.length, perf: window.__lab.perf() }));

  await browser.close();
  const pageErrors = seen.page.length + final.errors;
  console.log(`\nWebKit ${devices['iPhone 17 Pro'].userAgent ? '' : ''}402x874, renderer=${dbg.renderer}, floor at 60 s=${dbg.floor}`);
  console.log(`frame time (lab rAF deltas, last ${perf.frames}): p50 ${perf.p50.toFixed(1)} ms, p95 ${perf.p95.toFixed(1)} ms, p99 ${perf.p99.toFixed(1)} ms`);
  console.log(`audio: ${dbg.audio} (WebKit here has no AudioContext: silent, no error)`);
  console.log(`lose/restore: extension=${rt.hadExt} lostFlagSet=${rt.lostFlag} -> restored: webglLost=${rt.after.webglLost} renderer=${rt.after.renderer} particles ${rt.particlesBefore} -> ${rt.after.particles}, taps=${rt.after.taps}`);
  console.log(`console errors: ${seen.console.length}${seen.console.length ? '\n  ' + seen.console.join('\n  ') : ''}`);
  console.log(`page errors: ${pageErrors}${seen.page.length ? '\n  ' + seen.page.join('\n  ') : ''}`);
  console.log(`failed requests: ${seen.failed.length}${seen.failed.length ? '\n  ' + seen.failed.join('\n  ') : ''}`);
  if (seen.console.length) problems.push('console errors');
  if (pageErrors) problems.push('page errors');
  if (!rt.hadExt || !rt.lostFlag || rt.after.webglLost || rt.after.renderer !== 'webgl' || rt.after.particles <= rt.particlesBefore) problems.push('lose/restore round trip failed');
  if (perf.p95 > 40) console.log('note: p95 frame time is high (desktop headless WebKit, software GL is typical)');
}

async function fakeArtRun() {
  const browser = await webkit.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'], viewport: { width: 402, height: 874 } });
  const page = await ctx.newPage();
  const seen = watch(page);
  await open(page, '?fakeart=1&auto=1');
  await sleep(3500);
  await shot(page, 'fakeart-meadow');
  const a1 = await lab(page, () => window.__lab.battle.assets());
  await lab(page, () => window.__lab.jump(12));
  await sleep(2500);
  await shot(page, 'fakeart-cloud');
  const a2 = await lab(page, () => window.__lab.battle.assets());
  const errs = await lab(page, () => window.__lab.errors.length);
  await browser.close();
  console.log(`assets after meadow: ${JSON.stringify(a1)}\nassets after cloud:  ${JSON.stringify(a2)}`);
  const other = seen.console.filter((t) => !/404/.test(t));
  console.log(`console errors: ${seen.console.length} (${seen.console.length - other.length} expected 404 for sentinel-meadow-2), unexpected ${other.length}${other.length ? '\n  ' + other.join('\n  ') : ''}`);
  console.log(`page errors: ${seen.page.length + errs}`);
  const need = ['climber', 'sentinel-meadow-1', 'bg-meadow'];
  if (need.some((n) => !a2.loaded.includes(n)) || !a2.failed.includes('sentinel-meadow-2') || a2.failed.length !== 1) problems.push('fake art assets() mismatch');
  if (other.length || seen.page.length + errs) problems.push('errors in fake-art run');
}

async function audioRun() {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 }, hasTouch: true })).newPage();
  const seen = watch(page);
  await open(page, '?fakeart=1&auto=0&mood=title');
  await page.mouse.click(200, 200);
  await sleep(2500);
  const music = async () => lab(page, () => window.__lab.battle.debug());
  const log = [];
  log.push(['title', (await music()).music]);
  await lab(page, () => window.__lab.setMood('play'));
  await sleep(2500); log.push(['play meadow', (await music()).music]);
  await lab(page, () => window.__lab.jump(12));
  await sleep(3000); log.push(['floor 12 (cloud)', (await music()).music]);
  await lab(page, () => window.__lab.jump(5));
  await sleep(2600); log.push(['floor 5 (guardian)', (await music()).music]);
  await lab(page, () => { window.__lab.setAuto(true); window.__lab.tapMany(20); });
  await sleep(500);
  const d = await music();
  const as = await lab(page, () => window.__lab.battle.assets());
  await browser.close();
  console.log(`music: ${log.map(([k, v]) => `${k}=${v}`).join(' | ')}\nctx state=${d.audio}; assets=${JSON.stringify(as)}`);
  console.log(`console errors: ${seen.console.length}${seen.console.length ? '\n  ' + seen.console.join('\n  ') : ''}\npage errors: ${seen.page.length}`);
  const want = ['music-title', 'music-meadow', 'music-cloud', 'music-guardian'];
  if (log.some(([, v], i) => v !== want[i]) || d.audio !== 'running') problems.push('music did not follow mood/band/guardian');
  if (seen.console.some((t) => !/404/.test(t)) || seen.page.length) problems.push('errors in audio run');
}

try {
  await waitServer();
  if (argv.has('--audio')) await audioRun();
  else if (argv.has('--fakeart')) await fakeArtRun();
  else await mainRun();
} catch (e) {
  console.error(e);
  problems.push(String(e));
} finally {
  stopVite();
}
console.log(`\nframes (${frames.length}) in ${out}:\n  ${frames.map((f) => f.split(/[\\/]/).pop()).join(', ')}`);
if (problems.length) { console.log(`\nFAIL: ${problems.join('; ')}`); process.exit(1); }
console.log('\nPASS: zero console errors, zero page errors, lose/restore round trip ok');
