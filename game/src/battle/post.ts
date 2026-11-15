/**
 * Post layer (graphics spec, upgrades 1-3): the per-band colour grade + vignette, bloom, the enemy's rim glow and dynamic
 * lighting. Cost by level, cheapest first:
 * - Glow Off: nothing here (no extra quads, no filters).
 * - Glow Low: the grade + vignette are baked into the sky texture (scene.skyKey: zero per-frame cost); the per-object glow
 *   is additive sprites in the scene. No filter passes, no extra full-screen quad (measured: a quad cost ~2 ms in G6's WebKit).
 * - Glow High: the grade as ONE full-screen overlay quad (it also covers the crew and ledge) + a Glow filter on the enemy
 *   (object-sized) + camera ColorMatrix + Bloom (threshold + blur + ADD).
 * - Lighting (any level, WebGL): the crew and the dragon use the lit shader; the enemy core and active abilities are lights.
 *   No normal maps exist, so Phaser's flat default normal is used: light tints and brightens, it does not shade relief.
 * Every filter is created once and toggled with `active`, so switching settings never allocates mid-fight.
 */
import * as Phaser from 'phaser';
import type { GlowLevel } from '../core/gfx';
import { paintGrade } from './art';
import { BAND_LOOK, bandLook, type BandLook } from './fx';
import { toInt } from './palette';

type Img = Phaser.GameObjects.Image;

export class Post {
  private grade: [Img, Img];
  private gradeBand = -1;
  private fading = false;
  private glow: GlowLevel = 'off';
  private lighting = false;
  private bloom: Phaser.Types.Actions.AddEffectBloomReturn | null = null;
  private cm: Phaser.Filters.ColorMatrix | null = null;
  private rim: Phaser.Filters.Glow[] = [];
  private lit: Phaser.GameObjects.Components.Lighting[] = [];
  private coreLight: Phaser.GameObjects.Light | null = null;
  private abilityLight: Phaser.GameObjects.Light | null = null;
  private abilityK = 0;
  private night = 0; private moonLight: Phaser.GameObjects.Light | null = null;
  readonly webgl: boolean;

  constructor(private scene: Phaser.Scene) {
    this.webgl = scene.game.renderer.type === Phaser.WEBGL;
    for (let i = 0; i < BAND_LOOK.length; i++) { const key = `grade-${i}`; if (!scene.textures.exists(key)) scene.textures.addCanvas(key, paintGrade(BAND_LOOK[i])); }
    const mk = () => scene.add.image(0, 0, 'grade-0').setOrigin(0, 0).setDepth(30).setVisible(false);
    this.grade = [mk(), mk()];
  }

  /** The objects lighting applies to (crew, dragon) and the enemy parts that get the High rim glow. */
  attach(lit: Phaser.GameObjects.Components.Lighting[], rimmed: Phaser.GameObjects.Sprite[]): void {
    this.lit = lit;
    if (!this.webgl) return;
    for (const s of rimmed) {
      s.enableFilters();
      const g = s.filters!.internal.addGlow(0xffffff, 3, 0, 1, false, 8, 10);
      g.active = false;
      this.rim.push(g);
    }
  }

  layout(W: number, H: number): void { for (const g of this.grade) g.setDisplaySize(W + 2, H + 2).setPosition(-1, -1); }

  private grading = true; private rich = false;
  /** Live settings: glow, lighting, the band colour grade (Settings > Colour grading) and Rich effects (Ultra: bloom x1.5). */
  set(glow: GlowLevel, lighting: boolean, grading = true, rich = false): void {
    this.glow = glow; this.grading = grading; this.rich = rich;
    this.vis();
    const high = this.webgl && glow === 'high';
    if (high && !this.bloom) this.makeCameraFilters();
    if (this.bloom) this.bloom.parallelFilters.active = high;
    if (this.cm) this.cm.active = high && grading;
    for (const r of this.rim) r.active = high;
    const on = this.webgl && lighting;
    if (on !== this.lighting) {
      this.lighting = on;
      const lights = this.scene.lights;
      if (on) {
        lights.enable();
        this.coreLight ??= lights.addLight(0, 0, 320, 0xffffff, 1.1);
        this.abilityLight ??= lights.addLight(0, 0, 260, 0x8ff5e6, 0);
        this.moonLight ??= lights.addLight(0, 0, 760, 0xa8c4ff, 0);
      } else lights.disable();
      for (const o of this.lit) o.setLighting(on);
    }
    if (this.gradeBand >= 0) this.applyBand(this.gradeBand);
  }

  private makeCameraFilters(): void {
    const cam = this.scene.cameras.main;
    this.cm = cam.filters.internal.addColorMatrix();
    this.bloom = Phaser.Actions.AddEffectBloom(cam, { threshold: 0.8, blurRadius: 2, blurSteps: 3, blurQuality: 0, blendAmount: 0.5, useInternal: true })[0];
  }

  /** A band change: the incoming grade fades in on top of the current one over the sky crossfade (`fade`). */
  setBand(bi: number): void {
    const b = Math.max(0, Math.min(5, bi));
    if (b === this.gradeBand) return;
    const [cur, inc] = this.grade;
    if (this.gradeBand < 0) cur.setTexture(`grade-${b}`).setAlpha(1);
    else { if (this.fading) cur.setTexture(inc.texture.key); inc.setTexture(`grade-${b}`).setAlpha(0); this.fading = true; }
    this.gradeBand = b;
    this.applyBand(b);
    this.vis();
  }
  /** Crossfade progress 0..1 from the scene; 1 settles it. */
  fade(k: number): void {
    if (!this.fading) return;
    const [cur, inc] = this.grade;
    inc.setAlpha(k);
    if (k >= 1) { cur.setTexture(inc.texture.key).setAlpha(1); inc.setAlpha(0); this.fading = false; }
    this.vis();
  }
  private vis(): void {
    const on = this.glow === 'high' && this.grading; // Low has the grade baked into the sky texture (scene.skyKey)
    this.grade[0].setVisible(on);
    this.grade[1].setVisible(on && this.grade[1].alpha > 0.003);
  }

  private applyBand(b: number): void {
    const L: BandLook = bandLook(b);
    if (this.cm) { const m = this.cm.colorMatrix; m.reset(); m.saturate(L.sat - 0.16 * this.night, true); m.contrast(L.contrast + 0.04 * this.night, true); }
    if (this.bloom) { this.bloom.threshold.setEdge(L.bloom, 1); this.bloom.parallelFilters.blend.amount = L.bloomAmt * (this.rich ? 1.5 : 1); }
    const amb = b >= 2 ? 0xb4b8d0 : 0xd2d0dc, n = this.night; // night: a cooler, darker ambient (it multiplies the band's)
    this.scene.lights.setAmbientColor((((amb >> 16) * (1 - 0.45 * n)) << 16) | ((((amb >> 8) & 255) * (1 - 0.34 * n)) << 8) | ((amb & 255) * (1 - 0.08 * n)));
    if (this.coreLight) this.coreLight.setColor(toInt(L.light));
  }

  /** Day / night: 0 = day .. 1 = night. A cooler ambient, a slightly flatter colour matrix (High) and a cool light at the moon that rims the lit units. */
  setNight(n: number, moonX: number, moonY: number, moon: number): void {
    this.night = n;
    if (this.gradeBand >= 0) this.applyBand(this.gradeBand);
    this.moonLight?.setPosition(moonX, moonY).setIntensity(0.42 * n * moon).setZ(170);
  }

  /** Per frame: the rim glow follows the core colour; lights follow the core and the Climber. */
  update(dt: number, coreX: number, coreY: number, coreCol: number, coreOn: number, k: number, cx: number, cy: number, ability: number, abilityCol: number): void {
    // Release 11-14: painted foes have a white core tint and rapid hits pinned coreOn at 1, so the rim read as a white cloud over the
    // fight (Hunter demo screenshots). Warm the white and keep the rim a rim: 0.45..0.9 instead of 1.4..2.6.
    if (this.glow === 'high') for (const r of this.rim) { r.color = coreCol === 0xffffff ? 0xffc27a : coreCol; r.outerStrength = 0.45 + 0.45 * coreOn; }
    if (!this.lighting) return;
    this.abilityK += (ability - this.abilityK) * Math.min(1, dt * 6);
    // R2 white blob: rapid hits pin coreOn at 1 and the flat-normal lights only brighten, so 0.85 + 1.6 washed the lit crew out
    if (this.coreLight) this.coreLight.setPosition(coreX, coreY).setRadius(360 * k).setIntensity(0.3 + 0.25 * coreOn).setZ(150 * k);
    if (this.abilityLight) this.abilityLight.setPosition(cx, cy).setRadius(240 * k).setIntensity(0.9 * this.abilityK).setColor(abilityCol).setZ(90 * k);
  }

  state(): { grade: boolean; bloom: boolean; rim: boolean; lighting: boolean } {
    return { grade: this.glow !== 'off' && this.grading, bloom: !!this.bloom?.parallelFilters.active, rim: this.rim.some((r) => r.active), lighting: this.lighting };
  }
}
