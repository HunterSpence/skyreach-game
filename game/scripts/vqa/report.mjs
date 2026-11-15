// vqa outputs: contact sheets (an HTML page per sheet, screenshotted by Chromium), findings.json, report.md, index.md.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SEV = ['error', 'warn', 'info'];
const MAX_EDGE = 2576, PAD = 16, GAP = 16, CAP = 30;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const md = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const count = (fs, sev) => fs.filter((f) => f.severity === sev).length;

/** Group the same finding across sizes/engines: one line per (scene, check, element, message shape). */
function group(findings) {
  const g = new Map();
  for (const f of findings) {
    const key = [f.severity, f.check, f.selector, f.other?.selector, f.msg.replace(/[\d.]+/g, '#')].join('|');
    const e = g.get(key) ?? { ...f, where: [] };
    e.where.push(`${f.size}/${f.engine}`);
    (e.scenes ??= new Set()).add(f.scene);
    g.set(key, e);
  }
  return [...g.values()];
}

async function shoot(browser, html, file, w) {
  const htmlPath = file.replace(/\.png$/, '.html');
  writeFileSync(htmlPath, html);
  const page = await browser.newPage({ viewport: { width: w, height: 600 } });
  await page.goto(pathToFileURL(htmlPath).href);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))));
  await page.locator('main').screenshot({ path: file });
  await page.close();
}

const SHEET_CSS = `body{margin:0}main{display:inline-block;padding:${PAD}px;background:#0d1017;color:#e8ecf4;font:600 18px/1.25 system-ui,sans-serif}
.row{display:flex;gap:${GAP}px;align-items:flex-start}.grid{display:grid;grid-template-columns:1fr 1fr;gap:${GAP}px}
figure{margin:0}figcaption{height:26px;white-space:nowrap;overflow:hidden}.e{color:#ff5252}.w{color:#ffab40}
img{display:block;border:2px solid #2a3142}img.bad{border-color:#ff5252}`;
const cap = (r) => {
  const e = count(r.findings, 'error'), w = count(r.findings, 'warn');
  return `${esc(r.scene)} · ${esc(r.size)} ${r.engine === 'chromium' ? 'Chromium' : 'WebKit'} · ${r.viewport.join('x')} · <span class="e">E${e}</span> <span class="w">W${w}</span>`;
};

/** Portrait sizes: one sheet per scene (<= 4 tiles side by side). Landscape sizes: 2x2 grids across scenes. */
async function sheets(browser, run, results) {
  const out = [], jobs = [];
  const shots = results.filter((r) => r.png && !r.control);
  const portrait = shots.filter((r) => r.viewport[1] >= r.viewport[0]), landscape = shots.filter((r) => r.viewport[1] < r.viewport[0]);
  const scenes = [...new Set(portrait.map((r) => r.scene))];
  for (const sc of scenes) {
    const rs = portrait.filter((r) => r.scene === sc);
    for (let i = 0; i < rs.length; i += 4) {
      const part = rs.slice(i, i + 4), aspect = part.reduce((a, r) => a + r.viewport[0] / r.viewport[1], 0);
      const h = Math.floor(Math.min(MAX_EDGE - 2 * PAD - 30, (MAX_EDGE - 2 * PAD - GAP * (part.length - 1) - 4 * part.length) / aspect));
      const name = `${String(out.length + 1).padStart(2, '0')}-${sc}${rs.length > 4 ? `-${i / 4 + 1}` : ''}`;
      const html = `<!doctype html><meta charset="utf-8"><style>${SHEET_CSS}</style><main><div class="row">${part.map((r) =>
        `<figure><figcaption>${cap(r)}</figcaption><img class="${count(r.findings, 'error') ? 'bad' : ''}" style="height:${h}px" src="../${r.png}"></figure>`).join('')}</div></main>`;
      out.push({ name, file: `sheets/${name}.png`, tiles: part.map((r) => r.id) });
      jobs.push([html, join(run, 'sheets', `${name}.png`), MAX_EDGE]);
    }
  }
  for (let i = 0; i < landscape.length; i += 4) {
    const part = landscape.slice(i, i + 4), w = Math.floor((MAX_EDGE - 2 * PAD - GAP) / 2) - 4;
    const name = `${String(out.length + 1).padStart(2, '0')}-landscape-${i / 4 + 1}`;
    const html = `<!doctype html><meta charset="utf-8"><style>${SHEET_CSS}</style><main><div class="grid">${part.map((r) =>
      `<figure><figcaption>${cap(r)}</figcaption><img class="${count(r.findings, 'error') ? 'bad' : ''}" style="width:${w}px" src="../${r.png}"></figure>`).join('')}</div></main>`;
    out.push({ name, file: `sheets/${name}.png`, tiles: part.map((r) => r.id) });
    jobs.push([html, join(run, 'sheets', `${name}.png`), MAX_EDGE]);
  }
  let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (k < jobs.length) await shoot(browser, ...jobs[k++]); }));
  return out;
}

export async function writeReport({ run, results, control, browser, conc, sizes, engines, gitSha, baseURL, timing }) {
  results.sort((a, b) => a.id.localeCompare(b.id));
  const main = results.filter((r) => !r.control), all = main.flatMap((r) => r.findings);
  const groups = group(all);
  const sheetList = browser ? await sheets(browser, run, results) : [];
  writeFileSync(join(run, 'findings.json'), JSON.stringify({ gitSha, baseURL, sizes, engines, concurrency: conc, timing, control, sheets: sheetList, tasks: results }, null, 1));

  const n = main.length, perMin = n / (timing.tasksS / 60);
  const byCheck = {};
  for (const f of all) (byCheck[f.check] ??= { error: 0, warn: 0, info: 0 })[f.severity]++;
  const L = [];
  L.push(`# vqa report ${run.split(/[\\/]/).pop()}`, '');
  L.push(`Build \`${gitSha}\` at ${baseURL} · sizes ${sizes.join(', ')} · engines ${engines} · concurrency ${conc}`);
  L.push(`Screens: **${n}** in ${timing.tasksS.toFixed(1)} s = **${perMin.toFixed(1)} screens/min** (build + server ${timing.setupS.toFixed(1)} s extra)`, '');
  for (const c of control) L.push(`Positive control \`${c.scene}\`: **${c.pass ? 'PASS' : 'FAIL: the checks below cannot be trusted'}** (${c.hits.map((h) => `${h.check} ${h.fired ? 'fired' : 'MISSED'}`).join(', ')})`);
  L.push('', '## Summary by check', '', '| check | error | warn | info |', '|---|---|---|---|');
  for (const [k, v] of Object.entries(byCheck).sort()) L.push(`| ${k} | ${v.error} | ${v.warn} | ${v.info} |`);
  // Fight visibility + compactness metrics (Hunter: the highlight is the fight; banners compact where they need to be).
  const sizesSeen = [...new Set(main.map((r) => r.size))];
  L.push('', '## Fight visibility and compactness', '', 'Battle area = the visible part of `[data-testid=battle]` as % of the viewport height, over every scene that shows it.', '',
    '| size | battle min | median | max | combatant bounds from | panel fill (lowest seen) |', '|---|---|---|---|---|---|');
  for (const sz of sizesSeen) {
    const rs = main.filter((r) => r.size === sz), v = rs.map((r) => r.fight?.battlePct).filter((x) => x != null).sort((a, b) => a - b);
    const fill = {};
    for (const r of rs) for (const [k, x] of Object.entries(r.panelFill ?? {})) fill[k] = Math.min(fill[k] ?? 100, x);
    L.push(`| ${sz} | ${v[0] ?? '-'}% | ${v[Math.floor(v.length / 2)] ?? '-'}% | ${v[v.length - 1] ?? '-'}% | ${[...new Set(rs.map((r) => r.fight?.source).filter(Boolean))].join(', ') || '-'} | ${Object.entries(fill).map(([k, x]) => `${k.replace('panel-', '')} ${x}%`).join(' · ')} |`);
  }
  L.push('', '`fight-visibility` findings: a painted DOM element over the enemy (exact box from `window.__skyFx`) or the crew zone (approximated: left of the enemy, 0.75 x its height above the ground line) as errors, a sheet over them as warnings; `grounded`: the enemy box not ending on the ground line (GR1); mark designed edge elements with `data-vqa-overlay-ok`. `compact` findings: a header/banner > 15% of the viewport height on phones, a row > 84 px, a panel < 50% filled with content.');
  L.push('', `Grouped: the same finding across sizes is one line (\`where\` lists the sizes). Full detail: findings.json.`, '');
  for (const sev of SEV) {
    const gs = groups.filter((g) => g.severity === sev);
    L.push(`## ${sev === 'error' ? 'Errors' : sev === 'warn' ? 'Warnings' : 'Info'} (${gs.length} groups)`, '');
    for (const g of gs) g.scene = g.scenes.size > 1 ? `(${g.scenes.size} scenes)` : g.scene;
    const scenes = [...new Set(gs.map((g) => g.scene))];
    let shown = 0;
    for (const sc of scenes) {
      const mine = gs.filter((g) => g.scene === sc);
      if (sev === 'info' && shown >= CAP) { L.push(`- ${sc}: ${mine.length} more (see findings.json)`); continue; }
      L.push(`### ${sc}`);
      for (const g of mine) {
        if (sev === 'info' && shown++ >= CAP) break;
        const rect = g.rects?.length ? ` rects ${g.rects.slice(0, 2).map((r) => `${r.x},${r.y} ${r.w}x${r.h}`).join(' / ')}` : '';
        const shots = `[shot](${g.png})${g.annotated ? ` · [annotated](${g.annotated})` : ''}`;
        L.push(`- **${g.check}** ${md(g.msg)} — \`${md(g.selector ?? '-')}\`${g.text ? ` "${md(g.text.slice(0, 40))}"` : ''}${g.other ? ` ↔ \`${md(g.other.selector)}\`` : ''}${rect} — at ${[...new Set(g.where)].join(', ')}${g.scenes.size > 1 ? ` in ${[...g.scenes].join(', ')}` : ''} — ${shots}`);
      }
      L.push('');
    }
  }
  L.push('## Reviewer checklist (read every contact sheet in index.md order; one subagent can read them all)', '',
    'For each sheet, compare the sizes side by side and note anything below with the sheet name, size and element:',
    '1. **Alignment**: edges and baselines line up; equal gaps; nothing nudged off its grid; tab bar flush with the bottom.',
    '2. **Hierarchy**: one obvious focus per screen (the fight, then the next action); headings vs body clearly different; buy buttons read as buttons.',
    '3. **Readability**: every word legible at phone size; no text over busy art without a backing; numbers not truncated; no orphaned single words.',
    '4. **Anything missing**: abilities, Guardian plate, dragon, enemy, crew, gold, tab labels, icons; empty panels; placeholder text; broken images.',
    '5. **Art grounded**: units stand on the ground line; nothing floating, cut off by the canvas edge or hidden behind the HUD.',
    '6. **Clutter**: too many badges/banners; panels so tall that fewer than 3 rows show; overlays covering the action.',
    '7. **Consistency across sizes**: the same screen should look like the same design at 375, 402, 440, the Safari tab and desktop.',
    '8. **The fight is the highlight**: crew and enemies large, clearly visible and never covered by banners, plates, buttons or text; the battle area takes a generous share of the screen (see the table above).',
    '9. **Compact where it should be**: headers, banners and unit rows small but readable, so several rows fit; no panel that is mostly empty decoration.',
    'Automated findings above point at candidates; the sheets are the ground truth. A check that is wrong is a bug in vqa: say so.', '');
  writeFileSync(join(run, 'report.md'), L.join('\n'));

  const I = [`# vqa run ${run.split(/[\\/]/).pop()}: reading order`, '',
    `1. [report.md](report.md): throughput, positive control (${control.map((c) => (c.pass ? 'PASS' : 'FAIL')).join(', ') || 'not run'}), then errors, warnings and info grouped by scene.`,
    `2. Contact sheets (${sheetList.length}; red-bordered tiles have errors). Read them in this order with the Reviewer checklist at the end of report.md:`,
    ...sheetList.map((s) => `   - [${s.name}](${s.file})`),
    `3. Annotated screenshots for the errors (red = overlap, orange = other findings): annotated/.`,
    `4. Raw per-task screenshots: shots/<scene>__<size>__<engine>.png; findings.json has every finding with rects and selectors.`, ''];
  writeFileSync(join(run, 'index.md'), I.join('\n'));
  return { errors: count(all, 'error'), warns: count(all, 'warn'), infos: count(all, 'info'), groups: groups.length, sheets: sheetList.length };
}
