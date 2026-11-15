#!/usr/bin/env node
// vqa: fast parallel visual QA. One vite preview, one browser process per engine, many contexts in a work queue.
// usage: npm run vqa -- [--scenes <glob|a,b>] [--sizes a,b] [--engines webkit,chromium] [--concurrency 6] [--out DIR]
//        [--dpr 2] [--no-build] [--base-url URL] [--no-sheets] [--no-control] [--self-test] [--list]
// Docs: docs/qa/vqa.md
import { chromium, devices, webkit } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { annotate, layoutSnapshot, pageChecks } from './vqa/checks.mjs';
import { decodePng, regionStats } from './vqa/png.mjs';
import { writeReport } from './vqa/report.mjs';
import { BASE_PARAMS, BASE_STORAGE, DEFAULT_SIZES, SCENES, SIZES } from './vqa/scenes.mjs';

const GAME = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(GAME, 'tests', 'vqa-fixtures');
const { values: o } = parseArgs({
  options: {
    scenes: { type: 'string' }, sizes: { type: 'string' }, engines: { type: 'string' }, concurrency: { type: 'string', default: '6' },
    out: { type: 'string', default: join(GAME, 'out') }, dpr: { type: 'string', default: '2' }, 'base-url': { type: 'string' },
    'no-build': { type: 'boolean' }, 'no-sheets': { type: 'boolean' }, 'no-control': { type: 'boolean' }, 'self-test': { type: 'boolean' }, list: { type: 'boolean' },
  },
});
const list = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : null);
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
const pick = (pats) => SCENES.filter((s) => !s.control && (!pats || pats.some((p) => globRe(p).test(s.id))));

if (o.list) { for (const s of SCENES) console.log(`${s.id}${s.control ? ' (control)' : ''}  expect: ${(s.expect ?? []).join(', ')}`); process.exit(0); }

const sizeIds = list(o.sizes) ?? DEFAULT_SIZES;
for (const id of sizeIds) if (!SIZES[id]) { console.error(`unknown size ${id}; known: ${Object.keys(SIZES).join(', ')}`); process.exit(64); }
const engines = list(o.engines);
const scenes = o['self-test'] ? [] : pick(list(o.scenes));
const controls = o['no-control'] ? [] : SCENES.filter((s) => s.control);
if (!scenes.length && !controls.length) { console.error('no scenes match'); process.exit(64); }
const conc = Math.max(1, Number(o.concurrency) || 6), dpr = Number(o.dpr) || 2;

// ---------- tasks: scene x size x engine ----------
const tasks = [];
for (const sc of [...controls, ...scenes]) for (const sz of sc.sizes ?? sizeIds) for (const engine of engines ?? [SIZES[sz].engine]) {
  if (!SIZES[sz]) continue;
  tasks.push({ id: `${sc.id}__${sz}__${engine}`, scene: sc, size: sz, engine });
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
mkdirSync(o.out, { recursive: true });
if (!existsSync(join(o.out, '.gitignore'))) writeFileSync(join(o.out, '.gitignore'), '*\n'); // run output never lands in git
const RUN = resolve(o.out, `vqa-${stamp}`);
for (const d of ['shots', 'annotated', 'sheets']) mkdirSync(join(RUN, d), { recursive: true });

// ---------- server: build + one vite preview (or an existing --base-url) ----------
const T0 = performance.now();
const vite = join(GAME, 'node_modules', 'vite', 'bin', 'vite.js');
let server = null, baseURL = o['base-url'];
if (!baseURL) {
  if (!o['no-build']) execFileSync(process.execPath, [vite, 'build', '--logLevel', 'error'], { cwd: GAME, stdio: 'inherit' });
  const port = Number(process.env.PW_PORT) || (await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }));
  server = spawn(process.execPath, [vite, 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: GAME, stdio: 'ignore' });
  baseURL = `http://127.0.0.1:${port}`;
  const until = Date.now() + 30_000;
  for (;;) { // wait for the server's first 200 (a signal, not a sleep)
    try { if ((await fetch(baseURL)).ok) break; } catch {}
    if (Date.now() > until) { console.error('vite preview did not come up'); server.kill(); process.exit(1); }
    await new Promise((r) => setTimeout(r, 100));
  }
}
const gitSha = (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: GAME }).toString().trim(); } catch { return '?'; } })();
const T1 = performance.now();

// ---------- browsers: one process per engine ----------
const ENGINES = { webkit, chromium };
const browsers = {};
const browserFor = (e) => (browsers[e] ??= ENGINES[e].launch());
const iphone = (({ defaultBrowserType, ...d }) => d)(devices['iPhone 17 Pro']);
const ctxOpts = (sz) => {
  const s = SIZES[sz];
  return { ...(s.touch ? iphone : {}), viewport: { width: s.w, height: s.h }, screen: { width: s.w, height: s.screenH ?? s.h }, deviceScaleFactor: s.touch ? dpr : 1, serviceWorkers: 'block', baseURL, reducedMotion: 'no-preference' };
};
const urlFor = (sc, sz) => {
  if (sc.path) return sc.path;
  const q = new URLSearchParams({ ...BASE_PARAMS, ...(sc.params ?? {}) });
  const safe = SIZES[sz].safe;
  if (safe && (safe[0] || safe[1])) q.set('safe', safe.join(','));
  return `/?${q}`;
};
const tidSel = (t) => `[data-testid="${t}"]`;
const fnSrc = (f) => `(${f})()`; // a page function given as source text or as a function

async function runStep(page, st) {
  if (st.tab) { await page.locator(tidSel(`tab-${st.tab}`)).click({ timeout: 5000 }); await page.locator(tidSel(`panel-${st.tab}`)).waitFor({ state: 'visible', timeout: 5000 }); }
  else if (st.tapUntil) {
    for (let i = 0; i < (st.max ?? 40); i++) { if (await page.evaluate(fnSrc(st.js))) return; await page.locator(tidSel(st.tapUntil)).click({ timeout: 5000, force: true }); }
    if (!(await page.evaluate(fnSrc(st.js)))) throw new Error(`tapUntil ${st.tapUntil}: condition not reached after ${st.max ?? 40} taps`);
  } else if (st.tap) await page.locator(tidSel(st.tap)).first().click({ timeout: 5000 });
  else if (st.hook) await page.evaluate(([n, a]) => window.__sky[n](...a), [st.hook, st.args ?? []]);
  else if (st.js) await page.evaluate(fnSrc(st.js));
  else if (st.wait) await page.locator(tidSel(st.wait)).first().waitFor({ state: 'visible', timeout: 8000 });
  else throw new Error(`unknown step ${JSON.stringify(st)}`);
}

const now = () => performance.now();
async function runTask(t) {
  const { scene: sc, size } = t, s = SIZES[size];
  const ts = now(), F = [], add = (check, severity, msg, extra = {}) => F.push({ check, severity, msg, selector: null, text: null, rects: [], ...extra });
  const ctx = await (await browserFor(t.engine)).newContext(ctxOpts(size));
  const page = await ctx.newPage();
  const net = { inflight: 0, last: now() }, errs = { console: [], page: [], failed: [] };
  page.on('request', () => { net.inflight++; net.last = now(); });
  const fin = () => { net.inflight = Math.max(0, net.inflight - 1); net.last = now(); };
  page.on('requestfinished', fin);
  page.on('requestfailed', (r) => { fin(); errs.failed.push({ url: r.url(), why: r.failure()?.errorText ?? 'failed' }); });
  page.on('response', (r) => { if (r.status() >= 400) errs.failed.push({ url: r.url(), why: `HTTP ${r.status()}` }); });
  page.on('console', (m) => { if (m.type() === 'error') errs.console.push(`${m.text()} (${m.location().url})`); });
  page.on('pageerror', (e) => errs.page.push(e.message));
  if (sc.path?.startsWith('/__vqa__/')) await page.route('**/__vqa__/**', (route) => {
    const f = join(FIXTURES, new URL(route.request().url()).pathname.replace('/__vqa__/', ''));
    return existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404, body: 'not found' });
  });
  if (sc.game !== false) await page.addInitScript((kv) => { try { for (const [k, v] of Object.entries(kv)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch {} }, sc.storage ?? BASE_STORAGE);
  const png = `shots/${t.id}.png`;
  let res = null, shot = null, annotated = null, ready = 0;
  try {
    await page.goto(urlFor(sc, size), { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (sc.game !== false) await page.waitForFunction(() => window.__sky !== undefined && window.__skyReady !== false, null, { timeout: 30_000 });
    for (const [i, st] of (sc.steps ?? []).entries()) {
      try { await runStep(page, st); } catch (e) { add('setup', 'error', `step ${i + 1} ${JSON.stringify(st).slice(0, 80)} failed: ${String(e.message).split('\n')[0]}`); }
    }
    // Ready = every expected id visible (bounded), the network quiet for 150 ms with the art settled, one-shot animations done,
    // fonts in, 2 frames.
    await Promise.all((sc.expect ?? []).map((tid) => page.locator(tidSel(tid)).first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {})));
    // Art: the sprite requests start only after the manifest is parsed, so a busy CPU can open a quiet gap first. For the game,
    // also require the hook's loaded+failed asset count to be non-zero and unchanged across a quiet window.
    const assetN = () => page.evaluate(() => { try { const a = window.__sky?.assets?.(); return a ? a.loaded.length + a.failed.length : -1; } catch { return -1; } });
    for (let end = now() + 8000, prevN = -2; now() < end;) {
      if (net.inflight === 0 && now() - net.last >= 150) {
        const n = sc.game === false ? -1 : await assetN();
        if (n === -1 || (n > 0 && n === prevN && net.inflight === 0)) break;
        prevN = n;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))),
      new Promise((r) => setTimeout(r, 3000)),
    ]).then(() => document.fonts?.ready).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    ready = now() - ts;
    const snap1 = await page.evaluate(layoutSnapshot), tSnap = now();
    shot = await page.screenshot({ path: join(RUN, png) });
    res = await page.evaluate(pageChecks, { expect: sc.expect ?? [], touch: !!s.touch, safeTop: s.safe?.[0] ?? 0, safeBottom: s.safe?.[1] ?? 0, minTap: 40, minFont: 12, maxBanner: 0.15, maxRow: 84, minFill: 0.5 });
    F.push(...res.findings);
    // LAYOUT SHIFT: the same rects 500 ms later (the one deliberate interval: it IS the measurement).
    await new Promise((r) => setTimeout(r, Math.max(0, 500 - (now() - tSnap))));
    const snap2 = await page.evaluate(layoutSnapshot);
    const moved = Object.keys(snap1).filter((k) => snap2[k] && snap1[k].some((v, i) => Math.abs(v - snap2[k][i]) > 3));
    const big = moved.filter((k) => snap1[k].some((v, i) => Math.abs(v - snap2[k][i]) > 8));
    if (moved.length) add('layout-shift', big.length ? 'warn' : 'info', `${moved.length} element(s) moved/resized within 500 ms of ready (${big.length} by > 8 px): ${moved.slice(0, 4).map((k) => `${k} ${snap1[k]}→${snap2[k]}`).join('; ')}`, { selector: moved[0].replace(/#\d+$/, '') });
    // BLANK CANVAS: pixel spread over each canvas rect in the screenshot.
    const img = decodePng(shot), k = img.width / s.w;
    if (sc.expectCanvas && !res.canvases.length) add('blank-canvas', 'error', 'expected a visible canvas; none found');
    res.canvasStats = res.canvases.map((c) => {
      const st = regionStats(img, { x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k });
      if (st.std < 2 && st.colours <= 3) add('blank-canvas', 'error', `canvas is near-uniform (luma std ${st.std.toFixed(2)}, ${st.colours} colours, mean ${st.mean.toFixed(0)})`, { selector: c.selector, rects: [c] });
      return { ...c, std: Math.round(st.std * 10) / 10, colours: st.colours };
    });
    // MISSING ASSETS: CSS backgrounds and the loader's own failures, matched against failed requests.
    const failed = new Map(errs.failed.map((f) => [f.url, f.why]));
    for (const b of res.bgUrls) { const u = new URL(b.url, page.url()).href; if (failed.has(u)) add('missing-asset', 'error', `CSS background failed (${failed.get(u)}): ${u}`, { selector: b.selector }); }
    for (const f of res.hookFailed) add('missing-asset', 'error', `asset failed to load (test hook): ${f}`);
    // Overlap boxes in red, every other error/warn with a rect in orange, on an annotated copy.
    const boxes = F.filter((f) => f.severity !== 'info' && f.rects?.length).flatMap((f, i) => f.rects.slice(0, 2).map((r, j) => ({ ...r, color: f.check === 'overlap' ? '#ff1744' : f.check === 'fight-visibility' ? '#d500f9' : '#ff9100', label: j ? '' : `${i + 1} ${f.check}` })));
    if (boxes.length) {
      await page.evaluate(annotate, boxes);
      annotated = `annotated/${t.id}.png`;
      await page.screenshot({ path: join(RUN, annotated) });
    }
  } catch (e) {
    add('runner', 'error', `task failed: ${String(e.message).split('\n')[0]}`);
    if (!shot) try { shot = await page.screenshot({ path: join(RUN, png) }); } catch {}
  }
  for (const m of new Set(errs.page)) add('page-error', 'error', m.slice(0, 300));
  for (const m of new Set(errs.console)) add('console-error', 'error', m.slice(0, 300));
  for (const [u, why] of new Map(errs.failed.map((f) => [f.url, f.why]))) add('failed-request', 'error', `${why}: ${u}`);
  await ctx.close().catch(() => {});
  return { id: t.id, scene: sc.id, size, engine: t.engine, control: !!sc.control, png: shot ? png : null, annotated, ms: Math.round(now() - ts), readyMs: Math.round(ready),
    viewport: [s.w, s.h], canvases: res?.canvasStats ?? [], fight: res?.fight ?? null, panelFill: res?.panelFill ?? null, counts: res?.counts ?? null, findings: F.map((f) => ({ ...f, scene: sc.id, size, engine: t.engine, task: t.id, png, annotated })) };
}

// ---------- the work queue ----------
console.log(`vqa: ${tasks.length} tasks (${scenes.length} scenes${controls.length ? ' + control' : ''} x ${sizeIds.join(',')}) concurrency ${conc} -> ${RUN}`);
const results = [];
let next = 0, doneN = 0;
await Promise.all(Array.from({ length: Math.min(conc, tasks.length) }, async () => {
  while (next < tasks.length) {
    const t = tasks[next++], r = await runTask(t);
    results.push(r);
    const e = r.findings.filter((f) => f.severity === 'error').length, w = r.findings.filter((f) => f.severity === 'warn').length;
    console.log(`[${String(++doneN).padStart(3)}/${tasks.length}] ${t.id.padEnd(48)} ${String(r.ms).padStart(5)} ms  E${e} W${w}`);
  }
}));
const T2 = performance.now();

// ---------- positive control: every planted fault must be flagged ----------
const control = controls.map((sc) => {
  const fs = results.filter((r) => r.scene === sc.id).flatMap((r) => r.findings);
  const hits = sc.planted.map((p) => ({ ...p, fired: fs.some((f) => f.check === p.check && [f.selector, f.other?.selector, f.msg].some((x) => x?.includes(p.selector))) }));
  return { scene: sc.id, hits, pass: hits.every((h) => h.fired) };
});

// ---------- outputs ----------
const sheetBrowser = o['no-sheets'] ? null : await browserFor('chromium');
const summary = await writeReport({ run: RUN, results, control, browser: sheetBrowser, conc, sizes: sizeIds, engines: engines ?? 'per size', gitSha, baseURL,
  timing: { setupS: (T1 - T0) / 1000, tasksS: (T2 - T1) / 1000 }, sizeDefs: SIZES });
const T3 = performance.now();
for (const b of Object.values(browsers)) await (await b).close();
server?.kill();

const n = results.filter((r) => !r.control).length;
const perMin = n / ((T2 - T1) / 60_000);
console.log(`\nscreens: ${n} in ${((T2 - T1) / 1000).toFixed(1)} s = ${perMin.toFixed(1)} screens/min (tasks only); total ${((T3 - T0) / 1000).toFixed(1)} s incl. build ${((T1 - T0) / 1000).toFixed(1)} s + sheets/report ${((T3 - T2) / 1000).toFixed(1)} s`);
console.log(`findings: ${summary.errors} error, ${summary.warns} warn, ${summary.infos} info in ${summary.groups} groups; sheets: ${summary.sheets}`);
for (const c of control) console.log(`positive control ${c.scene}: ${c.pass ? 'PASS' : 'FAIL'} (${c.hits.map((h) => `${h.check} ${h.fired ? 'fired' : 'MISSED'}`).join(', ')})`);
console.log(`read: ${join(RUN, 'index.md')}`);
process.exit(control.every((c) => c.pass) ? 0 : 2);
