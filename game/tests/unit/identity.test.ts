// Identity (slice-identity): title unlock evaluation (core/achievements.ts title families), portraits, name colours, the rank / season
// frame mapping and the profile id rules (core/identity.ts), checked against the host's own patterns and season tiers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { feed } from '../../src/core/achievements';
import { newGearState } from '../../src/core/gear';
import { PVP_SEASON_TIERS, TITLES, TITLE_FAMILY_DEFS, tierOfRating, titleById, titleIdOfName, titleViews, titlesUnlocked, type IdentityCtx } from '../../src/core/achievements';
import {
  IDENT_RE, NAME_COLOR_DEFS, cleanIdent, colorsUnlocked, frameFor, nameColorOf, portraitById, portraitList, portraitSprite, portraitsUnlocked, rankFrame,
  registerPortraits, seasonFrameName, seasonFrameOf, titleOf,
} from '../../src/core/identity';
import { GUARDIAN_TROPHY_NAMES } from '../../src/core/gear-data';
// @ts-ignore -- plain JS host module (tsx runs it)
import * as PVP from '../../../tools/serve/pvp.mjs';

const ctx = (o: Partial<IdentityCtx> = {}): IdentityCtx => ({ metrics: {}, trophies: {}, allies: [], pets: [], pvp: null, ...o });

test('titles: ids are unique, fit the host pattern, every family has 4 tiers in use; 40+ new titles plus the trophy titles', () => {
  const ids = TITLES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of TITLES) assert.match(t.id, IDENT_RE.titleId, t.id);
  assert.ok(TITLE_FAMILY_DEFS.length >= 40, `${TITLE_FAMILY_DEFS.length} new titles`);
  for (const f of ['boss', 'collection', 'combat', 'pvp'] as const) assert.ok(new Set(TITLES.filter((t) => t.family === f).map((t) => t.tier)).size >= 3, f);
  assert.ok(TITLES.some((t) => t.family === 'trophy' && t.name === 'Guardianbane'));
});

test('order 125: every player starts with titles (Climber), and real progress (best floor, Guardians) unlocks the Climb family', () => {
  assert.deepEqual(titlesUnlocked(ctx()), ['climber'], 'a brand-new player has one');
  const views = titleViews(ctx());
  assert.equal(views[0].def.id, 'climber', 'the Climb family comes first, unlocked first');
  assert.ok(views.filter((v) => !v.unlocked).every((v) => v.def.how.length > 0), 'every locked title says how to earn it');
  assert.ok(!titlesUnlocked(ctx({ metrics: { guardianKill: 1 } })).includes('wardbreaker'), 'QA N16: a floor-5 MINI-BOSS is no Guardian');
  const u = new Set(titlesUnlocked(ctx({ metrics: { bestFloor: 80, guardianKill: 3, keeperKill: 3 } })));
  for (const id of ['climber', 'ropehand', 'cloudwalker', 'stormscaler', 'wardbreaker']) assert.ok(u.has(id), id);
  for (const id of ['peakbound', 'guardian-hunter']) assert.ok(!u.has(id), id);
});

test('titles: boss-slayer titles unlock on the first kill of each named Guardian; Twelvefold needs all 12', () => {
  assert.equal(titleById('bane-6')?.name, 'Bane of the Thunder Bastion');
  assert.equal(titleById('bane-12')?.name, 'Bane of the Last Light');
  assert.equal(titleById('bane-12')?.tier, 3, 'the last Guardian is Prismatic');
  const some = ctx({ metrics: { boss5: 1, boss0: 4 } });
  assert.deepEqual(titlesUnlocked(some).filter((id) => id.startsWith('bane-')).sort(), ['bane-1', 'bane-6']);
  assert.ok(!titlesUnlocked(some).includes('twelvefold'));
  const all = ctx({ metrics: Object.fromEntries(GUARDIAN_TROPHY_NAMES.map((_, i) => [`boss${i}`, 1])) });
  assert.ok(titlesUnlocked(all).includes('twelvefold'));
  assert.ok(titlesUnlocked(ctx({ metrics: { stagesCleared: 11 } })).includes('crownbreaker'));
});

test('titles: collection (rarity counts, codex %, pets, allies), combat (perfect guards, combo) and PvP (peak, streak, seasons)', () => {
  const c = ctx({ metrics: { items: 30, epicItems: 10, legendaryItems: 4, codex: 24, perfectParry: 120, bestCombo: 151 }, pets: ['dragon-sky', 'wolf', 'owl'], allies: ['crew1', 'crew2', 'crew3', 'crew4'] });
  const u = new Set(titlesUnlocked(c));
  for (const id of ['fine-finder', 'violet-eye', 'gem-gleaner', 'facet-scholar', 'beastfriend', 'pack-leader', 'rope-partner', 'crew-captain', 'steady-guard', 'parry-adept', 'chainweaver', 'hundred-hands']) assert.ok(u.has(id), id);
  for (const id of ['goldglint', 'codex-keeper', 'menagerist', 'banner-of-many', 'stormwall', 'tempo-sovereign']) assert.ok(!u.has(id), id);
  const p = ctx({ pvp: { peak: 1300, bestStreak: 5, awards: [{ season: 1, tier: 'tempest', place: 2, peak: 1300 }] } });
  const v = new Set(titlesUnlocked(p));
  for (const id of ['gale-duelist', 'tempest-duelist', 'hot-hand', 'unbowed', 'tempest-marked', 'podium-climber']) assert.ok(v.has(id), id);
  for (const id of ['skyborn-duelist', 'apex-duelist', 'stormrunner', 'season-champion', 'season-veteran']) assert.ok(!v.has(id), id);
  assert.ok(titlesUnlocked(ctx({ pvp: { peak: 1000, bestStreak: 0, awards: [{ season: 1, tier: null, place: 1, peak: 1050 }] } })).includes('season-champion'));
  assert.ok(!titlesUnlocked(ctx({ pvp: { peak: 1000, bestStreak: 0, awards: [{ season: 1, tier: 'gale', place: null, peak: 1150 }] } })).includes('tempest-marked'), 'Gale is below Tempest');
});

test('titles: trophy titles unlock only once claimed; names bridge to ids; the screen view sorts unlocked first with progress', () => {
  assert.equal(titleIdOfName('Guardianbane'), 'tr-slayer-4');
  assert.equal(titleIdOfName('Nope'), null);
  assert.ok(!titlesUnlocked(ctx({ trophies: { 'slayer-4': 1 } })).includes('tr-slayer-4'), 'claimable is not claimed');
  assert.ok(titlesUnlocked(ctx({ trophies: { 'slayer-4': 2 } })).includes('tr-slayer-4'));
  const views = titleViews(ctx({ metrics: { boss3: 1, bestCombo: 20 } }));
  assert.equal(views.length, TITLES.length);
  const boss = views.filter((x) => x.def.family === 'boss');
  assert.equal(boss[0].def.id, 'bane-4', 'unlocked first');
  assert.deepEqual([views.find((x) => x.def.id === 'chainweaver')!.have, views.find((x) => x.def.id === 'chainweaver')!.target], [20, 50]);
});

test('frames: #1 Zenith, #2 Moonsilver, #3 Emberbronze, 4-10 Skysteel, then none; unrated (duel board) earns none', () => {
  assert.deepEqual([1, 2, 3, 4, 10, 11, 50].map((r) => rankFrame(r)), ['zenith', 'moonsilver', 'emberbronze', 'skysteel', 'skysteel', null, null]);
  assert.equal(rankFrame(1, false), null);
  assert.equal(rankFrame(0), null); assert.equal(rankFrame(null), null); assert.equal(rankFrame(2.5), null);
  assert.equal(frameFor({ rank: 2, seasonFrameId: 's3-skyborn' }), 'moonsilver', 'a rank frame wins');
  assert.equal(frameFor({ rank: 14, seasonFrameId: 's3-skyborn' }), 'skyborn', 'else the kept season frame');
  assert.equal(frameFor({ rank: 1, rated: false, seasonFrameId: null }), 'none');
  assert.deepEqual(seasonFrameOf('s12-tempest'), { season: 12, tier: 'tempest' });
  assert.equal(seasonFrameOf('s1-golden'), null); assert.equal(seasonFrameOf('x1-gale'), null);
  assert.deepEqual(['s1-fledgling', 's1-apex'].map((x) => seasonFrameOf(x)?.tier), ['fledgling', 'apex']);
  assert.deepEqual([0, 1099, 1100, 1399, 1400, 1600, 2400].map(tierOfRating), ['fledgling', 'fledgling', 'gale', 'tempest', 'skyborn', 'apex', 'apex']);
  assert.equal(seasonFrameName('s2-gale'), 'Season 2 Gale');
});

test('portraits: classes always, allies / pets when owned, Guardians once beaten; roster can add more; unknown ids fall back', () => {
  const base = portraitsUnlocked(ctx());
  assert.deepEqual(base, ['class-breaker', 'class-captain', 'class-seeker', 'class-stormcaller']);
  const c = ctx({ allies: ['crew2'], pets: ['dragon-drake'], metrics: { boss11: 2 } });
  assert.deepEqual(portraitsUnlocked(c).filter((x) => !x.startsWith('class-')), ['ally-crew2', 'pet-dragon-drake', 'boss-12']);
  assert.equal(portraitById('boss-12')?.sprite, 'guardian-12');
  assert.equal(portraitById('boss-12')?.name, 'The Last Light');
  registerPortraits('pet', [{ id: 'storm-owl', name: 'Storm Owl', sprite: null }, { id: 'Bad Id', name: 'x' }]);
  assert.equal(portraitById('pet-storm-owl')?.sprite, 'storm-owl');
  assert.equal(portraitById('pet-bad id'), null);
  assert.ok(portraitsUnlocked(ctx({ pets: ['storm-owl'] })).includes('pet-storm-owl'));
  for (const p of portraitList()) assert.match(p.id, IDENT_RE.portraitId, p.id);
  assert.equal(portraitSprite('class-seeker'), 'climber-seeker');
  assert.equal(portraitSprite('ally-newcomer'), 'newcomer', 'a roster id we do not list yet still tries its sprite');
  assert.equal(portraitSprite(null, 'captain'), 'climber-captain');
  assert.equal(portraitSprite('nonsense-id', null), null);
});

test('name colours: trophy score, PvP season tiers (a higher tier counts for a lower colour), all 12 Guardians', () => {
  for (const x of NAME_COLOR_DEFS) assert.match(x.id, IDENT_RE.nameColorId);
  assert.deepEqual(colorsUnlocked(ctx()), []);
  assert.deepEqual(colorsUnlocked(ctx({ pvp: { peak: 1450, bestStreak: 0, awards: [{ season: 2, tier: 'skyborn', place: null, peak: 1450 }] } })), ['gale', 'tempest', 'skyborn']);
  assert.deepEqual(colorsUnlocked(ctx({ pvp: { peak: 1000, bestStreak: 0, awards: [{ season: 2, tier: 'fledgling', place: null, peak: 1000 }] } })), [], 'Fledgling has a frame, no colour');
  const all = ctx({ metrics: Object.fromEntries(GUARDIAN_TROPHY_NAMES.map((_, i) => [`boss${i}`, 1])) });
  assert.ok(colorsUnlocked(all).includes('starlit'));
  assert.equal(nameColorOf({ portraitId: null, titleId: null, nameColorId: 'ember', seasonFrameId: null }), '#ff9b5c');
  assert.equal(nameColorOf({ portraitId: null, titleId: null, nameColorId: 'unknown', seasonFrameId: null }), null);
});

test('cleanIdent: keeps valid ids, drops anything malformed, null when nothing is set', () => {
  assert.equal(cleanIdent(null), null); assert.equal(cleanIdent('x'), null);
  assert.equal(cleanIdent({ portraitId: null, titleId: '', nameColorId: 5 }), null);
  assert.deepEqual(cleanIdent({ portraitId: 'boss-3', titleId: '<img>', nameColorId: 'sky', seasonFrameId: 's1-gale', extra: 1 }), { portraitId: 'boss-3', titleId: null, nameColorId: 'sky', seasonFrameId: 's1-gale' });
  assert.deepEqual(titleOf({ portraitId: null, titleId: 'bane-1', nameColorId: null, seasonFrameId: null }), { name: 'Bane of the Mossback Warden', tier: 0 });
  assert.equal(titleOf({ portraitId: null, titleId: 'from-a-newer-client', nameColorId: null, seasonFrameId: null }), null);
});

test('the host agrees: serve.mjs IDENT_RE patterns and pvp.mjs season tiers match the client', () => {
  const src = readFileSync(new URL('../../../tools/serve/serve.mjs', import.meta.url), 'utf8');
  for (const [k, re] of Object.entries(IDENT_RE)) assert.ok(src.includes(`${k}: ${re}`), `serve.mjs IDENT_RE.${k} = ${re}`);
  assert.deepEqual(PVP.SEASON.tiers.map((t: { id: string; min: number }) => [t.id, t.min]), PVP_SEASON_TIERS.map((t) => [t.id, t.min]));
  assert.equal(PVP.seasonTier(1260), 'tempest');
});

test('chat messages keep the sender identity (cleaned): a bad id never reaches a class name or a URL', async () => {
  const { mergeMsgs } = await import('../../src/app/chat-client');
  const out = mergeMsgs([], [
    { id: 1, at: 1, player: 'joe', text: 'hi', ident: { portraitId: 'boss-12', titleId: 'bane-12', nameColorId: 'aurora', seasonFrameId: 's1-gale' } },
    { id: 2, at: 2, player: 'amy', text: 'yo', ident: { portraitId: 'x" onerror="1', titleId: null } },
    { id: 3, at: 3, player: 'zed', text: 'z' },
  ]);
  assert.deepEqual(out[0].ident, { portraitId: 'boss-12', titleId: 'bane-12', nameColorId: 'aurora', seasonFrameId: 's1-gale' });
  assert.equal(out[1].ident, null);
  assert.equal(out[2].ident, null);
});

test('QA R3-4: a roster ally replaces its v0.2 crew twin in the portrait list; the old equipped id still draws', () => {
  registerPortraits('ally', [{ id: 'wren', name: 'Wren Skyarrow', sprite: 'ally-wren' }]);
  assert.deepEqual(portraitList().filter((p) => p.name === 'Wren Skyarrow').map((p) => p.id), ['ally-wren']);
  assert.equal(portraitSprite('ally-crew2'), 'crew2');
});

test('QA N16: only a BOSS floor kill feeds keeperKill (the Guardian titles); a MINI-BOSS still counts guardianKill and drops', () => {
  const g = newGearState(1);
  const ctx0 = { bestFloor: 5 } as Parameters<typeof feed>[2];
  feed(g, { t: 'guardianKill', floor: 5 }, ctx0, () => 0.5);
  assert.equal(g.metrics.keeperKill ?? 0, 0);
  assert.equal(g.metrics.guardianKill, 1);
  feed(g, { t: 'guardianKill', floor: 10 }, ctx0, () => 0.5);
  assert.equal(g.metrics.keeperKill, 1);
});
