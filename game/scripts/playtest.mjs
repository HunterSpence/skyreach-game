/**
 * G9: a bot that plays the REAL Skyreach UI in WebKit at 402x874, with Playwright's page.clock accelerating time.
 *   node scripts/playtest.mjs --profile active|idle|casual --minutes N [--class id] [--seed N] [--viewport 402x874]
 *        [--shots 5] [--out dir] [--step sec] [--prebuilt] [--no-reload] [--plant cover|error (must FAIL)]
 *   node scripts/playtest.mjs --compare [--only casual]   UI vs the sim's seed-1 profile at 15/30/60 min (G9.4, +-10%)
 *   node scripts/playtest.mjs --matrix    Active/Idle/Casual (+ every class) -> artifacts/playtest/summary.md
 * Run it under the heavy-job lock: node ../heavy.mjs playtest -- node scripts/playtest.mjs ...
 *
 * Input is real: touchscreen taps on [data-testid=tap-area], buttons located by test id, hit-tested and tapped by coordinates.
 * window.__sky is READ for metrics and decisions only, never written. Time: the fake clock is frozen before the page loads and
 * moves only through page.clock.fastForward (one rAF per call, so a 0.5 s step costs ~32 ms real, whatever its length), always
 * in jumps < 60 s (OFFLINE_MIN_SECONDS) while playing live, so every frame is the live path; Casual gaps are real offline returns.
 * shortcut: ?test=1 pins the app's Rng to seed 1, so --seed only drives the bot's tap jitter and picks the sim seed for --compare.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devices, webkit } from '@playwright/test';
import { casualSessions, CASUAL, mulberry32, parseArgs, timelineHtml, Watchdog, withinTol } from '../tests/playtest/lib.mjs';

const GAME = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ART = join(GAME, 'artifacts', 'playtest');
const CLOCK_BASE = Math.floor(Date.UTC(2026, 10, 13, 12, 0, 0) / 16) * 16;
// step: game seconds per bot step (one fastForward each). decide: the sim profile's routine interval.
const PROFILES = {
  active: { taps: 5, abilities: true, every: 1, firstAt: 1, step: 0.5 },
  idle: { taps: 0, abilities: false, every: 60, firstAt: 60, step: 20 },
  casual: { taps: 2, abilities: true, every: 30, firstAt: 0, step: 0.5 },
};
const STALL_BEFORE_REFORGE = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtDur = (s) => `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, '0')}s`;

// ---------- vite preview ----------
const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

async function startServer(prebuilt) {
  if (!prebuilt) {
    const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const b = spawnSync(process.execPath, [npmCli, 'run', 'build'], { cwd: GAME, stdio: ['ignore', 'ignore', 'inherit'] });
    if (b.status !== 0) throw new Error('npm run build failed');
  }
  const port = await freePort();
  const child = spawn(process.execPath, [join(GAME, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(port), '--strictPort'], { cwd: GAME, stdio: 'ignore' });
  const url = `http://localhost:${port}`;
  const stop = () => { if (child.pid) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' }); };
  process.on('exit', stop);
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return { url, stop };
    await sleep(300);
  }
  stop();
  throw new Error('vite preview did not come up');
}

// ---------- page-side helpers (survive reloads: addInitScript) ----------
function installPageHelpers() {
  const q = (id) => document.querySelector(`[data-testid="${id}"]`);
  const shown = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  /** Where a real finger would land on `el` (+ offset), or why it could not: hidden, disabled, off-screen or covered. */
  const loc = (el, dx = 0, dy = 0, scroll = true) => {
    if (!shown(el)) return { ok: false, why: 'hidden' };
    if (el.disabled) return { ok: false, why: 'disabled' };
    if (scroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2 + dx, y = r.top + r.height / 2 + dy;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return { ok: false, why: 'offscreen' };
    const top = document.elementFromPoint(x, y);
    if (!top || !(top === el || el.contains(top))) return { ok: false, why: `covered by ${top?.getAttribute?.('data-testid') ?? top?.className ?? top?.tagName}` };
    return { ok: true, x, y };
  };
  const toasts = [];
  let last = '';
  new MutationObserver(() => {
    const el = q('toast');
    if (!el || el.hidden) { last = ''; return; }
    if (el.textContent && el.textContent !== last) { last = el.textContent; toasts.push({ now: Date.now(), text: last }); }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
  window.__pt = { q, shown, loc, locId: (id) => loc(q(id)), toasts };
}

/** One read of everything the bot decides on. READ ONLY. `j` = tap jitter as fractions of the tap area. */
function readAll(j) {
  const { q, shown, loc, toasts } = window.__pt;
  const sky = window.__sky;
  const s = sky.state(), v = sky.view();
  const tapEl = q('tap-area');
  const tr = tapEl ? tapEl.getBoundingClientRect() : { width: 0, height: 0 };
  const ab = {};
  for (const id of Object.keys(v.abilities)) ab[id] = v.abilities[id].ready && v.abilities[id].unlocked ? loc(q(`ability-${id}`), 0, 0, false) : null;
  // v0.2 nav: Summit is a sub-tab of Climb (both read selected while it shows), so the sub-tab is checked first
  const tab = ['summit', 'climb', 'atlas', 'hero', 'social', 'menu'].find((t) => q(`tab-${t}`)?.getAttribute('aria-selected') === 'true') ?? null;
  return {
    now: Date.now(),
    s: {
      floor: s.floor, best: s.bestFloor, climbBest: s.climbBestFloor, gold: s.gold, embers: s.embers, sparks: s.sparks,
      levels: [s.climberLevel, ...Object.values(s.crew)], boons: s.boons.length, picks: s.atlas?.path.length ?? 0, points: s.atlas?.points ?? 0,
      taps: s.stats.taps, kills: s.stats.kills,
      gKills: s.stats.guardianKills, gFails: s.stats.guardianFails, climbs: s.stats.climbs, play: s.stats.playSeconds, farming: s.farming,
      summit: Object.values(s.summit).join(','),
    },
    v: {
      canReforge: v.canReforge, reforgeSparks: v.reforgeSparks, offer: v.boonOffer ? v.boonOffer.map((o) => o.id) : null,
      abReady: Object.keys(v.abilities).filter((id) => v.abilities[id].ready && v.abilities[id].unlocked),
      summitAff: Object.entries(v.summit).filter(([, x]) => x.affordable && x.nextCost !== null).map(([id, x]) => [id, x.nextCost]),
      unlocked: v.units.filter((u) => u.unlocked).length + Object.values(v.abilities).filter((a) => a.unlocked).length,
      classes: v.classes ? v.classes.map((c) => c.id) : null, dragon: v.dragon ? `${v.dragon.stage}:${v.dragon.level}` : null,
      reach: v.atlas ? v.atlas.nodes.filter((n) => n.state === 'reachable').map((n) => n.id) : [],
    },
    ui: {
      tab, welcome: shown(q('welcome-back')), sheet: shown(q('boon-offer')), picker: shown(q('class-picker')), atlas: shown(q('atlas')),
      tap: tapEl ? loc(tapEl, j[0] * tr.width, j[1] * tr.height, false) : { ok: false, why: 'no tap-area' }, ab,
    },
    toasts: toasts.splice(0),
  };
}

// ---------- one run ----------
async function runOne(browser, base, o) {
  const P = PROFILES[o.profile];
  const totalSec = o.minutes * 60;
  const step = o.step ?? P.step;
  if (step >= 60) throw new Error('--step must stay under 60 s (the offline path starts there)');
  const [vw, vh] = o.viewport.split('x').map(Number);
  const out = resolve(o.out);
  mkdirSync(out, { recursive: true });
  const rng = mulberry32(o.seed);

  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'], viewport: { width: vw, height: vh }, screen: { width: vw, height: vh }, baseURL: base });
  const page = await ctx.newPage();
  const errors = [];
  const failures = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()} (${m.location().url})`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('crash', () => failures.push('page crashed'));
  await page.addInitScript(installPageHelpers);
  // Test the test: --plant cover (an invisible full-screen layer over the game) or --plant error must make the run FAIL.
  if (o.plant === 'cover') await page.addInitScript(() => addEventListener('DOMContentLoaded', () => { const x = document.createElement('div'); x.style.cssText = 'position:fixed;inset:0;z-index:99999'; document.body.append(x); }));
  if (o.plant === 'error') await page.addInitScript(() => setTimeout(() => console.error('planted fault'), 100));

  // Frozen before the page loads: game time is exactly what the bot advances.
  await page.clock.install({ time: CLOCK_BASE });
  await page.clock.pauseAt(CLOCK_BASE + 1000);
  const q = new URLSearchParams({ test: '1', atlas: '1' }); // v0.2: the Sky Atlas opens on its own when a pick is earned
  if (o.class) q.set('class', o.class);
  const hook = () => page.waitForFunction(() => window.__sky !== undefined, null, { polling: 100, timeout: 30_000 });
  await page.goto(`/?${q}`);
  await hook();

  // ----- bookkeeping -----
  const wd = new Watchdog();
  const rows = [], events = [], shots = [], toasts = [];
  const counts = { reforges: 0, guardianKills: 0, guardianFails: 0, tapsSent: 0, tapsBlocked: {}, boons: 0, picks: 0, buys: 0, summitBuys: 0, abilities: { overdrive: 0, goldRush: 0, skyfall: 0 }, welcome: 0 };
  const marks = o.marks.map((m) => ({ ...m, best: null }));
  let T0 = null, t = 0, pd = null, d = null, acted = false;
  let lastClimbRise = 0, nextRow = 0, nextShot = o.shots > 0 ? 0 : Infinity, reloadDone = !o.reload, reloadInfo = null;
  let tapClock = 0, tapsDone = 0, tapsLostInReload = 0, nextDecision = P.firstAt;
  const fail = (msg) => { if (!failures.includes(msg)) { failures.push(msg); console.log(`  FAIL @${fmtDur(t)}: ${msg}`); } };
  const ev = (type, extra = {}) => events.push({ t: +t.toFixed(2), type, ...extra });

  async function read() {
    const j = [(rng() - 0.5) * 0.6, (rng() - 0.5) * 0.3]; // stays off the ability bar at the canvas bottom
    d = await page.evaluate(readAll, j);
    if (T0 === null) T0 = d.now;
    for (const x of d.toasts) { toasts.push({ t: +((x.now - T0) / 1000).toFixed(2), text: x.text }); ev('toast', { text: x.text }); }
    const s = d.s;
    if (pd) {
      if (s.gKills > pd.s.gKills) { counts.guardianKills += s.gKills - pd.s.gKills; ev('guardianKill', { floor: pd.s.floor }); }
      if (s.gFails > pd.s.gFails) { counts.guardianFails += s.gFails - pd.s.gFails; ev('guardianFail', { floor: pd.s.floor }); }
      if (d.v.unlocked > pd.v.unlocked) ev('unlock', { n: d.v.unlocked });
      if (d.v.dragon !== pd.v.dragon) ev('dragon', { from: pd.v.dragon, to: d.v.dragon });
      if (s.climbBest > pd.s.climbBest) lastClimbRise = t;
    }
    if (wd.life(t, `${s.kills}|${s.floor}|${s.climbs}|${s.best}`, acted)) fail('stuck: no progress and no legal action for 180 game-s');
    acted = false;
    pd = d;
    for (const m of marks) if (m.best === null && t + 1e-6 >= m.t) m.best = s.best;
    return d;
  }
  let liveSec = 0; // game seconds played live (offline gaps do not count toward stats.playSeconds)
  const advance = async (sec) => { await page.clock.fastForward(Math.round(sec * 1000)); t += sec; liveSec += sec; };
  const press = async (id, kind = id) => {
    const r = await page.evaluate((x) => window.__pt.locId(x), id);
    if (r.ok) await page.touchscreen.tap(r.x, r.y);
    if (wd.blocked(kind, t, r.ok)) fail(`${kind} blocked > 10 game-s (${r.why}) tapping ${id}`);
    return r;
  };
  async function ensureTab(tab) {
    if (d.ui.tab === tab) return;
    if (tab === 'summit' && d.ui.tab !== 'climb') { await press('tab-climb', 'tab'); await read(); } // its sub-tab shows inside Climb
    await press(`tab-${tab}`, 'tab');
    await read();
  }
  const row = () => ({
    min: +(t / 60).toFixed(3), t: +t.toFixed(1), floor: d.s.floor, bestFloor: d.s.best, climbBest: d.s.climbBest, gold: d.s.gold, embers: d.s.embers, sparks: d.s.sparks,
    levels: d.s.levels, abilities: { ...counts.abilities }, taps: d.s.taps, kills: d.s.kills, reforges: counts.reforges, boons: d.s.boons, picks: d.s.picks,
  });
  async function shot() {
    const file = `shot-${String(Math.round(t / 60)).padStart(4, '0')}.png`;
    await page.screenshot({ path: join(out, file), scale: 'css' });
    shots.push({ file, t: +t.toFixed(1), floor: d.s.floor });
  }

  // ----- v0.2 Sky Atlas: the sim's bot policy through the real chart (tap an island, then "Ride this current") -----
  const ROUTES = P.taps > 0 ? ['tempest', 'hearthguard', 'gilded', 'wyrmfire'] : ['hearthguard', 'wyrmfire', 'gilded', 'tempest'];
  async function pickNodes() {
    for (let i = 0; i < 24 && d.ui.atlas; i++) {
      if (d.s.points < 1 || !d.v.reach.length) { await press('atlas-close', 'atlas'); acted = true; await read(); break; }
      const id = ROUTES.map((r) => d.v.reach.find((x) => x.startsWith(r))).find(Boolean) ?? d.v.reach[0];
      const n = await page.evaluate((x) => window.__pt.loc(window.__pt.q(`atlas-node-${x}`), 0, 0, false), id); // no scrollIntoView: the chart pans by transform
      if (!n.ok) { if (wd.blocked('atlas', t, false)) fail(`atlas node ${id} blocked > 10 game-s (${n.why})`); await page.clock.fastForward(500); await read(); continue; }
      await page.touchscreen.tap(n.x, n.y);
      const before = d.s.picks;
      const r = await press('atlas-take', 'atlas');
      await page.clock.fastForward(1600); // the comet ride and the closing beat; live game time waits while the atlas is open
      acted = true;
      await read();
      if (r.ok && d.s.picks === before) fail(`atlas: took ${id} and the path did not grow`);
      else if (r.ok) { counts.picks++; wd.blocked('atlas', t, true); ev('atlasPick', { id }); }
    }
  }

  // ----- overlays: welcome-back and the class picker, cleared at once; stuck open > 10 game-s = FAIL -----
  async function clearOverlays() {
    if (d.ui.atlas && !d.ui.welcome && !d.ui.picker) await pickNodes();
    for (let i = 0; i < 12 && (d.ui.welcome || d.ui.picker); i++) {
      if (d.ui.welcome) { if (i === 0) { counts.welcome++; ev('welcome', { floor: d.s.floor }); } await press('welcome-dismiss', 'welcome'); }
      else await press(`class-option-${o.class ?? d.v.classes?.[0]}`, 'picker');
      acted = true;
      await read();
      if (d.ui.welcome || d.ui.picker) { await advance(1); await read(); }
    }
    if (d.ui.welcome || d.ui.picker) fail('an overlay stayed open > 10 game-s while the bot acted');
    if (d.ui.atlas) await pickNodes();
  }

  // ----- the sim profile's routine, through the UI -----
  async function decide() {
    if (d.v.offer && d.ui.sheet) {
      const id = d.v.offer[0];
      const r = await press('boon-option-0', 'boon');
      acted = true;
      await read();
      if (r.ok && d.v.offer?.[0] === id && d.ui.sheet) fail('Boon option 0 was tapped and the offer is still open');
      else if (r.ok) { counts.boons++; ev('boon', { id }); }
    }
    for (let i = 0; i < 20 && d.v.summitAff.length; i++) { // cheapest affordable Summit rank, until none
      const [id] = d.v.summitAff.reduce((a, b) => (b[1] < a[1] ? b : a));
      await ensureTab('summit');
      const before = d.s.summit;
      const r = await press(`summit-${id}`, 'summit');
      acted = true;
      await read();
      if (!r.ok || d.s.summit === before) break;
      counts.summitBuys++;
      ev('summit', { id });
    }
    if (d.v.canReforge && t - lastClimbRise >= STALL_BEFORE_REFORGE) {
      await ensureTab('summit');
      const before = d.s.climbs, floor = d.s.climbBest, sp = d.s.sparks;
      const a = await press('reforge-button', 'reforge');
      const b = a.ok ? await press('reforge-confirm', 'reforge') : a;
      acted = true;
      await read();
      if (b.ok && d.s.climbs > before) { counts.reforges++; lastClimbRise = t; ev('reforge', { climbBest: floor, sparks: [sp, d.s.sparks] }); }
      else if (b.ok) fail(`the two-step Reforge confirm was tapped and nothing reforged (climbs ${before} -> ${d.s.climbs})`);
      if (d.ui.picker) await clearOverlays();
    }
    // best-value unit, one level per tap, while affordable (the sim's buyBestWhileAffordable)
    let prev = '';
    for (let i = 0; i < 300; i++) {
      const r = await page.evaluate(() => {
        const v = window.__sky.view();
        const u = v.bestBuy && v.units.find((x) => x.id === v.bestBuy);
        return u && u.affordable ? { id: u.id, level: u.level, ...window.__pt.locId(`buy-${u.id}`) } : null;
      });
      if (!r) break;
      if (d.ui.tab !== 'climb') { await ensureTab('climb'); continue; }
      if (!r.ok) { if (wd.blocked('buy', t, r.why === 'disabled')) fail(`buy-${r.id} blocked > 10 game-s (${r.why})`); break; }
      wd.blocked('buy', t, true);
      if (prev === `${r.id}:${r.level}`) { fail(`tapped buy-${r.id} at Lv ${r.level} and it did not rise`); break; }
      prev = `${r.id}:${r.level}`;
      await page.touchscreen.tap(r.x, r.y);
      counts.buys++;
      acted = true;
    }
    await read();
  }

  async function useAbilities() {
    for (const id of d.v.abReady) {
      const l = d.ui.ab[id];
      if (!l?.ok) { if (wd.blocked(`ability-${id}`, t, l?.why === 'disabled')) fail(`ability-${id} ready but blocked > 10 game-s (${l?.why})`); continue; }
      wd.blocked(`ability-${id}`, t, true);
      await page.touchscreen.tap(l.x, l.y);
      acted = true;
      await read();
      if (d.v.abReady.includes(id)) fail(`ability-${id} tapped and still ready`);
      else { counts.abilities[id]++; ev('ability', { id }); }
    }
  }

  async function tapsFor(sec) {
    tapClock += sec;
    const due = Math.floor(tapClock * P.taps + 1e-9);
    if (due <= tapsDone) return;
    if (!d.ui.tap.ok) {
      const why = d.ui.tap.why + (d.ui.sheet ? ' [boon sheet open]' : '') + (d.ui.atlas ? ' [atlas open]' : '') + (d.v.offer ? ' [offer pending]' : '');
      counts.tapsBlocked[why] = (counts.tapsBlocked[why] ?? 0) + due - tapsDone;
      if (wd.blocked('tap', t, false)) fail(`tap area blocked > 10 game-s (${d.ui.tap.why})`);
      tapsDone = due;
      return;
    }
    wd.blocked('tap', t, true);
    for (; tapsDone < due; tapsDone++) { await page.touchscreen.tap(d.ui.tap.x, d.ui.tap.y); counts.tapsSent++; }
  }

  async function reload() {
    const pre = d.s;
    await page.reload();
    await hook();
    const a = await page.evaluate(() => Date.now());
    await sleep(60);
    if ((await page.evaluate(() => Date.now())) !== a) await page.clock.pauseAt(Math.ceil((a + 400) / 16) * 16); // the clock came back running
    const now = await page.evaluate(() => Date.now());
    liveSec += (now - T0) / 1000 - t;
    t = (now - T0) / 1000;
    pd = null;
    await read();
    await clearOverlays();
    const s = d.s;
    const bad = [];
    for (const k of ['sparks', 'climbs', 'boons', 'summit']) if (s[k] !== pre[k]) bad.push(`${k} ${pre[k]} -> ${s[k]}`);
    if (JSON.stringify(s.levels) !== JSON.stringify(pre.levels) && s.climbs === pre.climbs) bad.push(`levels ${pre.levels} -> ${s.levels}`);
    if (s.best < pre.best - 1) bad.push(`best floor ${pre.best} -> ${s.best}`);
    if (s.play < pre.play - 6) bad.push(`play time ${pre.play.toFixed(1)} -> ${s.play.toFixed(1)}`);
    tapsLostInReload = pre.taps - s.taps; // taps are not saved between autosaves (5 s)
    reloadInfo = { at: +t.toFixed(1), tapsLost: tapsLostInReload, pre: { floor: pre.floor, best: pre.best, sparks: pre.sparks, gold: pre.gold }, post: { floor: s.floor, best: s.best, sparks: s.sparks, gold: s.gold }, bad };
    ev('reload', { bad });
    if (bad.length) fail(`save did not resume after a reload: ${bad.join('; ')}`);
    else console.log(`  reload at ${fmtDur(t)}: save resumed (floor ${pre.floor} -> ${s.floor}, best ${pre.best} -> ${s.best}, sparks ${pre.sparks} -> ${s.sparks})`);
  }

  async function tick() { // rows, shots and the reload, at the top of a step
    while (t + 1e-6 >= nextRow) { rows.push(row()); nextRow += 60; }
    if (t + 1e-6 >= nextShot) { await shot(); nextShot = (Math.floor(t / (o.shots * 60)) + 1) * o.shots * 60; }
    if (!reloadDone && t >= 0.4 * totalSec) { reloadDone = true; await reload(); }
  }

  // ----- v0.3 (INT-CORE): Guard some landings (the sim's skilled rule: 15% PERFECT, 50% GOOD on easy/normal, half on hard; never an
  // unblockable charge) through the app's test hook at the landing's exact game ms (fast-forwarded time is too coarse for a real
  // timed press), and rotate the ally pair after each Reforge so swapping runs through the core every climb. -----
  let guardedAt = -1;
  async function guardMaybe(dt) {
    if (P.taps <= 0) return; // the idle profile never touches the screen
    const n = await page.evaluate(() => {
      const s = window.__sky.state(), v = window.__sky.view(), x = v.party.next;
      return { landAt: (s.stats.playSeconds + x.landIn) * 1000, landIn: x.landIn, unblockable: x.unblockable, guard: x.guard, perfect: x.perfect, good: x.good, down: v.party.down, hook: typeof window.__sky.guard === 'function' };
    });
    if (!n.hook || n.down || n.unblockable || n.landIn > dt || Math.abs(n.landAt - guardedAt) < 1) return;
    guardedAt = n.landAt;
    const k = n.guard === 'hard' ? 0.5 : 1, roll = rng();
    const at = roll < 0.15 * k ? n.landAt : roll < 0.65 * k ? n.landAt + ((n.perfect + n.good) / 2) * 1000 : null;
    if (at === null) return;
    const res = await page.evaluate((ms) => (window.__sky.guard(ms) ?? []).map((e) => e.result ?? ''), at);
    counts.guards = (counts.guards ?? 0) + 1;
    ev('guard', { res: res.join(',') });
  }
  let swappedClimb = -1;
  async function swapAllies() {
    const r = await page.evaluate(() => {
      const s = window.__sky.state();
      const owned = Object.keys(s.roster.allies).filter((a) => s.roster.allies[a].owned);
      return { owned, active: s.roster.active, climbs: s.stats.climbs, hook: typeof window.__sky.setAllies === 'function' };
    });
    if (!r.hook || r.owned.length < 3 || r.climbs === swappedClimb) return;
    swappedClimb = r.climbs;
    const newest = r.owned.filter((a) => !r.active.includes(a)).pop();
    const pair = [r.active[0], newest];
    await page.evaluate((p) => window.__sky.setAllies(p), pair);
    const after = await page.evaluate(() => window.__sky.state().roster.active);
    if (after[1] !== newest) fail(`swap to ${pair.join('+')} did not apply (active ${after.join('+')})`);
    else { counts.swaps = (counts.swaps ?? 0) + 1; ev('swap', { pair }); }
  }

  async function live(until) {
    while (t + 1e-6 < until) {
      await clearOverlays();
      if (P.abilities) await useAbilities();
      if (t + 1e-6 >= nextDecision) { await decide(); await swapAllies(); nextDecision += P.every; }
      await tick();
      const dt = Math.min(step, until - t);
      await tapsFor(dt);
      await guardMaybe(dt);
      await advance(dt);
      await read();
    }
  }

  async function gap(sec) { // phone locked for `sec`: hidden, the clock jumps, visible again = a real offline return
    const vis = (v) => page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
      if (state === 'visible') window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      document.dispatchEvent(new Event('visibilitychange'));
    }, v);
    await vis('hidden');
    await page.clock.fastForward(Math.round(sec * 1000));
    t += sec;
    await vis('visible');
    acted = true; // coming back is the action: the stuck clock restarts
    await read();
    nextRow = Math.ceil(t / 60) * 60;
    rows.push(row());
    await clearOverlays();
  }

  // ----- play -----
  console.log(`playtest ${o.profile}${o.class ? '/' + o.class : ''} ${o.minutes} min at ${vw}x${vh}, step ${step}s -> ${out}`);
  const wall0 = Date.now();
  await read();
  const play0 = d.s.play;
  const sessions = o.profile === 'casual' ? casualSessions(totalSec).map((s) => [s, Math.min(s + CASUAL.sessionSec, totalSec)]) : [[0, totalSec]];
  for (const [from, to] of sessions) {
    if (from > t + 1e-6) await gap(from - t);
    nextDecision = o.profile === 'casual' ? t : nextDecision;
    await live(to);
  }
  if (t + 1e-6 < totalSec) await gap(totalSec - t);
  await read();
  rows.push(row());
  if (o.shots > 0) await shot();
  const realSec = (Date.now() - wall0) / 1000;

  // ----- verdict -----
  const drift = d.s.play - play0 - liveSec;
  if (Math.abs(drift) > 1) fail(`game clock drifted ${drift.toFixed(2)} s from the fake clock`);
  const loss = counts.tapsSent ? 1 - (d.s.taps + tapsLostInReload) / counts.tapsSent : 0;
  if (counts.tapsSent > 50 && loss > 0.02) fail(`${(loss * 100).toFixed(1)}% of ${counts.tapsSent} taps never reached the engine`);
  if (errors.length) fail(`${errors.length} console/page error(s)`);
  const verdict = failures.length === 0 ? 'PASS' : 'FAIL';
  const result = {
    verdict, profile: o.profile, class: o.class ?? null, seed: o.seed, viewport: o.viewport, minutes: o.minutes, step, gameSec: totalSec, realSec,
    speedup: totalSec / realSec, bestFloor: d.s.best, floor: d.s.floor, counts, marks: Object.fromEntries(marks.map((m) => [m.label, m.best])),
    reload: reloadInfo, drift, errors, failures, shots, toasts: toasts.length, rows, events,
  };
  writeFileSync(join(out, 'run.json'), JSON.stringify(result, null, 1));
  writeFileSync(join(out, 'timeline.html'), timelineHtml(result));
  console.log(`  ${verdict} ${o.profile}${o.class ? '/' + o.class : ''}: best floor ${d.s.best} (floor ${d.s.floor}) | reforges ${counts.reforges} | guardians ${counts.guardianKills} won / ${counts.guardianFails} lost | atlas picks ${counts.picks} | buys ${counts.buys} | taps ${counts.tapsSent} (skipped ${JSON.stringify(counts.tapsBlocked)}) | errors ${errors.length} | failures ${failures.length}`);
  console.log(`  speed-up x${result.speedup.toFixed(1)}: ${(totalSec / 60).toFixed(0)} game-min in ${fmtDur(realSec)} real | drift ${drift.toFixed(2)}s | marks ${JSON.stringify(result.marks)}`);
  await ctx.close();
  return result;
}

// ---------- sim reference (seed 1 or --seed), the same Bot that `npm run sim` uses ----------
async function simMarks(profile, seed, totalSec, marks) {
  const { tsImport } = await import('tsx/esm/api');
  const here = import.meta.url;
  const { ACTIVE, IDLE, CASUAL: CAS, Bot } = await tsImport('../sim/bot.ts', here);
  const E = await tsImport('../src/core/engine.ts', here);
  const { TICK } = await tsImport('../src/core/balance.ts', here);
  const got = {};
  if (profile === 'casual') {
    const b = new Bot(CAS, seed);
    casualSessions(totalSec).forEach((start, i) => {
      if (start > 0) { E.elapse(b.s, start - b.t, b.r); b.t = start; b.lastClimbRise = b.t; b.nextDecision = b.t; }
      b.play(Math.min(CASUAL.sessionSec, totalSec - start), TICK);
      got[`S${i + 1}`] = b.s.bestFloor;
    });
    if (totalSec > b.t) E.elapse(b.s, totalSec - b.t, b.r);
    got.end = b.s.bestFloor;
    return got;
  }
  const b = new Bot(profile === 'idle' ? IDLE : ACTIVE, seed);
  for (const m of marks) { b.play(m.t - b.t, TICK); got[m.label] = b.s.bestFloor; }
  return got;
}

const marksFor = (profile, totalSec) => profile === 'casual'
  ? [...casualSessions(totalSec).map((s, i) => ({ label: `S${i + 1}`, t: Math.min(s + CASUAL.sessionSec, totalSec) })), { label: 'end', t: totalSec }]
  : [15, 30, 60].filter((m) => m * 60 <= totalSec).map((m) => ({ label: `${m}`, t: m * 60 }));

async function compare(browser, base, o, dir, only) {
  const rowsOut = [];
  const notes = [];
  let bad = 0;
  for (const profile of ['active', 'idle', 'casual'].filter((p) => !only || only.includes(p))) {
    const minutes = profile === 'casual' ? 1440 : 60;
    const marks = marksFor(profile, minutes * 60);
    const ui = await runOne(browser, base, { ...o, profile, minutes, marks, out: join(dir, profile) });
    if (ui.verdict !== 'PASS') bad++;
    const sim = await simMarks(profile, o.seed, minutes * 60, marks);
    for (const m of marks) {
      const pass = withinTol(ui.marks[m.label], sim[m.label]);
      if (!pass) {
        bad++;
        // Diagnosis only (the verdict stays): is the sim's seed-1 value itself an outlier? Seeds 1-20 of the same sim bot.
        const all = [];
        for (let seed = 1; seed <= 20; seed++) all.push((await simMarks(profile, seed, minutes * 60, marks))[m.label]);
        all.sort((a, b) => a - b);
        notes.push(`${profile} ${m.label}: UI ${ui.marks[m.label]} vs sim seed ${o.seed} ${sim[m.label]}; sim seeds 1-20 give min ${all[0]} / median ${all[9]} / max ${all[19]}`);
      }
      rowsOut.push(`| ${profile} | ${m.label}${profile === 'casual' ? '' : ' min'} | ${ui.marks[m.label]} | ${sim[m.label]} | ${(((ui.marks[m.label] - sim[m.label]) / sim[m.label]) * 100).toFixed(1)}% | ${pass ? 'PASS' : 'FAIL'} |`);
    }
  }
  const table = ['| profile | checkpoint | UI best floor | sim best floor | diff | +-10% |', '|---|---|---|---|---|---|', ...rowsOut].join('\n');
  console.log(`\nG9.4 sim vs UI (sim seed ${o.seed}; the app Rng is pinned to 1 in test mode)\n${table}${notes.length ? '\nFAIL diagnosis (verdict unchanged):\n  ' + notes.join('\n  ') : ''}`);
  writeFileSync(join(dir, 'compare.md'), `${table}\n${notes.map((n) => `\n- ${n}`).join('')}\n`);
  return bad ? 1 : 0;
}

async function matrix(browser, base, o, dir) {
  const probe = await browser.newPage({ baseURL: base });
  await probe.goto('/?test=1');
  await probe.waitForFunction(() => window.__sky !== undefined, null, { polling: 100 });
  const classes = await probe.evaluate(() => window.__sky.view().classes?.map((c) => c.id) ?? []);
  await probe.close();
  const mm = args.minutes ? Number(args.minutes) : null; // --minutes shortens every job (a smoke run); default 60 / 60 / one day
  const jobs = [['active', null, mm ?? 60], ['idle', null, mm ?? 60], ['casual', null, mm ?? 1440], ...classes.map((c) => ['active', c, mm ?? 60])];
  const res = [];
  for (const [profile, cls, minutes] of jobs) {
    res.push(await runOne(browser, base, { ...o, profile, class: cls, minutes, marks: marksFor(profile, minutes * 60), out: join(dir, `${profile}${cls ? '-' + cls : ''}`) }));
  }
  const table = ['| profile | class | game-min | best floor | reforges | guardians won/lost | errors | failures | speed-up | real | verdict |', '|---|---|---|---|---|---|---|---|---|---|---|',
    ...res.map((r) => `| ${r.profile} | ${r.class ?? '-'} | ${r.gameSec / 60} | ${r.bestFloor} | ${r.counts.reforges} | ${r.counts.guardianKills}/${r.counts.guardianFails} | ${r.errors.length} | ${r.failures.length} | x${r.speedup.toFixed(1)} | ${fmtDur(r.realSec)} | ${r.verdict} |`)].join('\n');
  mkdirSync(ART, { recursive: true });
  writeFileSync(join(ART, 'summary.md'), `# Playtest matrix ${new Date().toISOString()}\n\n${table}\n\nClasses detected from view.classes: ${classes.length ? classes.join(', ') : 'none yet'}\n`);
  console.log(`\n${table}\nwritten ${join(ART, 'summary.md')}`);
  return res.every((r) => r.verdict === 'PASS') ? 0 : 1;
}

// ---------- main ----------
const args = parseArgs(process.argv.slice(2));
const profile = args.profile ?? 'active';
if (!PROFILES[profile]) { console.error(`--profile must be one of ${Object.keys(PROFILES)}`); process.exit(64); }
const minutes = Number(args.minutes ?? (profile === 'casual' ? 1440 : 60));
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
const base = {
  profile, minutes, class: args.class ?? null, seed: Number(args.seed ?? 1), viewport: args.viewport ?? '402x874', shots: Number(args.shots ?? 5),
  step: args.step ? Number(args.step) : undefined, plant: args.plant, reload: !args['no-reload'], marks: marksFor(profile, minutes * 60),
  out: args.out ?? join(ART, `${profile}${args.class ? '-' + args.class : ''}-${minutes}m-${stamp}`),
};
let code = 1;
const server = await startServer(Boolean(args.prebuilt));
const browser = await webkit.launch();
try {
  const sub = (name) => join(ART, `${name}-${stamp}`);
  if (args.compare) code = await compare(browser, server.url, base, args.out ?? sub('compare'), args.only?.split(','));
  else if (args.matrix) code = await matrix(browser, server.url, base, args.out ?? sub('matrix'));
  else code = (await runOne(browser, server.url, base)).verdict === 'PASS' ? 0 : 1;
} catch (e) {
  console.error(e);
} finally {
  await browser.close().catch(() => {});
  server.stop();
}
process.exit(code);
