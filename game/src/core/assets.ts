/**
 * Asset contract: frozen ids + the manifest schema. Plan §D. Slice D (asset pipeline, run by the orchestrator)
 * fills game/public/assets/** and the manifest; B1 (canvas + audio) and B2 (DOM icons) read it.
 * Rule: every consumer works with an EMPTY manifest (procedural vector art, silence for music). An entry that
 * fails to load falls back the same way, without a page error. Tests run with or without assets.
 * Paths in the manifest are relative to ASSET_BASE. Images are WebP (alpha where needed); music is AAC-LC in .m4a
 * (Safari and Chromium both play it; Ogg is not used).
 */

export const ASSET_BASE = '/assets/';
export const ASSET_MANIFEST = '/assets/manifest.json';

export type BandKey = 'meadow' | 'cloud' | 'storm' | 'aurora' | 'orbit' | 'star';
/** Index = GameView.bandIndex for 0..5; from 6 on, B1 reuses 'star' with a hue shift. */
export const BAND_KEYS: readonly BandKey[] = ['meadow', 'cloud', 'storm', 'aurora', 'orbit', 'star'];

/** Guardian designs cycle every GUARDIAN_COUNT Guardians (floors 5, 10, … 60, then repeat with a hue shift). */
export const GUARDIAN_COUNT = 12;
/** 0-based design slot for a Guardian floor. Slice A indexes Guardian names with it; B1 indexes Guardian art. */
export function guardianSlot(floor: number): number {
  return (Math.max(1, Math.floor(floor / 5)) - 1) % GUARDIAN_COUNT;
}

export type UnitSpriteId = 'climber' | 'crew1' | 'crew2' | 'crew3' | 'crew4' | 'crew5';
export type SentinelSpriteId = `sentinel-${BandKey}-${1 | 2}`;
export type GuardianSpriteId = `guardian-${'01' | '02' | '03' | '04' | '05' | '06' | '07' | '08' | '09' | '10' | '11' | '12'}`;
/** Added 2026-11-13 (slice classes): the Climber per class, and the dragon pet per stage (art queue ids). */
export type ClassSpriteId = 'climber-breaker' | 'climber-captain' | 'climber-seeker' | 'climber-stormcaller';
export type DragonSpriteId = 'dragon-egg' | 'dragon-hatchling' | 'dragon-drake' | 'dragon-sky';
export const CLASS_SPRITES: readonly ClassSpriteId[] = ['climber-breaker', 'climber-captain', 'climber-seeker', 'climber-stormcaller'];
export const DRAGON_SPRITES: readonly DragonSpriteId[] = ['dragon-egg', 'dragon-hatchling', 'dragon-drake', 'dragon-sky'];
/** Signature colour per class (the picker's tinted mark and the procedural Climber's cloak until art loads). */
export const CLASS_TINT: Readonly<Record<ClassSpriteId, string>> = {
  'climber-breaker': '#ff7a4d', 'climber-captain': '#ffc94d', 'climber-seeker': '#48e0a4', 'climber-stormcaller': '#9a86ff',
};
export type SpriteId = UnitSpriteId | SentinelSpriteId | GuardianSpriteId | ClassSpriteId | DragonSpriteId;

export type IconId =
  | 'app'
  | 'gold' | 'sparks' | 'embers'
  | `ability-${'overdrive' | 'goldRush' | 'skyfall'}`
  | `boon-${'keenEye' | 'twinStrike' | 'rallyCry' | 'goldVein' | 'stillAir' | 'stormCharge' | 'tailwind' | 'heavyHand' | 'brightCore' | 'downpour' | 'quickHands' | 'luckyFind'}`
  | `summit-${'basecamp' | 'longWatch' | 'steadyHands'}`;

export type MusicId = `music-${BandKey}` | 'music-guardian' | 'music-title';

export type AnimName = 'idle' | 'attack' | 'hit';

export interface SpriteAsset {
  file: string;
  /** Frame size in texture px (the whole image when there are no frames). */
  w: number;
  h: number;
  /** 0..1 in the frame: the point placed on the sprite's position (feet for units, centre for enemies). */
  anchor: [number, number];
  /** Display scale: CSS px per texture px (0.5 for art authored at DPR 2). */
  scale: number;
  /** Optional horizontal strip of frames; a missing anim falls back to tweens on frame 0. */
  frames?: { count: number; anims: Partial<Record<AnimName, { from: number; to: number; fps: number; loop: boolean }>> };
  /** Hit-flash colour, '#rrggbb' (Phaser 4: setTint(c).setTintMode(Phaser.TintModes.FILL), then clearTint). */
  flash: string;
  /** Added 2026-11-13: 'ground' stands its anchor on the band's ground line; 'hover' floats above it with a bob and a
   *  fainter shadow. Absent = 'ground' for units, 'hover' for enemies and the dragon. */
  stance?: 'ground' | 'hover';
}
export interface BackgroundAsset {
  /** Far to near. parallax 0 = static, 1 = moves with the foreground. Far/mid tile horizontally. */
  /** groundY (added 2026-11-13): 0..1 of the layer's height, the walkable top surface of the near layer; the band's
   *  one ground line. Absent = the procedural ledge top. */
  layers: { file: string; w: number; h: number; parallax: number; groundY?: number }[];
}
export interface IconAsset { file: string; w: number; h: number }
export interface MusicAsset {
  file: string;
  /** Seconds. Set past the AAC encoder priming so a WebAudio loop is gapless. */
  loopStart: number;
  loopEnd: number;
  /** 0..1 track gain before the player's music volume. */
  gain: number;
}

export interface AssetManifest {
  v: 1;
  sprites: Partial<Record<SpriteId, SpriteAsset>>;
  backgrounds: Partial<Record<BandKey, BackgroundAsset>>;
  icons: Partial<Record<IconId, IconAsset>>;
  music: Partial<Record<MusicId, MusicAsset>>;
}

export const EMPTY_MANIFEST: AssetManifest = { v: 1, sprites: {}, backgrounds: {}, icons: {}, music: {} };
