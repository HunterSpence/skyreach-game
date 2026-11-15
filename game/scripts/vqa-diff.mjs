#!/usr/bin/env node
// vqa:diff: pixel diff of every task two vqa runs share, to flag visual regressions between builds.
// usage: npm run vqa:diff -- <runA> <runB> [--threshold 24] [--dom 0.5] [--canvas 90] [--out DIR]
//   threshold = per-channel delta (0-255) that counts a pixel as changed; dom / canvas = % of changed pixels that flags a task,
//   outside / inside the canvas rects. The battle canvas animates even while paused (two runs of ONE build differ by up to
//   78% there, measured 2026-11-14), so the canvas limit only catches a blank or wholly different battle; DOM is the signal.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { decodePng, diffImages, writePng } from './vqa/png.mjs';

const { values: o, positionals: [a, b] } = parseArgs({ allowPositionals: true, options: {
  threshold: { type: 'string', default: '24' }, dom: { type: 'string', default: '0.5' }, canvas: { type: 'string', default: '90' }, out: { type: 'string' } } });
if (!a || !b) { console.error('usage: npm run vqa:diff -- <runA> <runB> [--threshold 24] [--dom 0.5] [--canvas 90] [--out DIR]'); process.exit(64); }
const load = (d) => { const f = join(d, 'findings.json'); if (!existsSync(f)) { console.error(`${f} not found: not a vqa run`); process.exit(64); } return JSON.parse(readFileSync(f, 'utf8')); };
const A = load(a), B = load(b);
const out = resolve(o.out ?? join(b, `diff-vs-${basename(resolve(a))}`));
mkdirSync(out, { recursive: true });
const thr = Number(o.threshold), domPct = Number(o.dom), canvasPct = Number(o.canvas);
const byId = new Map(A.tasks.filter((t) => t.png).map((t) => [t.id, t]));
const rows = [];
for (const tb of B.tasks.filter((t) => t.png && !t.control)) {
  const ta = byId.get(tb.id);
  if (!ta) { rows.push({ id: tb.id, status: 'new in B' }); continue; }
  const ia = decodePng(join(a, ta.png)), ib = decodePng(join(b, tb.png));
  if (ia.width !== ib.width || ia.height !== ib.height) { rows.push({ id: tb.id, status: `size changed ${ia.width}x${ia.height} -> ${ib.width}x${ib.height}`, flagged: true, a: join(a, ta.png), b: join(b, tb.png) }); continue; }
  const k = ib.width / tb.viewport[0];
  const mask = (tb.canvases ?? []).map((c) => ({ x: Math.floor(c.x * k), y: Math.floor(c.y * k), w: Math.ceil(c.w * k), h: Math.ceil(c.h * k) }));
  const d = diffImages(ia, ib, { threshold: thr, mask });
  const dom = d.changedOutsideMask * 100, inCanvas = d.changedInsideMask * 100;
  const flagged = dom > domPct || inCanvas > canvasPct;
  const diffPng = join(out, `${tb.id}.diff.png`);
  if (flagged) writePng(diffPng, d.image);
  rows.push({ id: tb.id, dom, canvas: inCanvas, flagged, a: join(a, ta.png), b: join(b, tb.png), diff: flagged ? diffPng : null });
}
for (const id of byId.keys()) if (!B.tasks.some((t) => t.id === id)) rows.push({ id, status: 'missing in B', flagged: true });

// Side-by-side A | B | diff for each flagged task, composed by Chromium (no image library).
const flagged = rows.filter((r) => r.flagged && r.a && r.b);
if (flagged.length) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 2400, height: 600 } });
  for (const r of flagged) {
    const img = (p, label) => `<figure><figcaption>${label}</figcaption><img src="${pathToFileURL(p).href}"></figure>`;
    const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0}main{display:inline-flex;gap:12px;padding:12px;background:#0d1017;color:#e8ecf4;font:600 16px system-ui}figure{margin:0}img{display:block;max-height:1400px;max-width:780px;border:1px solid #333}</style>
<main>${img(r.a, `A ${basename(resolve(a))}`)}${img(r.b, `B ${basename(resolve(b))}`)}${r.diff ? img(r.diff, `diff: DOM ${r.dom?.toFixed(2)}% · canvas ${r.canvas?.toFixed(1)}%`) : ''}</main>`;
    const f = join(out, `${r.id}.sbs.html`);
    writeFileSync(f, html);
    await page.goto(pathToFileURL(f).href);
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))));
    await page.locator('main').screenshot({ path: (r.sbs = join(out, `${r.id}.sbs.png`)) });
  }
  await browser.close();
}

rows.sort((x, y) => (y.flagged ? 1 : 0) - (x.flagged ? 1 : 0) || (y.dom ?? 0) - (x.dom ?? 0));
const rel = (p) => (p ? relative(out, p).replace(/\\/g, '/') : '');
const L = [`# vqa diff: ${basename(resolve(a))} -> ${basename(resolve(b))}`, '',
  `Pixel = changed when any channel moves by > ${thr}. Flagged: DOM area > ${domPct}% or canvas > ${canvasPct}% changed, a size change, or a missing task.`,
  `Flagged ${rows.filter((r) => r.flagged).length} of ${rows.length}.`, '', '| task | DOM % | canvas % | status | side by side |', '|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.id} | ${r.dom?.toFixed(2) ?? '-'} | ${r.canvas?.toFixed(1) ?? '-'} | ${r.status ?? (r.flagged ? '**changed**' : 'same')} | ${r.sbs ? `[sbs](${rel(r.sbs)})` : ''} |`)];
writeFileSync(join(out, 'diff.md'), L.join('\n'));
console.log(`vqa:diff ${rows.filter((r) => r.flagged).length} flagged of ${rows.length} -> ${join(out, 'diff.md')}`);
