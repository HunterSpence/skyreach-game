/** Slice B1 entry: `mountBattle` draws the sky, the enemy and the crew with Phaser 4 and runs the DOM feel overlay + audio. */
import * as Phaser from 'phaser';
import type { Battle, GameEvent, MountBattle } from '../core/api';
import { EMPTY_MANIFEST } from '../core/assets';
import { engine } from '../core';
import { SkyAudio, type MusicStyle } from './audio';
import { Feel } from './feel';
import { SkyScene, type Blocked, type Measure, type MoonPhase, type SkyPhase, type TelegraphKind, type Targets } from './scene';
import { RenderScale } from './render-scale';
import { DEFAULT_GFX, resolveGfx, staticGfx, type GfxPreset, type GfxSettings, type GfxSource, type ResolvedGfx } from '../core/gfx';
import { frameLimit, pinnedScale } from './fx';
import { CANVAS_MAX_SIDE } from '../core/gfx';
import type { V02Event, V02View } from './v02-types';

const MAX_QUEUE = 512;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export interface BattleDebug { particles: number; webglLost: boolean; audio: string; music: string | null; musicStyle: MusicStyle; musicFile: string | null; musicWant: string | null; manifestSprites: number; fx: Record<string, unknown> }

/** Test-only (?test=1&gfx=auto|high|balanced|battery): a settings source the e2e specs can also change live via
 *  window.__skyFx.set({...}). The real store is the UI slice's (src/app); this never runs outside ?test=1. */
function testGfx(win: Window): (GfxSource & { set(s: Partial<GfxSettings>): void }) | null {
  const q = new URLSearchParams(win.location.search), p = q.get('gfx') as GfxPreset | null;
  if (q.get('test') !== '1' || !p || !['auto', 'high', 'balanced', 'battery'].includes(p)) return null;
  let g: ResolvedGfx = resolveGfx({ ...DEFAULT_GFX, preset: p }, false);
  const subs = new Set<(g: ResolvedGfx) => void>();
  return {
    get: () => g,
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
    set: (s) => { g = resolveGfx({ ...DEFAULT_GFX, preset: p, ...s }, false); for (const fn of subs) fn(g); },
  };
}
/** `enemyStrike` / `partyDown` are not on core's Battle contract yet: the integration casts to DebugBattle (or adds them to api.ts) and wires them to the core's strike / party-down events. */
export type DebugBattle = Battle & {
  debug(): BattleDebug; scene(): SkyScene;
  /** Settings > Audio > Soundtrack: crossfade (~1 s) to the band track in this style. */
  setMusicStyle(style: MusicStyle): void;
  /** A readable wind-up of exactly `ms` (strike | volley | slam | venom | stun | charge) on the targets ('climber', 'crew1'..'crew5' or 'all'). */
  enemyTelegraph(kind: TelegraphKind, ms: number, targets?: Targets): void;
  /** The attack lands (power01 = share of party max HP; blocked = how the player's guard went). Defaults: a strike on the Climber, unblocked. */
  enemyStrike(power01?: number, kind?: TelegraphKind, targets?: Targets, blocked?: Blocked): void;
  /** The crew stagger and kneel, then a short white-out; the next floor change brings them back. */
  partyDown(): void;
  /** One KO'd crew member kneels (greyed, a KO swirl) and gets back up. */
  unitDown(unit: string): void;
  unitUp(unit: string): void;
  /** The Climber's guard: 'perfect' | 'good' flash, 'whiff' = a stumble and a grey puff. */
  guardFx(result: 'perfect' | 'good' | 'whiff'): void;
  /** Day / night: dawn | day | dusk | night, t = progress through the change (night: the moon's place on its arc), the moon's phase. Eases in over ~4 s. */
  setSkyPhase(phase: SkyPhase, t: number, moon: MoonPhase): void;
  /** v0.3 (INT-CONTRACT): the app's focus action. Assign it (battle.onEnemyTap = (slot) => engine.focus(s, slot) through the app);
   *  a tap on a foe of a group calls it with the foe's slot. */
  onEnemyTap: ((slot: number) => void) | null;
  /** Called once per PERFECT guard the scene renders (guardResult 'perfect'): a hook for the gear metric perfectParry's toast / title
   *  check. The metric itself is counted in core where guardResult is emitted. */
  onPerfectParry: (() => void) | null;
};

export const mountBattle: MountBattle = (el, host, opts) => {
  const doc = el.ownerDocument, win = doc.defaultView ?? window;
  // Our layers sit BEHIND B2's HUD and tap area: a negative z-index inside a stacking context made of `el`.
  if (win.getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.isolation = 'isolate';
  const wrap = doc.createElement('div');
  wrap.setAttribute('data-battle-canvas', '');
  wrap.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:-1;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none';
  el.prepend(wrap);

  const tg = testGfx(win);
  const src: GfxSource = tg ?? opts.gfx ?? staticGfx();
  // The DPR cap: the settings' resolved dprCap (tier cap, device ratio, 4096 px side; live), else the app's opts.dprCap.
  const capOf = () => Math.max(1, src.get().dprCap || opts.dprCap);
  let cap = capOf();
  let res = new RenderScale(cap, () => win.devicePixelRatio || 1);
  // Render resolution: 'auto' = the adaptive RenderScale; a number pins it (never above the DPR cap or the device ratio).
  let pinned = pinnedScale(src.get().resolution, cap, win.devicePixelRatio || 1);
  const size = () => ({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) });
  // the canvas backing store never passes CANVAS_MAX_SIDE (Safari's 4096 px limit: 1440 x 3 would be 4320)
  const dpr = () => { const { w, h } = size(); return Math.max(1, Math.min(pinned ?? res.scale(), CANVAS_MAX_SIDE / Math.max(w, h))); };
  const feel = new Feel(wrap, (n) => engine.formatNumber(n));
  const audio = new SkyAudio(() => host.audio());
  const queue: GameEvent[] = [];

  const measure = (): Measure => {
    const { w, h } = size(), er = el.getBoundingClientRect();
    const find = (sel: string) => el.querySelector(sel) ?? doc.querySelector(sel);
    const fl = find('[data-testid="floor-label"]');
    const hudTop = fl ? clamp(fl.getBoundingClientRect().bottom - er.top + 6, 8, h * 0.4) : 46;
    const hud = fl?.closest('.hud-top') ?? fl; // the whole top HUD: label row + HP bar + pips
    const hudClear = hud ? clamp(hud.getBoundingClientRect().bottom - er.top + 8, hudTop, h * 0.45) : hudTop;
    // Over the enemy's side (right 55%) only what is drawn there counts: text, and boxes with a fill or border (the HP track, pips),
    // not the full-width row containers (the pips sit on the left).
    // The gap on that side between the HUD's text (the Guardian timer) and its first painted box (the HP track) can hold
    // a one-line Guardian plate when the battle area is short (compact layout).
    let hudClearR = hudTop, paintTop = Infinity;
    const texts: number[] = [];
    if (hud) for (const n of Array.from(hud.querySelectorAll('*'))) {
      const r = n.getBoundingClientRect();
      if (r.height <= 0 || r.right <= er.left + w * 0.45) continue;
      const cs = win.getComputedStyle(n), painted = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(cs.borderTopWidth) > 0;
      const text = n.childElementCount === 0 && (n.textContent ?? '').trim() !== ''; // an empty row (no pips on a Guardian) is nothing
      if (text || painted) hudClearR = Math.max(hudClearR, r.bottom - er.top + 4);
      if (painted) paintTop = Math.min(paintTop, r.top - er.top);
      else if (text) texts.push(r.bottom - er.top);
    }
    hudClearR = clamp(hudClearR, hudTop, hudClear);
    const gapTop = Math.max(4, ...texts.filter((b) => b <= paintTop)) + 4, gapBottom = paintTop - 4;
    const hudGap = Number.isFinite(gapBottom) && gapBottom - gapTop >= 28 ? { top: gapTop, bottom: gapBottom } : null;
    let minTop = Infinity;
    for (const b of Array.from((el.querySelectorAll('[data-testid^="ability-"]').length ? el : doc).querySelectorAll('[data-testid^="ability-"]'))) {
      const r = b.getBoundingClientRect();
      if (r.width > 0 && r.top < minTop) minTop = r.top;
    }
    const hudBottom = Number.isFinite(minTop) ? clamp(er.bottom - minTop + 4, 8, h * 0.5) : 70;
    const hb = `${Math.round(hudBottom)}px`;
    if (el.style.getPropertyValue('--hud-bottom') !== hb) el.style.setProperty('--hud-bottom', hb); // the DOM hatch moment sits on the ground line
    const g = find('[data-testid="gold"]');
    const gr = g?.getBoundingClientRect();
    // QA D05: the controls that stand up into the fight on the right (GUARD + its ring, the Atlas star): foes are laid out left of them
    const ctrls: Measure['ctrls'] = [];
    const box = (n: Element | null | undefined, pad = 6) => { const r = n?.getBoundingClientRect(); if (r && r.width > 0 && r.height > 0) ctrls.push({ x0: r.left - er.left - pad, y0: r.top - er.top - pad, x1: r.right - er.left + pad, y1: r.bottom - er.top + pad }); };
    // QA D05 (3rd): GUARD's resting ring (.sk-guard-ring, ~1.27x the button) reaches past the button's +6 px box; the scene also caps
    // knockback at this edge (placeFoe). shortcut: a fixed 0.14x pad stands in for the ring; measure the ring if its CSS changes.
    const gb = find('[data-testid="guard"]'); box(gb, 0.14 * (gb?.getBoundingClientRect().width ?? 0) + 6); box(find('[data-testid="atlas-open"]'));
    for (const c of Array.from(find('[data-testid="status-bar"]')?.children ?? [])) box(c); // the buff / debuff chips (each, not the full-width row)
    return { w, h, hudTop, hudClear, hudClearR, hudGap, hudBottom, ctrls, focus: doc.documentElement.dataset.focus === '1', gold: gr ? { x: gr.left + gr.width / 2 - er.left, y: gr.top + gr.height / 2 - er.top } : null };
  };

  const resize = () => {
    if (!scene.ready) return;
    const { w, h } = size(), d = dpr();
    const bw = Math.round(w * d), bh = Math.round(h * d);
    if (game.scale.width === bw && game.scale.height === bh) { scene.relayout(true); return; }
    game.scale.setGameSize(bw, bh); // FIT mode takes setGameSize; resize() is for NONE mode only
    scene.relayout(true);

  };
  // Never resize inside Phaser's own step (the renderer is mid-frame): run it as a fresh task.
  // The browser's own frame time (not Phaser's: a render-rate cap would read as slow frames). A cheap rAF loop of its own.
  const adaptive = opts.adaptive !== false;
  let lastRaf = 0, rafId = 0, fpsNow = 0, hz = 60, hzN = 0;
  const hzS = new Float32Array(31);
  const apply = () => {
    resize();
    const g = src.get();
    const lim = frameLimit(g.frameCap ?? (g.fps === 30 ? 30 : 60), adaptive && pinned === null ? res.fps() : 0, hz);
    if (lim !== fpsNow) { fpsNow = lim; game.loop.setFPSLimit(lim); }
    scene.applyGfx(); // Auto's glow depends on the render scale
  };
  const tick = (t: number) => {
    const d = t - lastRaf;
    if (lastRaf && d > 2 && d < 60) { // the display's refresh: the median of 31 frame gaps (a 120 Hz screen + a 60 cap = the cap applies)
      hzS[hzN++ % 31] = d;
      if (hzN % 31 === 0) { const m = Array.from(hzS).sort((a, b) => a - b)[15]; const nh = 1000 / m; if (Math.abs(nh - hz) > 8) { hz = nh; win.setTimeout(apply, 0); } }
    }
    if (lastRaf && adaptive && pinned === null && res.frame(d, t)) win.setTimeout(apply, 0); // never inside a Phaser step (the app's adaptive:false pins it)
    lastRaf = t;
    rafId = win.requestAnimationFrame(tick);
  };
  rafId = win.requestAnimationFrame(tick);
  // ?test=1: window.__skyBattle can lay a view patch over the app's view (v0.3 fields: enemies, allies, pet, boss, sky, stageBg, era)
  // and inject events, so the battle specs never wait on core balance. Outside test mode the app's view goes straight through.
  const testMode = new URLSearchParams(win.location.search).get('test') === '1';
  let patch: Partial<V02View> | null = null;
  const merged = {} as V02View;
  const viewHost = testMode ? { ...host, view: () => (patch ? Object.assign(merged, host.view(), patch) : host.view()) } : host;
  const scene = new SkyScene({ host: viewHost, feel, audio, queue, fmt: (n) => engine.formatNumber(n), manifest: opts.assets ?? Promise.resolve(EMPTY_MANIFEST), measure, dpr, gfx: () => src.get(), top: el.parentElement,
    onEnemyTap: (slot) => { if (testMode) focusTaps.push(slot); enemyTap?.(slot); } });
  const { w: w0, h: h0 } = size(), d0 = dpr();
  const game = new Phaser.Game({
    type: opts.renderer === 'canvas' ? Phaser.CANVAS : Phaser.AUTO,
    parent: wrap,
    banner: false,
    audio: { noAudio: true },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, expandParent: false, width: Math.round(w0 * d0), height: Math.round(h0 * d0) },
    input: { mouse: false, touch: false, keyboard: false, gamepad: false },
    render: { antialias: true, antialiasGL: false, roundPixels: false, powerPreference: 'high-performance', maxLights: 4 }, // smooth textures; no MSAA on the context (a measured G6 cost); 2 lights used
    backgroundColor: '#0a1020',
    disableContextMenu: true,
    // <img> loads, not XHR: WebKit reports an XHR cut off by a reload (or offline) as a page error; an <img> just fails quietly.
    loader: { imageLoadType: 'HTMLImageElement' },
    autoFocus: false,
    scene,
  });
  game.canvas?.style.setProperty('pointer-events', 'none');
  game.events.once(Phaser.Core.Events.READY, () => { game.canvas.style.setProperty('pointer-events', 'none'); apply(); });
  // Settings apply live (no reload): resolution, frame rate and every effect.
  const unsub = src.subscribe((g) => {
    const c = capOf();
    if (c !== cap) { cap = c; res = new RenderScale(cap, () => win.devicePixelRatio || 1); } // a new tier / device cap
    pinned = pinnedScale(g.resolution, cap, win.devicePixelRatio || 1);
    if (scene.ready) win.setTimeout(apply, 0); // never inside a Phaser step
  });
  if (tg) (win as unknown as { __skyFx?: unknown }).__skyFx = { set: tg.set, state: () => ({ ...scene.fxState(), fpsLimit: fpsNow, renderScale: dpr() }), enemyTelegraph: (k: TelegraphKind, ms: number, t?: Targets, from?: number) => scene.enemyTelegraph(k, ms, t, from), enemyStrike: (p?: number, k?: TelegraphKind, t?: Targets, b?: Blocked, from?: number) => scene.enemyStrike(p, k, t, b, from), tagBoxes: () => feel.tagBoxes(), partyDown: () => scene.partyDown(), unitDown: (u: string) => scene.unitDown(u), unitUp: (u: string) => scene.unitUp(u), guardFx: (r: 'perfect' | 'good' | 'whiff') => scene.guardFx(r), setSkyPhase: (p: SkyPhase, t: number, m: MoonPhase, instant?: boolean) => scene.setSkyPhase(p, t, m, instant) };

  if (testMode) (win as unknown as { __skyBattle?: unknown }).__skyBattle = {
    /** Lay fields over the app's view (null clears); enemies/allies/pet/boss/sky/stageBg/era switch the scene to the v0.3 look. */
    setView: (p: Partial<V02View> | null) => { patch = p ? { ...(patch ?? {}), ...p } : null; },
    /** Feed events exactly as the app does (battle.consume). */
    inject: (events: V02Event[]) => battle.consume(events as GameEvent[]),
    /** A tap at battle-local CSS px, as B2's pointerdown handler sends it. */
    tap: (x: number, y: number) => battle.tapAt(x, y),
    /** The focus taps the scene asked the app for (onEnemyTap), oldest first. */
    focusTaps: () => focusTaps.slice(),
    state: () => ({ ...scene.fxState(), fpsLimit: fpsNow, renderScale: dpr(), hz, cap, tags: feel.tagBoxes() }),
    /** Every visible display object over the lead foe's box (type, blend, tint, alpha, size, depth): the white-blob probe. */
    overLead: () => scene.overLead(),
    /** The scene itself (test mode only): probes toggle objects to find what draws a defect. */
    scene: () => scene,
  };
  const focusTaps: number[] = [];
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  // Battle Focus: the DOM sets <html data-focus="1">; re-lay at once (the scene then tweens the zoom)
  const mo = new MutationObserver(resize);
  mo.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-focus'] });

  let enemyTap: ((slot: number) => void) | null = null;
  scene.onPerfectParry = null;
  const battle: DebugBattle = {
    get onEnemyTap() { return enemyTap; },
    set onEnemyTap(fn: ((slot: number) => void) | null) { enemyTap = fn; },
    get onPerfectParry() { return scene.onPerfectParry; },
    set onPerfectParry(fn: (() => void) | null) { scene.onPerfectParry = fn; },
    consume(events) {
      for (let i = 0; i < events.length; i++) queue.push(events[i]);
      if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE / 2);
    },
    tapAt(x, y) {
      audio.unlock();
      scene.tap(x, y);
    },
    renderScale: () => dpr(),
    renderer: () => (game.renderer && game.renderer.type === Phaser.CANVAS ? 'canvas' : opts.renderer === 'canvas' ? 'canvas' : 'webgl'),
    assets() {
      const a = audio.assets();
      return { loaded: [...scene.loaded, ...a.loaded], failed: [...scene.failed, ...a.failed] };
    },
    destroy() {
      win.cancelAnimationFrame(rafId);
      unsub();
      ro.disconnect();
      mo.disconnect();
      scene.destroyAll();
      audio.destroy();
      feel.destroy();
      game.destroy(true);
      wrap.remove();
    },
    debug: () => ({ particles: scene.liveParticles(), webglLost: !!(game.renderer as unknown as { contextLost?: boolean })?.contextLost, audio: audio.state(), music: audio.nowPlaying(), musicStyle: audio.musicStyle(), musicFile: audio.musicFile(), musicWant: audio.musicWant(), manifestSprites: scene.loaded.size, fx: { ...scene.fxState(), fpsLimit: fpsNow, renderScale: dpr() } }),
    scene: () => scene,
    setMusicStyle: (st) => audio.setMusicStyle(st),
    enemyTelegraph: (kind, ms, targets) => scene.enemyTelegraph(kind, ms, targets),
    enemyStrike: (p, kind, targets, blocked) => scene.enemyStrike(p, kind, targets, blocked),
    partyDown: () => scene.partyDown(),
    unitDown: (u) => scene.unitDown(u),
    unitUp: (u) => scene.unitUp(u),
    guardFx: (r) => scene.guardFx(r),
    setSkyPhase: (phase, t, moon) => scene.setSkyPhase(phase, t, moon),
  };
  return battle;
};

