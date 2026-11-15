/**
 * Trophies (v0.2 slice-gear, design §7.4) and `feed()`, the one entry point for game happenings (design §8):
 * quests, trophies, boss drops and stage first kills all advance from it.
 */
import type { Rng } from './api';
import * as D from './gear-data';
import type { GearCtx, GearEvent, GearState, LiveEvent, Res, TrophyDef } from './gear-data';
import { bump, grant } from './gear';
import { bossDrops } from './gems';
import { isKeeperFloor } from './balance';

/** Maps one game happening onto the metrics (and boss drops). Wave 2 calls it for every mapped GameEvent. */
export function feed(g: GearState, e: LiveEvent, ctx: GearCtx, rng: Rng): GearEvent[] {
  const ev: GearEvent[] = [];
  switch (e.t) {
    case 'tap': bump(g, 'tap', e.n, ev); break;
    case 'kill': bump(g, 'kill', e.n, ev); break;
    case 'eliteKill': bump(g, 'eliteKill', 1, ev); ev.push(...bossDrops(g, { floor: e.floor, elite: true }, rng)); break;
    case 'guardianKill': bump(g, 'guardianKill', 1, ev); if (isKeeperFloor(e.floor)) bump(g, 'keeperKill', 1, ev); ev.push(...bossDrops(g, { floor: e.floor, elite: false }, rng)); break;
    case 'guardianFail': bump(g, 'guardianFail', 1, ev); break;
    case 'floor': bump(g, 'floor', e.floor, ev); break;
    case 'ability': bump(g, 'ability', 1, ev); break;
    case 'combo': bump(g, 'combo', e.chain, ev); bump(g, 'bestCombo', e.chain, ev); break;
    case 'breath': bump(g, 'breath', e.n, ev); break;
    case 'reforge': bump(g, 'reforge', 1, ev); break;
    case 'atlasCapstone': bump(g, 'atlasCapstone', 1, ev); break;
    case 'partyDown': bump(g, 'partyDown', 1, ev); break;
    case 'play': bump(g, 'play', e.seconds / 60, ev); break; // quests count minutes
    case 'clanJoin': bump(g, 'clanJoined', 1, ev); break;
  }
  bump(g, 'bestFloor', ctx.bestFloor, ev);
  return ev;
}

// ---------- Trophies ----------
export type TrophyState = 'locked' | 'claimable' | 'claimed';
export interface TrophyView { def: TrophyDef; state: TrophyState; progress: number; name: string; text: string }
export const trophyState = (g: GearState, id: string): TrophyState => (g.trophies[id] === 2 ? 'claimed' : g.trophies[id] === 1 ? 'claimable' : 'locked');
/** Every trophy for the Trophies screen; hidden ones read "???" until unlocked. */
export function trophyList(g: GearState): TrophyView[] {
  return D.TROPHIES.map((def) => {
    const state = trophyState(g, def.id);
    const secret = def.hidden && state === 'locked';
    return { def, state, progress: Math.min(1, (g.metrics[def.metric] ?? 0) / def.target), name: secret ? '???' : def.name, text: secret ? 'A hidden trophy' : def.text };
  });
}
export const claimableCount = (g: GearState): number => Object.values(g.trophies).filter((v) => v === 1).length;
/** Score of claimed trophies. */
export const trophyScore = (g: GearState): number =>
  D.TROPHIES.reduce((t, d) => t + (g.trophies[d.id] === 2 ? D.TROPHY_TIER[d.tier].score : 0), 0);
/** Rewards of a trophy: its tier's, plus one gem for boss trophies (boss feats are the one non-drop gem source). */
export const trophyRewards = (def: TrophyDef): D.Reward[] =>
  [...D.TROPHY_REWARD[def.tier], ...(def.boss ? [{ t: 'gem', gem: 'any', tier: D.BOSS_TROPHY_GEM_TIER[def.tier], n: 1 } as D.Reward] : [])];
/** The tap that collects an unlocked trophy. Once only. */
export function claimTrophy(g: GearState, id: string, ctx: GearCtx, rng: Rng): Res {
  const def = D.TROPHIES.find((t) => t.id === id);
  if (!def) return { ok: false, events: [], error: 'No such trophy' };
  if (g.trophies[id] !== 1) return { ok: false, events: [], error: g.trophies[id] === 2 ? 'Already claimed' : 'Not unlocked yet' };
  g.trophies[id] = 2;
  const r = grant(g, trophyRewards(def), ctx, rng, `trophy:${id}`);
  r.events.push({ t: 'trophy', id, what: 'claim' });
  return r;
}
/** Titles earned by claimed trophies (shown in chat and on the leaderboard). */
export const titlesOwned = (g: GearState): string[] => D.TROPHIES.filter((d) => d.title && g.trophies[d.id] === 2).map((d) => d.title!);
export const colorsOwned = (g: GearState): string[] => D.NAME_COLORS.filter((c) => trophyScore(g) >= c.score).map((c) => c.id);
export function setTitle(g: GearState, title: string | null): Res {
  if (title !== null && !titlesOwned(g).includes(title)) return { ok: false, events: [], error: 'Title not earned' };
  g.title = title;
  return { ok: true, events: [] };
}
export function setColor(g: GearState, color: string | null): Res {
  if (color !== null && !colorsOwned(g).includes(color)) return { ok: false, events: [], error: 'Colour not earned' };
  g.color = color;
  return { ok: true, events: [] };
}

// ---------- Title families (slice-identity): what you beat, what you collect, how you fight, how you duel ----------
// Titles are ids (the host stores titleId in the profile; the client attests unlocks). The trophy titles above keep their names and
// become ids `tr-<trophy id>`. Every title has a rarity tier that sets its look: Plain, Gleaming (a soft glow), Radiant (gold glow) and
// Prismatic (an animated shimmer). Pure: everything is read from an IdentityCtx the shell fills in.
export type TitleTier = 0 | 1 | 2 | 3;
export const TITLE_TIERS = [{ id: 'plain', name: 'Plain' }, { id: 'gleam', name: 'Gleaming' }, { id: 'radiant', name: 'Radiant' }, { id: 'prism', name: 'Prismatic' }] as const;
export type TitleFamily = 'climb' | 'trophy' | 'boss' | 'collection' | 'combat' | 'pvp';
export const TITLE_FAMILIES: readonly { id: TitleFamily; name: string }[] = [
  { id: 'climb', name: 'Climb' }, { id: 'boss', name: 'Slayer' }, { id: 'collection', name: 'Collector' }, { id: 'combat', name: 'Combat' }, { id: 'pvp', name: 'Arena' }, { id: 'trophy', name: 'Trophy' },
];
/** The PvP tier ladder, by season peak rating (tools/serve/pvp.mjs SEASON.tiers mirrors the ids and minimums). Fledgling = any season duel. */
export const PVP_SEASON_TIERS = [
  { id: 'fledgling', name: 'Fledgling', min: 0 }, { id: 'gale', name: 'Gale', min: 1100 }, { id: 'tempest', name: 'Tempest', min: 1250 },
  { id: 'skyborn', name: 'Skyborn', min: 1400 }, { id: 'apex', name: 'Apex', min: 1600 },
] as const;
/** The tier a rating sits in (the ladder's highest minimum it reaches). */
export const tierOfRating = (r: number): SeasonTierId => PVP_SEASON_TIERS.reduce<SeasonTierId>((t, x) => (r >= x.min ? x.id : t), 'fledgling');
export type SeasonTierId = (typeof PVP_SEASON_TIERS)[number]['id'];
/** One season's result, as the host keeps it (GET /__pvp me.awards). */
export interface SeasonAward { season: number; tier: SeasonTierId | null; place: 1 | 2 | 3 | null; peak: number }
export interface PvpRecord { peak: number; bestStreak: number; awards: readonly SeasonAward[] }
/** What titles, portraits and name colours are judged on. The shell fills it (GearState metrics + trophies, the roster, the Arena sync). */
export interface IdentityCtx {
  metrics: Readonly<Record<string, number>>;
  trophies: Readonly<Record<string, 1 | 2>>;
  /** Owned ally ids and pet ids (slice-roster). */
  allies: readonly string[];
  pets: readonly string[];
  classId?: string | null;
  pvp?: PvpRecord | null;
}
export interface TitleDef { id: string; name: string; family: TitleFamily; tier: TitleTier; how: string; metric?: string; target?: number; test(c: IdentityCtx): boolean; have?(c: IdentityCtx): number }

const m = (c: IdentityCtx, k: string): number => c.metrics[k] ?? 0;
const CODEX_MAX = D.GEM_TYPES.length * D.GEM_TIERS;
const counted = (id: string, name: string, family: TitleFamily, tier: TitleTier, how: string, have: (c: IdentityCtx) => number, target: number): TitleDef =>
  ({ id, name, family, tier, how, target, have, test: (c) => have(c) >= target });
const byMetric = (id: string, name: string, family: TitleFamily, tier: TitleTier, how: string, metric: string, target: number): TitleDef =>
  ({ ...counted(id, name, family, tier, how, (c) => m(c, metric), target), metric });

const bossTitle = (name: string, i: number): TitleDef =>
  byMetric(`bane-${i + 1}`, `Bane of the ${name.replace(/^The /, '')}`, 'boss', (i < 4 ? 0 : i < 8 ? 1 : i < 11 ? 2 : 3) as TitleTier, `Defeat ${name}`, `boss${i}`, 1);
const felled = (c: IdentityCtx): number => D.GUARDIAN_TROPHY_NAMES.reduce((n, _, i) => n + (m(c, `boss${i}`) > 0 ? 1 : 0), 0);
const pvpTier = (c: IdentityCtx, tier: SeasonTierId): number => (c.pvp?.awards ?? []).filter((a) => a.tier && PVP_SEASON_TIERS.findIndex((t) => t.id === a.tier) >= PVP_SEASON_TIERS.findIndex((t) => t.id === tier)).length;

/** The new families (boss, collection, combat, pvp), in screen order. */
export const TITLE_FAMILY_DEFS: readonly TitleDef[] = [
  // Order 125: starter titles, so nobody opens Titles to an all-locked list. bestFloor / guardianKill are the shell's real progress
  // (app.ts setIdentitySource folds in the save's best floor and lifetime Guardian kills from before the gear metrics existed).
  { id: 'climber', name: 'Climber', family: 'climb', tier: 0, how: 'Yours from the first floor', test: () => true },
  byMetric('ropehand', 'Ropehand', 'climb', 0, 'Reach floor 10', 'bestFloor', 10),
  byMetric('cloudwalker', 'Cloudwalker', 'climb', 0, 'Reach floor 30', 'bestFloor', 30),
  byMetric('stormscaler', 'Stormscaler', 'climb', 1, 'Reach floor 75', 'bestFloor', 75),
  byMetric('peakbound', 'Peakbound', 'climb', 2, 'Reach floor 150', 'bestFloor', 150),
  // QA N16: these name the Guardian (the BOSS on every 10th floor); guardianKill also counts the floor-5/15... MINI-BOSS Wardens
  byMetric('wardbreaker', 'Wardbreaker', 'climb', 0, 'Defeat a Guardian', 'keeperKill', 1),
  byMetric('guardian-hunter', 'Guardian Hunter', 'climb', 1, 'Defeat 10 Guardians', 'keeperKill', 10),
  ...D.GUARDIAN_TROPHY_NAMES.map(bossTitle),
  counted('twelvefold', 'Twelvefold', 'boss', 3, 'Defeat all 12 named Guardians', felled, D.GUARDIAN_TROPHY_NAMES.length),
  byMetric('gatewarden', 'Gatewarden', 'boss', 1, 'Clear stage 6', 'stagesCleared', 6),
  byMetric('crownbreaker', 'Crownbreaker', 'boss', 3, 'Clear stage 11, the Crown of Stars', 'stagesCleared', 11),
  byMetric('elite-stalker', 'Elite Stalker', 'boss', 1, 'Defeat 100 elites', 'eliteKill', 100),

  byMetric('fine-finder', 'Fine Finder', 'collection', 0, 'Find 25 items', 'items', 25),
  byMetric('violet-eye', 'Violet Eye', 'collection', 1, 'Find 10 Epic or better items', 'epicItems', 10),
  byMetric('goldglint', 'Goldglint', 'collection', 2, 'Find 5 Legendary items', 'legendaryItems', 5),
  byMetric('celestial-bearer', 'Celestial Bearer', 'collection', 2, 'Forge a Celestial item', 'forged', 1),
  counted('gem-gleaner', 'Gem Gleaner', 'collection', 0, 'Fill 25% of the gem codex', (c) => Math.floor((m(c, 'codex') / CODEX_MAX) * 100), 25),
  counted('facet-scholar', 'Facet Scholar', 'collection', 1, 'Fill half the gem codex', (c) => Math.floor((m(c, 'codex') / CODEX_MAX) * 100), 50),
  counted('codex-keeper', 'Codex Keeper', 'collection', 3, 'Fill the whole gem codex', (c) => Math.floor((m(c, 'codex') / CODEX_MAX) * 100), 100),
  counted('beastfriend', 'Beastfriend', 'collection', 0, 'Own a pet', (c) => c.pets.length, 1),
  counted('pack-leader', 'Pack Leader', 'collection', 1, 'Own 3 pets', (c) => c.pets.length, 3),
  counted('menagerist', 'Menagerist', 'collection', 2, 'Own 6 pets', (c) => c.pets.length, 6),
  counted('rope-partner', 'Rope Partner', 'collection', 0, 'Recruit 2 allies', (c) => c.allies.length, 2),
  counted('crew-captain', 'Crew Captain', 'collection', 1, 'Recruit 4 allies', (c) => c.allies.length, 4),
  counted('banner-of-many', 'Banner of Many', 'collection', 2, 'Recruit 8 allies', (c) => c.allies.length, 8),

  byMetric('steady-guard', 'Steady Guard', 'combat', 0, 'Land 10 perfect guards', 'perfectParry', 10),
  byMetric('parry-adept', 'Parry Adept', 'combat', 1, 'Land 100 perfect guards', 'perfectParry', 100),
  byMetric('stormwall', 'Stormwall', 'combat', 2, 'Land 1,000 perfect guards', 'perfectParry', 1000),
  byMetric('untouchable', 'Untouchable', 'combat', 3, 'Land 5,000 perfect guards', 'perfectParry', 5000),
  byMetric('chainweaver', 'Chainweaver', 'combat', 0, 'Chain a 50-tap combo', 'bestCombo', 50),
  byMetric('hundred-hands', 'Hundred Hands', 'combat', 1, 'Chain a 150-tap combo', 'bestCombo', 150),
  byMetric('tempo-sovereign', 'Tempo Sovereign', 'combat', 2, 'Chain a 300-tap combo', 'bestCombo', 300),

  counted('gale-duelist', 'Gale Duelist', 'pvp', 0, 'Reach a 1,100 duel rating', (c) => c.pvp?.peak ?? 0, 1100),
  counted('tempest-duelist', 'Tempest Duelist', 'pvp', 1, 'Reach a 1,250 duel rating', (c) => c.pvp?.peak ?? 0, 1250),
  counted('skyborn-duelist', 'Skyborn Duelist', 'pvp', 2, 'Reach a 1,400 duel rating', (c) => c.pvp?.peak ?? 0, 1400),
  counted('apex-duelist', 'Apex Duelist', 'pvp', 3, 'Reach a 1,600 duel rating', (c) => c.pvp?.peak ?? 0, 1600),
  counted('hot-hand', 'Hot Hand', 'pvp', 0, 'Win 3 duels in a row', (c) => c.pvp?.bestStreak ?? 0, 3),
  counted('unbowed', 'Unbowed', 'pvp', 1, 'Win 5 duels in a row', (c) => c.pvp?.bestStreak ?? 0, 5),
  counted('stormrunner', 'Stormrunner', 'pvp', 2, 'Win 10 duels in a row', (c) => c.pvp?.bestStreak ?? 0, 10),
  counted('tempest-marked', 'Tempest-Marked', 'pvp', 1, 'Finish a season at Tempest tier or higher', (c) => pvpTier(c, 'tempest'), 1),
  counted('podium-climber', 'Podium Climber', 'pvp', 2, 'Finish a season in the top 3', (c) => (c.pvp?.awards ?? []).filter((a) => a.place !== null).length, 1),
  counted('season-champion', 'Season Champion', 'pvp', 3, 'Finish a season at #1', (c) => (c.pvp?.awards ?? []).filter((a) => a.place === 1).length, 1),
  counted('season-veteran', 'Season Veteran', 'pvp', 1, 'Duel in 3 seasons', (c) => (c.pvp?.awards ?? []).length, 3),
];
/** Trophy titles as title defs: claimed trophy = unlocked. A Platinum line title is Radiant; hidden ones keep their trophy tier. */
export const TROPHY_TITLE_DEFS: readonly TitleDef[] = D.TROPHIES.filter((d) => d.title).map((d): TitleDef => ({
  id: `tr-${d.id}`, name: d.title!, family: 'trophy', tier: (d.tier >= 3 ? 2 : d.tier >= 2 ? 1 : 0) as TitleTier,
  how: d.hidden ? 'Claim a hidden trophy' : `Claim the ${d.name} trophy: ${d.text}`, test: (c) => c.trophies[d.id] === 2,
}));
export const TITLES: readonly TitleDef[] = [...TITLE_FAMILY_DEFS, ...TROPHY_TITLE_DEFS];
const TITLE_INDEX = new Map(TITLES.map((t) => [t.id, t]));
export const titleById = (id: string | null | undefined): TitleDef | null => (id ? TITLE_INDEX.get(id) ?? null : null);
/** The title id of a trophy title name (GearState.title holds names): the bridge to the profile's titleId. */
export const titleIdOfName = (name: string | null | undefined): string | null => (name ? TROPHY_TITLE_DEFS.find((t) => t.name === name)?.id ?? null : null);
/** Ids of every title the context has earned. */
export const titlesUnlocked = (c: IdentityCtx): string[] => TITLES.filter((t) => t.test(c)).map((t) => t.id);
export interface TitleView { def: TitleDef; unlocked: boolean; have: number | null; target: number | null }
/** Every title for the Titles screen, family by family, unlocked first inside a family, then by tier. */
export function titleViews(c: IdentityCtx): TitleView[] {
  const fam = (f: TitleFamily): number => TITLE_FAMILIES.findIndex((x) => x.id === f);
  return TITLES.map((def) => ({ def, unlocked: def.test(c), have: def.have ? Math.max(0, def.have(c)) : null, target: def.target ?? null }))
    .sort((a, b) => fam(a.def.family) - fam(b.def.family) || Number(b.unlocked) - Number(a.unlocked) || a.def.tier - b.def.tier);
}
