/** Sky-band palettes (one accent colour per band) and the colour helpers the procedural painters share. */

export type RGB = [number, number, number];

export const parse = (c: string): RGB => {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
export const toHex = (c: RGB): string => '#' + ((1 << 24) | (cl(c[0]) << 16) | (cl(c[1]) << 8) | cl(c[2])).toString(16).slice(1);
export const toInt = (c: string): number => parseInt(c.slice(1), 16);
/** '#rrggbb' + alpha -> 'rgba(...)'. */
export const css = (c: string, a = 1): string => {
  const [r, g, b] = parse(c);
  return `rgba(${r},${g},${b},${a})`;
};
export const mix = (a: string, b: string, t: number): string => {
  const x = parse(a), y = parse(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
};
export const lighten = (c: string, t: number): string => mix(c, '#ffffff', t);
export const darken = (c: string, t: number): string => mix(c, '#000000', t);

export function hueRotate(c: string, deg: number): string {
  const [r, g, b] = parse(c).map((v) => v / 255) as RGB;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d > 1e-9) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  h = (h + deg + 360) % 360;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

export type Deco = 'moss' | 'puff' | 'bolt' | 'ribbon' | 'ring' | 'spark';
export interface Palette {
  name: string;
  deco: Deco;
  accent: string; accent2: string;
  skyTop: string; skyMid: string; skyLow: string; horizon: string; glow: string;
  cloudLit: string; cloudShade: string; far: string;
  crystalLight: string; crystalMid: string; crystalDark: string; core: string;
}

export const BAND_PALETTES: Palette[] = [
  { name: 'Meadow Dawn', deco: 'moss', accent: '#ffc864', accent2: '#ff9a7a',
    skyTop: '#3d4f94', skyMid: '#d98ba6', skyLow: '#ffc99a', horizon: '#ffe9b8', glow: '#ffd27a',
    cloudLit: '#fff1da', cloudShade: '#c98aa8', far: '#b46f9a',
    crystalLight: '#9af0c0', crystalMid: '#3fb58a', crystalDark: '#144e48', core: '#fff0a8' },
  { name: 'Cloud Sea', deco: 'puff', accent: '#5cc8ff', accent2: '#fff2c0',
    skyTop: '#2468d6', skyMid: '#6cb6f2', skyLow: '#cdeaff', horizon: '#f4fbff', glow: '#fff0b8',
    cloudLit: '#ffffff', cloudShade: '#8fb6e4', far: '#7fa8d8',
    crystalLight: '#f2fbff', crystalMid: '#8cc8ee', crystalDark: '#2a5f9c', core: '#7fe0ff' },
  { name: 'Storm Front', deco: 'bolt', accent: '#a392ff', accent2: '#6ad6ff',
    skyTop: '#0e1226', skyMid: '#262e52', skyLow: '#515c86', horizon: '#7a86b0', glow: '#8c7cff',
    cloudLit: '#9aa6d4', cloudShade: '#1c2240', far: '#1a1f3a',
    crystalLight: '#b9c7ee', crystalMid: '#5d6c9e', crystalDark: '#1c2142', core: '#d4c6ff' },
  { name: 'Aurora Reach', deco: 'ribbon', accent: '#6dffb4', accent2: '#ff7ad2',
    skyTop: '#050b24', skyMid: '#0f3052', skyLow: '#1d5a66', horizon: '#3a8f86', glow: '#4dffb0',
    cloudLit: '#9ee8d6', cloudShade: '#17405a', far: '#0e2a4a',
    crystalLight: '#c8fff0', crystalMid: '#45c8b4', crystalDark: '#124a62', core: '#ffa8ec' },
  { name: 'High Orbit', deco: 'ring', accent: '#ffb347', accent2: '#8cd0ff',
    skyTop: '#02030a', skyMid: '#0a1838', skyLow: '#1f4a8c', horizon: '#ffb86a', glow: '#ffa23c',
    cloudLit: '#cfe6ff', cloudShade: '#24467e', far: '#0c1a3a',
    crystalLight: '#ffffff', crystalMid: '#b4cceb', crystalDark: '#33507e', core: '#ffbe5a' },
  { name: 'Starfield', deco: 'spark', accent: '#d8ccff', accent2: '#7be8ff',
    skyTop: '#04020e', skyMid: '#170c36', skyLow: '#35206c', horizon: '#6a48b8', glow: '#a678ff',
    cloudLit: '#c8b8ff', cloudShade: '#2a1a5e', far: '#1b1040',
    crystalLight: '#f4eeff', crystalMid: '#a590e8', crystalDark: '#33236e', core: '#ffffff' },
];

const HUE_STEPS = 8;
const HUE_STEP_DEG = 45;
/** Palette identity: 0..4 as is, then Starfield cycles through HUE_STEPS hues. */
export const palKey = (bandIndex: number): number => (bandIndex <= 5 ? Math.max(0, bandIndex) : 5 + ((bandIndex - 5) % HUE_STEPS));

const cache = new Map<number, Palette>();
export function paletteFor(bandIndex: number): Palette {
  const k = palKey(bandIndex);
  let p = cache.get(k);
  if (p) return p;
  const base = BAND_PALETTES[Math.min(k, 5)];
  if (k <= 5) p = base;
  else {
    const d = (k - 5) * HUE_STEP_DEG;
    const r = (c: string) => hueRotate(c, d);
    p = {
      ...base, accent: r(base.accent), accent2: r(base.accent2), skyTop: r(base.skyTop), skyMid: r(base.skyMid),
      skyLow: r(base.skyLow), horizon: r(base.horizon), glow: r(base.glow), cloudLit: r(base.cloudLit),
      cloudShade: r(base.cloudShade), far: r(base.far), crystalLight: r(base.crystalLight),
      crystalMid: r(base.crystalMid), crystalDark: r(base.crystalDark), core: base.core,
    };
  }
  cache.set(k, p);
  return p;
}

/** Signature colours of the crew (docs/assets/art-direction.md). */
export const CREW_COLOURS: Record<string, { main: string; rim: string; accent: string }> = {
  climber: { main: '#1fb7a8', rim: '#8ff5e6', accent: '#ffd36a' },
  crew1: { main: '#d9692a', rim: '#ffb27a', accent: '#8a5a3c' },
  crew2: { main: '#58b83c', rim: '#b8f58a', accent: '#e8ffd0' },
  crew3: { main: '#f0b52c', rim: '#fff0a0', accent: '#fff7d6' },
  crew4: { main: '#8c4cff', rim: '#d0b0ff', accent: '#8fe8ff' },
  crew5: { main: '#2c52c8', rim: '#c8d8ff', accent: '#f4f8ff' },
};
