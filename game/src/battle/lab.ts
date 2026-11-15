/** Dev harness: the real core + the real battle, an auto-tapper and buttons. window.__lab drives it from scripts. */
import { engine } from '../core';
import type { AbilityId, GameEvent, GameState, GameView, UnitId } from '../core/api';
import { ABILITY_IDS, UNIT_IDS } from '../core/api';
import { EMPTY_MANIFEST, type AssetManifest } from '../core/assets';
import { mountBattle, type DebugBattle } from './index';

const q = new URLSearchParams(location.search);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const state: GameState = engine.newGame();
const rng = engine.rng(7);
let dirty = true;
let cache: GameView = engine.view(state);
const view = (): GameView => { if (dirty) { cache = engine.view(state); dirty = false; } return cache; };

// ---------- optional fake art (exercises the manifest load path: sprites with frames, backgrounds, a 404, music) ----------
function dataPng(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): string {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d') as CanvasRenderingContext2D);
  return c.toDataURL('image/png');
}
function wavUrl(freq: number): string {
  const sr = 8000, n = sr * 2, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + i * 2, Math.sin((i / sr) * freq * 6.283) * 2000, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function fakeManifest(): AssetManifest {
  const strip = dataPng(384, 128, (g) => { for (let f = 0; f < 4; f++) { g.fillStyle = f < 2 ? '#ff3da8' : '#ffd23d'; g.fillRect(f * 96 + 30, 10 + (f % 2) * 6, 36, 110); } });
  const orb = dataPng(288, 288, (g) => { const r = g.createRadialGradient(144, 144, 10, 144, 144, 130); r.addColorStop(0, '#fff'); r.addColorStop(1, '#2a8'); g.fillStyle = r; g.beginPath(); g.arc(144, 144, 130, 0, 6.283); g.fill(); });
  const layer = (c0: string, c1: string, w: number, h: number) => dataPng(w, h, (g) => { const r = g.createLinearGradient(0, 0, 0, h); r.addColorStop(0, c0); r.addColorStop(1, c1); g.fillStyle = r; g.fillRect(0, 0, w, h); });
  // Stance checks: a standing figure (feet anchor) and a near layer whose walkable top is at groundY 0.3.
  const standing = (body: string, w: number, h: number) => dataPng(w, h, (g) => { g.fillStyle = body; g.fillRect(w * 0.3, h * 0.12, w * 0.4, h * 0.6); g.fillRect(w * 0.32, h * 0.72, w * 0.12, h * 0.25); g.fillRect(w * 0.56, h * 0.72, w * 0.12, h * 0.25); g.fillStyle = '#fff'; g.fillRect(w * 0.42, h * 0.2, w * 0.16, h * 0.06); });
  const winged = dataPng(256, 256, (g) => { g.fillStyle = '#6a9cff'; g.beginPath(); g.ellipse(128, 140, 50, 30, 0, 0, 6.283); g.fill(); g.beginPath(); g.moveTo(110, 130); g.lineTo(40, 50); g.lineTo(130, 110); g.fill(); g.beginPath(); g.moveTo(150, 130); g.lineTo(220, 40); g.lineTo(140, 110); g.fill(); });
  const near = dataPng(1024, 512, (g) => { g.fillStyle = '#2d5a2a'; g.fillRect(0, 154, 1024, 358); g.fillStyle = '#c8f0a0'; g.fillRect(0, 154, 1024, 6); });
  return {
    v: 1,
    sprites: {
      climber: { file: strip, w: 96, h: 128, anchor: [0.5, 0.95], scale: 0.5, flash: '#ffffff', frames: { count: 4, anims: { idle: { from: 0, to: 1, fps: 3, loop: true }, attack: { from: 2, to: 3, fps: 10, loop: false } } } },
      'sentinel-meadow-1': { file: orb, w: 288, h: 288, anchor: [0.5, 0.5], scale: 0.5, flash: '#ffffff', stance: 'hover' },
      'guardian-01': { file: standing('#7b3fb8', 448, 448), w: 448, h: 448, anchor: [0.5, 0.97], scale: 0.5, flash: '#ffffff', stance: 'ground' },
      'climber-breaker': { file: standing('#ff7a4d', 96, 128), w: 96, h: 128, anchor: [0.5, 0.97], scale: 0.5, flash: '#ffffff', stance: 'ground' },
      'dragon-hatchling': { file: winged, w: 256, h: 256, anchor: [0.5, 0.5], scale: 0.4, flash: '#ffffff', stance: 'hover' },
      'sentinel-meadow-2': { file: 'missing-404.webp', w: 288, h: 288, anchor: [0.5, 0.5], scale: 0.5, flash: '#ffffff' },
    },
    backgrounds: { meadow: { layers: [{ file: layer('#7a3', '#fc6', 1024, 1024), w: 1024, h: 1024, parallax: 0.1 }, { file: layer('#6af8', '#fff0', 1024, 1024), w: 1024, h: 1024, parallax: 0.3 }, { file: near, w: 1024, h: 512, parallax: 0.6, groundY: 0.3 }] } },
    icons: {},
    music: {
      'music-title': { file: wavUrl(220), loopStart: 0.2, loopEnd: 1.8, gain: 0.5 },
      'music-meadow': { file: wavUrl(330), loopStart: 0.2, loopEnd: 1.8, gain: 0.5 },
      'music-cloud': { file: wavUrl(440), loopStart: 0.2, loopEnd: 1.8, gain: 0.5 },
      'music-guardian': { file: wavUrl(165), loopStart: 0.2, loopEnd: 1.8, gain: 0.5 },
    },
  };
}

let mood: 'title' | 'play' = q.get('mood') === 'title' ? 'title' : 'play';
const errors: string[] = [];
addEventListener('error', (e) => errors.push(String(e.message)));
addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));

const el = $('battle');
const battle = mountBattle(
  el,
  { view, audio: () => state.settings, mood: () => mood },
  { renderer: q.get('renderer') === 'canvas' ? 'canvas' : 'auto', dprCap: Number(q.get('dpr') ?? 2), assets: Promise.resolve(q.has('fakeart') ? fakeManifest() : EMPTY_MANIFEST) },
) as DebugBattle;

const consume = (ev: readonly GameEvent[]) => { dirty = true; battle.consume(ev); };
const tap = (x: number, y: number) => { battle.tapAt(x, y); consume(engine.tap(state, rng)); };
$('tap').addEventListener('pointerdown', (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); tap(e.clientX - r.left, e.clientY - r.top); });
for (const id of ABILITY_IDS) $(`ab-${id}`).addEventListener('pointerdown', () => consume(engine.useAbility(state, id as AbilityId)));

let auto = q.get('auto') !== '0', play = q.get('play') !== '0', sim = true;
const jump = (n: number) => consume(engine.setFloor(state, n));
function killGuardian(): void {
  let v = view();
  if (!v.isGuardian) { jump(Math.ceil(v.floor / 5) * 5 + (v.floor % 5 === 0 ? 5 : 0)); v = view(); }
  const g = v.floor;
  for (let i = 0; i < 4 && view().isGuardian && view().floor === g; i++) { state.enemyHp = Math.min(state.enemyHp, 0.5); consume(engine.tap(state, rng)); }
}
function allCrew(): void {
  jump(30); engine.grant(state, 1e12); state.buyMode = 1;
  for (const u of UNIT_IDS) consume(engine.buy(state, u as UnitId));
  jump(1);
}
let band = 0;
const BANDS = [1, 10, 20, 30, 40, 50, 60, 70];
const act: Record<string, () => void> = {
  f5: () => jump(5), f10: () => jump(10), f50: () => jump(50), band: () => jump(BANDS[band++ % BANDS.length]), gk: killGuardian, crew: allCrew,
  auto: () => { auto = !auto; }, play: () => { play = !play; }, rate: () => { Object.assign(state, engine.newGame()); dirty = true; },
  lose: () => { lose(); }, restore: () => { restore(); },
  crit: () => { const v = view(); battle.tapAt(285, 200); consume([{ t: 'hit', src: 'tap', amount: v.tapDamage * 5, crit: true }]); },
};
document.getElementById('panel')?.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b?.dataset.act) act[b.dataset.act]?.(); });

// ---------- WEBGL_lose_context ----------
type LoseExt = { loseContext(): void; restoreContext(): void };
function loseExt(): LoseExt | null {
  const c = el.querySelector('canvas') as HTMLCanvasElement | null;
  const gl = (c?.getContext('webgl2') ?? c?.getContext('webgl')) as WebGL2RenderingContext | null;
  return (gl?.getExtension('WEBGL_lose_context') as LoseExt | null) ?? null;
}
let ext: LoseExt | null = null; // a lost context no longer hands the extension out, so keep it
const lose = (): boolean => { ext = loseExt(); ext?.loseContext(); return !!ext; };
const restore = (): boolean => { ext?.restoreContext(); return !!ext; };

// ---------- loop ----------
const frames: number[] = [];
let last = performance.now(), tapAcc = 0, buyAcc = 0, hud = 0;
function loop(now: number): void {
  const dtMs = now - last; last = now;
  frames.push(dtMs); if (frames.length > 300) frames.shift();
  const dt = Math.min(0.1, dtMs / 1000);
  if (sim) consume(engine.elapse(state, dt, rng).events);
  if (auto) { tapAcc += dt; while (tapAcc > 0.2) { tapAcc -= 0.2; tap(230 + Math.random() * 90, 140 + Math.random() * 110); } }
  if (play) { buyAcc += dt; if (buyAcc > 1) { buyAcc = 0; const v = view(); if (v.bestBuy) { state.buyMode = 1; consume(engine.buy(state, v.bestBuy)); } for (const id of ABILITY_IDS) if (view().abilities[id].ready) consume(engine.useAbility(state, id)); if (view().boonOffer) consume(engine.pickBoon(state, 0)); if (state.autoBuy === false && view().autoBuyAvailable) state.autoBuy = true; } }
  hud += dt;
  if (hud > 0.1) { hud = 0; paintHud(); }
  requestAnimationFrame(loop);
}
const ACC: Record<string, string> = { overdrive: '#ffc864', goldRush: '#ffd24a', skyfall: '#8ff5e6' };
function pct(p: number): number { const s = [...frames].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; }
function paintHud(): void {
  const v = view();
  $('fl').textContent = `Floor ${v.floor} · ${v.altitude} m · ${v.band}`;
  $('goldbar').textContent = `${engine.formatNumber(v.gold)} gold · tap ${engine.formatNumber(v.tapDamage)} · ${engine.formatNumber(v.crewDps)}/s`;
  for (const id of ABILITY_IDS) {
    const a = v.abilities[id], b = $(`ab-${id}`);
    b.className = `ab${a.ready ? ' ready' : ''}${a.cooldown > 0 ? ' cd' : ''}${a.unlocked ? '' : ' lock'}`;
    b.style.setProperty('--c', ACC[id]);
    b.style.setProperty('--p', String(a.cooldownTotal > 0 ? a.cooldown / a.cooldownTotal : 0));
  }
  $('b-auto').classList.toggle('on', auto); $('b-play').classList.toggle('on', play);
  const d = battle.debug();
  $('stat').textContent = `${battle.renderer()} · hp ${(v.enemyHp / v.enemyMaxHp * 100).toFixed(0)}% · particles ${d.particles}\nframe p50 ${pct(0.5).toFixed(1)} p95 ${pct(0.95).toFixed(1)} ms · errors ${errors.length}`;
}
requestAnimationFrame(loop);

declare global { interface Window { __lab?: unknown } }
window.__lab = {
  state, engine, battle, view, errors, jump, killGuardian, allCrew, lose, restore,
  setSim: (on: boolean) => { sim = on; },
  nerf: () => { state.climberLevel = 0; for (const k of Object.keys(state.crew) as (keyof GameState['crew'])[]) state.crew[k] = 0; dirty = true; },
  setMood: (m: 'title' | 'play') => { mood = m; }, setAuto: (on: boolean) => { auto = on; }, setPlay: (on: boolean) => { play = on; },
  tapMany: (n: number) => { for (let i = 0; i < n; i++) tap(250 + Math.random() * 60, 150 + Math.random() * 80); },
  crit: act.crit,
  /** level 0 = an egg; 1+ = hatched at that level (v0.1/v0.2 state; int-core removed s.dragon, so this then does nothing). */
  dragon: (lv: number) => { (state as unknown as { dragon?: unknown }).dragon = { egg: lv === 0, hatchKills: lv === 0 ? 12 : 0, level: lv, breathIn: 3, charge: 0 }; dirty = true; },
  cls: (c: GameState['climberClass']) => { state.climberClass = c; state.classPending = false; dirty = true; },
  perf: () => ({ p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), frames: frames.length }),
};
