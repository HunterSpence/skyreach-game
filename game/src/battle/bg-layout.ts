/**
 * Where the art background layers sit (pure, unit-tested). Art far/mid layers are one texture tall and NEVER tile vertically:
 * the vertical parallax moves the whole layer inside its slack instead of scrolling the texture (2026-11-13: tilePositionY
 * followed the altitude, passed the ~110 px of slack by floor ~20 and wrapped, showing the texture's top edge as a hard seam).
 * - far (opaque): always covers the view, top <= 0 and bottom >= H. u = 0 shows its bottom (horizon), u = 1 its top.
 * - mid (cut-out, scenery in its lower half): its bottom never rises above H; it sinks by up to MID_TRAVEL of H as u grows.
 * u: RISE_U of the travel is the band-change "rise" (the incoming band eases 0 -> RISE_U), the rest is progress in the band.
 * A view taller than the 0.5-scale texture (tall phones) scales both layers up so the far still covers with slack.
 */
export const ART_SCALE = 0.5;
export const RISE_U = 0.4;
export const MID_TRAVEL = 0.25;
/** At least this share of the view is spare far texture (so there is always parallax room). */
const MIN_SLACK = 0.2;
/** Displayed rows stay this many texels inside the texture: linear filtering at an edge would blend in the opposite edge. */
export const EDGE_TEXELS = 1;

export interface LayerPlace { y: number; h: number; tileY: number }
export interface ArtPlace { scale: number; far: LayerPlace; mid: LayerPlace }

/** 0..1 through the current band (floors 1-9 are band 0, 10-19 band 1, ...), RISE_U..1 once the rise is done. */
export const bandU = (floor: number): number => RISE_U + (1 - RISE_U) * Math.min(1, Math.max(0, (floor % 10) / 9));

export function artPlace(H: number, farTexH: number, midTexH: number, u: number): ArtPlace {
  const k = Math.min(1, Math.max(0, u));
  const scale = Math.max(ART_SCALE, (H * (1 + MIN_SLACK)) / (farTexH - 2 * EDGE_TEXELS));
  const e = EDGE_TEXELS * scale;
  const farD = farTexH * scale - 2 * e, midD = midTexH * scale - 2 * e;
  const farSlack = Math.max(0, farD - H);
  const far = { y: -farSlack * (1 - k), h: farD, tileY: EDGE_TEXELS };
  const mid = { y: H - midD + MID_TRAVEL * H * k, h: midD, tileY: EDGE_TEXELS };
  return { scale, far, mid };
}
