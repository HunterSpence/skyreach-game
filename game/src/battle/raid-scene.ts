/**
 * Sky Siege: the 30 s raid fight (a Phaser 4 Scene of its own). World units = CSS px (camera zoom = backing scale), as in
 * scene.ts. Canvas = visuals only; every word and number is the DOM overlay below (D5), transform/opacity only, pooled.
 * The fight model is the caller's AttackSim (app/raid-client.ts): this file reads it, feeds it taps and crew time, and draws.
 *
 * `startRaidAttack(container, opts)`:
 *  - default: creates its OWN Phaser.Game in `container` (full size) and destroys it on `destroy()`, then forces the WebGL
 *    context loss so Safari's context budget is returned at once (not at GC).
 *  - `opts.game`: REUSES a running game (e.g. the battle's): the raid scene is added to it, the game's other scenes sleep and
 *    wake again on exit, and textures that game already holds (`art:<id>`, `bg:<band>:<i>`, `crew-*`, `fx-*`: the same keys
 *    scene.ts uses) are reused, not loaded again. On exit only the textures this scene added are removed. `container` must
 *    then be the element that game's canvas covers. No second WebGL context exists in this mode.
 * Art: Guardian art (guardian-02..12 by tier) with procedural Plating/Frame/Heartstone overlays; `raid-<boss>-<part>` and
 * `raid-<boss>-body` sprites from the manifest replace them when slice-art2 ships them. Everything falls back to paint.
 */
import * as Phaser from 'phaser';
import { fetchManifest } from '../app/assets';
import { formatNumber } from '../core/codec';
import { CLASS_TINT, type AssetManifest, type BandKey, type SpriteAsset } from '../core/assets';
import { BOSS_MOVES, type AttackSim, type BossStrike, type DefenseEvent, type GuardResult, type PartId, type RaidDefense, type TapResult } from '../app/raid-client';
import { assetUrl } from './audio';
import { paintCrew, paintFx, paintGuardian, paintLedge, paintSea, paintShadow, paintSky, type FxKey } from './art';
import { paletteFor, toInt } from './palette';

export interface RaidAlly { displayName: string; classId: string | null; ghost?: boolean }
export interface RaidAttackOpts {
  sim: AttackSim;
  tier: number;
  /** The clock sim.startMs is on (default performance.now). */
  now?: () => number;
  manifest?: Promise<AssetManifest>;
  /** Reuse a running game instead of creating one (see the header). */
  game?: Phaser.Game;
  /** Backing-scale cap (default 3 = native on iPhone); the canvas also stays within 4096 px per side. */
  dprCap?: number;
  /** CSS px the caller's DOM bars cover at the top and bottom (the fight keeps its ring and text clear of them). */
  insets?: () => { top: number; bottom: number };
  reduceMotion?: boolean;
  onTap?: (r: TapResult) => void;
  /** The Colossus strikes back (order 115): its telegraphed moves at the party, GUARD blocks; 0 HP = down. None = no boss attacks. */
  defense?: RaidDefense;
}
export interface RaidAttackHandle {
  remoteHit(h: { displayName: string; classId: string | null; amount: number; crit: boolean; ghost?: boolean }): void;
  setAllies(a: RaidAllyInput[]): void;
  /** GUARD (button / Space / C): blocks the landing in its window, else a whiff. null when down or without a defense. */
  guard(): GuardResult | null;
  /** The fight is over: taps stop; `cleared` plays the Colossus' fall. */
  finish(cleared: boolean): void;
  destroy(): void;
  /** JS ms per frame (Phaser step + render) over the last ~4 s. */
  perf(): { frames: number; jsMean: number; jsP95: number };
  /** Test/debug: the ground line, every unit's feet, the Colossus' box (container-local CSS px). */
  layout(): { ready: boolean; ground: number; feet: { id: string; y: number; visible: boolean }[]; boss: { x0: number; y0: number; x1: number; y1: number }; art: string[]; part: PartId | null };
}
type RaidAllyInput = RaidAlly;

const BOSS_SLUG = ['cinder', 'gale', 'thunder', 'aurora', 'orbit', 'star'];
const TIER_BAND: BandKey[] = ['cloud', 'storm', 'storm', 'aurora', 'orbit', 'star'];
const TIER_BAND_INDEX = [1, 2, 2, 3, 4, 5];
const PART_COL: Record<PartId, number> = { plating: 0x9fd0ff, frame: 0xffb35c, heartstone: 0x7ffff0 };
const PART_LABEL: Record<PartId, string> = { plating: 'PLATING BROKEN', frame: 'FRAME SHATTERED', heartstone: 'HEARTSTONE BURST' };
const ADD = Phaser.BlendModes.ADD;
const MAX_P = 110, MAX_FLOAT = 10, MAX_ALLIES = 3;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const tintOf = (cls: string | null): string => (cls && (CLASS_TINT as Record<string, string>)[`climber-${cls}`]) || '#8ff5e6';

// ---------- our procedural part art ----------
const mk = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d') as CanvasRenderingContext2D];
};
function plate(g: CanvasRenderingContext2D, pts: number[][], light: string, dark: string): void {
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const gr = g.createLinearGradient(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  gr.addColorStop(0, light); gr.addColorStop(0.55, dark); gr.addColorStop(1, '#1a2236');
  g.fillStyle = gr; g.fill(); g.lineWidth = 5; g.strokeStyle = 'rgba(12,16,30,0.95)'; g.stroke(); g.lineWidth = 1.5; g.strokeStyle = 'rgba(200,222,255,0.55)'; g.stroke();
  for (const [x, y] of pts) { const cx = x + (xs.reduce((a, b) => a + b) / xs.length - x) * 0.18, cy = y + (ys.reduce((a, b) => a + b) / ys.length - y) * 0.18; g.fillStyle = '#c8d8f0'; g.beginPath(); g.arc(cx, cy, 3.2, 0, Math.PI * 2); g.fill(); g.fillStyle = '#1e2840'; g.beginPath(); g.arc(cx + 0.8, cy + 0.8, 1.4, 0, Math.PI * 2); g.fill(); }
}
export function paintPlating(): HTMLCanvasElement {
  const [c, g] = mk(256, 256);
  const L = '#b4c8e2', D = '#465b7c';
  plate(g, [[40, 54], [118, 40], [122, 120], [56, 140], [30, 100]], L, D); // shoulders and chest plates, our own shapes
  plate(g, [[216, 54], [138, 40], [134, 120], [200, 140], [226, 100]], L, D);
  plate(g, [[82, 132], [128, 120], [174, 132], [168, 196], [128, 222], [88, 196]], L, D);
  plate(g, [[18, 150], [52, 146], [60, 214], [26, 222]], L, D);
  plate(g, [[238, 150], [204, 146], [196, 214], [230, 222]], L, D);
  return c;
}
export function paintFrame(): HTMLCanvasElement {
  const [c, g] = mk(256, 256);
  const beam = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    g.lineCap = 'round';
    g.strokeStyle = '#2a1a10'; g.lineWidth = w + 6; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    const gr = g.createLinearGradient(x0, y0 - w, x1, y1 + w); gr.addColorStop(0, '#ffcf8a'); gr.addColorStop(0.5, '#b4682c'); gr.addColorStop(1, '#5a3218');
    g.strokeStyle = gr; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    for (let t = 0.15; t < 1; t += 0.23) { g.fillStyle = '#ffe6b8'; g.beginPath(); g.arc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 3, 0, Math.PI * 2); g.fill(); }
  };
  beam(128, 26, 128, 234, 16); beam(44, 70, 212, 70, 14); beam(60, 70, 196, 214, 11); beam(196, 70, 60, 214, 11); beam(70, 160, 186, 160, 12);
  return c;
}
export function paintHeart(): HTMLCanvasElement {
  const [c, g] = mk(128, 128);
  const glow = g.createRadialGradient(64, 64, 4, 64, 64, 62); glow.addColorStop(0, 'rgba(200,255,250,0.9)'); glow.addColorStop(0.4, 'rgba(90,240,230,0.35)'); glow.addColorStop(1, 'rgba(40,120,200,0)');
  g.fillStyle = glow; g.fillRect(0, 0, 128, 128);
  const facets: [number[][], string][] = [
    [[[64, 18], [92, 52], [64, 64]], '#e8fffd'], [[[64, 18], [36, 52], [64, 64]], '#9ef5ee'], [[[36, 52], [64, 64], [64, 110]], '#3bc8d8'],
    [[[92, 52], [64, 64], [64, 110]], '#1d8fb8'],
  ];
  for (const [pts, col] of facets) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fillStyle = col; g.fill(); g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5; g.stroke(); }
  return c;
}

// ---------- DOM overlay (all text) ----------
const STYLE_ID = 'raid-scene-style';
const CSS = `
.rs-ui{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2;font-family:ui-rounded,"SF Pro Rounded","Avenir Next",system-ui,-apple-system,"Segoe UI",sans-serif;font-weight:800;-webkit-user-select:none;user-select:none}
.rs-f{position:absolute;left:0;top:0;white-space:nowrap;line-height:1;opacity:0;will-change:transform,opacity;color:#fff;font-size:20px;font-variant-numeric:tabular-nums;-webkit-text-stroke:4px rgba(8,10,26,.9);paint-order:stroke fill;text-shadow:0 2px 0 rgba(0,0,0,.35)}
.rs-f[data-k="crit"]{font-size:28px;color:#ffd24a}.rs-f[data-k="crew"]{font-size:15px;color:#bfe3ff}.rs-f[data-k="ally"]{font-size:16px}
.rs-tag{position:absolute;left:0;top:0;padding:2px 7px 3px;border-radius:9px;font-size:12px;font-weight:700;letter-spacing:.2px;color:#fff;background:rgba(10,14,34,.78);border:1px solid rgba(255,255,255,.22);white-space:nowrap;will-change:transform;transition:opacity .3s}
.rs-tag i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;vertical-align:1px}
.rs-tag[data-ghost]{opacity:.7;font-style:italic}
.rs-combo{position:absolute;left:0;top:0;padding:3px 8px;border-radius:10px;font-size:14px;color:#1a1405;background:linear-gradient(180deg,#ffe58a,#ffb03a);opacity:0;will-change:transform,opacity}
.rs-time{position:absolute;left:0;top:0;width:52px;height:52px;display:grid;place-items:center;font-size:19px;color:#fff;font-variant-numeric:tabular-nums;-webkit-text-stroke:3px rgba(8,10,26,.85);paint-order:stroke fill}
.rs-f[data-k="word"]{font-size:22px;letter-spacing:.06em;color:#9ff3ff}.rs-f[data-k="hurt"]{font-size:26px;color:#ff6a5a}
.rs-banner[data-k="boss"]{color:#ffd2c8;background:linear-gradient(180deg,rgba(110,18,18,.95),rgba(40,6,10,.92));border-color:rgba(255,120,100,.6)}
.rs-banner{position:absolute;left:50%;top:0;padding:8px 16px;border-radius:14px;font-size:18px;letter-spacing:.12em;color:#fff;background:linear-gradient(180deg,rgba(24,30,66,.95),rgba(10,12,30,.92));border:1px solid rgba(255,255,255,.25);opacity:0;will-change:transform,opacity;white-space:nowrap}
`;
interface Floater { el: HTMLElement; on: boolean; t: number; life: number; x: number; y: number; dx: number; dy: number; s: number }
interface Part { kind: 'spark' | 'shard' | 'glow'; img: Phaser.GameObjects.Image; on: boolean; vx: number; vy: number; g: number; age: number; life: number; s0: number; s1: number; spin: number }
interface Unit { id: string; spr: Phaser.GameObjects.Sprite; shadow: Phaser.GameObjects.Image; fx: number; scale: number; lunge: number; dir: number; next: number; period: number; frames: boolean; tag: HTMLElement | null; ally: RaidAlly | null; base: number }

class RaidScene extends Phaser.Scene {
  ready = false;
  W = 402; H = 800; k = 1; ground = 600; zoom = 1;
  private created = new Set<string>();
  private manifest: AssetManifest | null = null;
  readonly art = new Set<string>();
  // boss
  private body!: Phaser.GameObjects.Sprite; private bodyShadow!: Phaser.GameObjects.Image; private halo!: Phaser.GameObjects.Image;
  private ov: Record<PartId, Phaser.GameObjects.Image> = {} as Record<PartId, Phaser.GameObjects.Image>;
  private heartGlow!: Phaser.GameObjects.Image; private crack!: Phaser.GameObjects.Image; private focus!: Phaser.GameObjects.Image;
  private bx = 0; private bSize = 300; private heartScale = 1; private bodyScale = 1; private squash = 0; private broken = new Set<PartId>(); private lastPart: PartId | null = null;
  private fall = -1; // >= 0 once the Colossus falls
  // units
  private units: Unit[] = []; private allies: Unit[] = [];
  // fx
  private pool: Part[] = []; private head = 0; private ring!: Phaser.GameObjects.Graphics; private ringAng = -1; private flash!: Phaser.GameObjects.Image; private flashT = 0;
  private tapSum = 0; private tapShown = 0; private lane = 0; private allyShown = new Map<string, number>();
  private shake = 0; private crewAcc = 0; private crewT = 0; private over = false;
  // boss moves (order 115): the ground telegraph, the rear-up, the down state
  private tele!: Phaser.GameObjects.Graphics; private teleOn = false; private teleFor: BossStrike | null = null; private rear = 0; private down = false;
  private bossY: number[] = []; private hurtT = 0;
  // bg
  private sky!: Phaser.GameObjects.Image; private far!: Phaser.GameObjects.Image; private near!: Phaser.GameObjects.Image; private ledge!: Phaser.GameObjects.TileSprite; private sea!: Phaser.GameObjects.TileSprite; private nearGround: number | null = null;
  // DOM
  ui!: HTMLElement; private fl: Floater[] = []; private combo!: HTMLElement; private comboT = 0; private comboShown = 0; private timeEl!: HTMLElement; private timeShown = -1;
  private banner!: HTMLElement; private bannerT = -1;
  // perf
  private js = new Float32Array(240); private jsN = 0; private stepT = 0;

  constructor(private o: RaidAttackOpts & { container: HTMLElement }) { super({ key: 'raid' }); }

  private tex(key: string, make: () => HTMLCanvasElement): string {
    if (!this.textures.exists(key)) { this.textures.addCanvas(key, make()); this.created.add(key); }
    return key;
  }
  private fxKey(k: FxKey): string { return this.tex(`fx-${k}`, () => paintFx(k)); }
  private spriteOf(id: string): SpriteAsset | undefined { return (this.manifest?.sprites as Record<string, SpriteAsset> | undefined)?.[id]; }
  private load1(id: string): void { // shared keys with scene.ts: in reuse mode a texture the battle already holds is used as is
    const key = `art:${id}`, a = this.spriteOf(id);
    if (!a || this.textures.exists(key)) { if (a && this.textures.exists(key)) this.art.add(id); return; }
    if (a.frames) this.load.spritesheet(key, assetUrl(a.file), { frameWidth: a.w, frameHeight: a.h }); else this.load.image(key, assetUrl(a.file));
    this.created.add(key);
  }

  create(): void {
    const o = this.o, tier = clamp(o.tier, 1, 6), pal = paletteFor(TIER_BAND_INDEX[tier - 1]);
    const doc = o.container.ownerDocument;
    if (!doc.getElementById(STYLE_ID)) { const st = doc.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; doc.head.append(st); }
    this.ui = doc.createElement('div'); this.ui.className = 'rs-ui'; this.ui.setAttribute('data-testid', 'raid-fight-ui');
    for (let i = 0; i < MAX_FLOAT; i++) { const el = doc.createElement('div'); el.className = 'rs-f'; this.ui.append(el); this.fl.push({ el, on: false, t: 0, life: 1, x: 0, y: 0, dx: 0, dy: 0, s: 1 }); }
    this.combo = doc.createElement('div'); this.combo.className = 'rs-combo'; this.combo.setAttribute('data-testid', 'raid-combo');
    this.timeEl = doc.createElement('div'); this.timeEl.className = 'rs-time'; this.timeEl.setAttribute('data-testid', 'raid-time');
    this.banner = doc.createElement('div'); this.banner.className = 'rs-banner'; this.banner.setAttribute('data-testid', 'raid-banner');
    this.ui.append(this.combo, this.timeEl, this.banner);
    o.container.append(this.ui);

    for (const k of ['glow', 'spark', 'shard0', 'shard1', 'shard2', 'slash', 'crackG1', 'bolt'] as FxKey[]) this.fxKey(k);
    this.tex('fx-shadow', paintShadow);
    this.tex(`raid-sky-${tier}`, () => paintSky(pal));
    this.tex(`raid-ledge-${tier}`, () => paintLedge(pal, 31 + tier));
    this.tex(`raid-sea-${tier}`, () => paintSea(pal, 41 + tier));
    this.tex('raid-plating', paintPlating); this.tex('raid-frame', paintFrame); this.tex('raid-heart', paintHeart);
    const slot = (tier * 2 - 1) % 12; // guardian-02, 04, … 12: the big twin-core designs
    this.tex(`raid-grd-${slot}`, () => paintGuardian(pal, slot, 77 + slot).canvas);
    this.tex('crew-crew1', () => paintCrew('crew1')); this.tex('crew-crew2', () => paintCrew('crew2'));
    const cls = o.sim.stats.classId;
    this.tex(`crew-climber-${cls}`, () => paintCrew('climber', tintOf(cls)));

    const cam = this.cameras.main;
    cam.setBackgroundColor('#0a1020');
    this.sky = this.add.image(0, 0, `raid-sky-${tier}`).setOrigin(0, 0).setDepth(-10);
    this.far = this.add.image(0, 0, `raid-sky-${tier}`).setOrigin(0.5, 0).setDepth(-9).setVisible(false);
    this.near = this.add.image(0, 0, `raid-sky-${tier}`).setOrigin(0.5, 0).setDepth(-8).setVisible(false);
    this.sea = this.add.tileSprite(0, 0, 8, 8, `raid-sea-${tier}`).setOrigin(0, 0).setDepth(-7.5).setTileScale(0.5, 0.5);
    this.ledge = this.add.tileSprite(0, 0, 8, 8, `raid-ledge-${tier}`).setOrigin(0, 0).setDepth(-7).setTileScale(0.5, 0.5);
    this.halo = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(0).setTint(0x6fb8ff).setAlpha(0.35);
    this.bodyShadow = this.add.image(0, 0, 'fx-shadow').setDepth(0.5).setTint(0x000000).setAlpha(0.55);
    this.body = this.add.sprite(0, 0, `raid-grd-${slot}`).setOrigin(0.5, 0.95).setDepth(1);
    this.ov.frame = this.add.image(0, 0, 'raid-frame').setDepth(1.2);
    this.heartGlow = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(1.3).setTint(0x7ffff0);
    this.ov.heartstone = this.add.image(0, 0, 'raid-heart').setDepth(1.35);
    this.ov.plating = this.add.image(0, 0, 'raid-plating').setDepth(1.4);
    this.crack = this.add.image(0, 0, 'fx-crackG1').setDepth(1.45).setAlpha(0);
    this.focus = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(1.5).setAlpha(0);
    this.flash = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(9).setVisible(false);
    this.ring = this.add.graphics().setDepth(8);
    this.tele = this.add.graphics().setDepth(4);
    // my climber + two crew; allies are added by setAllies
    const mine: [string, string, number, number][] = [['me', `crew-climber-${cls}`, 0.3, 1], ['crew1', 'crew-crew1', 0.11, 0.9], ['crew2', 'crew-crew2', 0.2, 0.9]];
    for (const [id, key, fx, s] of mine) this.units.push(this.unit(id, key, fx, s, id === 'me' ? 6 : 5));
    for (let i = 0; i < MAX_P; i++) this.pool.push({ kind: 'spark', img: this.add.image(0, 0, 'fx-spark').setVisible(false).setDepth(7), on: false, vx: 0, vy: 0, g: 0, age: 0, life: 1, s0: 1, s1: 1, spin: 0 });

    this.load.on('filecomplete', (key: string) => this.onLoaded(key));
    this.load.on('loaderror', () => undefined); // a missing file keeps its painted fallback
    this.game.events.on(Phaser.Core.Events.PRE_STEP, this.onPre, this);
    this.game.events.on(Phaser.Core.Events.POST_RENDER, this.onPost, this);
    this.relayout();
    this.ready = true;
    void (o.manifest ?? fetchManifest()).then((m) => this.setManifest(m)).catch(() => undefined);
  }
  private unit(id: string, key: string, fx: number, scale: number, depth: number): Unit {
    const spr = this.add.sprite(0, 0, key).setOrigin(0.5, 0.97).setDepth(depth);
    const shadow = this.add.image(0, 0, 'fx-shadow').setDepth(depth - 0.1).setTint(0x000000).setAlpha(0.45);
    return { id, spr, shadow, fx, scale, lunge: 0, dir: 1, next: rnd(0.3, 1.1), period: rnd(0.9, 1.3), frames: false, tag: null, ally: null, base: 0.5 };
  }
  private setManifest(m: AssetManifest): void {
    if (!this.sys?.isActive()) return;
    this.manifest = m;
    const tier = clamp(this.o.tier, 1, 6), boss = BOSS_SLUG[tier - 1];
    const ids = [`guardian-${String(tier * 2).padStart(2, '0')}`, `raid-${boss}-body`, `raid-${boss}-plating`, `raid-${boss}-frame`, `raid-${boss}-heartstone`,
      `climber-${this.o.sim.stats.classId}`, 'crew1', 'crew2', ...this.allies.map((a) => `climber-${a.ally?.classId}`)];
    for (const id of ids) this.load1(id);
    const bg = m.backgrounds[TIER_BAND[tier - 1]];
    if (bg) [0, bg.layers.length - 1].forEach((i) => { const key = `bg:${TIER_BAND[tier - 1]}:${i}`; if (!this.textures.exists(key)) { this.load.image(key, assetUrl(bg.layers[i].file)); this.created.add(key); } });
    if (this.load.list.size > 0 && !this.load.isLoading()) this.load.start();
    this.applyArt();
  }
  private onLoaded(key: string): void { if (key.startsWith('art:')) this.art.add(key.slice(4)); this.applyArt(); }
  /** Swap painted placeholders for loaded art (idempotent; runs on every load and on reuse). */
  private applyArt(): void {
    const tier = clamp(this.o.tier, 1, 6), boss = BOSS_SLUG[tier - 1], m = this.manifest;
    const has = (id: string) => this.textures.exists(`art:${id}`) && !!this.spriteOf(id);
    const bodyId = has(`raid-${boss}-body`) ? `raid-${boss}-body` : has(`guardian-${String(tier * 2).padStart(2, '0')}`) ? `guardian-${String(tier * 2).padStart(2, '0')}` : null;
    if (bodyId && this.body.texture.key !== `art:${bodyId}`) { const a = this.spriteOf(bodyId)!; this.body.setTexture(`art:${bodyId}`).setOrigin(a.anchor[0], a.anchor[1]); if (a.frames) this.body.setFrame(0); }
    for (const p of ['plating', 'frame', 'heartstone'] as PartId[]) if (has(`raid-${boss}-${p}`) && this.ov[p].texture.key !== `art:raid-${boss}-${p}`) this.ov[p].setTexture(`art:raid-${boss}-${p}`);
    for (const u of [...this.units, ...this.allies]) {
      const id = u.id === 'me' ? `climber-${this.o.sim.stats.classId}` : u.ally ? `climber-${u.ally.classId}` : u.id;
      if (has(id) && u.spr.texture.key !== `art:${id}`) { const a = this.spriteOf(id)!; u.spr.setTexture(`art:${id}`).setOrigin(a.anchor[0], a.anchor[1]); u.base = a.scale; u.frames = !!a.frames && this.textures.get(`art:${id}`).frameTotal > 2; if (u.frames) u.spr.setFrame(0); }
    }
    const band = TIER_BAND[tier - 1], bg = m?.backgrounds[band];
    if (bg && this.textures.exists(`bg:${band}:0`) && this.textures.exists(`bg:${band}:${bg.layers.length - 1}`)) {
      const n = bg.layers[bg.layers.length - 1];
      this.far.setTexture(`bg:${band}:0`).setVisible(true);
      this.near.setTexture(`bg:${band}:${bg.layers.length - 1}`).setVisible(true);
      this.near.setCrop(0, 2, this.near.frame.realWidth, this.near.frame.realHeight - 2); // QA N11: its top texel row sampled the opaque bottom (a line across the sky)
      this.nearGround = typeof n.groundY === 'number' ? n.groundY : null;
      this.ledge.setVisible(this.nearGround === null || !this.solidNear(`bg:${band}:${bg.layers.length - 1}`, this.nearGround));
      this.sea.setVisible(this.ledge.visible);
    }
    this.relayout();
  }

  /** Is the near art opaque along its groundY (a walkway), or decoration only (storm's rods)? Same test as scene.ts. */
  private solidNear(key: string, g0: number): boolean {
    try {
      const c = document.createElement('canvas'); c.width = 64; c.height = 32;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g) return true;
      g.drawImage(this.textures.get(key).getSourceImage() as CanvasImageSource, 0, 0, 64, 32);
      const d = g.getImageData(0, Math.min(28, Math.round(g0 * 32) + 1), 64, 4).data;
      let op = 0;
      for (let j = 3; j < d.length; j += 4) if (d[j] > 128) op++;
      return op / (d.length / 4) > 0.6;
    } catch { return true; }
  }

  // ---------- layout ----------
  relayout(): void {
    const c = this.o.container, W = (this.W = Math.max(1, c.clientWidth)), H = (this.H = Math.max(1, c.clientHeight));
    const cam = this.cameras.main;
    this.zoom = this.scale.width / W;
    cam.setSize(this.scale.width, this.scale.height); cam.setZoom(this.zoom); cam.centerOn(W / 2, H / 2);
    const ins = this.o.insets?.() ?? { top: 96, bottom: 120 };
    // QA N11: the party reads at a fifth of the height (was H / 874 capped at 1.15: ~100 px figures on 1080, a speck by the Colossus)
    this.k = clamp(Math.min(0.2 * H, 0.3 * W) / 88, 0.8, 3);
    const ground = (this.ground = Math.round(H - Math.max(ins.bottom + 8, H * 0.13)));
    this.sky.setDisplaySize(W, H);
    if (this.far.visible) { const s = Math.max(W / this.far.width, H / this.far.height); this.far.setScale(s).setPosition(W / 2, 0); }
    if (this.near.visible) {
      const g = this.nearGround ?? 0.5, s = Math.max(W / this.near.width, (H - ground + 4) / (this.near.height * (1 - g)));
      this.near.setScale(s).setPosition(W / 2, ground - g * this.near.height * s);
    }
    this.ledge.setSize(W, 40).setPosition(0, ground - 3); // one tile: its top surface (y 6 of 80 at 0.5) = the ground line
    const seaH = Math.max(1, H - ground - 20); // below the walkway, one tile tall (never a vertical repeat)
    this.sea.setVisible(this.ledge.visible).setSize(W, seaH).setPosition(0, ground + 20).setTileScale(0.5, seaH / 170);
    // the Colossus: big, feet on the ground, right of centre
    const size = (this.bSize = clamp(Math.min((ground - ins.top - 24) * 0.92, W * 0.9), 200, 560));
    this.bx = W * 0.68;
    const tw = this.body.frame.realHeight || 448;
    this.bodyScale = size / tw;
    this.body.setPosition(this.bx, ground).setScale(this.bodyScale);
    this.bodyShadow.setPosition(this.bx, ground).setDisplaySize(size * 0.8, size * 0.12);
    this.halo.setPosition(this.bx, ground - size * 0.5).setDisplaySize(size * 1.5, size * 1.5);
    const cy = ground - size * 0.52, ow = size * 0.5;
    this.ov.plating.setPosition(this.bx, cy).setDisplaySize(ow, ow).setAlpha(0.94);
    this.ov.frame.setPosition(this.bx, cy).setDisplaySize(ow * 1.08, ow * 1.08);
    this.ov.heartstone.setPosition(this.bx, cy - size * 0.02);
    this.heartScale = (size * 0.2) / (this.ov.heartstone.frame.realWidth || 128);
    this.heartGlow.setPosition(this.bx, cy).setDisplaySize(size * 0.6, size * 0.6);
    this.crack.setPosition(this.bx, cy).setDisplaySize(ow, ow);
    this.focus.setPosition(this.bx, cy).setDisplaySize(ow * 1.4, ow * 1.4);
    this.bossY = this.bossParts().map((o) => o.y);
    // units: feet on the ground line
    for (const u of [...this.units, ...this.allies]) this.place(u);
    this.timeEl.style.transform = `translate3d(${14}px,${Math.round(ins.top + 12)}px,0)`;
    this.ringAng = -1;
  }
  private place(u: Unit): void {
    const s = u.base * this.k * 1.1 * u.scale;
    u.spr.setScale(s).setPosition(this.W * u.fx + u.lunge, this.ground);
    u.shadow.setPosition(this.W * u.fx, this.ground).setDisplaySize(70 * this.k * u.scale, 12 * this.k);
    if (u.tag) u.tag.style.transform = `translate3d(${Math.round(this.W * u.fx - u.tag.offsetWidth / 2)}px,${Math.round(this.ground - u.spr.displayHeight - 22)}px,0)`;
  }

  // ---------- allies ----------
  setAllies(list: RaidAlly[]): void {
    const want = list.slice(0, MAX_ALLIES), slots = [0.42, 0.53, 0.035];
    for (const u of [...this.allies]) if (!want.some((a) => a.displayName === u.ally!.displayName)) this.dropAlly(u);
    for (const a of want) {
      const u = this.allies.find((x) => x.ally!.displayName === a.displayName);
      if (u) { if (!!u.ally!.ghost !== !!a.ghost) { u.ally = a; this.tagText(u); } continue; }
      const free = slots.find((f) => !this.allies.some((x) => x.fx === f));
      if (free === undefined) continue;
      const key = this.tex(`crew-climber-${a.classId}`, () => paintCrew('climber', tintOf(a.classId)));
      const nu = this.unit(`ally:${a.displayName}`, key, free, 0.95, free < 0.1 ? 4.5 : 5.5);
      nu.ally = a;
      const tag = this.ui.ownerDocument.createElement('div'); tag.className = 'rs-tag'; tag.setAttribute('data-testid', 'raid-ally');
      nu.tag = tag; this.ui.append(tag); this.tagText(nu);
      if (a.ghost) nu.spr.setAlpha(0.6);
      this.allies.push(nu);
      if (this.manifest) { this.load1(`climber-${a.classId}`); if (!this.load.isLoading() && this.load.list.size) this.load.start(); }
      this.applyArt();
      this.place(nu);
    }
  }
  private tagText(u: Unit): void {
    const a = u.ally!, tag = u.tag!;
    tag.textContent = '';
    const dot = tag.ownerDocument.createElement('i'); dot.style.background = tintOf(a.classId);
    tag.append(dot, a.ghost ? `${a.displayName} · echo` : a.displayName);
    if (a.ghost) tag.setAttribute('data-ghost', ''); else tag.removeAttribute('data-ghost');
    tag.setAttribute('data-name', a.displayName);
    u.spr.setAlpha(a.ghost ? 0.6 : 1);
  }
  private dropAlly(u: Unit): void {
    u.spr.destroy(); u.shadow.destroy(); u.tag?.remove();
    this.allies.splice(this.allies.indexOf(u), 1);
  }

  // ---------- hits ----------
  private hitPoint(x?: number, y?: number): [number, number] {
    const s = this.bSize, cy = this.ground - s * 0.52;
    if (x !== undefined && y !== undefined && Math.abs(x - this.bx) < s * 0.42 && y > this.ground - s * 0.95 && y < this.ground - s * 0.08) return [x, y];
    return [this.bx + rnd(-0.22, 0.22) * s, cy + rnd(-0.22, 0.22) * s];
  }
  private bossParts(): Phaser.GameObjects.Components.Transform[] { return [this.body, this.halo, this.ov.plating, this.ov.frame, this.ov.heartstone, this.heartGlow, this.crack, this.focus]; }
  private partyX(): number { return this.W * 0.2; }
  guard(): GuardResult | null {
    const d = this.o.defense;
    if (!d || this.over || !this.ready) return null;
    const r = d.guard((this.o.now ? this.o.now() : performance.now()) - this.o.sim.startMs);
    if (!r) return null;
    const x = this.partyX() + this.W * 0.1, y = this.ground - 60 * this.k;
    if (r.tier === 'perfect') { this.burst(x, y, 16, 0x9ff3ff, 1.4); this.word(x, y - 30, 'PERFECT BLOCK'); }
    else if (r.tier === 'good') { this.burst(x, y, 8, 0xc8ffb0, 1); this.word(x, y - 30, 'BLOCK', '#c8ffb0'); }
    else this.word(x, y - 30, r.tier === 'locked' ? 'OFF-BALANCE' : 'WHIFF', '#b8c0d8');
    return r.tier;
  }
  /** A landing: blocked = a shield burst (and GOOD's small hit); open = the full hit, red flash, a heavy shake for the GIANT SLAM. */
  private onLand(e: DefenseEvent): void {
    if (e.k === 'down') {
      this.down = true;
      for (const u of this.units) { u.spr.setTint(0x59606e).setAlpha(0.55); u.lunge = 0; if (u.frames) u.spr.setFrame(0); }
      this.showBanner('DOWN', 'boss');
      return;
    }
    const slam = e.s.move === 'slam', x = this.partyX(), y = this.ground - 50 * this.k;
    if (e.s.hitAt === this.teleFor?.hitAt) this.rear = 0;
    this.squash = 1;
    if (e.tier !== 'none') { this.burst(x + this.W * 0.1, y, slam ? 18 : 10, e.tier === 'perfect' ? 0x9ff3ff : 0xc8ffb0, slam ? 1.6 : 1.1); if (!this.o.reduceMotion && slam) this.shake = Math.max(this.shake, 0.3); }
    if (e.taken > 0) {
      this.word(x, y - 20, `-${Math.max(1, Math.round(e.taken * 100))}`, '#ff6a5a', 'hurt');
      if (e.tier === 'none') {
        this.burst(x, this.ground - 6, slam ? 26 : 12, slam ? 0xff5a4a : 0xffa86a, slam ? 1.8 : 1.1);
        this.flash.setPosition(x, this.ground - 40 * this.k).setDisplaySize(this.W * 1.6, this.W * 1.6).setTint(0xff3b30).setVisible(true); this.flashT = slam ? 0.45 : 0.25;
        if (!this.o.reduceMotion) this.shake = Math.max(this.shake, slam ? 1 : 0.45);
        this.hurtT = 0.3;
        for (const u of this.units) { u.spr.setTint(0xff8a80); if (u.frames) u.spr.setFrame(2); }
      }
    }
  }
  /** The fill-to-guard telegraph: a ring on the ground under the party fills as the move winds up (red slam, orange sweep, violet shards). */
  private drawTele(s: BossStrike | null, t: number): void {
    const g = this.tele;
    if (!s) { if (this.teleOn) { g.clear(); this.teleOn = false; } this.rear = Math.max(0, this.rear - 0.08); return; }
    if (s !== this.teleFor) { this.teleFor = s; if (s.first) this.showBanner(`${BOSS_MOVES[s.move].name}!`, 'boss'); }
    const p = clamp((t - s.teleAt) / Math.max(1, s.hitAt - s.teleAt), 0, 1), col = s.move === 'slam' ? 0xff3b30 : s.move === 'sweep' ? 0xff9a3b : 0xb48cff;
    // the party stands 0.11-0.30 W: the ring spans it (capped on wide screens), flat on the ground
    const cx = this.partyX(), rx = clamp(this.W * 0.13, 74 * this.k, 260) * (s.move === 'shards' ? 0.8 : 1), ry = 24 * this.k, now = p >= 0.85;
    g.clear(); this.teleOn = true;
    g.fillStyle(col, 0.18); g.fillEllipse(cx, this.ground, rx * 2, ry * 2);
    g.fillStyle(col, now ? 0.62 : 0.42); g.fillEllipse(cx, this.ground, rx * 2 * p, ry * 2 * p);
    g.lineStyle(now ? 5 : 3.5, now ? 0xffffff : col, 1); g.strokeEllipse(cx, this.ground, rx * 2, ry * 2);
    g.lineStyle(2, col, 0.5 * (1 - p)); g.strokeEllipse(cx, this.ground, rx * 2 * (1.25 - 0.25 * p), ry * 2 * (1.25 - 0.25 * p)); // closes in on the party
    if (s.move === 'slam') this.rear = p < 0.85 ? p / 0.85 : 1; // the Colossus rears up, then comes down on the landing
  }
  private word(x: number, y: number, text: string, color?: string, kind: 'word' | 'hurt' = 'word'): void {
    const f = this.number(x, y, 0, kind, color);
    f.el.textContent = text; f.x = clamp(x, 60, this.W - 60); f.life = 1.1;
  }

  tap(x: number, y: number): void {
    if (this.over || this.down) return;
    const r = this.o.sim.tap(this.o.now ? this.o.now() : performance.now());
    if (!r) return;
    this.o.onTap?.(r);
    const me = this.units[0];
    me.lunge = 1; me.dir = 1;
    const [hx, hy] = this.hitPoint(x, y), col = r.part ? PART_COL[r.part] : 0xffffff;
    this.burst(hx, hy, r.crit ? 14 : 6, r.crit ? 0xffd24a : col, r.crit ? 1.5 : 1);
    this.slash(hx, hy, r.crit ? 0xffe08a : 0xffffff, r.crit ? 1.4 : 1);
    const t = performance.now();
    if (r.crit) this.number(hx, hy, r.eff, 'crit');
    else { this.tapSum += r.eff; if (t - this.tapShown >= 110) { this.number(hx, hy, this.tapSum, 'tap'); this.tapSum = 0; this.tapShown = t; } }
    this.squash = Math.max(this.squash, r.crit ? 1 : 0.5);
    if (r.crit && !this.o.reduceMotion) this.shake = Math.max(this.shake, 0.22);
    if (r.combo >= 5) { this.comboT = 0.9; if (r.combo !== this.comboShown) { this.comboShown = r.combo; this.combo.textContent = `${r.combo} combo · x${this.o.sim.comboMult().toFixed(2)}`; } }
  }
  remoteHit(h: { displayName: string; classId: string | null; amount: number; crit: boolean; ghost?: boolean }): void {
    if (!this.ready) return;
    let u = this.allies.find((x) => x.ally!.displayName === h.displayName);
    if (!u && this.allies.length < MAX_ALLIES) { this.setAllies([...this.allies.map((x) => x.ally!), { displayName: h.displayName, classId: h.classId, ghost: h.ghost }]); u = this.allies.find((x) => x.ally!.displayName === h.displayName); }
    if (u) { u.lunge = 1; u.dir = 1; }
    const [hx, hy] = this.hitPoint(), col = toInt(tintOf(h.classId));
    this.burst(hx, hy, h.crit ? 10 : 4, col, h.crit ? 1.3 : 0.9);
    this.slash(hx, hy, col, 0.8);
    const t = performance.now();
    if (h.crit || t - (this.allyShown.get(h.displayName) ?? 0) >= 160) { this.allyShown.set(h.displayName, t); this.number(hx, hy, h.amount, 'ally', tintOf(h.classId)); }
  }
  private number(x: number, y: number, n: number, kind: 'tap' | 'crit' | 'crew' | 'ally' | 'word' | 'hurt', color?: string): Floater {
    let f = this.fl.find((q) => !q.on);
    if (!f) { f = this.fl[0]; for (const q of this.fl) if (q.t > f.t) f = q; } // reuse the oldest
    const ln = (this.lane = (this.lane + 1) % 4); // a fan of 4 lanes so a burst reads as separate hits
    f.on = true; f.t = 0; f.life = kind === 'crit' ? 1.1 : 0.85; f.x = clamp(x + (ln - 1.5) * 34, 30, this.W - 30); f.y = y - 10 - (ln % 2) * 18; f.dx = rnd(-18, 18); f.dy = kind === 'crew' ? -36 : -64; f.s = kind === 'crit' ? 1.25 : 1;
    f.el.setAttribute('data-k', kind);
    f.el.style.color = color ?? '';
    f.el.textContent = formatNumber(Math.max(0, n));
    return f;
  }
  private take(): Part { const p = this.pool[this.head]; this.head = (this.head + 1) % this.pool.length; return p; }
  private burst(x: number, y: number, n: number, col: number, s: number): void {
    for (let i = 0; i < n; i++) {
      const p = this.take(), a = rnd(0, Math.PI * 2), v = rnd(80, 260) * s;
      p.kind = 'spark'; p.on = true; p.age = 0; p.life = rnd(0.25, 0.5); p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - 40; p.g = 380; p.s0 = rnd(0.25, 0.45) * s; p.s1 = 0.05; p.spin = 0;
      p.img.setTexture('fx-spark').setTint(col).setBlendMode(ADD).setPosition(x, y).setVisible(true).setAlpha(1);
    }
  }
  private shards(x: number, y: number, n: number, col: number): void {
    for (let i = 0; i < n; i++) {
      const p = this.take(), a = rnd(-Math.PI, 0), v = rnd(160, 420);
      p.kind = 'shard'; p.on = true; p.age = 0; p.life = rnd(0.7, 1.2); p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v; p.g = 900; p.s0 = rnd(0.5, 1); p.s1 = p.s0 * 0.8; p.spin = rnd(-9, 9);
      p.img.setTexture(`fx-shard${i % 3}`).setTint(col).setBlendMode(Phaser.BlendModes.NORMAL).setPosition(x + rnd(-30, 30), y + rnd(-30, 30)).setVisible(true).setAlpha(1);
    }
  }
  private slash(x: number, y: number, col: number, s: number): void {
    const p = this.take();
    p.kind = 'glow'; p.on = true; p.age = 0; p.life = 0.16; p.vx = 0; p.vy = 0; p.g = 0; p.s0 = 0.55 * s; p.s1 = 0.8 * s; p.spin = 0;
    p.img.setTexture('fx-slash').setTint(col).setBlendMode(ADD).setPosition(x, y).setRotation(rnd(-0.9, -0.4)).setVisible(true).setAlpha(1);
  }
  private breakFx(part: PartId): void {
    if (this.broken.has(part)) return;
    this.broken.add(part);
    const o = this.ov[part], col = PART_COL[part];
    this.shards(o.x, o.y, part === 'heartstone' ? 26 : 18, part === 'frame' ? 0xffb35c : part === 'plating' ? 0xd8ecff : 0x9ffff6);
    this.burst(o.x, o.y, 24, col, 1.6);
    this.flash.setPosition(o.x, o.y).setDisplaySize(this.bSize * 2.2, this.bSize * 2.2).setTint(col).setVisible(true); this.flashT = 0.45;
    if (!this.o.reduceMotion) this.shake = 0.5;
    this.showBanner(PART_LABEL[part]);
  }
  private showBanner(text: string, kind = ''): void { this.banner.textContent = text; this.banner.setAttribute('data-k', kind); this.bannerT = 0; }
  finish(cleared: boolean): void {
    this.over = true;
    this.drawTele(null, 0); this.rear = 0;
    if (cleared) { for (const p of ['plating', 'frame', 'heartstone'] as PartId[]) this.breakFx(p); this.fall = 0; this.showBanner('COLOSSUS FELLED'); }
  }

  // ---------- frame ----------
  private onPre(): void { this.stepT = performance.now(); }
  private onPost(): void { if (this.stepT) { this.js[this.jsN++ % this.js.length] = performance.now() - this.stepT; this.stepT = 0; } }
  perf(): { frames: number; jsMean: number; jsP95: number } {
    const n = Math.min(this.jsN, this.js.length), a = Array.from(this.js.subarray(0, n)).sort((x, y) => x - y);
    return { frames: this.jsN, jsMean: n ? a.reduce((x, y) => x + y, 0) / n : 0, jsP95: n ? a[Math.min(n - 1, Math.floor(n * 0.95))] : 0 };
  }
  update(_t: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000), sim = this.o.sim, now = this.o.now ? this.o.now() : performance.now();
    // the Colossus' moves at the party (order 115): land what is due, draw what winds up
    const d = this.o.defense;
    if (d && !this.over) { for (const e of d.step(now - sim.startMs)) this.onLand(e); this.drawTele(this.down ? null : d.current(now - sim.startMs), now - sim.startMs); }
    if (this.hurtT > 0 && (this.hurtT -= dt) <= 0 && !this.down) for (const u of this.units) { u.spr.clearTint(); if (u.frames) u.spr.setFrame(0); }
    // crew: real damage into the sim every frame; a number every second (none once the party is down: no revive)
    if (!this.over && !this.down) { this.crewAcc += sim.crew(dt, now); this.crewT += dt; }
    if (this.crewT >= 1 && this.crewAcc > 0) { this.number(this.bx + rnd(-30, 30), this.ground - this.bSize * 0.3, this.crewAcc, 'crew'); this.crewAcc = 0; this.crewT = 0; }
    // part state: a break FX the first time a part is seen gone (our prediction or the server's truth)
    const part = this.over ? this.lastPart : sim.part();
    if (part !== this.lastPart) { const order: PartId[] = ['plating', 'frame', 'heartstone']; for (const p of order) { if (p === part) break; this.breakFx(p); } this.lastPart = part; }
    const pulse = 0.5 + 0.5 * Math.sin(now / 180);
    this.ov.plating.setVisible(!this.broken.has('plating'));
    this.ov.frame.setVisible(!this.broken.has('frame')).setAlpha(this.broken.has('plating') ? 1 : 0.8);
    this.ov.heartstone.setVisible(!this.broken.has('heartstone')).setScale(this.heartScale * (1 + (part === 'heartstone' ? 0.08 * pulse : 0)));
    this.heartGlow.setAlpha(this.broken.has('heartstone') ? 0 : part === 'heartstone' ? 0.55 + 0.4 * pulse : 0.2);
    this.crack.setAlpha(this.broken.has('plating') ? 0.85 : 0);
    if (part) this.focus.setTint(PART_COL[part]).setAlpha(0.18 + 0.14 * pulse); else this.focus.setAlpha(0);
    // boss squash + fall
    this.squash = Math.max(0, this.squash - dt * 6);
    const sq = 1 - 0.03 * this.squash;
    if (this.fall >= 0) {
      this.fall += dt;
      const f = clamp(this.fall / 1.4, 0, 1);
      this.body.setScale(this.bodyScale * (1 + 0.04 * f), this.bodyScale * (1 - 0.35 * f)).setAlpha(1 - f * 0.85);
      this.halo.setAlpha(0.35 * (1 - f));
    } else this.body.setScale(this.bodyScale * (2 - sq) * (1 + 0.06 * this.rear), this.bodyScale * sq * (1 + 0.1 * this.rear));
    const lift = this.rear * this.bSize * 0.12, parts = this.bossParts();
    if (this.bossY.length === parts.length) for (let i = 0; i < parts.length; i++) parts[i].y = this.bossY[i] - lift;
    this.bodyShadow.setAlpha(0.55 * (1 - 0.5 * this.rear));
    // units: lunge forward and settle; crew swing on their own beat
    for (const u of this.units) {
      if (u.id !== 'me' && !this.over && !this.down) { u.next -= dt; if (u.next <= 0) { u.next = u.period; u.lunge = 1; } }
      this.stepUnit(u, dt);
    }
    for (const u of this.allies) this.stepUnit(u, dt);
    // particles
    for (const p of this.pool) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; p.img.setVisible(false); continue; }
      const t = p.age / p.life;
      p.vy += p.g * dt;
      p.img.x += p.vx * dt; p.img.y += p.vy * dt;
      if (p.kind === 'shard' && p.img.y > this.ground) { p.img.y = this.ground; p.vy *= -0.3; p.vx *= 0.6; }
      p.img.setScale(p.s0 + (p.s1 - p.s0) * t).setAlpha(1 - t * t);
      if (p.spin) p.img.rotation += p.spin * dt;
    }
    if (this.flashT > 0) { this.flashT -= dt; this.flash.setAlpha(Math.max(0, this.flashT / 0.45)); if (this.flashT <= 0) this.flash.setVisible(false); }
    // shake (camera offset, decays)
    const cam = this.cameras.main;
    if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt * 1.6); const a = this.shake * 9; cam.centerOn(this.W / 2 + rnd(-a, a), this.H / 2 + rnd(-a, a)); }
    else cam.centerOn(this.W / 2, this.H / 2);
    // timer ring: redrawn only when it moved a degree
    const left = sim.timeLeft(now), frac = clamp(left / sim.rules.attackSeconds, 0, 1), ang = Math.round(frac * 360);
    const ins = this.o.insets?.() ?? { top: 96, bottom: 120 };
    if (ang !== this.ringAng) {
      this.ringAng = ang;
      const cx = 40, cy = ins.top + 38, g = this.ring;
      g.clear();
      g.lineStyle(6, 0x0a0e22, 0.75); g.beginPath(); g.arc(cx, cy, 24, 0, Math.PI * 2); g.strokePath();
      g.lineStyle(4, frac < 0.2 ? 0xff6a5a : 0xffd166, 1); g.beginPath(); g.arc(cx, cy, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); g.strokePath();
    }
    const secs = Math.ceil(left);
    if (secs !== this.timeShown) { this.timeShown = secs; this.timeEl.textContent = String(secs); }
    this.updateDom(dt);
  }
  private stepUnit(u: Unit, dt: number): void {
    if (u.lunge > 0) {
      u.lunge = Math.max(0, u.lunge - dt * 4.5);
      const t = 1 - u.lunge, off = t < 0.3 ? (t / 0.3) * 18 : 18 * (1 - (t - 0.3) / 0.7);
      u.spr.x = this.W * u.fx + off * this.k;
      if (u.frames) u.spr.setFrame(t < 0.5 ? 1 : 0);
    }
  }
  private updateDom(dt: number): void {
    for (const f of this.fl) {
      if (!f.on) continue;
      f.t += dt;
      const t = f.t / f.life;
      if (t >= 1) { f.on = false; f.el.style.opacity = '0'; continue; }
      const pop = t < 0.12 ? 0.6 + (t / 0.12) * 0.55 * f.s : f.s * (1.15 - 0.15 * Math.min(1, (t - 0.12) / 0.2));
      f.el.style.transform = `translate3d(${(f.x + f.dx * t).toFixed(1)}px,${(f.y + f.dy * t).toFixed(1)}px,0) translate(-50%,-50%) scale(${pop.toFixed(3)})`;
      f.el.style.opacity = String(t > 0.7 ? (1 - t) / 0.3 : 1);
    }
    if (this.comboT > 0) {
      this.comboT -= dt;
      const ins = this.o.insets?.() ?? { top: 96, bottom: 120 };
      this.combo.style.transform = `translate3d(12px,${Math.round(ins.top + 76)}px,0)`;
      this.combo.style.opacity = String(Math.min(1, this.comboT / 0.25));
    } else if (this.combo.style.opacity !== '0') this.combo.style.opacity = '0';
    if (this.bannerT >= 0) {
      this.bannerT += dt;
      const t = this.bannerT / 1.6, ins = this.o.insets?.() ?? { top: 96, bottom: 120 };
      const s = t < 0.1 ? 0.7 + 3 * t : 1;
      this.banner.style.transform = `translate3d(-50%,${Math.round(ins.top + 64)}px,0) scale(${s.toFixed(3)})`;
      this.banner.style.opacity = String(t < 0.75 ? 1 : Math.max(0, (1 - t) / 0.25));
      if (t >= 1) this.bannerT = -1;
    }
  }
  layoutState(): ReturnType<RaidAttackHandle['layout']> {
    const feet = [...this.units, ...this.allies].map((u) => ({ id: u.id, y: u.spr.y, visible: u.spr.visible })); // origin = the painted feet
    const b = this.body.getBounds();
    return { ready: this.ready, ground: this.ground, feet, boss: { x0: b.x, y0: b.y, x1: b.right, y1: b.bottom }, art: [...this.art], part: this.lastPart };
  }
  /** Release what this scene added (reuse mode: the host game keeps its own textures). */
  release(): void {
    this.game.events.off(Phaser.Core.Events.PRE_STEP, this.onPre, this);
    this.game.events.off(Phaser.Core.Events.POST_RENDER, this.onPost, this);
    this.ui.remove();
    for (const key of this.created) if (this.textures.exists(key)) this.textures.remove(key);
    this.created.clear();
  }
}

/** Starts the 30 s raid fight in `container`. See the header for the own-game vs reuse modes. */
export function startRaidAttack(container: HTMLElement, opts: RaidAttackOpts): RaidAttackHandle {
  const doc = container.ownerDocument, win = doc.defaultView ?? window;
  if (win.getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const scene = new RaidScene({ ...opts, container });
  const own = !opts.game;
  let wrap: HTMLElement | null = null, game: Phaser.Game, slept: string[] = [], gl: WebGLRenderingContext | null = null;
  const size = () => ({ w: Math.max(1, container.clientWidth), h: Math.max(1, container.clientHeight) });
  const dpr = () => { const { w, h } = size(); return Math.max(1, Math.min(win.devicePixelRatio || 1, opts.dprCap ?? 3, 4096 / w, 4096 / h)); };
  if (own) {
    wrap = doc.createElement('div');
    wrap.setAttribute('data-raid-canvas', '');
    wrap.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0';
    container.prepend(wrap);
    const { w, h } = size(), d = dpr();
    // Phaser's VisibilityHandler (run at boot, after the default textures load) overwrites window.onblur/onfocus, which belong
    // to the battle's game: put them back once this game is READY. It also adds a document 'visibilitychange' listener that
    // destroy() never removes: +1 listener per attack (measured), holding only the emptied emitter. Reuse mode avoids both.
    const blur = win.onblur, focus = win.onfocus;
    game = new Phaser.Game({
      type: Phaser.AUTO, parent: wrap, banner: false, audio: { noAudio: true },
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, expandParent: false, width: Math.round(w * d), height: Math.round(h * d) },
      input: { mouse: false, touch: false, keyboard: false, gamepad: false },
      render: { antialias: true, antialiasGL: false, roundPixels: false, powerPreference: 'high-performance' },
      backgroundColor: '#0a1020', disableContextMenu: true, autoFocus: false,
      loader: { imageLoadType: 'HTMLImageElement' }, // as the battle: an <img> fails quietly where WebKit reports a cut XHR
      scene,
    });
    game.events.once(Phaser.Core.Events.READY, () => { win.onblur = blur; win.onfocus = focus; });
  } else {
    game = opts.game!;
    slept = game.scene.getScenes(true).map((s) => s.scene.key);
    for (const k of slept) game.scene.sleep(k);
    game.scene.add('raid', scene, true);
  }
  const resize = () => {
    if (!scene.ready) return;
    if (own) { const { w, h } = size(), d = dpr(); const bw = Math.round(w * d), bh = Math.round(h * d); if (game.scale.width !== bw || game.scale.height !== bh) game.scale.setGameSize(bw, bh); }
    scene.relayout();
  };
  const ro = new ResizeObserver(() => win.setTimeout(resize, 0)); // never inside a Phaser step
  ro.observe(container);
  const onDown = (e: PointerEvent) => {
    const r = container.getBoundingClientRect();
    if (scene.ready) scene.tap(e.clientX - r.left, e.clientY - r.top);
  };
  container.addEventListener('pointerdown', onDown);
  let dead = false;
  return {
    remoteHit: (h) => scene.remoteHit(h),
    setAllies: (a) => { if (scene.ready) scene.setAllies(a); },
    guard: () => (scene.ready ? scene.guard() : null),
    finish: (c) => { if (scene.ready) scene.finish(c); },
    perf: () => scene.perf(),
    layout: () => (scene.ready ? scene.layoutState() : { ready: false, ground: 0, feet: [], boss: { x0: 0, y0: 0, x1: 0, y1: 0 }, art: [], part: null }),
    destroy() {
      if (dead) return;
      dead = true;
      ro.disconnect();
      container.removeEventListener('pointerdown', onDown);
      if (scene.ready) scene.release();
      if (own) {
        gl = ((game.renderer as unknown as { gl?: WebGLRenderingContext }).gl) ?? null;
        const done = () => { try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* already lost */ } wrap?.remove(); };
        game.events.once(Phaser.Core.Events.DESTROY, done);
        game.destroy(true);
        win.setTimeout(done, 500); // the loop may be stopped (hidden tab): finish anyway
      } else {
        game.scene.remove('raid');
        for (const k of slept) game.scene.wake(k);
      }
    },
  };
}
