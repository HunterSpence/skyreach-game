/**
 * Built-in SVG art for the roster screens (slice-roster). Placeholders until slice-art2's painted sprites land: the host's art(id)
 * URL wins whenever it is non-null. Every pet stands, sits or perches on the ground line (Hunter: nothing floats).
 */
import { fetchManifest } from '../../app/assets';
import { ASSET_BASE } from '../../core/assets';
import type { AssetManifest, IconAsset, SpriteAsset } from '../../core/assets';
import { ALLIES, CREW_TO_ALLY } from '../../core/allies-data';
import type { AllyId } from '../../core/allies-data';
import { PETS } from '../../core/pets-data';
import type { PetId } from '../../core/pets-data';
import type { BranchId } from '../../core/talents-data';
import { lighten } from '../../battle/palette';
import './roster.css'; // the .pt-* portrait rules: the shell's chips use this helper before the roster screen ever mounts

const METAL = '#e9eef8';
const STEEL = '#aeb9cc';
const DARK = '#1b2236';

/** Weapon glyphs, 64x64, drawn bottom-left to top-right. `c` = the ally's colour (glow and accents). */
const WEAPON: Record<AllyId, (c: string) => string> = {
  brann: (c) => `<circle cx="32" cy="11" r="5" fill="none" stroke="${METAL}" stroke-width="3"/><path d="M32 16v34M22 22h20" stroke="${METAL}" stroke-width="4" stroke-linecap="round"/><path d="M13 38q19 22 38 0" fill="none" stroke="${METAL}" stroke-width="4" stroke-linecap="round"/><path d="M9 36l5 7 4-6zM55 36l-5 7-4-6z" fill="${METAL}"/><path d="M38 14c10 2 14 10 10 18" fill="none" stroke="${c}" stroke-width="2.5" stroke-dasharray="3 2"/>`,
  wren: (c) => `<path d="M18 6q34 26 0 52" fill="none" stroke="${c}" stroke-width="4.5" stroke-linecap="round"/><path d="M18 6v52" stroke="${METAL}" stroke-width="1.5"/><path d="M8 32h44" stroke="${METAL}" stroke-width="3" stroke-linecap="round"/><path d="M56 32l-8-5v10z" fill="${METAL}"/><path d="M8 32l-4-5m4 5l-4 5M13 32l-4-5m4 5l-4 5" stroke="${c}" stroke-width="2.5" stroke-linecap="round"/>`,
  lumen: (c) => `<path d="M12 58L38 24" stroke="${STEEL}" stroke-width="4.5" stroke-linecap="round"/><rect x="34" y="6" width="22" height="24" rx="6" fill="${DARK}" stroke="${METAL}" stroke-width="2.5"/><circle cx="45" cy="18" r="6.5" fill="${c}"/><path d="M45 3v-1M60 18h1M45 33v1M30 18h-1" stroke="${c}" stroke-width="2.5" stroke-linecap="round"/>`,
  kesh: (c) => `<g fill="none" stroke="${METAL}" stroke-width="3"><ellipse cx="14" cy="50" rx="6" ry="4" transform="rotate(-40 14 50)"/><ellipse cx="22" cy="42" rx="6" ry="4" transform="rotate(50 22 42)"/><ellipse cx="30" cy="34" rx="6" ry="4" transform="rotate(-40 30 34)"/></g><path d="M44 6l-9 17h8l-7 16 17-21h-9l7-12z" fill="${c}" stroke="${METAL}" stroke-width="1.5" stroke-linejoin="round"/>`,
  astra: (c) => `<path d="M8 56L46 18" stroke="${METAL}" stroke-width="5" stroke-linecap="round"/><path d="M44 14l12-8-6 14z" fill="${METAL}"/><path d="M18 46l-6-2m10-2l-4-6" stroke="${STEEL}" stroke-width="3" stroke-linecap="round"/><circle cx="52" cy="10" r="4" fill="${c}"/><path d="M50 14q-12 6-18 20M54 15q-6 12-12 18" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" opacity=".85"/>`,
  marro: (c) => `<path d="M30 34L52 8l5 5-26 22z" fill="${METAL}" stroke="${STEEL}" stroke-width="1.5" stroke-linejoin="round"/><path d="M52 8l-21 26" stroke="${STEEL}" stroke-width="1"/><path d="M22 30l14 14" stroke="${c}" stroke-width="5" stroke-linecap="round"/><path d="M28 40L13 55" stroke="${STEEL}" stroke-width="5" stroke-linecap="round"/><circle cx="11" cy="57" r="4" fill="${c}"/>`,
  sela: (c) => `<path d="M10 54L42 22" stroke="${STEEL}" stroke-width="6" stroke-linecap="round"/><path d="M26 10q22 6 28 28" fill="none" stroke="${METAL}" stroke-width="4" stroke-linecap="round"/><path d="M26 10L54 38" stroke="${METAL}" stroke-width="1.2"/><path d="M28 36L52 12" stroke="${c}" stroke-width="2.5"/><path d="M56 8l-8 2 6 6z" fill="${c}"/>`,
  nix: (c) => `<path d="M12 52L44 14l4 4-34 36z" fill="${METAL}"/><path d="M52 52L20 14l-4 4 34 36z" fill="${STEEL}"/><path d="M14 44l8 8M50 44l-8 8" stroke="${c}" stroke-width="4" stroke-linecap="round"/><circle cx="10" cy="56" r="3" fill="${c}"/><circle cx="54" cy="56" r="3" fill="${c}"/>`,
  hale: (c) => `<path d="M14 12q18-8 36 0v26q0 14-18 22-18-8-18-22z" fill="${DARK}" stroke="${METAL}" stroke-width="3.5" stroke-linejoin="round"/><path d="M20 40l8-12 5 7 4-5 7 10z" fill="${c}"/><path d="M32 8v6" stroke="${METAL}" stroke-width="2"/>`,
  corin: (c) => `<ellipse cx="24" cy="42" rx="14" ry="16" transform="rotate(-35 24 42)" fill="${c}" stroke="${METAL}" stroke-width="2.5"/><circle cx="24" cy="42" r="4.5" fill="${DARK}"/><path d="M32 32L52 10" stroke="${METAL}" stroke-width="5" stroke-linecap="round"/><path d="M50 12l6-4 2 6" fill="none" stroke="${METAL}" stroke-width="3" stroke-linejoin="round"/><path d="M18 50L50 13" stroke="${DARK}" stroke-width="1" opacity=".6"/>`,
  dagny: (c) => `<rect x="14" y="14" width="34" height="22" rx="8" fill="${STEEL}" stroke="${METAL}" stroke-width="2.5"/><path d="M22 14v8M30 14v8M38 14v8" stroke="${DARK}" stroke-width="2"/><rect x="18" y="36" width="26" height="18" rx="4" fill="${DARK}" stroke="${METAL}" stroke-width="2.5"/><path d="M27 41l4 4 4-4M31 45v5" stroke="${c}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="31" cy="25" r="3" fill="${c}"/>`,
  sorrel: (c) => `<path d="M12 58L44 12" stroke="${STEEL}" stroke-width="4" stroke-linecap="round"/><path d="M44 12q10 4 14 16-2-10-18-12-10-1-20 6 10-12 24-10z" fill="${METAL}" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"/><path d="M24 40l6 4" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`,
};
export function weaponSvg(id: AllyId, color: string, size = 56): string {
  return `<svg viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true" class="ro-wsvg">${WEAPON[id](color)}</svg>`;
}

/** Pet silhouettes, 120x100, ground line at y = 92. `c` = body colour; `d` = shade; `l` = light. */
const PET: Record<PetId, (c: string, d: string, l: string) => string> = {
  vesper: (c, d, l) => `<path d="M22 70q-16 4-18-10 6 8 16 4z" fill="${d}"/><ellipse cx="54" cy="66" rx="30" ry="15" fill="${c}"/><path d="M34 76l-3 16h8l3-12zM48 78l-1 14h8l1-12zM64 78l1 14h8l-1-14zM74 74l4 18h8l-4-18z" fill="${d}"/><path d="M76 62q10-24 22-30l6 2q-8 6-12 12l-6 18z" fill="${c}"/><path d="M96 30l14 4-2 6-12 2-6-6z" fill="${c}"/><path d="M98 30l-2-10 6 8zM104 32l2-9 3 9z" fill="${l}"/><circle cx="102" cy="34" r="1.6" fill="${DARK}"/><path d="M44 54L58 22l8 26zM58 22l18 14-10 14z" fill="${d}" opacity=".95"/><path d="M58 22l-6 30M58 22l12 26" stroke="${l}" stroke-width="1.2" opacity=".6"/><path d="M40 68q14 6 30 0" stroke="${l}" stroke-width="2" fill="none" opacity=".5"/>`,
  stormhawk: (c, d, l) => `<path d="M38 92q4-16 22-16t24 16z" fill="#5d6678"/><path d="M50 78l-6-20q6-26 22-30 10-2 14 6l-4 8q2 18-10 34z" fill="${c}"/><path d="M80 34l12 3-11 5z" fill="#ffd166"/><circle cx="76" cy="34" r="2" fill="${DARK}"/><path d="M58 50L28 40l10 12-14 4 18 6z" fill="${d}"/><path d="M50 74l-12 10 18-2z" fill="${d}"/><path d="M60 78v6m6-6v6" stroke="#ffd166" stroke-width="2.5" stroke-linecap="round"/><path d="M64 48q6 8 2 20" stroke="${l}" stroke-width="2" fill="none" opacity=".6"/>`,
  emberfox: (c, d, l) => `<path d="M34 62C12 52 6 72 22 78c10 3 14-6 16-10z" fill="${c}"/><path d="M14 70c-2 6 2 9 8 8" fill="${l}"/><ellipse cx="58" cy="66" rx="25" ry="12" fill="${c}"/><path d="M40 72h6v20h-6zM50 74h6v18h-6zM66 74h6v18h-6zM74 72h6v20h-6z" fill="${d}"/><path d="M74 60l10-12 18 4-6 8-14 6z" fill="${c}"/><path d="M84 49l2-14 6 13zM91 50l5-12 2 14z" fill="${d}"/><path d="M96 56l8 0-6 4z" fill="${DARK}"/><circle cx="91" cy="53" r="1.8" fill="${DARK}"/><path d="M76 62q6 6 14 4" stroke="${l}" stroke-width="4" fill="none" stroke-linecap="round"/>`,
  frostlynx: (c, d, l) => `<path d="M30 62l-6-4 2 8z" fill="${d}"/><ellipse cx="56" cy="64" rx="28" ry="14" fill="${c}"/><path d="M34 70h8v22h-8zM46 72h8v20h-8zM64 72h8v20h-8zM76 70h8v22h-8z" fill="${d}"/><circle cx="88" cy="52" r="13" fill="${c}"/><path d="M80 42l-2-14 7 10zM93 40l4-13 2 14z" fill="${d}"/><path d="M78 28v-4M97 27v-4" stroke="${d}" stroke-width="2"/><path d="M78 58q10 10 22 0" fill="${l}"/><circle cx="84" cy="50" r="1.8" fill="${DARK}"/><circle cx="93" cy="50" r="1.8" fill="${DARK}"/><path d="M50 56l4 6m6-7l3 7" stroke="${l}" stroke-width="2" opacity=".6"/>`,
  moonowl: (c, d, l) => `<path d="M40 92l4-18h32l4 18z" fill="#6b5640"/><path d="M42 76h36" stroke="#4d3d2c" stroke-width="3"/><ellipse cx="60" cy="54" rx="20" ry="24" fill="${c}"/><path d="M44 36l-2-12 10 8zM76 36l2-12-10 8z" fill="${d}"/><circle cx="52" cy="46" r="7" fill="${l}"/><circle cx="68" cy="46" r="7" fill="${l}"/><circle cx="52" cy="46" r="3" fill="${DARK}"/><circle cx="68" cy="46" r="3" fill="${DARK}"/><path d="M58 52h4l-2 5z" fill="#ffd166"/><path d="M42 56q-4 16 8 22M78 56q4 16-8 22" fill="${d}"/><path d="M54 74v4m6-4v4m6-4v4" stroke="#ffd166" stroke-width="2" stroke-linecap="round"/>`,
  ironboar: (c, d, l) => `<ellipse cx="56" cy="64" rx="32" ry="17" fill="${c}"/><path d="M30 50l4-6 4 5 4-7 4 6 4-7 4 6 4-6 4 6 4-5 3 6" fill="none" stroke="${d}" stroke-width="3" stroke-linejoin="round"/><path d="M34 74h9v18h-9zM46 76h9v16h-9zM64 76h9v16h-9zM76 74h9v18h-9z" fill="${d}"/><path d="M84 54l18 4 4 12-14 4-10-6z" fill="${c}"/><path d="M86 52l2-8 6 8z" fill="${d}"/><ellipse cx="104" cy="66" rx="3.5" ry="4.5" fill="${d}"/><path d="M98 70q6-2 6-10" stroke="${l}" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="92" cy="60" r="1.8" fill="${DARK}"/><path d="M24 62q-6-2-6 4" stroke="${d}" stroke-width="2.5" fill="none"/>`,
  whalecalf: (c, d, l) => `<path d="M14 66q-10-14 2-20 4 10 10 12 6-10 16-8-6 8-14 18z" fill="${d}"/><path d="M22 74q10-30 50-30 36 0 40 28 2 20-20 20H34q-14 0-12-18z" fill="${c}"/><path d="M30 84q30 8 70 0" fill="none" stroke="${l}" stroke-width="3" opacity=".7"/><path d="M38 80q30 6 62-2" fill="none" stroke="${l}" stroke-width="2" opacity=".5"/><path d="M62 74q-4 14 10 18 6-8-2-18z" fill="${d}"/><circle cx="96" cy="64" r="2.4" fill="${DARK}"/><path d="M90 74q6 4 12 0" stroke="${DARK}" stroke-width="1.5" fill="none" opacity=".6"/>`,
  cliffgoat: (c, d, l) => `<ellipse cx="54" cy="62" rx="24" ry="11" fill="${c}"/><path d="M36 68h5v24h-5zM45 70h5v22h-5zM62 70h5v22h-5zM70 68h5v24h-5z" fill="${d}"/><path d="M74 58l6-16 12 0 4 10-8 6z" fill="${c}"/><path d="M84 42q-6-16 8-18-4 8 0 16z" fill="${d}"/><path d="M90 58l-2 10-4-8z" fill="${l}"/><circle cx="90" cy="47" r="1.8" fill="${DARK}"/><path d="M30 58l-6-4 4 8z" fill="${l}"/><path d="M40 56q14-6 28 0" stroke="${l}" stroke-width="3" fill="none" opacity=".6"/>`,
  mistwolf: (c, d, l) => `<path d="M30 60q-14 10-12 26 6-4 8-10 4-8 8-12z" fill="${c}"/><ellipse cx="56" cy="62" rx="27" ry="13" fill="${c}"/><path d="M36 68h7v24h-7zM47 70h7v22h-7zM64 70h7v22h-7zM74 68h7v24h-7z" fill="${d}"/><path d="M76 56l12-14 10 4 10 10-4 6-16 2z" fill="${c}"/><path d="M86 44l0-12 7 10zM93 45l4-11 3 13z" fill="${d}"/><path d="M104 56l4 2-4 3z" fill="${DARK}"/><circle cx="95" cy="51" r="1.8" fill="${DARK}"/><path d="M40 52q18-8 36 2" stroke="${l}" stroke-width="3" fill="none" opacity=".55"/>`,
  thunderram: (c, d, l) => `<path d="M30 62q-4-16 10-18 4-8 12-4 6-6 14-2 8-4 14 4 8 2 6 14 6 10-2 18-28 8-44 0z" fill="${c}"/><path d="M34 70h8v22h-8zM46 72h8v20h-8zM64 72h8v20h-8zM74 70h8v22h-8z" fill="${d}"/><path d="M76 56l14-8 12 6-4 10-14 2z" fill="${l}"/><circle cx="92" cy="44" r="10" fill="none" stroke="${d}" stroke-width="6"/><circle cx="92" cy="44" r="3.5" fill="${d}"/><circle cx="96" cy="56" r="1.8" fill="${DARK}"/><path d="M50 40l-4 8h5l-4 8" stroke="#ffd84d" stroke-width="2.2" fill="none" stroke-linejoin="round"/>`,
  glasswing: (c, d, l) => `<path d="M60 92V52M60 74q-12-6-16-16 12 2 16 12M60 66q12-8 18-6-6 10-18 10" stroke="#5aa86e" stroke-width="3" fill="#5aa86e"/><circle cx="60" cy="50" r="6" fill="#ffd166"/><circle cx="36" cy="80" r="4" fill="#ff9ec4"/><path d="M36 92V82M84 92V74" stroke="#5aa86e" stroke-width="2.5"/><circle cx="84" cy="72" r="4" fill="#ff9ec4"/><g fill="${c}" stroke="${l}" stroke-width="1"><path d="M60 44q-14-14-16-2 4 8 16 2zM60 44q14-14 16-2-4 8-16 2z"/><path d="M36 76q-10-10-12-2 3 6 12 2zM36 76q10-10 12-2-3 6-12 2z"/><path d="M84 68q-10-10-12-2 3 6 12 2zM84 68q10-10 12-2-3 6-12 2z"/></g><path d="M60 44v-6M36 76v-5M84 68v-5" stroke="${d}" stroke-width="1.5"/>`,
};
const shade = (hex: string, k: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * k)));
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};
/** A pet on its ground line with a soft contact shadow. tier 0/1/2 scales it (small, medium, large) from the feet. */
export function petSvg(id: PetId, color: string, tier: 0 | 1 | 2 = 2, size = 120, locked = false): string {
  const c = locked ? '#2a3147' : color;
  const s = [0.72, 0.86, 1][tier];
  const body = PET[id](c, locked ? '#232a3d' : shade(color, 0.62), locked ? '#323a52' : shade(color, 1.35));
  return `<svg viewBox="0 0 120 100" width="${size}" height="${Math.round(size * 0.833)}" aria-hidden="true" class="ro-psvg"><ellipse cx="60" cy="93" rx="${Math.round(44 * s)}" ry="4" fill="#000" opacity=".35"/><g transform="translate(${60 - 60 * s} ${92 - 92 * s}) scale(${s})">${body}</g></svg>`;
}
/** An egg resting on the ground (a den egg or Vesper's). */
export function eggSvg(color: string, size = 120): string {
  return `<svg viewBox="0 0 120 100" width="${size}" height="${Math.round(size * 0.833)}" aria-hidden="true" class="ro-psvg"><ellipse cx="60" cy="93" rx="22" ry="4" fill="#000" opacity=".35"/><path d="M60 40c14 0 22 22 22 34 0 12-10 19-22 19s-22-7-22-19c0-12 8-34 22-34z" fill="${shade(color, 0.85)}"/><path d="M46 66q8 4 14-2t14 2" stroke="${shade(color, 1.4)}" stroke-width="3" fill="none"/><ellipse cx="52" cy="56" rx="4" ry="7" fill="#fff" opacity=".35"/></svg>`;
}

/** Talent branch glyphs, 24x24 symbols referenced by <use href="#rg-<branch>">. */
const BRANCH_GLYPH: Record<BranchId | 'hub', string> = {
  blade: '<path d="M5 19L17 7l2-4-4 2L3 17zM4 15l5 5M3 21l2-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  bulwark: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 7v10" stroke="currentColor" stroke-width="2"/>',
  gale: '<path d="M4 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M6 17h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  beastbond: '<ellipse cx="12" cy="16" rx="5" ry="4" fill="currentColor"/><circle cx="6" cy="10" r="2" fill="currentColor"/><circle cx="10" cy="6.5" r="2" fill="currentColor"/><circle cx="14" cy="6.5" r="2" fill="currentColor"/><circle cx="18" cy="10" r="2" fill="currentColor"/>',
  warband: '<path d="M6 21V3M6 4h12l-3 4 3 4H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>',
  fortune: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v10M9.5 9.5h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  hub: '<path d="M3 20l6-10 3 4 3-7 6 13z" fill="currentColor"/>',
};
export const branchSprite = (): string =>
  `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(BRANCH_GLYPH)
    .map(([k, v]) => `<symbol id="rg-${k}" viewBox="0 0 24 24">${v}</symbol>`).join('')}</svg>`;
export const glyph = (b: string, size = 18): string =>
  `<svg width="${size}" height="${size}" aria-hidden="true"><use href="#rg-${b}"/></svg>`;

// ---------- Portraits: ONE helper for every place a face shows (Hunter 119) ----------
// Order: the painted `-portrait` icon, else a head-and-shoulders crop of the battle sprite's frame 0 (Marro and Corin: the crew figure the
// battle borrows for them, tinted), else (the manifest never loads)
// the weapon glyph on the ally's colour gradient with a rim. The gradient layer is always there, so a face never pops in on blank.
export type PortraitKind = 'ally' | 'pet';
export interface PortraitOpts { /** pets: growth tier 0..2 (picks the sprite when there is no portrait icon). */ tier?: number; locked?: boolean;
  /** QA R3-14: a pet still in its egg shows the egg, never the grown animal's portrait. */ egg?: boolean }

/** Head window of a sprite's frame 0, as fractions of the cell: centre x, top y, side. Measured on the five v0.1 crew strips (their
 *  figures all start 4-8% from the top; Astra's helmet sits left of centre). Everything else uses the anchor formula below. */
const HEAD: Record<string, [number, number, number]> = {
  crew1: [0.49, 0.03, 0.36], crew2: [0.49, 0.03, 0.36], crew3: [0.49, 0.03, 0.36], crew4: [0.485, 0.03, 0.38], crew5: [0.5, 0.06, 0.34],
};
const CREW_OF = Object.fromEntries(Object.entries(CREW_TO_ALLY).map(([c, a]) => [a, c])) as Record<string, string>;
/** QA R3-2: the allies with no art of their own wear, in battle, the crew figure of their weapon style tinted their colour lightened
 *  30% (battle/scene.ts skinAlly + STYLE_CREW: Marro = melee crew1, Corin = magic crew3). Their face is that same figure and tint. */
const BORROW: Record<string, string> = { marro: 'crew1', corin: 'crew3' };

let manifest: AssetManifest | null = null;
let asked: Promise<void> | null = null;
const waiting: (() => void)[] = [];
const ready = new Set<string>(); // image urls already decoded once: a rebuilt card paints at once, no fade-in on every re-render
function askManifest(): void {
  if (manifest || asked) return;
  asked = fetchManifest().then((m) => {
    if (Object.keys(m.sprites).length) { manifest = m; for (const f of waiting.splice(0)) f(); } // an empty one is the failed fetch: ask again later
    else setTimeout(() => { asked = null; }, 10_000);
  });
}

/** Style of the art layer: the 256 px portrait card (cover), or the head window of frame 0 of a sprite strip. */
function cropStyle(file: string, a: SpriteAsset, pet: boolean): Partial<CSSStyleDeclaration> {
  const stem = file.replace(/^.*\//, '').replace(/\.\w+$/, '');
  const frames = a.frames?.count ?? 1;
  // a pet sprite is one whole animal: show most of it; a unit stands on its anchor, so its head is ~0.9 of a cell above the feet
  const [cx, top, s] = HEAD[stem] ?? (pet ? [0.5, 0.1, 0.8] : [a.anchor[0], Math.max(0, a.anchor[1] - 0.91), 0.36]);
  const x0 = Math.min(Math.max(cx - s / 2, 0), 1 - s), y0 = Math.min(Math.max(top, 0), 1 - s);
  return { backgroundSize: `${(frames * 100) / s}% ${100 / s}%`, backgroundPosition: `${(100 * x0) / (frames - s)}% ${(100 * y0) / (1 - s)}%` };
}

/** Paint a face into `el` (a chip, a card, a row icon: any round box). Safe to call again on the same element (a swap). Returns `el`. */
export function paintPortrait(el: HTMLElement, kind: PortraitKind, id: string, o: PortraitOpts = {}): HTMLElement {
  const color = (kind === 'ally' ? (ALLIES as Record<string, { color: string }>)[id]?.color : (PETS as Record<string, { color: string }>)[id]?.color) ?? '#8aa2d6';
  const tier = Math.min(2, Math.max(0, Math.floor(o.tier ?? 0)));
  const token = String((Number(el.dataset.ptFor) || 0) + 1);
  el.dataset.ptFor = token;
  el.dataset.pt = `${kind}-${id}`;
  // `has-art` quiets the generic .ico glyph / initial letter (style.css) and the old inline art of a swapped-out unit
  el.classList.add('pt', 'has-art');
  el.classList.remove('pt-on');
  el.classList.toggle('locked', !!o.locked);
  el.style.backgroundImage = el.style.backgroundSize = el.style.backgroundPosition = '';
  el.style.setProperty('--c', color);
  const glyph = o.egg ? eggSvg(color, 64) : kind === 'ally' ? ((WEAPON as Record<string, unknown>)[id] ? weaponSvg(id as AllyId, shade(color, 1.6), 64) : '') : (PET as Record<string, unknown>)[id] ? petSvg(id as PetId, color, tier as 0 | 1 | 2, 64) : '';
  const bg = document.createElement('span'), art = document.createElement('span'), rim = document.createElement('span');
  bg.className = 'pt-bg'; bg.innerHTML = glyph; art.className = 'pt-art'; rim.className = 'pt-rim';
  el.replaceChildren(bg, art, rim);
  if (el.hasAttribute('aria-label')) el.setAttribute('role', 'img'); // else decorative: the name sits next to it

  const portraits = [kind === 'ally' ? `ally-${id}-portrait` : `pet-${id}-0-portrait`];
  const crew = kind === 'ally' ? (CREW_OF[id] ?? BORROW[id]) : undefined;
  const sprites = kind === 'ally' ? [`ally-${id}`, ...(crew ? [crew] : [])] : [`pet-${id}-${tier}`, `pet-${id}-0`];
  // a borrowed figure gets the battle's multiply tint; the mask keeps the tint off its transparent cell
  const tint = (sid: string, url: string, crop: Partial<CSSStyleDeclaration>): Partial<CSSStyleDeclaration> => sid !== BORROW[id] ? {} : {
    backgroundColor: lighten(color, 0.3), backgroundBlendMode: 'multiply',
    maskImage: `url("${url}")`, maskSize: crop.backgroundSize, maskPosition: crop.backgroundPosition, maskRepeat: 'no-repeat',
  };
  const show = (url: string, style: Partial<CSSStyleDeclaration>): void => {
    if (el.dataset.ptFor !== token) return; // a newer paint owns this element
    const on = (): void => {
      if (el.dataset.ptFor !== token) return;
      ready.add(url);
      art.style.backgroundImage = `url("${url}")`;
      Object.assign(art.style, style);
      el.classList.add('pt-on');
    };
    if (ready.has(url)) return on(); // decoded once already: paint now, no fade-in on every re-render
    const img = new Image();
    img.onload = on; // a url that never loads leaves the gradient + glyph: never a blank
    img.src = url;
  };
  const go = (): void => {
    const m = manifest!;
    const icon = portraits.map((i) => (m.icons as Record<string, IconAsset | undefined>)[i]).find(Boolean);
    if (icon) return show(`${ASSET_BASE}${icon.file}`, { backgroundSize: 'cover', backgroundPosition: '50% 20%' });
    for (const sid of sprites) {
      const sp = (m.sprites as Record<string, SpriteAsset | undefined>)[sid];
      if (sp) {
        const url = `${ASSET_BASE}${sp.file}`, crop = cropStyle(sp.file, sp, kind === 'pet');
        return show(url, { ...crop, ...tint(sid, url, crop) });
      }
    }
  };
  if (o.egg) return el; // the egg is the face: no art layer over it
  if (manifest) go(); else { waiting.push(() => { if (el.dataset.ptFor === token) go(); }); askManifest(); }
  return el;
}

/** A fresh round portrait `size` px wide (CSS may resize it; it fills whatever box it is given). */
export function portraitEl(kind: PortraitKind, id: string, o: PortraitOpts & { size?: number; cls?: string; label?: string } = {}): HTMLElement {
  const el = document.createElement('span');
  if (o.cls) el.className = o.cls;
  if (o.size) el.style.width = el.style.height = `${o.size}px`;
  if (o.label) el.setAttribute('aria-label', o.label);
  return paintPortrait(el, kind, id, o);
}
