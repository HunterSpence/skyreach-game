/**
 * The Phaser 4 battle scene. World units = CSS px (camera zoom = backing scale). It draws from host.view() every frame
 * and animates the queued engine events. No HUD text here (D5): the only text is the DOM feel overlay.
 * Phaser 4 notes: tint flash = setTint(c).setTintMode(FILL); no FX or mask calls; canvas textures survive
 * context loss (the renderer re-uploads them) and are refreshed on RESTORE_WEBGL anyway.
 */
import * as Phaser from 'phaser';
import type { BattleHost, ClassId, DragonStage, GameEvent, GameView } from '../core/api';
import { CLASS_IDS, UNIT_IDS } from '../core/api';
import { BAND_KEYS, CLASS_TINT, type BackgroundAsset, DRAGON_SPRITES, guardianSlot, type AnimName, type AssetManifest, type BandKey, type DragonSpriteId, type MusicId, type SpriteAsset, type SpriteId } from '../core/assets';
import { METRES_PER_FLOOR, bandIndex, isKeeperFloor } from '../core/balance';
import { ERAS } from '../core/stages';
import { ABILITY } from '../core/balance';
import { ALLIES, CREW_TO_ALLY } from '../core/allies-data';
import { PETS } from '../core/pets-data';
import { assetUrl, type SkyAudio } from './audio';
import { gradeSky, paintCrew, paintDragon, paintFar, paintFx, paintGuardian, paintLedge, paintMid, paintMoon, paintPhaseGlow, paintSea, paintSentinel, paintShadow, paintSky, paintStars, prng, type DragonLook, type FxKey, type MoonLook } from './art';
import type { Feel } from './feel';
import { lighten, paletteFor, palKey, toInt, type Palette } from './palette';
import { DEFAULT_GFX, resolveGfx, type GlowLevel, type ResolvedGfx } from '../core/gfx';
import { HitStop, autoLean, bandLook, calloutLaneH, effectiveGlow, flashSize, foeRightEdge, particleBudget, slashAlpha, slashScale } from './fx';
import { Post } from './post';
import { ART_SCALE, EDGE_TEXELS, RISE_U, artPlace, bandU } from './bg-layout';
import { Weather } from './weather';
import { play as playVfx, vfxOf, type BossVfx, type Quality } from './boss-vfx';
import { GUARDIANS, VFX_IMPACT_MS, type Palette as VfxPalette, type VfxId } from '../core/bosses';
import type { AllyView, EnemyKind, EnemyView, PetView, V02Event, V02EventExtras, V02View } from './v02-types';

/** hudTop = below the floor label (sizes the scene); hudClear = below the whole top HUD (HP bar + pips): text starts there. */
export interface Measure {
  w: number; h: number; hudTop: number; hudClear: number; hudClearR: number;
  /** A free strip on the right inside the HUD (between its text and its HP track), or null. */
  hudGap: { top: number; bottom: number } | null;
  hudBottom: number; gold: { x: number; y: number } | null;
  /** Battle-local boxes of the controls drawn over the fight (GUARD, the Atlas star); optional for older measurers. */
  ctrls?: { x0: number; y0: number; x1: number; y1: number }[];
  /** Battle Focus (document.documentElement.dataset.focus === '1'): the DOM grows the canvas and the fight zooms in. */
  focus: boolean;
}
export interface SceneCtx {
  host: BattleHost; feel: Feel; audio: SkyAudio; queue: (GameEvent | V02Event)[]; fmt: (n: number) => string;
  manifest: Promise<AssetManifest>; measure: () => Measure; dpr: () => number;
  /** Live graphics settings (core/gfx.ts). */
  gfx: () => ResolvedGfx;
  /** The app's focus action (a tap on an enemy sprite): set by battle.onEnemyTap. */
  onEnemyTap?: (slot: number) => void;
  /** The battle's whole area incl. its HUD (QA R3-1: a boss intro covers it all while it shows). */
  top?: HTMLElement | null;
}
const dragonLook = (st: DragonStage): DragonLook => (st === 'skyDragon' ? 'sky' : st);
const dragonSprite = (st: DragonStage): DragonSpriteId => `dragon-${dragonLook(st)}`;
/** Display sizes of the dragon by look (CSS px at k = 1). Every stage stands on the ground line. */
const DRAGON_SIZE: Record<DragonLook, number> = { egg: 34, hatchling: 100, drake: 112, sky: 126 };

/** Where the hatched dragon stands (share of the width): behind the crew line, left of the Climber (0.4) and far from the enemy. */
const DRAGON_X = 0.2;
/** Battle Focus: how far the unit scale k may grow (normal tops out at 1.1), and the zoom tween. */
const FOCUS_K = 1.65, FOCUS_S = 0.3;
/** Big / wide battle areas (desktop, landscape; Hunter 2026-11-14: "the models dont get larger theyre way too small on full screen"):
 *  units are sized by the battle's HEIGHT. CREW_PX = a crew member's painted height at k = 1 (measured: the Climber, 83 px at k 1.1).
 *  Crew target: 27% of the battle height on landscape, 23.5% on phones (the width caps phones first); the stage is at most 1.9x the
 *  height wide and centred (ultra-wide), the ground at <= 80% of the height on landscape. */
const CREW_PX = 75, CREW_H_WIDE = 0.27, CREW_H_PHONE = 0.235, STAGE_ASPECT = 1.9;
export type SkyPhase = 'dawn' | 'day' | 'dusk' | 'night';
export type MoonPhase = MoonLook;
/** Sky-phase parameters (current and target blend): background tint, unit tint, the two horizon glows, stars, moon, halo, fireflies, motes, wisps, shadows, night. */
const P_BR = 0, P_UR = 3, P_GA = 6, P_GAR = 7, P_GB = 10, P_GBR = 11, P_STAR = 14, P_MOON = 15, P_HALO = 16, P_FIRE = 17, P_MOTE = 18, P_WISP = 19, P_SHAD = 20, P_NIGHT = 21, P_N = 22;
const NIGHT_BG = [0.4, 0.48, 0.76], NIGHT_U = [0.74, 0.8, 0.97], DAY_BG = [1, 0.97, 0.9], DAY_U = [1, 0.985, 0.93];
const FF = 14, MOTES = 14, WISPS = 5;
const rgbInt = (r: number, g: number, b: number): number => (Math.max(0, Math.min(255, (r * 255 + 0.5) | 0)) << 16) | (Math.max(0, Math.min(255, (g * 255 + 0.5) | 0)) << 8) | Math.max(0, Math.min(255, (b * 255 + 0.5) | 0));
/** Component-wise product of two 0xRRGGBB tints (grades stack by multiplying, never fighting). */
const mulInt = (a: number, b: number): number => ((((a >> 16) & 255) * ((b >> 16) & 255) / 255) << 16) | ((((a >> 8) & 255) * ((b >> 8) & 255) / 255) << 8) | (((a & 255) * (b & 255) / 255) | 0);
export type TelegraphKind = 'strike' | 'volley' | 'slam' | 'venom' | 'stun' | 'charge';
export type Blocked = 'perfect' | 'good' | 'none';
/** Unit ids ('climber', 'crew1'..'crew5', or a v0.3 ally id such as 'brann') or 'all'. */
export type Targets = readonly string[] | 'all';
/** The colour of each attack's hit sparks. */
const ATK_COL: Record<TelegraphKind, number> = { strike: 0xff5a4a, volley: 0xff8a5a, slam: 0xffa050, venom: 0x7aff5a, stun: 0x9ad8ff, charge: 0xff3a2a };
const BURST_COLS = [0xffffff, 0xfff0b0, 0xffffff];
/** A hit flash's SCREEN tint (~35%): the struck foe brightens and stays readable; brighter crossed the bloom threshold and the bloom
 *  spread it into a white cloud over the lead foe (R2 white blob). */
const HIT_SCREEN = 0x5a5a5a;
/** Halfway from a colour to white: the bright spark of a burst without pure-white ADD. */
const paleOf = (c: number): number => ((((c >> 16) & 255) + 255) >> 1 << 16) | (((((c >> 8) & 255) + 255) >> 1) << 8) | (((c & 255) + 255) >> 1);
interface Telegraph { on: boolean; kind: TelegraphKind; dur: number; t: number; t0: number; hold: number; fired: boolean; red: boolean; tgt: number[]; special?: boolean }
interface Attack { kind: TelegraphKind; p: number; tgt: number[]; blocked: Blocked; t: number; lean: number; reach: number; fromTg: boolean; hit: boolean; fired: number; hitMask: number; waveX: number; parried: boolean; shielded: boolean; shook: boolean; foe: number;
  /** Damage to the Climber / to each crew member (the red numbers), and whether the impact's hit-stop already played. */
  dmg: number; crewDmg: number; stopped: boolean }
const MAX_EVENTS = 96;
/** The v0.1/v0.2 crew the scene draws when the view has no v.allies (NOT core's UNIT_IDS: int-core makes those the 12 allies). */
const LEGACY_UNITS = ['climber', 'crew1', 'crew2', 'crew3', 'crew4', 'crew5'] as const;
/** How a unit attacks: melee units dash along the ground to strike (the Climber's tap lunge too); the rest shoot. x only: feet never
 *  leave the ground line. Legacy crew: climber, crew1 melee, crew2 archer, crew3 mage, crew4 storm caller, crew5 star knight. */
type Style = 'melee' | 'ranged' | 'magic' | 'chain';
const LEGACY_STYLE: Style[] = ['melee', 'melee', 'ranged', 'magic', 'chain', 'melee'];
/** v0.3 allies by weapon (roster doc §1); an unknown id falls back to its weapon's words. */
const ALLY_STYLE: Record<string, Style> = { brann: 'melee', wren: 'ranged', lumen: 'magic', kesh: 'chain', astra: 'melee', marro: 'melee', sela: 'ranged', nix: 'melee', hale: 'melee', corin: 'magic', dagny: 'melee', sorrel: 'melee' };
const styleOf = (id: string, weapon: string): Style => ALLY_STYLE[id] ?? (/bow|arbalest|crossbow|sling|arrow|gun/i.test(weapon) ? 'ranged' : /chain|thunder|storm/i.test(weapon) ? 'chain' : /staff|lantern|lute|wand|orb|tome|harp|song/i.test(weapon) ? 'magic' : 'melee');
/** art2 reuse aliases (tools/assets/ids-v2.json): the five originals ARE the crew sprites. */
const ALLY_ALIAS: Record<string, string> = { 'ally-brann': 'crew1', 'ally-wren': 'crew2', 'ally-lumen': 'crew3', 'ally-kesh': 'crew4', 'ally-astra': 'crew5' };
/** An ally without art borrows the crew sprite of its weapon style (the second melee one a lancer's); the tint keeps two apart. */
const STYLE_CREW: Record<Style, [string, string]> = { melee: ['crew1', 'crew5'], ranged: ['crew2', 'crew2'], magic: ['crew3', 'crew3'], chain: ['crew4', 'crew4'] };
/** v0.3 party places (share of the width, scale, back row): the Climber and ally A in front, ally B a row back between them (the
 *  v0.1 crew pattern); the pet has its own lane at the left, in front of the back row, so all four read at a glance. */
// QA N8: a staggered formation (the Climber in front, ally 1 at the back-left, ally 2 a smaller back row between them) about half a
// figure apart, so every ally shows; was 0.41 / 0.285 / 0.35, all inside the Climber's box (Brann vanished on desktop)
const PARTY_SLOTS: [number, number, number][] = [[0.45, 1, 0], [0.17, 1, 0], [0.31, 0.88, 1]];
const CREW_FRAME = 160; // the crew strips' frame height, which every unit's manifest scale (0.5) was set for
const PARTY_K = 1.15, PET_X = 0.15, PARTY_PET_X = 0.04, PET_SIZE = [44, 52, 60]; // Hunter 118 'pets should be the smallest': below the party's 75 px base (was 96 / 110 / 124)
/** Enemy groups: at most 4; a back-row foe's scale and tint; the focus outline colour; display heights by kind at k = 1. */
const MAX_FOES = 4, BACK_S = 0.86, BACK_TINT = 0xc8d0ea, FOCUS_COL = 0xffd75a;
const KIND_H: Record<EnemyKind, number> = { minion: 100, elite: 132, warden: 176, keeper: 200 };
/** The dash over p = 0..1: out to the strike at p = 0.3, a held beat, then back. */
const dashCurve = (p: number) => (p < 0.3 ? ease(p / 0.3) : p < 0.45 ? 1 : 1 - ease((p - 0.45) / 0.55));
const GHOSTS = 12, GHOST_LIFE = 0.22, DASH_RATE = 3.3, SENDUP = 0.4;
/** Below this many px between the HUD and the ground the enemy column goes compact; the total's row is this tall. */
const COMPACT_BAND = 150, TOTAL_ROW = 32;
const SENT_HALF = 75, GUARD_HALF = 94, GUARD_SHOW = 224, RING_R = 96, SENT_TEX = 300, GUARD_TEX = 480;
const FLASH_S = 0.055;
/** Release 11-14: rapid hits re-armed the white FILL flash every frame, so the front foe read as a solid white blob. One flash per ~0.25 s. */
const FLASH_GAP = 0.2;
/** GROUND3 (Hunter 129): rapid enemy hits re-armed the crew's warm/red hit tint before it faded, pinning the hero red. A hit tints
 *  for HIT_TINT s, then the unit shows its real colours for at least HIT_GAP s before the next hit may tint it again. */
const HIT_TINT = 0.12, HIT_GAP = 0.35;
const ADD = Phaser.BlendModes.ADD, NORMAL = Phaser.BlendModes.NORMAL;
/** An attack kind's glyph over the winding-up foe (white, tinted by kind; drawn once into a canvas texture). */
function paintGlyph(kind: TelegraphKind | 'note'): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return c;
  g.lineCap = 'round'; g.lineJoin = 'round';
  const path = () => {
    g.beginPath();
    switch (kind) {
      case 'strike': g.moveTo(14, 50); g.lineTo(46, 18); g.moveTo(40, 14); g.lineTo(50, 24); g.moveTo(18, 40); g.lineTo(24, 46); break; // a blade
      case 'volley': for (const y of [16, 32, 48]) { g.moveTo(52, y); g.lineTo(14, y); g.moveTo(22, y - 7); g.lineTo(14, y); g.lineTo(22, y + 7); } break; // three arrows
      case 'slam': g.moveTo(32, 8); g.lineTo(32, 42); g.moveTo(20, 30); g.lineTo(32, 44); g.lineTo(44, 30); g.moveTo(10, 54); g.lineTo(54, 54); break; // down onto the ground
      case 'venom': g.moveTo(32, 8); g.bezierCurveTo(20, 28, 14, 36, 22, 48); g.bezierCurveTo(28, 58, 40, 58, 44, 48); g.bezierCurveTo(50, 36, 44, 28, 32, 8); break; // a drop
      case 'stun': g.moveTo(38, 6); g.lineTo(20, 34); g.lineTo(34, 34); g.lineTo(26, 58); g.lineTo(46, 26); g.lineTo(32, 26); g.lineTo(38, 6); break; // a bolt
      case 'charge': g.moveTo(36, 12); g.lineTo(16, 32); g.lineTo(36, 52); g.moveTo(52, 12); g.lineTo(32, 32); g.lineTo(52, 52); break; // charging at you
      case 'note': g.moveTo(24, 46); g.lineTo(24, 12); g.lineTo(46, 8); g.lineTo(46, 40); break; // a lute note
    }
  };
  path(); g.strokeStyle = 'rgba(10,8,20,.9)'; g.lineWidth = 13; g.stroke(); if (kind === 'venom' || kind === 'stun') { g.fillStyle = 'rgba(10,8,20,.9)'; g.fill(); }
  path(); g.strokeStyle = '#fff'; g.lineWidth = 6; g.stroke(); if (kind === 'venom' || kind === 'stun') { g.fillStyle = '#fff'; g.fill(); }
  if (kind === 'note') { g.fillStyle = '#fff'; for (const [x, y] of [[18, 48], [40, 42]]) { g.beginPath(); g.ellipse(x, y, 8, 6, -0.4, 0, 6.283); g.fill(); } }
  return c;
}
const KIND_NAME: Record<TelegraphKind, string> = { strike: 'Strike', volley: 'Volley', slam: 'Slam', venom: 'Venom', stun: 'Stun', charge: 'Charge' };
const ease = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
const backOut = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const MUSIC: MusicId[] = BAND_KEYS.map((k) => `music-${k}` as MusicId);
const bandKeyOf = (bi: number): BandKey => BAND_KEYS[Math.max(0, Math.min(5, bi))];
// STATUS (order 124): each party debuff's look and its callout.
type StatusId = 'burn' | 'acid' | 'frozen' | 'weaken';
const STATUS_IDS: readonly StatusId[] = ['burn', 'acid', 'frozen', 'weaken'];
const STATUS_LOOK: Record<StatusId, { col: number; tint: number; call: string; css: string }> = {
  burn: { col: 0xff7a2a, tint: 0xff9a50, call: 'BURNING!', css: '#ff9a3a' },
  acid: { col: 0x7aff5a, tint: 0x7ee05a, call: 'ACID!', css: '#8dff6a' },
  frozen: { col: 0x9ad8ff, tint: 0x6aa8ff, call: 'FROZEN!', css: '#a8e0ff' },
  weaken: { col: 0x9a7ae0, tint: 0xa898c8, call: 'WEAKENED!', css: '#c0a8ff' },
};
const lerpCh = (a: number, b: number, t: number, s: number): number => { const x = (a >> s) & 255; return Math.round(x + (((b >> s) & 255) - x) * t) << s; };
const lerpCol = (a: number, b: number, t: number): number => lerpCh(a, b, t, 16) | lerpCh(a, b, t, 8) | lerpCh(a, b, t, 0);
const NO_STATUS: readonly { id: string; kind: string; stacks: number }[] = [];
const ABILITY_COL: Record<string, number> = { overdrive: 0x8ff5e6, goldRush: 0xffd24a, skyfall: 0xffb070 };

type Img = Phaser.GameObjects.Image;
type Spr = Phaser.GameObjects.Sprite;
type Tile = Phaser.GameObjects.TileSprite;

interface P {
  img: Img; on: boolean; vx: number; vy: number; g: number; drag: number; spin: number; age: number; life: number;
  s0: number; s1: number; a0: number; fade: number; tx: number; ty: number; x0: number; y0: number; travel: boolean; arrive: number;
  /** Projectiles: arc height (px, a lob; the sprite follows its tangent), a light trail, and a y stretch (a lightning bolt). */
  arc: number; trail: boolean; stretch: number;
  /** A shot at a crew member (index), or -1 for a shot at a foe (foe = its index; the strike that threw a shot at the crew in atk). */
  tag: number; foe: number; atk: Attack | null;
}
interface Foe {
  i: number; slot: number; used: boolean; alive: boolean; max0: number; wave: number; sid: string; kind: EnemyKind; boss: boolean; name: string;
  /** Column: back row, row scale, draw depth, home x, the column's width. */
  back: boolean; rowS: number; d: number; hx: number; allot: number;
  spr: Spr; out: Spr; shadow: Img; halo: Img; cores: Img[]; coreGlow: Img[]; crackA: Img; crackB: Img; tgFx: Img[]; tgRing: Img;
  track: Phaser.GameObjects.Graphics; ghostBar: Img; fillBar: Img; shine: Img; trackKey: string; barCol: number; bx: number; by: number; bw: number; bh: number;
  eTex: number; eBox: number; eAnchor: number; eScale0: number; sockets: [number, number][]; art: boolean; artId?: string; flashCol: number; coreTint: number;
  coreRel: Float32Array; baseScale: number; dispW: number; dispH: number; half: number; x: number; cy: number;
  spawnK: number; slideT: number; slideFrom: number; slideX: number; delay: number; kx: number; squash: number; hitT: number; flashOn: boolean; coreFlare: number;
  strikeX: number; strikeSq: number; tgX: number; tgSq: number; tgUp: number; ratio: number; ghost: number; hp: number; maxHp: number; focused: boolean; fk: number;
  tg: Telegraph; atk: Attack | null; crack: [number, number]; tintVer: number;
  /** The wind-up: its kind glyph over the head and a glow of the kind's colour behind it; attacks thrown (elites: every 3rd is a special);
   *  the death launch (0..1, -1 = none) and its spin direction. */
  glyph: Img; wgl: Img; atkN: number; dieT: number; dieDir: number;
  /** The top of its name tag (numbers stack above it, never on it) and the next number lane (0..2). */
  tagTop: number; lane: number; tagX0: number; tagX1: number;
  /** The painted columns of its art (fractions of the frame width). */
  pl: number; pr: number;
  /** What the bar images last showed (alpha, HP ratio, ghost, layout key). */
  barA: number; barR: number; barG: number; barK: string;
}
interface Stack {
  base: Img; far: Tile; mid: Tile; sea: Tile; ledge: Tile; pk: number; band: BandKey; a: number; artGround: number | null; artH: number;
  /** The art set it shows (v0.3: the stage's set when the manifest has it, else the band's) and the era's far layer set ('' = its own). */
  set: string; eraFar: string; nearH: number;
  /** Art only: far/mid texture heights, the parallax travel 0..1 (bg-layout.ts), and whether the near art has a walkable surface. */
  farTexH: number; midTexH: number; u: number; solid: boolean;
}
interface Crew { spr: Spr; shadow: Img; base: number; id: string; shown: number; lunge: number; next: number; period: number; fx: number; fy: number; fs: number; row: number;
  /** How it attacks, the v0.3 ally it shows ('' = a legacy crew member), its art tint, and the foe index its swing is aimed at. */
  style: Style; ally: string; tint: number; aim: number;
  /** A white impact flash (s left) and the attacks thrown (every 4th is the named special). */
  wf: number; specN: number;
  /** Dash body language: forward lean (rad) and squash (-1) / stretch (+1). */
  lean: number; sq: number;
  /** Dash: px it travels, whether this swing already struck, afterimage timer. Flinch (an enemy hit on the crew): 0..1, knock px, tint state. */
  reach: number; struck: boolean; gAcc: number; fl: number; fk: number; tintMode: number; tintVer: number; dn: number; dnOn: boolean;
  /** The hit tint: > 0 tinted, counting below 0 as its cooldown (HIT_GAP). */
  ht: number }

export class SkyScene extends Phaser.Scene {
  private c: SceneCtx;
  ready = false;
  // layout
  private W = 402; private H = 400; private k = 1; private ex = 270; private ey = 200; private groundY = 320; private hudTop = 48;
  private lastHud = ''; private frame = 0; private t = 0;
  // generation
  private jobs: (() => void)[] = [];
  private canvasKeys = new Set<string>();
  private sockets = new Map<string, [number, number][]>();
  // sky
  private front!: Stack; private back!: Stack; private fadeK = 1; private fading = false;
  private scroll = 0; private drift = 0; private bandIdx = -1; private pal: Palette = paletteFor(0);
  // graphics settings + the FX layers they drive
  private g: ResolvedGfx = resolveGfx(DEFAULT_GFX, false); private glowNow: GlowLevel = 'low'; private fxCap = 135;
  private weather!: Weather; private post!: Post; private hit = new HitStop();
  private impact!: Img; private impactT = 0; private punch = 0; private punched = false;
  private flashImg!: Img; private bigFlash = 0; private bigFlashLife = 1;
  // enemies (a group of foes; see the enemies section)
  private foes: Foe[] = []; private rune!: Img; private focusRing!: Img;
  private ring!: Phaser.GameObjects.Graphics; private aura!: Img;
  private ringDrawn = false; private ekey = -1; private alive = false; private needSpawn = true; private guardian = false; private keeper = false;
  private killDark = 0; private kickX = 0; private vfx!: BossVfx;
  // crew + fx
  private crew: Crew[] = [];
  /** THE ground line for this band: the procedural ledge top, or the near layer's groundY when its art has one. */
  private groundLine = 320;
  private climberClass: ClassId | '' = ''; private emblem!: Img;
  // the dragon pet
  private dragon!: Spr; private dragonShadow!: Img; private dragonLookNow: DragonLook | '' = ''; private dragonShown = 0;
  private dragonX = 0; private dragonY = 0; private dragonAnchor = 0.5; private dragonSize = 0; private dragonPop = 0; private wobble = 0; private hatchFlash = 0;
  private pool: P[] = []; private poolHead = 0;
  // motion: afterimages, the enemy's slide-in / strike, the camera nudge, the party-down state and the update-cost ring
  private ghosts: Img[] = []; private ghostAge = new Float32Array(GHOSTS).fill(GHOST_LIFE); private ghostHead = 0;
  private nudge = 0; private stopUntil = 0; private stumble = 0;
  // the foes' attacks live on each Foe (tg, atk); reticles and KO swirls are per crew place
  private reticles: Img[] = []; private ko: Img[] = [];
  private down = 0; private downOn = false; private downFloor = -1; private downFlashed = false;
  private updMs = new Float32Array(240); private updN = 0;
  // day / night: the sky phase blends toward its target over ~4 s; tints grade the backgrounds and the units; stars, moon, fireflies are pooled
  private sp = new Float32Array(P_N); private st = new Float32Array(P_N); private skyMoving = false; private skySet = false;
  private skyPhase: SkyPhase = 'day'; private skyT = 0.5; private skyMoon: MoonPhase = 'waxing'; private dim = 1; private gradeVer = 0; private unitCol = 0xffffff; private bgCol = 0xffffff; private postNight = -1;
  private stars: Img[] = []; private moonImg!: Img; private moonHalo!: Img; private glowA!: Img; private glowB!: Img; private ff: Img[] = []; private motes: Img[] = []; private wisps: Img[] = [];
  private ffP = new Float32Array(FF * 4); private moteP = new Float32Array(MOTES * 3); private wispP = new Float32Array(WISPS * 3); private ffMode = -1;
  private slow = 1; private slowT = 0; private lastTapMs = 0; private overdrive = 0; private rush = 0; private skyfallT = 0; private skyAcc = 0; private rushAcc = 0;
  private critShake = 0;
  // assets
  private manifest: AssetManifest | null = null;
  private asked = new Set<string>(); private artReady = new Set<string>(); private bgReady = new Set<string>(); private bgPending = new Map<string, number>();
  readonly loaded = new Set<string>(); readonly failed = new Set<string>();

  constructor(ctx: SceneCtx) { super('sky'); this.c = ctx; }

  // ---------- textures ----------
  private tex(key: string, make: () => HTMLCanvasElement): void {
    if (this.textures.exists(key)) return;
    const t = this.textures.addCanvas(key, make());
    if (t) this.canvasKeys.add(key);
  }
  private feetCache = new Map<string, number>();
  /** Procedural textures: the lowest opaque row (alpha > 24) as a 0..1 fraction of the texture height, so their feet land on the
   *  ground line exactly like an art sprite's manifest anchor does. */
  private feet(key: string): number {
    let f = this.feetCache.get(key);
    if (f !== undefined) return f;
    f = 0.95;
    try {
      const c = this.textures.get(key).getSourceImage() as HTMLCanvasElement, d = c.getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, c.width, c.height).data;
      if (d) { let y = c.height - 1; while (y > 0 && !d.subarray((y * c.width) * 4, ((y + 1) * c.width) * 4).some((v, i) => i % 4 === 3 && v > 24)) y--; f = (y + 1) / c.height; }
    } catch { /* unreadable pixels: keep the default */ }
    this.feetCache.set(key, f);
    return f;
  }
  /** The painted columns of a texture's first frame (alpha > 24) as [left, right] fractions of the frame width, measured once on a
   *  64 px copy: the true right edge keeps big art on screen (sentinel art fills more of its box than the old 92% rule assumed). */
  private paintCols = new Map<string, [number, number]>();
  private painted(key: string, fw: number, fh: number): [number, number] {
    let v = this.paintCols.get(key);
    if (v) return v;
    v = [0.04, 0.96];
    try {
      const img = this.textures.get(key).getSourceImage() as CanvasImageSource, W = 64, H = Math.max(8, Math.round((64 * fh) / Math.max(1, fw)));
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (g) {
        g.drawImage(img, 0, 0, fw, fh, 0, 0, W, H);
        const d = g.getImageData(0, 0, W, H).data;
        let l = W, r = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 24) { if (x < l) l = x; if (x + 1 > r) r = x + 1; }
        if (r > l) v = [l / W, r / W];
      }
    } catch { /* unreadable: keep the default */ }
    this.paintCols.set(key, v);
    return v;
  }
  private fx(k: FxKey): string { const key = `fx-${k}`; this.tex(key, () => paintFx(k)); return key; }
  private bandTextures(pk: number, bi: number, sync: boolean): void {
    const p = paletteFor(bi);
    const steps: (() => void)[] = [
      () => this.tex(`sky-${pk}`, () => paintSky(p)), () => this.tex(`far-${pk}`, () => paintFar(p, pk * 7 + 1)),
      () => this.tex(`mid-${pk}`, () => paintMid(p, pk * 7 + 2)), () => this.tex(`sea-${pk}`, () => paintSea(p, pk * 7 + 3)),
      () => this.tex(`ledge-${pk}`, () => paintLedge(p, pk * 7 + 4)),
      () => this.enemyTex(pk, bi, 1), () => this.enemyTex(pk, bi, 2),
    ];
    if (sync) steps.forEach((s) => s()); else this.jobs.push(...steps);
  }
  private bandReady(pk: number): boolean { return ['sky', 'far', 'mid', 'sea', 'ledge'].every((n) => this.textures.exists(`${n}-${pk}`)); }
  private enemyTex(pk: number, bi: number, variant: 1 | 2): string {
    const key = `sen-${pk}-${variant}`;
    if (!this.textures.exists(key)) { const a = paintSentinel(paletteFor(bi), variant, pk * 13 + variant); this.tex(key, () => a.canvas); this.sockets.set(key, a.sockets); }
    return key;
  }
  private guardianTex(pk: number, bi: number, slot: number): string {
    const key = `grd-${pk}-${slot}`;
    if (!this.textures.exists(key)) { const a = paintGuardian(paletteFor(bi), slot, pk * 17 + slot * 5 + 3); this.tex(key, () => a.canvas); this.sockets.set(key, a.sockets); }
    return key;
  }

  // ---------- create ----------
  create(): void {
    const cam = this.cameras.main;
    cam.setBackgroundColor('#0a1020');
    for (const k of ['glow', 'spark', 'ring', 'shard0', 'shard1', 'shard2', 'streak', 'bolt', 'slash', 'rune', 'crackS1', 'crackS2', 'crackG1', 'crackG2', 'mote'] as FxKey[]) this.fx(k);
    for (const id of LEGACY_UNITS) this.tex(`crew-${id}`, () => paintCrew(id));
    for (const kd of ['strike', 'volley', 'slam', 'venom', 'stun', 'charge', 'note'] as const) this.tex(`glyph-${kd}`, () => paintGlyph(kd));
    this.tex('fx-px', () => { const c = document.createElement('canvas'); c.width = c.height = 4; const g = c.getContext('2d'); if (g) { g.fillStyle = '#fff'; g.fillRect(0, 0, 4, 4); } return c; });
    for (const c of CLASS_IDS) this.tex(`crew-climber-${c}`, () => paintCrew('climber', CLASS_TINT[`climber-${c}`]));
    for (const l of ['egg', 'hatchling', 'drake', 'sky'] as DragonLook[]) this.tex(`dragon-${l}`, () => paintDragon(l));
    this.tex('fx-shadow', paintShadow);
    const mkStack = (depth: number): Stack => ({
      base: this.add.image(0, 0, 'fx-glow').setOrigin(0, 0).setDepth(depth),
      far: this.add.tileSprite(0, 0, 8, 8, 'fx-glow').setOrigin(0, 0).setDepth(depth + 1),
      mid: this.add.tileSprite(0, 0, 8, 8, 'fx-glow').setOrigin(0, 0).setDepth(depth + 2),
      sea: this.add.tileSprite(0, 0, 8, 8, 'fx-glow').setOrigin(0, 0).setDepth(depth + 3),
      ledge: this.add.tileSprite(0, 0, 8, 8, 'fx-glow').setOrigin(0, 0).setDepth(depth + 4),
      pk: -1, band: 'meadow', a: 1, artGround: null, artH: 0, farTexH: 1024, midTexH: 1024, u: RISE_U, solid: true, set: 'meadow', eraFar: '', nearH: 0,
    });
    this.front = mkStack(-40);
    this.back = mkStack(-30);
    this.setStackAlpha(this.back, 0);
    this.weather = new Weather(this, (k) => this.fx(k));
    this.post = new Post(this);
    // enemy parts: a pool of MAX_FOES foes (made once), the boss rune, the focus ring under the focused foe
    this.rune = this.add.image(0, 0, 'fx-rune').setBlendMode(ADD).setDepth(1).setVisible(false);
    this.focusRing = this.add.image(0, 0, 'fx-ring').setBlendMode(ADD).setDepth(1.45).setTint(FOCUS_COL).setVisible(false);
    for (let i = 0; i < MAX_FOES; i++) this.foes.push(this.mkFoe(i));
    this.lead = this.foes[0];
    this.impact = this.add.image(0, 0, 'fx-glow').setDepth(4.5).setVisible(false);
    this.flashImg = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(9).setVisible(false);
    this.ring = this.add.graphics().setDepth(8);
    this.aura = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(4).setAlpha(0);
    this.emblem = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(4.8).setAlpha(0);
    this.dragonShadow = this.add.image(0, 0, 'fx-shadow').setDepth(4.6).setTint(0x000000).setAlpha(0);
    this.dragon = this.add.sprite(0, 0, 'dragon-egg').setDepth(4.8).setVisible(false); // behind both crew rows
    // crew
    const slots: [number, number, number, number][] = [[0.4, 0, 1, 0], [0.27, 0, 0.95, 0], [0.335, -11, 0.86, 1], [0.14, 0, 0.95, 0], [0.205, -11, 0.86, 1], [0.075, -11, 0.86, 1]];
    LEGACY_UNITS.forEach((id, i) => {
      const spr = this.add.sprite(0, 0, `crew-${id}`).setOrigin(0.5, this.feet(`crew-${id}`)).setDepth(5 + (slots[i][3] ? 0 : 0.5));
      if (slots[i][3]) spr.setTint(0xd0d6ee);
      const shadow = this.add.image(0, 0, 'fx-shadow').setDepth(4.7).setTint(0x000000).setAlpha(0);
      this.crew.push({ spr, shadow, base: 0.5, id, shown: i === 0 ? 1 : 0, lunge: 0, next: rnd(0.2, 1), period: 0.85 + i * 0.12, fx: slots[i][0], fy: slots[i][1], fs: slots[i][2], row: slots[i][3], style: LEGACY_STYLE[i], ally: '', tint: 0xffffff, aim: 0, wf: 0, specN: 0, lean: 0, sq: 0, reach: 0, struck: true, gAcc: 0, fl: 0, fk: 0, tintMode: 0, tintVer: -1, dn: 0, dnOn: false, ht: -1 });
      spr.setVisible(i === 0);
    });
    for (let i = 0; i < GHOSTS; i++) this.ghosts.push(this.add.image(0, 0, 'fx-glow').setDepth(4.9).setVisible(false));
    for (let i = 0; i < P_N; i++) this.sp[i] = this.st[i] = 0;
    for (let i = 0; i < 6; i++) this.sp[P_BR + i] = this.st[P_BR + i] = 1;
    this.sp[P_SHAD] = this.st[P_SHAD] = 1;
    this.tex('phase-glow', paintPhaseGlow);
    for (let i = 0; i < 3; i++) { this.tex(`stars-${i}`, () => paintStars(11 + i * 7, [150, 110, 80][i])); this.stars.push(this.add.image(0, 0, `stars-${i}`).setOrigin(0, 0).setDepth(-25.5).setVisible(false)); }
    this.glowA = this.add.image(0, 0, 'phase-glow').setOrigin(0, 0).setBlendMode(ADD).setDepth(-25.8).setVisible(false);
    this.glowB = this.add.image(0, 0, 'phase-glow').setOrigin(0, 0).setFlipY(true).setBlendMode(ADD).setDepth(-25.8).setVisible(false);
    this.moonHalo = this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(-25.45).setTint(0xcfe0ff).setVisible(false);
    this.tex('moon-waxing', () => paintMoon('waxing'));
    this.moonImg = this.add.image(0, 0, 'moon-waxing').setDepth(-25.4).setVisible(false);
    { const r = prng(101); for (let i = 0; i < FF; i++) { this.ffP[i * 4] = r(); this.ffP[i * 4 + 1] = r(); this.ffP[i * 4 + 2] = r() * 6.28; this.ffP[i * 4 + 3] = 0.5 + r() * 0.9; this.ff.push(this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(3).setVisible(false)); }
      for (let i = 0; i < MOTES; i++) { this.moteP[i * 3] = r(); this.moteP[i * 3 + 1] = r(); this.moteP[i * 3 + 2] = 0.6 + r() * 0.8; this.motes.push(this.add.image(0, 0, 'fx-glow').setBlendMode(ADD).setDepth(3.1).setTint(0xdfe8ff).setVisible(false)); }
      for (let i = 0; i < WISPS; i++) { this.wispP[i * 3] = r(); this.wispP[i * 3 + 1] = r(); this.wispP[i * 3 + 2] = 0.5 + r(); this.wisps.push(this.add.image(0, 0, 'fx-glow').setDepth(3.2).setTint(0x5a2a8a).setVisible(false)); } }
    for (let i = 0; i < 6; i++) this.reticles.push(this.add.image(0, 0, 'fx-ring').setBlendMode(ADD).setDepth(9).setTint(0xff4a3a).setVisible(false));
    for (let i = 0; i < 12; i++) this.ko.push(this.add.image(0, 0, 'fx-spark').setBlendMode(ADD).setDepth(9).setTint(0xffe27a).setVisible(false));
    this.post.attach([...this.crew.map((c) => c.spr), this.dragon], this.foes.map((f) => f.spr));
    this.vfx = vfxOf(this, 'high');
    this.vfx.introHost = this.c.top ?? null;
    this.vfx.onSkip = () => { if (this.introUntil > performance.now()) { this.introUntil = 0; this.introSkipped++; } };
    this.scale.on('resize', () => this.relayout(true));
    this.game.renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL, () => {
      for (const key of this.canvasKeys) { const t = this.textures.get(key); if (t && 'refresh' in t) (t as Phaser.Textures.CanvasTexture).refresh(); }
    });
    this.load.on('filecomplete', (key: string) => this.onLoaded(key));
    this.load.on('loaderror', (f: { key: string }) => this.onFailed(f.key));
    const v = this.c.host.view();
    this.bandIdx = v.bandIndex;
    this.relayout(true);
    this.front.u = bandU(v.floor); // no rise on boot
    this.setStack(this.front, v.bandIndex);
    this.front.a = 1; this.setStackAlpha(this.front, 1);
    this.pal = paletteFor(v.bandIndex);
    this.post.setBand(v.bandIndex);
    this.prefetch(v);
    this.ready = true;
    this.applyGfx();
    void this.c.manifest.then((m) => this.setManifest(m)).catch(() => {});
  }

  // ---------- layout ----------
  relayout(force = false): void {
    const m = this.c.measure();
    const key = `${m.w}|${m.h}|${m.hudTop}|${m.hudClear}|${m.hudClearR}|${m.hudGap?.top}|${m.hudGap?.bottom}|${m.hudBottom}|${m.gold?.x}|${m.gold?.y}|${m.focus}|${m.ctrls?.map((c) => `${c.x0 | 0},${c.y0 | 0}`).join(';')}`;
    if (!force && key === this.lastHud) return;
    this.lastHud = key;
    this.focusOn = m.focus;
    if (this.g.reduceMotion) this.focusK = m.focus ? 1 : 0;
    this.applyLayout(m);
  }
  private focusOn = false; private focusK = 0; private lastM: Measure | null = null;
  /** Battle Focus tween (about 300 ms): re-lays the fight from the last measurement, no DOM reads. */
  private updateFocus(dtReal: number): void {
    const want = this.focusOn ? 1 : 0;
    if (this.focusK === want || !this.lastM) return;
    const d = dtReal / FOCUS_S;
    this.focusK = want > this.focusK ? Math.min(1, this.focusK + d) : Math.max(0, this.focusK - d);
    this.applyLayout(this.lastM);
  }
  private applyLayout(m: Measure): void {
    this.lastM = m;
    const W = (this.W = m.w), H = (this.H = m.h);
    const cam = this.cameras.main, z = this.c.dpr();
    cam.setSize(this.scale.width, this.scale.height);
    cam.setZoom(z);
    cam.centerOn(W / 2, H / 2);
    const wide = (this.wide = W > H * 1.15), SW = (this.SW = Math.min(W, STAGE_ASPECT * H)), sx0 = (this.sx0 = (W - SW) / 2);
    const top = (this.hudTop = m.hudTop), bottom = wide ? Math.min(H - m.hudBottom, H * 0.8 + 4) : H - m.hudBottom;
    const span = bottom - top, kNorm = Math.max(0.7, Math.min(1.1, span / 280)), fe = ease(this.focusK);
    // k by the battle's height (capped by the stage width the party needs and by the room under the HUD); never below the v0.2 k
    const kH = ((wide ? CREW_H_WIDE : CREW_H_PHONE) * H) / CREW_PX, kW = SW / 230, kRoom = (bottom - 4 - m.hudClear - 34) / (CREW_PX * 1.15);
    const kBase = Math.max(kNorm, Math.min(kH, kW, kRoom));
    // Battle Focus: the units grow (phones up to FOCUS_K and 1.4x, never past the height or the width; desktop +20%)
    const kFoc = wide ? Math.max(kBase, Math.min(kBase * 1.2, (bottom - top) / (CREW_PX * 1.5))) : Math.max(kBase, Math.min(Math.max(FOCUS_K, kBase * 1.4), span / 280 * 1.2, (W - 6 - W * 0.71) / 66.2));
    const k = (this.k = kBase + (kFoc - kBase) * fe);
    this.fxK = Math.max(1, k / 1.1); this.nearK = wide ? Math.max(1, Math.min(2.5, k / 1.6)) : 1;
    this.groundY = bottom - 4;
    this.groundLine = this.groundY; // the ledge texture's top surface lands exactly here (see layoutStack)
    // A short battle area (375x667: ~70 px between the HUD and the ground) cannot stack total, bar and enemy: the enemy takes
    // the band's full height and its total + bar move to a side column (compact).
    const clear0 = Math.max(top, Math.min(m.hudClear, H * 0.4));
    // QA D01/D26: the move callouts own a lane right under the HUD; tags, bars, totals and numbers all start below it
    this.callY = clear0 + calloutLaneH(Math.max(0.8, Math.min(3, k / 1.1)));
    this.clear = this.group ? this.callY + 2 : clear0; // the v0.1/v0.2 view (tests, legacy saves) keeps its old rows
    this.layGroup = this.group;
    this.clearR = Math.max(top, Math.min(m.hudClearR, this.clear));
    // v0.1/v0.2 only: a v0.3 group's lone boss in the side-column layout put its bar, tag, total and crits in one pile at its feet (QA D01)
    this.compact = !this.group && this.focusK === 0 && this.groundY - clear0 < COMPACT_BAND;
    this.ex = wide ? sx0 + SW * 0.68 : W * (this.compact ? 0.62 : 0.68 + 0.03 * fe);
    this.xR = wide ? sx0 + SW * 0.93 : W - 6; // the right edge painted art may reach
    // a group's columns never stand under GUARD / the Atlas star where they rise into the fight (QA D05); a lone foe (a big boss) keeps
    // the full width: shrinking it to clear the button made the Keeper a third smaller (battle-v03 'stands tall')
    this.xRg = foeRightEdge(this.xR, m.ctrls, W * 0.5, this.groundY - 0.6 * (this.groundY - this.clear), this.groundY);
    this.ey = Math.min(top + 66 + RING_R * k, this.groundY - 118 * k); // until the first spawn places the enemy on the ground
    for (const s of [this.front, this.back]) this.layoutStack(s);
    this.weather.layout(W, H, this.groundY, top);
    this.post.layout(W, H);
    const cs = 0.5 * k;
    for (const c of this.crew) { c.spr.setScale(cs * c.fs); c.spr.setPosition(this.cx(c.fx), this.groundLine); }
    this.aura.setPosition(this.crew[0].spr.x, this.crew[0].spr.y - 28 * k).setScale(0.7 * k); // R2: 1.6k (~720 px on desktop) was the cyan-white disc over the lead foe during Overdrive
    this.gold = m.gold; this.hudGap = m.hudGap; this.ctrls = m.ctrls ?? [];
    // the callout lane's free x range: left of the controls on the right, right of the chips on the left that stand in it
    this.callX0 = 0; this.callX1 = W;
    for (const c of this.ctrls) if (c.y0 < this.callY && c.y1 > clear0) { if ((c.x0 + c.x1) / 2 < W / 2) this.callX0 = Math.max(this.callX0, c.x1); else this.callX1 = Math.min(this.callX1, c.x0); }
    this.layoutFoes();
    for (const f of this.foes) if (f.alive) { this.placeFoe(f); f.trackKey = ''; }
    this.layoutSkyPhase();
    this.feelLayout();
    this.vfx?.layout(clear0 + 2, k / 1.1); // a signature caption shows in the callout lane (and holds it)
    this.tagsDirty = true;
  }
  private layGroup = false; private callY = 76; private callX0 = 0; private callX1 = 402; private ctrls: NonNullable<Measure['ctrls']> = [];
  private wide = false; private SW = 402; private sx0 = 0; private xR = 396; private xRg = 396; private fxK = 1; private nearK = 1;
  /** A crew place (a share of the width on phones) on the stage: landscape packs the party into the left-middle (about 20-46%). */
  private cx(fx: number): number { return this.wide ? this.sx0 + this.SW * (this.party ? fx * 0.92 : 0.2 + (fx - 0.075) * 0.77) : this.W * fx; }
  private clear = 48; private clearR = 48; private compact = false; private gold: Measure['gold'] = null; private hudGap: Measure['hudGap'] = null; private remeasure = 0;
  private layoutStack(s: Stack): void {
    const W = this.W, H = this.H;
    s.base.setDisplaySize(W, H);
    if (s.artH > 0) this.placeArt(s, true);
    else { s.far.setPosition(0, 0).setSize(W, H); s.mid.setPosition(0, 0).setSize(W, H); }
    this.placeNear(s);
    const nk = this.nearK; // big screens: the walkway grows with the units (never a thin strip under 300 px crew)
    s.ledge.setTileScale(0.5 * nk, 0.5 * nk).setSize(W, 40 * nk).setPosition(0, this.groundY - 3 * nk); // the ledge texture's top surface (y 6 of 80 at 0.5) = groundY
  }
  /** The near layer: procedural sea, or the art's near layer. Art with a groundY puts its walkable surface exactly on
   *  the ground line and replaces the procedural ledge, so there is one ground per band. */
  private placeNear(s: Stack): void {
    if (s.artH > 0) {
      s.artH = Math.round(s.nearH * ART_SCALE * this.nearK); s.sea.setTileScale(ART_SCALE * this.nearK, ART_SCALE * this.nearK);
      const top = s.artGround !== null ? this.groundLine - s.artGround * s.artH : this.groundY + 70 - s.artH;
      // one texture tall, inset a texel at both edges so filtering never pulls in the opposite edge (no vertical tiling)
      s.sea.setSize(this.W, s.artH - EDGE_TEXELS * 2 * ART_SCALE * this.nearK).setPosition(0, Math.round(top) + EDGE_TEXELS * ART_SCALE * this.nearK);
      s.sea.tilePositionY = EDGE_TEXELS;
    } else s.sea.setSize(this.W, 170).setPosition(0, this.groundY + 70 - 170);
  }
  /** Art far/mid: sized and moved as whole layers inside their slack, never tiled vertically (bg-layout.ts). */
  private placeArt(s: Stack, full: boolean): void {
    const P = artPlace(this.H, s.farTexH, s.midTexH, s.u);
    if (full) {
      s.far.setTileScale(P.scale, P.scale).setSize(this.W, P.far.h); s.far.tilePositionY = P.far.tileY;
      s.mid.setTileScale(P.scale, P.scale).setSize(this.W, P.mid.h); s.mid.tilePositionY = P.mid.tileY;
    }
    s.far.y = P.far.y; s.mid.y = P.mid.y;
  }
  /** Glow Low bakes the band's grade + vignette into the sky texture itself (zero per-frame cost); High draws it as an overlay. */
  private skyKey(pk: number): string {
    if (this.glowNow !== 'low' || this.g.grading === false) return `sky-${pk}`;
    const key = `skyg-${pk}`;
    if (!this.textures.exists(key) && this.textures.exists(`sky-${pk}`)) {
      const src = this.textures.get(`sky-${pk}`).getSourceImage() as HTMLCanvasElement;
      this.tex(key, () => gradeSky(src, bandLook(Math.min(pk, 5))));
    }
    return this.textures.exists(key) ? key : `sky-${pk}`;
  }
  private setStackAlpha(s: Stack, a: number): void {
    s.a = a;
    for (const o of [s.base, s.far, s.mid, s.sea, s.ledge]) o.setAlpha(a).setVisible(a > 0.003);
    if (s.artGround !== null && s.solid) s.ledge.setVisible(false); // sparse near art (Storm: rods only) keeps the stone ledge
  }

  // ---------- sky ----------
  private setStack(s: Stack, bi: number): void {
    const pk = palKey(bi), p = paletteFor(bi);
    if (!this.bandReady(pk)) this.bandTextures(pk, bi, true);
    s.pk = pk; s.band = bandKeyOf(bi);
    const bgs = this.manifest?.backgrounds as Record<string, unknown> | undefined;
    s.set = this.stageBgNow && bgs?.[this.stageBgNow] ? this.stageBgNow : s.band;
    s.eraFar = this.eraFarNow && bgs?.[this.eraFarNow] ? this.eraFarNow : '';
    this.requestBg(s.set); if (s.eraFar) this.requestBg(s.eraFar);
    s.base.setTexture(this.skyKey(pk));
    this.applyStackArt(s, pk);
    s.ledge.setTexture(`ledge-${pk}`).setTileScale(0.5 * this.nearK, 0.5 * this.nearK);
    this.layoutStack(s);
    void p;
  }
  private applyStackArt(s: Stack, pk: number): void {
    const bgs = this.manifest?.backgrounds as Record<string, BackgroundAsset | undefined> | undefined;
    const bg = this.bgReady.has(s.set) ? bgs?.[s.set] : undefined;
    if (bg && this.textures.exists(`bg:${s.set}:0`)) {
      const L = bg.layers;
      const set = (t: Tile, i: number, scale: number) => { const l = L[Math.min(i, L.length - 1)]; t.setTexture(`bg:${s.set}:${Math.min(i, L.length - 1)}`).setTileScale(scale, scale); return l; };
      s.farTexH = set(s.far, 0, ART_SCALE).h;
      const ef = s.eraFar && this.bgReady.has(s.eraFar) ? bgs?.[s.eraFar] : undefined; // an era swaps the far sky layer for its own
      if (ef && this.textures.exists(`bg:${s.eraFar}:0`)) { s.far.setTexture(`bg:${s.eraFar}:0`).setTileScale(ART_SCALE, ART_SCALE); s.farTexH = ef.layers[0].h; }
      s.midTexH = set(s.mid, Math.min(1, L.length - 1), ART_SCALE).h;
      const near = L[Math.min(2, L.length - 1)];
      set(s.sea, Math.min(2, L.length - 1), ART_SCALE);
      s.nearH = near.h; s.artH = Math.round(near.h * ART_SCALE * this.nearK);
      s.artGround = typeof near.groundY === 'number' && near.groundY >= 0 && near.groundY <= 1 ? near.groundY : null;
      s.solid = this.solidNear(s.set);
      this.placeArt(s, true);
      this.placeNear(s);
      this.setStackAlpha(s, s.a);
      return;
    }
    s.artH = 0;
    s.artGround = null;
    s.solid = true;
    s.far.setTexture(`far-${pk}`).setTileScale(1, 1).setPosition(0, 0).setSize(this.W, this.H);
    s.mid.setTexture(`mid-${pk}`).setTileScale(1, 1).setPosition(0, 0).setSize(this.W, this.H);
    s.sea.setTexture(`sea-${pk}`).setTileScale(1, 1).setSize(this.W, 170).setPosition(0, this.groundY + 70 - 170);
    s.sea.tilePositionY = 0;
  }
  private changeBand(bi: number): void {
    this.bandIdx = bi;
    this.pal = paletteFor(bi);
    if (this.fading) this.endFade();
    this.ffMode = -1;
    this.back.u = this.still() ? bandU(this.c.host.view().floor) : 0; // art layers rise from 0 to the band's place while fading in
    this.setStack(this.back, bi);
    this.back.base.setDepth(-30); this.back.far.setDepth(-29); this.back.mid.setDepth(-28); this.back.sea.setDepth(-27); this.back.ledge.setDepth(-26);
    this.setStackAlpha(this.back, 0);
    this.fadeK = 0; this.fading = true;
    this.post.setBand(bi);
    this.applyGfx();
    if (!this.still()) this.scroll -= 240; // the "rise" (procedural layers; art layers rise through their u, see bg-layout.ts)
    this.relayout(true);
  }
  /** Parallax off or Reduce motion: the sky layers hold still. */
  private still(): boolean { return !this.g.parallax || this.g.reduceMotion; }
  private endFade(): void {
    this.setStackAlpha(this.back, 1);
    this.setStackAlpha(this.front, 0);
    const f = this.front; this.front = this.back; this.back = f;
    const d = (s: Stack, b: number) => { s.base.setDepth(b); s.far.setDepth(b + 1); s.mid.setDepth(b + 2); s.sea.setDepth(b + 3); s.ledge.setDepth(b + 4); };
    d(this.front, -40); d(this.back, -30);
    this.fading = false; this.fadeK = 1;
    this.post.fade(1);
  }
  private updateSky(v: GameView, dtReal: number, dt: number): void {
    if (v.bandIndex !== this.bandIdx) this.changeBand(v.bandIndex);
    if (this.fading) {
      this.fadeK += dtReal / 1.2;
      if (this.fadeK >= 1) this.endFade(); else { this.setStackAlpha(this.back, ease(this.fadeK)); this.post.fade(ease(this.fadeK)); }
    }
    if (!this.still()) {
      const target = v.altitude * 3;
      this.scroll += (target - this.scroll) * Math.min(1, dtReal * 2.2);
      this.drift += dt * (6 + 320 * this.walkK * this.k); // the walk to the next floor: the walkway and the sky scroll past
      const u = bandU(v.floor), ku = Math.min(1, dtReal * 2.2);
      if (this.front.artH > 0) this.front.u += (u - this.front.u) * ku;
      if (this.back.artH > 0) this.back.u += (u - this.back.u) * ku;
      this.parallax(this.front); this.parallax(this.back);
    }
    this.weather.update(dt, dtReal, performance.now(), this.g.reduceFlashing, this.overdrive || this.rush ? 14 : 0, { glow: this.glowNow === 'off' ? 0 : 1 });
  }

  private parallax(s: Stack): void {
    if (s.a <= 0.003) return;
    s.far.tilePositionX = this.drift * 0.25; s.mid.tilePositionX = this.drift * 0.8; s.sea.tilePositionX = this.drift * 1.6; s.ledge.tilePositionX = this.drift * 1.6 / Math.max(0.01, s.ledge.tileScaleX * 2);
    if (s.artH > 0) this.placeArt(s, false); // art: the whole layer moves inside its slack, the texture never wraps
    else { s.far.tilePositionY = -this.scroll * 0.14; s.mid.tilePositionY = -this.scroll * 0.4; } // procedural textures tile both ways
  }

  // ---------- enemies: a group of 1-4 foes from v.enemies; the v0.1/v0.2 view is a group of one (enemyList) ----------
  private artFor(id: string): { key: string; a: SpriteAsset } | null {
    const a = this.manifest?.sprites[id as SpriteId];
    return a && this.artReady.has(id) && this.drawable(`art:${id}`) ? { key: `art:${id}`, a } : null;
  }
  /** A texture that really has pixels (never draw a blank: a missing or 0-size source falls back to the next art). */
  private drawable(key: string): boolean {
    if (!this.textures.exists(key)) return false;
    const src = this.textures.get(key).getSourceImage() as { width?: number; height?: number; naturalWidth?: number };
    return (src.naturalWidth ?? src.width ?? 0) > 1 && (src.height ?? 0) > 1;
  }
  private mkFoe(i: number): Foe {
    const im = (tex: string, blend: number = NORMAL) => this.add.image(0, 0, tex).setBlendMode(blend).setVisible(false);
    const bar = (d: number) => im('fx-px').setOrigin(0, 0.5).setDepth(d);
    return {
      i, slot: i, used: false, alive: false, max0: -1, wave: -1, sid: '', kind: 'minion', boss: false, name: '', back: false, rowS: 1, d: 2, hx: 0, allot: 100,
      spr: this.add.sprite(0, 0, 'fx-glow').setVisible(false), out: this.add.sprite(0, 0, 'fx-glow').setBlendMode(ADD).setVisible(false),
      shadow: im('fx-shadow').setTint(0x000000), halo: im('fx-glow', ADD), cores: [im('fx-glow', ADD), im('fx-glow', ADD)], coreGlow: [im('fx-glow', ADD), im('fx-glow', ADD)],
      crackA: im('fx-crackS1'), crackB: im('fx-crackS2'), tgFx: [im('fx-glow', ADD), im('fx-glow', ADD), im('fx-glow', ADD)], tgRing: im('fx-ring', ADD).setDepth(4.6),
      track: this.add.graphics().setDepth(8), ghostBar: bar(8.1), fillBar: bar(8.2), shine: bar(8.3), trackKey: '', barCol: 0xffffff,
      bx: 0, by: 0, bw: 0, bh: 0, eTex: 300, eBox: 300, eAnchor: 0.5, eScale0: 0.5, sockets: [[0.5, 0.5]], art: false, flashCol: 0xfff4d8, coreTint: 0xffffff,
      coreRel: new Float32Array(6), baseScale: 0.5, dispW: 150, dispH: 150, half: 75, x: 0, cy: 0,
      spawnK: 1, slideT: 1, slideFrom: 0, slideX: 0, delay: 0, kx: 0, squash: 0, hitT: -1, flashOn: false, coreFlare: 0,
      strikeX: 0, strikeSq: 0, tgX: 0, tgSq: 0, tgUp: 0, ratio: 1, ghost: 1, hp: 1, maxHp: 1, focused: false, fk: 0,
      tg: { on: false, kind: 'strike', dur: 0.6, t: 0, t0: 0, hold: 0, fired: false, red: false, tgt: [0] }, atk: null, crack: [0, 0], tintVer: -1,
      glyph: im('glyph-strike', NORMAL).setDepth(8.6), wgl: im('fx-glow', ADD), atkN: 0, dieT: -1, dieDir: 1, tagTop: 0, lane: 0, tagX0: 0, tagX1: 0, pl: 0.04, pr: 0.96, barA: -1, barR: -1, barG: -1, barK: '',
    };
  }
  /** The view's enemies; a v0.1/v0.2 view (no v.enemies) is one Sentinel or Guardian built from its enemy fields (no allocation). */
  private legacy: EnemyView = { slot: 0, sprite: '', kind: 'minion', name: '', hp: 1, maxHp: 1, focused: true, alive: true };
  private legacyList: EnemyView[] = [this.legacy]; private legacyAlive = true; private group = false;
  private enemyList(v: V02View): readonly EnemyView[] {
    if (v.enemies) return v.enemies;
    const L = this.legacy, g = v.isGuardian && !!v.guardian;
    L.sprite = g ? `guardian-${String(guardianSlot(v.floor) + 1).padStart(2, '0')}` : `sentinel-${bandKeyOf(v.bandIndex)}-${v.enemyIndex % 2 === 0 ? 1 : 2}`;
    L.kind = g ? (isKeeperFloor(v.floor) || v.guardian?.tag === 'Keeper' ? 'keeper' : 'warden') : 'minion';
    L.name = v.guardian?.name ?? ''; L.hp = v.enemyHp; L.maxHp = v.enemyMaxHp; L.alive = this.legacyAlive;
    return this.legacyList;
  }
  private foeBySlot(slot: number | undefined): Foe | null {
    if (slot === undefined) return null;
    for (const f of this.foes) if (f.used && f.slot === slot) return f;
    return null;
  }
  /** The foe the fight is about: the focused living one, else the first living one (taps, the total, the plate, the camera). */
  private lead!: Foe; private groupN = 1; private wave = 0; private respawnAll = true; private groupFloor = -1; private anyAlive = false; private anyTele = false;
  private syncFoes(v: V02View): void {
    const camp = (v as { camp?: boolean }).camp === true; // BREAK (order 127): the camp has no foes on the field; FIGHT respawns them
    const list = camp ? [] : this.enemyList(v);
    this.group = !!v.enemies;
    if (this.group !== this.layGroup) this.relayout(true); // the first v0.3 view: the callout lane, no compact side column
    if (!this.group) {
      const key = v.floor * 8 + v.enemyIndex;
      if (key !== this.ekey || this.needSpawn) { this.ekey = key; this.needSpawn = false; this.legacyAlive = this.legacy.alive = true; this.respawnAll = true; }
    } else if (v.floor !== this.groupFloor) { this.groupFloor = v.floor; this.respawnAll = true; this.wave++; }
    const n = Math.min(MAX_FOES, list.length), relay = n !== this.groupN;
    this.groupN = Math.max(1, n);
    if (relay) this.layoutFoes();
    let order = 0;
    for (let i = 0; i < MAX_FOES; i++) {
      const f = this.foes[i], e = i < n ? list[i] : null;
      if (!e) { if (f.used) this.hideFoe(f); f.used = false; continue; }
      // a new foe in this column (no per-frame strings: field compares only)
      if (e.alive && (!f.alive || f.sid !== e.sprite || f.kind !== e.kind || f.max0 !== e.maxHp || f.wave !== this.wave || this.respawnAll)) { this.spawnFoe(f, e, order++); continue; }
      if (!e.alive && f.alive) this.killFoe(f, e.kind === 'keeper' || e.kind === 'warden');
      f.used = true; f.slot = e.slot; f.hp = e.hp; f.maxHp = e.maxHp; f.focused = e.focused && e.alive; f.name = e.name;
    }
    this.respawnAll = camp;
    let lead: Foe | null = null, any = false, tele = false;
    for (const f of this.foes) if (f.used && f.alive) { any = true; if (f.tg.on) tele = true; if (!lead || (f.focused && !lead.focused)) lead = f; }
    this.anyAlive = any; this.anyTele = tele;
    const was = this.lead;
    this.lead = lead ?? this.lead ?? this.foes[0];
    this.alive = any;
    this.guardian = this.lead.boss && this.lead.alive; this.keeper = this.guardian && this.lead.kind === 'keeper';
    if (was !== this.lead) { this.c.feel.resetEnemy(); this.feelLayout(); }
  }
  /** Columns: the group fills the right side, front (slot order) first; bosses take a wider column; from 3 foes the odd columns
   *  stand a row back (smaller, cooler, behind). Feet always on the ground line: depth is scale + draw order, never height. */
  private layoutFoes(): void {
    const n = this.groupN, W = this.W, fe = ease(this.focusK);
    if (n === 1) {
      const f = this.foes[0];
      f.back = false; f.rowS = 1; f.d = 2; f.hx = this.wide ? this.sx0 + this.SW * 0.68 : W * (this.compact ? 0.62 : 0.68 + 0.03 * fe); f.allot = 2 * (this.xR - f.hx);
    } else {
      const x0 = this.wide ? this.sx0 + this.SW * 0.54 : W * (this.compact ? 0.5 : 0.52 + 0.02 * fe), x1 = Math.min(this.wide ? this.sx0 + this.SW * 0.88 : W - 6, this.xRg), wt = (f: Foe) => (f.boss ? 1.9 : f.kind === 'elite' ? 1.3 : 1);
      let tot = 0;
      for (let i = 0; i < n; i++) tot += wt(this.foes[i]);
      let cum = 0;
      for (let i = 0; i < n; i++) {
        const f = this.foes[i], w = wt(f);
        f.back = n >= 3 && i % 2 === 1 && !f.boss; f.rowS = f.back ? BACK_S : 1; f.d = f.back ? 1.9 - i * 0.01 : 2.4 - i * 0.01;
        f.hx = x0 + ((x1 - x0) * (cum + w / 2)) / tot; f.allot = ((x1 - x0) * w * 1.7) / tot;
        cum += w;
      }
    }
    for (let i = 0; i < n; i++) { const f = this.foes[i]; this.depthFoe(f); if (f.alive) this.refitFoe(f); }
    this.ex = this.foes[0].hx;
  }
  private depthFoe(f: Foe): void {
    const d = f.d;
    f.shadow.setDepth(1.4); f.halo.setDepth(d - 0.4); f.wgl.setDepth(d - 0.3); f.out.setDepth(d - 0.05); f.spr.setDepth(d);
    for (const c of f.coreGlow) c.setDepth(d + 0.04);
    for (const c of f.cores) c.setDepth(d + 0.06);
    f.crackA.setDepth(d + 0.08); f.crackB.setDepth(d + 0.08);
    for (const o of f.tgFx) o.setDepth(4.2);
  }
  /** Sizes a standing foe from its texture and k: on the ground, never into the HUD (scaled down, never floated), its painted width
   *  on screen inside its column. A lone Sentinel keeps the v0.1 size; a Keeper stands 60-70% of the battle's height where the
   *  width allows; group foes are sized by kind. */
  private sizeFoe(f: Foe): void {
    const k = this.k, n = this.groupN, box = f.eBox, anchor = f.eAnchor, up = box * anchor;
    let s = f.eScale0 * k;
    // QA D12 (Hunter: bosses must read BIG): a lone boss stands 60% of the battle's height on desktop and, on phones, as tall as the room
    // under the HUD over its column; its tag and bar sit in the lane over its head (a boss bar), never pushing it down to the hero's size
    const big = f.boss && n === 1 && this.group;
    if (big) s = Math.min(this.wide ? 0.6 * this.H : Infinity, this.groundLine - Math.max(this.hudTop, this.clearR) - 6) / up;
    else if (n > 1 || (this.group && f.kind !== 'minion')) s = (KIND_H[f.kind] * k * f.rowS) / up;
    if (!(this.compact && n === 1) && !big) { // never into the HUD: the bar (and the name tag in a group) sit above the head
      // v0.2 view: the bar and the rolling total both sit over its head (they grow with k on big screens)
      // a lone v0.3 boss keeps only its tag + bar over its head (its rolling total stands beside the tag): the callout lane costs it no height
      const top = n > 1 || this.group ? this.clear + (f.boss && n === 1 ? (this.group ? 25 * Math.max(1, Math.min(4, k / 1.1)) + 12 * k + 4 : 64 * k) : 15 * k + 18) : this.hudTop + (f.boss ? 64 : 58) * Math.max(1, k / 1.1);
      const room = this.groundLine - top;
      if (up * s > room && room > 0) s = room / up;
    }
    // the painted right edge stays inside xR, the painted width inside its column (the measured columns of this art)
    const ox = f.spr.originX, right = Math.max(0.46, f.pr - ox), wide = Math.max(0.3, f.pr - f.pl); // never looser than the old 92% rule
    const maxW = n > 1 ? Math.min(f.allot / wide, (this.xRg + 2 - f.hx) / right) : (this.xR - f.hx) / right;
    if (f.eTex * s > maxW && maxW > 0) s = maxW / f.eTex;
    f.baseScale = s; f.dispW = f.eTex * s; f.dispH = box * s; f.half = f.dispH / 2;
    if (this.compact && n === 1) { // the enemy takes the band's full height (HUD edge over its column -> ground), never more
      const above = f.dispH * anchor, room = this.groundLine - this.clearR - 2;
      if (above > room && above > 0) { const q = room / above; f.baseScale *= q; f.dispW *= q; f.dispH *= q; }
      f.half = f.dispH / 2;
    }
    // a big boss stays on screen, and on phones clear of GUARD where the party leaves room (QA D05/D12)
    if (big) f.hx = Math.max(this.wide ? this.sx0 + this.SW * 0.56 : this.W * 0.6, Math.min(f.hx, this.xR - 0.46 * f.dispW, this.xRg - (f.pr - f.spr.originX) * f.dispW));
  }
  /** The k-dependent parts of a live foe: its size, the procedural cores' offsets, the halo, the bar. */
  private refitFoe(f: Foe): void {
    this.sizeFoe(f);
    const cr = (f.boss ? 0.085 : 0.12) * f.eTex * f.baseScale;
    for (let i = 0; i < 2; i++) {
      const sk = f.sockets[i];
      if (sk) { f.coreRel[i * 3] = (sk[0] - 0.5) * f.eTex * f.baseScale; f.coreRel[i * 3 + 1] = (sk[1] - 0.5) * f.eTex * f.baseScale; f.coreRel[i * 3 + 2] = cr; }
    }
    f.halo.setScale((f.half * 2 * (f.boss ? 2 : 1.7)) / 128);
    f.crackA.setScale(f.baseScale); f.crackB.setScale(f.baseScale);
    if (f === this.lead) this.rune.setScale((this.ringR() * 2) / 512 * 0.97);
    f.trackKey = '';
  }
  /** The texture a foe shows: its own art, else today's art for its kind (Sentinel / Guardian), else the procedural crystal. */
  private skinFoe(f: Foe): void {
    const bi = this.bandIdx, pk = palKey(bi), variant: 1 | 2 = f.slot % 2 === 0 ? 1 : 2;
    const gm = /^guardian-(\d\d)$/.exec(f.sid), gs = gm ? Number(gm[1]) - 1 : guardianSlot(this.c.host.view().floor);
    const fb = (f.boss ? `guardian-${String(gs + 1).padStart(2, '0')}` : `sentinel-${bandKeyOf(bi)}-${variant}`) as SpriteId;
    this.requestSprite(f.sid); this.requestSprite(fb);
    const art = this.artFor(f.sid) ?? this.artFor(fb);
    let key: string, anchor: number;
    f.art = !!art; f.artId = art ? art.key.slice(4) : '';
    f.sockets = [[0.5, 0.5]];
    if (art) {
      key = art.key; f.eTex = art.a.w; f.eBox = art.a.h; anchor = art.a.anchor[1]; f.eScale0 = art.a.scale; f.flashCol = toInt(art.a.flash);
      f.spr.setOrigin(art.a.anchor[0], anchor);
    } else {
      key = f.boss ? this.guardianTex(pk, bi, gs) : this.enemyTex(pk, bi, variant);
      f.eTex = f.eBox = f.boss ? GUARD_TEX : SENT_TEX;
      f.sockets = this.sockets.get(key) ?? f.sockets;
      f.eScale0 = (f.boss ? GUARD_SHOW : SENT_HALF * 2) / f.eTex; f.flashCol = 0xfff4d8; anchor = this.feet(key);
      f.spr.setOrigin(0.5, anchor);
    }
    f.eAnchor = anchor;
    const pc = this.painted(key, f.eTex, f.eBox); f.pl = pc[0]; f.pr = pc[1];
    f.spr.anims.stop();
    f.spr.setTexture(key);
    if (art?.a.frames) this.playAnim(f.spr, f.artId, 'idle');
    f.out.setTexture(key).setOrigin(f.spr.originX, f.spr.originY).setTint(FOCUS_COL).setTintMode(Phaser.TintModes.FILL);
    const small = f.boss ? 'G' : 'S';
    f.crackA.setTexture(`fx-crack${small}1`).setAlpha(0).setVisible(!art); f.crackB.setTexture(`fx-crack${small}2`).setAlpha(0).setVisible(!art);
    const pal = paletteFor(bi);
    f.coreTint = toInt(pal.core);
    for (let i = 0; i < 2; i++) f.cores[i].setVisible(!art && !!f.sockets[i]).setTint(f.coreTint);
    f.halo.setTint(toInt(pal.accent));
    f.tintVer = -1;
    this.refitFoe(f);
  }
  private spawnFoe(f: Foe, e: EnemyView, order: number): void {
    const was = f.alive && f.sid === e.sprite;
    f.used = true; f.alive = true; f.max0 = e.maxHp; f.wave = this.wave; f.slot = e.slot; f.sid = e.sprite; f.kind = e.kind; f.name = e.name;
    f.boss = e.kind === 'warden' || e.kind === 'keeper'; f.hp = e.hp; f.maxHp = e.maxHp; f.focused = e.focused;
    if (this.groupN > 1 || f.boss) this.layoutFoes();
    this.skinFoe(f);
    f.spr.setVisible(true).setAlpha(0).clearTint(); f.halo.setVisible(true).setAlpha(0);
    f.ratio = f.ghost = 1; f.spawnK = 0; f.kx = 0; f.squash = 0; f.hitT = -1; f.flashOn = false; f.coreFlare = 0; f.crack[0] = f.crack[1] = 0;
    // the next foes slide in along the ground from the right, one after another, with dust; a lone foe from 150 px away
    const far = this.group && this.groupN > 1;
    f.slideT = 0; f.delay = this.g.reduceMotion ? 0 : order * 0.09;
    f.slideFrom = this.g.reduceMotion || was ? 0 : far ? this.W + f.dispW * 0.5 - f.hx : Math.min(this.W * 0.3, 150 * this.k);
    this.endTelegraph(f); f.atk = null; f.strikeX = f.strikeSq = 0;
    f.trackKey = '';
    if (f === this.lead || !this.lead?.alive) this.c.feel.resetEnemy();
    // ONE label per enemy: v0.3 groups carry a name tag on every foe (BOSS / MINI-BOSS / ELITE badge + name); the DOM Guardian
    // plate is the v0.1/v0.2 view's label only
    if (!this.group && f.boss) this.c.feel.plate(true, e.name || this.c.host.view().guardian?.name || '', this.c.host.view().guardian?.tag ?? '');
    else this.c.feel.plate(false);
    this.placeFoe(f);
    this.remeasure = 12;
  }
  /** A foe died: its own death shatter at its place, a beat of kill darkening; the next wave slides in. */
  private killFoe(f: Foe, big: boolean): void {
    if (!f.alive) return;
    f.alive = false;
    this.lastKillX = f.x || f.hx; this.lastKillY = f.cy;
    if (f.spr.visible && f.spr.alpha > 0.3) this.launch(f);
    this.coins(this.lastKillX, this.lastKillY, f.boss ? 16 : f.kind === 'elite' ? 10 : 6);
    if (f === this.lead) this.c.feel.enemyDied();
    this.shatterAt(f, big ? 26 : f.kind === 'elite' ? 18 : Math.round(rnd(10, 14)), big);
    this.killDark = 1;
    this.hideFoe(f);
    if (!this.group && f.boss) this.c.feel.plate(false);
  }
  private hideFoe(f: Foe): void {
    for (const o of [f.spr, f.out, f.crackA, f.crackB, f.halo, ...f.cores, ...f.coreGlow, f.ghostBar, f.fillBar, f.shine]) o.setVisible(false);
    f.shadow.setAlpha(0).setVisible(false);
    f.track.clear(); f.trackKey = '';
    this.endTelegraph(f); f.atk = null; f.strikeX = f.strikeSq = 0; f.focused = false; f.fk = 0;
    this.c.feel.tag(f.i, false); this.tagsDirty = true;
  }
  private placeFoe(f: Foe): void {
    // Every foe stands on the ground line: its feet never leave it. Life is a breathing squash (scaleY 1 -> 1.02) pivoting on the
    // feet; knockback slides along the ground (kx).
    const rm = this.g.reduceMotion, breathe = 1.01 + 0.01 * Math.sin(this.t * 2.4 + f.i * 1.7);
    const sp = rm ? 1 : backOut(f.spawnK), s = f.baseScale * (0.65 + 0.35 * sp) * (1 - f.squash * 0.08) * (1 + f.tgUp);
    // QA D05: a tap storm's knockback (up to 16k) slid a group's last foe under GUARD; it never pushes the painted right edge past xRg
    const kx = this.groupN > 1 ? Math.min(f.kx, Math.max(0, this.xRg + 2 - f.hx - (f.pr - f.spr.originX) * f.dispW)) : f.kx;
    const gy = this.groundLine, x = f.hx + kx + f.slideX + f.strikeX + f.tgX;
    const sq = f.strikeSq + f.tgSq, wx = 1 + 0.14 * f.squash + 0.05 * sq, wy = breathe * (1 - 0.06 * f.squash - 0.07 * sq);
    const sk = s / f.baseScale, lift = (f.eAnchor - 0.5) * f.dispH, y = gy - lift * sk;
    f.x = x; f.cy = gy - lift;
    const a = f.delay > 0 ? 0 : Math.min(1, f.spawnK * 5);
    // life in motion, pivoting on the feet: a stride bob and a forward lean while sliding in, a lean into its own dash, a lean back on the wind-up
    const run = !rm && f.slideT < 1 && f.slideFrom > 0 ? 1 : 0, dash = !rm && f.atk ? Math.min(1, Math.abs(f.strikeX) / (30 * this.k)) : 0, back = !rm && f.tgX > 0 ? Math.min(1, f.tgX / (18 * this.k)) : 0;
    const stride = run * Math.abs(Math.sin(this.t * 17 + f.i)) * 0.06;
    f.spr.setPosition(x, gy).setScale(s * wx * (1 - stride * 0.5), s * wy * (1 + stride)).setRotation(-0.05 * run - 0.08 * dash + 0.06 * back).setAlpha(a);
    f.shadow.setVisible(a > 0).setPosition(x, gy + 1).setDisplaySize(f.dispW * 0.66 * sk, f.dispW * 0.66 * sk * 0.24).setAlpha(0.42 * a * this.shadowK());
    if (!f.art) {
      f.crackA.setPosition(x, y).setScale(s); f.crackB.setPosition(x, y).setScale(s);
      // QA N9 probe (procedural foes, Glow High): a 240 px core at 0.99 and a 530 px coreGlow at 0.62, both ADD ON TOP of the foe, were a
      // white blob of their own; the core stays a core (about a sixth of the foe) and its glow a soft halo
      const pulse = 1 + 0.12 * Math.sin(this.t * 4.2 + f.i) + f.coreFlare * 0.4, glowOn = this.glowNow !== 'off';
      for (let i = 0; i < 2; i++) {
        const c = f.cores[i], g = f.coreGlow[i];
        if (!c.visible) { g.setVisible(false); continue; }
        c.setPosition(x + f.coreRel[i * 3] * sk, y + f.coreRel[i * 3 + 1] * sk).setScale((f.coreRel[i * 3 + 2] / 128) * 1.5 * pulse * sk).setAlpha(a * (0.6 + f.coreFlare * 0.2));
        g.setVisible(glowOn && a > 0.01);
        if (glowOn) g.setPosition(c.x, c.y).setScale(c.scaleX * (f.boss ? 2 : 1.8)).setTint(f.coreTint).setAlpha(c.alpha * (0.2 + 0.15 * f.coreFlare));
      }
    }
    f.halo.setPosition(x, y).setAlpha(a * (f.boss ? 0.2 : 0.14) * (1 + 0.15 * Math.sin(this.t * 2.1 + f.i)));
    // the focus outline: a gold rim around the silhouette (the same frame, filled, a few px larger, behind it)
    if (f.fk > 0.01 && a > 0) {
      if (f.out.frame !== f.spr.frame) f.out.setTexture(f.spr.texture.key, f.spr.frame.name).setOrigin(f.spr.originX, f.spr.originY);
      const rx = 1 + (7 * this.k) / Math.max(20, f.dispW), ry = 1 + (5 * this.k) / Math.max(20, f.dispH);
      // Release 11-14: the outline was created after the foe sprite (same depth = drawn ON TOP) and ADD gold at up to 0.75 over a bright
      // sky read as a white blob covering the focused foe. Keep it behind the foe and soft, so only a gold rim shows.
      f.out.setDepth(f.spr.depth - 0.001).setVisible(true).setPosition(x, gy + 1).setScale(s * wx * rx, s * wy * ry).setAlpha(a * f.fk * (rm ? 0.35 : 0.28 + 0.1 * Math.sin(this.t * 5)));
    } else if (f.out.visible) f.out.setVisible(false);
  }
  private updateFoe(f: Foe, dtReal: number, dt: number): void {
    if (!f.alive) return;
    if (f.delay > 0) { f.delay -= dtReal; f.spr.setAlpha(0); f.shadow.setAlpha(0); f.halo.setAlpha(0); return; }
    f.spawnK = Math.min(1, f.spawnK + dtReal / 0.26);
    f.kx *= Math.exp(-dtReal * 9);
    if (f.slideT < 1) {
      f.slideT = Math.min(1, f.slideT + dtReal / (f.slideFrom > 160 ? 0.5 : 0.4));
      const e = 1 - Math.pow(1 - f.slideT, 3);
      f.slideX = f.slideFrom * (1 - e);
      if ((this.frame & 3) === 0 && f.slideFrom > 0 && f.hx + f.slideX < this.W + 10) this.dust(f.hx + f.slideX + 18 * this.k, 1, 1, 0.8);
      if (f.slideT >= 1) { f.slideX = 0; if (f.slideFrom > 0) { this.dust(f.hx - 24 * this.k, -1, 5, 1.2); this.dust(f.hx + 24 * this.k, 1, 3); } }
    }
    this.updateTelegraph(f);
    this.updateAtk(f, dt);
    f.squash = Math.max(0, f.squash - dtReal * 9);
    f.coreFlare = Math.max(0, f.coreFlare - dtReal * 3);
    f.fk += ((f.focused && this.groupN > 1 ? 1 : 0) - f.fk) * Math.min(1, dtReal * 10);
    const flash = f.hitT > 0;
    f.hitT = Math.max(-1, f.hitT - dtReal); // keeps counting below 0: the flash cooldown (release 11-14)
    const want = flash ? -1 : f.tg.red ? -2 : this.gradeVer * 4 + (f.back ? 1 : 0);
    if (want !== f.tintVer) { // tint writes only when the state changes: a hit flash, the charge's red, the sky grade, the back row
      f.tintVer = want; f.flashOn = flash;
      // R2 white-blob: a FILL flash (plus bloom) turned a struck foe into a solid white shape; SCREEN at ~55% brightens and keeps the art
      if (flash) f.spr.setTint(mulInt(f.flashCol, HIT_SCREEN)).setTintMode(Phaser.TintModes.SCREEN);
      else f.spr.setTint(f.tg.red ? mulInt(0xff7a6a, this.unitCol) : mulInt(f.back ? BACK_TINT : 0xffffff, this.unitCol)).setTintMode(Phaser.TintModes.MULTIPLY);
    }
    this.placeFoe(f);
    const r = f.maxHp > 0 ? Math.max(0, Math.min(1, f.hp / f.maxHp)) : 1;
    f.ratio = r;
    f.ghost = Math.max(r, f.ghost - dtReal * 0.55);
    if (!f.art) for (let i = 0; i < 2; i++) { // cracks at 66% / 33%
      const w = r < (i ? 0.33 : 0.66) ? 1 : 0;
      f.crack[i] += (w - f.crack[i]) * Math.min(1, dtReal * 12);
      (i ? f.crackB : f.crackA).setAlpha(f.crack[i] * Math.min(1, f.spawnK * 3));
    }
    this.drawBar(f);
  }
  /** The Guardian ring (v0.1/v0.2 view): its radius shrinks with the enemy in the compact layout. */
  private ringR(): number { const L = this.lead; return this.compact ? Math.min(RING_R * this.k, Math.max(28, L.dispH * 0.6)) : Math.min(RING_R * this.k, this.xR - L.hx); }
  /** A foe's visible top (CSS px). */
  private foeTop(f: Foe): number { return this.groundLine - f.dispH * f.eAnchor; }
  /** The canvas HP bar: above the standing foe's head; a lone foe in the compact layout: in the side column right of it. */
  private barRect(f: Foe): { x: number; y: number; w: number; h: number } {
    const k = this.k, n = this.groupN;
    if (n > 1) {
      const h = (f.boss ? 8 : 6.5) * k, gap = this.colGap(f), w = Math.max(30, Math.min(f.allot * 0.92, gap - 6, Math.max(f.dispW * 0.7, (f.boss ? 110 : 56) * k)));
      return { x: f.hx - w / 2, y: Math.max(this.clear + this.tagRoom(f), this.foeTop(f) - 10 * k), w, h };
    }
    const h = 9 * k, w0 = Math.min((f.boss ? 150 : 96) * k, 2 * (this.xR - f.hx));
    if (!this.compact) return { x: f.hx - w0 / 2, y: Math.max(this.group ? this.clear + this.tagRoom(f) : -Infinity, this.foeTop(f) - 18 * k), w: w0, h };
    const x0 = this.sideX(f), w = Math.max(40, Math.min(w0, this.W - 8 - x0));
    return { x: x0, y: f.boss ? this.groundLine - h - 6 : Math.max(this.clear, this.foeTop(f)) + TOTAL_ROW + 4, w, h }; // text stays below the whole HUD
  }
  /** Room over a group foe's bar: its name tag (elites, bosses: 25q + 4) or 16 px; the tag never enters the callout lane (QA D01). */
  private tagRoom(f: Foe): number { return f.kind === 'minion' ? 16 : 25 * Math.max(1, Math.min(4, this.k / 1.1)) + 4; }
  /** The distance from a group foe's column to its nearest neighbour's (bars and tags must fit inside it). */
  private colGap(f: Foe): number {
    let g = Infinity;
    for (let j = 0; j < this.groupN; j++) { const o = this.foes[j]; if (o !== f) g = Math.min(g, Math.abs(o.hx - f.hx)); }
    return Number.isFinite(g) ? g : this.W;
  }
  /** Compact: the left edge of the side column (the art fills ~84% of its box). */
  private sideX(f: Foe): number { return f.hx + f.dispW * 0.42 + 6; }
  /** One foe's bar: a dark rounded track (redrawn only when it moves) and image fills scaled in x (no per-frame redraw). */
  private drawBar(f: Foe): void {
    if (f.trackKey === '') { // the bar's place only changes with the layout (relayout / refit / spawn clear trackKey): no per-frame work
      const B = this.barRect(f);
      f.trackKey = `${(this.barGen = (this.barGen + 1) % 1e6)}`; f.bx = B.x; f.by = B.y; f.bw = B.w; f.bh = B.h;
      // Hunter 113: every foe bar is RED (dark track, thin outline), never the band accent: the party's HP is the only green bar.
      // Elites get a gold rim; Guardians a richer crimson with a thicker gold rim.
      const rim = f.boss ? 2 : f.kind === 'elite' ? 1.5 : 1;
      f.track.clear().fillStyle(0x16060c, 0.86).fillRoundedRect(B.x - 2, B.y - 2, B.w + 4, B.h + 4, B.h / 2 + 2)
        .lineStyle(rim, f.boss || f.kind === 'elite' ? 0xffd24a : 0xffb0b4, f.boss || f.kind === 'elite' ? 0.95 : 0.4)
        .strokeRoundedRect(B.x - 2 - rim / 2, B.y - 2 - rim / 2, B.w + 4 + rim, B.h + 4 + rim, B.h / 2 + 2 + rim / 2);
      f.barCol = f.boss ? 0xd0142f : 0xe8343e;
      f.fillBar.setTint(f.barCol); f.ghostBar.setTint(0xffffff);
      this.tagsDirty = true;
    }
    const a = Math.min(1, f.spawnK * 3) * (f.delay > 0 ? 0 : 1), cy = f.by + f.bh / 2;
    // only when something changed (HP, its trailing ghost, the fade-in): no per-frame setter churn on four bars
    if (f === this.lead) { const b = this.barBox; b.x0 = f.bx - 2; b.y0 = f.by - 2; b.x1 = f.bx + f.bw + 2; b.y1 = f.by + f.bh + 2; }
    if (a === f.barA && Math.abs(f.ratio - f.barR) < 0.002 && Math.abs(f.ghost - f.barG) < 0.002 && f.barK === f.trackKey) return;
    f.barA = a; f.barR = f.ratio; f.barG = f.ghost; f.barK = f.trackKey;
    f.track.setAlpha(a);
    f.ghostBar.setVisible(f.ghost > f.ratio && a > 0).setPosition(f.bx, cy).setDisplaySize(Math.max(1, f.bw * f.ghost), f.bh).setAlpha(0.55 * a);
    f.fillBar.setVisible(f.ratio > 0 && a > 0).setPosition(f.bx, cy).setDisplaySize(Math.max(1, f.bw * f.ratio), f.bh).setAlpha(a);
    f.shine.setVisible(f.ratio > 0 && a > 0).setPosition(f.bx + 1, f.by + f.bh * 0.22).setDisplaySize(Math.max(1, f.bw * f.ratio - 2), f.bh * 0.3).setAlpha(0.28 * a);
  }
  /** The DOM name tag over a foe's bar (D5: text is DOM): every foe in a v0.3 group, with ELITE / MINI-BOSS on top; a Keeper has
   *  the BOSS plate instead, and a v0.1/v0.2 Guardian keeps its plate. */
  private tagsDirty = false; private barGen = 0; private tagBox = new Float32Array(MAX_FOES * 4);
  /** Lays out every name tag at once: over its bar, clamped on screen, and lifted a row when it would touch a tag already placed
   *  (front columns first); a tag that cannot rise (the HUD) is narrowed to its column instead. Runs only when a bar moved. */
  private layoutTags(): void {
    this.tagsDirty = false;
    const W = this.W, B = this.tagBox;
    let m = 0;
    for (let i = 0; i < MAX_FOES; i++) {
      const f = this.foes[i];
      if (!(this.group && f.used && f.alive)) { this.c.feel.tag(i, false); continue; }
      // Hunter 103 ("I want the text to stop overlapping"): plain minions all share one name, so only elites and bosses carry a tag
      if (f.kind === 'minion') { this.c.feel.tag(i, false); f.tagTop = f.by - 3; continue; }
      const q = Math.max(1, Math.min(4, this.k / 1.1)), label = f.kind === 'elite' ? 'ELITE' : f.kind === 'warden' ? 'MINI-BOSS' : f.kind === 'keeper' ? 'BOSS' : '', h = (label ? 25 : 14) * q;
      let maxW = Math.min(W * 0.45, Math.max(60, f.allot * 1.1));
      let w = Math.min(maxW, Math.max(label ? label.length * 7.4 * q + 10 : 0, f.name.length * 6.4 * q + 6));
      let x = Math.max(4 + w / 2, Math.min(W - 4 - w / 2, f.hx)), y = f.by - 3;
      // a lone boss's rolling total stands right of its tag (left of it are the crew's hurt numbers): narrow the tag to leave it room
      // QA N13: a lone boss's name is never cut ('Dawnspi...'): its tag fits the whole name; the total stands on whichever side has room
      if (this.groupN === 1 && f.boss) { maxW = w = Math.min(W - 8, Math.max(w, f.name.length * 7 * q + 12)); x = Math.max(4 + w / 2, Math.min(W - 4 - w / 2, f.hx)); }
      for (let tries = 0; tries < 3; tries++) {
        let hit = -1;
        for (let j = 0; j < m; j++) if (x - w / 2 < B[j * 4 + 2] + 3 && x + w / 2 > B[j * 4] - 3 && y - h < B[j * 4 + 3] + 1 && y > B[j * 4 + 1] - 1) { hit = j; break; }
        if (hit < 0) break;
        const up = B[hit * 4 + 1] - 2;
        if (up - h >= this.clear) { y = up; continue; }
        maxW = w = Math.max(36, this.colGap(f) - 4); x = Math.max(4 + w / 2, Math.min(W - 4 - w / 2, f.hx)); break; // no room above: narrow to the column
      }
      B[m * 4] = x - w / 2; B[m * 4 + 1] = y - h; B[m * 4 + 2] = x + w / 2; B[m * 4 + 3] = y; m++;
      f.tagTop = y - h; f.tagX0 = x - w / 2; f.tagX1 = x + w / 2;
      this.c.feel.tag(i, true, label, f.name, f.kind, x, y, maxW);
    }
    this.feelLayout(); // the lead's rolling total sits over its tag
  }
  /** The Guardian timer ring (v0.1/v0.2 view only; v0.3 shows the timer in the HUD). */
  private drawRing(v: V02View): void {
    const L = this.lead, on = !this.group && this.guardian && L.alive;
    if (on) {
      const g = this.ring, r = this.ringR(), gv = v.isGuardian ? v.guardianTimeLeft : 0, left = gv > 0 ? gv / Math.max(1, v.guardianSeconds) : 0, red = gv > 0 && gv < 10;
      g.clear();
      g.lineStyle(5, 0x070a18, 0.5).strokeCircle(L.hx, L.cy, r);
      if (left > 0) {
        g.lineStyle(5, red ? 0xff4e42 : toInt(this.pal.accent), red ? 0.7 + 0.3 * Math.sin(this.t * 14) : 0.95);
        g.beginPath(); g.arc(L.hx, L.cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left, false); g.strokePath();
      }
      this.ringDrawn = true;
    } else if (this.ringDrawn) { this.ring.clear(); this.ringDrawn = false; }
    const rv = L.alive && L.boss;
    this.rune.setVisible(rv);
    if (rv) this.rune.setPosition(L.x, L.cy).setRotation(this.t * 0.35).setTint(toInt(this.pal.accent)).setAlpha(0.35 * Math.min(1, L.spawnK * 3));
    // the ground ring under the focused foe (a group only)
    const fo = this.groupN > 1 && L.alive && L.focused;
    this.focusRing.setVisible(fo);
    if (fo) { const w = L.dispW * 0.9 * (1 + 0.04 * Math.sin(this.t * 5)); this.focusRing.setPosition(L.x, this.groundLine + 1).setDisplaySize(w, w * 0.22).setAlpha(0.75 * L.fk); }
  }
  /** Feel layout: the lane below the HUD, and where the lead foe's rolling total sits. */
  private feelLayout(): void {
    const W = this.W, clear = this.clear, laneBottom = this.groundY - 6, k = this.k, L = this.lead;
    if (!L) return;
    const ex = L.hx, ey = L.alive ? L.cy : this.ey;
    const g = this.gold, gx = g ? g.x - ex : -0.4 * W, gy = g ? g.y - ey : 0.9 * this.H;
    const gl = Math.hypot(gx, gy) || 1;
    const side = this.compact && this.groupN === 1 && !this.guardian;
    const grp = this.groupN > 1, q1 = Math.max(1, Math.min(4, k / 1.1)), beside = this.group && L.alive && L.kind !== 'minion' && L.tagTop > 0 && L.tagX0 > 60 && ((!grp && L.boss) || L.tagTop - 28 * q1 < clear); // no row above the tag (a lone boss, or the lane is right there): the total stands left of it
    const onRight = W - 6 - L.tagX1 >= 100 * q1; // a 5-glyph total ('2.09K') at 26 px x the scale (feel clamps it on screen)
    this.c.feel.setLayout({
      lane: { x: 8, y: clear, w: W - 16, h: Math.max(60, laneBottom - clear) },
      enemyX: ex, enemyY: ey, ringR: this.group ? 0 : this.ringR(),
      // beside the tag: on its right when the total fits there (the crew's hurt numbers are on the left), else on its left
      totalX: side ? this.sideX(L) : beside ? (onRight ? L.tagX1 + 8 : L.tagX0 - 8) : ex, totalLeft: side || (beside && onRight), totalRight: beside && !onRight,
      // a group: the total rides above the lead foe's name tag; one foe: above its ring / head as in v0.2
      totalY: side ? Math.max(this.clear, this.foeTop(L)) + TOTAL_ROW / 2 : beside ? Math.max(clear + 16, L.tagTop + 12.5 * q1) : this.group ? Math.max(clear + 16, (L.tagTop || this.barRect(L).y - 20 * k) - 15 * Math.max(0.82, Math.min(3, k / 1.1))) : Math.max(clear + 18, ey - RING_R * k - 22),
      // The Guardian plate goes on one line into the HUD's free strip under the timer, off the fight (below the HUD it covered
      // a standing Guardian's HP bar at 402x874 and the Guardian itself at 375x667); two lines below the HUD when there is no strip.
      scale: Math.max(0.8, Math.min(3, k / 1.1)) * (grp && !this.wide ? 0.82 : 1),
      callY: this.callY, callMinX: this.callX0, callMaxX: this.callX1,
      numTop: this.group && L.alive && L.bh > 0 ? L.by + L.bh + 3 : undefined, healX: 10, healY: this.healY(),
      bannerX: 10, bannerY: clear, plateX: W - 10, plateY: this.hudGap ? this.hudGap.top : clear, plateInline: !!this.hudGap, width: W,
      goldDx: gx / gl, goldDy: gy / gl, accent: this.pal.accent,
    });
  }
  // ---------- crew: the v0.1/v0.2 crew of five, or (v.allies) the Climber + 2 active allies, large ----------
  private party = false; private allyEvents = false; private petEvents = false;
  /** v0.3: the two crew places that show allies get each ally's art (its own, else its crew alias, else its weapon style's crew sprite). */
  private skinAlly(c: Crew, a: AllyView, other: string): void {
    const style = styleOf(a.id, a.weapon), alias = ALLY_ALIAS[a.sprite] ?? ALLY_ALIAS[`ally-${a.id}`];
    const o = ALLY_ALIAS[other] ?? other, pair = STYLE_CREW[style], crewId = alias ?? (pair[0] === o ? pair[1] : pair[0]);
    this.requestSprite(a.sprite); this.requestSprite(crewId);
    const art = this.artFor(a.sprite) ?? this.artFor(crewId);
    c.spr.anims.stop();
    c.ally = a.id; c.style = style; c.tintMode = -1; c.tintVer = -1;
    // an ally with no art of its own (marro, corin) borrows a crew figure painted in its own colour (allies-data), never a stand-in shape
    c.tint = this.artFor(a.sprite) || alias ? 0xffffff : toInt(lighten(ALLIES[a.id as keyof typeof ALLIES]?.color ?? '#e0ecff', 0.3));
    const slot = PARTY_SLOTS[this.crew.indexOf(c)] ?? PARTY_SLOTS[1];
    c.fs = slot[1];
    // the base scale is for the 160 px crew frame: art2's 768 px ally frames (sela, nix, hale, dagny, sorrel) drew ~4.8x too tall (GROUND3)
    if (art) { c.spr.setTexture(art.key).setOrigin(art.a.anchor[0], art.a.anchor[1]); c.base = art.a.scale * Math.min(1, CREW_FRAME / art.a.h); c.id = art.key.slice(4); if (art.a.frames) this.playAnim(c.spr, c.id, 'idle'); }
    else { c.spr.setTexture(`crew-${crewId}`).setOrigin(0.5, this.feet(`crew-${crewId}`)); c.base = 0.5; c.id = crewId; }
    c.period = style === 'melee' ? 1.2 : style === 'ranged' ? 0.9 : style === 'magic' ? 1.5 : 1.05;
  }
  /** Which crew place shows this unit id ('climber', 'crew1'..'crew5', or a v0.3 ally id); -1 when none is on screen. */
  private unitIndex(unit: string): number {
    let i = -1;
    if (unit.startsWith('climber')) i = 0;
    else if (!this.party) i = /^crew[1-5]$/.test(unit) ? Number(unit.slice(4)) : -1;
    else {
      const id = /^crew[1-5]$/.test(unit) ? ['brann', 'wren', 'lumen', 'kesh', 'astra'][Number(unit.slice(4)) - 1] : unit;
      i = this.crew[1].ally === id ? 1 : this.crew[2].ally === id ? 2 : -1;
    }
    return i >= 0 && this.crew[i].shown > 0 ? i : -1;
  }
  private updateCrew(v: V02View, dtReal: number, dt: number): void {
    const k = this.k, allies = v.allies, party = !!allies;
    if (party !== this.party) { // the v0.3 view switches the crew places over once (a merged core): 3 places, larger
      this.party = party;
      this.crew.forEach((c, i) => {
        if (party && i < 3) { c.fx = PARTY_SLOTS[i][0]; c.fs = PARTY_SLOTS[i][1]; c.row = PARTY_SLOTS[i][2]; c.spr.setDepth(c.row ? 5 : 5.5 - i * 0.01); }
        if (party && i >= 3) { c.shown = 0; c.spr.setVisible(false); c.shadow.setAlpha(0); }
        if (party && i > 0) c.ally = '';
      });
      this.dragon.setDepth(party ? 5.6 : 4.8); this.dragonShadow.setDepth(party ? 4.75 : 4.6); // QA N8: the party pet stands in front of the formation
      this.relayout(true);
    }
    for (let i = 0; i < this.crew.length; i++) {
      const c = this.crew[i];
      let want = 0, dnView = false, ok = false;
      if (party) {
        const a = i > 0 && i < 3 ? allies[i - 1] : undefined;
        if (i === 0) { want = 1; ok = true; }
        else if (a) {
          want = 1; ok = true; dnView = a.downUntil > 0;
          if (a.id !== c.ally) { // a swap (or the first draw): the new ally steps in with a burst
            this.skinAlly(c, a, i === 1 ? (this.crew[2].ally ? this.crew[2].id : '') : this.crew[1].id);
            if (c.shown > 0) { c.shown = 0.001; this.burst(c.spr.x, this.groundLine - 30 * k, 12, 0xfff0b0); this.pulseRing(c.spr.x, this.groundLine - 30 * k, 0xfff0b0, 1.3 * this.fxK); }
            this.relayout(true);
          }
        } else if (c.ally) { c.ally = ''; c.shown = 0; }
      } else { const u = v.units[i]; want = i === 0 || (u && u.unlocked) ? 1 : 0; ok = !!u && u.unlocked && v.crewDps > 0; }
      if (want && c.shown === 0 && i > 0) { c.shown = 0.001; this.burst(c.spr.x, c.spr.y - 24 * k, 10, 0xfff0b0); this.pulseRing(c.spr.x, c.spr.y - 24 * k, 0xfff0b0, 1.2 * this.fxK); }
      if (!want && c.shown > 0) c.shown = 0;
      if (c.shown > 0 && c.shown < 1) c.shown = Math.min(1, c.shown + dtReal / 0.35);
      if (c.shown === 0) { c.spr.setVisible(false); c.shadow.setAlpha(0); this.koSwirl(i, 0, false); continue; }
      // Feet stay on the ground line: idle life is a breathing squash, a slow weight shift and a sway pivoting on the feet, never a bob.
      const rm = this.g.reduceMotion, sc = c.base * k * c.fs * (party ? PARTY_K : 1) * (rm ? 1 : backOut(c.shown)), br = Math.sin(this.idleT * 2 + i);
      const melee = c.style === 'melee';
      let lx = 0;
      if (c.lunge > 0) {
        c.lunge = Math.max(0, c.lunge - dt * (melee ? DASH_RATE : 5.5));
        if (melee) {
          const p = 1 - c.lunge;
          lx = c.reach * dashCurve(p);
          if (!rm) { c.lean = 0.13 * Math.sin(Math.min(1, p / 0.45) * Math.PI); c.sq = p < 0.08 ? -1 : p < 0.32 ? 1 : p < 0.4 ? -0.8 : 0; } // lean in; squash, stretch, land
          if (!c.struck && p >= 0.3) { c.struck = true; this.meleeStrike(i); }
          if (!rm && lx > 4 * k && (c.gAcc -= dt) <= 0) { c.gAcc = 0.04; this.afterimage(c.spr); }
        } else lx = -Math.sin(c.lunge * Math.PI) * 5 * k; // ranged crew rock back as they shoot
      }
      if (c.lunge <= 0) { c.lean *= 0.8; c.sq = 0; }
      c.fl = Math.max(0, c.fl - dtReal * 3.2);
      const dnOn = c.dnOn || dnView;
      c.dn = rm ? (dnOn ? 1 : 0) : dnOn ? Math.min(1, c.dn + dtReal / 0.6) : Math.max(0, c.dn - dtReal / 0.5);
      const dn = this.down > c.dn ? this.down : c.dn; // kneeling: the whole party (partyDown) or this unit (unitDown)
      const sway = rm ? 0 : Math.sin(this.idleT * 1.3 + i * 1.9) * 0.022 + (dn > 0 && dn < 1 ? Math.sin(this.t * 16 + i * 2.1) * 0.12 * Math.sin(dn * Math.PI) : 0) + (i === 0 && this.stumble > 0 ? Math.sin(this.t * 28) * 0.14 * this.stumble : 0);
      const shift = rm ? 0 : Math.sin(this.idleT * 0.8 + i * 1.3) * 0.012, x = this.cx(c.fx) + lx - c.fl * c.fk, alpha = Math.min(1, c.shown * 3) * (1 - 0.25 * dn);
      c.wf = Math.max(0, c.wf - dtReal); c.ht = Math.max(-1, c.ht - dtReal);
      const mode = c.wf > 0 ? 3 : dn > 0.5 ? 2 : c.ht > 0 ? 1 : 0;
      if (mode !== c.tintMode || c.tintVer !== this.gradeVer) {
        c.tintMode = mode; c.tintVer = this.gradeVer;
        if (mode === 3) c.spr.setTint(mulInt(0xffb4a8, this.unitCol)).setTintMode(Phaser.TintModes.MULTIPLY); // the impact flash: warm, never a white fill
        else c.spr.setTint(mulInt(mode === 2 ? 0x7a809c : mode === 1 ? 0xff9a90 : c.row ? mulInt(0xd0d6ee, c.tint) : c.tint, this.unitCol)).setTintMode(Phaser.TintModes.MULTIPLY);
      }
      // the floor-clear beat: a cheer (a squash-stretch bob pivoting on the feet), then stepping in place while the ground scrolls
      const ch = rm ? 0 : this.cheer * Math.abs(Math.sin(this.t * 13 + i * 0.9)), wb = rm ? 0 : this.walkK * Math.sin(this.t * 17 + i * 1.7) * 0.03;
      const qs = 0.07 * c.sq;
      c.spr.setVisible(true).setScale(sc * (1 - 0.02 * br + shift + 0.12 * c.fl + 0.08 * dn - 0.05 * ch - wb * 0.5 - qs * 0.6), sc * (1 + 0.02 * br - 0.15 * c.fl - 0.34 * dn + 0.09 * ch + wb + qs)).setRotation(sway + c.lean + (rm ? 0 : this.cheer * 0.06 * Math.sin(this.t * 9 + i))).setPosition(x, this.groundLine).setAlpha(alpha);
      this.koSwirl(i, x, dn > 0.6 && c.dn > 0.6);
      const w = c.spr.width * sc * 0.62;
      c.shadow.setPosition(x, this.groundLine + 1).setDisplaySize(w, w * 0.24).setAlpha(0.5 * alpha * (c.row ? 0.8 : 1) * this.shadowK());
      // the party holds its fire while a wind-up reads; v0.3 allies swing on core's allyAttack once it arrives (this rhythm until then)
      // BREAK (order 109): nobody swings during the floor-clear hold or the break card (the crew rests in its cheer / idle pose)
      if (i > 0 && ok && this.anyAlive && !(v.clearHold > 0) && !this.downOn && !this.anyTele && !dnOn && c.dn === 0 && !(party && this.allyEvents)) {
        c.next -= dt;
        if (c.next <= 0) { c.next = c.period * rnd(0.85, 1.2); this.crewAttack(i, this.lead.i); }
      }
    }
    this.stumble = Math.max(0, this.stumble - dtReal * 2.4);
    this.cheer = Math.max(0, this.cheer - dtReal / 0.9);
    this.walk = Math.max(0, this.walk - dtReal);
    this.walkK = this.walk > 0 ? Math.min(1, (1.25 - this.walk) / 0.35, this.walk / 0.3) : 0;
    if (this.overdrive) this.aura.setPosition(this.crew[0].spr.x, this.crew[0].spr.y - 28 * k);
    // The class: the Climber's look (class art, else the plain Climber art, else a class-tinted cloak) and a weapon glow.
    if (v.climberClass.id !== this.climberClass) { this.climberClass = v.climberClass.id; this.requestSprite(`climber-${this.climberClass}`); this.applyClimberLook(); }
    const cl = this.crew[0];
    // QA N9 gauge: at x + 24k a 0.55k ADD glow reached over a small lead foe once the Climber stands in front (N8); behind his shoulder it stays his
    this.emblem.setPosition(cl.spr.x - 18 * k, cl.spr.y - 52 * k).setScale((0.42 + 0.06 * Math.sin(this.t * 3.1)) * k).setAlpha(0.5 + 0.15 * Math.sin(this.t * 3.1));
  }
  private applyClimberLook(): void {
    const c = this.crew[0], cls = this.climberClass;
    if (!cls) return;
    const a = this.artFor(`climber-${cls}`) ?? this.artFor('climber');
    c.spr.anims.stop(); // a running strip animation would keep drawing the previous texture's frames
    if (a) {
      c.spr.setTexture(a.key).setOrigin(a.a.anchor[0], a.a.anchor[1]).clearTint(); c.tintMode = -1;
      c.base = a.a.scale; c.fs = 1; c.id = a.key.slice(4);
      this.playAnim(c.spr, c.id, 'idle');
    } else { c.spr.setTexture(`crew-climber-${cls}`).setOrigin(0.5, this.feet(`crew-climber-${cls}`)); c.base = 0.5; c.id = 'climber'; }
    this.emblem.setTint(toInt(CLASS_TINT[`climber-${cls}`]));
  }

  // ---------- the pet: v0.3 v.pet (any animal; Vesper = the dragon), else the v0.1/v0.2 dragon ----------
  private petPounce = 0; private petNow = ''; private petNick = '';
  /** The pet's texture: its own art, else art2's numbering, else (Vesper or no art) the dragon of its tier, else the painted dragon. */
  private petLook(p: PetView): { key: string; w: number; anchor: [number, number]; look: DragonLook } {
    const tier = Math.max(1, Math.min(3, p.tier)), look: DragonLook = (['hatchling', 'drake', 'sky'] as const)[tier - 1];
    const alt = `pet-${p.id}-${tier - 1}`, dragonId = `dragon-${look}`;
    this.requestSprite(p.sprite); this.requestSprite(alt); this.requestSprite(dragonId);
    const art = this.artFor(p.sprite) ?? this.artFor(alt) ?? this.artFor(dragonId);
    if (art) return { key: art.key, w: art.a.w, anchor: art.a.anchor, look };
    return { key: `dragon-${look}`, w: 192, anchor: [0.5, this.feet(`dragon-${look}`)], look };
  }
  private updateDragon(v: V02View, dtReal: number): void {
    const k = this.k;
    if (v.allies) { // v0.3: the roster pet
      const p = v.pet;
      if (!p) { this.dragon.setVisible(false); this.dragonShadow.setAlpha(0); this.dragonLookNow = ''; this.petNow = ''; return; }
      this.petNick = p.name; // PETS (order 106): the player's name for it (the species name by default)
      const L = this.petLook(p);
      if (this.petNow !== `${p.id}|${p.tier}|${L.key}`) { if (this.petNow && this.petNow.split('|')[0] !== p.id) this.dragonPop = 0; this.petNow = `${p.id}|${p.tier}|${L.key}`; this.dragon.anims.stop(); this.dragon.setTexture(L.key).setOrigin(L.anchor[0], L.anchor[1]); this.dragonAnchor = L.anchor[1]; this.dragonLookNow = L.look; }
      this.dragonPop = Math.min(1, this.dragonPop + dtReal / 0.45);
      this.petPounce = Math.max(0, this.petPounce - dtReal / 0.5);
      const size = PET_SIZE[Math.max(1, Math.min(3, p.tier)) - 1] * k * (this.g.reduceMotion ? 1 : 0.4 + 0.6 * backOut(this.dragonPop));
      this.dragonSize = size; this.dragonY = this.groundLine;
      const pz = this.g.reduceMotion ? 0 : Math.sin(Math.min(1, this.petPounce) * Math.PI) * 26 * k; // a pounce along the ground
      this.dragonX = Math.max(size * 0.5 + 2, this.cx(PARTY_PET_X)) + pz; // the far left of the formation, fully on screen (QA N8)
      const sc = size / L.w;
      this.dragon.setVisible(true).setRotation(0).setPosition(this.dragonX, this.dragonY).setAlpha(1).setScale(sc, sc * (1 + 0.03 * Math.sin(this.t * 4.2)));
      const sw = size * 0.8;
      this.dragonShadow.setPosition(this.dragonX, this.groundLine + 1).setDisplaySize(sw, sw * 0.24).setAlpha(0.4 * this.shadowK());
      return;
    }
    const d = v.dragon;
    if (!d) { this.dragon.setVisible(false); this.dragonShadow.setAlpha(0); this.dragonLookNow = ''; return; }
    const look = dragonLook(d.stage);
    if (look !== this.dragonLookNow) { this.dragonLookNow = look; this.dragonPop = 0; this.requestSprite(dragonSprite(d.stage)); }
    const art = this.artFor(dragonSprite(d.stage));
    if (art) { if (this.dragon.texture.key !== art.key) { this.dragon.setTexture(art.key).setOrigin(art.a.anchor[0], art.a.anchor[1]); this.dragonAnchor = art.a.anchor[1]; } }
    else if (this.dragon.texture.key !== `dragon-${look}`) { this.dragonAnchor = this.feet(`dragon-${look}`); this.dragon.setTexture(`dragon-${look}`).setOrigin(0.5, this.dragonAnchor); }
    this.dragonPop = Math.min(1, this.dragonPop + dtReal / 0.45);
    this.hatchFlash = Math.max(0, this.hatchFlash - dtReal * 4);
    const size = DRAGON_SIZE[look] * k * (this.g.reduceMotion ? 1 : 0.4 + 0.6 * backOut(this.dragonPop));
    const scale = size / (art ? art.a.w : 192);
    this.dragonSize = size;
    this.dragonY = this.groundLine; // every stage stands: feet on the ground line, never a bob or a hover
    if (look === 'egg') {
      const prog = d.hatchNeed > 0 ? d.hatchKills / d.hatchNeed : 0;
      this.wobble += dtReal * (2 + 10 * prog);
      this.dragonX = this.cx(0.49);
      this.dragon.setRotation(Math.sin(this.wobble * 3) * 0.05 * (0.3 + prog) * (Math.sin(this.wobble) > 0.6 ? 2.4 : 1)).setScale(scale);
    } else {
      // Behind the crew line, clear of the Climber and of the enemy; its life is a wingbeat squash pivoting on its feet.
      this.dragonX = this.cx(DRAGON_X);
      this.dragon.setRotation(0).setScale(scale, scale * (1 + 0.05 * Math.sin(this.t * 9)));
    }
    this.dragon.setVisible(true).setPosition(this.dragonX, this.dragonY).setAlpha(1);
    if (this.hatchFlash > 0 && !this.g.reduceFlashing) this.dragon.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL).setAlpha(0.6 + 0.4 * (1 - this.hatchFlash));
    else if (this.dragon.tintMode === Phaser.TintModes.FILL) this.dragon.setTint(this.unitCol).setTintMode(Phaser.TintModes.MULTIPLY);
    const sw = size * 0.8;
    this.dragonShadow.setPosition(this.dragonX, this.groundLine + 1).setDisplaySize(sw, sw * 0.24).setAlpha(0.4 * this.shadowK());
  }
  /** The dragon's visual centre (the mouth and the event rings key off it). */
  private dragonMidY(): number { return this.dragonY - this.dragonSize * (this.dragonAnchor - 0.5); }
  private breath(amount: number): void {
    const k = this.k, size = this.dragonSize || DRAGON_SIZE[this.dragonLookNow || 'hatchling'] * k, f = this.lead;
    const mx = this.dragonX + size * 0.42, my = this.dragonMidY() - size * 0.12;
    const cols = [0xfff0b0, 0xffb25a, 0xff6a3a];
    for (let i = 0; i < 6; i++) { const p = this.proj('fx-glow', mx, my, f.hx + rnd(-20, 20) * k, f.cy + rnd(-18, 18) * k, cols[i % 3], 0.16 + i * 0.03, rnd(0.18, 0.3), 0.7); p.foe = f.i; } // R2: six 0.55k ADD discs read as one white blob
    this.c.feel.addDamage(amount, false); // rolls into the enemy's one total: no new text on screen
  }
  /** The v0.3 pet's attack (core's petAttack): a pounce along the ground and a bolt of its colour at the lead foe; Vesper breathes. */
  private petAttack(dmg: number): void {
    if (!this.dragon.visible || !this.lead.alive) return;
    const k = this.k, f = this.lead;
    if (this.petNow.startsWith('vesper|')) this.breath(0);
    else {
      this.petPounce = 1;
      const x0 = this.dragonX + this.dragonSize * 0.35, y0 = this.dragonMidY();
      const p = this.proj('fx-glow', x0, y0, f.hx + rnd(-12, 12) * k, f.cy + rnd(-12, 12) * k, 0xffe0a0, 0.3, 0.22, 0.8, 16 * k, true); p.foe = f.i;
      this.dust(this.dragonX, -1, 3);
    }
    this.hitNumber(dmg, f, 1);
  }
  /** Start (or chain) a swing at foe `aim`: a swing already out keeps its pose and strikes again, so rapid taps never snap the crew back. */
  private trigger(c: Crew, aim: number): void {
    const k = this.k, melee = c.style === 'melee', v = c.lunge > 0 && melee ? dashCurve(1 - c.lunge) : 0, f = this.foes[aim] ?? this.lead;
    c.aim = f.i;
    c.lunge = melee ? 1 - 0.3 * v : 1;
    c.struck = false;
    const gap = f.hx - f.dispW * 0.3 - this.cx(c.fx) - 18 * k; // to the foe's near edge, along the ground
    c.reach = Math.max(10 * k, Math.min(gap, c === this.crew[0] ? 40 * k : this.W * 0.5)) * (this.g.reduceMotion ? 0.35 : 1); // the knight at the back charges the whole way
  }
  private aimed(c: Crew): Foe { const f = this.foes[c.aim]; return f && f.alive ? f : this.lead; }
  /** The strike moment of a dash: the slash arc on its foe, sparks, a recoil and a ground-dust puff at the striker's feet. */
  private meleeStrike(i: number): void {
    const k = this.k, c = this.crew[i], f = this.aimed(c), hx = f.hx - f.dispW * 0.18 + rnd(-8, 8), hy = f.cy + rnd(-16, 10);
    const col = i === 0 ? 0x6fe6dc : c.ally ? 0xffa860 : [0x6fe6dc, 0xffb27a, 0, 0, 0, 0x9ab8ff][i]; // saturated: pale tints under ADD went white (QA N9)
    if (f.alive) {
      f.squash = 1; f.coreFlare = Math.min(1, f.coreFlare + 0.35);
      f.kx = Math.min(16 * k, f.kx * 0.4 + rnd(7, 11) * k);
      if (i > 0 && !f.tg.on && !this.g.reduceFlashing && this.weather.flashes.allow(performance.now(), false)) f.hitT = f.hitT <= -FLASH_GAP ? FLASH_S : f.hitT;
    }
    this.slash(f, hx, hy, col, 0.24, 0.4, 0.7, i === 0 ? 0.7 : 0.8, -0.55 + rnd(0, 0.35));
    if (i > 0) this.burst(hx, hy, 8, col, 0.8);
    this.dust(c.spr.x, -1, 3);
    this.kick(2.5);
  }
  /** One afterimage of a sprite (a copy of its current frame and pose, fading). */
  private ghostA = new Float32Array(GHOSTS).fill(0.3);
  private afterimage(sp: Spr, a0 = 0.3): void {
    const i = (this.ghostHead = (this.ghostHead + 1) % GHOSTS);
    this.ghosts[i].setTexture(sp.texture.key, sp.frame.name).setOrigin(sp.originX, sp.originY).setPosition(sp.x, sp.y).setScale(sp.scaleX, sp.scaleY).setRotation(sp.rotation).setTint(0x9fb8e0).setTintMode(Phaser.TintModes.MULTIPLY).setAlpha(a0).setVisible(true);
    this.ghostAge[i] = 0; this.ghostA[i] = a0;
  }
  private updateGhosts(dtReal: number): void {
    for (let i = 0; i < GHOSTS; i++) {
      if (this.ghostAge[i] >= GHOST_LIFE) continue;
      const a = (this.ghostAge[i] += dtReal);
      if (a >= GHOST_LIFE) this.ghosts[i].setVisible(false); else this.ghosts[i].setAlpha(this.ghostA[i] * (1 - a / GHOST_LIFE));
    }
  }
  /** A sandy dust puff kicked up along the ground (pooled sparks, no allocation). */
  private dustN = 0; private dustFrame = -1;
  private dust(x: number, dir: number, n: number, big = 1): void {
    const k = this.k, y = this.groundLine - 2 * k;
    if (this.dustFrame !== this.frame) { this.dustFrame = this.frame; this.dustN = 0; }
    n = Math.min(n, 6 - this.dustN); // many hits at once never pile puffs into a cloud over the party
    if (n <= 0) return;
    this.dustN += n;
    for (let i = 0; i < n; i++) {
      const p = this.emit('fx-glow', x + rnd(-6, 6) * k, y, 0xa8977a, rnd(0.32, 0.5), 0.1 * k * big, 0.26 * k * big, 0.26, NORMAL);
      p.vx = dir * rnd(14, 70) * k + rnd(-12, 12); p.vy = -rnd(8, 34) * k; p.drag = 2.6; p.fade = 0.3;
    }
  }
  /** A projectile reached its foe: sparks, a recoil, a core flare (a ring for the arcing and trailing ones). */
  private arrive(p: P): void {
    const k = this.k, f = this.foes[p.foe] ?? this.lead;
    this.burst(p.tx, p.ty, p.arc || p.trail ? 8 : 5, p.arrive, 0.6);
    if (p.arc || p.trail) this.pulseRing(p.tx, p.ty, p.arrive, 0.45 * this.fxK);
    if (!f.alive) return;
    f.coreFlare = Math.min(1, f.coreFlare + 0.3);
    f.kx = Math.min(16 * k, f.kx * 0.6 + 3 * k); f.squash = Math.max(f.squash, 0.45);
  }
  /** The storm caller's strike: a bolt from the top of the sky down onto a foe, a flash (flash limiter), sparks, a shake. */
  private lightning(f: Foe, tx: number, ty: number, small = false): void {
    const k = this.k, h = Math.max(60, ty - Math.max(0, this.clear - 24)), p = this.emit('fx-bolt', tx, ty - h / 2, 0xd0b0ff, 0.22, (small ? 0.35 : 0.5) * k, (small ? 0.35 : 0.5) * k, 1, ADD);
    p.stretch = h / (96 * k * (small ? 0.7 : 1)); p.fade = 0.3;
    this.burst(tx, ty, small ? 5 : 9, 0xd0b0ff, 0.9); this.pulseRing(tx, ty, 0xe8dcff, (small ? 0.45 : 0.7) * this.fxK);
    if (!small && this.glowNow !== 'off' && !this.g.reduceFlashing && this.weather.flashes.allow(performance.now(), false)) { const fl = this.emit('fx-glow', tx, ty, 0xd0b0ff, 0.2, 0.3 * k, this.flashScale(1.6 * k), 0.65, ADD); fl.fade = 0; }
    if (f.alive) { f.squash = Math.max(f.squash, 0.6); f.coreFlare = Math.min(1, f.coreFlare + 0.5); f.kx = Math.min(16 * k, f.kx * 0.4 + 5 * k); }
    if (!small) this.shake(70, 0.0022);
  }
  /** A crew member / ally attacks foe `aim`: melee dash (the strike lands at p = 0.3), an arrow on an arc, a glowing bolt, or a chain. */
  private crewAttack(i: number, aim: number): void {
    const c = this.crew[i], k = this.k;
    this.trigger(c, aim);
    this.playAnim(c.spr, c.id, 'attack');
    if (i > 0 && ++c.specN % 4 === 0) this.special(i);
    if (c.style === 'melee') return;
    const f = this.aimed(c), x0 = this.cx(c.fx) + 10 * k, y0 = this.groundLine - 34 * k * (this.party ? PARTY_K : 1), tx = f.hx + rnd(-10, 10), ty = f.cy + rnd(-14, 14);
    if (c.style === 'ranged') { const p = this.proj('fx-streak', x0, y0, tx, ty, 0xb8f58a, 0.34, 0.5, 1, 34 * k); p.foe = f.i; } // an arrow on an arc
    else if (c.style === 'magic') { const p = this.proj('fx-glow', x0, y0, tx, ty, 0xffc65a, 0.26, 0.17, 0.85, 8 * k, true); p.foe = f.i; } // a glowing bolt with a trail (R2: a 0.3k pale ADD ball read as a white disc in front of the foe)
    else { // the chain caster: a bolt on the target, then it jumps to the next living foes (Arc Chain)
      this.lightning(f, tx, ty);
      let jumps = this.party ? 2 : 0;
      for (const o of this.foes) if (jumps > 0 && o !== f && o.used && o.alive) { jumps--; this.lightning(o, o.hx + rnd(-6, 6), o.cy + rnd(-8, 8), true); }
    }
  }
  // ---------- named moves (every 4th swing of each ally, every 3rd of the pet, the hero's every few seconds) ----------
  /** The move's name from the data (ally signature, pet attackName, the hero's class ability); '' = none. */
  private moveName(i: number): string {
    if (i === 0) { const cls = this.climberClass; return cls === 'breaker' ? ABILITY.overdrive.name : cls === 'captain' ? ABILITY.goldRush.name : ABILITY.skyfall.name; }
    const c = this.crew[i], id = c.ally || (CREW_TO_ALLY as Record<string, string>)[LEGACY_UNITS[i]] || '';
    return (ALLIES as Record<string, { signature: { name: string } } | undefined>)[id]?.signature.name ?? '';
  }
  /** A crew member's named special at its aimed foe: the callout over its head and a bigger, weapon-shaped effect. */
  private special(i: number): void {
    const c = this.crew[i], f = this.aimed(c), k = this.k, name = this.moveName(i);
    if (!f.alive) return;
    const id = c.ally || (CREW_TO_ALLY as Record<string, string>)[LEGACY_UNITS[i]] || '', head = this.groundLine - c.spr.displayHeight * 0.95 - 8 * k;
    const col = c.style === 'ranged' ? 0xb8f58a : c.style === 'magic' ? (id === 'corin' ? 0x9fffd8 : 0xfff0a0) : c.style === 'chain' ? 0xd0b0ff : 0xffb27a;
    if (name) this.c.feel.callout(name, c.spr.x, '#' + col.toString(16).padStart(6, '0')); // in the callout lane, at the caster's x
    const tx = f.hx, ty = f.cy, feet = this.groundLine;
    if (c.style === 'ranged') { // arrow rain: 5 arrows arc down onto the foe
      for (let j = 0; j < 5; j++) { const x0 = tx - (90 - j * 12) * k, p = this.proj('fx-streak', x0, Math.max(0, this.clear - 20 * k), tx + (j - 2) * 9 * k, ty + rnd(-14, 10) * k, col, 0.36 + j * 0.05, 0.6, 1, 26 * k); p.foe = f.i; }
    } else if (c.style === 'magic' && id === 'corin') { // lute notes: five notes float in arcs to the foe
      for (let j = 0; j < 5; j++) { const p = this.proj('glyph-note', c.spr.x + 10 * k, feet - 50 * k, tx + rnd(-16, 16) * k, ty + rnd(-18, 8) * k, [0x9fffd8, 0xffd0f0, 0xfff0a0][j % 3], 0.5 + j * 0.06, 0.32, 1, (30 + j * 8) * k, true); p.foe = f.i; }
    } else if (c.style === 'magic') { // a flare: a light column on the foe and a bright burst
      this.lightColumn(tx, col); this.burst(tx, ty, 14, col, 1.2); this.pulseRing(tx, ty, col, 1.6 * k);
      if (this.glowNow !== 'off' && !this.g.reduceFlashing) { const fl = this.emit('fx-glow', tx, ty, col, 0.3, 0.4 * k, this.flashScale(2 * k), 0.7, ADD); fl.fade = 0; }
    } else if (c.style === 'chain') { // a storm bolt, then it arcs through every living foe
      this.lightning(f, tx, ty);
      for (const o of this.foes) if (o !== f && o.used && o.alive) this.lightning(o, o.hx + rnd(-6, 6), o.cy, true);
      this.shake(120, 0.004);
    } else { // melee: a heavy double slash and a ground crack under the foe (a rope arc for Brann)
      this.slash(f, tx - f.dispW * 0.1, ty - 6 * k, col, 0.3, 0.5, 0.8, 0.9, -0.7);
      this.slash(f, tx + f.dispW * 0.05, ty + 4 * k, col, 0.26, 0.45, 0.7, 0.5, 0.5);
      if (id === 'brann') { const r = this.proj('fx-streak', c.spr.x + 12 * k, feet - 40 * k, tx, ty, 0xe8c890, 0.16, 0.9, 0.9); r.foe = f.i; r.stretch = 0.4; }
      const crack = this.emit('fx-ring', tx, feet - 1, 0xffd09a, 0.45, 0.5 * k, 1.6 * k, 0.95, ADD); crack.stretch = 0.22; crack.fade = 0.3;
      this.dust(tx, -1, 5, 1.3); this.dust(tx, 1, 5, 1.3);
      f.kx = Math.min(16 * k, f.kx + 10 * k); f.squash = 1;
      this.shake(110, 0.004); this.kick(3);
    }
  }
  /** The pet's named attack (every 3rd): its callout and claw marks across the foe. */
  private petSpecial(f: Foe): void {
    const k = this.k, id = this.party ? this.petNow.split('|')[0] : 'vesper', def = (PETS as Record<string, { name: string; attackName: string } | undefined>)[id];
    // PETS (order 106): a renamed pet calls its move by its name ("Puddle's Spout"); the species keeps the plain move name
    const name = !def?.attackName ? '' : this.party && this.petNick && this.petNick !== def.name ? `${this.petNick}'s ${def.attackName}` : def.attackName;
    if (name) this.c.feel.callout(name, this.dragonX, '#ffc27a');
    for (let j = 0; j < 3; j++) this.slash(f, f.hx + (j - 1) * 10 * k, f.cy + (j - 1) * 6 * k, 0xffa050, 0.28, 0.45, 0.7, 0.7, 1.1);
    this.burst(f.hx, f.cy, 12, 0xffc27a, 1.1);
    f.kx = Math.min(24 * k, f.kx + 12 * k); f.squash = 1;
  }
  private heroN = 0; private heroAt = 0; private petN = 0;
  /** Coins burst from a kill and fly to the gold counter (pooled sparks; no hit on arrival). */
  private coins(x: number, y: number, n: number): void {
    const g = this.gold, gx = g ? g.x : 24, gy = g ? g.y : 24, k = this.k;
    for (let j = 0; j < n; j++) { const p = this.proj('fx-spark', x + rnd(-12, 12) * k, y + rnd(-10, 10) * k, gx + rnd(-6, 6), gy + rnd(-4, 4), j % 2 ? 0xffd24a : 0xfff0a0, 0.55 + j * 0.035, 0.5, 1, rnd(30, 80) * k); p.tag = -2; }
  }
  /** Dying foes: a copy of the last frame launches away with a spin and fades (the living foes never leave the ground). */
  private corpses: { img: Img; t: number; dir: number; x: number; y: number; s: number }[] = [];
  private launch(f: Foe): void {
    let c = this.corpses.find((o) => o.t >= 1);
    if (!c) { if (this.corpses.length >= MAX_FOES) c = this.corpses[0]; else { c = { img: this.add.image(0, 0, 'fx-glow').setDepth(2.5).setVisible(false), t: 1, dir: 1, x: 0, y: 0, s: 1 }; this.corpses.push(c); } }
    const b = f.spr;
    c.img.setTexture(b.texture.key, b.frame.name).setOrigin(b.originX, 0.55).setTint(b.tintTopLeft).setTintMode(Phaser.TintModes.MULTIPLY).setVisible(true).setAlpha(1);
    c.t = 0; c.dir = 1; c.x = b.x; c.y = this.groundLine - b.displayHeight * (b.originY - 0.55); c.s = b.scaleX;
    c.img.setPosition(c.x, c.y).setScale(b.scaleX, b.scaleY);
  }
  private updateCorpses(dt: number): void {
    const k = this.k, rm = this.g.reduceMotion;
    for (const c of this.corpses) {
      if (c.t >= 1) continue;
      c.t = Math.min(1, c.t + dt / 0.55);
      const e = c.t, up = rm ? 0 : Math.sin(Math.PI * Math.min(1, e * 1.15)) * 46 * k;
      c.img.setPosition(c.x + (rm ? 0 : c.dir * 90 * k * e), c.y - up).setRotation(rm ? 0 : c.dir * 1.5 * e * e).setScale(c.s * (1 - 0.3 * e)).setAlpha(1 - e * e);
      if (c.t >= 1) c.img.setVisible(false);
    }
  }
  /** A heal (int-core: { t: 'heal'; src: 'ally' | 'pet' | 'song' | 'regen'; who: healer id; amount; targets }): a green beam and a note
   *  from the healer (`who`) to each target and a green number over each; regen is quiet (small green numbers only). */
  private heal(e: Record<string, unknown>): void {
    const k = this.k, amount = Number(e.amount ?? 0), cat = String(e.src ?? ''), who = String(e.who ?? '');
    const raw = e.targets, tg = this.resolveTargets(Array.isArray(raw) && raw.length ? (raw as string[]) : 'all');
    const petWho = cat === 'pet' || (this.party && who !== '' && this.petNow.startsWith(`${who}|`));
    const hi = petWho ? -1 : this.unitIndex(who), beam = cat !== 'regen' && (hi >= 0 || (petWho && this.dragon.visible));
    const hx = hi >= 0 ? this.crew[hi].spr.x : this.dragonX || this.cx(PET_X), hy = hi >= 0 ? this.groundLine - this.crew[hi].spr.displayHeight * 0.6 : this.dragonMidY();
    for (const i of tg) {
      const c = this.crew[i], tx = c.spr.x, ty = this.groundLine - c.spr.displayHeight * 0.55;
      if (beam && i !== hi) {
        const p = this.proj('fx-glow', hx, hy, tx, ty, 0x7dff8a, 0.32, 0.3, 1, 20 * k, true); p.tag = -2;
        const n = this.proj('glyph-note', hx, hy - 10 * k, tx + rnd(-10, 10) * k, ty - 20 * k, cat === 'song' ? 0xffd0f0 : 0x9fffb8, 0.5, 0.3, 1, 40 * k); n.tag = -2;
      }
      if (beam) this.pulseRing(tx, this.groundLine - 4 * k, 0x7dff8a, 1.2 * k);
    }
    // order 129 (Hunter: "why am I randomly healing"): ONE small green number per heal, saying where it came from, over the party HP
    // (the Climber), on two alternating lanes above the red damage numbers so two heals never sit on each other
    if (amount > 0) {
      const cl = this.crew[0].spr, v = this.vNow;
      const src = cat === 'regen' ? 'kill' : cat === 'pet' || petWho ? v?.pet?.name ?? 'Pet' : v?.allies?.find((a) => a.id === who)?.name ?? (who || 'Ally');
      void cl; // QA N13: '+1 HP · Bubbles' printed onto a '-2.1' hurt number: heals have their own lane by the party HP (feel.heal)
      this.c.feel.heal(`+${this.c.fmt(amount)} HP · ${src}`);
    }
  }
  private vNow: V02View | null = null;
  /** The heal lane's row: under the left HUD chips (HP, buffs) that stand in the fight, else under the HUD. */
  private healY(): number {
    let y = this.clear;
    for (const c of this.ctrls) if ((c.x0 + c.x1) / 2 < this.W / 2 && c.y0 < this.groundY * 0.6) y = Math.max(y, c.y1);
    return y + 12 * Math.max(0.8, Math.min(3, this.k / 1.1));
  }
  // ---------- STATUS (order 124): burning / acid / frozen / weakened on the party ----------
  /** Eased 0..1 strength of each debuff's look; emission clocks; the last status callout (one at a time). */
  private stK = { burn: 0, acid: 0, frozen: 0, weaken: 0 }; private stOn = { burn: 0, acid: 0, frozen: 0, weaken: 0 };
  private stAcc = 0; private stCallAt = -9999; private idleT = 0; private stTinted = false;
  /** A debuff landed: a tinted puff on the party and its callout over the Climber (never while another status callout shows). */
  private statusOn(id: string): void {
    const look = STATUS_LOOK[id as StatusId];
    if (!look) return;
    const k = this.k, now = performance.now();
    for (let i = 0; i < 3; i++) { const c = this.crew[i]; if (c.shown > 0 && c.spr.visible) this.burst(c.spr.x, this.groundLine - c.spr.displayHeight * 0.5, 7, look.col, 0.7, true); }
    if (now - this.stCallAt < 1100) return;
    this.stCallAt = now;
    const cl = this.crew[0].spr;
    this.c.feel.callout(look.call, cl.x, look.css, 1);
  }
  private updateStatus(v: V02View, dtReal: number, dt: number): void {
    const on = this.stOn;
    on.burn = on.acid = on.frozen = on.weaken = 0;
    for (const x of v.statuses ?? NO_STATUS) if (x.kind === 'debuff' && x.id in on) on[x.id as StatusId] = x.id === 'burn' ? Math.max(1, x.stacks) : 1;
    const K = this.stK, e = Math.min(1, dtReal * 6);
    let any = 0;
    for (const id of STATUS_IDS) { K[id] += ((on[id] > 0 ? 1 : 0) - K[id]) * e; if (K[id] < 0.01 && on[id] === 0) K[id] = 0; any += K[id]; }
    this.idleT += dt * (1 - 0.7 * K.frozen); // Frozen: the idle breathing and sway slow right down
    if (any === 0) { if (this.stTinted) { this.stTinted = false; for (const c of this.crew) c.tintVer = -1; } return; } // updateCrew re-tints next frame
    // the tint: Frozen bluish, Burn an orange pulse, Acid sickly green, Weaken a dull violet (MULTIPLY: it darkens, never a white fill)
    let col = 0xffffff;
    if (K.weaken) col = lerpCol(col, STATUS_LOOK.weaken.tint, 0.35 * K.weaken);
    if (K.acid) col = lerpCol(col, STATUS_LOOK.acid.tint, 0.6 * K.acid);
    if (K.burn) col = lerpCol(col, STATUS_LOOK.burn.tint, (0.3 + 0.22 * Math.sin(this.t * 7)) * K.burn);
    if (K.frozen) col = lerpCol(col, STATUS_LOOK.frozen.tint, 0.8 * K.frozen);
    this.stTinted = true;
    for (let i = 0; i < 3; i++) {
      const c = this.crew[i];
      if (c.shown === 0 || c.tintMode !== 0) continue;
      c.spr.setTint(mulInt(mulInt(c.row ? 0xd0d6ee : c.tint, col), this.unitCol)).setTintMode(Phaser.TintModes.MULTIPLY);
      c.tintVer = -1; // updateCrew re-applies its own tint the frame the status fades
    }
    // the particles: a few per member per beat, capped by the pool; none with particles off
    if (this.g.particles === 'off' || this.downOn) return;
    this.stAcc += dtReal;
    if (this.stAcc < 0.07) return;
    this.stAcc = 0;
    const k = this.k, lots = this.g.particles === 'low' ? 0.5 : 1;
    for (let i = 0; i < 3; i++) {
      const c = this.crew[i];
      if (c.shown === 0 || !c.spr.visible) continue;
      const x = c.spr.x, h = c.spr.displayHeight, w = c.spr.displayWidth * 0.3, top = this.groundLine - h;
      if (on.burn && Math.random() < 0.55 * lots * (0.6 + 0.2 * on.burn)) { // small flames licking up from the body: orange, never white
        for (let n = 0; n < on.burn; n++) {
          const p = this.emit('fx-glow', x + rnd(-w, w), this.groundLine - rnd(0.1, 0.75) * h, n & 1 ? 0xff9a3a : 0xff6a1a, rnd(0.35, 0.55), rnd(0.13, 0.2) * k, 0.03 * k, 0.75, ADD);
          p.vy = -rnd(40, 75) * k; p.vx = rnd(-8, 8) * k; p.fade = 0.5; p.stretch = 1.6;
        }
        if (Math.random() < 0.3) { const q = this.emit('fx-spark', x + rnd(-w, w), top + h * 0.3, 0xffc070, 0.5, 0.25 * k, 0.05 * k, 0.8, ADD); q.vy = -rnd(60, 100) * k; q.fade = 0.5; }
      }
      if (on.acid && Math.random() < 0.45 * lots) { // green drips running off, and a bubble now and then
        const d = this.emit(this.fx('drop'), x + rnd(-w, w), top + rnd(0.25, 0.6) * h, 0x5adf3a, 0.5, 0.22 * k, 0.16 * k, 0.9, NORMAL);
        d.vy = 25 * k; d.g = 320 * k; d.fade = 0.35;
        if (Math.random() < 0.7) { const b = this.emit('fx-glow', x + rnd(-w, w), this.groundLine - rnd(0.1, 0.6) * h, 0x7cff4a, 0.7, 0.06 * k, 0.13 * k, 0.65, ADD); b.vy = -rnd(14, 26) * k; b.fade = 0.3; }
      }
      if (on.frozen && Math.random() < 0.4 * lots) { // ice crystals clinging to the body (slow, hanging), a cold mist at the feet
        const sh = this.emit(this.fx(Math.random() < 0.5 ? 'shard0' : 'shard1'), x + rnd(-w, w) * 1.1, this.groundLine - rnd(0.05, 0.85) * h, 0x6cb8ff, rnd(0.6, 0.9), rnd(0.13, 0.2) * k, rnd(0.11, 0.16) * k, 0.75, NORMAL);
        sh.img.setRotation(rnd(-0.6, 0.6)); sh.vy = rnd(-4, 4) * k; sh.fade = 0.35;
        if (Math.random() < 0.4) { const m = this.emit('fx-glow', x + rnd(-w, w), this.groundLine - 4 * k, 0x8fd0ff, 0.9, 0.3 * k, 0.45 * k, 0.32, ADD); m.vx = rnd(-10, 10) * k; m.fade = 0.4; }
        if (Math.random() < 0.2) { const f = this.emit('fx-glow', x, this.groundLine - h * 0.5, 0x5a9aff, 0.9, (h / 128) * 0.9, (h / 128) * 1.0, 0.16, ADD); f.fade = 0.5; } // the frost sheen: a capped, tinted glow over the body
      }
      if (on.weaken && Math.random() < 0.3 * lots) { // dull violet motes sinking off the shoulders
        const m = this.emit('fx-glow', x + rnd(-w, w), top + rnd(0.1, 0.4) * h, 0x8a6ad0, 0.7, 0.07 * k, 0.03 * k, 0.6, ADD); m.vy = rnd(18, 34) * k; m.fade = 0.4;
      }
    }
  }
  /** Floor cleared (canvas part): slow-mo on the last kill, a camera punch, a grounded cheer (squash-bob, sparkles; nobody floats),
   *  then the walk: the ground and sky scroll past during the spawn hold while the crew step in place. */
  private cheer = 0; private walk = 0; private walkK = 0;
  private floorCleared(): void {
    if (!this.g.reduceMotion) { this.slowT = Math.max(this.slowT, 0.42); this.slow = 0.3; this.punch = Math.max(this.punch, 0.55); }
    this.cheer = 1; this.walk = 1.25;
    for (const c of this.crew) if (c.spr.visible) this.burst(c.spr.x, this.groundLine - c.spr.displayHeight * 0.9, 5, 0xfff0b0, 0.6);
  }
  // ---------- the foes fight back (public: wired at integration) ----------
  private resolveTargets(targets: Targets): number[] {
    const out: number[] = [];
    if (targets === 'all') { for (let i = 0; i < this.crew.length; i++) if (this.crew[i].shown > 0) out.push(i); }
    else for (const id of targets) { const i = this.unitIndex(id); if (i >= 0 && !out.includes(i)) out.push(i); }
    return out.length ? out : [0];
  }
  /** The foe that throws an attack: by slot (the event's `from`), else the lead. */
  private striker(from?: number): Foe | null { const f = this.foeBySlot(from) ?? this.lead; return f && f.alive ? f : null; }
  /** A readable wind-up that lasts exactly `ms` (real time: hit-stop and slow-mo do not stretch it; players parry on it). The pose is held
   *  (never past 1.2 s) until enemyStrike() plays the attack. Everything stays on the ground: rises are in scale, slides along x.
   *  The ground disc under each target fills to its rim over the wind-up (boss-vfx 'telegraph'); its fill end is the Guard moment. */
  enemyTelegraph(kind: TelegraphKind, ms: number, targets: Targets = 'all', from?: number, o: { unblockable?: boolean; twist?: 'jitter' | 'double' | 'feint'; feintMs?: number; disc?: boolean } = {}): void {
    if (!this.ready) return;
    const f = this.striker(from);
    if (!f) return;
    this.endTelegraph(f);
    const T = f.tg;
    T.on = true; T.kind = kind; T.dur = Math.max(0.05, ms / 1000); T.t = 0; T.t0 = performance.now(); T.hold = 0; T.fired = false; T.red = false; T.tgt = this.resolveTargets(targets);
    this.anyTele = true;
    f.glyph.setTexture(`glyph-${kind}`);
    // elites and Guardians: every 3rd throw is a named special (a Guardian's bossMove names its own); a bigger wind-up
    f.atkN++;
    if ((f.kind === 'elite' || (f.boss && !this.group)) && f.atkN % 3 === 0) { T.special = true; this.c.feel.callout(KIND_NAME[kind], f.hx, '#' + ATK_COL[kind].toString(16).padStart(6, '0'), f.boss ? 2 : 1); }
    if (o.disc !== false) playVfx(this, 'telegraph', { ...this.vfxBase(f), targets: this.feetOf(T.tgt), ms, unblockable: o.unblockable || kind === 'charge', twist: o.twist, feintMs: o.feintMs });
    this.lastTele = { f, ms, at: performance.now(), tgt: T.tgt };
  }
  private lastTele: { f: Foe; ms: number; at: number; tgt: number[] } | null = null;
  /** The feet of crew places (the boss-vfx targets). */
  private feetOf(tgt: readonly number[]): { x: number; y: number }[] { return tgt.map((i) => ({ x: this.crew[i].spr.x, y: this.groundLine })); }
  /** boss-vfx options every call shares: the foe's emit point, the ground, the unit scale, quality and the accessibility switches. */
  private vfxBase(f: Foe): { from: { x: number; y: number }; ground: number; k: number; quality: Quality; reduceMotion: boolean; reduceFlashing: boolean } {
    return { from: { x: f.x - f.dispW * 0.12, y: f.cy - f.dispH * 0.08 }, ground: this.groundLine, k: this.k, quality: this.vfxQuality(), reduceMotion: this.g.reduceMotion, reduceFlashing: this.g.reduceFlashing };
  }
  private endTelegraph(f: Foe): void {
    const T = f.tg;
    if (!T.on && !T.red) return;
    T.on = false; T.special = false; f.tgX = f.tgSq = f.tgUp = 0;
    for (const o of f.tgFx) o.setVisible(false);
    f.wgl.setVisible(false); f.glyph.setVisible(false);
    f.tgRing.setVisible(false);
    let any = false;
    for (const o of this.foes) if (o.tg.on) any = true;
    if (!any) for (const r of this.reticles) r.setVisible(false);
    this.anyTele = any;
    if (T.red) { T.red = false; f.tintVer = -1; }
  }
  private updateTelegraph(f: Foe): void {
    const T = f.tg;
    if (!T.on) return;
    T.t = (performance.now() - T.t0) / 1000; // wall clock, not summed frame times: a dropped frame never stretches the wind-up the player parries on
    if (T.t > T.dur + 1.2) { this.endTelegraph(f); return; }
    const k = this.k, rm = this.g.reduceMotion, p = Math.min(1, T.t / T.dur), e = ease(p), fx = f.hx - f.dispW * 0.28, fy = f.cy - f.dispH * 0.05;
    f.tgX = f.tgSq = f.tgUp = 0;
    switch (T.kind) {
      case 'strike': // the foe rears back, a white glint at the end
        if (!rm) { f.tgX = 18 * k * e; f.tgSq = e; } // a lean back, away from the party
        // R2 white blob: the glint (the Guard tell) was a 1.4k pure-white ADD star at full alpha on the foe's front; warm, smaller, still the brightest beat
        if (p >= 0.85 && !T.fired) { T.fired = true; this.emit('fx-spark', fx, fy, 0xffe6a0, 0.3, 0.3 * k, 0.9 * k, 0.85, ADD).fade = 0.3; this.pulseRing(fx, fy, 0xffd27a, 0.6 * k); }
        break;
      case 'volley': { // orbs charge around the foe, then a reticle on each target
        const cy = f.cy - f.dispH * 0.12;
        for (let j = 0; j < 3; j++) {
          const a = this.t * 5 + j * 2.094, r = (46 - 24 * e) * k * Math.min(1, f.dispW / 120 + 0.3);
          f.tgFx[j].setVisible(true).setPosition(f.hx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.6).setScale((0.12 + 0.18 * e) * k).setAlpha(0.4 + 0.5 * e).setTint(0xff8a5a);
        }
        if (!rm) f.tgSq = 0.4 * e;
        if (p >= 0.7) for (const i of T.tgt) this.reticles[i].setVisible(true).setPosition(this.crew[i].spr.x, this.groundLine - 44 * k).setScale((0.4 + 0.05 * Math.sin(this.t * 14)) * k).setAlpha(0.9);
        break;
      }
      case 'slam': { // the foe rises in scale (feet pinned); a crack ring grows under the party
        if (!rm) f.tgUp = 0.2 * e;
        const w = 30 + (this.W * 0.55 - 30) * e;
        f.tgRing.setVisible(true).setTint(0xff9a4a).setPosition(this.cx(0.24), this.groundLine + 2).setDisplaySize(w, w * 0.2).setAlpha(0.2 + 0.5 * e);
        break;
      }
      case 'venom': { // green drips fall from the foe and gather into an orb
        f.tgFx[0].setVisible(true).setPosition(fx, fy).setScale((0.1 + 0.25 * e) * k).setAlpha(0.5 + 0.4 * e).setTint(0x7aff5a);
        if ((this.frame % 3) === 0) { const d = this.emit('fx-glow', fx + rnd(-10, 10) * k, fy + rnd(0, 14) * k, 0x7aff5a, 0.45, 0.07 * k, 0.04 * k, 0.8, ADD); d.vy = 20 * k; d.g = 340; d.fade = 0.4; }
        break;
      }
      case 'stun': // crackling sparks on each targeted crew member
        if ((this.frame & 1) === 0) for (const i of T.tgt) {
          const a = rnd(0, 6.283), q = this.emit('fx-spark', this.crew[i].spr.x + Math.cos(a) * 20 * k, this.groundLine - rnd(16, 84) * k, rnd(0, 1) < 0.5 ? 0x9ad8ff : 0xfff0a0, 0.2, 0.85 * k, 0.3 * k, 1, ADD);
          q.fade = 0.3;
        }
        break;
      case 'charge': { // the foe digs in and slides back, glowing; its last 20% glows RED (the unblockable cue)
        // (the shared wind-up layer below still adds the rise, the glow and the glyph)
        if (!rm) f.tgX = 26 * k * e;
        if ((this.frame % 6) === 0 && !rm) this.dust(f.hx + f.tgX + 22 * k, 1, 1);
        const red = p >= 0.8;
        if (red && !T.red) { T.red = true; f.tintVer = -3; }
        f.tgFx[0].setVisible(true).setPosition(f.hx + f.tgX, f.cy).setScale((f.dispH / 128) * 1.25).setTint(red ? 0xff2a1a : 0xffe6a0).setAlpha(red ? 0.45 + 0.25 * Math.sin(this.t * 22) : 0.18 + 0.2 * e);
        break;
      }
    }
    // beat 1 (WIND-UP), every kind: a rise to ~1.08 (feet pinned), a glow of the kind's colour behind it, and the kind's glyph over its head
    if (!rm) f.tgUp = Math.max(f.tgUp, 0.08 * e);
    const col = T.red ? 0xff2a1a : ATK_COL[T.kind], big = f.boss || f.kind === 'elite' || T.special ? 1.35 : 1;
    f.wgl.setVisible(true).setPosition(f.x || f.hx, f.cy).setScale(((f.half * 2.5 * big) / 128) * (0.75 + 0.25 * e)).setTint(col).setAlpha(0.12 + 0.5 * e);
    const gy = Math.max(this.clear + 16 * k, (f.by || this.foeTop(f)) - (this.group ? 34 : 10) * Math.max(1, k / 1.1) - 14 * k);
    // the lead's rolling total is centred over its head: the glyph stands beside it, not on it
    const gx = f === this.lead && this.groupN > 1 ? Math.min(this.W - 16 * k, f.hx + 30 * Math.max(1, k / 1.1) + 14 * k * big) : f.hx;
    f.glyph.setVisible(true).setTint(col).setPosition(gx, gy).setScale((0.4 + (rm ? 0 : 0.05 * Math.sin(this.t * 12))) * k * big * (0.5 + 0.5 * Math.min(1, p * 4))).setAlpha(Math.min(1, p * 5));
  }
  /** The attack lands. kind/targets/blocked say what, on whom and how the player's guard went; power01 = the share of party max HP (it sizes the
   *  hit, the flinch and the shake); from = the foe slot that throws it. 'good' = a blue shield flash and a smaller hit; 'perfect' = a parry
   *  clash, a 120 ms hit-stop and the foe staggers back; the targets flinch and show red numbers. Called with the telegraph's kind it plays
   *  on from the held pose. */
  enemyStrike(power01 = 0.2, kind: TelegraphKind = 'strike', targets: Targets = ['climber'], blocked: Blocked = 'none', from?: number, dmg = 0, crewDmg = 0): void {
    if (!this.ready || this.down > 0) return;
    const f = this.striker(from);
    if (!f) return;
    const T = f.tg, k = this.k, tgt = this.resolveTargets(targets), front = this.crew[tgt[0]];
    const lean = T.on && T.kind === kind ? f.tgX : 0, fromTg = T.on && T.kind === kind;
    this.endTelegraph(f);
    const gap = f.hx - f.dispW * 0.34 - (front.spr.x + 24 * k);
    f.atk = { kind, p: Math.max(0, Math.min(1, power01)), tgt, blocked, t: 0, lean, reach: Math.max(36 * k, Math.min(gap + 16 * k, 130 * k)), fromTg, hit: false, fired: 0, hitMask: 0, waveX: 0, parried: false, shielded: false, shook: false, foe: f.i, dmg, crewDmg, stopped: false };
    f.strikeX = lean; f.strikeSq = 0;
  }
  private endAtk(f: Foe): void { f.atk = null; f.strikeX = f.strikeSq = 0; }
  private updateAtk(f: Foe, dt: number): void {
    const A = f.atk;
    if (!A) return;
    const k = this.k, rm = this.g.reduceMotion, t = (A.t += dt);
    switch (A.kind) {
      case 'strike': case 'charge': { // lunge along the ground at the front target, hit, return
        const ch = A.kind === 'charge', W = A.fromTg ? 0 : 0.3, L = ch ? 0.2 : 0.16, B = ch ? 0.55 : SENDUP, reach = A.reach * (ch ? 1.15 : 1), from = W > 0 ? 12 * k : A.lean;
        if (t < W) { const e = ease(t / W); f.strikeX = 12 * k * e; f.strikeSq = e; }
        else if (t < W + L) {
          const e = ease((t - W) / L);
          f.strikeX = rm ? 0 : from - (from + reach) * e; f.strikeSq = W > 0 ? 1 - e : 0;
          if (!rm && this.frame % 3 === 0) this.afterimage(f.spr, 0.16); // faint, sparse afterimages: a foe dashes INTO the party
        } else {
          if (!A.hit) { A.hit = true; for (const i of A.tgt) this.crewHit(i, A); }
          const e = ease((t - W - L) / B); f.strikeX = rm ? 0 : -reach * (1 - e); f.strikeSq = 0;
          if (e >= 1) this.endAtk(f);
        }
        break;
      }
      case 'volley': case 'venom': { // shots leave the foe one after another and land on the targets
        f.strikeX = rm ? 0 : 6 * k * Math.sin(Math.min(1, t / 0.25) * Math.PI);
        const gap = A.kind === 'volley' ? 0.08 : 0.1, mx = f.hx - f.dispW * 0.3, my = f.cy - f.dispH * 0.1;
        while (A.fired < A.tgt.length && t >= A.fired * gap) {
          const i = A.tgt[A.fired++], c = this.crew[i], tx = c.spr.x, ty = this.groundLine - 40 * k;
          const sh = A.kind === 'volley' ? this.proj('fx-glow', mx, my, tx, ty, 0xff8a5a, 0.4, 0.26, 1, 18 * k, true) : this.proj('fx-glow', mx, my, tx, ty, 0x7aff5a, 0.5, 0.32, 1, 46 * k, true);
          sh.tag = i; sh.atk = A;
        }
        if (A.fired >= A.tgt.length && t > A.tgt.length * gap + 0.65) this.endAtk(f);
        break;
      }
      case 'slam': { // the slam squashes the foe, then a shockwave runs along the ground through the party
        if (t < 0.16) { f.strikeSq = ease(t / 0.16); f.strikeX = 0; }
        else {
          if (!A.fired) {
            A.fired = 1; A.waveX = f.hx - f.dispW * 0.3;
            this.dust(f.hx - 20 * k, -1, 6, 1.4); this.shake(160, 0.006 + 0.01 * A.p); this.nudge = Math.max(this.nudge, 0.4 + 0.5 * A.p);
          }
          f.strikeSq = Math.max(0, 1 - ease((t - 0.16) / 0.3));
          A.waveX -= 520 * k * dt;
          this.dust(A.waveX, -1, 1, 0.9);
          if ((this.frame & 1) === 0) { const r = this.emit('fx-ring', A.waveX, this.groundLine - 2 * k, 0xffa050, 0.3, 0.35 * k, 0.9 * k, 0.9, ADD); r.stretch = 0.25; r.fade = 0.2; } // the shockwave you can see travel
          let left = Infinity;
          for (const i of A.tgt) {
            const cx = this.crew[i].spr.x;
            if (cx < left) left = cx;
            if (!(A.hitMask & (1 << i)) && A.waveX <= cx + 12 * k) { A.hitMask |= 1 << i; this.crewHit(i, A); }
          }
          if (t > 1.5 || A.waveX < left - 40 * k) this.endAtk(f);
        }
        break;
      }
      case 'stun': { // a bolt from the sky onto each target
        if (!A.fired) {
          A.fired = 1;
          for (const i of A.tgt) {
            const tx = this.crew[i].spr.x, ty = this.groundLine - 30 * k, h = Math.max(60, ty - Math.max(0, this.clear - 24)), q = this.emit('fx-bolt', tx, ty - h / 2, 0xfff0a0, 0.22, 0.5 * k, 0.5 * k, 1, ADD);
            q.stretch = h / (96 * k); q.fade = 0.3;
          }
        }
        if (t >= 0.08 && !A.hit) { A.hit = true; for (const i of A.tgt) this.crewHit(i, A); }
        if (t > 0.5) this.endAtk(f);
        break;
      }
    }
  }
  /** One target takes the hit (or the guard stops it): flinch, sparks, a red number; the first hit of an attack also shakes the camera
   *  and kicks it toward the party. */
  private crewHit(i: number, A: Attack | null): void {
    const c = this.crew[i], k = this.k, pw = A ? A.p : 0.2, bl = A ? A.blocked : 'none', col = A ? ATK_COL[A.kind] : 0xff5a4a;
    const x = c.spr.x, y = this.groundLine - 40 * k;
    if (bl === 'perfect') {
      if (A && !A.parried) { A.parried = true; this.parry(x + 14 * k, y, this.foes[A.foe]); }
      return;
    }
    const m = bl === 'good' ? 0.45 : 1;
    c.fl = 1; c.fk = (12 + 8 * pw) * k * m; // 12-20 k px knockback (a good guard: shorter)
    if (c.ht <= -HIT_GAP) { c.ht = HIT_TINT; if (!this.g.reduceFlashing) c.wf = 0.08; } // a warm flash, then the red flinch tint: once per HIT_TINT + HIT_GAP
    if (A && !A.stopped && !this.g.reduceMotion && this.g.hitStop !== false) { A.stopped = true; this.stopUntil = Math.max(this.stopUntil, performance.now() + 60 + 30 * pw); } // 60-90 ms hit-stop
    this.burst(x, y, Math.round((4 + 5 * pw) * m), col, 0.9, true);
    this.pulseRing(x, y, col, (0.8 + pw) * k * m);
    this.dust(x + 8 * k, -1, 3);
    const dmg = A ? (i === 0 ? A.dmg : A.crewDmg || A.dmg) * m : 0;
    // never on the lead's name tag (a phone puts the boss's tag right over the front crew's heads): left of it
    const L = this.lead, hy = this.groundLine - c.spr.displayHeight * 0.95 - 16 * k, tagged = this.group && L.alive && L.kind !== 'minion' && L.tagTop > 0;
    const hx = tagged && hy > L.tagTop - 14 * k && hy < L.tagTop + 40 * k ? Math.min(x, L.tagX0 - 48 * Math.max(1, k / 1.1)) : x;
    this.c.feel.hurt(dmg > 0 ? `-${this.c.fmt(dmg)}` : `-${Math.max(1, Math.round(pw * 100 * m))}%`, hx, hy); // a red number above the head, never on the face
    if (A && bl === 'good' && !A.shielded) { A.shielded = true; this.shieldFlash(); }
    if (A && !A.shook) { A.shook = true; this.shake(100 + 140 * pw, (0.003 + 0.008 * pw) * m); this.nudge = Math.max(this.nudge, (0.35 + 0.5 * pw) * m); this.kick(-(3 + 5 * pw) * m); }
  }
  /** A bright parry clash: sparks, a ring, a flash (flash limiter), a 120 ms hit-stop (not under Reduce motion / Hit-stop off) and the foe staggers back. */
  private parry(x: number, y: number, f: Foe | undefined): void {
    const k = this.k;
    this.burst(x, y, 16, 0xfff0b0, 1.3); this.pulseRing(x, y, 0xffffff, 1.6 * k);
    if (this.glowNow !== 'off' && !this.g.reduceFlashing && this.weather.flashes.allow(performance.now(), false)) { const fl = this.emit('fx-glow', x, y, 0xfff4d0, 0.2, 0.3 * k, Math.min(this.flashScale(1.6 * k), 1.1 * k), 0.5, ADD); fl.fade = 0; }
    if (!this.g.reduceMotion && this.g.hitStop !== false) this.stopUntil = performance.now() + 120;
    if (f && f.alive) { if (!this.g.reduceMotion) f.kx = Math.min(24 * k, f.kx + 18 * k); f.squash = 1; f.coreFlare = 1; }
    this.nudge = Math.max(this.nudge, 0.5); this.kick(4);
    this.c.feel.hurt('PARRY', x + 10 * k, this.groundLine - this.crew[0].spr.displayHeight * 0.95 - 16 * k, 'parry');
  }
  /** A blue shield flash on the Climber (a good guard). */
  private shieldFlash(): void {
    const k = this.k, cl = this.crew[0], x = cl.spr.x + 12 * k, y = this.groundLine - 44 * k;
    this.pulseRing(x, y, 0x6ab8ff, 1.5 * k);
    if (this.glowNow !== 'off' && !this.g.reduceFlashing && this.weather.flashes.allow(performance.now(), false)) { const f = this.emit('fx-glow', x, y, 0x6ab8ff, 0.24, 0.3 * k, Math.min(this.flashScale(1.3 * k), 0.9 * k), 0.4, ADD); f.fade = 0; }
  }
  /** The Climber's own guard: 'perfect' / 'good' flash; 'whiff' = a stumble (a small rotation wobble) and a grey puff. */
  guardFx(result: 'perfect' | 'good' | 'whiff'): void {
    if (!this.ready) return;
    const k = this.k, cl = this.crew[0], x = cl.spr.x + 12 * k, y = this.groundLine - 44 * k;
    if (result === 'good') this.shieldFlash();
    else if (result === 'perfect') { this.burst(x, y, 10, 0xfff0b0, 1.1); this.pulseRing(x, y, 0xffffff, 1.3 * k); }
    else {
      this.stumble = this.g.reduceMotion ? 0.3 : 1;
      for (let i = 0; i < 3; i++) { const q = this.emit('fx-glow', cl.spr.x + rnd(-8, 8) * k, this.groundLine - 2 * k, 0x9aa0b0, rnd(0.3, 0.45), 0.1 * k, 0.28 * k, 0.4, NORMAL); q.vx = rnd(-30, 30); q.vy = -rnd(8, 26) * k; q.drag = 2.4; q.fade = 0.3; }
    }
  }
  /** A KO'd crew member / ally drops to a kneel (scale, tint and rotation only; feet pinned), greyed, a small KO swirl over their head. */
  unitDown(unit: string): void { const i = this.unitIndex(unit); if (this.ready && i >= 0) this.crew[i].dnOn = true; }
  /** ...and gets back up. */
  unitUp(unit: string): void { const i = this.unitIndex(unit); if (this.ready && i >= 0) this.crew[i].dnOn = false; }
  /** Two sparks circling a downed unit's head (pooled, shown only while it kneels). */
  private koSwirl(i: number, x: number, on: boolean): void {
    const a = this.ko[i * 2], b = this.ko[i * 2 + 1];
    if (!on) { if (a.visible) { a.setVisible(false); b.setVisible(false); } return; }
    const k = this.k, y = this.groundLine - this.crew[i].spr.displayHeight * 0.92, r = 13 * k, w = this.t * 6;
    a.setVisible(true).setPosition(x + Math.cos(w) * r, y + Math.sin(w) * r * 0.35).setScale(0.5 * k).setAlpha(0.9);
    b.setVisible(true).setPosition(x + Math.cos(w + Math.PI) * r, y + Math.sin(w + Math.PI) * r * 0.35).setScale(0.4 * k).setAlpha(0.8);
  }
  // ---------- day / night (public: wired at integration) ----------
  /** Sets the sky phase. dawn / dusk: t = how far through the change (0 = the old look, 1 = the new one; the horizon glow peaks mid-way);
   *  night: t = where the moon is on its arc (0 left .. 1 right); day: unused. The scene eases to the new look over ~4 s (instant: at once). Tints multiply
   *  the backgrounds and the units, so the band's weather and any other grade stack with it. */
  setSkyPhase(phase: SkyPhase, t: number, moon: MoonPhase, instant = false): void {
    if (!this.ready) return;
    this.skyPhase = phase; this.skyT = Math.max(0, Math.min(1, t)); this.skyMoon = moon;
    this.tex(`moon-${moon}`, () => paintMoon(moon));
    this.moonImg.setTexture(`moon-${moon}`);
    this.skyTarget();
    if (instant || !this.skySet) this.sp.set(this.st);
    this.skySet = true; this.skyMoving = !instant;
    this.layoutSkyPhase(); this.applyGrade(); // the moon's place first: the post layer's moon light follows it
  }
  /** The target parameters of the current phase / moon (written into st, no allocation). */
  private skyTarget(): void {
    const st = this.st, ph = this.skyPhase, t = this.skyT, moon = this.skyMoon;
    const nk = ph === 'night' ? 1 : ph === 'day' ? 0 : ph === 'dawn' ? 1 - ease(t) : ease(t);
    let mood = moon === 'full' ? 1.18 : moon === 'new' ? 0.78 : 1; // a full moon brightens the night, a new moon darkens it
    mood = 1 + (mood - 1) * nk;
    for (let c = 0; c < 3; c++) {
      st[P_BR + c] = Math.min(1, (DAY_BG[c] + (NIGHT_BG[c] - DAY_BG[c]) * nk) * mood);
      st[P_UR + c] = Math.min(1, (DAY_U[c] + (NIGHT_U[c] - DAY_U[c]) * nk) * (1 + (mood - 1) * 0.5));
    }
    const tw = ph === 'dawn' || ph === 'dusk' ? Math.sin(Math.PI * t) : 0, day = 1 - nk;
    st[P_GA] = Math.max(0.12 * day * (ph === 'day' ? 1 : 0), 0.38 * tw);
    st[P_GAR] = 1; st[P_GAR + 1] = tw > 0.05 ? 0.69 : 0.82; st[P_GAR + 2] = tw > 0.05 ? 0.44 : 0.45;
    st[P_GB] = 0.3 * tw;
    st[P_GBR] = ph === 'dawn' ? 0.95 : 0.48; st[P_GBR + 1] = ph === 'dawn' ? 0.5 : 0.32; st[P_GBR + 2] = ph === 'dawn' ? 0.8 : 1;
    st[P_STAR] = nk * (moon === 'full' ? 0.75 : 1);
    st[P_MOON] = nk;
    st[P_HALO] = nk * (moon === 'full' ? 0.62 : moon === 'new' ? 0 : 0.28);
    st[P_FIRE] = nk; st[P_MOTE] = moon === 'full' ? nk : 0; st[P_WISP] = moon === 'new' ? nk : 0;
    st[P_SHAD] = 1.25 + (0.55 - 1.25) * nk; // crisp shadows by day, soft ones at night
    st[P_NIGHT] = nk;
  }
  /** Writes the blended parameters onto the sprites: tints (backgrounds, units), the glow quads, the moon, and the post layer's ambient. */
  private applyGrade(): void {
    const sp = this.sp;
    this.bgCol = mulInt(rgbInt(sp[P_BR] * this.dim, sp[P_BR + 1] * this.dim, sp[P_BR + 2] * this.dim), this.eraCol); this.unitCol = rgbInt(sp[P_UR], sp[P_UR + 1], sp[P_UR + 2]);
    this.gradeVer++;
    for (let i = 0; i < 2; i++) { const o = i ? this.back : this.front; o.base.setTint(this.bgCol); o.far.setTint(this.bgCol); o.mid.setTint(this.bgCol); o.sea.setTint(this.bgCol); o.ledge.setTint(this.bgCol); }
    // the foes re-tint on their next frame (updateFoe compares their tint state with gradeVer)
    if (this.hatchFlash <= 0) this.dragon.setTint(this.unitCol);
    const gA = sp[P_GA] > 0.004, gB = sp[P_GB] > 0.004;
    this.glowA.setVisible(gA).setTint(rgbInt(sp[P_GAR], sp[P_GAR + 1], sp[P_GAR + 2])).setAlpha(sp[P_GA]);
    this.glowB.setVisible(gB).setTint(rgbInt(sp[P_GBR], sp[P_GBR + 1], sp[P_GBR + 2])).setAlpha(sp[P_GB]);
    const mv = sp[P_MOON] > 0.01;
    this.moonImg.setVisible(mv).setAlpha(sp[P_MOON]);
    this.moonHalo.setVisible(mv && sp[P_HALO] > 0.01).setAlpha(sp[P_HALO]);
    const sv = sp[P_STAR] > 0.01;
    for (const o of this.stars) o.setVisible(sv);
    const fv = sp[P_FIRE] > 0.01 && this.bandIdx <= 3, mo = sp[P_MOTE] > 0.01, wv = sp[P_WISP] > 0.01;
    for (const o of this.ff) o.setVisible(fv);
    for (const o of this.motes) o.setVisible(mo);
    for (const o of this.wisps) o.setVisible(wv);
    if (Math.abs(sp[P_NIGHT] - this.postNight) > 0.03 || (sp[P_NIGHT] === 0) !== (this.postNight === 0)) { this.postNight = sp[P_NIGHT]; this.post.setNight(sp[P_NIGHT], this.moonImg.x, this.moonImg.y, sp[P_MOON]); }
  }
  /** Where the star layers, the glow quads and the moon sit for this size (and the phase's moon arc). */
  private layoutSkyPhase(): void {
    const W = this.W, k = this.k, gl = this.groundLine, hS = Math.max(gl * 0.62, W * 0.55), s = hS / 800;
    for (const o of this.stars) o.setScale(s).setPosition(0, 0);
    this.glowA.setDisplaySize(W, gl * 0.85).setPosition(0, gl * 0.15);
    this.glowB.setDisplaySize(W, gl * 0.8).setPosition(0, 0);
    const mt = this.skyPhase === 'night' ? this.skyT : this.skyPhase === 'dusk' ? 0 : 1, low = gl * 0.5, high = this.clear + 34 * k;
    const mx = W * (0.14 + 0.72 * mt), my = low + (high - low) * Math.sin(Math.PI * mt), full = this.skyMoon === 'full';
    this.moonImg.setDisplaySize(69 * k, 69 * k).setPosition(mx, my);
    this.moonHalo.setDisplaySize(69 * k * (full ? 4.4 : 2.8), 69 * k * (full ? 4.4 : 2.8)).setPosition(mx, my);
  }
  /** Per frame: the blend toward the target (until settled), then the cheap ambient motion (twinkle, fireflies, motes, wisps) of whatever is visible. */
  private updateSkyPhase(dtReal: number): void {
    const sp = this.sp, st = this.st;
    if (this.skyMoving) {
      const k = Math.min(1, dtReal / 1.2);
      let m = 0;
      for (let i = 0; i < P_N; i++) { const d = st[i] - sp[i]; sp[i] += d * k; if (d > m) m = d; else if (-d > m) m = -d; }
      if (m < 0.006) { sp.set(st); this.skyMoving = false; } // ~6 s at tau 1.2 s: the last 0.6% is invisible
      this.applyGrade();
    }
    this.killDark = Math.max(0, this.killDark - dtReal / 0.35);
    // the backgrounds sit a little back so the fight pops; further back while a telegraph reads, and for a beat on a kill
    const dimWant = (this.anyTele ? 0.82 : 0.94) - (this.g.reduceFlashing ? 0 : 0.2 * this.killDark);
    if (Math.abs(dimWant - this.dim) > 0.002) { this.dim += (dimWant - this.dim) * Math.min(1, dtReal * 7); this.applyGrade(); }
    const t = this.t, k = this.k, rm = this.g.reduceMotion, gl = this.groundLine, W = this.W;
    if (sp[P_STAR] > 0.01) for (let i = 0; i < 3; i++) this.stars[i].setAlpha(sp[P_STAR] * (rm ? 0.8 : 0.6 + 0.4 * Math.sin(t * (1.3 + i * 0.9) + i * 2.1)));
    if (this.ffMode !== (this.bandIdx <= 1 ? 0 : 1)) { // fireflies in the low bands, drifting wisps above them
      this.ffMode = this.bandIdx <= 1 ? 0 : 1;
      for (const o of this.ff) { o.setTint(this.ffMode === 0 ? 0xd8ff7a : 0xa8c0ff); o.setScale(this.ffMode === 0 ? 0.09 * k : 0.2 * k); }
      this.applyGrade();
    }
    const fire = sp[P_FIRE] > 0.01 && this.bandIdx <= 3 ? sp[P_FIRE] : 0;
    if (fire > 0) for (let i = 0; i < FF; i++) {
      const o = this.ffP, ph = o[i * 4 + 2], v = o[i * 4 + 3], sn = Math.sin(t * 2.2 + ph);
      this.ff[i].setPosition(W * o[i * 4] + (rm ? 0 : Math.sin(t * v + ph) * 14 * k), gl - (14 + o[i * 4 + 1] * 118) * k + (rm ? 0 : Math.sin(t * v * 0.7 + ph * 1.7) * 8 * k)).setAlpha(fire * (this.ffMode === 0 ? (rm ? 0.7 : 0.25 + 0.75 * sn * sn) : 0.22));
    }
    if (sp[P_MOTE] > 0.01) for (let i = 0; i < MOTES; i++) {
      const o = this.moteP, u = rm ? o[i * 3 + 1] : (t * 0.04 * o[i * 3 + 2] + o[i * 3 + 1]) % 1;
      this.motes[i].setPosition(W * o[i * 3] + (rm ? 0 : Math.sin(t * 0.5 + i) * 10 * k), gl - 20 * k - u * (gl - this.clear - 60 * k)).setScale((0.05 + 0.04 * o[i * 3 + 2]) * k).setAlpha(sp[P_MOTE] * Math.sin(Math.PI * u) * 0.8);
    }
    if (sp[P_WISP] > 0.01) for (let i = 0; i < WISPS; i++) {
      const o = this.wispP, u = rm ? o[i * 3] : (t * 0.012 * o[i * 3 + 2] + o[i * 3]) % 1.2;
      this.wisps[i].setPosition(W * (u - 0.1), gl - (24 + o[i * 3 + 1] * 70) * k).setScale((1.1 + o[i * 3 + 2] * 0.5) * k).setAlpha(sp[P_WISP] * 0.24);
    }
  }
  /** The party falls: the crew stagger, then kneel and fade (scale and tint only), then a short white-out. A later floor change brings them back. */
  partyDown(): void {
    if (!this.ready || this.downOn) return;
    this.downOn = true; this.downFlashed = false; this.downFloor = this.c.host.view().floor;
    for (const f of this.foes) { this.endTelegraph(f); this.endAtk(f); }
    if (this.g.reduceMotion) this.down = 1;
  }
  private updateDown(v: GameView, dtReal: number): void {
    if (this.downOn && v.floor !== this.downFloor) this.downOn = false;
    this.down = this.downOn ? Math.min(1, this.down + dtReal / 0.8) : Math.max(0, this.down - dtReal / 0.5);
    if (this.downOn && this.down >= 1 && !this.downFlashed) { this.downFlashed = true; const cl = this.crew[0]; this.bigFlashAt(cl.spr.x, this.groundLine - 40 * this.k, 0xffffff, 0.45); }
  }
  private playAnim(spr: Spr, id: string, name: AnimName): void {
    const key = `${id}:${name}`;
    if (this.anims.exists(key)) {
      spr.play(key);
      if (name !== 'idle' && this.anims.exists(`${id}:idle`)) spr.once('animationcomplete', () => spr.play(`${id}:idle`));
    }
  }

  // ---------- particles ----------
  private acquire(): P {
    for (let n = 0; n < this.pool.length; n++) { const p = this.pool[(this.poolHead + n) % this.pool.length]; if (!p.on) return p; }
    if (this.pool.length < this.fxCap) {
      const p: P = { img: this.add.image(0, 0, 'fx-spark').setDepth(10), on: false, vx: 0, vy: 0, g: 0, drag: 0, spin: 0, age: 0, life: 1, s0: 1, s1: 1, a0: 1, fade: 0.5, tx: 0, ty: 0, x0: 0, y0: 0, travel: false, arrive: 0, arc: 0, trail: false, stretch: 1, tag: -1, foe: -1, atk: null };
      this.pool.push(p);
      return p;
    }
    this.poolHead = (this.poolHead + 1) % this.pool.length;
    return this.pool[this.poolHead];
  }
  private emit(tex: string, x: number, y: number, tint: number, life: number, s0: number, s1: number, a0: number, blend: number): P {
    const p = this.acquire();
    p.on = true; p.age = 0; p.life = life; p.s0 = s0; p.s1 = s1; p.a0 = a0; p.fade = 0.5; p.vx = p.vy = p.g = p.drag = p.spin = 0; p.travel = false; p.arrive = 0; p.arc = 0; p.trail = false; p.stretch = 1; p.tag = -1; p.foe = -1; p.atk = null;
    p.img.setTexture(tex).setPosition(x, y).setTint(tint).setBlendMode(blend).setScale(s0).setAlpha(a0).setRotation(0).setVisible(true);
    return p;
  }
  private fxp(tex: string, x: number, y: number, tint: number, life: number, s0: number, s1: number, a0: number, blend: number, rot: number): P {
    const p = this.emit(tex, x, y, tint, life, s0 * this.k, s1 * this.k, a0, blend);
    p.img.setRotation(rot);
    return p;
  }
  /** A slash arc on foe f (QA N9): sized to the foe and alpha-capped (fx.ts slashScale / slashAlpha), heat-thinned when they stack. */
  private slash(f: Foe, x: number, y: number, tint: number, life: number, s0: number, s1: number, a: number, rot: number): void {
    const h = f.dispH || 150, e1 = slashScale(s1, this.k, h), e0 = Math.min(slashScale(s0, this.k, h), e1);
    this.emit('fx-slash', x, y, tint, life, e0, e1, slashAlpha(this.slashA(a)), ADD).img.setRotation(rot);
  }
  private proj(tex: string, x0: number, y0: number, tx: number, ty: number, tint: number, life: number, s: number, a: number, arc = 0, trail = false): P {
    const p = this.emit(tex, x0, y0, tint, life, s * this.k, s * this.k, a, ADD);
    p.travel = true; p.x0 = x0; p.y0 = y0; p.tx = tx; p.ty = ty; p.arrive = tint; p.fade = 0.9; p.arc = arc; p.trail = trail;
    p.img.setRotation(Math.atan2(ty - y0, tx - x0));
    return p;
  }
  private burst(x: number, y: number, n: number, tint: number, speed = 1, tinted = false): void {
    const cols = BURST_COLS;
    cols[2] = tint;
    if (tinted) { cols[0] = cols[1] = tint; } else { cols[0] = paleOf(tint); cols[1] = tint; } // never pure white: piled ADD sparks washed the units out (R2)
    for (let i = 0; i < n; i++) {
      const q = this.fxK, a = Math.random() * 6.283, v = rnd(110, 340) * speed * q, p = this.emit('fx-spark', x, y, cols[i % 3], rnd(0.32, 0.6), rnd(0.4, 0.7) * Math.min(q, 2.2), 0.12 * q, 0.85, ADD);
      p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - 60 * q; p.g = 520 * q; p.drag = 3.2; p.fade = 0.4;
    }
  }
  private pulseRing(x: number, y: number, tint: number, size: number): void {
    this.emit('fx-ring', x, y, tint, 0.34, 0.12 * size, 0.7 * size, 0.85, ADD);
  }
  private lastShatterMs = 0;
  /** A foe's death shatter at its own place: shards sized to it, a burst, a flash and a ring (a kill storm stays readable). */
  private shatterAt(f: Foe, n: number, big: boolean): void {
    const now = performance.now(), quick = !big && now - this.lastShatterMs < 260;
    this.lastShatterMs = now;
    if (quick) n = Math.min(n, 6);
    if (this.g.richFx) n = Math.round(n * 1.3);
    const pal = this.pal, cols = this.shardCols, x = f.x || f.hx, y = f.cy, r = f.half * 0.5, sz = Math.max(0.6, Math.min(1.2, f.dispH / 150));
    cols[0] = cols[2] = toInt(pal.crystalLight); cols[1] = toInt(pal.crystalMid); cols[3] = toInt(pal.core);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = rnd(70, big ? 360 : 280), s = rnd(0.45, big ? 1.2 : 0.9) * Math.max(0.5, f.dispH / 150); // shards sized to the foe (not to k twice)
      const p = this.emit(`fx-shard${i % 3}`, x + Math.cos(a) * rnd(0, r), y + Math.sin(a) * rnd(0, r), cols[i % 4], rnd(0.8, big ? 1.4 : 1.1), s, s * 0.7, 1, NORMAL);
      p.vx = Math.cos(a) * sp * this.fxK; p.vy = (Math.sin(a) * sp - 130) * this.fxK; p.g = 900 * this.fxK; p.drag = 0.4; p.spin = rnd(-9, 9); p.fade = 0.35;
    }
    this.dust(x, -1, 3, sz); this.dust(x, 1, 3, sz);
    if (quick) return;
    this.burst(x, y, big ? 18 : 10, toInt(pal.core), 0.9);
    if (!this.g.reduceFlashing) {
      const fl = this.emit('fx-glow', x, y, toInt(pal.core), 0.34, 0.6 * this.k * sz, this.flashScale((big ? 3.6 : 2.2) * this.k * sz), big ? 0.7 : 0.55, ADD);
      fl.fade = 0;
    }
    this.pulseRing(x, y, paleOf(toInt(pal.core)), (big ? 3.2 : 1.8) * this.k * sz);
  }
  private shardCols = [0, 0, 0, 0]; private lastBurstMs = 0; private lastCritGlow = 0; private slashHeat = 0; private slashAt = 0;
  /** R2 white blob (probe: four to six 300-460 px ADD slashes at 0.6-0.95 stacked on the lead foe under fast taps + ally swings): each
   *  slash adds heat that cools one unit per 250 ms, and a hot spot draws its slashes fainter (alpha / (0.6 * heat)). */
  private slashA(a: number): number { const now = performance.now(); this.slashHeat = Math.max(0, this.slashHeat - (now - this.slashAt) / 250) + 1; this.slashAt = now; return a / Math.max(1, this.slashHeat * 0.6); }
  private updatePool(dt: number): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.on) continue;
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.on = false; p.img.setVisible(false);
        if (p.travel) { if (p.tag >= 0) this.crewHit(p.tag, p.atk); else if (p.tag === -1) this.arrive(p); } // -2: coins, heals (no hit)
        continue;
      }
      const img = p.img;
      if (p.travel) {
        const e = p.arc ? t : t * t; // a lob flies at a steady speed along its arc, the rest accelerate
        img.setPosition(p.x0 + (p.tx - p.x0) * e, p.y0 + (p.ty - p.y0) * e - p.arc * 4 * e * (1 - e));
        if (p.arc) img.setRotation(Math.atan2(p.ty - p.y0 - 4 * p.arc * (1 - 2 * e), p.tx - p.x0)); // nose along the path
        if (p.trail && (this.frame & 1) === 0) this.emit('fx-glow', img.x, img.y, p.arrive, 0.18, 0.09 * this.k, 0.02, 0.45, ADD);
      }
      else {
        const d = Math.exp(-p.drag * dt);
        p.vx *= d; p.vy = p.vy * d + p.g * dt;
        img.x += p.vx * dt; img.y += p.vy * dt;
        if (p.spin) img.rotation += p.spin * dt;
      }
      const sc = p.s0 + (p.s1 - p.s0) * t;
      img.setScale(sc, sc * p.stretch);
      img.setAlpha(p.a0 * (t > p.fade ? 1 - (t - p.fade) / (1 - p.fade) : 1));
    }
  }

  // ---------- events ----------
  /** A tap at battle-local CSS px. While a boss intro shows, the first tap skips it (and nothing else); a tap ON a foe of a group
   *  also asks the app to focus it (onEnemyTap; the app calls engine.focus). */
  tap(x: number, y: number): void {
    if (!this.ready) return;
    const now = performance.now();
    if (this.introUntil > now) { this.vfx.skipIntro(); this.introUntil = 0; this.introSkipped++; return; }
    this.lastTapMs = now;
    const hitFoe = this.foeAt(x, y);
    if (hitFoe && this.groupN > 1) { this.lastFocusTap = hitFoe.slot; this.c.onEnemyTap?.(hitFoe.slot); }
    const tf = hitFoe ?? this.lead;
    this.hitVisual(x, y, false, tf);
    const cl = this.crew[0];
    if (!this.down && !cl.dnOn) {
      this.trigger(cl, tf.i); this.playAnim(cl.spr, cl.id, 'attack');
      if (++this.heroN % 4 === 0 && now - this.heroAt > 2500 && tf.alive) { this.heroAt = now; cl.aim = tf.i; this.special(0); }
    }
    this.c.audio.tapSound();
  }
  /** The front-most living foe whose sprite box (plus a finger's slack) holds the point. */
  private foeAt(x: number, y: number): Foe | null {
    let best: Foe | null = null;
    const pad = 10;
    for (const f of this.foes) {
      if (!f.used || !f.alive || f.delay > 0) continue;
      const s = f.spr, x0 = s.x - s.originX * s.displayWidth * 0.8 - pad, x1 = s.x + (1 - s.originX) * s.displayWidth * 0.8 + pad, y0 = this.foeTop(f) - pad, y1 = this.groundLine + pad;
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && (!best || f.d > best.d)) best = f;
    }
    return best;
  }
  private hitVisual(x: number, y: number, crit: boolean, f: Foe): void {
    if (f.alive) {
      if (!this.g.reduceFlashing && !f.tg.on) f.hitT = f.hitT <= -FLASH_GAP ? FLASH_S : f.hitT; // no white flash over a telegraph (its colours must read)
      f.squash = 1;
      f.kx = Math.min(16 * this.k, f.kx * 0.4 + rnd(7, 11) * this.k); // knockback slides along the ground, away from the crew
      f.coreFlare = Math.min(1, f.coreFlare + 0.5);
    }
    const tint = crit ? 0xffd24a : toInt(this.pal.accent), now = performance.now(), fast = now - this.lastBurstMs < 160;
    this.lastBurstMs = now;
    this.burst(x, y, fast ? 1 : Math.round(rnd(6, 9)) + (crit ? 5 : 0), tint, crit ? 1.25 : 1); // a tap storm thins out instead of piling up
    if (!fast || crit) this.pulseRing(x, y, crit ? 0xffd24a : tint, (crit ? 0.9 : 0.55) * this.fxK);
    // R2 white blob: a 1.5k glow per crit (~670 px on desktop, 0.6 ADD + bloom) was the white disc at the tap point; one small one per 0.3 s
    if (crit && this.g.critFlash !== false && this.glowNow !== 'off' && !this.g.reduceFlashing && now - this.lastCritGlow > 300) { this.lastCritGlow = now; const fl = this.emit('fx-glow', x, y, 0xffb43a, 0.2, 0.3 * this.fxK, this.flashScale(0.8 * this.fxK), 0.38, ADD); fl.fade = 0; }
    this.kick(crit ? 3.5 : 1.5);
  }
  /** A small damage number over a foe's head (ally and pet hits; taps roll into the total, crits get the big callout). */
  private hitNumber(dmg: number, f: Foe, tier: 1 | 2): void {
    if (!(dmg > 0) || !f.alive) return;
    // lanes on the foe's upper body (QA: numbers piled on the rolling total, the tag and the wind-up glyph above the head):
    // left / centre / right, stepping down; crits sit lower (feel.crit), the total and the tag stay above the bar
    // QA D14: the number's own rise (14 px x scale) and half its height start below the bar's bottom, never on it
    const q = Math.max(0.8, Math.min(3, this.k / 1.1)), lane = (f.lane + 1) % 3, top = this.foeTop(f), y = Math.max(f.bh > 0 ? f.by + f.bh + 26 * q : top, top + (0.16 + 0.08 * lane) * f.dispH);
    if (this.c.feel.num(this.c.fmt(dmg), f.hx + (lane - 1) * 0.24 * f.dispW, y, tier)) f.lane = lane;
  }
  private drain(): void {
    const q = this.c.queue;
    if (!q.length) return;
    if (q.length > MAX_EVENTS) { // a long resume: keep the structural events, thin the hits and the cosmetic swings
      let w = 0, hits = 0, swings = 0;
      for (let i = 0; i < q.length; i++) { const t = q[i].t; if (t === 'hit' && ++hits > 8) continue; if ((t === 'allyAttack' || t === 'petAttack') && ++swings > 6) continue; q[w++] = q[i]; }
      q.length = w;
    }
    for (let i = 0; i < q.length; i++) this.onEvent(q[i]);
    q.length = 0;
  }
  // boss presentation state: the intro's end (a tap skips it), the move waiting for its telegraph, the shield, the enrage aura
  private introUntil = 0; private introHid = false; introSkipped = 0; private lastFocusTap = -1; private seenIntro = new Set<string>();
  private pendMove: { vfx: string; palette: VfxPalette | null; signature: boolean; name: string; at: number } | null = null;
  private armour = 0; private shieldAt = 0; private enraged = false; private enrageAt = 0; private lastWhiff = 0;
  parries = 0; onPerfectParry: (() => void) | null = null; readonly seen: Record<string, number> = {};
  private kind(x: string): VfxId | null { return x in VFX_IMPACT_MS ? (x as VfxId) : null; }
  /** '#rrggbb,#rrggbb,#rrggbb' (the bossMove event) -> a palette; anything else -> null. */
  private parsePal(s: string | undefined): VfxPalette | null {
    const m = s ? s.match(/[0-9a-f]{6}/gi) : null;
    if (!m || !m.length) return null;
    const c = m.map((h) => parseInt(h, 16));
    return [c[0], c[1] ?? c[0], c[2] ?? 0xffffff];
  }
  private bossPalette(name: string): VfxPalette {
    const g = GUARDIANS.find((x) => x.name === name);
    const m = g ? g.moves.find((mv) => mv.id === g.enrage) : undefined;
    return m?.palette ?? [toInt(this.pal.accent), 0xffffff, 0xffffff];
  }
  /** A Guardian's scripted move: its signature VFX (boss-vfx), landing at the telegraph's end; a signature also gets its caption. */
  private bossMoveFx(f: Foe, vfx: string, palette: VfxPalette | null, signature: boolean, name: string, ms: number, tgt: readonly number[], o: { twist?: 'jitter' | 'double' | 'feint'; feintMs?: number; pulses?: number; unblockable?: boolean }): void {
    const id = this.kind(vfx), pal = palette ?? this.bossPalette(f.name);
    if (id && id !== 'intro') playVfx(this, id, { ...this.vfxBase(f), targets: this.feetOf(tgt), ms: Math.max(0, ms), palette: pal, telegraph: false, twist: o.twist, feintMs: o.feintMs, pulses: o.pulses, unblockable: o.unblockable });
    if (signature && name) { playVfx(this, 'caption', { ...this.vfxBase(f), text: { line: name, badge: 'SIGNATURE' }, palette: pal, ms: 1500 }); this.c.feel.holdCalls(1.5); }
    else if (name) this.c.feel.callout(name, f.hx, '#' + pal[0].toString(16).padStart(6, '0'), 2);
  }
  private onEvent(e: GameEvent | V02Event): void {
    const f = this.c.feel, au = this.c.audio, x = e as V02EventExtras, k = this.k;
    this.seen[e.t] = (this.seen[e.t] ?? 0) + 1;
    switch (e.t) {
      case 'hit': {
        const tf = (x.to !== undefined ? this.foeBySlot(x.to) : null) ?? this.lead;
        if (e.src === 'tap') {
          if (performance.now() - this.lastTapMs > 120) { this.lastTapMs = performance.now(); this.hitVisual(tf.hx + rnd(-30, 30) * Math.min(1, tf.dispW / 150), tf.cy + rnd(-30, 30) * Math.min(1, tf.dispH / 150), e.crit, tf); au.tapSound(); }
          else if (e.crit) this.hitVisual(tf.hx + rnd(-20, 20), tf.cy + rnd(-20, 20), true, tf);
          f.addDamage(e.amount, true);
          if (e.crit) { f.crit(e.amount); au.sfx('crit'); this.shake(90, 0.003); this.stopAndFlash('crit', tf); this.nudge = 1; }
          if (this.guardian) { this.shake(60, 0.0016); this.nudge = Math.max(this.nudge, 0.35); }
        } else f.addDamage(e.amount, false);
        break;
      }
      case 'kill': {
        const kf = this.group ? this.foeBySlot(x.slot) : this.foes[0];
        if (kf && kf.alive) { this.stopAndFlash('kill', kf); this.killFoe(kf, kf.boss); }
        else this.stopAndFlash('kill', this.lead);
        if (!this.group) this.legacyAlive = false;
        au.sfx('kill');
        break;
      }
      case 'guardianKill': {
        const L = this.lead;
        f.plate(false); this.enraged = false; this.armour = 0;
        if (!this.g.reduceMotion) { this.slowT = 0.95; this.slow = 0.3; this.punch = 1; }
        this.shake(420, 0.011); this.bigFlashAt(L.x || L.hx, L.cy, 0xffffff, 0.18);
        this.pulseRing(L.x || L.hx, L.cy, toInt(this.pal.accent), 3.6 * k); au.sfx('guardianKill');
        break;
      }
      case 'guardianFail': f.plate(false); this.shake(180, 0.004); this.enraged = false; break;
      case 'gold': if (e.src === 'kill' || e.src === 'lucky') f.gold(e.amount, this.lastKillX || this.lead.hx, (this.lastKillY || this.lead.cy) - 6 * k); break;
      case 'spawn': if (!this.group) this.needSpawn = true; break;
      case 'floorClear': {
        const v = this.c.host.view();
        f.banner(v.farming ? `Holding · Floor ${e.floor}` : `+${METRES_PER_FLOOR} m · Floor ${e.floor + 1}`);
        this.enraged = false; this.armour = 0;
        this.floorCleared();
        break;
      }
      case 'abilityStart': {
        const cl = this.crew[0].spr;
        au.sfx('ability'); this.pulseRing(cl.x, cl.y - 24 * k, e.id === 'goldRush' ? 0xffd24a : 0x8ff5e6, 1.6 * this.fxK);
        if (this.glowNow !== 'off' && !this.g.reduceFlashing) { const b = this.emit('fx-glow', cl.x, cl.y - 30 * k, ABILITY_COL[e.id], 0.5, 0.3 * k, this.flashScale(1.2 * k), 0.45, ADD); b.fade = 0; }
        this.lightColumn(cl.x, ABILITY_COL[e.id]);
        if (e.id === 'skyfall') for (const o of this.foes) if (o.used && o.alive) this.lightColumn(o.hx, ABILITY_COL.skyfall);
        if (e.id === 'overdrive') this.overdrive = 1; else if (e.id === 'goldRush') this.rush = 1; else { this.skyfallT = 1; this.skyAcc = 0; }
        break;
      }
      case 'abilityEnd': if (e.id === 'overdrive') this.overdrive = 0; else if (e.id === 'goldRush') this.rush = 0; break;
      case 'buy': {
        au.sfx('buy');
        const i = this.unitIndex(e.unit);
        if (i < 0) break; // a benched ally levelled: nobody on screen to flash
        const c = this.crew[i];
        this.burst(c.spr.x, c.spr.y - 28 * k, e.milestone ? 16 : 6, e.milestone ? 0xffd24a : 0xfff0b0, 0.7);
        if (e.milestone) this.pulseRing(c.spr.x, c.spr.y - 28 * k, 0xffd24a, 1.4 * this.fxK);
        break;
      }
      case 'reforge': this.bigFlashAt(this.W / 2, this.H * 0.45, 0xfff4e0, 0.32); this.needSpawn = true; this.respawnAll = true; break;
      case 'breath': if (!this.petEvents) { this.breath(e.amount); if (++this.petN % 3 === 0 && this.lead.alive && this.dragon.visible) this.petSpecial(this.lead); } else f.addDamage(e.amount, false); break; // v0.3 also sends petAttack: animate once
      case 'dragon': {
        const dx = this.dragonX || this.cx(0.49), dy = this.dragonY ? this.dragonMidY() : this.groundLine - 16 * k;
        if (e.what === 'hatch') {
          this.burst(this.cx(0.49), this.groundLine - 14 * k, 22, 0xffd27a, 1.1);
          this.pulseRing(this.cx(0.49), this.groundLine - 14 * k, 0xffb25a, 2.6 * k);
          this.hatchFlash = 1; au.sfx('guardianKill');
        } else { this.pulseRing(dx, dy, e.what === 'egg' ? 0xffd27a : 0xffb25a, 1.8 * k); if (e.what === 'grow') { this.burst(dx, dy, 12, 0xffd27a, 0.8); au.sfx('buy'); } }
        this.dragonPop = 0;
        break;
      }
      // ----- the foes fight back (atlas + v0.3) -----
      case 'enemyTelegraph': {
        const pm = this.pendMove && performance.now() - this.pendMove.at < 400 ? this.pendMove : null;
        this.pendMove = null;
        const vfx = x.vfx ?? pm?.vfx, unblockable = !!e.unblockable;
        this.enemyTelegraph(e.kind, e.ms, e.targets, e.from, { unblockable, twist: e.twist, feintMs: e.feintMs });
        const sf = this.striker(e.from);
        if (sf && vfx) { this.bossMoveFx(sf, vfx, x.palette ?? pm?.palette ?? null, !!(x.signature ?? pm?.signature), pm?.name ?? x.move ?? '', e.ms, sf.tg.tgt, { twist: e.twist, feintMs: e.feintMs, pulses: x.pulses, unblockable }); if (this.lastTele) this.lastTele.ms = -1; }
        break;
      }
      case 'bossMove': {
        // int-core sends it right before its telegraph (which carries the vfx too); if it ever comes after, play on what is left of the wind-up
        const T = this.lastTele;
        if (T && T.ms > 0 && performance.now() - T.at < 150 && T.f.alive) { this.bossMoveFx(T.f, e.vfx, this.parsePal(e.palette), e.signature, e.name, T.ms - (performance.now() - T.at), T.tgt, {}); T.ms = -1; }
        else this.pendMove = { vfx: e.vfx, palette: this.parsePal(e.palette), signature: e.signature, name: e.name, at: performance.now() };
        break;
      }
      case 'enemyStrike': {
        const p = e.maxHp > 0 ? Math.max(0.05, Math.min(1, (e.dmg + (e.crewDmg ?? 0) * 0.5) / e.maxHp)) : 0.2;
        this.enemyStrike(p, e.kind ?? 'strike', e.targets ?? ['climber'], e.blocked ?? 'none', e.from, e.dmg, e.crewDmg ?? 0);
        break;
      }
      case 'guard': if (e.result === 'whiff') this.guardResult('whiff'); break;
      case 'guardResult': this.guardResult(e.result); break;
      case 'unitDown': this.unitDown(e.unit); break;
      case 'unitUp': this.unitUp(e.unit); break;
      case 'partyDown': this.partyDown(); break;
      case 'partyUp': this.downOn = false; break;
      case 'status': if (e.on && e.kind === 'debuff') this.statusOn(e.id); break; // STATUS (order 124)
      // ----- v0.3 encounters and Guardians -----
      case 'bossIntro': {
        const bf = this.foeBySlot(e.slot) ?? this.lead, keeper = bf.kind === 'keeper' || /keeper/i.test(e.teaser);
        const again = this.seenIntro.has(e.name), ms = again ? 600 : keeper ? 1200 : 900;
        this.seenIntro.add(e.name);
        playVfx(this, 'intro', { ...this.vfxBase(bf), text: { name: e.name, title: e.title, teaser: e.teaser, badge: keeper ? 'BOSS' : 'MINI-BOSS' }, ms, palette: this.bossPalette(e.name) });
        this.introUntil = performance.now() + ms;
        this.enraged = false; this.armour = 0;
        break;
      }
      case 'bossPhase': {
        const L = this.lead;
        this.pulseRing(L.x || L.hx, L.cy, e.phase === 3 ? 0xff3b30 : 0xffd36b, 3 * k); this.burst(L.x || L.hx, L.cy, 16, e.phase === 3 ? 0xff5a4a : 0xffd36b, 1.2);
        this.shake(220, 0.007); this.nudge = Math.max(this.nudge, 0.6);
        if (e.phase === 3) { this.enraged = true; this.enrageAt = 0; }
        break;
      }
      case 'shield': {
        const L = this.lead, base = this.vfxBase(L), pt = { x: Math.min(this.W - 28, L.hx + L.dispW * 0.32), y: Math.max(this.clear + 24, this.foeTop(L) + 18 * k) };
        if (e.broken || e.armour <= 0) {
          if (this.armour > 0) { playVfx(this, 'shield', { ...base, state: 'break', palette: this.bossPalette(L.name) }); this.shake(160, 0.006); this.burst(L.hx, L.cy, 14, 0xffffff, 1.2); }
          playVfx(this, 'counter', { ...base, from: pt, count: 0 });
          this.armour = 0;
        } else {
          if (this.armour <= 0 || performance.now() - this.shieldAt > 5500) { playVfx(this, 'shield', { ...base, hold: 6000, palette: this.bossPalette(L.name) }); this.shieldAt = performance.now(); }
          playVfx(this, 'counter', { ...base, from: pt, count: e.armour });
          this.armour = e.armour;
        }
        break;
      }
      case 'bossMech': {
        const L = this.lead;
        if (e.what === 'mirror') playVfx(this, 'mirror', { ...this.vfxBase(L), hold: e.ms ?? 3000, palette: this.bossPalette(L.name) });
        else if (L.alive) { L.kx = Math.min(24 * k, L.kx + 20 * k); L.squash = 1; this.burst(L.hx, L.cy, 14, 0xfff0b0, 1.2); this.pulseRing(L.hx, L.cy, 0xffffff, 2 * k); this.c.feel.hurt('BROKEN', L.hx, this.foeTop(L) - 8 * k, 'parry'); }
        break;
      }
      case 'encounterClear':
        if (e.label === 'ROUND') f.banner('Round clear');
        else playVfx(this, 'clear', { ...this.vfxBase(this.lead), rewards: [], ms: e.label === 'BOSS' ? 2400 : 1600 });
        break;
      case 'waveSpawn': this.wave++; break;
      case 'focus': { const ff = this.foeBySlot(e.slot); if (ff && ff.alive) { this.pulseRing(ff.hx, this.groundLine - 4 * k, FOCUS_COL, 1.2 * k); ff.fk = Math.max(ff.fk, 0.4); } break; }
      case 'petAttack': this.petEvents = true; this.petAttack(e.dmg); if (++this.petN % 3 === 0 && this.lead.alive && this.dragon.visible) this.petSpecial(this.lead); break;
      case 'allyAttack': {
        this.allyEvents = true;
        const i = this.unitIndex(e.ally), tf = this.foeBySlot(e.target) ?? this.lead;
        if (i > 0 && tf.alive && !this.downOn) { this.crewAttack(i, tf.i); this.hitNumber(e.dmg, tf, 1); }
        break;
      }
      default: if ((e as { t: string }).t === 'heal') this.heal(e as unknown as Record<string, unknown>); break;
    }
  }
  /** A Guard's outcome: the Climber's flash or stumble and its sound (atlas 'guard' whiff and v0.3 'guardResult' share it, once). */
  private guardResult(r: 'perfect' | 'good' | 'whiff'): void {
    const now = performance.now();
    if (r === 'whiff') { if (now - this.lastWhiff < 250) return; this.lastWhiff = now; }
    this.guardFx(r);
    this.c.audio.sfx(r === 'perfect' ? 'parry' : r === 'good' ? 'block' : 'whiff');
    if (r === 'perfect') { this.parries++; this.onPerfectParry?.(); }
  }
  /** A skill's light column (<= 0.4 s): a tall additive beam down onto the ground at x, a flare at its foot. */
  private lightColumn(x: number, col: number): void {
    if (this.glowNow === 'off' && this.g.particles === 'off') return;
    const k = this.k, top = Math.max(0, this.clear - 30), h = this.groundLine - top, p = this.emit('fx-glow', x, top + h / 2, col, 0.38, 0.55 * k, 0.55 * k, this.g.reduceFlashing ? 0.25 : 0.45, ADD);
    p.stretch = h / (128 * 0.55 * k); p.fade = 0.2;
    const q = this.emit('fx-glow', x, top + h / 2, 0xffffff, 0.3, 0.18 * k, 0.18 * k, 0.5, ADD); q.stretch = h / (128 * 0.18 * k); q.fade = 0.25;
    this.pulseRing(x, this.groundLine - 2 * k, col, 1.4 * k);
    this.dust(x, -1, 3); this.dust(x, 1, 3);
  }
  private lastKillX = 0; private lastKillY = 0;
  // ---------- assets ----------
  private setManifest(m: AssetManifest): void {
    this.manifest = m;
    this.c.audio.setManifest(m);
    for (const id of UNIT_IDS) this.requestSprite(id as SpriteId);
    for (const id of LEGACY_UNITS) this.requestSprite(id); // crew1..5: the legacy crew and the borrowed look of allies without art
    for (const id of DRAGON_SPRITES) this.requestSprite(id);
    // an ally skinned before the manifest arrived asked for nothing (requestSprite needs it): ask now, onLoaded swaps the stand-in out
    for (const a of (this.c.host.view() as V02View).allies ?? []) this.requestSprite(a.sprite);
    if (this.climberClass) this.requestSprite(`climber-${this.climberClass}`);
    this.prefetch(this.c.host.view());
  }
  private requestSprite(id: string): void {
    const a = this.manifest?.sprites[id as SpriteId];
    if (!a || this.asked.has(id)) return;
    this.asked.add(id);
    const key = `art:${id}`, url = assetUrl(a.file);
    if (a.frames) this.load.spritesheet(key, url, { frameWidth: a.w, frameHeight: a.h }); else this.load.image(key, url);
    if (!this.load.isLoading()) this.load.start();
  }
  private requestBg(band: string): void {
    const bg = (this.manifest?.backgrounds as Record<string, BackgroundAsset | undefined> | undefined)?.[band];
    const id = `bg-${band}`;
    if (!bg || this.asked.has(id)) return;
    this.asked.add(id);
    this.bgPending.set(band, bg.layers.length);
    bg.layers.forEach((l, i) => this.load.image(`bg:${band}:${i}`, assetUrl(l.file)));
    if (!this.load.isLoading()) this.load.start();
  }
  /** Art for the current band, the next band 3 floors early, and the next Guardian. */
  private prefetch(v: GameView): void {
    const ahead = v.floor + 3, bi = bandIndex(v.floor), nb = bandIndex(ahead);
    for (const b of nb !== bi ? [bi, nb] : [bi]) {
      const pk = palKey(b);
      if (!this.bandReady(pk) && !this.jobs.length) this.bandTextures(pk, b, false);
      const key = bandKeyOf(b);
      this.requestBg(key); this.requestSprite(`sentinel-${key}-1`); this.requestSprite(`sentinel-${key}-2`);
      for (let n = 1; n <= 4; n++) this.requestSprite(`minion-${key}-${n}`); // art2's group art (only what the manifest lists)
      this.requestSprite(`elite-${key}`);
    }
    const g = Math.ceil(v.floor / 5) * 5;
    if (g - v.floor <= 3) {
      const slot = guardianSlot(g), b = bandIndex(g);
      this.requestSprite(`guardian-${String(slot + 1).padStart(2, '0')}` as SpriteId);
      if (!this.textures.exists(`grd-${palKey(b)}-${slot}`)) this.jobs.push(() => this.guardianTex(palKey(b), b, slot));
    }
  }
  /** Does the near art have a walkable surface at its groundY? Storm's near layer is rods only, so the stone ledge stays. */
  private solidNear(band: string): boolean {
    const L = (this.manifest?.backgrounds as Record<string, BackgroundAsset | undefined> | undefined)?.[band]?.layers;
    if (!L?.length) return true;
    const i = Math.min(2, L.length - 1), g0 = L[i].groundY;
    if (typeof g0 !== 'number') return true;
    try {
      const c = document.createElement('canvas'); c.width = 64; c.height = 32;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g) return true;
      g.drawImage(this.textures.get(`bg:${band}:${i}`).getSourceImage() as CanvasImageSource, 0, 0, 64, 32);
      const y0 = Math.min(28, Math.round(g0 * 32) + 1), d = g.getImageData(0, y0, 64, 4).data;
      let op = 0;
      for (let j = 3; j < d.length; j += 4) if (d[j] > 128) op++;
      return op / (d.length / 4) > 0.6;
    } catch { return true; } // unreadable pixels: trust the manifest's groundY
  }
  /** Test/debug: where the visible art layers sit (fx e2e asserts no vertical wrap). */
  private barBox = { x0: 0, y0: 0, x1: 0, y1: 0 }; private barKey = '';
  /** Test/debug: the foes' boxes (each, and `enemy` = the union of the living ones: nothing may cover it), the lead foe's HP bar, every
   *  combatant's box (vqa reads them) and the layout lines, in battle-local CSS px (fx e2e). Sizes are the settled ones the layout chose
   *  (not the spawn pop or a hit squash). */
  layoutState(): Record<string, unknown> {
    const box = (f: Foe) => { const top = this.foeTop(f); return { x0: f.hx - f.dispW / 2, y0: top, x1: f.hx + f.dispW / 2, y1: top + f.dispH }; };
    const live = this.foes.filter((f) => f.used && f.alive);
    let enemy = box(this.lead);
    if (live.length) { const bs = live.map(box); enemy = { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) }; }
    const foes = this.foes.filter((f) => f.used).map((f) => ({ slot: f.slot, sprite: f.sid, art: f.artId ?? '', kind: f.kind, alive: f.alive, focused: f.focused, back: f.back, hx: f.hx, box: box(f), bar: { x0: f.bx - 2, y0: f.by - 2, x1: f.bx + f.bw + 2, y1: f.by + f.bh + 2 } }));
    const combatants = this.unitState().map((u) => ({ kind: u.kind, id: u.id, slot: u.slot, box: u.box }));
    return { H: this.H, W: this.W, hudTop: this.hudTop, clear: this.clear, ground: this.groundLine, k: this.k, alive: this.alive, guardian: this.guardian, stance: 'ground', compact: this.compact,
      group: this.group, n: this.groupN, party: this.party, enemy, bar: this.barBox, foes, combatants };
  }
  /** Test/debug (read-only): every visible unit's sprite box on screen, in battle-local CSS px (ground e2e). `bottom` is the bottom edge of the
   *  frame box; the painted feet are at y + (alphaBottom - oy) * dh, which the spec measures from the shipped file (`src`). */
  unitState(): (Record<string, unknown> & { box: unknown; slot?: number })[] {
    const row = (kind: string, id: string, o: Spr) => {
      const img = o.texture.getSourceImage() as { src?: string };
      const im2 = img as { width?: number; naturalWidth?: number };
      return { kind, id, key: o.texture.key, texW: im2.naturalWidth ?? im2.width ?? 0, src: img.src ?? '', fw: o.frame.width, fh: o.frame.height, x: o.x, y: o.y, oy: o.originY, dh: o.displayHeight, rot: o.rotation, bottom: o.y + (1 - o.originY) * o.displayHeight, tint: o.tintTopLeft, tintMode: o.tintMode,
        /** The sprite's frame box on screen (battle-local CSS px): UI must never cover it. */
        box: { x0: o.x - o.originX * o.displayWidth, y0: o.y - o.originY * o.displayHeight, x1: o.x + (1 - o.originX) * o.displayWidth, y1: o.y + (1 - o.originY) * o.displayHeight } };
    };
    const out: (Record<string, unknown> & { box: unknown; slot?: number })[] = [];
    for (const c of this.crew) if (c.spr.visible && c.spr.alpha > 0.5) out.push(this.party && c.ally ? { ...row('ally', c.ally, c.spr), art: c.id } : row('crew', c.id, c.spr));
    for (const f of this.foes) if (f.used && f.alive && f.spr.visible && f.spr.alpha > 0.5) out.push({ ...row('enemy', this.group ? f.sid : f.boss ? 'guardian' : 'sentinel', f.spr), slot: f.slot, foe: f.kind });
    if (this.dragon.visible) out.push(this.party ? { ...row('pet', this.petNow.split('|')[0], this.dragon), look: this.dragonLookNow } : row('dragon', this.dragonLookNow, this.dragon));
    return out;
  }
  /** Test/debug (read-only): every visible display object whose box overlaps the lead foe's box; `add`: the sum of alpha x tint
   *  brightness x (overlap / foe box) over its ADD-blend ones; `peak`: the largest alpha x whiteness (min channel) x cover of one ADD
   *  object at least a third the foe's size drawn ON TOP of it, hollow rings and thin spark crosses aside (the white-blob gauge, QA N9: the e2e asserts it stays
   *  low through a fight; the old 300 px slash read ~0.17, sparks and the new foe-sized slashes are too small to count). */
  overLead(): { box: { x0: number; y0: number; x1: number; y1: number }; add: number; peak: number; peakBy: string; objs: Record<string, unknown>[] } {
    const L = this.lead, top = this.foeTop(L), b = { x0: L.x - L.dispW / 2, y0: top, x1: L.x + L.dispW / 2, y1: top + L.dispH }, area = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
    const objs: Record<string, unknown>[] = [];
    let add = 0, peak = 0, peakBy = '';
    if (!L.alive) return { box: b, add, peak, peakBy, objs };
    for (const o of this.children.list as unknown as (Img & { list?: unknown })[]) {
      if (!o.visible || !(o.alpha > 0.01) || o.displayWidth === undefined || o === L.spr) continue;
      const x0 = o.x - o.originX * Math.abs(o.displayWidth), y0 = o.y - o.originY * Math.abs(o.displayHeight), x1 = x0 + Math.abs(o.displayWidth), y1 = y0 + Math.abs(o.displayHeight);
      const ov = Math.max(0, Math.min(x1, b.x1) - Math.max(x0, b.x0)) * Math.max(0, Math.min(y1, b.y1) - Math.max(y0, b.y0));
      if (ov <= 0 || x1 - x0 > this.W * 0.9) continue; // full-screen layers (sky, grade) are not over the foe
      const t = o.tintTopLeft ?? 0xffffff, lum = (((t >> 16) & 255) * 0.3 + ((t >> 8) & 255) * 0.59 + (t & 255) * 0.11) / 255;
      const isAdd = o.blendMode === ADD;
      if (isAdd) add += o.alpha * lum * (ov / area);
      const w = isAdd && o.depth > L.spr.depth && (x1 - x0) * (y1 - y0) >= 0.35 * area && !/(ring|spark)$/.test(o.texture?.key ?? '') ? o.alpha * (Math.min((t >> 16) & 255, (t >> 8) & 255, t & 255) / 255) * (ov / area) : 0;
      if (w > peak) { peak = w; peakBy = `${o.texture?.key}|${t.toString(16)}|d${o.depth}|${Math.round(x1 - x0)}px`; }
      objs.push({ type: o.type, tex: o.texture?.key, blend: isAdd ? 'ADD' : o.blendMode, tint: t, tintMode: o.tintMode, alpha: Math.round(o.alpha * 100) / 100, w: Math.round(x1 - x0), h: Math.round(y1 - y0), depth: o.depth, cover: Math.round((ov / area) * 100) / 100, filters: !!o.filters?.internal?.list?.some((f: { active: boolean }) => f.active) });
    }
    return { box: b, add: Math.round(add * 1000) / 1000, peak: Math.round(peak * 1000) / 1000, peakBy, objs };
  }
  /** Test/debug (read-only): the projectiles in flight (where they are and where they are going). */
  shots(): { x: number; y: number; tx: number; ty: number }[] {
    const out: { x: number; y: number; tx: number; ty: number }[] = [];
    for (const p of this.pool) if (p.on && p.travel) out.push({ x: p.img.x, y: p.img.y, tx: p.tx, ty: p.ty });
    return out;
  }
  bgState(): Record<string, unknown>[] {
    const L = (t: Tile, texH: number) => ({ y: t.y, h: t.height, tileY: t.tilePositionY, scale: t.tileScaleY, texH });
    return [this.front, this.back].filter((s) => s.a > 0.003).map((s) => ({ band: s.band, set: s.set, eraFar: s.eraFar, art: s.artH > 0, H: this.H, ledge: s.ledge.visible, far: L(s.far, s.farTexH), mid: L(s.mid, s.midTexH) }));
  }
  private onLoaded(key: string): void {
    if (key.startsWith('art:')) {
      const id = key.slice(4) as SpriteId;
      this.artReady.add(id); this.loaded.add(id);
      const a = this.manifest?.sprites[id];
      if (a?.frames) for (const [n, d] of Object.entries(a.frames.anims)) {
        if (!d) continue;
        this.anims.create({ key: `${id}:${n}`, frames: this.anims.generateFrameNumbers(key, { start: d.from, end: d.to }), frameRate: d.fps, repeat: d.loop ? -1 : 0 });
      }
      const i = this.party ? -1 : (LEGACY_UNITS as readonly string[]).indexOf(id);
      // art that arrives mid-fight swaps in where it belongs: a live foe on its fallback, an ally on a borrowed sprite
      for (const f of this.foes) if (f.used && f.alive && f.artId !== f.sid && (f.sid === id || !f.art)) this.skinFoe(f);
      if (this.party) { const v = this.c.host.view() as V02View; for (let j = 1; j < 3; j++) { const c = this.crew[j], al = v.allies?.[j - 1]; if (al && c.ally === al.id && c.spr.texture.key !== key && (id === al.sprite || id === ALLY_ALIAS[al.sprite] || (id.startsWith('crew') && !c.spr.texture.key.startsWith('art:')))) this.skinAlly(c, al, this.crew[3 - j].id); } }
      if (id === 'climber' || id.startsWith('climber-')) { this.applyClimberLook(); this.relayout(true); }
      else if (i >= 0 && a) {
        const c = this.crew[i];
        c.spr.setTexture(key).setOrigin(a.anchor[0], a.anchor[1]).clearTint(); c.tintMode = -1;
        c.fs = 1; c.base = a.scale; this.relayout(true);
        c.spr.setScale(a.scale * this.k);
        this.playAnim(c.spr, id, 'idle');
      }
    } else if (key.startsWith('bg:')) {
      const band = key.split(':')[1], n = (this.bgPending.get(band) ?? 1) - 1;
      this.bgPending.set(band, n);
      if (n <= 0 && !this.failed.has(`bg-${band}`)) { this.bgReady.add(band); this.loaded.add(`bg-${band}`); for (const s of [this.front, this.back]) if (s.set === band || s.eraFar === band) this.applyStackArt(s, s.pk); }
    }
  }
  private onFailed(key: string): void {
    if (key.startsWith('art:')) this.failed.add(key.slice(4));
    else if (key.startsWith('bg:')) this.failed.add(`bg-${key.split(':')[1]}`);
  }

  // ---------- frame ----------
  update(_time: number, delta: number): void {
    if (!this.ready) return;
    const t0 = performance.now(), dtReal = Math.min(delta, 50) / 1000;
    this.frame++;
    this.updateFlashes(dtReal);
    if (this.slowT > 0) { this.slowT -= dtReal; this.slow = this.slowT > 0.3 ? 0.3 : 0.3 + 0.7 * (1 - this.slowT / 0.3); if (this.slowT <= 0) this.slow = 1; }
    const now = performance.now(), dtR = dtReal * this.hit.scale(now) * (now < this.stopUntil ? 0 : 1); // stopUntil: the parry's 120 ms hit-stop // hit-stop freezes the scene; the DOM numbers keep real time
    const dt = dtR * this.slow;
    this.t += dt;
    if (this.frame % 40 === 0 || (this.remeasure > 0 && (this.remeasure-- & 3) === 0)) this.relayout(); // after a spawn the HUD changes (the Guardian timer): 3 looks in the next 12 frames, not 12 (measure() reads the DOM)
    this.updateFocus(dtReal);
    this.drain();
    const v = this.c.host.view() as V02View;
    this.vNow = v;
    if (v.floor !== this.lastFloor) { this.lastFloor = v.floor; this.prefetch(v); }
    this.syncFoes(v);
    this.syncSky(v);
    this.updateSky(v, dtReal, dt);
    this.updateSkyPhase(dtReal);
    for (const f of this.foes) if (f.used) this.updateFoe(f, dtR, dt);
    if (this.tagsDirty) this.layoutTags();
    this.drawRing(v);
    this.updateBoss();
    this.updateDown(v, dtR);
    this.updateCrew(v, dtR, dt);
    this.updateStatus(v, dtR, dt); // STATUS (order 124)
    this.updateGhosts(dtR);
    this.updateCorpses(dtR);
    this.updateDragon(v, dtR);
    this.updateAbilities(v, dt);
    this.updatePool(dt);
    this.updatePunch(dtReal);
    const L = this.lead, core = L.cores[0], cl = this.crew[0].spr;
    const ab = this.overdrive ? 0x8ff5e6 : this.rush ? 0xffd24a : 0xffb070;
    this.post.update(dtReal, core.visible ? core.x : L.x || L.hx, core.visible ? core.y : L.cy, L.coreTint, L.alive ? 0.5 + 0.5 * L.coreFlare : 0, this.k, cl.x, cl.y - 40 * this.k, this.overdrive || this.rush || this.skyfallT > 0 ? 1 : 0, ab);
    this.c.feel.update(dtReal);
    const intro = this.introUntil > now; // QA R3-1: numbers, tags and callouts never show through the boss intro (they keep their timing)
    if (intro !== this.introHid) { this.introHid = intro; this.c.feel.root.style.visibility = intro ? 'hidden' : ''; }
    const au = this.c.audio;
    au.update();
    au.want(this.c.host.mood() === 'title' ? 'music-title' : v.isGuardian && !v.farming ? 'music-guardian' : MUSIC[Math.max(0, Math.min(5, v.bandIndex))]);
    if (this.jobs.length) this.jobs.shift()?.();
    this.updMs[this.updN++ % this.updMs.length] = performance.now() - t0 + (this.vfx?.costMs ?? 0); // + boss-vfx's own UPDATE pass this frame
  }
  /** Enraged Guardian: the boss-vfx aura again every 1.6 s while it stands (bosses doc §6 C.3). */
  private updateBoss(): void {
    const L = this.lead;
    if (!this.enraged || !L.alive || !L.boss) return;
    const now = performance.now();
    if (now - this.enrageAt < 1600) return;
    this.enrageAt = now;
    playVfx(this, 'enrage', { ...this.vfxBase(L), hold: 1600, palette: this.bossPalette(L.name) });
  }
  /** v.sky -> the day/night look (only on a change: phase, moon, or the moon's place by more than 1%); v.stageBg / v.era -> the
   *  background set and the era grade. int-core's phase '' (not set yet) reads as day. */
  private skyKeyNow = ''; private skyTNow = -1; private stageBgNow = ''; private eraNow = -1; private eraFarNow = ''; private eraCol = 0xffffff;
  /** A new stage set or era far layer: the sky crossfades to it like a band change (the units never move). */
  private applyStageBg(): void { if (this.ready && this.front.pk >= 0) this.changeBand(this.bandIdx); }
  private syncSky(v: V02View): void {
    const s = v.sky;
    if (s) {
      const ph = (s.phase || 'day') as SkyPhase, moon = (s.moon || 'waxing') as MoonPhase, key = `${ph}|${moon}`;
      if (key !== this.skyKeyNow || Math.abs(s.t - this.skyTNow) > 0.01) { const first = this.skyKeyNow === ''; this.skyKeyNow = key; this.skyTNow = s.t; this.setSkyPhase(ph, s.t, moon, first); }
    }
    const era = typeof v.era === 'number' ? v.era : -1, bg = v.stageBg ?? '';
    let restage = false;
    if (era !== this.eraNow) {
      this.eraNow = era;
      const e = ERAS.find((x) => x.n === era) ?? ERAS[0], g = e.grade, t = toInt(g.tint), a = g.tintAlpha, b = g.bright;
      // the era grade as a multiply tint: a wash of its tint, then its brightness (stacks with day/night; zero per-frame cost)
      const ch = (c: number) => Math.min(1, ((1 - a) + a * (c / 255)) * b);
      this.eraCol = rgbInt(ch((t >> 16) & 255), ch((t >> 8) & 255), ch(t & 255));
      const far = e.far ?? '';
      if (far !== this.eraFarNow) { this.eraFarNow = far; restage = true; }
      this.applyGrade();
    }
    if (bg !== this.stageBgNow) { this.stageBgNow = bg; restage = true; }
    if (restage) this.applyStageBg();
  }
  /** Test/debug: the scene's own JS cost per frame (ms), over the last 240 frames. */
  updateCost(): { p50: number; p95: number; mean: number; max: number; over2: number; n: number } {
    const n = Math.min(this.updN, this.updMs.length), a = Array.from(this.updMs.subarray(0, n)).sort((x, y) => x - y);
    let sum = 0;
    for (const x of a) sum += x;
    return { p50: a[Math.floor(n * 0.5)] ?? 0, p95: a[Math.floor(n * 0.95)] ?? 0, mean: n ? sum / n : 0, max: a[n - 1] ?? 0, over2: a.filter((x) => x > 2).length, n };
  }
  private lastFloor = -1; private skyIdx = 0;
  private updateAbilities(v: GameView, dt: number): void {
    this.overdrive = v.abilities.overdrive.active > 0 ? 1 : 0;
    this.rush = v.abilities.goldRush.active > 0 ? 1 : 0;
    this.aura.setAlpha(this.overdrive ? 0.28 + 0.08 * Math.sin(this.t * 9) : 0).setTint(0x8ff5e6);
    if (this.rush) { this.rushAcc += dt; if (this.rushAcc > 0.09) { this.rushAcc = 0; const p = this.emit('fx-spark', rnd(this.W * 0.1, this.W * 0.9), -6, 0xffd24a, 1.1, 0.5, 0.3, 0.9, ADD); p.vy = rnd(90, 160); p.vx = rnd(-14, 14); p.fade = 0.6; } }
    if (this.skyfallT > 0) {
      this.skyfallT -= dt; this.skyAcc += dt;
      while (this.skyAcc > 0.09) {
        this.skyAcc -= 0.09;
        // Skyfall is AoE: the streaks rain on every living foe in turn
        let f = this.lead;
        for (let j = 0, n = (this.skyIdx = (this.skyIdx + 1) % MAX_FOES); j < MAX_FOES; j++) { const o = this.foes[(n + j) % MAX_FOES]; if (o.used && o.alive) { f = o; break; } }
        const sz = Math.min(1, f.dispW / 150), tx = f.hx + rnd(-50, 50) * this.k * sz, ty = f.cy + rnd(-40, 30) * this.k * sz;
        this.proj('fx-streak', tx + 130, -20, tx, ty, 0xffb070, 0.22, 1.1, 1).foe = f.i;
      }
    }
  }

  liveParticles(): number { let n = 0; for (const p of this.pool) if (p.on) n++; return n + this.weather.count(); }

  // ---------- graphics settings ----------
  /** Re-read the settings (live: no reload). Also called when the render scale changes (Auto drops glow at <= 1.25). */
  applyGfx(): void {
    if (!this.ready) return;
    const g = (this.g = this.c.gfx());
    const was = this.glowNow, gradeWas = this.gradeOn;
    this.glowNow = effectiveGlow(g, this.c.dpr()); this.gradeOn = g.grading !== false;
    if (was !== this.glowNow || gradeWas !== this.gradeOn) for (const s of [this.front, this.back]) if (s.pk >= 0) s.base.setTexture(this.skyKey(s.pk));
    const b = particleBudget(g.particles, g.weather);
    this.setFxCap(b.fx);
    const lean = autoLean(g, this.c.dpr());
    this.weather.set(bandLook(this.bandIdx).weather, lean ? Math.floor(b.weather / 2) : b.weather, g.weather, toInt(this.pal.glow));
    this.post.set(this.glowNow, g.lighting, g.grading !== false, !!g.richFx);
    this.c.feel.setGfx(g.damageNumbers, g.reduceMotion, this.glowNow !== 'off');
    this.vfx?.setQuality(this.vfxQuality());
    if (g.reduceMotion) { this.slowT = 0; this.slow = 1; this.punch = 0; this.kickX = 0; }
  }
  /** Contact shadows under every unit (Settings > Shadows), at the sky phase's strength. */
  private gradeOn = true;
  private shadowK(): number { return this.g.shadows === false ? 0 : this.sp[P_SHAD]; }
  /** boss-vfx counts follow the particle setting; Rich effects (Ultra) take its top tier. */
  private vfxQuality(): Quality { const p = this.g.particles; return this.g.richFx || p === 'ultra' ? 'ultra' : p === 'high' ? 'high' : p === 'medium' ? 'medium' : 'low'; }
  /** A directional camera kick in px (+ = the force goes right, toward the foes; - = toward the party), scaled by Shake, none under Reduce motion. */
  private kick(px: number): void { if (this.g.shake > 0 && !this.g.reduceMotion) this.kickX = Math.max(-7, Math.min(7, this.kickX + px * this.g.shake)); }
  private setFxCap(n: number): void {
    this.fxCap = n;
    while (this.pool.length > n) this.pool.pop()!.img.destroy();
    this.poolHead = this.pool.length ? this.poolHead % this.pool.length : 0;
  }
  /** Test/debug view of what the settings turned on. */
  fxState(): Record<string, unknown> {
    return { layout: this.layoutState(), units: this.unitState(), shots: this.shots(), bg: this.bgState(), glow: this.glowNow, ...this.post.state(), weather: this.weather.count(), fxCap: this.fxCap, particles: this.liveParticles(), shake: this.g.shake, reduceMotion: this.g.reduceMotion, reduceFlashing: this.g.reduceFlashing, updateCost: this.updateCost(), sky: { phase: this.skyPhase, t: this.skyT, moon: this.skyMoon, night: this.sp[P_NIGHT], bg: this.bgCol, unit: this.unitCol, stars: this.sp[P_STAR], moonA: this.sp[P_MOON], fire: this.sp[P_FIRE], settled: !this.skyMoving }, telegraph: this.teleState(), atk: this.foes.find((f) => f.atk)?.atk?.kind ?? null, knock: Math.max(...this.foes.map((f) => (f.alive ? f.kx : 0))), down: this.down,
      shadows: this.g.shadows !== false, grading: this.g.grading !== false, richFx: !!this.g.richFx, hitStop: this.g.hitStop !== false, critFlash: this.g.critFlash !== false, vfxQuality: this.vfxQuality(), vfxLive: this.vfx?.live() ?? 0,
      intro: this.introUntil > performance.now(), introSkipped: this.introSkipped, parries: this.parries, armour: this.armour, enraged: this.enraged, kick: this.kickX, killDark: this.killDark, era: this.eraNow, eraCol: this.eraCol, stageBg: this.stageBgNow, seen: { ...this.seen }, lastFocusTap: this.lastFocusTap, dn: this.crew.map((c) => Math.round(c.dn * 100) / 100), focus: this.focusK, k: this.k,
      status: { ...this.stK, tint: this.crew.slice(0, 3).map((c) => (c.spr as unknown as { tintTopLeft?: number }).tintTopLeft ?? -1), mode: this.crew.slice(0, 3).map((c) => c.tintMode) } }; // STATUS (order 124)
  }
  private shake(ms: number, intensity: number): void {
    if (this.g.shake > 0 && !this.g.reduceMotion) this.cameras.main.shake(ms, intensity * this.g.shake);
  }
  /** A glow quad's end scale, kept under FLASH_MAX_AREA of the view. */
  private flashScale(s: number): number { return flashSize(128 * s, 128 * s, this.W, this.H)[0] / 128; }
  /** Hit-stop (Reduce motion: none) + a one-frame white silhouette of the enemy (Reduce flashing: none). */
  private teleState(): { kind: string; t: number; dur: number; slot: number } | null {
    for (const f of [this.lead, ...this.foes]) if (f.used && f.tg.on) return { kind: f.tg.kind, t: f.tg.t, dur: f.tg.dur, slot: f.slot };
    return null;
  }
  /** Hit-stop (Settings > Hit-stop; none under Reduce motion) + a one-frame white silhouette of the foe (crits: Settings > Crit flash;
   *  none under Reduce flashing). */
  private stopAndFlash(kind: 'crit' | 'kill', f: Foe): void {
    const ms = this.hit.trigger(kind, performance.now(), this.g.reduceMotion || this.g.hitStop === false);
    const b = f.spr;
    if (this.g.reduceFlashing || (kind === 'crit' && this.g.critFlash === false) || !f.alive || !b.visible) return;
    this.impact.setTexture(b.texture.key, b.frame.name).setOrigin(b.originX, b.originY).setPosition(b.x, b.y).setScale(b.scaleX, b.scaleY)
      .setRotation(b.rotation).setTint(HIT_SCREEN).setTintMode(Phaser.TintModes.SCREEN).setAlpha(0.6).setVisible(true); // a bright copy, never a white cut-out
    this.impactT = ms / 1000; // 0 (no hit-stop) still renders exactly one frame
  }
  /** A big flash (Guardian kill, Reforge): sprite-sized, under FLASH_MAX_AREA, and shares the flash limiter with lightning. */
  private bigFlashAt(x: number, y: number, col: number, life: number): void {
    if (!this.weather.flashes.allow(performance.now(), this.g.reduceFlashing)) return;
    const [w, h] = flashSize(this.W, this.W, this.W, this.H);
    this.flashImg.setPosition(x, y).setDisplaySize(w, h).setTint(col).setAlpha(0.8).setVisible(true);
    this.bigFlash = this.bigFlashLife = life;
  }
  private updateFlashes(dtReal: number): void {
    if (this.bigFlash > 0) { this.bigFlash -= dtReal; this.flashImg.setAlpha(0.8 * Math.max(0, this.bigFlash / this.bigFlashLife)); if (this.bigFlash <= 0) this.flashImg.setVisible(false); }
    if (this.impact.visible) { this.impactT -= dtReal; if (this.impactT <= 0) this.impact.setVisible(false); }
  }
  /** Guardian kill: a quick zoom toward the enemy that eases back (Reduce motion: none). */
  private updatePunch(dtReal: number): void {
    // the directional kick springs back in ~120 ms (a snap, not a drift)
    if (this.kickX !== 0) { this.kickX *= Math.exp(-dtReal * 22); if (Math.abs(this.kickX) < 0.05) this.kickX = 0; }
    if (this.punch <= 0 && !this.punched && this.nudge <= 0 && this.kickX === 0) return;
    const cam = this.cameras.main, z = this.c.dpr(), W = this.W, H = this.H, nz = this.g.reduceMotion ? 0 : this.nudge; // nudge: a short zoom beat on crits, Guardian hits and strikes
    this.nudge = Math.max(0, this.nudge - dtReal * 7);
    if (this.punch > 0) {
      this.punch = Math.max(0, this.punch - dtReal / 0.55);
      const p = this.punch, e0 = p > 0.82 ? (1 - p) / 0.18 : p / 0.82, e = e0 * e0 * (3 - 2 * e0);
      cam.setZoom(z * (1 + 0.07 * e + 0.03 * nz));
      const L = this.lead;
      cam.centerOn(W / 2 + ((L.x || L.hx) - W / 2) * 0.4 * e - this.kickX, H / 2 + (L.cy - H / 2) * 0.4 * e);
      this.punched = true;
    } else { cam.setZoom(z * (1 + 0.03 * nz)); cam.centerOn(W / 2 - this.kickX, H / 2); this.punched = this.nudge > 0 || this.kickX !== 0; }
  }
  destroyAll(): void { this.ready = false; }
}
