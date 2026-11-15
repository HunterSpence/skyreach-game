/**
 * Procedural painters: every texture the battle scene needs when no manifest art is loaded. Pure canvas 2D (no Phaser),
 * painterly multi-stop gradients, additive glow, rim light. Seeded, so a regenerated texture is identical (context loss).
 */
import { CREW_COLOURS, css, darken, hueRotate, lighten, mix, type Palette } from './palette';

const TAU = Math.PI * 2;
type G = CanvasRenderingContext2D;

export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function mk(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d') as G];
}
function blob(g: G, x: number, y: number, r: number, color: string, a: number, inner = 0): void {
  const gr = g.createRadialGradient(x, y, r * inner, x, y, r);
  gr.addColorStop(0, css(color, a));
  gr.addColorStop(1, css(color, 0));
  g.fillStyle = gr;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}
function streak(g: G, x: number, y: number, len: number, thick: number, color: string, a: number): void {
  g.save();
  g.translate(x, y);
  g.scale(len / thick, 1);
  blob(g, 0, 0, thick, color, a);
  g.restore();
}
/** Calls fn at x and at the wrapped copies that touch the tile edge. */
function wrapX(w: number, x: number, r: number, fn: (x: number) => void): void {
  fn(x);
  if (x - r < 0) fn(x + w);
  if (x + r > w) fn(x - w);
}
/** Calls fn at (x, y) and at every wrapped copy that touches the tile edge (both axes). Random numbers are drawn BEFORE the call so every copy is identical. */
function wrap2(w: number, h: number, x: number, y: number, r: number, fn: (x: number, y: number) => void): void {
  for (const ox of [0, -w, w]) for (const oy of [0, -h, h]) { const px = x + ox, py = y + oy; if (px + r > 0 && px - r < w && py + r > 0 && py - r < h) fn(px, py); }
}
function poly(pts: number[]): Path2D {
  const p = new Path2D();
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  p.closePath();
  return p;
}

function cloud(g: G, rand: () => number, x: number, y: number, s: number, lit: string, shade: string, a: number): void {
  const n = 6 + ((rand() * 3) | 0);
  const px: number[] = [], py: number[] = [], pr: number[] = [];
  for (let i = 0; i < n; i++) {
    const hump = Math.sin((i / (n - 1)) * Math.PI);
    px.push(x + (i / (n - 1) - 0.5) * s * 2.3 + (rand() - 0.5) * s * 0.2);
    pr.push(s * (0.34 + 0.4 * hump) * (0.8 + rand() * 0.4));
    py.push(y - hump * s * 0.22 + (rand() - 0.5) * s * 0.1);
  }
  for (let i = 0; i < n; i++) blob(g, px[i], py[i] + pr[i] * 0.3, pr[i] * 1.05, shade, a * 0.85);
  for (let i = 0; i < n; i++) blob(g, px[i] - pr[i] * 0.12, py[i] - pr[i] * 0.1, pr[i], lit, a);
  for (let i = 0; i < n; i++) blob(g, px[i] - pr[i] * 0.25, py[i] - pr[i] * 0.32, pr[i] * 0.5, '#ffffff', a * 0.3);
}
function stars(g: G, rand: () => number, n: number, w: number, h: number, c1: string, c2: string, maxR: number): void {
  for (let i = 0; i < n; i++) {
    const x = rand() * w, y = rand() * h, r = 0.5 + Math.pow(rand(), 3) * maxR;
    const col = rand() < 0.5 ? c1 : c2, a = 0.35 + rand() * 0.65;
    if (r < 1.2) { g.fillStyle = css(col, a); g.fillRect(x, y, 1.4, 1.4); } else { blob(g, x, y, r * 3, col, a); blob(g, x, y, r, '#ffffff', a); }
  }
}

// ---------- sky ----------
export function paintSky(p: Palette): HTMLCanvasElement {
  const [c, g] = mk(128, 256);
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, p.skyTop); gr.addColorStop(0.5, p.skyMid); gr.addColorStop(0.86, p.skyLow); gr.addColorStop(1, p.horizon);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 256);
  switch (p.deco) {
    case 'moss': case 'puff':
      blob(g, 86, 214, 130, p.glow, 0.6); blob(g, 86, 214, 40, '#ffffff', 0.55); blob(g, 86, 214, 14, '#ffffff', 0.9); break;
    case 'bolt':
      blob(g, 36, 170, 100, p.glow, 0.28); blob(g, 100, 60, 80, p.glow, 0.14); break;
    case 'ribbon':
      blob(g, 28, 120, 100, p.accent, 0.22); blob(g, 104, 84, 84, p.accent2, 0.2); break;
    case 'ring': {
      const rg = g.createRadialGradient(64, 416, 214, 64, 416, 300);
      rg.addColorStop(0, css(p.horizon, 0)); rg.addColorStop(0.3, css(p.glow, 0.95)); rg.addColorStop(0.5, css(p.accent2, 0.4)); rg.addColorStop(1, css(p.accent2, 0));
      g.fillStyle = rg; g.fillRect(0, 0, 128, 256);
      const pb = g.createRadialGradient(64, 416, 0, 64, 416, 236);
      pb.addColorStop(0, '#040c24'); pb.addColorStop(0.8, '#0c2a62'); pb.addColorStop(1, '#2a6ac0');
      g.fillStyle = pb; g.beginPath(); g.arc(64, 416, 236, 0, TAU); g.fill();
      break;
    }
    default:
      blob(g, 30, 70, 110, '#8a50ff', 0.3); blob(g, 100, 150, 90, '#30d0e0', 0.2); blob(g, 60, 216, 100, '#ff5ab4', 0.18);
  }
  return c;
}

export function paintFar(p: Palette, seed: number): HTMLCanvasElement {
  const [c, g] = mk(512, 512);
  const rand = prng(seed);
  switch (p.deco) {
    case 'moss':
      for (let i = 0; i < 10; i++) { const x = rand() * 512, y = rand() * 512, l = 130 + rand() * 130, t = 9 + rand() * 9; wrap2(512, 512, x, y, l, (px, py) => streak(g, px, py, l, t, mix(p.cloudLit, p.cloudShade, 0.4), 0.3)); }
      break;
    case 'puff':
      for (let i = 0; i < 4; i++) { const x0 = 40 + i * 128 + rand() * 60, y0 = 60 + rand() * 380, s0 = 22 + rand() * 20; wrap2(512, 512, x0, y0, 90, (x, y) => {
        const s = s0, col = mix(p.far, p.skyLow, 0.35);
        g.fillStyle = css(col, 0.55);
        g.beginPath(); g.ellipse(x, y, s * 1.5, s * 0.45, 0, 0, TAU); g.fill();
        g.beginPath(); g.moveTo(x - s * 1.3, y + 2); g.lineTo(x + s * 1.3, y + 2); g.lineTo(x + s * 0.3, y + s * 1.2); g.lineTo(x - s * 0.5, y + s * 0.9); g.closePath(); g.fill();
        g.fillStyle = css('#ffffff', 0.22); g.beginPath(); g.ellipse(x - s * 0.2, y - s * 0.12, s * 1.2, s * 0.2, 0, 0, TAU); g.fill();
      }); }
      for (let i = 0; i < 6; i++) { const x = rand() * 512, y = rand() * 512, l = 120 + rand() * 120, t = 8 + rand() * 6; wrap2(512, 512, x, y, l, (px, py) => streak(g, px, py, l, t, '#ffffff', 0.22)); }
      break;
    case 'bolt':
      for (let i = 0; i < 11; i++) { const x = rand() * 512, y = rand() * 512, r = 90 + rand() * 80; wrap2(512, 512, x, y, r, (px, py) => blob(g, px, py, r, p.far, 0.6)); }
      for (let i = 0; i < 6; i++) { const x = rand() * 512, y = rand() * 512, r = 40 + rand() * 40; wrap2(512, 512, x, y, r, (px, py) => blob(g, px, py, r, p.glow, 0.13)); }
      break;
    case 'spark':
      stars(g, rand, 150, 512, 512, '#ffffff', p.accent, 1.8);
      for (let i = 0; i < 7; i++) {
        const x = rand() * 512, y = rand() * 512;
        g.globalCompositeOperation = 'lighter';
        streak(g, x, y, 34, 2.4, '#ffffff', 0.8);
        g.save(); g.translate(x, y); g.rotate(Math.PI / 2); streak(g, 0, 0, 34, 2.4, '#ffffff', 0.8); g.restore();
        blob(g, x, y, 12, p.accent2, 0.7);
        g.globalCompositeOperation = 'source-over';
      }
      break;
    default: // ribbon, ring
      stars(g, rand, p.deco === 'ring' ? 90 : 170, 512, 512, '#ffffff', p.deco === 'ring' ? p.accent : p.accent2, 1.5);
  }
  return c;
}

export function paintMid(p: Palette, seed: number): HTMLCanvasElement {
  const [c, g] = mk(512, 512);
  const rand = prng(seed);
  const clouds = (n: number, s0: number, s1: number, lit: string, shade: string, a: number) => {
    for (let i = 0; i < n; i++) {
      const s = s0 + rand() * (s1 - s0), y = rand() * 512, x = rand() * 512, seed = (rand() * 1e9) | 0;
      wrap2(512, 512, x, y, s * 1.5, (px, py) => cloud(g, prng(seed), px, py, s, lit, shade, a));
    }
  };
  switch (p.deco) {
    case 'moss': clouds(6, 38, 66, p.cloudLit, p.cloudShade, 0.8); break;
    case 'puff': clouds(8, 44, 80, p.cloudLit, p.cloudShade, 0.9); break;
    case 'bolt': clouds(7, 44, 76, p.cloudLit, p.cloudShade, 0.85); break;
    case 'ribbon':
      g.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 5; k++) {
        const x0 = k * 105 + rand() * 30, wv = 0.07 + rand() * 0.05, ph = rand() * TAU, col = k % 2 ? p.accent2 : p.accent;
        for (let i = 0; i < 70; i++) {
          const x = x0 + i * 2.2, top = 60 + Math.sin(i * wv + ph) * 38 + k * 28, hh = 190 + Math.sin(i * wv * 1.7 + ph) * 50;
          const gr = g.createLinearGradient(0, top, 0, top + hh);
          const al = 0.15 * Math.sin((i / 70) * Math.PI);
          gr.addColorStop(0, css(col, 0)); gr.addColorStop(0.3, css(col, al * 2)); gr.addColorStop(1, css(col, 0));
          g.fillStyle = gr;
          wrapX(512, x, 4, (xx) => g.fillRect(xx, top, 2.6, hh));
        }
      }
      g.globalCompositeOperation = 'source-over';
      clouds(3, 40, 60, p.cloudLit, p.cloudShade, 0.28);
      break;
    case 'ring':
      for (let i = 0; i < 12; i++) { const x = rand() * 512, y = rand() * 512, l = 140 + rand() * 140, t = 3 + rand() * 4, c = rand() < 0.5 ? p.glow : p.accent2; wrap2(512, 512, x, y, l, (px, py) => streak(g, px, py, l, t, c, 0.22)); }
      break;
    default:
      for (let i = 0; i < 8; i++) { const x = rand() * 512, y = rand() * 512, r = 80 + rand() * 80, c = rand() < 0.5 ? '#8a50ff' : '#30c8e0'; wrap2(512, 512, x, y, r, (px, py) => blob(g, px, py, r, c, 0.16)); }
      for (let i = 0; i < 9; i++) {
        const x = rand() * 512, y = rand() * 512, s = 5 + rand() * 7;
        blob(g, x, y, s * 4, p.accent, 0.35);
        g.fillStyle = css(p.crystalLight, 0.95);
        g.beginPath(); g.moveTo(x, y - s * 1.6); g.lineTo(x + s, y); g.lineTo(x, y + s * 1.6); g.lineTo(x - s, y); g.closePath(); g.fill();
      }
  }
  return c;
}

/** Cloud sea / hills / peaks along the bottom (512 x 170, tiles horizontally). */
export function paintSea(p: Palette, seed: number): HTMLCanvasElement {
  const W = 512, H = 170;
  const [c, g] = mk(W, H);
  const rand = prng(seed);
  const fade = (top: number, col: string, a: number) => {
    const gr = g.createLinearGradient(0, top, 0, H);
    gr.addColorStop(0, css(col, 0)); gr.addColorStop(0.45, css(col, a * 0.8)); gr.addColorStop(1, css(col, a));
    g.fillStyle = gr; g.fillRect(0, top, W, H - top);
  };
  const bank = (n: number, y0: number, y1: number, s0: number, s1: number, lit: string, shade: string, a: number) => {
    for (let i = 0; i < n; i++) {
      const x = (i / n) * W + rand() * 20, y = y0 + rand() * (y1 - y0), s = s0 + rand() * (s1 - s0), seed = (rand() * 1e9) | 0;
      for (const ox of [0, -W, W]) cloud(g, prng(seed), x + ox, y, s, lit, shade, a);
    }
  };
  switch (p.deco) {
    case 'moss': {
      for (const [k, col, base, amp] of [[0, mix(p.far, '#4a8a6a', 0.55), 76, 20], [1, '#2f7a56', 104, 16], [2, '#1d5640', 134, 12]] as [number, string, number, number][]) {
        g.beginPath(); g.moveTo(0, H);
        for (let x = 0; x <= W; x += 8) g.lineTo(x, base + Math.sin((x / W) * TAU * (2 + k) + k * 1.7) * amp + Math.sin((x / W) * TAU * (5 + k) + k) * amp * 0.3);
        g.lineTo(W, H); g.closePath();
        const gr = g.createLinearGradient(0, base - amp, 0, H);
        gr.addColorStop(0, lighten(col, 0.22)); gr.addColorStop(0.25, col); gr.addColorStop(1, darken(col, 0.45));
        g.fillStyle = gr; g.fill();
        blob(g, 0, 0, 0.001, col, 0);
      }
      bank(9, 70, 150, 18, 30, p.cloudLit, p.cloudShade, 0.32);
      break;
    }
    case 'puff':
      fade(40, mix(p.skyLow, p.cloudShade, 0.35), 0.95);
      bank(7, 58, 82, 36, 54, mix(p.cloudLit, p.glow, 0.28), p.cloudShade, 0.9);
      bank(9, 96, 130, 34, 52, p.cloudLit, p.cloudShade, 1);
      bank(9, 132, 168, 34, 52, '#ffffff', mix(p.cloudShade, p.skyLow, 0.4), 1);
      break;
    case 'bolt':
      fade(36, p.cloudShade, 1);
      bank(8, 62, 96, 36, 56, p.cloudLit, darken(p.cloudShade, 0.5), 0.95);
      bank(9, 108, 160, 34, 54, mix(p.cloudLit, p.glow, 0.25), darken(p.cloudShade, 0.6), 1);
      g.strokeStyle = css('#cfd8ff', 0.12); g.lineWidth = 1;
      for (let i = 0; i < 55; i++) { const x = rand() * W, y = rand() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 7, y + 20); g.stroke(); }
      break;
    case 'ribbon':
      for (const [k, col, base, amp] of [[0, mix(p.far, p.skyLow, 0.5), 92, 54], [1, darken(p.far, 0.2), 120, 46]] as [number, string, number, number][]) {
        const px: number[] = [];
        const n = 6 + k;
        for (let i = 0; i < n; i++) px.push((i / n) * W + rand() * 24);
        for (const ox of [0, -W, W]) {
          for (let i = 0; i < n; i++) {
            const x = px[i] + ox, hh = amp * (0.55 + rand() * 0.5), wd = 52 + rand() * 30;
            g.fillStyle = col; g.beginPath(); g.moveTo(x - wd, H); g.lineTo(x, base + amp - hh); g.lineTo(x + wd, H); g.closePath(); g.fill();
            g.fillStyle = css(lighten(p.cloudLit, 0.4), 0.55 - k * 0.2); g.beginPath(); g.moveTo(x - wd * 0.55, H); g.lineTo(x, base + amp - hh); g.lineTo(x + wd * 0.1, H); g.closePath(); g.fill();
          }
        }
      }
      fade(100, '#0d2a44', 0.9);
      break;
    case 'ring':
      fade(40, mix(p.skyLow, '#0a1a3c', 0.3), 0.85);
      for (let i = 0; i < 16; i++) { const x = rand() * W, y = 60 + rand() * 100, l = 120 + rand() * 120, t = 3 + rand() * 6, c = rand() < 0.45 ? p.glow : p.cloudLit; wrapX(W, x, l, (xx) => streak(g, xx, y, l, t, c, 0.3)); }
      blob(g, 256, 170, 300, p.glow, 0.28);
      break;
    default:
      fade(50, mix(p.skyLow, '#14083a', 0.4), 0.9);
      for (let i = 0; i < 7; i++) { const x = rand() * W, y = 90 + rand() * 80, r = 70 + rand() * 50, c = rand() < 0.5 ? '#9a58ff' : '#38d0e8'; wrapX(W, x, r, (xx) => blob(g, xx, y, r, c, 0.22)); }
      stars(g, rand, 40, W, H, '#ffffff', p.accent, 1.4);
  }
  return c;
}

/** Stone ledge the crew stands on (1024 x 80, drawn at 2x, tiles horizontally). */
export function paintLedge(p: Palette, seed: number): HTMLCanvasElement {
  const W = 1024, H = 80;
  const [c, g] = mk(W, H);
  const rand = prng(seed);
  const stone = mix('#3a3f58', p.skyMid, 0.18);
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, lighten(stone, 0.3)); gr.addColorStop(0.12, stone); gr.addColorStop(1, darken(stone, 0.7));
  g.fillStyle = gr; g.fillRect(0, 8, W, H - 8);
  for (let row = 0; row < 4; row++) {
    const y = 14 + row * 18, off = (row % 2) * 48;
    for (let x = -off; x < W; x += 96) {
      g.fillStyle = css(rand() < 0.5 ? '#000000' : '#ffffff', 0.04 + rand() * 0.06);
      g.fillRect(x + 2, y + 2, 92, 14);
      g.fillStyle = css('#000000', 0.35); g.fillRect(x + 94, y, 2, 18);
    }
    g.fillStyle = css('#000000', 0.3); g.fillRect(0, y + 17, W, 2);
  }
  g.fillStyle = css(lighten(p.accent, 0.35), 0.95); g.fillRect(0, 6, W, 3);
  blob(g, 0, 0, 0.001, p.accent, 0);
  const rg = g.createLinearGradient(0, 0, 0, 22);
  rg.addColorStop(0, css(p.accent, 0.55)); rg.addColorStop(1, css(p.accent, 0));
  g.fillStyle = rg; g.fillRect(0, 7, W, 20);
  return c;
}

// ---------- crystals ----------
const LIGHT_ANG = -2.25;
function facetColour(p: Palette, l: number): string {
  return l < 0.5 ? mix(p.crystalDark, p.crystalMid, l * 2) : mix(p.crystalMid, p.crystalLight, (l - 0.5) * 2);
}
interface GemOpt { n: number; rx: number; ry: number; rot?: number; jit?: number; spike?: number; seed: number; core?: boolean }
/** One faceted gem: outer ring of quads, an inner table, rim light on the lit edges. */
function gem(g: G, p: Palette, cx: number, cy: number, o: GemOpt): void {
  const rand = prng(o.seed);
  const n = o.n, jit = o.jit ?? 0.14, rot = o.rot ?? 0;
  const ox: number[] = [], oy: number[] = [], ix: number[] = [], iy: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * TAU - Math.PI / 2;
    const k = (1 - rand() * jit) * (o.spike && i % 2 === 0 ? o.spike : 1);
    ox.push(cx + Math.cos(a) * o.rx * k); oy.push(cy + Math.sin(a) * o.ry * k);
    const ik = 0.5 + rand() * 0.06;
    ix.push(cx + Math.cos(a + 0.12) * o.rx * ik); iy.push(cy + Math.sin(a + 0.12) * o.ry * ik - o.ry * 0.04);
  }
  const face = (pts: number[], l: number) => {
    g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    g.fillStyle = facetColour(p, Math.max(0, Math.min(1, l))); g.fill();
    g.strokeStyle = css(p.crystalDark, 0.5); g.lineWidth = 1.1; g.stroke();
  };
  const lum = (x: number, y: number) => 0.5 + 0.5 * Math.cos(Math.atan2(y - cy, x - cx) - LIGHT_ANG);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    face([ox[i], oy[i], ox[j], oy[j], ix[j], iy[j], ix[i], iy[i]], lum((ox[i] + ox[j]) / 2, (oy[i] + oy[j]) / 2) * 0.95 + (i % 2 ? 0.07 : -0.05));
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    face([ix[i], iy[i], ix[j], iy[j], cx, cy - o.ry * 0.03], 0.35 + lum((ix[i] + ix[j]) / 2, (iy[i] + iy[j]) / 2) * 0.62);
  }
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = css(darken(p.crystalDark, 0.55), 0.85); g.lineWidth = 3;
  g.beginPath(); g.moveTo(ox[0], oy[0]); for (let i = 1; i < n; i++) g.lineTo(ox[i], oy[i]); g.closePath(); g.stroke();
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const l = lum((ox[i] + ox[j]) / 2, (oy[i] + oy[j]) / 2);
    if (l > 0.6) {
      g.strokeStyle = css(lighten(p.crystalLight, 0.6), 0.4 + l * 0.55); g.lineWidth = 2.6;
      g.beginPath(); g.moveTo(ox[i], oy[i]); g.lineTo(ox[j], oy[j]); g.stroke();
    }
  }
  g.fillStyle = css('#ffffff', 0.3);
  g.beginPath(); g.moveTo(ix[0], iy[0]); g.lineTo(ox[0], oy[0]); g.lineTo(ox[1 % n], oy[1 % n]); g.closePath(); g.fill();
  if (o.core !== false) socket(g, p, cx, cy - o.ry * 0.03, Math.min(o.rx, o.ry) * 0.3);
}
function socket(g: G, p: Palette, x: number, y: number, r: number): void {
  g.fillStyle = css(darken(p.crystalDark, 0.5), 0.92);
  g.beginPath();
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.39; g.lineTo(x + Math.cos(a) * r * 1.25, y + Math.sin(a) * r * 1.25); }
  g.closePath(); g.fill();
  blob(g, x, y, r * 2.2, p.core, 0.7);
  blob(g, x, y, r * 0.9, '#ffffff', 0.85);
}

function decoBack(g: G, p: Palette, S: number, rand: () => number): void {
  g.lineCap = 'round';
  if (p.deco === 'ribbon') {
    for (const [col, dy] of [[p.accent, -0.22], [p.accent2, 0.2]] as [string, number][]) {
      for (const [w, a] of [[16, 0.2], [7, 0.55], [2.5, 0.95]] as [number, number][]) {
        g.strokeStyle = css(col, a); g.lineWidth = w;
        g.beginPath(); g.moveTo(S * 0.06, S * (0.55 + dy * 0.4)); g.bezierCurveTo(S * 0.3, S * (0.15 + dy), S * 0.7, S * (0.95 + dy), S * 0.94, S * (0.4 + dy * 0.4)); g.stroke();
      }
    }
  } else if (p.deco === 'ring') {
    g.strokeStyle = css(p.accent, 0.5); g.lineWidth = 5;
    g.beginPath(); g.ellipse(S / 2, S * 0.5, S * 0.47, S * 0.12, -0.35, Math.PI, TAU); g.stroke();
  } else if (p.deco === 'bolt') {
    for (let k = 0; k < 5; k++) {
      let x = S / 2, y = S / 2; const a = (k / 5) * TAU + 0.3;
      g.beginPath(); g.moveTo(x, y);
      for (let i = 0; i < 5; i++) { x += Math.cos(a + (rand() - 0.5) * 0.9) * S * 0.1; y += Math.sin(a + (rand() - 0.5) * 0.9) * S * 0.1; g.lineTo(x, y); }
      for (const [w, al] of [[7, 0.22], [2.4, 0.9]] as [number, number][]) { g.strokeStyle = css(w > 3 ? p.glow : '#e8e4ff', al); g.lineWidth = w; g.stroke(); }
    }
  }
}
function decoFront(g: G, p: Palette, S: number, rand: () => number): void {
  if (p.deco === 'moss') {
    for (let i = 0; i < 9; i++) {
      const a = 0.25 + (i / 9) * 2.65, x = S / 2 + Math.cos(a) * S * 0.2 * (0.8 + rand() * 0.4), y = S * 0.56 + Math.sin(a) * S * 0.2;
      blob(g, x, y, S * 0.07, '#4f9a3c', 0.9); blob(g, x - 2, y - 3, S * 0.04, '#9ad060', 0.8);
      if (i % 3 === 0) { g.fillStyle = css(i % 2 ? '#ff8ab4' : '#fff6e0', 1); g.beginPath(); g.arc(x + 3, y - 5, 2.6, 0, TAU); g.fill(); }
    }
  } else if (p.deco === 'puff') {
    for (let i = 0; i < 4; i++) cloud(g, rand, S * (0.28 + i * 0.15), S * (0.8 - (i % 2) * 0.04), S * 0.075, p.cloudLit, p.cloudShade, 0.95);
  } else if (p.deco === 'ring') {
    g.strokeStyle = css(lighten(p.accent, 0.4), 0.95); g.lineWidth = 5;
    g.beginPath(); g.ellipse(S / 2, S * 0.5, S * 0.47, S * 0.12, -0.35, 0, Math.PI); g.stroke();
    g.strokeStyle = css(p.accent, 0.35); g.lineWidth = 11; g.stroke();
  } else if (p.deco === 'spark') {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) {
      const a = rand() * TAU, d = S * (0.36 + rand() * 0.1), x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d;
      streak(g, x, y, 14, 1.8, '#ffffff', 0.9); g.save(); g.translate(x, y); g.rotate(Math.PI / 2); streak(g, 0, 0, 14, 1.8, '#ffffff', 0.9); g.restore();
      blob(g, x, y, 8, p.accent2, 0.7);
    }
    g.globalCompositeOperation = 'source-over';
  }
}

export interface Art { canvas: HTMLCanvasElement; sockets: [number, number][] }

export function paintSentinel(p: Palette, variant: 1 | 2, seed: number): Art {
  const S = 300;
  const [c, g] = mk(S, S);
  const rand = prng(seed);
  blob(g, S / 2, S * 0.52, S * 0.4, '#0a1030', 0.38, 0.45); // soft contact shadow so a pale crystal still separates from a bright sky
  decoBack(g, p, S, rand);
  if (variant === 1) {
    gem(g, p, S / 2, S * 0.5, { n: 8, rx: S * 0.27, ry: S * 0.38, spike: 1.16, seed: seed + 1 });
    blob(g, S / 2, S * 0.5, S * 0.33, p.crystalLight, 0.12);
  } else {
    g.strokeStyle = css(p.core, 0.35); g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(S * 0.5, S * 0.47); g.lineTo(S * 0.2, S * 0.64); g.moveTo(S * 0.5, S * 0.47); g.lineTo(S * 0.8, S * 0.68); g.stroke();
    gem(g, p, S * 0.2, S * 0.66, { n: 5, rx: S * 0.1, ry: S * 0.14, rot: 0.5, seed: seed + 2, core: false });
    gem(g, p, S * 0.8, S * 0.69, { n: 5, rx: S * 0.085, ry: S * 0.12, rot: -0.4, seed: seed + 3, core: false });
    gem(g, p, S * 0.5, S * 0.47, { n: 6, rx: S * 0.22, ry: S * 0.3, spike: 1.12, seed: seed + 4 });
  }
  decoFront(g, p, S, rand);
  return { canvas: c, sockets: [[0.5, variant === 1 ? 0.5 : 0.47]] };
}

interface GuardianDesign { n: number; rx: number; ry: number; rot?: number; spike?: number; orn: string[] }
const GUARDIANS: GuardianDesign[] = [
  { n: 8, rx: 0.3, ry: 0.3, orn: ['moss', 'crown'] },
  { n: 6, rx: 0.2, ry: 0.36, spike: 1.22, orn: ['halo', 'spires'] },
  { n: 7, rx: 0.26, ry: 0.27, orn: ['horns', 'puffs'] },
  { n: 8, rx: 0.34, ry: 0.25, orn: ['plates', 'puffs'] },
  { n: 6, rx: 0.17, ry: 0.3, orn: ['wings'] },
  { n: 4, rx: 0.27, ry: 0.3, rot: Math.PI / 4, orn: ['rods', 'plates'] },
  { n: 6, rx: 0.22, ry: 0.24, orn: ['serpent'] },
  { n: 5, rx: 0.23, ry: 0.34, spike: 1.2, orn: ['crown', 'prism'] },
  { n: 8, rx: 0.18, ry: 0.18, orn: ['rings'] },
  { n: 12, rx: 0.29, ry: 0.29, orn: ['eclipse', 'rings'] },
  { n: 7, rx: 0.24, ry: 0.29, orn: ['tail', 'crown'] },
  { n: 5, rx: 0.19, ry: 0.38, spike: 1.3, orn: ['spires', 'halo', 'rings'] },
];
export const isKeeperSlot = (slot: number): boolean => slot % 2 === 1;

export function paintGuardian(p: Palette, slot: number, seed: number): Art {
  const S = 480;
  const [c, g] = mk(S, S);
  const d = GUARDIANS[slot % GUARDIANS.length];
  const rand = prng(seed);
  const cx = S / 2, cy = S * 0.52, has = (k: string) => d.orn.includes(k);
  const pal = has('eclipse') ? { ...p, crystalLight: mix(p.crystalLight, p.crystalDark, 0.55), crystalMid: darken(p.crystalDark, 0.2), crystalDark: darken(p.crystalDark, 0.55) } : p;
  g.lineCap = 'round';
  blob(g, cx, cy, S * 0.4, '#0a1030', 0.4, 0.45);
  const ring = (rx: number, ry: number, rot: number, front: boolean) => {
    g.save(); g.translate(cx, cy); g.rotate(rot);
    for (const [w, a] of [[16, 0.18], [6, front ? 0.95 : 0.5]] as [number, number][]) {
      g.strokeStyle = css(front ? lighten(p.accent, 0.3) : p.accent, a); g.lineWidth = w;
      g.beginPath(); g.ellipse(0, 0, rx, ry, 0, front ? 0 : Math.PI, front ? Math.PI : TAU); g.stroke();
    }
    g.restore();
  };
  if (has('halo')) {
    for (const [w, a] of [[30, 0.18], [12, 0.6], [4, 0.95]] as [number, number][]) { g.strokeStyle = css(lighten(p.accent, 0.2), a); g.lineWidth = w; g.beginPath(); g.arc(cx, cy - S * 0.02, S * 0.36, 0, TAU); g.stroke(); }
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; g.fillStyle = css(p.accent, 0.8); g.beginPath(); g.moveTo(cx + Math.cos(a - 0.05) * S * 0.38, cy + Math.sin(a - 0.05) * S * 0.38); g.lineTo(cx + Math.cos(a) * S * 0.45, cy + Math.sin(a) * S * 0.45); g.lineTo(cx + Math.cos(a + 0.05) * S * 0.38, cy + Math.sin(a + 0.05) * S * 0.38); g.fill(); }
  }
  if (has('eclipse')) { blob(g, cx, cy, S * 0.5, p.core, 0.75, 0.35); blob(g, cx, cy, S * 0.34, '#ffffff', 0.9, 0.6); }
  if (has('tail')) for (let i = 0; i < 18; i++) { const t = i / 17; blob(g, cx + S * (0.12 + t * 0.34), cy - S * (0.1 + t * 0.32), S * (0.12 - t * 0.09), mix('#ffffff', p.accent, t), 0.55 * (1 - t) + 0.05); }
  if (has('serpent')) for (let i = 0; i < 11; i++) { const t = i / 10, x = cx - S * 0.34 + Math.sin(t * 6.5) * S * 0.07, y = cy + S * 0.3 - t * S * 0.62; gem(g, pal, x, y, { n: 5, rx: S * (0.07 - t * 0.02), ry: S * 0.07, seed: seed + 20 + i, core: false }); }
  if (has('wings')) for (const sgn of [-1, 1]) { gem(g, pal, cx + sgn * S * 0.3, cy - S * 0.06, { n: 4, rx: S * 0.08, ry: S * 0.27, rot: sgn * 0.55, seed: seed + 5, core: false }); gem(g, pal, cx + sgn * S * 0.36, cy + S * 0.1, { n: 4, rx: S * 0.06, ry: S * 0.18, rot: sgn * 0.8, seed: seed + 6, core: false }); }
  if (has('spires')) for (const sgn of [-1, 1]) gem(g, pal, cx + sgn * S * 0.22, cy - S * 0.1, { n: 4, rx: S * 0.05, ry: S * 0.26, rot: sgn * 0.12, seed: seed + 7, core: false });
  if (has('rings')) { ring(S * 0.42, S * 0.12, -0.35, false); if (has('eclipse')) ring(S * 0.38, S * 0.1, 0.3, false); }
  if (has('plates')) for (let i = 0; i < 3; i++) gem(g, pal, cx, cy + (i - 1) * S * 0.13, { n: 6, rx: S * (0.34 - Math.abs(i - 1) * 0.04), ry: S * 0.075, seed: seed + 9 + i, core: false });
  if (has('horns')) for (const sgn of [-1, 1]) { gem(g, pal, cx + sgn * S * 0.22, cy - S * 0.24, { n: 4, rx: S * 0.07, ry: S * 0.22, rot: sgn * 0.75, seed: seed + 12, core: false }); gem(g, pal, cx + sgn * S * 0.3, cy - S * 0.12, { n: 4, rx: S * 0.05, ry: S * 0.14, rot: sgn * 1.1, seed: seed + 13, core: false }); }
  if (has('rods')) for (let i = 0; i < 4; i++) { const x = cx + (i - 1.5) * S * 0.1, y = cy - S * 0.34; g.strokeStyle = css(p.crystalMid, 1); g.lineWidth = 4; g.beginPath(); g.moveTo(x, cy - S * 0.2); g.lineTo(x, y); g.stroke(); blob(g, x, y, 14, p.glow, 0.9); blob(g, x, y, 5, '#ffffff', 1); }
  gem(g, pal, cx, cy, { n: d.n, rx: S * d.rx, ry: S * d.ry, rot: d.rot, spike: d.spike, seed: seed + 1, core: false });
  if (has('prism')) {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) { g.fillStyle = css(hueRotate('#ff4040', i * 60), 0.2); g.beginPath(); g.moveTo(cx, cy - S * 0.2); g.lineTo(cx - S * 0.2 + i * S * 0.08, cy + S * 0.26); g.lineTo(cx - S * 0.12 + i * S * 0.08, cy + S * 0.26); g.fill(); }
    g.globalCompositeOperation = 'source-over';
  }
  if (has('moss')) for (let i = 0; i < 12; i++) { const a = 0.2 + (i / 12) * 2.75, x = cx + Math.cos(a) * S * 0.2, y = cy + Math.sin(a) * S * 0.2 + S * 0.06; blob(g, x, y, S * 0.06, '#4f9a3c', 0.9); blob(g, x - 3, y - 4, S * 0.035, '#9ad060', 0.8); }
  if (has('puffs')) for (let i = 0; i < 5; i++) cloud(g, rand, cx + (i - 2) * S * 0.12, cy + S * (0.26 - (i % 2) * 0.03), S * 0.06, p.cloudLit, p.cloudShade, 0.95);
  if (has('crown')) for (let i = 0; i < 5; i++) { const t = (i - 2) / 2, x = cx + t * S * 0.17, y = cy - S * d.ry * (0.84 - Math.abs(t) * 0.12); gem(g, pal, x, y, { n: 3, rx: S * 0.035, ry: S * (0.1 - Math.abs(t) * 0.03), rot: t * 0.3, seed: seed + 30 + i, core: false }); }
  if (has('spires')) for (const sgn of [-1, 1]) gem(g, pal, cx + sgn * S * 0.11, cy - S * 0.2, { n: 4, rx: S * 0.045, ry: S * 0.2, rot: sgn * 0.08, seed: seed + 40, core: false });
  if (has('rings')) { ring(S * 0.42, S * 0.12, -0.35, true); if (has('eclipse')) ring(S * 0.38, S * 0.1, 0.3, true); }
  if (has('eclipse')) { g.strokeStyle = css('#ffffff', 0.9); g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, S * 0.29, -2.6, -0.5); g.stroke(); }
  const keeper = isKeeperSlot(slot);
  const sockets: [number, number][] = keeper ? [[0.5, 0.4], [0.5, 0.6]] : [[0.5, 0.5]];
  if (keeper) { socket(g, p, S * 0.5, S * 0.4 * 1.0 + S * 0.0, S * 0.05); socket(g, p, S * 0.5, S * 0.6, S * 0.075); } else socket(g, p, cx, cy - S * 0.01, S * 0.085);
  return { canvas: c, sockets };
}

// ---------- crew ----------
/** `tint` recolours the Climber's cloak for its class (procedural fallback until class art loads). */
export function paintCrew(id: string, tint?: string): HTMLCanvasElement {
  const [c, g] = mk(120, 160);
  const col = tint ? { main: darken(tint, 0.15), rim: lighten(tint, 0.45), accent: '#ffd36a' } : CREW_COLOURS[id];
  const part = (path: Path2D, body: string, rim: string = col.rim) => {
    g.save();
    g.fillStyle = rim; g.fill(path);
    g.clip(path);
    g.translate(2.6, 2.8);
    g.fillStyle = body; g.fill(path);
    g.restore();
  };
  const dark = '#121528', mid = darken(col.main, 0.55), cl = darken(col.main, 0.25);
  const legs = () => { part(poly([49, 104, 61, 104, 59, 156, 46, 156]), dark); part(poly([60, 104, 72, 104, 75, 156, 62, 156]), dark); };
  const head = (r = 11, y = 44) => { g.save(); g.beginPath(); g.arc(60, y, r, 0, TAU); const p = new Path2D(); p.arc(60, y, r, 0, TAU); g.restore(); part(p, dark); };
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, color: string) => { g.strokeStyle = color; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  const glow = (x: number, y: number, r: number, color: string) => { g.globalCompositeOperation = 'lighter'; blob(g, x, y, r, color, 0.9); blob(g, x, y, r * 0.35, '#ffffff', 0.95); g.globalCompositeOperation = 'source-over'; };
  switch (id) {
    case 'climber':
      part(poly([44, 58, 76, 58, 94, 132, 60, 146, 26, 132]), cl, col.rim);
      line(88, 66, 100, 152, 3.4, '#6a5238'); legs();
      part(poly([45, 60, 75, 60, 72, 108, 48, 108]), mid, col.rim);
      part(poly([44, 64, 76, 64, 78, 70, 42, 70]), col.accent, lighten(col.accent, 0.5));
      head(); part(poly([48, 40, 60, 30, 72, 40, 70, 34, 60, 25, 50, 34]), '#e6ecf4', '#ffffff');
      line(49, 46, 71, 46, 4.2, '#c89a3c'); glow(88, 60, 18, col.rim); line(84, 54, 88, 70, 5, '#dffcf6'); break;
    case 'crew1':
      part(poly([36, 60, 84, 60, 80, 112, 40, 112]), cl, col.rim); legs(); head(12, 46);
      for (const x of [42, 56, 70, 80]) { g.fillStyle = '#b08a64'; g.beginPath(); g.arc(x, 62, 7, 0, TAU); g.fill(); }
      g.strokeStyle = '#d8b88a'; g.lineWidth = 4; g.beginPath(); g.ellipse(46, 92, 11, 8, 0.4, 0, TAU); g.stroke();
      line(92, 48, 92, 152, 4, '#3a3c48'); g.strokeStyle = '#5a5e70'; g.lineWidth = 4; g.beginPath(); g.arc(92, 46, 9, 0, TAU); g.stroke(); line(84, 56, 100, 56, 4, '#5a5e70'); glow(92, 46, 10, col.rim); break;
    case 'crew2':
      part(poly([48, 60, 72, 60, 69, 108, 51, 108]), cl, col.rim); legs(); head(10, 46);
      part(poly([48, 44, 60, 22, 74, 44, 70, 56, 50, 56]), col.main, col.rim);
      part(poly([70, 28, 84, 14, 78, 34]), col.accent, '#ffffff');
      g.strokeStyle = '#3a2c20'; g.lineWidth = 3.6; g.beginPath(); g.arc(46, 84, 44, -0.95, 0.95); g.stroke();
      line(46, 40, 46, 128, 1.4, '#e8ffd0');
      for (const y of [58, 74, 90, 106]) glow(36 - Math.abs(y - 82) * 0.1, y, 4, col.rim);
      line(72, 70, 82, 104, 7, '#4a3a2a'); break;
    case 'crew3':
      part(poly([46, 58, 74, 58, 90, 156, 30, 156]), col.main, col.rim);
      part(poly([48, 64, 72, 64, 74, 72, 46, 72]), '#fff4c0', '#ffffff'); head(10.5, 44);
      part(poly([48, 42, 60, 30, 72, 42, 72, 50, 48, 50]), col.accent, '#ffffff');
      line(94, 52, 94, 152, 3.6, '#7a5a30'); glow(94, 40, 20, col.rim);
      for (const [x, y, r] of [[26, 66, 0.3], [104, 96, -0.4], [24, 112, 0.2]]) { g.save(); g.translate(x, y); g.rotate(r); g.fillStyle = css(col.accent, 0.92); g.fillRect(-7, -9, 14, 18); g.restore(); } break;
    case 'crew4':
      part(poly([44, 58, 76, 58, 110, 116, 92, 150, 60, 138, 30, 150, 14, 112]), darken(col.main, 0.6), col.rim);
      legs(); part(poly([46, 60, 74, 60, 72, 108, 48, 108]), cl, col.rim); head(10.5, 44);
      part(poly([46, 42, 40, 18, 52, 30, 58, 10, 64, 28, 76, 14, 74, 40]), col.main, col.rim);
      for (const x of [28, 92]) { g.strokeStyle = col.accent; g.lineWidth = 3; g.beginPath(); g.moveTo(x, 70); g.lineTo(x + 8, 78); g.lineTo(x - 3, 86); g.lineTo(x + 7, 96); g.stroke(); glow(x + 3, 84, 12, col.accent); } break;
    case 'crew5':
      part(poly([42, 58, 78, 58, 104, 140, 60, 152, 18, 140]), darken(col.main, 0.5), col.rim);
      for (let i = 0; i < 12; i++) { g.fillStyle = css('#ffffff', 0.6 + (i % 3) * 0.15); g.fillRect(24 + ((i * 37) % 70), 92 + ((i * 23) % 50), 1.8, 1.8); }
      legs(); part(poly([44, 60, 76, 60, 73, 108, 47, 108]), mid, '#e0e8ff');
      for (const x of [42, 78]) { const p = new Path2D(); p.arc(x, 62, 9, 0, TAU); part(p, cl, '#ffffff'); }
      head(11, 43); part(poly([48, 40, 60, 28, 72, 40, 72, 46, 48, 46]), '#c8d4f0', '#ffffff'); part(poly([60, 28, 74, 20, 70, 38]), '#e8f0ff', '#ffffff');
      line(96, 18, 96, 152, 3.4, '#aeb8d8'); glow(96, 14, 16, '#bfe0ff'); line(96, 14, 112, 2, 4, css('#bfe0ff', 0.6)); break;
    default: break;
  }
  return c;
}

// ---------- the dragon pet (procedural fallback until manifest art loads) ----------
export type DragonLook = 'egg' | 'hatchling' | 'drake' | 'sky';
/** Facing right. Sizes grow by stage; the texture is square so one scale rule fits every stage. */
export function paintDragon(look: DragonLook): HTMLCanvasElement {
  const S = 192;
  const [c, g] = mk(S, S);
  if (look === 'egg') {
    const gr = g.createRadialGradient(84, 78, 6, 96, 104, 70);
    gr.addColorStop(0, '#fff4dc'); gr.addColorStop(0.55, '#f2b866'); gr.addColorStop(1, '#8c4a24');
    g.fillStyle = gr; g.beginPath(); g.ellipse(96, 112, 46, 60, 0, 0, TAU); g.fill();
    g.strokeStyle = css('#5a2a14', 0.55); g.lineWidth = 3;
    for (const [x, y] of [[78, 92], [110, 120], [92, 140]]) { g.beginPath(); g.arc(x, y, 7, 0, TAU); g.stroke(); }
    g.globalCompositeOperation = 'lighter'; blob(g, 96, 112, 64, '#ffb25a', 0.35); g.globalCompositeOperation = 'source-over';
    return c;
  }
  const sz = look === 'hatchling' ? 0.62 : look === 'drake' ? 0.82 : 1;
  const body = look === 'sky' ? '#4a7cff' : look === 'drake' ? '#e0632e' : '#f08a3c';
  const belly = look === 'sky' ? '#bfe6ff' : '#ffd38a';
  const wing = look === 'sky' ? '#2b3e9e' : '#9c3a1c';
  g.translate(96, 100); g.scale(sz, sz); g.translate(-96, -100);
  const part = (path: Path2D, fill: string, rim: string) => { g.fillStyle = rim; g.fill(path); g.save(); g.clip(path); g.translate(2.4, 2.6); g.fillStyle = fill; g.fill(path); g.restore(); };
  // wings (back, then front), tail, body, neck, head
  part(poly([86, 92, 40, 30, 58, 62, 22, 58, 52, 88, 30, 104, 82, 108]), darken(wing, 0.25), lighten(wing, 0.35));
  part(poly([104, 90, 120, 18, 128, 58, 160, 40, 140, 84, 166, 92, 112, 110]), wing, lighten(wing, 0.5));
  part(poly([70, 116, 30, 128, 6, 150, 36, 138, 62, 134, 78, 128]), darken(body, 0.2), lighten(body, 0.4));
  const torso = new Path2D(); torso.ellipse(94, 116, 34, 22, -0.2, 0, TAU); part(torso, body, lighten(body, 0.45));
  const tummy = new Path2D(); tummy.ellipse(98, 124, 22, 11, -0.2, 0, TAU); g.fillStyle = css(belly, 0.85); g.fill(tummy);
  part(poly([110, 104, 132, 74, 146, 78, 128, 112]), body, lighten(body, 0.45));
  const head = new Path2D(); head.ellipse(150, 72, 20, 14, 0.15, 0, TAU); part(head, body, lighten(body, 0.5));
  part(poly([160, 66, 184, 74, 160, 84]), lighten(body, 0.1), lighten(body, 0.55)); // snout
  part(poly([140, 60, 132, 38, 148, 56]), belly, '#ffffff'); part(poly([150, 58, 150, 36, 158, 56]), belly, '#ffffff'); // horns
  g.fillStyle = '#fff6d0'; g.beginPath(); g.arc(156, 68, 3.4, 0, TAU); g.fill();
  for (const x of [84, 104]) { g.fillStyle = darken(body, 0.35); g.fillRect(x, 132, 7, 14); } // legs
  g.globalCompositeOperation = 'lighter'; blob(g, 172, 76, 16, look === 'sky' ? '#8fd8ff' : '#ffb25a', 0.55); g.globalCompositeOperation = 'source-over';
  return c;
}

/** A soft elliptical contact shadow (drawn black; the scene sets its size and alpha). */
export function paintShadow(): HTMLCanvasElement {
  const [c, g] = mk(128, 64);
  const gr = g.createRadialGradient(64, 32, 0, 64, 32, 64);
  gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.setTransform(1, 0, 0, 0.5, 0, 16); g.fillStyle = gr; g.fillRect(0, -32, 128, 128);
  return c;
}

// ---------- fx ----------
export type FxKey = 'glow' | 'spark' | 'ring' | 'shard0' | 'shard1' | 'shard2' | 'streak' | 'bolt' | 'slash' | 'rune' | 'crackS1' | 'crackS2' | 'crackG1' | 'crackG2' | 'mote' | 'ray' | 'curtain' | 'drop';
export function paintFx(k: FxKey): HTMLCanvasElement {
  switch (k) {
    case 'glow': { const [c, g] = mk(128, 128); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.22, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return c; }
    case 'spark': { const [c, g] = mk(48, 48); blob(g, 24, 24, 24, '#ffffff', 0.5); streak(g, 24, 24, 24, 2.2, '#ffffff', 1); g.save(); g.translate(24, 24); g.rotate(Math.PI / 2); streak(g, 0, 0, 24, 2.2, '#ffffff', 1); g.restore(); blob(g, 24, 24, 8, '#ffffff', 1); return c; }
    case 'ring': { const [c, g] = mk(128, 128); const gr = g.createRadialGradient(64, 64, 44, 64, 64, 63); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return c; }
    case 'shard0': case 'shard1': case 'shard2': {
      const [c, g] = mk(48, 48); const v = k === 'shard0' ? 0 : k === 'shard1' ? 1 : 2;
      const pts = [[[24, 3], [41, 38], [9, 40]], [[8, 10], [42, 20], [22, 45]], [[4, 28], [30, 4], [44, 30], [20, 44]]][v];
      g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
      const gr = g.createLinearGradient(6, 4, 42, 44); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, '#c4ccd8'); gr.addColorStop(1, '#6c7488');
      g.fillStyle = gr; g.fill(); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 2; g.stroke(); return c;
    }
    case 'streak': { const [c, g] = mk(96, 12); const gr = g.createLinearGradient(0, 0, 96, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.85, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, 6); g.lineTo(88, 1); g.lineTo(96, 6); g.lineTo(88, 11); g.closePath(); g.fill(); return c; }
    case 'bolt': { const [c, g] = mk(48, 192); g.lineCap = 'round'; g.lineJoin = 'round'; const r = prng(5); let x = 24; g.beginPath(); g.moveTo(x, 0); for (let y = 16; y < 192; y += 16) { x = 24 + (r() - 0.5) * 26; g.lineTo(x, y); } for (const [w, a] of [[14, 0.25], [6, 0.7], [2.4, 1]] as [number, number][]) { g.strokeStyle = `rgba(255,255,255,${a})`; g.lineWidth = w; g.stroke(); } return c; }
    case 'ray': { // a soft light shaft: bright at the top, gone by the bottom
      const [c, g] = mk(64, 256); const h = g.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, 'rgba(255,255,255,0)'); h.addColorStop(0.5, 'rgba(255,255,255,0.75)'); h.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = h; g.fillRect(0, 0, 64, 256);
      g.globalCompositeOperation = 'destination-in'; const v = g.createLinearGradient(0, 0, 0, 256); v.addColorStop(0, 'rgba(0,0,0,1)'); v.addColorStop(0.55, 'rgba(0,0,0,0.45)'); v.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = v; g.fillRect(0, 0, 64, 256); return c;
    }
    case 'curtain': { // an aurora curtain: vertical pleats, pink crown over green hem, soft top and bottom
      const [c, g] = mk(256, 256); const r = prng(41);
      const col = g.createLinearGradient(0, 0, 0, 256); col.addColorStop(0, '#ff8ad8'); col.addColorStop(0.42, '#7dffc8'); col.addColorStop(1, '#3ad6a0');
      const ph = r() * 6; // smooth pleats: low + mid frequency folds, no per-column noise (it reads as stripes)
      for (let x = 0; x < 256; x += 2) { const a = 0.14 + 0.46 * Math.pow(0.5 + 0.5 * Math.sin(x * 0.045 + ph) * Math.sin(x * 0.019 + 1.3), 1.5) + 0.08 * Math.sin(x * 0.21 + ph); g.globalAlpha = Math.max(0, a); g.fillStyle = col; g.fillRect(x, 0, 2, 256); }
      g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in';
      const v = g.createLinearGradient(0, 0, 0, 256); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(0.3, 'rgba(0,0,0,0.7)'); v.addColorStop(0.72, 'rgba(0,0,0,1)'); v.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = v; g.fillRect(0, 0, 256, 256);
      const hz = g.createLinearGradient(0, 0, 256, 0); hz.addColorStop(0, 'rgba(0,0,0,0)'); hz.addColorStop(0.15, 'rgba(0,0,0,1)'); hz.addColorStop(0.85, 'rgba(0,0,0,1)'); hz.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = hz; g.fillRect(0, 0, 256, 256); return c;
    }
    case 'drop': { const [c, g] = mk(6, 64); const v = g.createLinearGradient(0, 0, 0, 64); v.addColorStop(0, 'rgba(255,255,255,0)'); v.addColorStop(1, 'rgba(255,255,255,0.9)'); g.fillStyle = v; g.fillRect(2, 0, 2, 64); g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(1, 24, 4, 40); return c; }
    case 'slash': { // QA N9: a thin arc (the old 30 px-thick filled crescent read as a white blob over the foe); bright only on its outer edge
      const [c, g] = mk(128, 128); g.beginPath(); g.arc(64, 64, 58, -1.0, 1.0); g.arc(50, 64, 60, 0.85, -0.85, true); g.closePath(); const gr = g.createLinearGradient(50, 0, 122, 0); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0.95)'); g.fillStyle = gr; g.fill(); return c; }
    case 'rune': {
      const [c, g] = mk(512, 512); g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 3; g.beginPath(); g.arc(256, 256, 244, 0, TAU); g.stroke(); g.lineWidth = 1.5; g.globalAlpha = 0.6; g.beginPath(); g.arc(256, 256, 232, 0, TAU); g.stroke(); g.globalAlpha = 1;
      for (let i = 0; i < 36; i++) { const a = (i / 36) * TAU, long = i % 3 === 0; g.lineWidth = long ? 4 : 2; g.beginPath(); g.moveTo(256 + Math.cos(a) * 244, 256 + Math.sin(a) * 244); g.lineTo(256 + Math.cos(a) * (long ? 222 : 232), 256 + Math.sin(a) * (long ? 222 : 232)); g.stroke(); }
      return c;
    }
    case 'crackS1': case 'crackS2': case 'crackG1': case 'crackG2': {
      const S = k.startsWith('crackS') ? 300 : 480, stage = k.endsWith('1') ? 1 : 2;
      const [c, g] = mk(S, S); const r = prng(k.charCodeAt(5) * 31 + stage); g.lineCap = 'round'; g.lineJoin = 'round';
      const bolt = (a0: number, len: number, w: number) => { let x = S / 2, y = S * 0.5, a = a0; g.beginPath(); g.moveTo(x, y); for (let i = 0; i < 6; i++) { a += (r() - 0.5) * 0.9; x += Math.cos(a) * len / 6; y += Math.sin(a) * len / 6; g.lineTo(x, y); } for (const [ww, col] of [[w + 3, 'rgba(10,10,30,0.7)'], [w, 'rgba(255,255,255,0.95)']] as [number, string][]) { g.strokeStyle = col; g.lineWidth = ww; g.stroke(); } };
      const n = stage === 1 ? 3 : 7;
      for (let i = 0; i < n; i++) bolt(-2.4 + (i / n) * TAU + r() * 0.5, S * (0.2 + r() * 0.16), S / 150);
      return c;
    }
    default: { const [c, g] = mk(48, 48); const gr = g.createRadialGradient(24, 24, 0, 24, 24, 23); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.8, 'rgba(255,255,255,0.35)'); gr.addColorStop(0.92, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 48, 48); return c; }
  }
}

/** Glow Low: the sky texture with the band grade baked in (same size), so the grade costs nothing per frame. */
export function gradeSky(sky: HTMLCanvasElement, look: Parameters<typeof paintGrade>[0]): HTMLCanvasElement {
  const [c, g] = mk(sky.width, sky.height);
  g.drawImage(sky, 0, 0);
  g.drawImage(paintGrade(look), 0, 0, sky.width, sky.height);
  return c;
}

/** The per-band grade: a colour wash (top and bottom) plus a soft vignette, one texture stretched over the view. */
export function paintGrade(look: { washTop: string; washLow: string; washA: number; vignette: string; vignetteA: number }): HTMLCanvasElement {
  const [c, g] = mk(128, 128);
  const w = g.createLinearGradient(0, 0, 0, 128);
  w.addColorStop(0, css(look.washTop, look.washA)); w.addColorStop(0.45, css(look.washTop, 0)); w.addColorStop(0.7, css(look.washLow, 0)); w.addColorStop(1, css(look.washLow, look.washA * 0.8));
  g.fillStyle = w; g.fillRect(0, 0, 128, 128);
  const v = g.createRadialGradient(64, 56, 30, 64, 60, 96);
  v.addColorStop(0, css(look.vignette, 0)); v.addColorStop(0.55, css(look.vignette, look.vignetteA * 0.35)); v.addColorStop(1, css(look.vignette, look.vignetteA));
  g.fillStyle = v; g.fillRect(0, 0, 128, 128);
  return c;
}

// ---------- day / night ----------
/** A star field for the night sky: points (some with a soft glow or a cross sparkle), bright at the top and gone by the bottom so the horizon stays clean.
 *  1600 x 800: the scene shows it at one uniform scale, so the points never stretch. Three seeds twinkle out of phase as three layers. */
export function paintStars(seed: number, n: number): HTMLCanvasElement {
  const [c, g] = mk(1600, 800);
  const rand = prng(seed);
  for (let i = 0; i < n; i++) {
    const x = rand() * 1600, y = Math.pow(rand(), 1.5) * 800, big = rand() < 0.14, r = big ? 2.6 + rand() * 2.2 : 1 + rand() * 1.5;
    const col = rand() < 0.2 ? '#ffe9c4' : rand() < 0.4 ? '#cfe0ff' : '#ffffff';
    if (big) { blob(g, x, y, r * 6, col, 0.35); streak(g, x, y, r * 7, 1.6, col, 0.55); g.save(); g.translate(x, y); g.rotate(Math.PI / 2); streak(g, 0, 0, r * 7, 1.6, col, 0.55); g.restore(); }
    g.fillStyle = css(col, 0.95); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  g.globalCompositeOperation = 'destination-in';
  const f = g.createLinearGradient(0, 0, 0, 800);
  f.addColorStop(0, 'rgba(0,0,0,1)'); f.addColorStop(0.55, 'rgba(0,0,0,0.75)'); f.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = f; g.fillRect(0, 0, 1600, 800);
  return c;
}
export type MoonLook = 'new' | 'waxing' | 'full' | 'waning';
/** The moon in its phase, drawn procedurally (192 px): a silver disc with maria and craters; waxing is lit on the right, waning on the left (a soft
 *  terminator); the new moon is a dark disc with a thin cold rim and a faint earthshine. The glow around it is a separate additive sprite. */
export function paintMoon(look: MoonLook): HTMLCanvasElement {
  const S = 192, R = 78, [c, g] = mk(S, S), cx = S / 2, cy = S / 2, rand = prng(7);
  const disc = () => { g.beginPath(); g.arc(cx, cy, R, 0, TAU); };
  const silver = () => {
    const gr = g.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    gr.addColorStop(0, '#fbfdff'); gr.addColorStop(0.6, '#d7deef'); gr.addColorStop(1, '#a9b4d2');
    g.fillStyle = gr; g.fill();
  };
  const marks = () => {
    g.save(); disc(); g.clip();
    for (let i = 0; i < 9; i++) { blob(g, cx + (rand() - 0.5) * R * 1.5, cy + (rand() - 0.5) * R * 1.5, R * (0.14 + rand() * 0.22), '#7f8bb0', 0.28); } // maria
    for (let i = 0; i < 14; i++) { const x = cx + (rand() - 0.5) * R * 1.7, y = cy + (rand() - 0.5) * R * 1.7, r = 2 + rand() * 5; g.strokeStyle = 'rgba(110,122,160,0.4)'; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); }
    g.restore();
  };
  if (look === 'new') {
    disc(); const d = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R); d.addColorStop(0, '#1a2240'); d.addColorStop(1, '#0b1128'); g.fillStyle = d; g.fill();
    g.strokeStyle = 'rgba(150,170,255,0.55)'; g.lineWidth = 3; disc(); g.stroke();
    g.strokeStyle = 'rgba(190,150,255,0.22)'; g.lineWidth = 8; g.beginPath(); g.arc(cx, cy, R + 4, 0, TAU); g.stroke();
    return c;
  }
  disc(); g.fillStyle = '#10163a'; g.fill(); // the dark side (earthshine)
  if (look === 'full') { disc(); silver(); marks(); return c; }
  g.save(); disc(); g.clip();
  const lit = new Path2D(), right = look === 'waxing';
  lit.rect(right ? cx : cx - R, cy - R, R, R * 2);
  lit.ellipse(cx, cy, R * 0.34, R, 0, 0, TAU); // gibbous: the terminator bulges past the middle
  g.clip(lit);
  disc(); silver();
  g.restore();
  marks();
  g.save(); disc(); g.clip(); // soften the terminator
  const t = g.createLinearGradient(cx - R * 0.4, 0, cx + R * 0.4, 0);
  t.addColorStop(0, right ? 'rgba(16,22,58,0.55)' : 'rgba(16,22,58,0)'); t.addColorStop(0.5, 'rgba(16,22,58,0)'); t.addColorStop(1, right ? 'rgba(16,22,58,0)' : 'rgba(16,22,58,0.55)');
  g.fillStyle = t; g.fillRect(cx - R * 0.4, cy - R, R * 0.8, R * 2);
  g.restore();
  return c;
}
/** A vertical light ramp (opaque at the bottom, clear at the top): drawn additively, tinted, for the dawn / dusk horizon glow and the day's golden key. */
export function paintPhaseGlow(): HTMLCanvasElement {
  const [c, g] = mk(4, 256);
  const f = g.createLinearGradient(0, 0, 0, 256);
  f.addColorStop(0, 'rgba(255,255,255,0)'); f.addColorStop(0.55, 'rgba(255,255,255,0.18)'); f.addColorStop(0.85, 'rgba(255,255,255,0.7)'); f.addColorStop(1, 'rgba(255,255,255,0.9)');
  g.fillStyle = f; g.fillRect(0, 0, 4, 256);
  return c;
}
