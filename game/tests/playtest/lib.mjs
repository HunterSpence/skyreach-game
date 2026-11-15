/** Pure helpers for scripts/playtest.mjs (no browser, no I/O): unit-tested in lib.test.mjs. */

export const CASUAL = { sessionsPerDay: 3, sessionSec: 360, gapHours: 8 };
export const OFFLINE_MIN_SECONDS = 60; // balance.ts: a jump of >= this is the offline path, not live play

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `--key value`, `--key=value` and bare `--flag`. */
export function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([\w-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) throw new Error(`unexpected argument ${argv[i]}`);
    if (m[2] !== undefined) o[m[1]] = m[2];
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) o[m[1]] = argv[++i];
    else o[m[1]] = true;
  }
  return o;
}

/** G9.4: |ui - sim| <= tol * sim. A sim of 0 only matches 0. */
export const withinTol = (ui, sim, tol = 0.1) => Math.abs(ui - sim) <= tol * Math.abs(sim) + 1e-9;

/** Start times (game seconds) of every Casual session inside `totalSec`: 3 a day, 6 min each, 8 h apart. */
export function casualSessions(totalSec) {
  const out = [];
  for (let day = 0; ; day++)
    for (let k = 0; k < CASUAL.sessionsPerDay; k++) {
      const at = (day * 24 + k * CASUAL.gapHours) * 3600;
      if (at >= totalSec) return out;
      out.push(at);
    }
}

/**
 * Health watchdog. `progress(t, sig)`: any change of `sig` (kills, floor, reforges...) or a bot action counts as life;
 * `stuck()` is true after `limit` game-seconds of neither. `blocked(kind, t, ok)` tracks an action the bot wanted but
 * could not perform (overlay, disabled button): true once the same kind has failed continuously for more than `limit`.
 */
export class Watchdog {
  constructor(stuckLimit = 180, blockLimit = 10) {
    this.stuckLimit = stuckLimit;
    this.blockLimit = blockLimit;
    this.sig = null;
    this.lastLife = 0;
    this.since = new Map();
  }
  life(t, sig, acted = false) {
    if (acted || sig !== this.sig) this.lastLife = t;
    this.sig = sig;
    return t - this.lastLife > this.stuckLimit;
  }
  blocked(kind, t, ok) {
    if (ok) { this.since.delete(kind); return false; }
    if (!this.since.has(kind)) this.since.set(kind, t);
    return t - this.since.get(kind) > this.blockLimit;
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmtT = (sec) => (sec >= 7200 ? `${(sec / 3600).toFixed(1)} h` : `${Math.round(sec / 60)} min`);

/** timeline.html: an inline SVG of floor (left axis) and log10 gold (right axis) over game time, event ticks, thumbnails. */
export function timelineHtml(run) {
  const W = 880, H = 300, L = 44, R = 44, T = 16, B = 28;
  const rows = run.rows;
  const end = Math.max(1, ...rows.map((r) => r.t), run.gameSec);
  const maxFloor = Math.max(5, ...rows.map((r) => r.floor));
  const lg = (g) => Math.log10(Math.max(1, g));
  const maxGold = Math.max(1, ...rows.map((r) => lg(r.gold)));
  const X = (t) => L + ((W - L - R) * t) / end;
  const line = (f, color) => `<polyline fill="none" stroke="${color}" stroke-width="1.6" points="${rows.map((r) => `${X(r.t).toFixed(1)},${f(r).toFixed(1)}`).join(' ')}"/>`;
  const yF = (r) => T + (H - T - B) * (1 - r.floor / maxFloor);
  const yG = (r) => T + (H - T - B) * (1 - lg(r.gold) / maxGold);
  const kinds = { reforge: '#f5a623', guardianFail: '#e5484d', guardianKill: '#46a758', welcome: '#3e63dd', error: '#ff00aa', dragon: '#ab4aba' };
  const ticks = run.events.filter((e) => kinds[e.type]).map((e) =>
    `<line x1="${X(e.t).toFixed(1)}" x2="${X(e.t).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="${kinds[e.type]}" stroke-opacity="${e.type === 'guardianKill' ? 0.18 : 0.55}"><title>${esc(e.type)} @ ${fmtT(e.t)}</title></line>`).join('');
  const xAxis = Array.from({ length: 6 }, (_, i) => (end * i) / 5).map((t) => `<text x="${X(t)}" y="${H - 8}" fill="#9aa4b2" font-size="11" text-anchor="middle">${fmtT(t)}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Floor and gold over game time">
<rect width="${W}" height="${H}" fill="#12151c"/>${ticks}${line(yF, '#7dd3fc')}${line(yG, '#fbbf24')}${xAxis}
<text x="6" y="${T + 10}" fill="#7dd3fc" font-size="11">floor ${maxFloor}</text><text x="${W - 6}" y="${T + 10}" fill="#fbbf24" font-size="11" text-anchor="end">gold 1e${maxGold.toFixed(0)}</text></svg>`;
  const legend = Object.entries(kinds).map(([k, c]) => `<span style="color:${c}">&#9646; ${k}</span>`).join(' &nbsp; ');
  const facts = [['verdict', run.verdict], ['profile', `${run.profile}${run.class ? ' / ' + run.class : ''}`], ['game time', fmtT(run.gameSec)],
    ['real time', `${run.realSec.toFixed(0)} s (speed-up x${run.speedup.toFixed(1)})`], ['best floor', run.bestFloor], ['reforges', run.counts.reforges],
    ['guardian wins/fails', `${run.counts.guardianKills}/${run.counts.guardianFails}`], ['taps', run.counts.taps], ['errors', run.errors.length], ['failures', run.failures.length]]
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  const thumbs = run.shots.map((s) => `<figure><a href="${esc(s.file)}"><img src="${esc(s.file)}" loading="lazy" alt="${esc(fmtT(s.t))}"></a><figcaption>${fmtT(s.t)} &middot; floor ${s.floor}</figcaption></figure>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Skyreach playtest ${esc(run.profile)}</title>
<style>body{background:#0b0d12;color:#e6e9ef;font:14px system-ui,sans-serif;margin:16px;max-width:920px}th{text-align:left;color:#9aa4b2;padding-right:14px;font-weight:500}
.shots{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:118px}img{width:118px;border-radius:6px;display:block}figcaption{font-size:11px;color:#9aa4b2}h1{font-size:18px}</style>
<h1>Skyreach playtest: ${esc(run.profile)}${run.class ? ' / ' + esc(run.class) : ''} &mdash; ${esc(run.verdict)}</h1>${svg}<p>${legend}</p>
<table>${facts}</table>${run.failures.length ? `<h2>Failures</h2><pre>${esc(run.failures.join('\n'))}</pre>` : ''}${run.errors.length ? `<h2>Errors</h2><pre>${esc(run.errors.join('\n'))}</pre>` : ''}
<h2>Screenshots</h2><div class="shots">${thumbs}</div>`;
}
