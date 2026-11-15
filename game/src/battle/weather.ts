/**
 * Weather and ambience per sky band (graphics spec, upgrade 4). Pooled images only; the count is set by the particle budget
 * (fx.particleBudget) and every image counts toward the cap. Storm lightning is distant, sprite-sized and goes through the
 * FlashLimiter (<= FLASH_MAX_PER_S, < FLASH_MAX_AREA of the view, violet-white, never red); Reduce flashing removes it.
 */
import * as Phaser from 'phaser';
import type { FxKey } from './art';
import { FlashLimiter, flashSize, weatherCounts, type WeatherKind } from './fx';

type Img = Phaser.GameObjects.Image;
type Kind = 'pollen' | 'firefly' | 'mist' | 'ray' | 'rain' | 'curtain' | 'snow' | 'sat' | 'streak' | 'twinkle';
interface Item { img: Img; k: Kind; x: number; y: number; vx: number; vy: number; ph: number; s: number; a: number; t: number; wait: number }

const ADD = Phaser.BlendModes.ADD, NORMAL = Phaser.BlendModes.NORMAL;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** Designed counts at the High budget: `fixed` kinds are few and large, `fill` kinds are scaled to the budget. */
const PLAN: Record<WeatherKind, { fixed: [Kind, number][]; fill: [Kind, number][] }> = {
  meadow: { fixed: [], fill: [['pollen', 24], ['firefly', 14]] },
  cloud: { fixed: [['mist', 4], ['ray', 3]], fill: [['pollen', 14]] },
  storm: { fixed: [], fill: [['rain', 64]] },
  aurora: { fixed: [['curtain', 3]], fill: [['snow', 36]] },
  orbit: { fixed: [['sat', 2], ['streak', 2]], fill: [['twinkle', 16]] },
  star: { fixed: [['streak', 2]], fill: [['twinkle', 30]] },
};
const TEX: Record<Kind, FxKey> = { pollen: 'mote', firefly: 'glow', mist: 'glow', ray: 'ray', rain: 'drop', curtain: 'curtain', snow: 'mote', sat: 'spark', streak: 'streak', twinkle: 'spark' };
/** Sky-level kinds draw behind everything but the sky; the rest drift in front of the ledge, behind the crew and enemy. */
const SKY: ReadonlySet<Kind> = new Set<Kind>(['mist', 'ray', 'curtain', 'sat', 'streak', 'twinkle']);

export class Weather {
  private pool: Item[] = [];
  private live = 0;
  private kind: WeatherKind | '' = '';
  private budget = -1;
  private on = true;
  private fade = 1;
  private glowTint = 0xffffff;
  private W = 402; private H = 400; private ground = 320; private top = 48;
  private bolt: Img; private boltGlow: Img; private boltT = 0; private nextBolt = 3;
  private t = 0;
  readonly flashes = new FlashLimiter();

  constructor(private scene: Phaser.Scene, private tex: (k: FxKey) => string) {
    this.bolt = scene.add.image(0, 0, tex('bolt')).setOrigin(0.5, 0).setDepth(-24.6).setBlendMode(ADD).setTint(0xdcd4ff).setVisible(false);
    this.boltGlow = scene.add.image(0, 0, tex('glow')).setDepth(-24.7).setBlendMode(ADD).setTint(0xb8b0ff).setVisible(false);
  }

  layout(W: number, H: number, ground: number, top: number): void {
    const re = W !== this.W || H !== this.H;
    this.W = W; this.H = H; this.ground = ground; this.top = top;
    if (re) for (let i = 0; i < this.live; i++) this.place(this.pool[i], true);
  }

  /** Band look + budget + on/off. Rebuilds only when something changed. */
  set(kind: WeatherKind, budget: number, on: boolean, glowTint: number): void {
    this.glowTint = glowTint;
    if (on !== this.on) { this.on = on; if (!on) this.hideAll(); else this.budget = -1; }
    if (!on || (kind === this.kind && budget === this.budget)) return;
    if (kind !== this.kind) this.fade = 0; // a new band's weather fades in with the sky crossfade
    this.kind = kind; this.budget = budget;
    const plan = PLAN[kind], c = weatherCounts(budget, plan.fixed.map((p) => p[1]), plan.fill.map((p) => p[1]));
    const kinds: Kind[] = [];
    plan.fixed.forEach(([k], i) => { for (let n = 0; n < c.fixed[i]; n++) kinds.push(k); });
    plan.fill.forEach(([k], i) => { for (let n = 0; n < c.fill[i]; n++) kinds.push(k); });
    for (let i = 0; i < kinds.length; i++) {
      let it = this.pool[i];
      if (!it) { it = { img: this.scene.add.image(0, 0, this.tex('mote')), k: 'pollen', x: 0, y: 0, vx: 0, vy: 0, ph: 0, s: 1, a: 1, t: 0, wait: 0 }; this.pool.push(it); }
      it.k = kinds[i];
      this.setup(it);
    }
    for (let i = kinds.length; i < this.live; i++) this.pool[i].img.setVisible(false);
    this.live = kinds.length;
    if (kind !== 'storm') { this.bolt.setVisible(false); this.boltGlow.setVisible(false); this.boltT = 0; }
  }

  /** Images alive (each counts toward the particle cap). */
  count(): number { return this.on ? this.live + (this.boltT > 0 ? 2 : 0) : 0; }

  private hideAll(): void {
    for (let i = 0; i < this.live; i++) this.pool[i].img.setVisible(false);
    this.bolt.setVisible(false); this.boltGlow.setVisible(false); this.boltT = 0;
  }

  private setup(it: Item): void {
    const k = it.k, img = it.img;
    img.setTexture(this.tex(TEX[k])).setDepth(SKY.has(k) ? -24.5 : -12).setRotation(0).setOrigin(0.5, 0.5).setVisible(true).setScale(1).setTint(0xffffff).setFlipX(false);
    img.setBlendMode(k === 'mist' ? NORMAL : ADD);
    it.ph = Math.random() * 6.283; it.t = 0; it.wait = 0;
    if (k === 'ray' || k === 'curtain') img.setOrigin(0.5, 0);
    if (k === 'rain') img.setOrigin(0.5, 1).setTint(0xb8c8f0);
    if (k === 'firefly') img.setTint(0xd8ff7a);
    if (k === 'curtain' && Math.random() < 0.5) img.setFlipX(true);
    if (k === 'streak') it.wait = rnd(0.5, 4);
    this.place(it, true);
  }

  /** (Re)place an item; `fresh` scatters it anywhere in its zone, otherwise it re-enters from its entry edge. */
  private place(it: Item, fresh: boolean): void {
    const { W, H, ground, top } = this, sky = Math.max(top + 40, ground - 110);
    switch (it.k) {
      case 'pollen': it.x = Math.random() * W; it.y = fresh ? Math.random() * H : -8; it.vy = rnd(5, 15); it.s = rnd(0.12, 0.4); break;
      case 'snow': it.x = Math.random() * W; it.y = fresh ? Math.random() * ground : -8; it.vy = rnd(14, 30); it.s = rnd(0.07, 0.2); break;
      case 'firefly': it.x = Math.random() * W; it.y = rnd(ground - 150, ground - 14); it.vx = rnd(-5, 5); it.s = rnd(0.07, 0.11); break;
      case 'mist': it.x = fresh ? Math.random() * W : -W * 0.45; it.y = rnd(H * 0.22, ground - 50); it.vx = rnd(4, 9); it.s = rnd(0.8, 1.2); it.a = rnd(0.08, 0.13); break;
      case 'ray': it.x = rnd(W * 0.02, W * 0.62); it.y = -12; it.s = rnd(0.7, 1.3); break;
      case 'rain': it.x = rnd(-20, W + 60); it.y = fresh ? rnd(-40, ground) : rnd(-60, -10); it.vy = rnd(720, 900); it.vx = -it.vy * 0.13; it.s = rnd(0.3, 0.55); it.a = rnd(0.22, 0.42); break;
      case 'curtain': it.x = W * rnd(0.1, 0.9); it.y = Math.max(0, top - 30); it.s = rnd(0.85, 1.15); break;
      case 'sat': it.x = Math.random() * W; it.y = rnd(top + 14, sky * 0.55); it.vx = rnd(6, 11) * (Math.random() < 0.5 ? -1 : 1); it.s = rnd(0.16, 0.22); break;
      case 'twinkle': it.x = Math.random() * W; it.y = rnd(top * 0.6, sky); it.s = rnd(0.1, 0.32); it.a = rnd(1.5, 3.2); break;
      case 'streak': it.x = rnd(-W * 0.2, W * 0.6); it.y = rnd(top, sky * 0.6); it.vx = rnd(330, 430); it.vy = it.vx * rnd(0.3, 0.45); it.t = 0; break;
    }
  }

  /** dt = scene time (slow-mo and hit-stop apply); real = real seconds; boost > 0 during abilities (motes speed up). */
  update(dt: number, real: number, now: number, reduceFlashing: boolean, boost: number, storm: { glow: number }): void {
    if (!this.on) return;
    this.t += dt;
    this.fade = Math.min(1, this.fade + real / 1.2);
    const { W, ground, t } = this, f = this.fade;
    for (let i = 0; i < this.live; i++) {
      const it = this.pool[i], img = it.img;
      switch (it.k) {
        case 'pollen': case 'snow': {
          it.y += (it.vy + boost) * dt;
          if (it.y > (it.k === 'snow' ? ground + 4 : this.H + 8)) this.place(it, false);
          const sw = it.k === 'snow' ? 12 : 8;
          img.setPosition(it.x + Math.sin(t * 0.7 + it.ph) * sw, it.y).setScale(it.s * (0.9 + 0.15 * Math.sin(t * 1.3 + it.ph)));
          img.setAlpha(f * (it.k === 'snow' ? 0.55 + 0.25 * Math.sin(t + it.ph) : 0.25 + 0.2 * Math.sin(t * 0.9 + it.ph)));
          if (it.k === 'pollen') img.setTint(this.glowTint);
          break;
        }
        case 'firefly': {
          it.x += it.vx * dt;
          if (it.x < -10) it.x = W + 10; else if (it.x > W + 10) it.x = -10;
          const blink = Math.pow(Math.max(0, Math.sin(t * 1.1 + it.ph)), 5);
          img.setPosition(it.x + Math.sin(t * 0.4 + it.ph) * 16, it.y + Math.sin(t * 0.63 + it.ph * 1.7) * 9).setScale(it.s * (0.8 + 0.4 * blink)).setAlpha(f * (0.08 + 0.85 * blink));
          break;
        }
        case 'mist': {
          it.x += it.vx * dt;
          if (it.x > W * 1.45) this.place(it, false);
          img.setPosition(it.x, it.y).setDisplaySize(W * 0.95 * it.s, this.H * 0.22 * it.s).setAlpha(f * it.a * (0.8 + 0.2 * Math.sin(t * 0.3 + it.ph)));
          break;
        }
        case 'ray':
          img.setPosition(it.x + Math.sin(t * 0.1 + it.ph) * 10, it.y).setRotation(-0.32 + Math.sin(t * 0.07 + it.ph) * 0.04)
            .setDisplaySize(54 * it.s, this.H * 0.95).setTint(0xfff6d8).setAlpha(f * (0.14 + 0.08 * Math.sin(t * 0.45 + it.ph)));
          break;
        case 'rain':
          it.x += it.vx * dt; it.y += it.vy * dt;
          if (it.y > ground + 2) this.place(it, false);
          img.setPosition(it.x, it.y).setRotation(Math.atan2(-it.vx, it.vy)).setScale(1, it.s).setAlpha(f * it.a);
          break;
        case 'curtain':
          img.setPosition(it.x + Math.sin(t * 0.13 + it.ph) * 24, it.y).setDisplaySize(W * 0.62 * it.s * (1 + 0.08 * Math.sin(t * 0.31 + it.ph)), (ground - it.y) * 0.72)
            .setAlpha(f * (0.2 + 0.12 * Math.sin(t * 0.55 + it.ph) + 0.05 * Math.sin(t * 2.1 + it.ph * 3)));
          break;
        case 'sat': {
          it.x += it.vx * dt;
          if (it.x < -12) it.x = W + 12; else if (it.x > W + 12) it.x = -12;
          const on = Math.sin(t * 2.6 + it.ph) > 0.82 ? 1 : 0.35;
          img.setPosition(it.x, it.y).setScale(it.s).setTint(0xfff0d0).setAlpha(f * on);
          break;
        }
        case 'twinkle':
          img.setPosition(it.x, it.y).setScale(it.s).setAlpha(f * (0.18 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(t * it.a + it.ph), 4)));
          break;
        case 'streak': {
          if (it.wait > 0) { it.wait -= dt; img.setVisible(false); if (it.wait <= 0) this.place(it, false); break; }
          it.t += dt;
          const life = 0.75, k = it.t / life;
          if (k >= 1) { it.wait = rnd(2.5, 6); img.setVisible(false); break; }
          it.x += it.vx * dt; it.y += it.vy * dt;
          img.setVisible(true).setPosition(it.x, it.y).setRotation(Math.atan2(it.vy, it.vx)).setScale(1.3, 0.45)
            .setTint(this.kind === 'orbit' ? 0xffd2a0 : 0xe8dcff).setAlpha(f * Math.sin(Math.PI * k) * 0.9);
          break;
        }
      }
    }
    this.lightning(real, now, reduceFlashing, storm);
  }

  /** Distant lightning in the storm band: one soft bolt high in the sky, flash-limited. `storm.glow` scales its halo. */
  private lightning(real: number, now: number, reduceFlashing: boolean, storm: { glow: number }): void {
    if (this.kind !== 'storm') return;
    if (this.boltT > 0) {
      this.boltT = Math.max(0, this.boltT - real / 0.32);
      const e = this.boltT, a = e > 0.85 ? (1 - e) / 0.15 : e; // 50 ms rise, smooth decay: one flash, no flicker
      this.bolt.setAlpha(this.fade * 0.6 * a);
      this.boltGlow.setAlpha(this.fade * 0.3 * a * storm.glow);
      if (e <= 0) { this.bolt.setVisible(false); this.boltGlow.setVisible(false); }
      return;
    }
    this.nextBolt -= real;
    if (this.nextBolt > 0) return;
    this.nextBolt = rnd(3, 8);
    if (!this.flashes.allow(now, reduceFlashing)) return;
    const { W, H, top } = this, x = rnd(W * 0.12, W * 0.88), h = H * rnd(0.26, 0.36);
    this.bolt.setVisible(true).setPosition(x, Math.max(4, top * 0.4)).setDisplaySize(48 * (h / 192) * 0.9, h).setFlipX(Math.random() < 0.5).setAlpha(0);
    const [gw, gh] = flashSize(h * 1.4, h * 1.4, W, H); // the halo stays under FLASH_MAX_AREA of the view
    this.boltGlow.setVisible(storm.glow > 0).setPosition(x, Math.max(4, top * 0.4) + h * 0.45).setDisplaySize(gw, gh).setAlpha(0);
    this.boltT = 1;
  }

  destroy(): void { for (const it of this.pool) it.img.destroy(); this.bolt.destroy(); this.boltGlow.destroy(); }
}
