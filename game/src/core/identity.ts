/**
 * Player identity (slice-identity): portraits, name colours, rank frames and season frames, and the id rules the host checks.
 * Titles live in core/achievements.ts (title families). Pure, no DOM: tests/unit/identity.test.ts covers it.
 *
 * - A portrait is a head-and-shoulders crop of a manifest sprite: your Climber class, an ally, a pet, or a named Guardian you have beaten.
 * - A rank FRAME is earned by your current place on the board being shown: #1 Zenith (gold, wings and crown), #2 Moonsilver, #3 Emberbronze,
 *   4-10 Skysteel, else none. The duel board counts only players who have duelled ("rated").
 * - A SEASON frame is kept after a PvP season ends (one per tier reached on the ladder Fledgling, Gale, Tempest, Skyborn, Apex; id `s<season>-<tier>`); it shows wherever
 *   no rank frame does.
 */
import { GUARDIAN_TROPHY_NAMES, NAME_COLORS, TROPHIES, TROPHY_TIER } from './gear-data';
import { PVP_SEASON_TIERS, titleById, titleIdOfName } from './achievements';
import type { IdentityCtx, SeasonTierId } from './achievements';

export type { IdentityCtx } from './achievements';

// ---------- the profile fields (tools/serve/serve.mjs IDENT_RE mirrors these patterns) ----------
export interface Ident { portraitId: string | null; titleId: string | null; nameColorId: string | null; seasonFrameId: string | null }
export const IDENT_RE = { portraitId: /^[a-z][a-z0-9-]{1,39}$/, titleId: /^[a-z][a-z0-9-]{1,39}$/, nameColorId: /^[a-z][a-z0-9-]{1,23}$/, seasonFrameId: /^s\d{1,4}-[a-z]{2,12}$/ } as const;
export const IDENT_KEYS = Object.keys(IDENT_RE) as (keyof Ident)[];
export const EMPTY_IDENT: Ident = { portraitId: null, titleId: null, nameColorId: null, seasonFrameId: null };
/** Host data -> a clean Ident, or null when nothing is set. Anything malformed is dropped (never trusted into a class name or a URL). */
export function cleanIdent(x: unknown): Ident | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>, out = { ...EMPTY_IDENT };
  for (const k of IDENT_KEYS) { const v = o[k]; if (typeof v === 'string' && IDENT_RE[k].test(v)) out[k] = v; }
  return IDENT_KEYS.some((k) => out[k]) ? out : null;
}

// ---------- portraits ----------
export type PortraitKind = 'class' | 'ally' | 'pet' | 'boss';
export interface PortraitDef { id: string; name: string; kind: PortraitKind; sprite: string; how: string; test(c: IdentityCtx): boolean }
export const CLASS_PORTRAITS: readonly [string, string][] = [['breaker', 'Breaker'], ['captain', 'Captain'], ['seeker', 'Seeker'], ['stormcaller', 'Stormcaller']];
/** Today's crew (balance.ts UNIT names) and the dragon companions; slice-roster adds its allies and pets through registerPortraits(). */
const ALLIES: [string, string][] = [['crew1', 'Brann Ropewright'], ['crew2', 'Wren Skyarrow'], ['crew3', 'Lumen Vael'], ['crew4', 'Kesh Tempest'], ['crew5', 'Astra Vey']];
const PETS: [string, string][] = [['dragon-egg', 'Dragon Egg'], ['dragon-hatchling', 'Hatchling'], ['dragon-drake', 'Drake'], ['dragon-sky', 'Sky Dragon']];
const portraits: PortraitDef[] = [
  ...CLASS_PORTRAITS.map(([id, name]): PortraitDef => ({ id: `class-${id}`, name, kind: 'class', sprite: `climber-${id}`, how: 'Every climber class', test: () => true })),
  ...ALLIES.map(([id, name]): PortraitDef => ({ id: `ally-${id}`, name, kind: 'ally', sprite: id, how: `Recruit ${name}`, test: (c) => c.allies.includes(id) })),
  ...PETS.map(([id, name]): PortraitDef => ({ id: `pet-${id}`, name, kind: 'pet', sprite: id, how: `Raise the ${name}`, test: (c) => c.pets.includes(id) })),
  ...GUARDIAN_TROPHY_NAMES.map((name, i): PortraitDef => ({ id: `boss-${i + 1}`, name, kind: 'boss', sprite: `guardian-${String(i + 1).padStart(2, '0')}`, how: `Defeat ${name}`, test: (c) => (c.metrics[`boss${i}`] ?? 0) > 0 })),
];
/** slice-roster: add allies / pets (id = the roster id, sprite = its manifest sprite key, null = drawn as a silhouette until art lands). */
export function registerPortraits(kind: 'ally' | 'pet', list: readonly { id: string; name: string; sprite?: string | null }[]): void {
  for (const a of list) {
    const id = `${kind}-${a.id}`;
    if (!IDENT_RE.portraitId.test(id) || portraits.some((p) => p.id === id)) continue;
    // QA R3-4: the roster's own entry replaces the v0.2 crew entry of the same ally (Brann, Wren...: listed twice). An equipped
    // ally-crew1 still draws through portraitSprite's id fallback (crew1).
    const twin = portraits.findIndex((p) => p.kind === kind && p.name === a.name);
    if (twin >= 0) portraits.splice(twin, 1);
    portraits.push({ id, name: a.name, kind, sprite: a.sprite ?? a.id, how: kind === 'ally' ? `Recruit ${a.name}` : `Raise ${a.name}`, test: (c) => (kind === 'ally' ? c.allies : c.pets).includes(a.id) });
  }
}
export const portraitList = (): readonly PortraitDef[] => portraits;
export const portraitById = (id: string | null | undefined): PortraitDef | null => (id ? portraits.find((p) => p.id === id) ?? null : null);
/** The sprite behind a portrait id; unknown ids (another player's newer roster) fall back to the class portrait of `classId`. */
export function portraitSprite(id: string | null | undefined, classId?: string | null): string | null {
  const p = portraitById(id);
  if (p) return p.sprite;
  if (id && /^(ally|pet)-/.test(id)) return id.replace(/^(ally|pet)-/, ''); // a roster id we do not list yet: try its sprite key
  return classId ? `climber-${classId}` : null;
}
export const portraitsUnlocked = (c: IdentityCtx): string[] => portraits.filter((p) => p.test(c)).map((p) => p.id);

// ---------- name colours (trophy-score ones from gear-data, plus our own) ----------
export interface ColorDef { id: string; name: string; color: string; how: string; test(c: IdentityCtx): boolean }
const trophyScoreOf = (c: IdentityCtx): number => TROPHIES.reduce((t, d) => t + (c.trophies[d.id] === 2 ? TROPHY_TIER[d.tier].score : 0), 0);
const seasonHas = (c: IdentityCtx, tier: SeasonTierId): boolean => {
  const at = PVP_SEASON_TIERS.findIndex((t) => t.id === tier);
  return (c.pvp?.awards ?? []).some((a) => a.tier !== null && PVP_SEASON_TIERS.findIndex((t) => t.id === a.tier) >= at);
};
const TROPHY_COLOR_NAME: Record<string, string> = { sky: 'Sky', ember: 'Ember', aurora: 'Aurora' };
const SEASON_COLOR: Record<SeasonTierId, string> = { fledgling: '#c9d8a0', gale: '#7ff0cf', tempest: '#b9a3ff', skyborn: '#ffcf73', apex: '#9ff7ff' };
export const NAME_COLOR_DEFS: readonly ColorDef[] = [
  ...NAME_COLORS.map((x): ColorDef => ({ id: x.id, name: TROPHY_COLOR_NAME[x.id] ?? x.id, color: x.color, how: `Earn ${x.score.toLocaleString('en-US')} trophy score`, test: (c) => trophyScoreOf(c) >= x.score })),
  ...PVP_SEASON_TIERS.filter((t) => t.min > 0).map((t): ColorDef => ({ id: t.id, name: t.name, color: SEASON_COLOR[t.id], how: `Finish a PvP season at ${t.name} tier or higher`, test: (c) => seasonHas(c, t.id) })),
  { id: 'starlit', name: 'Starlit', color: '#d9e6ff', how: 'Defeat all 12 named Guardians', test: (c) => GUARDIAN_TROPHY_NAMES.every((_, i) => (c.metrics[`boss${i}`] ?? 0) > 0) },
];
export const colorById = (id: string | null | undefined): ColorDef | null => (id ? NAME_COLOR_DEFS.find((x) => x.id === id) ?? null : null);
export const colorsUnlocked = (c: IdentityCtx): string[] => NAME_COLOR_DEFS.filter((x) => x.test(c)).map((x) => x.id);

// ---------- frames ----------
export type RankFrame = 'zenith' | 'moonsilver' | 'emberbronze' | 'skysteel';
export type FrameKey = RankFrame | SeasonTierId | 'none';
export const FRAME_NAME: Record<Exclude<FrameKey, 'none'>, string> = { zenith: 'Zenith', moonsilver: 'Moonsilver', emberbronze: 'Emberbronze', skysteel: 'Skysteel', fledgling: 'Fledgling', gale: 'Gale', tempest: 'Tempest', skyborn: 'Skyborn', apex: 'Apex' };
/** The frame a board place earns. `rated` false (duel board, never duelled) earns none. */
export function rankFrame(rank: number | null | undefined, rated = true): RankFrame | null {
  if (!rated || !rank || !Number.isInteger(rank) || rank < 1) return null;
  return rank === 1 ? 'zenith' : rank === 2 ? 'moonsilver' : rank === 3 ? 'emberbronze' : rank <= 10 ? 'skysteel' : null;
}
/** `s12-tempest` -> {season: 12, tier: 'tempest'}; anything else -> null. */
export function seasonFrameOf(id: string | null | undefined): { season: number; tier: SeasonTierId } | null {
  const x = id ? /^s(\d{1,4})-([a-z]+)$/.exec(id) : null;
  return x && PVP_SEASON_TIERS.some((t) => t.id === x[2]) ? { season: Number(x[1]), tier: x[2] as SeasonTierId } : null;
}
/** What to draw: the rank frame when the place earns one, else the equipped season frame, else none. */
export function frameFor(o: { rank?: number | null; rated?: boolean; seasonFrameId?: string | null }): FrameKey {
  return rankFrame(o.rank, o.rated ?? true) ?? seasonFrameOf(o.seasonFrameId)?.tier ?? 'none';
}
export const seasonFrameName = (id: string): string => { const s = seasonFrameOf(id); return s ? `Season ${s.season} ${FRAME_NAME[s.tier]}` : id; };

// ---------- display helpers ----------
/** The title to show: the equipped id when it is a known title, else nothing (an unknown id from a newer client shows nothing). */
export const titleOf = (ident: Ident | null | undefined): { name: string; tier: number } | null => { const t = titleById(ident?.titleId); return t ? { name: t.name, tier: t.tier } : null; };
export const nameColorOf = (ident: Ident | null | undefined): string | null => colorById(ident?.nameColorId)?.color ?? null;
export { titleIdOfName };
