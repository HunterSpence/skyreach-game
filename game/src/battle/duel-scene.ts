/**
 * The Sky Duel scene (design: docs/design/2026-11-14-sky-duels.md): its own Phaser.Game in a full-screen layer, destroyed on exit
 * (Safari caps live WebGL contexts). Your party stands on the left facing right, theirs on the right facing left, every unit's feet
 * ON the ground line (Hunter: nobody floats; motion is horizontal lunges, knockback and a breathing squash only).
 * The fight is app/pvp-client.ts DuelCore; this file draws it, takes taps / guards / abilities / emotes, runs the live netcode
 * (LiveLink), plays the ghost and the Daily Sky Trial locally, then shows the result card with the wager reveal.
 * World units are CSS px (camera zoom = backing scale). Particles (64) and damage numbers (24 DOM spans) are pooled; the telegraph
 * ring redraws only while a strike is winding up; nothing is allocated per frame in the update paths.
 */
import * as Phaser from 'phaser';
import { BAND_KEYS, CLASS_TINT, type AssetManifest, type BandKey, type ClassSpriteId, type SpriteAsset } from '../core/assets';
import { paintCrew, paintFar, paintFx, paintLedge, paintMid, paintShadow, paintSky, type FxKey } from './art';
import { CREW_COLOURS, paletteFor } from './palette';
import { CREW_TO_ALLY } from '../core/allies-data';

const ALLY_TO_CREW: Record<string, string> = Object.fromEntries(Object.entries(CREW_TO_ALLY).map(([c, a]) => [a, c]));
import { SkyAudio, assetUrl, type SfxKind } from './audio';
import {
  DUEL, DuelCore, EMOTES, EMOTE_GAP_MS, KIND_LABEL, LiveLink, PVP_TID, call, decodeInputs, encodeInputs, ghostInputs, sideInit, stakeText, trialCore, trialScore,
  type CoreEvent, type DuelEventView, type DuelStats, type DuelView, type EmoteId, type PvpDeps, type Stake, type Strike, type TrialGhost, type TrialInfo,
} from '../app/pvp-client';
import { getSocial } from '../app/social-client';
import { PVP_SEASON_TIERS, tierOfRating } from '../core/achievements';
import { crestSvg, frameFor, lineupEl, namePlate, paintName, portraitEl, setFrame, titleEl } from '../ui/identity';

export interface DuelLaunch {
  kind: 'live' | 'ghost' | 'trial';
  /** live / ghost: the host's duel view, with both strike schedules. */
  view?: DuelView;
  /** trial: today's Trial, an optional ghost to race, and whether this run is the ranked one. */
  trial?: { info: TrialInfo; ghost: TrialGhost | null; ranked: boolean };
  me: DuelStats;
  deps: PvpDeps;
  manifest: Promise<AssetManifest>;
  fmt: (n: number) => string;
  /** The player's sound settings (default: SFX on). */
  audio?: () => { music: number; sfx: number; muted: boolean };
  /** My duel rating before this duel (the result counts up from it and shows a tier-up). */
  rating?: number;
  onEnd(e: DuelEnd): void;
  onClose(): void;
}
export interface DuelEnd { winner: 'me' | 'them' | null; reason: string; stake: Stake; ratingDelta: number; score?: number; rank?: number | null }
export interface DuelDebug { phase: Phase; t: number; hp: [number, number]; frameP95: number; frames: number; particles: number; guards: string[]; result: DuelEnd | null }
export interface DuelHandle { close(): void; debug(): DuelDebug }
type Phase = 'waiting' | 'countdown' | 'fight' | 'ending' | 'result' | 'closed';

const ADD = Phaser.BlendModes.ADD;
const TIER_COL: Record<string, number> = { easy: 0x7ee8ff, normal: 0xffd166, hard: 0xff9f5a };
const KIND_COL: Record<string, number> = { strike: 0xfff2c0, volley: 0x9dff7a, slam: 0xffb05a, venom: 0x7dff6a, stun: 0xb8a8ff, charge: 0xff5a5a };
const POOL = 64, NUMS = 24, FRAME_RING = 240;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) * (1 - t));

interface Unit { spr: Phaser.GameObjects.Sprite; shadow: Phaser.GameObjects.Image; glow: Phaser.GameObjects.Image; side: 0 | 1; id: string; home: number; lunge: number; lungeK: number; knock: number; hit: number; fall: number; base: number; phase: number; art: boolean; frames: boolean }
interface P { img: Phaser.GameObjects.Image; on: boolean; vx: number; vy: number; g: number; drag: number; spin: number; age: number; life: number; s0: number; s1: number; a0: number }
interface Tele { s: Strike | null; side: 0 | 1; shattered: boolean }

/** What the controller tells the scene each frame (no allocation: one object, mutated). */
interface SceneState { t: number; speed: number; tele: Tele[]; od: [number, number]; ko: -1 | 0 | 1 }

class DuelScene extends Phaser.Scene {
  ready = false;
  W = 402; H = 874; k = 1; groundY = 700; private dpr = 1;
  readonly units: Unit[] = [];
  private pool: P[] = []; private head = 0;
  private ring!: Phaser.GameObjects.Graphics;
  private far!: Phaser.GameObjects.TileSprite; private mid!: Phaser.GameObjects.TileSprite; private near!: Phaser.GameObjects.TileSprite; private sky!: Phaser.GameObjects.Image;
  private nearGround: number | null = null; private nearH = 0; private farH = 1024; private art = false;
  private flash!: Phaser.GameObjects.Image;
  private band: BandKey;
  private time0 = 0;
  constructor(private st: SceneState, private look: { me: DuelStats; them: { classId: string; crew: string[] }; band: number }, private manifest: Promise<AssetManifest>) {
    super('duel');
    this.band = BAND_KEYS[look.band % BAND_KEYS.length];
  }
  private tex(key: string, make: () => HTMLCanvasElement): void { if (!this.textures.exists(key)) this.textures.addCanvas(key, make()); }
  create(): void {
    const pal = paletteFor(this.look.band);
    for (const k of ['glow', 'spark', 'ring', 'streak', 'bolt', 'slash', 'shard0', 'shard1', 'mote'] as FxKey[]) this.tex(`fx-${k}`, () => paintFx(k));
    this.tex('fx-shadow', paintShadow);
    this.tex('sky', () => paintSky(pal)); this.tex('far', () => paintFar(pal, 7)); this.tex('mid', () => paintMid(pal, 8)); this.tex('ledge', () => paintLedge(pal, 9));
    this.cameras.main.setBackgroundColor('#0a1020');
    this.sky = this.add.image(0, 0, 'sky').setOrigin(0, 0).setDepth(-40);
    this.far = this.add.tileSprite(0, 0, 8, 8, 'far').setOrigin(0, 0).setDepth(-39);
    this.mid = this.add.tileSprite(0, 0, 8, 8, 'mid').setOrigin(0, 0).setDepth(-38);
    this.near = this.add.tileSprite(0, 0, 8, 8, 'ledge').setOrigin(0, 0).setDepth(-37);
    const party = (side: 0 | 1, s: { classId: string; crew: string[] }) => {
      const ids = ['climber', ...s.crew.slice(0, 3)];
      ids.forEach((id, i) => {
        // crew ids are v0.1 'crew1'..'crew5' (the Trial warden, old profiles) or v0.3 ally ids ('wren'): paintCrew knows only the former,
        // so an ally paints as its v0.1 alias, else as a tinted crew shape, until its manifest art ('ally-<id>') loads
        const look = id in CREW_COLOURS ? id : ALLY_TO_CREW[id] ?? `crew${1 + ([...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 5)}`, alias = look === id || look === ALLY_TO_CREW[id];
        const key = id === 'climber' ? `p-climber-${s.classId}` : `p-${id}`;
        this.tex(key, () => (id === 'climber' ? paintCrew('climber', CLASS_TINT[`climber-${s.classId}` as ClassSpriteId] ?? '#ffd166') : paintCrew(look, alias ? undefined : '#9fb2d8')));
        const spr = this.add.sprite(0, 0, key).setOrigin(0.5, 0.97).setDepth(10 - i).setFlipX(side === 1);
        if (i > 0) spr.setTint(0xd8def2);
        const shadow = this.add.image(0, 0, 'fx-shadow').setTint(0x000000).setAlpha(0.45).setDepth(5);
        const glow = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(4).setAlpha(0);
        this.units.push({ spr, shadow, glow, side, id: id === 'climber' ? `climber-${s.classId}` : id in CREW_COLOURS ? id : `ally-${id}`, home: 0, lunge: 0, lungeK: 0, knock: 0, hit: 0, fall: 0, base: 0.5, phase: Math.random() * 6, art: false, frames: false });
      });
    };
    party(0, this.look.me); party(1, this.look.them);
    for (let i = 0; i < POOL; i++) this.pool.push({ img: this.add.image(0, 0, 'fx-spark').setDepth(20).setVisible(false), on: false, vx: 0, vy: 0, g: 0, drag: 0, spin: 0, age: 0, life: 1, s0: 1, s1: 1, a0: 1 });
    this.ring = this.add.graphics().setDepth(15);
    this.flash = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(30).setVisible(false);
    this.load.on('filecomplete', (key: string) => this.onLoaded(key));
    this.game.renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL, () => { for (const k of this.textures.getTextureKeys()) { const t = this.textures.get(k); if (t && 'refresh' in t) (t as Phaser.Textures.CanvasTexture).refresh(); } });
    this.ready = true;
    this.layout(this.W, this.H, this.dpr);
    void this.manifest.then((m) => this.useManifest(m)).catch(() => {});
  }
  private sprites = new Map<string, SpriteAsset>();
  private useManifest(m: AssetManifest): void {
    if (!this.sys?.isActive()) return;
    for (const u of this.units) {
      const a = m.sprites[u.id as keyof AssetManifest['sprites']];
      if (!a || this.sprites.has(u.id)) continue;
      this.sprites.set(u.id, a);
      const url = assetUrl(a.file);
      if (a.frames) this.load.spritesheet(`a:${u.id}`, url, { frameWidth: a.w, frameHeight: a.h }); else this.load.image(`a:${u.id}`, url);
    }
    const bg = m.backgrounds[this.band];
    if (bg && bg.layers.length >= 3) { bg.layers.forEach((l, i) => this.load.image(`bg:${i}`, assetUrl(l.file))); this.bgLayers = bg.layers; }
    if (!this.load.isLoading()) this.load.start();
  }
  private bgLayers: { h: number; groundY?: number }[] | null = null; private bgDone = 0; private farW = 2048; private midW = 2048; private nearW = 2048;
  private onLoaded(key: string): void {
    if (key.startsWith('a:')) {
      const id = key.slice(2), a = this.sprites.get(id);
      if (!a) return;
      // QA N10: the opponent's side faces left (set again after the texture swap); a tall art frame is normalised to the 160 px crew frame like the main fight
      for (const u of this.units) if (u.id === id) { u.spr.setTexture(key, 0).setOrigin(a.anchor[0], a.anchor[1]).setFlipX(u.side === 1); u.art = true; u.frames = !!a.frames; u.base = a.scale * Math.min(1, 160 / a.h); }
      this.layout(this.W, this.H, this.dpr);
    } else if (key.startsWith('bg:') && this.bgLayers && ++this.bgDone === 3) {
      const L = this.bgLayers;
      this.far.setTexture('bg:0'); this.mid.setTexture('bg:1'); this.near.setTexture('bg:2');
      this.farW = this.textures.get('bg:0').getSourceImage().width; this.midW = this.textures.get('bg:1').getSourceImage().width; this.nearW = this.textures.get('bg:2').getSourceImage().width;
      this.farH = L[0].h; this.nearH = L[2].h; this.nearGround = typeof L[2].groundY === 'number' ? L[2].groundY : null; this.art = true;
      this.layout(this.W, this.H, this.dpr);
    }
  }
  /** Sizes everything for a W x H (CSS px) view: the ground line sits above the controls, parties a third of the way in. */
  layout(W: number, H: number, dpr: number): void {
    this.W = W; this.H = H; this.dpr = dpr;
    if (!this.ready) return;
    const cam = this.cameras.main;
    cam.setSize(this.scale.width, this.scale.height); cam.setZoom(dpr); cam.centerOn(W / 2, H / 2);
    // QA N10: units as large as the main fight's (0.27 / 0.235 of the height for a 75 px crew figure; was H / 640, ~100 px on 1080)
    const wide = W >= 900, k = (this.k = clamp(wide ? (0.27 * H) / 75 : Math.min((0.235 * H) / 75, W / 230), 0.72, 4));
    this.groundY = Math.round(Math.min(H - (W >= 900 ? 150 : 128), H * 0.8));
    this.sky.setDisplaySize(W, H);
    if (this.art) {
      // QA N10: one copy of each layer spans the width (a narrower layer tiled: a hard seam at x ~1215 and a repeated sky); never scrolled
      const s = Math.max(0.5, (H * 1.05) / this.farH, (W + 2) / this.farW, (W + 2) / this.midW);
      this.far.setTileScale(s, s).setSize(W, H).setPosition(0, 0);
      const mh = (this.bgLayers?.[1]?.h ?? this.farH) * s - 2 * s; // one copy tall, a texel in at both edges (QA N10: a line across the sky at y ~250)
      this.mid.setTileScale(s, s).setSize(W, mh).setPosition(0, this.groundY + 60 * k - mh); this.mid.tilePositionY = 1;
      const ns = Math.max(0.5, W / 2048 + 0.25, (W + 2) / this.nearW), nh = this.nearH * ns;
      for (const t of [this.far, this.mid, this.near]) t.tilePositionX = 1; // a texel in: linear filtering never pulls in the opposite edge
      this.near.setTileScale(ns, ns).setSize(W, nh - 2 * ns).setPosition(0, this.groundY - (this.nearGround ?? 0.5) * nh + ns); this.near.tilePositionY = 1; // its top row sampled the opaque bottom: a line at y ~250 (QA N10)
    } else {
      this.far.setTileScale(1, 1).setSize(W, H).setPosition(0, 0);
      this.mid.setTileScale(1, 1).setSize(W, H).setPosition(0, this.groundY - H + 90);
      this.near.setTileScale(0.5, 0.5).setSize(W, Math.max(40, H - this.groundY + 6)).setPosition(0, this.groundY - 3);
    }
    // Phones show the climber + 2 crew a side (four overlap past the screen edge at 375-440 px); laptops show all four.
    const per = wide ? 4 : 3, half = W / 2, front = half - (wide ? Math.max(120, W * 0.1) : Math.max(62, W * 0.15)), gap = wide ? Math.min(W * 0.085, 52 * k) : W * 0.12;
    let i0 = 0, i1 = 0;
    for (const u of this.units) {
      const i = u.side === 0 ? i0++ : i1++, x = front - i * gap;
      u.spr.setVisible(i < per); u.shadow.setVisible(i < per); u.glow.setVisible(i < per);
      u.home = u.side === 0 ? x : W - x;
      const sc = (u.art ? u.base : 0.5) * k * (i === 0 ? 1.08 : 0.94);
      u.spr.setScale(sc);
      u.shadow.setPosition(u.home, this.groundY).setDisplaySize(90 * k * (i === 0 ? 1 : 0.85), 22 * k);
      u.glow.setPosition(u.home, this.groundY - 40 * k).setScale(1.6 * k);
    }
  }
  private fronts: Unit[] = [];
  front(side: 0 | 1): Unit { return (this.fronts[side] ??= this.units.find((u) => u.side === side)!); }
  liveParticles(): number { let n = 0; for (const p of this.pool) if (p.on) n++; return n; }
  /** Screen point of a unit's chest (CSS px). */
  chest(side: 0 | 1): { x: number; y: number } { const u = this.front(side); return { x: u.home + (side === 0 ? 8 : -8) * this.k, y: this.groundY - 56 * this.k }; }
  // ---------- effects ----------
  private acquire(): P { for (let n = 0; n < POOL; n++) { const p = this.pool[(this.head + n) % POOL]; if (!p.on) { this.head = (this.head + n + 1) % POOL; return p; } } this.head = (this.head + 1) % POOL; return this.pool[this.head]; }
  emit(tex: string, x: number, y: number, tint: number, life: number, s0: number, s1: number, a0: number, blend = ADD): P {
    const p = this.acquire();
    p.on = true; p.age = 0; p.life = life; p.s0 = s0 * this.k; p.s1 = s1 * this.k; p.a0 = a0; p.vx = p.vy = p.g = p.drag = p.spin = 0;
    p.img.setTexture(tex).setPosition(x, y).setTint(tint).setBlendMode(blend).setScale(p.s0).setAlpha(a0).setRotation(0).setVisible(true);
    return p;
  }
  burst(x: number, y: number, n: number, tint: number, speed = 1): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = rnd(120, 360) * speed * this.k, p = this.emit('fx-spark', x, y, i % 3 ? tint : 0xffffff, rnd(0.3, 0.55), rnd(0.45, 0.85), 0.12, 1);
      p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - 80; p.g = 620; p.drag = 3;
    }
  }
  pulse(x: number, y: number, tint: number, size: number, life = 0.34): void { this.emit('fx-ring', x, y, tint, life, 0.15 * size, 0.8 * size, 0.9); }
  glowAt(x: number, y: number, tint: number, size: number, life = 0.3, a = 0.8): void { this.emit('fx-glow', x, y, tint, life, 0.3 * size, size, a); }
  slash(side: 0 | 1, tint: number): void { const c = this.chest(side); const p = this.emit('fx-slash', c.x, c.y, tint, 0.22, 0.7, 1.15, 1); p.img.setFlipX(side === 0).setRotation(rnd(-0.5, 0.5)); }
  /** A projectile from one party to the other (arrows, bolts), drawn as a streak that travels. */
  shot(from: 0 | 1, tint: number, n = 1): void {
    const a = this.chest(from), b = this.chest(from === 0 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const p = this.emit('fx-streak', a.x, a.y - 10 * this.k - i * 8, tint, 0.28 + i * 0.05, 0.7, 0.7, 1);
      const dur = p.life;
      p.vx = (b.x - a.x) / dur; p.vy = (b.y - a.y + i * 8) / dur; p.img.setRotation(Math.atan2(p.vy, p.vx));
    }
  }
  meteors(onto: 0 | 1): void {
    const c = this.chest(onto);
    for (let i = 0; i < 9; i++) {
      const x = c.x + rnd(-70, 70) * this.k, p = this.emit('fx-streak', x - 140 * this.k, c.y - 360 * this.k - i * 30, 0xffb070, 0.42 + i * 0.03, 1.1, 0.9, 1);
      p.vx = 140 * this.k / p.life; p.vy = (360 * this.k + i * 30) / p.life; p.img.setRotation(Math.atan2(p.vy, p.vx));
    }
  }
  bolt(onto: 0 | 1): void { const c = this.chest(onto); const p = this.emit('fx-bolt', c.x, c.y - 90 * this.k, 0xc8c0ff, 0.26, 1.1, 1.2, 1); p.img.setScale(0.9 * this.k, 1.4 * this.k); }
  bigFlash(x: number, y: number, tint: number): void { this.flash.setPosition(x, y).setTint(tint).setDisplaySize(this.W * 1.4, this.W * 1.4).setAlpha(0.85).setVisible(true); this.flashT = 0.32; }
  private flashT = 0;
  shake(ms: number, i: number): void { this.cameras.main.shake(ms, i); }
  lunge(side: 0 | 1, which = 0, power = 1): void {
    let n = 0;
    for (const u of this.units) if (u.side === side && n++ === which) { u.lunge = 1; u.lungeK = power; if (u.frames) u.spr.setFrame(1); }
  }
  hurt(side: 0 | 1, power = 1): void {
    const u = this.front(side);
    u.knock = Math.min(1.5, u.knock + 0.6 * power);
    if (power < 1) return; // taps and crew chip: a nudge, no flash (a flash per enemy tap read as a strobe)
    u.hit = 1; if (u.frames) u.spr.setFrame(2);
  }
  aura(side: 0 | 1, on: boolean, tint: number): void { for (const u of this.units) if (u.side === side) u.glow.setTint(tint).setAlpha(on ? 0.5 : 0); }
  // ---------- per frame ----------
  update(_time: number, delta: number): void {
    const st = this.st, dt = Math.min(0.05, delta / 1000) * st.speed;
    this.time0 += dt;
    if (!this.art) { this.far.tilePositionX += dt * 5; this.mid.tilePositionX += dt * 11; } // painted art never scrolls: it is not seamless (QA N10)
    if (this.flashT > 0) { this.flashT -= dt; this.flash.setAlpha(Math.max(0, this.flashT / 0.32) * 0.85); if (this.flashT <= 0) this.flash.setVisible(false); }
    const k = this.k, g = this.groundY;
    for (const u of this.units) {
      const dir = u.side === 0 ? 1 : -1;
      if (u.lunge > 0) { u.lunge = Math.max(0, u.lunge - dt * 4.2); if (u.lunge === 0 && u.frames && u.hit <= 0) u.spr.setFrame(0); }
      if (u.hit > 0) { u.hit = Math.max(0, u.hit - dt * 6); if (u.hit === 0) { u.spr.clearTint(); if (u !== this.front(u.side)) u.spr.setTint(0xd8def2); if (u.frames && u.lunge <= 0) u.spr.setFrame(0); } else if (u.hit > 0.7) u.spr.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL); else if (u.spr.tintMode === Phaser.TintModes.FILL) u.spr.setTintMode(Phaser.TintModes.MULTIPLY).clearTint(); }
      u.knock = Math.max(0, u.knock - dt * 3);
      const lx = Math.sin(u.lunge * Math.PI) * 26 * k * u.lungeK * dir - u.knock * 10 * k * dir;
      const breath = 1 + 0.014 * Math.sin(this.time0 * 2.2 + u.phase);
      const sc = u.spr.scaleX;
      u.spr.setPosition(u.home + lx, g).setScale(sc, Math.abs(sc) * (u.fall > 0 ? 1 : breath));
      if (st.ko === u.side) u.fall = Math.min(1, u.fall + dt * 2.2);
      u.spr.setRotation(-dir * ease(u.fall) * 1.45); // falls over its own feet: it ends lying ON the ground, never in the air
      if (u.fall > 0) u.spr.setAlpha(1 - 0.35 * u.fall);
      u.shadow.setPosition(u.home + lx, g);
      u.glow.setPosition(u.home + lx, g - 40 * k);
    }
    for (const p of this.pool) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; p.img.setVisible(false); continue; }
      const t = p.age / p.life;
      p.vy += p.g * dt; const dr = 1 / (1 + p.drag * dt); p.vx *= dr; p.vy *= dr;
      p.img.x += p.vx * dt; p.img.y += p.vy * dt;
      if (p.spin) p.img.rotation += p.spin * dt;
      p.img.setScale(p.s0 + (p.s1 - p.s0) * t).setAlpha(p.a0 * (t < 0.5 ? 1 : 1 - (t - 0.5) * 2));
    }
    this.drawTele();
  }
  private ringOn = false;
  /** Strike telegraphs: a ring closing on the defender's front unit, tier-coloured; charge turns red in its tail; a feint shatters. */
  private drawTele(): void {
    const st = this.st;
    let any = false;
    for (const tl of st.tele) if (tl.s) { any = true; break; }
    if (!any && !this.ringOn) return;
    const gr = this.ring;
    gr.clear();
    this.ringOn = any;
    for (const tl of st.tele) {
      const s = tl.s;
      if (!s) continue;
      const p = teleProgress(s, st.t), def = this.front(tl.side === 0 ? 1 : 0);
      const cx = def.home + (tl.side === 0 ? -8 : 8) * this.k, cy = this.groundY - 56 * this.k, r0 = 26 * this.k, r = r0 + (1 - p) * 64 * this.k;
      const mine = tl.side === 1; // a strike coming at me
      const col = s.kind === 'charge' && p > 0.7 ? 0xff4040 : TIER_COL[s.tier];
      gr.lineStyle(2 * this.k, 0xffffff, mine ? 0.45 : 0.2).strokeCircle(cx, cy, r0);
      gr.lineStyle((mine ? 4 : 2.5) * this.k, col, mine ? 0.95 : 0.5).strokeCircle(cx, cy, r);
      if (s.tier === 'hard') gr.lineStyle(1.5 * this.k, col, 0.6).strokeCircle(cx, cy, r + 6 * this.k);
    }
  }
}

/** 0..1 of a strike's wind-up at duel time t (feints restart from the fake, a jitter stalls mid-way). */
export function teleProgress(s: Strike, t: number): number {
  if (s.fakeAt !== undefined && t < s.fakeAt) return clamp((t - s.teleAt) / (s.fakeAt - s.teleAt), 0, 1) * 0.92;
  if (s.fakeAt !== undefined) return clamp((t - s.fakeAt) / (s.hitAt - s.fakeAt), 0, 1);
  if (s.stallAt !== undefined) { const tt = t < s.stallAt ? t : t < s.stallAt + DUEL.stallMs ? s.stallAt : t - DUEL.stallMs; return clamp((tt - s.teleAt) / (s.hitAt - s.teleAt - DUEL.stallMs), 0, 1); }
  return clamp((t - s.teleAt) / (s.hitAt - s.teleAt), 0, 1);
}

export function openDuel(o: DuelLaunch): DuelHandle {
  const doc = document, win = window;
  const v0 = o.view;
  const trial = o.trial;
  const stake: Stake = v0?.stake ?? { kind: 'glory', amount: 0 };
  const them = v0 ? { name: v0.them.name, classId: v0.them.classId, crew: v0.them.crew, abilities: v0.them.abilities } : { name: trial!.info.warden.name, classId: trial!.info.warden.classId, crew: trial!.info.warden.crew, abilities: [] as string[] };
  const myName = v0?.me.name ?? 'You';
  // identity: portraits, titles, name colours and frames (rank on the duel board, else a kept season frame); the Trial warden has none
  const myIdent = v0?.me.ident ?? getSocial().state.profile?.ident ?? null, themIdent = v0?.them.ident ?? null;
  const meFrame = frameFor({ rank: v0?.me.rank, seasonFrameId: myIdent?.seasonFrameId }), themFrame = v0 ? frameFor({ rank: v0.them.rank, seasonFrameId: themIdent?.seasonFrameId }) : 'none';
  const myCrew = v0?.me.crew.length ? v0.me.crew : o.me.crew;
  const mode = v0?.mode ?? 'fair';
  const audio = new SkyAudio(() => o.audio?.() ?? { music: 0, sfx: 0.8, muted: false });
  const sfx = (k: SfxKind, pitch = 1) => { try { audio.sfx(k, pitch); } catch {} };

  // ---------- the fight engine ----------
  const core: DuelCore = o.kind === 'trial'
    ? trialCore(trial!.info, o.me)
    : new DuelCore({
      me: sideInit(myName, { ...o.me, crew: v0!.me.crew.length ? v0!.me.crew : o.me.crew }, mode, v0!.me.mult),
      them: sideInit(them.name, { classId: them.classId, crew: them.crew, abilities: them.abilities }, mode, v0!.them.mult),
      atMe: v0!.sched?.theirs ?? [], atThem: v0!.sched?.mine ?? [], remote: o.kind === 'live',
      themInputs: o.kind === 'ghost' ? ghostInputs(v0!.seed, v0!.sched?.mine ?? [], { od: mode === 'fair' || them.abilities.includes('overdrive'), sf: mode === 'fair' || them.abilities.includes('skyfall') }) : undefined,
    });
  // Race the top ghost: a second core replays the best run in lockstep (its damage is the pace).
  const pacer = trial?.ghost ? trialCore(trial.info, { classId: trial.ghost.classId, crew: o.me.crew }, decodeInputs(trial.ghost.inputs)) : null;
  const link = o.kind === 'live' ? new LiveLink(o.deps, v0!, core) : null;

  // ---------- DOM ----------
  const E = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, tid?: string, text?: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag); if (cls) el.className = cls; if (tid) el.setAttribute('data-testid', tid); if (text !== undefined) el.textContent = text; return el;
  };
  const root = E('div', 'duel', PVP_TID.duel);
  const canvasHost = E('div', 'duel-canvas');
  const stage = E('div', 'duel-stage', PVP_TID.stage);
  const fxLayer = E('div', 'duel-fx');
  /** One corner of the HUD: portrait (outer corner), name in its colour, title, HP; framed like the player's banner. */
  const side = (cls: 'me' | 'them', name: string, tid: string, ident: typeof myIdent, classId: string | null, frame: ReturnType<typeof frameFor>) => {
    const box = E('div', `duel-side ${cls}`), info = E('div', 'duel-info'), nm = E('div', 'duel-name'), hp = E('div', 'duel-hp', tid), lag = E('i', 'lag'), fill = E('i', 'fill'), n = E('span', 'duel-hpn');
    const label = E('span', '', undefined, name); paintName(label, ident);
    if (frame === 'zenith') nm.append(crestSvg(20));
    nm.append(label); hp.append(lag, fill);
    info.append(nm); const t = titleEl(ident, 'duel-title'); if (t) info.append(t); info.append(hp, n);
    const por = portraitEl(ident?.portraitId, { classId, size: 38, label: `${name}'s portrait` });
    if (cls === 'me') box.append(por, info); else box.append(info, por);
    setFrame(box, frame);
    return { box, hp, lag, fill, n };
  };
  const themLabel = `${v0?.them.ghost ? 'Ghost of ' : ''}${them.name}`;
  // the HUD corner is narrow on phones: a ghost shows its name with a faded portrait (the VS banner spells out "Ghost of")
  const meHud = side('me', myName, PVP_TID.hpMe, myIdent, o.me.classId, meFrame), themHud = side('them', them.name, PVP_TID.hpThem, themIdent, them.classId, themFrame);
  if (v0?.them.ghost) { themHud.box.classList.add('is-ghost'); themHud.box.title = themLabel; }
  const timer = E('div', 'duel-timer', PVP_TID.timer, '1:00');
  const mid = E('div', 'duel-mid');
  mid.append(timer);
  if (o.kind !== 'trial') { const st = E('span', `pvp-stake k-${stake.kind}`, undefined, stakeText(stake, o.fmt)); mid.append(st); }
  const top = E('div', 'duel-top'); top.append(meHud.box, mid, themHud.box);
  const call1 = E('div', 'duel-call', PVP_TID.callout);
  const ctrl = E('div', 'duel-ctrl');
  const btn = (cls: string, tid: string, label: string) => { const b = E('button', `duel-btn ${cls}`, tid, label); b.type = 'button'; return b; };
  const emoteB = btn('emote', PVP_TID.emote, '☺'); emoteB.setAttribute('aria-label', 'Emotes');
  const odB = btn('od', PVP_TID.od, 'Over\ndrive'), sfB = btn('sf', PVP_TID.sf, 'Sky\nfall');
  odB.style.whiteSpace = sfB.style.whiteSpace = 'pre-line';
  const combo = E('div', 'duel-combo', PVP_TID.combo), comboN = E('b', '', undefined, 'x1.0'), comboBar = E('i', ''), comboS = E('small', '', undefined, 'combo');
  combo.append(comboN, comboBar, comboS);
  const guard = E('button', 'duel-guard', PVP_TID.guard, 'GUARD'); guard.type = 'button';
  const gRing = E('i', 'ring'); guard.append(gRing);
  ctrl.append(emoteB, odB, sfB, combo, guard);
  const pace = pacer ? E('div', 'duel-pace') : null;
  root.append(canvasHost, stage, fxLayer, top, ctrl, call1);
  if (pace) root.append(pace);
  doc.body.append(root);
  // ---------- Crosswinds VS: two team banners slide in on a split sky (320 ms), VS lands at 400 ms with a short shake, the wager pot between.
  //            Banners sit at the screen edges (top under the HUD, bottom over the idle controls): the fighters stay in view. Tap skips. ----------
  let vsEl: HTMLElement | null = null;
  const showVs = () => {
    if (vsEl || o.kind === 'trial' || closed) return;
    const wrap = E('div', 'duel-vs', PVP_TID.vs), sky = E('div', 'dvs-sky');
    sky.append(E('i', 'dusk'), E('i', 'dawn'));
    const team = (isMe: boolean) => {
      const b = E('div', `dvs-team ${isMe ? 'me' : 'them'}`, isMe ? 'duel-vs-me' : 'duel-vs-them');
      const crew = isMe ? myCrew : them.crew, ident = isMe ? myIdent : themIdent, cls = isMe ? o.me.classId : them.classId;
      const rk = isMe ? v0?.me.rank : v0?.them.rank;
      b.append(lineupEl({ ident, classId: cls }, crew, 32), namePlate({ name: isMe ? myName : themLabel, ident, classId: cls, frame: 'none', portrait: false, crest: (isMe ? meFrame : themFrame) === 'zenith', size: 'sm', right: !isMe, sub: rk ? `#${rk} in the Arena` : mode === 'true' ? 'True Power' : 'Fair Duel' }));
      setFrame(b, isMe ? meFrame : themFrame);
      return b;
    };
    const mid = E('div', 'dvs-mid');
    mid.append(E('b', 'dvs-word', undefined, 'VS'));
    if (stake.kind !== 'glory') {
      const pot = E('span', `dvs-pot pvp-stake k-${stake.kind}`, 'duel-vs-pot', stakeText({ ...stake, amount: 0 }, o.fmt));
      mid.append(pot);
      const t0 = performance.now();
      const count = () => { const k = Math.min(1, (performance.now() - t0 - 400) / 300); if (k > 0) pot.textContent = stakeText({ ...stake, amount: Math.round(stake.amount * k) }, o.fmt); if (k < 1 && pot.isConnected) win.requestAnimationFrame(count); };
      win.requestAnimationFrame(count);
    }
    wrap.append(sky, team(false), mid, team(true), E('i', 'dvs-flash'));
    wrap.addEventListener('pointerdown', (e) => { e.preventDefault(); hideVs(); });
    root.append(wrap);
    vsEl = wrap;
  };
  const hideVs = () => { const v = vsEl; if (!v) return; vsEl = null; v.classList.add('out'); win.setTimeout(() => v.remove(), 200); };
  // ---------- Surge: a short diagonal cut-in the first time each side uses each ability ----------
  const surged = new Set<string>();
  const surge = (sideN: 0 | 1, id: string) => {
    const key = `${sideN}:${id}`;
    if (surged.has(key) || closed) return;
    surged.add(key);
    const el = E('div', `duel-surge ${sideN ? 'them' : 'me'}`);
    el.append(portraitEl((sideN ? themIdent : myIdent)?.portraitId, { classId: sideN ? them.classId : o.me.classId, size: 52, label: '' }), E('b', '', undefined, id === 'overdrive' ? 'OVERDRIVE' : 'SKYFALL'));
    root.append(el);
    win.setTimeout(() => el.remove(), 600);
  };
  const nums: HTMLElement[] = [];
  for (let i = 0; i < NUMS; i++) { const n = E('span', 'duel-num'); fxLayer.append(n); nums.push(n); }
  let numHead = 0;
  const number = (text: string, x: number, y: number, cls: string) => {
    const n = nums[numHead]; numHead = (numHead + 1) % NUMS;
    n.className = `duel-num ${cls}`; n.textContent = text;
    const dx = rnd(-14, 14);
    n.animate([{ transform: `translate(${x + dx}px, ${y}px) translate(-50%, 0) scale(0.6)`, opacity: 0 }, { transform: `translate(${x + dx}px, ${y - 22}px) translate(-50%, 0) scale(1.15)`, opacity: 1, offset: 0.18 },
      { transform: `translate(${x + dx}px, ${y - 60}px) translate(-50%, 0) scale(1)`, opacity: 0 }], { duration: cls.includes('word') ? 900 : 700, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
  };
  const callout = (text: string, sub = '', ko = false, ms = 900) => {
    call1.className = `duel-call${ko ? ' ko' : ''}`; call1.textContent = text;
    if (sub) { const s = E('small', ''); s.textContent = sub; call1.append(s); }
    call1.animate([{ opacity: 0, transform: 'translate(-50%, -50%) scale(2.2)' }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.18 }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1.04)', offset: 0.75 }, { opacity: 0, transform: 'translate(-50%, -50%) scale(0.92)' }],
      { duration: ms, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)', fill: 'forwards' });
  };
  const bubble = (onto: 0 | 1, text: string) => {
    if (onto === 1 && muted) return;
    const c = scene.ready ? scene.chest(onto) : { x: onto === 0 ? 120 : 280, y: 400 };
    const b = E('div', 'duel-bubble', undefined, text);
    b.style.left = `${c.x}px`; b.style.top = `${c.y - 70 * scene.k}px`;
    root.append(b); win.setTimeout(() => b.remove(), 2500);
  };

  // ---------- Phaser ----------
  const st: SceneState = { t: 0, speed: 1, tele: [{ s: null, side: 0, shattered: false }, { s: null, side: 0, shattered: false }, { s: null, side: 0, shattered: false }, { s: null, side: 0, shattered: false }], od: [0, 0], ko: -1 };
  const band = (v0?.seed ?? trial?.info.seed ?? 0) % 6;
  const scene = new DuelScene(st, { me: o.me, them, band }, o.manifest);
  const size = () => ({ w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) });
  const dprOf = (w: number, h: number) => Math.min(win.devicePixelRatio || 1, 3, 4096 / w, 4096 / h); // canvas backing <= 4096^2 (Safari)
  const s0 = size(), d0 = dprOf(s0.w, s0.h);
  scene.W = s0.w; scene.H = s0.h;
  const game = new Phaser.Game({
    type: Phaser.AUTO, parent: canvasHost, banner: false, audio: { noAudio: true }, backgroundColor: '#0a1020', disableContextMenu: true, autoFocus: false,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, width: Math.round(s0.w * d0), height: Math.round(s0.h * d0) },
    input: { mouse: false, touch: false, keyboard: false, gamepad: false },
    render: { antialias: true, antialiasGL: false, roundPixels: false, powerPreference: 'high-performance' },
    loader: { imageLoadType: 'HTMLImageElement' }, scene,
  });
  const resize = () => {
    const { w, h } = size(), d = dprOf(w, h);
    if (game.scale.width !== Math.round(w * d) || game.scale.height !== Math.round(h * d)) game.scale.setGameSize(Math.round(w * d), Math.round(h * d));
    scene.layout(w, h, d);
  };
  game.events.once(Phaser.Core.Events.READY, () => win.setTimeout(resize, 0));
  const ro = new ResizeObserver(() => win.setTimeout(resize, 0));
  ro.observe(root);

  // ---------- the clock ----------
  // Live: the host's clock (LiveLink learns the offset). Ghost / Trial: a local clock that starts after the countdown.
  const localStart = o.deps.now() + DUEL.countdownMs;
  let phase: Phase = o.kind === 'live' && v0!.status === 'waiting' ? 'waiting' : 'countdown';
  const duelMs = (): number => (link ? (link.view.startAt ? link.duelMs() : -1e9) : o.deps.now() - localStart);
  let waitEl: HTMLElement | null = null;
  if (phase === 'waiting') { waitEl = E('div', 'duel-wait'); waitEl.append(E('b', '', undefined, `Waiting for ${them.name}…`), E('small', '', undefined, 'The duel starts when both are in. It cancels on its own after 30 s.')); root.append(waitEl); }

  // ---------- input ----------
  let muted = false, lastEmote = -1e9, closed = false, result: DuelEnd | null = null, leaveArmed = 0;
  const guardsLog: string[] = [];
  if (phase === 'countdown') showVs(); // at once: the VS also covers the scene's load time, so a slow first frame never cuts it short
  const fighting = () => phase === 'fight';
  const tap = (x?: number, y?: number) => {
    if (!fighting()) return;
    audio.unlock();
    core.press('tap', duelMs());
    link?.countTap();
    if (x !== undefined && y !== undefined) scene.emit('fx-glow', x, y, 0xfff4d8, 0.18, 0.15, 0.5, 0.7);
  };
  const doGuard = () => { if (!fighting()) return; audio.unlock(); core.press('guard', duelMs()); };
  const ability = (id: 'od' | 'sf') => { if (!fighting()) return; core.press(id, duelMs()); };
  const emote = (id: EmoteId) => {
    const now = o.deps.now();
    if (now - lastEmote < EMOTE_GAP_MS) return;
    lastEmote = now;
    bubble(0, EMOTES.find((e) => e.id === id)?.text ?? '');
    link?.emote(id);
    if (o.kind === 'ghost' && Math.random() < 0.4) win.setTimeout(() => bubble(1, Math.random() < 0.5 ? 'Bring it' : 'Too slow'), 900);
  };
  let menu: HTMLElement | null = null;
  const toggleMenu = () => {
    if (menu) { menu.remove(); menu = null; return; }
    menu = E('div', 'duel-emotes', PVP_TID.emoteMenu);
    for (const e of EMOTES) { const b = E('button', '', undefined, e.text); b.type = 'button'; b.addEventListener('click', () => { emote(e.id); menu?.remove(); menu = null; }); menu.append(b); }
    const m = E('button', 'mute', PVP_TID.mute, muted ? 'Show their emotes' : 'Mute their emotes'); m.type = 'button';
    m.addEventListener('click', () => { muted = !muted; menu?.remove(); menu = null; });
    menu.append(m);
    root.append(menu);
  };
  stage.addEventListener('pointerdown', (e) => { e.preventDefault(); tap(e.clientX, e.clientY); });
  guard.addEventListener('pointerdown', (e) => { e.preventDefault(); doGuard(); });
  odB.addEventListener('click', () => ability('od'));
  sfB.addEventListener('click', () => ability('sf'));
  emoteB.addEventListener('click', toggleMenu);
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || closed) return;
    const k = e.key.toLowerCase();
    // the main game's defaults (app/keys.ts, Hunter order 111): Space and C guard, Enter and A tap
    if (k === 'enter' || k === 'a' || k === 'j' || k === 'f') { e.preventDefault(); tap(); }
    else if (k === ' ' || k === 'c' || k === 'shift' || k === 'arrowdown' || k === 'k') { e.preventDefault(); doGuard(); }
    else if (k === 'q') ability('od');
    else if (k === 'w') ability('sf');
    else if (k === 'e') toggleMenu();
    else if (k === 'escape' && (phase === 'result' || phase === 'waiting')) close();
  };
  win.addEventListener('keydown', onKey);

  // ---------- turning engine events into the show ----------
  const W = () => scene.W;
  const teleStart = (s: Strike, attacker: 0 | 1) => {
    const slot = st.tele.find((x) => !x.s) ?? st.tele[0];
    slot.s = s; slot.side = attacker; slot.shattered = false;
    const c = scene.chest(attacker);
    number(`${KIND_LABEL[s.kind].toUpperCase()}${s.tier === 'hard' ? '!' : ''}`, c.x, c.y - 70 * scene.k, 'word');
    scene.glowAt(c.x, c.y, KIND_COL[s.kind], 1.6, Math.max(0.3, (s.hitAt - s.teleAt) / 1000), 0.55);
    scene.lunge(attacker, 0, 0.25);
  };
  const teleEnd = (n: number, attacker: 0 | 1) => { for (const x of st.tele) if (x.s && x.s.n === n && x.side === attacker) x.s = null; };
  const landStrike = (attacker: 0 | 1, s: Strike, tier: string, amount: number) => {
    teleEnd(s.n, attacker);
    const def = attacker === 0 ? 1 : 0, c = scene.chest(def as 0 | 1), col = KIND_COL[s.kind];
    scene.lunge(attacker, 0, s.kind === 'charge' ? 2.2 : 1.2);
    if (s.kind === 'volley') scene.shot(attacker, col, 3); else if (s.kind === 'stun') scene.bolt(def as 0 | 1); else if (s.kind === 'venom') scene.shot(attacker, col, 1); else scene.slash(def as 0 | 1, col);
    if (tier === 'perfect') { scene.pulse(c.x, c.y, 0x9ff3ff, 2.6); scene.burst((c.x + scene.chest(attacker).x) / 2, c.y, 14, 0x9ff3ff, 1.1); if (def === 1) number('PARRY', c.x, c.y - 40, 'word perfect'); sfx('crit', 1.3); return; } // my own parry already has the big callout
    scene.hurt(def as 0 | 1, s.kind === 'slam' || s.kind === 'charge' ? 1.6 : 1);
    scene.burst(c.x, c.y, tier === 'good' ? 6 : 12, col);
    if (s.kind === 'slam') { scene.pulse(c.x, scene.groundY, col, 3.4, 0.45); scene.shake(160, 0.006); }
    if (s.kind === 'charge' && tier !== 'good') scene.shake(200, 0.008);
    if (amount > 0) number(String(Math.round(amount)), c.x, c.y - 20, def === 0 ? 'hurt' : '');
    if (tier === 'good') number('BLOCK', c.x, c.y - 52, 'word good');
    else if (tier === 'whiff') number('MISS', c.x, c.y - 52, 'word whiff');
    if (s.kind === 'venom' && tier !== 'good') scene.glowAt(c.x, c.y, 0x6aff6a, 1.8, 1.2, 0.5);
    sfx(s.kind === 'slam' || s.kind === 'charge' ? 'kill' : 'tap', 0.7);
  };
  let tapsShown = 0;
  const show = (e: CoreEvent) => {
    switch (e.k) {
      case 'tap': {
        const def = e.side === 0 ? 1 : 0, c = scene.chest(def as 0 | 1);
        if (e.side === 0 || ++tapsShown % 2 === 0) { scene.lunge(e.side, 0, 0.8); scene.burst(c.x + rnd(-10, 10), c.y + rnd(-14, 14), 3, e.combo > 2 ? 0xffd166 : 0xfff4d8, 0.7); }
        if (e.side === 0) { number(String(Math.round(e.amount)), c.x, c.y - 10, e.combo >= 2.4 ? 'big' : ''); sfx('tap', 0.9 + e.combo * 0.1); scene.hurt(1, 0.3); }
        else { scene.hurt(0, 0.3); if (tapsShown % 3 === 0) number(String(Math.round(e.amount * 3)), c.x, c.y - 10, 'hurt'); }
        break;
      }
      case 'crew': { if (e.amount <= 0) break; const def = e.side === 0 ? 1 : 0, c = scene.chest(def as 0 | 1); scene.lunge(e.side, 1 + Math.floor(Math.random() * 3), 0.9); scene.slash(def as 0 | 1, 0xd0e4ff); number(String(Math.round(e.amount)), c.x + (def ? 22 : -22), c.y + 10, def === 0 ? 'hurt' : ''); break; }
      case 'ability':
        surge(e.side, e.id);
        if (e.id === 'overdrive') { st.od[e.side] = DUEL.odMs; scene.aura(e.side, true, 0x8ff5e6); number('OVERDRIVE', scene.chest(e.side).x, scene.chest(e.side).y - 80, 'word'); sfx('ability'); }
        else { scene.meteors(e.side === 0 ? 1 : 0); win.setTimeout(() => { const c = scene.chest(e.side === 0 ? 1 : 0); scene.bigFlash(c.x, c.y, 0xffb070); scene.shake(260, 0.01); scene.hurt(e.side === 0 ? 1 : 0, 2); number(String(Math.round(e.amount)), c.x, c.y - 30, 'big'); }, 380); sfx('ability'); }
        break;
      case 'counter': { const c = scene.chest(e.side === 0 ? 1 : 0); number(`+${Math.round(e.amount)}`, c.x, c.y - 34, 'big'); callout('PARRY!', '', false, 700); guard.classList.remove('flash-perfect'); void guard.offsetWidth; guard.classList.add('flash-perfect'); scene.shake(120, 0.005); break; }
      case 'tele': teleStart(e.s, e.side); break;
      case 'strike': landStrike(e.side, e.s, e.tier, e.amount); break;
      case 'guard':
        if (e.side === 0) {
          guardsLog.push(e.tier);
          if (e.tier === 'whiff' || e.tier === 'locked') { number(e.tier === 'locked' ? 'OFF-BALANCE' : 'WHIFF', scene.chest(0).x, scene.chest(0).y - 90, 'word whiff'); guard.animate([{ transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], { duration: 180 }); }
          if (e.tier === 'good') { const c = scene.chest(0); scene.pulse(c.x, c.y, 0xc8ffb0, 1.6); }
        }
        break;
      case 'blocked': if (e.side === 0 && e.why === 'stun') number('STUNNED', scene.chest(0).x, scene.chest(0).y - 90, 'word whiff'); break;
      case 'end': break;
    }
  };
  /** Live: what the host says the opponent did. */
  const showRemote = (ev: DuelEventView) => {
    const mine = link!.view.me.key, theirs = ev.side !== mine;
    if (ev.k === 'hit' && theirs) {
      const c = scene.chest(0), n = Math.min(4, Math.max(1, ev.taps ?? 1));
      for (let i = 0; i < n; i++) win.setTimeout(() => { scene.lunge(1, i % 2 ? 1 : 0, 0.8); scene.burst(c.x, c.y + rnd(-12, 12), 3, 0xffc2a8, 0.7); scene.hurt(0, 0.3); }, i * 90);
      if ((ev.amount ?? 0) >= 1) number(String(Math.round(ev.amount ?? 0)), c.x, c.y - 10, 'hurt');
    } else if (ev.k === 'ability' && theirs) show({ k: 'ability', side: 1, id: ev.id === 'skyfall' ? 'skyfall' : 'overdrive', amount: 0 });
    else if (ev.k === 'emote' && theirs) bubble(1, EMOTES.find((x) => x.id === ev.id)?.text ?? '');
    else if (ev.k === 'guard' && theirs) {
      const s = core.atThem[ev.n ?? -1];
      if (s && ev.tier) { const c = scene.chest(1); if (ev.tier === 'perfect') { scene.pulse(c.x, c.y, 0x9ff3ff, 2.4); number('PARRY', c.x, c.y - 52, 'word perfect'); } else if (ev.tier === 'good') number('BLOCK', c.x, c.y - 52, 'word good'); }
    } else if (ev.k === 'strike' && !theirs && ev.n !== undefined) {
      const s = core.atThem[ev.n];
      if (s) landStrike(0, s, ev.tier ?? 'none', ev.amount ?? 0);
    }
  };

  // ---------- HUD (written only on change) ----------
  const last = { t: -2, me: -1, them: -1, combo: -1, od: -1, sf: -1, ring: -2, ringCls: -1, lock: false, pace: 1e18 };
  const setBar = (hud: typeof meHud, f: number) => {
    const s = `scaleX(${f.toFixed(4)})`;
    hud.fill.style.transform = s; hud.lag.style.transform = s;
    hud.hp.classList.toggle('low', f < 0.25);
  };
  const hud = () => {
    const t = Math.max(0, DUEL.ms - Math.max(0, st.t)), sec = phase === 'waiting' ? -1 : Math.ceil(t / 1000);
    if (sec !== last.t) { last.t = sec; timer.textContent = sec < 0 ? '–:––' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; timer.classList.toggle('danger', t < 10_000 && phase === 'fight'); }
    const a = core.sides[0], b = core.sides[1];
    const fa = Math.round((a.hp / a.maxHp) * 1000) / 1000, fb = Math.round((b.hp / b.maxHp) * 1000) / 1000;
    if (fa !== last.me) { last.me = fa; setBar(meHud, fa); meHud.n.textContent = `${o.fmt(Math.ceil(a.hp))} / ${o.fmt(a.maxHp)}`; }
    if (fb !== last.them) { last.them = fb; setBar(themHud, fb); themHud.n.textContent = `${o.fmt(Math.ceil(b.hp))} / ${o.fmt(b.maxHp)}`; }
    const cm = Math.round(core.comboMult(0) * 10) / 10;
    if (cm !== last.combo) { last.combo = cm; comboN.textContent = `x${cm.toFixed(1)}`; comboBar.style.transform = `scaleX(${((cm - 1) / 1.5).toFixed(3)})`; }
    const odP = a.od ? 1 - Math.max(0, a.odCd) / DUEL.odCdMs : 0, sfP = a.sf ? 1 - Math.max(0, a.sfCd) / DUEL.sfCdMs : 0;
    const oq = Math.round(odP * 50), sq = Math.round(sfP * 50);
    if (oq !== last.od) { last.od = oq; odB.style.setProperty('--p', String(odP)); odB.classList.toggle('ready', odP >= 1); odB.disabled = !a.od; }
    if (sq !== last.sf) { last.sf = sq; sfB.style.setProperty('--p', String(sfP)); sfB.classList.toggle('ready', sfP >= 1); sfB.disabled = !a.sf; }
    // the guard ring: the nearest wind-up coming at me closes onto the button
    let best: Strike | null = null;
    for (const tl of st.tele) if (tl.s && tl.side === 1 && (!best || tl.s.hitAt < best.hitAt)) best = tl.s;
    const p = best ? teleProgress(best, st.t) : -1;
    const rq = best ? Math.round((1.9 - 0.9 * p) * 100) : -1, rc = best ? (best.tier === 'hard' ? 1 : 0) + (best.kind === 'charge' && p > 0.7 ? 2 : 0) : -1;
    if (rq !== last.ring || rc !== last.ringCls) {
      last.ring = rq;
      if (rc !== last.ringCls) { last.ringCls = rc; gRing.className = `ring${rc & 1 ? ' hard' : ''}${rc & 2 ? ' red' : ''}`; }
      if (best) { gRing.style.opacity = '1'; gRing.style.transform = `scale(${rq / 100})`; } else gRing.style.opacity = '0';
    }
    const lock = a.offBal > 0;
    if (lock !== last.lock) { last.lock = lock; guard.classList.toggle('locked', lock); }
    if (pace && pacer && Math.round(a.dealt - pacer.sides[0].dealt) !== last.pace) {
      const d = (last.pace = Math.round(a.dealt - pacer.sides[0].dealt));
      pace.textContent = '';
      pace.append(E('span', '', undefined, `vs ${trial!.ghost!.name}`), E('b', d >= 0 ? 'ahead' : 'behind', undefined, `${d >= 0 ? '+' : '−'}${o.fmt(Math.abs(d))}`));
    }
  };

  // ---------- the loop ----------
  const frameMs = new Float32Array(FRAME_RING); let frameN = 0;
  let raf = 0, countdownShown = -1, endT = 0, lastFrame = o.deps.now(), pumping = false, pacerT = 0;
  const frame = () => {
    raf = win.requestAnimationFrame(frame);
    const f0 = performance.now(), now = o.deps.now(), dtReal = Math.min(100, now - lastFrame);
    lastFrame = now;
    const t = duelMs();
    if (phase === 'waiting') {
      if (link && link.view.status === 'live' && link.view.startAt) { phase = 'countdown'; waitEl?.remove(); waitEl = null; }
      else if (link && link.view.status === 'void') { phase = 'result'; waitEl?.remove(); showResult({ winner: null, reason: 'cancelled', stake, ratingDelta: 0 }); }
    }
    if (phase === 'countdown') {
      showVs();
      const left = Math.ceil(-t / 1000);
      if (left !== countdownShown && left >= 1 && left <= 3) { countdownShown = left; callout(String(left), left === 3 ? `${o.kind === 'trial' ? 'Daily Sky Trial' : mode === 'true' ? 'True Power' : 'Fair Duel'}${stake.kind !== 'glory' ? ` · ${stakeText(stake, o.fmt)}` : ''}` : '', false, 800); sfx('buy', 0.8 + (3 - left) * 0.15); }
      if (t >= 0) { phase = 'fight'; hideVs(); callout('FIGHT!', '', false, 800); sfx('ability'); }
    }
    if (phase === 'fight' || phase === 'ending') {
      st.t = Math.min(t, DUEL.ms);
      if (phase === 'fight') {
        core.advance(Math.min(t, o.kind === 'live' ? DUEL.ms : t));
        if (pacer) { pacerT = Math.min(t, DUEL.ms); pacer.advance(pacerT); pacer.events.length = 0; }
      }
      for (let i = 0; i < core.events.length; i++) show(core.events[i]);
      core.events.length = 0;
      for (const tl of st.tele) if (tl.s && st.t > tl.s.hitAt + 450) tl.s = null; // a remote strike whose verdict never came
      for (let k = 0; k < 2; k++) if (st.od[k] > 0) { st.od[k] -= dtReal; if (st.od[k] <= 0) scene.aura(k as 0 | 1, false, 0); }
      if (link && !pumping && link.due()) { pumping = true; void link.pump().then((ev) => { pumping = false; if (ev) for (const e of ev) showRemote(e); }); }
      if (phase === 'fight' && o.kind === 'live' && t >= DUEL.ms && !core.done) { phase = 'ending'; callout('TIME!', 'Waiting for the final count…', false, 1400); }
      if (core.done && endT === 0) startEnd();
    } else if (link && (phase === 'waiting' || phase === 'countdown') && !pumping && link.due()) { pumping = true; void link.pump().then(() => { pumping = false; }); }
    if (endT && st.speed < 1 && now - endT > 1300) st.speed = 1;
    hud();
    frameMs[frameN++ % FRAME_RING] = performance.now() - f0;
  };
  raf = win.requestAnimationFrame(frame);

  // ---------- the end ----------
  const startEnd = () => {
    endT = o.deps.now();
    phase = 'ending';
    for (const tl of st.tele) tl.s = null;
    const w = core.winner;
    if (core.reason === 'ko' && w !== null) {
      st.ko = w === 0 ? 1 : 0; st.speed = 0.3;
      const c = scene.chest(st.ko);
      scene.bigFlash(c.x, c.y, 0xffffff); scene.shake(500, 0.014); scene.burst(c.x, c.y, 24, 0xffd166, 1.4); scene.pulse(c.x, c.y, 0xffffff, 4, 0.6);
      callout('K.O.', '', true, 1600); sfx('guardianKill');
    } else callout(w === null ? 'DRAW' : 'TIME!', '', false, 1200);
    win.setTimeout(() => void finish(), 1500);
  };
  const finish = async () => {
    if (closed) return;
    const a = core.sides[0], b = core.sides[1];
    let end: DuelEnd;
    if (o.kind === 'live') {
      const r = link!.view.result;
      end = { winner: r?.winner ?? null, reason: r?.reason ?? 'time', stake, ratingDelta: r?.rating.me ?? 0 };
    } else if (o.kind === 'ghost') {
      const r = await call<{ duel: DuelView }>(o.deps, 'POST', `/__pvp/duel/${v0!.id}/result`, { myHp: a.hp, theirHp: b.hp, dealt: a.dealt, taken: a.taken, ms: Math.min(DUEL.ms, core.t) });
      const res = r.ok ? r.data.duel.result : null;
      end = { winner: res?.winner ?? (core.winner === 0 ? 'me' : core.winner === 1 ? 'them' : null), reason: res?.reason ?? core.reason, stake, ratingDelta: res?.rating.me ?? 0 };
      if (end.winner !== 'them') win.setTimeout(() => bubble(1, 'GG'), 400);
    } else {
      const score = trialScore(core);
      end = { winner: core.winner === 0 ? 'me' : core.winner === 1 ? 'them' : null, reason: core.reason, stake, ratingDelta: 0, score, rank: null };
      if (trial!.ranked) {
        const r = await call<{ rank: number | null }>(o.deps, 'POST', '/__pvp/trial', { score, dealt: Math.round(a.dealt), ms: core.t, ko: core.winner === 0 && core.reason === 'ko', inputs: encodeInputs(core.recorded) });
        end.rank = r.ok ? r.data.rank : null;
      }
    }
    result = end;
    phase = 'result';
    o.onEnd(end);
    showResult(end);
  };
  const showResult = (e: DuelEnd) => {
    if (closed) return;
    const a = core.sides[0];
    const wrap = E('div', 'duel-result'), card = E('div', `duel-card ${e.winner === 'me' ? 'win' : e.winner === 'them' ? 'loss' : ''}`, PVP_TID.result);
    const title = o.kind === 'trial' ? (e.reason === 'ko' && e.winner === 'me' ? 'WARDEN DOWN' : 'TRIAL DONE') : e.reason === 'cancelled' ? 'CANCELLED' : e.winner === 'me' ? 'VICTORY' : e.winner === 'them' ? 'DEFEAT' : 'DRAW';
    card.append(E('h3', '', PVP_TID.resultTitle, title));
    const why = e.reason === 'ko' ? 'K.O.' : e.reason === 'time' ? 'On time: more HP left wins' : e.reason === 'forfeit' ? 'Forfeit' : e.reason === 'abandon' ? 'Left the fight' : e.reason === 'cancelled' ? `${them.name} did not join in time` : e.reason === 'void' ? 'Nobody was left to finish it' : e.reason;
    card.append(E('small', '', undefined, `${o.kind === 'trial' ? trial!.info.day : `vs ${v0?.them.ghost ? 'the ghost of ' : ''}${them.name}`} · ${why}`));
    const pot = E('div', `duel-pot ${e.winner === 'me' ? 'win' : e.winner === 'them' ? 'loss' : ''}`, PVP_TID.resultStake), flip = E('div', 'pot-flip');
    if (o.kind === 'trial') {
      flip.append(E('b', '', undefined, `${o.fmt(e.score ?? 0)} points`), E('small', '', undefined, trial!.ranked ? (e.rank ? `#${e.rank} on today’s board` : 'Saved to today’s board') : pacer ? `${trial!.ghost!.name}: ${o.fmt(trial!.ghost!.score)}` : 'Practice run'));
    } else if (stake.kind === 'glory' || e.reason === 'cancelled') flip.append(E('b', '', undefined, 'Glory'), E('small', '', undefined, e.reason === 'cancelled' ? 'Nothing was wagered.' : 'Fought for bragging rights.'));
    else if (e.winner === 'me') flip.append(E('b', '', undefined, `+${stakeText(stake, o.fmt)}`), E('small', '', undefined, `You keep your ${stakeText(stake, o.fmt)} and win theirs. It lands in your save now.`));
    else if (e.winner === 'them') flip.append(E('b', '', undefined, `−${stakeText(stake, o.fmt)}`), E('small', '', undefined, `${them.name} takes the pot. It comes out of your save.`));
    else flip.append(E('b', '', undefined, 'Refunded'), E('small', '', undefined, `Both keep their ${stakeText(stake, o.fmt)}.`));
    pot.append(flip);
    if (e.winner === 'me' && stake.kind !== 'glory') { const coins = E('div', 'duel-coins'); for (let i = 0; i < 14; i++) { const c = E('i', ''); const ang = (i / 14) * 6.283; c.style.setProperty('--dx', `${Math.cos(ang) * 120}px`); c.style.setProperty('--dy', `${Math.sin(ang) * 70}px`); c.style.animationDelay = `${0.6 + i * 0.02}s`; coins.append(c); } pot.append(coins); }
    card.append(pot);
    const stat = (label: string, val: string) => { const s = E('span', ''); s.append(E('b', '', undefined, val), document.createTextNode(label)); return s; };
    const stats = E('div', 'duel-stats');
    stats.append(stat('dealt', o.fmt(Math.round(a.dealt))), stat('parries', String(a.perfect)), o.kind === 'trial' ? stat('blocks', String(a.good)) : stat('rating', `${e.ratingDelta > 0 ? '+' : e.ratingDelta < 0 ? '−' : '±'}${Math.abs(e.ratingDelta)}`));
    card.append(stats);
    stats.childNodes.forEach((n, i) => (n as HTMLElement).style.setProperty('--i', String(i))); // rewards drop in at a 90 ms stagger
    if (o.kind !== 'trial' && o.rating !== undefined && e.reason !== 'cancelled') {
      const before = o.rating, after = before + e.ratingDelta, elo = E('div', `duel-elo ${e.ratingDelta > 0 ? 'up' : e.ratingDelta < 0 ? 'down' : ''}`, 'duel-result-elo');
      const num = E('b', '', undefined, String(before)), d = E('small', '', undefined, `${e.ratingDelta > 0 ? '\u25b2' : e.ratingDelta < 0 ? '\u25bc' : '\u00b1'}${Math.abs(e.ratingDelta)}`);
      elo.append(E('span', '', undefined, 'Rating'), num, d);
      card.insertBefore(elo, stats);
      const t0 = performance.now(), still = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const step = () => { const k = still ? 1 : Math.min(1, (performance.now() - t0 - 250) / 700); num.textContent = String(Math.round(before + (after - before) * Math.max(0, k))); if (k < 1 && num.isConnected) win.requestAnimationFrame(step); };
      win.requestAnimationFrame(step);
      const ti = (r: number) => PVP_SEASON_TIERS.findIndex((x) => x.id === tierOfRating(r));
      if (ti(after) > ti(before)) { // Rank-Up: a new tier on the ladder (its frame is kept at the season's end)
        const tier = PVP_SEASON_TIERS[ti(after)], up = E('div', 'duel-rankup', 'duel-rankup'), badge = E('span', 'dru-badge');
        setFrame(badge, tier.id);
        up.append(badge, E('b', '', undefined, `${tier.name} reached`), E('small', '', undefined, 'Hold it to the season\u2019s end to keep its frame.'));
        card.insertBefore(up, stats);
      }
    }
    const acts = E('div', 'pvp-acts');
    const em = E('button', 'pvp-btn', undefined, 'Emote'); em.type = 'button'; em.addEventListener('click', toggleMenu);
    const done = E('button', 'pvp-btn primary', PVP_TID.resultClose, 'Done'); done.type = 'button'; done.addEventListener('click', close);
    acts.append(em, done); card.append(acts);
    wrap.append(card); root.append(wrap);
    if (e.winner === 'me') sfx('guardianKill'); else sfx('kill', 0.6);
    done.focus({ preventScroll: true });
  };
  /** Leave: after the fight it just closes; mid-fight a second tap within 2 s forfeits (the host calls it after 10 s of silence). */
  const leaveB = E('button', 'pvp-x small', undefined, '×'); leaveB.type = 'button'; leaveB.setAttribute('aria-label', 'Leave the duel');
  leaveB.style.pointerEvents = 'auto'; leaveB.style.marginTop = '2px';
  leaveB.addEventListener('click', () => {
    if (phase === 'result' || phase === 'waiting') return close();
    if (o.deps.now() - leaveArmed < 2000) return close();
    leaveArmed = o.deps.now(); number('Tap × again to leave (you forfeit)', W() / 2, scene.H * 0.3, 'word whiff');
  });
  mid.append(leaveB);

  function close(): void {
    if (closed) return;
    closed = true; phase = 'closed';
    win.cancelAnimationFrame(raf);
    win.removeEventListener('keydown', onKey);
    ro.disconnect();
    try { game.destroy(true); } catch {} // frees the WebGL context (Safari keeps only a few alive)
    try { audio.destroy(); } catch {}
    root.classList.add('out');
    win.setTimeout(() => root.remove(), 300);
    o.onClose();
  }

  return {
    close,
    debug: () => {
      const n = Math.min(frameN, FRAME_RING), arr = Array.from(frameMs.subarray(0, n)).sort((x, y) => x - y);
      return { phase, t: st.t, hp: [core.sides[0].hp, core.sides[1].hp], frameP95: arr.length ? arr[Math.floor(arr.length * 0.95)] : 0, frames: frameN, particles: scene.ready ? scene.liveParticles() : 0, guards: guardsLog.slice(-20), result };
    },
  };
}

