// Fight smoke (order 114): on a real local host, start the Daily Sky Trial and a Sky Siege attack at 402x874 and 1920x1080 and assert each
// full-screen fight draws (many colours, mostly non-black in the middle band) with 0 page errors. Screenshots go to --out.
// usage (from game/, after `vite build --outDir <dist>`): node scripts/fight-smoke.mjs --dist <dist> [--port 4394] [--out <dir>]
// The host runs on a fresh temp dir (its own saves + generated secret), never the real host's data, and is killed at the end.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DIST = arg('--dist'), PORT = Number(arg('--port', 4394)), OUT = resolve(arg('--out', 'test-results/fight-smoke'));
if (!DIST) { console.error('usage: node scripts/fight-smoke.mjs --dist <built dist> [--port 4394] [--out dir]'); process.exit(64); }
mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'skyreach-smoke-'));
const host = spawn(process.execPath, [resolve('../tools/serve/serve.mjs'), '--port', String(PORT), '--dist', resolve(DIST)], {
  env: { ...process.env, SKYREACH_SAVES_DIR: join(data, 'saves'), SKYREACH_SECRET_FILE: join(data, 'serve-secret.json') }, stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((ok, no) => { host.stdout.on('data', (b) => { if (/skyreach host on/.test(String(b))) ok(); }); host.on('exit', (c) => no(new Error(`host exited ${c}`))); });

const fails = [];
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails.push(msg); };
const browser = await chromium.launch();
try {
  for (const [w, h] of [[402, 874], [1920, 1080]]) {
    for (const kind of ['trial', 'raid']) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, baseURL: `http://127.0.0.1:${PORT}` });
      const user = `s${Date.now().toString(36)}${kind[0]}`;
      check((await ctx.request.post('/__register', { data: { username: user, password: 'smoke-pass-123456' } })).ok(), `${kind} ${w}: register`);
      const page = await ctx.newPage(), errs = [];
      page.on('pageerror', (e) => errs.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      await page.goto('/?test=1&cloud=1&pvp=1&raid=1&chat=1&clock=1');
      await page.waitForFunction(() => window.__sky !== undefined);
      await page.evaluate(() => window.__sky.setFloor(30));
      if (kind === 'raid') {
        await ctx.request.post('/__clan', { data: { name: `Smoke ${user}`, tag: user.slice(-4).toUpperCase() } });
        check((await ctx.request.post('/__raid/horn', { data: { stats: { tapDamage: 50, crewDps: 200, critChance: 0.1, critMult: 2, classId: 'breaker', bestFloor: 30 } } })).ok(), `raid ${w}: horn`);
      }
      await page.getByTestId('tab-social').click();
      await page.getByTestId(`tab-${kind === 'trial' ? 'arena' : 'raid'}`).click();
      if (kind === 'trial') { await page.getByText('Trial', { exact: true }).first().click(); await page.getByTestId('arena-trial-play').click(); }
      else await page.getByTestId('raid-attack').click();
      const overlay = page.getByTestId(kind === 'trial' ? 'duel' : 'raid-fight');
      await overlay.waitFor({ timeout: 15_000 });
      await page.waitForTimeout(3000);
      for (let i = 0; i < 6; i++) await page.mouse.click(w / 2, h / 2);
      const shot = await page.screenshot({ path: join(OUT, `${kind}-${w}x${h}.png`) });
      // decode the screenshot in the page (no PNG dependency): the middle band, where the ground and the units stand
      const px = await page.evaluate(async (b64) => {
        const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, Math.round(img.height * 0.2), img.width, Math.round(img.height * 0.6)).data;
        let lit = 0, n = 0; const cols = new Set();
        for (let i = 0; i < d.length; i += 16) { n++; if (d[i] + d[i + 1] + d[i + 2] > 90) lit++; cols.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4); }
        return { lit: lit / n, colours: cols.size };
      }, shot.toString('base64'));
      check(px.lit > 0.5 && px.colours > 60, `${kind} ${w}: the fight draws (lit ${px.lit.toFixed(2)}, ${px.colours} colours)`);
      check(errs.length === 0, `${kind} ${w}: 0 page errors${errs.length ? ` (${errs.length}: ${errs[0]})` : ''}`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  host.kill();
  try { rmSync(data, { recursive: true, force: true }); } catch { /* the host may still hold a file for a moment */ }
}
console.log(fails.length ? `${fails.length} FAILED` : 'all passed');
process.exit(fails.length ? 1 : 0);
