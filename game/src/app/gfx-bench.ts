/**
 * Auto graphics: pick the tier and DPR cap for THIS device, then watch real play. Decision table + sources:
 * docs/design/2026-11-14-settings.md. QUALITY FIRST (PERF-BUDGET.md, Hunter 2026-11-14): every iPhone 15-18 and modern laptop
 * starts at High, Pro-class iPhones and dGPU laptops at Ultra, at native DPR with every effect on. Nothing steps down on a guess:
 * - the first-run benchmark may lower the start by ONE notch, and only when it AND its re-test are both slow (generous limit);
 * - in play, Auto steps down one notch only after two back-to-back 30 s windows (the second is the re-test) with p95 > 20 ms,
 *   and says so in a toast.
 * Safari reports "Apple GPU" for every iPhone and clamps hardwareConcurrency, so on iPhone the screen class (CSS px at 3x),
 * the measured refresh rate and the benchmark are the signals.
 */
import {
  AUTO_PROFILE_V, CANVAS_MAX_SIDE, HZ120_MIN, TIER_DPR_CAP, TIER_LABEL, TIERS, autoTierOf,
} from '../core/gfx';
import type { AutoProfile, AutoTier } from '../core/gfx';
import type { GfxStore } from './gfx-store';

export interface DeviceInfo {
  kind: 'iphone' | 'ipad' | 'android' | 'desktop';
  /** Screen in CSS px, short side x long side. */
  short: number;
  long: number;
  dpr: number;
  cores: number;
  /** WEBGL_debug_renderer_info's unmasked renderer, else gl.RENDERER; null = no WebGL. */
  renderer: string | null;
}
/** One benchmark run: median ms per frame for the reference load (GPU-synced), and the measured rAF rate. */
export interface BenchRun { ms: number; hz: number; frames: number }

/** The bench lowers the start one notch only when every run (first + re-test) is above this (a 60 fps frame is 16.7 ms). */
export const BENCH_SLOW_MS = 14;
/** A High start becomes Ultra when every run is at or under this. */
export const BENCH_FAST_MS = 4;
/** Play check (the brief + PERF-BUDGET.md): p95 frame time over 30 s of real play; above 20 ms twice in a row = one notch down. */
export const PLAY_WINDOW_MS = 30_000;
export const PLAY_SLOW_P95_MS = 20;

/** iPhone screen classes (CSS px, DPR 3) whose every model has an A18 Pro / A19 / A19 Pro / A20 Pro: 16 Pro, 17, 17 Pro and
 *  18 Pro share 402x874; 16 Pro Max, 17 Pro Max and 18 Pro Max share 440x956; iPhone Air is 420x912. 393x852 and 430x932 mix
 *  A16 (15, 15 Plus), A17 Pro (15 Pro, 15 Pro Max) and A18 (16, 16 Plus): High, and Ultra when ProMotion or a fast bench
 *  proves the Pro chip. */
const PRO_IPHONE = new Set(['402x874', '440x956', '420x912']);
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i;
const DGPU = /nvidia|geforce|rtx|gtx|quadro|radeon\s*(rx|pro|r9)|arc\s*a\d|apple m\d+ (pro|max|ultra)/i;

const step = (t: AutoTier, d: number): AutoTier => TIERS[Math.max(0, Math.min(TIERS.length - 1, TIERS.indexOf(t) + d))];

/** The decision table (pure). `runs`: 0 = the instant prior, 1 = after the first bench, 2 = after the re-test. */
export function classify(d: DeviceInfo, runs: readonly BenchRun[], now = 0): AutoProfile {
  const hz = runs.reduce((m, r) => Math.max(m, r.hz), 0);
  const benchMs = runs.length ? Math.max(...runs.map((r) => r.ms)) : -1;
  const size = `${d.short}x${d.long}`;
  let tier: AutoTier;
  let why: string;
  if (d.renderer === null) { tier = 'battery'; why = 'no WebGL: the light renderer'; }
  else if (SOFTWARE_GL.test(d.renderer)) { tier = 'battery'; why = `software renderer (${d.renderer.slice(0, 40)}), no GPU`; }
  else {
    if (d.kind === 'iphone') {
      tier = PRO_IPHONE.has(size) ? 'ultra' : 'high';
      why = `iPhone ${size} @${d.dpr}x${PRO_IPHONE.has(size) ? ' (Pro-class chip)' : ''}`;
    } else if (d.kind === 'desktop' && DGPU.test(d.renderer)) {
      tier = 'ultra'; why = `dedicated GPU (${d.renderer.replace(/^ANGLE \(|\)$/g, '').slice(0, 48)})`;
    } else {
      tier = 'high'; why = `${d.kind} ${size} @${d.dpr}x, ${d.renderer.replace(/^ANGLE \(|\)$/g, '').slice(0, 48)}`;
    }
    if (tier === 'high' && ((d.kind === 'iphone' && hz > HZ120_MIN) || (runs.length && runs.every((r) => r.ms <= BENCH_FAST_MS)))) {
      tier = 'ultra';
      why += hz > HZ120_MIN && d.kind === 'iphone' ? ', ProMotion measured' : `, fast GPU (${benchMs.toFixed(1)} ms)`;
    }
    if (runs.length >= 2 && runs.every((r) => r.ms > BENCH_SLOW_MS)) {
      tier = step(tier, 1);
      why += `, slow GPU measured twice (${runs.map((r) => r.ms.toFixed(1)).join(' / ')} ms)`;
    }
  }
  if (hz > HZ120_MIN) why += `, ${Math.round(hz)} Hz`;
  const side = CANVAS_MAX_SIDE / Math.max(1, d.long);
  const dprCap = Math.max(1, Math.floor(Math.min(d.dpr, TIER_DPR_CAP[tier], side) * 20) / 20);
  return { v: AUTO_PROFILE_V, tier, stepDown: 0, dprCap, hz: Math.round(hz), benchMs: Math.round(benchMs * 10) / 10, why: `${why}: ${TIER_LABEL[tier]}`, at: now };
}

/** Read the device (browser only). The renderer probe makes a 1x1 WebGL context and releases it. */
export function readDevice(win: Window = window): DeviceInfo {
  const nav = win.navigator, ua = nav.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
  const kind = /iPhone/.test(ua) ? 'iphone' : ipad ? 'ipad' : /Android/.test(ua) ? 'android' : 'desktop';
  const s = win.screen;
  let renderer: string | null = null;
  try {
    const c = win.document.createElement('canvas');
    const gl = c.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'WebGL');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { renderer = null; }
  return {
    kind, short: Math.min(s.width, s.height), long: Math.max(s.width, s.height), dpr: win.devicePixelRatio || 1,
    cores: nav.hardwareConcurrency || 0, renderer,
  };
}

const VS = 'attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const FS = 'precision mediump float;varying vec2 uv;uniform sampler2D t;uniform float k;void main(){'
  + 'vec4 a=texture2D(t,uv*1.7+vec2(k,0.));vec4 b=texture2D(t,uv*.6-vec2(0.,k));'
  + 'gl_FragColor=vec4(mix(a.rgb,b.rgb,.5)*.9+.05*sin(uv.x*40.+k),.35);}';
/** The reference load, about one High frame: 6 full-screen blended passes (3 parallax layers, grade, bloom down/up) + 300
 *  sprite quads in one batch, at the screen's size x the tier's DPR. */
const PASSES = 6, SPRITES = 300;

/** Run the reference load for `ms` (offscreen WebGL canvas, never attached), timing each frame to a 1-pixel readback so the
 *  GPU work is inside the measurement. null = no WebGL. */
export function runBench(win: Window = window, ms = 1500, scale = Math.min(win.devicePixelRatio || 1, 3)): Promise<BenchRun | null> {
  const doc = win.document;
  const W = Math.max(1, win.innerWidth), H = Math.max(1, win.innerHeight);
  const s = Math.min(scale, CANVAS_MAX_SIDE / Math.max(W, H));
  const c = doc.createElement('canvas');
  c.width = Math.round(W * s);
  c.height = Math.round(H * s);
  const gl = c.getContext('webgl', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return Promise.resolve(null);
  const sh = (type: number, src: string): WebGLShader => { const o = gl.createShader(type)!; gl.shaderSource(o, src); gl.compileShader(o); return o; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  const spr = new Float32Array(SPRITES * 12);
  for (let i = 0; i < SPRITES; i++) {
    const x = (i * 0.618) % 2 - 1, y = ((i * 0.381) % 2) - 1, r = 0.04;
    spr.set([x, y, x + r, y, x, y + r, x, y + r, x + r, y, x + r, y + r], i * 12);
  }
  const buf = (d: Float32Array): WebGLBuffer => { const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; };
  const qb = buf(quad), sb = buf(spr);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const px = new Uint8Array(256 * 256 * 4);
  for (let i = 0; i < px.length; i++) px[i] = (i * 2654435761) >>> 24;
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const loc = gl.getAttribLocation(prog, 'p'), kLoc = gl.getUniformLocation(prog, 'k');
  gl.enableVertexAttribArray(loc);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  gl.viewport(0, 0, c.width, c.height);
  const one = new Uint8Array(4);
  const work: number[] = [], gaps: number[] = [];
  return new Promise((res) => {
    let t0 = 0, last = 0, n = 0;
    const frame = (t: number): void => {
      if (!t0) t0 = t;
      if (last) gaps.push(t - last);
      last = t;
      const a = performance.now();
      gl.bindBuffer(gl.ARRAY_BUFFER, qb);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      for (let i = 0; i < PASSES; i++) { gl.uniform1f(kLoc, n * 0.01 + i * 0.13); gl.drawArrays(gl.TRIANGLES, 0, 6); }
      gl.bindBuffer(gl.ARRAY_BUFFER, sb);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, SPRITES * 6);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
      if (++n > 5) work.push(performance.now() - a); // the first frames compile shaders and upload
      if (t - t0 < ms || work.length < 10) { win.requestAnimationFrame(frame); return; }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      res({ ms: median(work), hz: gaps.length ? 1000 / median(gaps.slice(-30)) : 0, frames: work.length });
    };
    win.requestAnimationFrame(frame);
  });
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
}

/**
 * First run (or a stale profile, or `force` = the Re-detect button): benchmark, re-test a slow first run, then store the profile.
 * The bench runs BEFORE the new tier applies, so the game is not drawing Ultra on the same GPU while it measures (that would
 * under-rate the device). Meanwhile the game runs v0.1 Auto (adaptive, light), on a first run behind the class picker.
 */
export async function autoDetect(store: GfxStore, win: Window = window, force = false): Promise<AutoProfile> {
  const have = store.auto();
  if (have && !force) return have;
  if (have) store.setAuto(null); // Re-detect: the game drops to the light v0.1 Auto while the GPU is measured
  const dev = readDevice(win);
  const runs: BenchRun[] = [];
  const first = await runBench(win);
  if (first) {
    runs.push(first);
    if (first.ms > BENCH_SLOW_MS) { const again = await runBench(win); if (again) runs.push(again); }
  }
  const p = classify(dev, runs, Date.now());
  store.setAuto(p);
  return p;
}

/** The play check (pure): feed rAF gaps; at each 30 s window end it answers 'slow' (p95 > 20 ms), 'ok', or 'throttled' (a
 *  steady ~30 Hz: Low Power Mode or a 30 fps cap, which is a cadence, not a slow GPU). */
export function createPlayCheck(windowMs = PLAY_WINDOW_MS, slowMs = PLAY_SLOW_P95_MS) {
  const buf = new Float32Array(8192);
  let n = 0, sum = 0, lastP95 = 0;
  return {
    push(dt: number): 'slow' | 'ok' | 'throttled' | null {
      if (!(dt > 0) || dt > 250) return null; // a resume gap or a hidden tab is not a slow frame
      buf[n++] = dt;
      sum += dt;
      if (sum < windowMs && n < buf.length) return null;
      const s = buf.subarray(0, n).sort();
      const med = s[n >> 1];
      lastP95 = s[Math.min(n - 1, Math.floor(0.95 * n))];
      n = 0; sum = 0;
      if (med >= 28 && med <= 40) return 'throttled';
      return lastP95 > slowMs ? 'slow' : 'ok';
    },
    p95: () => lastP95,
  };
}

/** Watch real play while Auto is on: two slow windows in a row (window + re-test) = one notch down, with a toast naming why.
 *  Costs one rAF callback writing one float per frame. Returns stop(). */
export function watchPlay(store: GfxStore, onStep: (msg: string) => void, isPlaying: () => boolean = () => true, win: Window = window): () => void {
  const check = createPlayCheck();
  let last = 0, slowRun = 0, raf = 0, prevP95 = 0;
  const frame = (t: number): void => {
    raf = win.requestAnimationFrame(frame);
    const dt = last ? t - last : 0;
    last = t;
    const g = store.get();
    if (g.preset !== 'auto' || g.frameCap === 30 || win.document.hidden || !isPlaying()) return;
    const r = check.push(dt);
    if (r === null || r === 'throttled') return;
    if (r === 'ok') { slowRun = 0; return; }
    if (++slowRun < 2) { prevP95 = check.p95(); return; }
    slowRun = 0;
    const from = autoTierOf(store.auto()), to = store.stepDownAuto();
    if (to) onStep(`Graphics: Auto went from ${TIER_LABEL[from]} to ${TIER_LABEL[to]}. Frames took ${Math.round(Math.max(prevP95, check.p95()))} ms (p95) for a minute of play, over the 20 ms smooth limit. Settings, Graphics changes it.`);
  };
  raf = win.requestAnimationFrame(frame);
  return () => win.cancelAnimationFrame(raf);
}

/** The Performance overlay (off by default): the FPS number + a 90-frame frame-time sparkline (16.7 ms line). It runs only while
 *  the setting is on: one float per frame, a redraw 4 times a second. Mount it into the HUD's FPS slot. */
export function mountPerfOverlay(parent: HTMLElement, store: GfxStore, win: Window = window): () => void {
  const doc = win.document;
  const box = doc.createElement('div');
  box.setAttribute('data-testid', 'perf-graph'); // not perf-overlay: that id is the ?perf=1 overlay (TID.perfOverlay)
  box.style.cssText = 'display:none;align-items:center;gap:6px;font:600 12px/1 ui-monospace,monospace;color:#eef4ff;pointer-events:none;'
    + 'background:rgba(7,11,23,.72);border-radius:6px;padding:3px 6px;width:max-content';
  const num = doc.createElement('b');
  const cv = doc.createElement('canvas');
  const W = 90, H = 18, dpr = Math.min(3, win.devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = H * dpr;
  cv.style.cssText = `width:${W}px;height:${H}px`;
  box.append(num, cv);
  parent.append(box);
  const ctx = cv.getContext('2d');
  const ring = new Float32Array(W);
  let i = 0, last = 0, lastDraw = 0, raf = 0;
  const draw = (): void => {
    let sum = 0, k = 0;
    for (let j = 0; j < W; j++) if (ring[j] > 0) { sum += ring[j]; k++; }
    num.textContent = k ? String(Math.round(1000 / (sum / k))) : '-';
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.fillRect(0, H - (16.7 / 50) * H, W, 1); // the 60 fps line (the graph tops out at 50 ms)
    for (let j = 0; j < W; j++) {
      const v = ring[(i + j) % W];
      if (!(v > 0)) continue;
      const h = Math.max(1, Math.min(H, (v / 50) * H));
      ctx.fillStyle = v > 20 ? '#ff8a5c' : v > 17.5 ? '#ffd166' : '#7ee0a1';
      ctx.fillRect(j, H - h, 1, h);
    }
  };
  const frame = (t: number): void => {
    raf = win.requestAnimationFrame(frame);
    if (last && t - last < 250) { ring[i] = t - last; i = (i + 1) % W; }
    last = t;
    if (t - lastDraw >= 250) { lastDraw = t; draw(); }
  };
  const sync = (): void => {
    const on = store.get().perfOverlay;
    if (on && !raf) { box.style.display = 'flex'; last = 0; raf = win.requestAnimationFrame(frame); }
    if (!on && raf) { box.style.display = 'none'; win.cancelAnimationFrame(raf); raf = 0; }
  };
  const unsub = store.subscribe(sync);
  sync();
  return () => { unsub(); if (raf) win.cancelAnimationFrame(raf); box.remove(); };
}
