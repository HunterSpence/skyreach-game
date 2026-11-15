// Sky Duels host module (design: docs/design/2026-11-14-sky-duels.md). serve.mjs delegates every /__pvp* request here:
//   export async function handle(req, res, ctx)  ctx = { player, displayName, clanId, clanRole(p), displayNameOf(p), readJson, send, now,
//                                                        playerByName?(name) }
// Identity is ctx.player (the signed slug), never the body. Non-GET bodies already passed serve.mjs's JSON-only + same-origin check.
// Errors are {error: <code>}. All times are server epoch ms (ctx.now()).
//   GET  /__pvp                           -> sync view {now, me, incoming, outgoing, duel, settlements, notices}
//   POST /__pvp/sync {stats?, holds?, ghostWagers?} -> the same (the badge poll posts the snapshot the ghost and the stake rules use)
//   GET  /__pvp/players[?name=]           -> {players:[card], recent:[card]} (top 50 by rating; ?name= one card or 404)
//   POST /__pvp/challenge {to, mode, stake, async?} -> 201 {challenge}   (online target: live, 10 min; offline: async, 24 h)
//   POST /__pvp/ghost {to, mode, stake}   -> 201 {duel} (target offline; a wager needs their ghost-wager opt-in)
//   POST /__pvp/respond {id, action: accept|decline|counter|cancel, stake?, holds?} -> {duel} | {ok} | {challenge}
//   GET  /__pvp/duel/:id                  -> {now, duel} with both strike schedules
//   POST /__pvp/duel/:id/join             -> {now, duel} (the challenger's half of the live handshake)
//   POST /__pvp/duel/:id/act {seq, dealt, taps?, ability?, guards?:[{n,tier}], emote?, since?} -> {now, duel}
//   POST /__pvp/duel/:id/result {myHp, theirHp, dealt, taken, ms} -> {now, duel} (ghost duels: the challenger's client reports)
//   POST /__pvp/ack {ids?:[settlement id], seen?:[duel id]} -> {ok, unpaid}
//   GET  /__pvp/trial                     -> {day, trial, me, board};  POST /__pvp/trial {score, dealt, ms, ko, inputs} -> {rank, board}
//   GET  /__pvp/trial/ghost?rank=1        -> {name, classId, score, inputs}
// Identity (slice-identity): cards and duel sides carry `ident` (ctx.identityOf(slug): {portraitId, titleId, nameColorId, seasonFrameId} | null)
//   and `rank` (place among rated players by rating, 1-based; null until a first duel). Sync `me` adds {rank, peak, streak, bestStreak, awards,
//   season: {n, startsAt, endsAt, peak, games, tier}}.
// Seasons: SEASON.ms (4 weeks) from SEASON.epoch. At the first request after a season ends (lazy): every player who duelled in it keeps an award
//   {season, tier (highest SEASON.tiers min the season peak reached, or null), place (1-3 by rating, when 2+ duelled), peak}; then every
//   rating soft-resets halfway to 1000 (new = 1000 + 0.5 x (old - 1000)). Tier ladder: Fledgling (any duel) < Gale 1100 < Tempest 1250 < Skyborn 1400 < Apex 1600. Awards are kept forever (newest first, at most AWARDS_MAX); a tier award is the frame `s<season>-<tier>`.
//   Exports for serve.mjs: ratings() -> {slug: rating} (rated players) and seasonFrames(slug) -> frame ids the player owns.
// Files (atomic writes, a corrupt file is moved aside): pvp.json and duel-ratings.json in SKYREACH_PVP_DIR, else beside the saves dir.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// ---------- the duel rules (app/pvp-client.ts mirrors these; tests/unit/pvp-client.test.ts asserts they agree) ----------
export const DUEL = {
  ms: 60_000, countdownMs: 3500, hp: 2200, crewDps: 5, tap: 1.4, comboMax: 2.5, comboTaps: 15, comboHoldMs: 1000, comboFadeMs: 500,
  tapsPerSec: 12, tapGapMs: 84, odMult: 1.5, odMs: 6000, odCdMs: 24_000, skyfall: 90, sfCdMs: 20_000,
  strikeBase: 46, strikeEveryMs: 2300, strikeJitterMs: 400, firstHitMs: 2400, doubleGapMs: 260, feintMs: 450, stallMs: 90,
  counter: 30, counterTaps: 3, offBalanceMs: 1200, stunMs: 1200, earlyMs: 450, goodTaken: 0.4, chargeGoodTaken: 0.7,
  reportGraceMs: 1500, graceMs: 10_000, joinMs: 30_000, bankS: 5, ghostAbandonMs: 30_000,
};
export const KINDS = { strike: { mult: 1, dot: 0 }, volley: { mult: 1.05, dot: 0 }, slam: { mult: 1.6, dot: 0 }, venom: { mult: 0.4, dot: 0.8 }, stun: { mult: 0.7, dot: 0 }, charge: { mult: 1.5, dot: 0 } };
export const TIERS = { easy: { tele: [950, 1100], good: 200, perfect: 90, w: 35 }, normal: { tele: [700, 850], good: 150, perfect: 70, w: 45 }, hard: { tele: [400, 550], good: 110, perfect: 55, w: 20 } };
export const CLASS_KINDS = { breaker: ['strike', 'slam'], captain: ['charge', 'strike'], seeker: ['volley', 'venom'], stormcaller: ['stun', 'volley'] };
export const CREW_KINDS = { crew1: 'strike', crew2: 'volley', crew3: 'slam', crew4: 'venom', crew5: 'stun' };
// v0.2 allies (core/allies-data.ts ALLY_IDS; the client posts ids only, no levels or tiers). The first five keep their v0.1 crew kind; the other seven are our own pick by weapon.
export const ALLY_KINDS = { brann: 'strike', wren: 'volley', lumen: 'slam', kesh: 'venom', astra: 'stun', marro: 'slam', sela: 'volley', nix: 'venom', hale: 'stun', corin: 'strike', dagny: 'charge', sorrel: 'venom' };
const SQUAD_KINDS = { ...CREW_KINDS, ...ALLY_KINDS }, CREW_MAX = 5;
export const EMOTES = ['gg', 'nice', 'slow', 'wind', 'again', 'oof', 'bring', 'high'];
export const EMOTE_GAP_MS = 3000;
export const ELO_K = 32, ELO_START = 1000;
export const GEM_TYPES = ['ruby', 'sapphire', 'topaz', 'emerald', 'amethyst', 'diamond'];
export const STAKE_KINDS = ['glory', 'gold', 'keys', 'glimmer', 'gem'];
export const STAKE_CAP = { pct: 0.1, keys: 3, gem: 5 };
export const TRIAL = { hp: 3000, auraDps: 6, mult: 1.15, koBonusPerS: 50, keepDays: 7, top: 20, inputsMax: 8192 };
const CLASS_IDS = ['breaker', 'captain', 'seeker', 'stormcaller'];
// the v0.1 dragon stages, then the v0.2 pets (core/pets-data.ts PET_IDS)
const DRAGONS = ['egg', 'hatchling', 'drake', 'skyDragon', 'vesper', 'stormhawk', 'emberfox', 'frostlynx', 'moonowl', 'ironboar', 'whalecalf', 'cliffgoat', 'mistwolf', 'thunderram', 'glasswing'];
const LIVE_TTL = 10 * 60_000, ASYNC_TTL = 24 * 3600_000, ONLINE_MS = 45_000, DECLINE_COOLDOWN = 60_000, CREATE_GAP = 2000;
const OUT_MAX = 5, PLAYERS_MAX = Number(process.env.SKYREACH_PVP_PLAYERS_MAX ?? 500), HISTORY = 20, NOTICES = 20, SETTLE_MAX = 100;
const LOG_MAX = 200, DONE_KEEP_MS = 10 * 60_000, POSTS_PER_S = 20;
/** PvP seasons: our own tier names. A frame per tier reached is kept after the season ends. */
export const SEASON = { epoch: Date.UTC(2026, 10, 9), ms: 28 * 86_400_000, softReset: 0.5,
  tiers: [{ id: 'fledgling', min: 0 }, { id: 'gale', min: 1100 }, { id: 'tempest', min: 1250 }, { id: 'skyborn', min: 1400 }, { id: 'apex', min: 1600 }] };
const AWARDS_MAX = 40, SEASON_HISTORY = 12;
export const seasonOf = (ms) => Math.max(1, Math.floor((ms - SEASON.epoch) / SEASON.ms) + 1);
export const seasonStart = (n) => SEASON.epoch + (n - 1) * SEASON.ms;
/** The highest tier a peak rating reached, or null. */
export const seasonTier = (peak) => SEASON.tiers.reduce((t, x) => (peak >= x.min ? x.id : t), null);
export const frameId = (a) => (a.tier ? `s${a.season}-${a.tier}` : null);

// ---------- pure helpers ----------
export function fnv1a32(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
export function mulberry32(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, max) => (Number.isFinite(v) && v >= 0 ? Math.min(max, v) : 0);
const int = (v, max) => Math.floor(num(Number(v), max));
const r1 = (x) => Math.round(x * 10) / 10;

export const elo = (ra, rb, score) => ra + ELO_K * (score - 1 / (1 + 10 ** ((rb - ra) / 400)));
/** True Power: own dealt damage x clamp((own / their)^0.35, 0.25, 4). Fair Duel: 1. */
export const trueMult = (own, their) => clamp((Math.max(1e-9, own) / Math.max(1e-9, their)) ** 0.35, 0.25, 4);
/** The fastest any honest client can deal damage (taps at the cap with full combo under Overdrive, plus Skyfall on cooldown). */
export const maxDps = (mult) => ((DUEL.crewDps + DUEL.tap * DUEL.comboMax * DUEL.tapsPerSec) * DUEL.odMult + DUEL.skyfall / (DUEL.sfCdMs / 1000)) * mult;
export const bucketCap = (mult) => DUEL.bankS * maxDps(mult) + DUEL.skyfall * mult;
/** Damage share a defender takes from a strike by guard tier. */
export const takenShare = (tier, kind) => (tier === 'perfect' ? 0 : tier === 'good' ? (kind === 'charge' ? DUEL.chargeGoodTaken : DUEL.goodTaken) : 1);
export const strikeTaken = (s, tier) => s.dmg * takenShare(tier, s.kind) + (tier === 'perfect' || tier === 'good' ? 0 : s.dot);

/** The strikes one side throws during a duel: deterministic from the seed. Kinds come from the class (x2 weight) and each crew member. */
export function makeSchedule(seed, stats, mult, ms = DUEL.ms) {
  const r = mulberry32(seed), cls = CLASS_KINDS[stats?.classId] ?? CLASS_KINDS.breaker;
  const pool = [...cls, ...cls, ...(stats?.crew ?? []).map((c) => SQUAD_KINDS[c]).filter(Boolean)];
  const out = [];
  let t = DUEL.firstHitMs, n = 0;
  while (t < ms - 500) {
    const x = r() * 100, tier = x < TIERS.easy.w ? 'easy' : x < TIERS.easy.w + TIERS.normal.w ? 'normal' : 'hard', T = TIERS[tier];
    const tele = Math.round((T.tele[0] + r() * (T.tele[1] - T.tele[0])) / 10) * 10;
    const kind = pool[Math.floor(r() * pool.length)];
    const twist = tier === 'hard' ? ['jitter', 'double', 'feint'][Math.floor(r() * 3)] : null;
    const base = DUEL.strikeBase * mult, k = KINDS[kind];
    const s = { n: n++, kind, tier, teleAt: t - tele, hitAt: t, good: T.good, perfect: T.perfect, dmg: r1(base * k.mult), dot: r1(base * k.dot), twist };
    if (twist === 'feint') { s.fakeAt = t; s.hitAt = t + DUEL.feintMs; }
    if (twist === 'jitter') s.stallAt = s.teleAt + Math.round(tele * 0.5 / 10) * 10;
    if (twist === 'double') { s.dmg = r1(s.dmg * 0.6); s.dot = r1(s.dot * 0.6); }
    out.push(s);
    if (twist === 'double') out.push({ ...s, n: n++, hitAt: s.hitAt + DUEL.doubleGapMs, twist: 'double2' });
    t = out[out.length - 1].hitAt + DUEL.strikeEveryMs + Math.round(((r() * 2 - 1) * DUEL.strikeJitterMs) / 10) * 10;
  }
  return out;
}

const GLORY = Object.freeze({ kind: 'glory', amount: 0 });
export function cleanStake(s) {
  if (!s || typeof s !== 'object' || s.kind === 'glory' || s.kind === undefined) return GLORY;
  if (!STAKE_KINDS.includes(s.kind)) return null;
  const amount = Number(s.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 1e300) return null;
  if (s.kind !== 'gem') return { kind: s.kind, amount };
  if (!GEM_TYPES.includes(s.gem) || (s.tier !== 1 && s.tier !== 2)) return null;
  return { kind: 'gem', amount, gem: s.gem, tier: s.tier };
}
export const sameStake = (a, b) => a.kind === b.kind && (a.kind !== 'gem' || (a.gem === b.gem && a.tier === b.tier));
/** How much of the stake's thing these holdings contain. */
export function holdingOf(h, s) {
  if (!h) return 0;
  if (s.kind === 'gold') return h.gold; if (s.kind === 'keys') return h.keys; if (s.kind === 'glimmer') return h.glimmer;
  if (s.kind === 'gem') return h.gems?.[s.gem]?.[s.tier - 1] ?? 0;
  return Infinity;
}
/** What one player can put up under the caps (10% of their gold/glimmer, <= 3 keys, <= 5 tier-1/2 gems). The duel's cap = min of both. */
export function coverOf(h) {
  if (!h) return { gold: 0, glimmer: 0, keys: 0, gems: {} };
  const gems = {};
  for (const g of GEM_TYPES) gems[g] = [0, 1].map((i) => Math.min(STAKE_CAP.gem, h.gems?.[g]?.[i] ?? 0));
  return { gold: Math.floor(h.gold * STAKE_CAP.pct), glimmer: Math.floor(h.glimmer * STAKE_CAP.pct), keys: Math.min(STAKE_CAP.keys, h.keys), gems };
}
export function stakeCap(s, ha, hb) {
  if (s.kind === 'glory') return Infinity;
  const one = (h) => { const c = coverOf(h); return s.kind === 'gem' ? c.gems[s.gem][s.tier - 1] : c[s.kind]; };
  return Math.min(one(ha), one(hb));
}
export function cleanStats(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    classId: CLASS_IDS.includes(s.classId) ? s.classId : 'breaker',
    crew: Array.isArray(s.crew) ? [...new Set(s.crew.filter((c) => typeof c === 'string' && Object.hasOwn(SQUAD_KINDS, c)))].slice(0, CREW_MAX) : [],
    abilities: Array.isArray(s.abilities) ? [...new Set(s.abilities.filter((a) => a === 'overdrive' || a === 'skyfall'))] : [],
    power: num(Number(s.power), 1e300) || 1, bestFloor: int(s.bestFloor, 1e7), dragon: DRAGONS.includes(s.dragon) ? s.dragon : null,
  };
}
export function cleanHolds(h) {
  if (!h || typeof h !== 'object') return null;
  const gems = {};
  for (const g of GEM_TYPES) gems[g] = [int(h.gems?.[g]?.[0], 1e9), int(h.gems?.[g]?.[1], 1e9)];
  return { gold: num(Number(h.gold), 1e300), keys: int(h.keys, 1e9), glimmer: int(h.glimmer, 1e15), gems };
}
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
export function trialOf(day) {
  const seed = fnv1a32(`trial:${day}`);
  const warden = { name: 'Trial Warden', classId: CLASS_IDS[seed % 4], crew: ['crew1', 'crew2', 'crew3', 'crew4', 'crew5'].slice(0, 2 + (seed % 4)), power: 1, abilities: [], bestFloor: 0, dragon: null };
  return { day, seed, hp: TRIAL.hp, auraDps: TRIAL.auraDps, warden, sched: makeSchedule(seed, warden, TRIAL.mult) };
}
/** The best score a trial run can honestly post: every second at max DPS, a counter on every strike, the full KO bonus. */
export const trialMaxScore = (t) => Math.ceil(maxDps(1) * DUEL.ms / 1000 + DUEL.counter * t.sched.length + TRIAL.koBonusPerS * DUEL.ms / 1000);

// ---------- the module instance ----------
export function createPvp(opts = {}) {
  const dir = opts.dir ?? process.env.SKYREACH_PVP_DIR ?? resolve(process.env.SKYREACH_SAVES_DIR || 'C:/Users/Hunter/games/skyreach-host/saves', '..');
  const FILE = join(dir, 'pvp.json'), RATINGS = join(dir, 'duel-ratings.json');
  const log = opts.log ?? ((...a) => console.error(new Date().toISOString(), 'pvp:', ...a));
  try { mkdirSync(dir, { recursive: true }); } catch {}
  let S = load();
  let timer = null, nowMs = 0;
  // In memory only (rate limits): a restart forgets them, which is fine.
  const lastCreate = new Map(), declines = new Map(), posts = new Map();

  function load() {
    const empty = { v: 1, next: 1, players: {}, challenges: {}, duels: {}, settlements: {}, trials: {}, season: 0, seasons: [] };
    let raw;
    try { raw = readFileSync(FILE, 'utf8'); } catch { return empty; }
    try {
      const j = JSON.parse(raw);
      if (j && j.v === 1 && typeof j.players === 'object') {
        const o = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
        return { v: 1, next: Number.isInteger(j.next) ? j.next : 1, players: o(j.players), challenges: o(j.challenges), duels: o(j.duels), settlements: o(j.settlements), trials: o(j.trials),
          season: Number.isInteger(j.season) ? j.season : 0, seasons: Array.isArray(j.seasons) ? j.seasons.slice(0, SEASON_HISTORY) : [] };
      }
    } catch {}
    try { renameSync(FILE, `${FILE}.corrupt-${Date.now()}`); } catch {}
    log('unreadable', FILE, '(moved aside)');
    return empty;
  }
  function writeAtomic(file, obj) {
    const tmp = `${file}.${process.pid}.tmp`;
    try { writeFileSync(tmp, JSON.stringify(obj)); renameSync(tmp, file); return true; } catch (e) { log('write failed', file, e?.message); return false; }
  }
  /** Money and results are written at once; HP mid-duel is batched (a crash costs at most a second of it). */
  function commit() { if (timer) { clearTimeout(timer); timer = null; } writeAtomic(FILE, S); }
  function dirty() { if (!timer) { timer = setTimeout(() => { timer = null; writeAtomic(FILE, S); }, 1000); timer.unref?.(); } }
  function writeRatings() {
    const out = {};
    for (const [slug, p] of Object.entries(S.players)) if (p.w + p.l + p.d > 0) out[slug] = { rating: Math.round(p.rating), wins: p.w, losses: p.l, draws: p.d, reached: p.reached };
    writeAtomic(RATINGS, out);
  }

  // ---------- players ----------
  const online = (p) => !!p && nowMs - p.seen < ONLINE_MS;
  const nameOf = (ctx, slug) => { try { return ctx.displayNameOf?.(slug) || S.players[slug]?.name || slug; } catch { return S.players[slug]?.name || slug; } };
  function busy(slug) {
    return Object.values(S.challenges).some((c) => c.from === slug || c.to === slug) || Object.values(S.duels).some((d) => d.status !== 'done' && d.status !== 'void' && (d.sides.a.slug === slug || d.sides.b.slug === slug))
      || (S.settlements[slug]?.length ?? 0) > 0;
  }
  function touch(ctx) {
    let p = S.players[ctx.player];
    if (!p) {
      const ids = Object.keys(S.players);
      if (ids.length >= PLAYERS_MAX) {
        const evict = ids.filter((s) => !busy(s)).sort((x, y) => S.players[x].seen - S.players[y].seen)[0];
        if (!evict) return null;
        delete S.players[evict];
        rankCache = null;
      }
      p = S.players[ctx.player] = { name: ctx.displayName, seen: nowMs, stats: null, holds: null, ghostWagers: false, rating: ELO_START, w: 0, l: 0, d: 0, reached: 0, recent: [], history: [], notices: [] };
    }
    norm(p);
    p.name = ctx.displayName || p.name;
    p.seen = nowMs;
    return p;
  }
  /** Fields added by slice-identity; a player record from an older pvp.json gets them on first touch. */
  function norm(p) {
    if (!Number.isFinite(p.peak)) p.peak = Math.max(ELO_START, p.rating);
    if (!Number.isFinite(p.sPeak)) p.sPeak = p.rating;
    if (!Number.isInteger(p.sGames)) p.sGames = 0;
    if (!Number.isInteger(p.streak)) p.streak = 0;
    if (!Number.isInteger(p.bestStreak)) p.bestStreak = 0;
    if (!Array.isArray(p.awards)) p.awards = [];
    return p;
  }
  // ---------- seasons (lazy: the first request after a season's end closes it) ----------
  function rollover() {
    const cur = seasonOf(nowMs);
    if (!S.season) { S.season = cur; dirty(); return; } // a pvp.json from before seasons: start counting now, no awards yet
    if (S.season >= cur) return;
    while (S.season < cur) {
      const n = S.season, ps = Object.entries(S.players).map(([slug, p]) => [slug, norm(p)]);
      const ran = ps.filter(([, p]) => p.sGames > 0).sort(([xs, x], [ys, y]) => y.rating - x.rating || x.reached - y.reached || (xs < ys ? -1 : 1));
      ran.forEach(([, p], i) => {
        const a = { season: n, tier: seasonTier(Math.round(p.sPeak)), place: ran.length >= 2 && i < 3 ? i + 1 : null, peak: Math.round(p.sPeak) };
        p.awards = [a, ...p.awards].slice(0, AWARDS_MAX);
      });
      S.seasons = [{ season: n, endedAt: seasonStart(n + 1), top: ran.slice(0, 3).map(([s, p]) => ({ slug: s, name: p.name, rating: Math.round(p.rating), tier: seasonTier(Math.round(p.sPeak)) })) }, ...S.seasons].slice(0, SEASON_HISTORY);
      for (const [, p] of ps) { p.rating = ELO_START + (p.rating - ELO_START) * SEASON.softReset; p.sPeak = p.rating; p.sGames = 0; }
      S.season = n + 1;
    }
    rankCache = null;
    commit();
    writeRatings();
  }
  const rated = (p) => p.w + p.l + p.d > 0;
  /** slug -> place among rated players (rating desc, then who got there first). Rebuilt when a duel finishes or a season rolls. */
  let rankCache = null;
  function rankOf(slug) {
    if (!rankCache) {
      rankCache = new Map(Object.entries(S.players).filter(([, p]) => rated(p)).sort(([xs, x], [ys, y]) => y.rating - x.rating || x.reached - y.reached || (xs < ys ? -1 : 1)).map(([s], i) => [s, i + 1]));
    }
    return rankCache.get(slug) ?? null;
  }
  let identityOf = () => null; // set per request from ctx.identityOf (serve.mjs): the same lookup for every caller
  const identOf = (slug) => { try { return identityOf(slug) ?? null; } catch { return null; } };
  function slugByName(ctx, name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    try { const s = ctx.playerByName?.(name); if (s) return s; } catch {}
    const n = name.trim().toLowerCase();
    return Object.keys(S.players).find((s) => S.players[s].name.toLowerCase() === n) ?? null;
  }
  const card = (ctx, slug) => {
    const p = S.players[slug];
    return { name: nameOf(ctx, slug), classId: p.stats?.classId ?? null, rating: Math.round(p.rating), w: p.w, l: p.l, d: p.d, bestFloor: p.stats?.bestFloor ?? 0,
      online: online(p), ghostWagers: !!p.ghostWagers, hasGhost: !!p.stats, cover: coverOf(p.holds), power: p.stats?.power ?? 1,
      ident: identOf(slug), rank: rankOf(slug), peak: Math.round(norm(p).peak), streak: p.streak, crew: Array.isArray(p.stats?.crew) ? p.stats.crew : [] };
  };
  const unpaid = (slug) => (S.settlements[slug] ?? []).some((s) => s.delta < 0);
  /** Stakes already promised: my pending outgoing challenges and my unfinished duels. */
  function committed(slug, stake, exceptId) {
    let n = 0;
    for (const c of Object.values(S.challenges)) if (c.id !== exceptId && c.from === slug && sameStake(c.stake, stake)) n += c.stake.amount;
    for (const d of Object.values(S.duels)) if ((d.status === 'waiting' || d.status === 'live') && (d.sides.a.slug === slug || d.sides.b.slug === slug) && sameStake(d.stake, stake)) n += d.stake.amount;
    return n;
  }
  function stakeProblem(stake, aSlug, bSlug, aHolds, bHolds, exceptId) {
    if (stake.kind === 'glory') return null;
    if (unpaid(aSlug) || unpaid(bSlug)) return 'unpaid';
    if (stake.amount > stakeCap(stake, aHolds, bHolds)) return 'stake_cap';
    if (holdingOf(aHolds, stake) < committed(aSlug, stake, exceptId) + stake.amount) return 'stake_gone';
    if (holdingOf(bHolds, stake) < committed(bSlug, stake, exceptId) + stake.amount) return 'stake_gone';
    return null;
  }
  const inDuel = (slug) => Object.values(S.duels).some((d) => (d.status === 'waiting' || d.status === 'live') && (d.sides.a.slug === slug || d.sides.b.slug === slug));

  // ---------- duels ----------
  function newDuel(kind, mode, stake, aSlug, bSlug, ghost, accepter) {
    const id = `d${S.next++}`, pa = S.players[aSlug], pb = S.players[bSlug];
    const sa = pa.stats ?? cleanStats({}), sb = pb.stats ?? cleanStats({});
    const ma = mode === 'true' ? trueMult(sa.power, sb.power) : 1, mb = mode === 'true' ? trueMult(sb.power, sa.power) : 1;
    const seed = fnv1a32(`${id}:${nowMs}:${aSlug}:${bSlug}`);
    const side = (slug, p, stats, mult) => ({ slug, name: p.name, stats, mult, hp: DUEL.hp, maxHp: DUEL.hp, dealt: 0, clipped: 0, seq: 0, lastSeen: nowMs, budget: DUEL.skyfall * mult /* one Skyfall is ready at the bell */, bucketAt: 0, guards: {}, applied: 0, taken: 0, emoteAt: -1e9, joined: false });
    const d = { id, kind, mode, stake, ghost, seed, status: kind === 'ghost' ? 'live' : 'waiting', createdAt: nowMs, joinBy: nowMs + DUEL.joinMs, startAt: 0, endAt: 0,
      sides: { a: side(aSlug, pa, sa, ma), b: side(bSlug, pb, sb, mb) }, sched: { a: makeSchedule(seed ^ 0x0a0a, sa, ma), b: makeSchedule(seed ^ 0x0b0b, sb, mb) }, log: [], logNext: 1, result: null, doneAt: 0 };
    if (kind === 'ghost') start(d); else d.sides[accepter].joined = true;
    S.duels[id] = d;
    return d;
  }
  function start(d) { d.status = 'live'; d.startAt = nowMs + DUEL.countdownMs; d.endAt = d.startAt + DUEL.ms; d.sides.a.lastSeen = d.sides.b.lastSeen = d.startAt; }
  const keyOf = (d, slug) => (d.sides.a.slug === slug ? 'a' : d.sides.b.slug === slug ? 'b' : null);
  const other = (k) => (k === 'a' ? 'b' : 'a');
  function pushLog(d, ev) { d.log.push({ e: d.logNext++, ...ev }); if (d.log.length > LOG_MAX) d.log.splice(0, d.log.length - LOG_MAX); }
  /** Applies the strikes due against side k: a reported guard tier once the strike is near, else full damage after the report grace. */
  function applyStrikes(d, k, e) {
    const s = d.sides[k], sched = d.sched[other(k)];
    while (s.applied < sched.length && d.status === 'live') {
      const st = sched[s.applied], tier = s.guards[st.n];
      if (!(tier && e >= st.hitAt - 200) && e < st.hitAt + DUEL.reportGraceMs) break;
      const taken = strikeTaken(st, tier ?? 'none');
      s.hp = Math.max(0, r1(s.hp - taken)); s.taken += taken; s.applied++;
      pushLog(d, { at: nowMs, side: other(k), k: 'strike', n: st.n, tier: tier ?? 'none', amount: taken });
    }
  }
  function refill(s, e) { const t = clamp(e, 0, DUEL.ms); if (t > s.bucketAt) { s.budget = Math.min(bucketCap(s.mult), s.budget + maxDps(s.mult) * (t - s.bucketAt) / 1000); s.bucketAt = t; } }
  function settle(d) {
    if (d.settled) return; // idempotent: one settle record set per duel
    d.settled = true;
    const st = d.stake, A = d.sides.a, B = d.sides.b, w = d.result.winner;
    const add = (slug, rec) => { const l = (S.settlements[slug] ??= []); if (!l.some((x) => x.id === rec.id)) l.push(rec); if (l.length > SETTLE_MAX) { log('settlement list full, dropping oldest for', slug); l.splice(0, l.length - SETTLE_MAX); } };
    if (st.kind === 'glory') return;
    const base = { duelId: d.id, stake: st, at: nowMs };
    if (!w) { for (const [me, them] of [[A, B], [B, A]]) add(me.slug, { ...base, id: `${d.id}:R`, outcome: d.status === 'void' ? 'void' : 'draw', delta: 0, opponent: them.name }); return; }
    const W = d.sides[w], L = d.sides[other(w)];
    add(W.slug, { ...base, id: `${d.id}:W`, outcome: 'win', delta: st.amount, opponent: L.name });
    add(L.slug, { ...base, id: `${d.id}:L`, outcome: 'loss', delta: -st.amount, opponent: W.name });
  }
  function finish(d, winner, reason) {
    if (d.status === 'done' || d.status === 'void') return;
    const A = d.sides.a, B = d.sides.b, pa = S.players[A.slug], pb = S.players[B.slug];
    const pct = { a: A.hp / A.maxHp, b: B.hp / B.maxHp };
    if (winner === undefined) winner = Math.abs(pct.a - pct.b) <= 0.005 ? null : pct.a > pct.b ? 'a' : 'b';
    d.status = reason === 'void' ? 'void' : 'done';
    d.doneAt = nowMs;
    const rating = { a: 0, b: 0 };
    if (d.status === 'done' && pa && pb) {
      const sa = winner === 'a' ? 1 : winner === 'b' ? 0 : 0.5, ra = pa.rating, rb = pb.rating;
      pa.rating = elo(ra, rb, sa); pb.rating = elo(rb, ra, 1 - sa);
      rating.a = Math.round(pa.rating) - Math.round(ra); rating.b = Math.round(pb.rating) - Math.round(rb);
      for (const [p, k] of [[pa, 'a'], [pb, 'b']]) {
        norm(p);
        if (winner === k) { p.w++; p.streak++; } else { if (winner) p.l++; else p.d++; p.streak = 0; }
        p.reached = nowMs; p.sGames++; p.bestStreak = Math.max(p.bestStreak, p.streak);
        p.peak = Math.max(p.peak, p.rating); p.sPeak = Math.max(p.sPeak, p.rating);
      }
      rankCache = null;
    }
    d.result = { winner, reason, hpPct: { a: r1(pct.a * 100), b: r1(pct.b * 100) }, rating };
    for (const k of ['a', 'b']) {
      const p = S.players[d.sides[k].slug], them = d.sides[other(k)];
      if (!p) continue;
      const outcome = d.status === 'void' ? 'void' : winner === k ? 'win' : winner ? 'loss' : 'draw';
      const entry = { duelId: d.id, at: nowMs, vs: them.name, kind: d.kind, mode: d.mode, stake: d.stake, outcome, reason, ratingDelta: rating[k], ghost: d.ghost === other(k) };
      p.history.unshift(entry); p.history.length = Math.min(p.history.length, HISTORY);
      if (d.ghost === k) { p.notices.unshift(entry); p.notices.length = Math.min(p.notices.length, NOTICES); } // the offline side hears about it
      p.recent = [them.slug, ...p.recent.filter((s) => s !== them.slug)].slice(0, 10);
    }
    settle(d);
    commit();
    if (d.status === 'done') writeRatings();
  }
  /** Lazy clock: expiries, strikes due, KOs, time-outs and disconnects, run on every request. Cost O(open duels + challenges). */
  function sweep() {
    for (const c of Object.values(S.challenges)) if (nowMs >= c.expiresAt) { delete S.challenges[c.id]; dirty(); }
    for (const [k, t] of declines) if (nowMs - t > DECLINE_COOLDOWN) declines.delete(k);
    for (const [k, t] of lastCreate) if (nowMs - t > CREATE_GAP) lastCreate.delete(k);
    for (const [k, v] of posts) if (nowMs - v.at > 2000) posts.delete(k);
    for (const d of Object.values(S.duels)) {
      if (d.status === 'done' || d.status === 'void') { if (nowMs - d.doneAt > DONE_KEEP_MS) delete S.duels[d.id]; continue; }
      if (d.status === 'waiting') { if (nowMs >= d.joinBy) finish(d, null, 'void'); continue; }
      if (d.kind === 'ghost') { if (nowMs >= d.endAt + DUEL.ghostAbandonMs) finish(d, d.ghost, 'abandon'); continue; }
      tickLive(d);
    }
  }
  function tickLive(d) {
    if (d.status !== 'live') return;
    const e = nowMs - d.startAt;
    applyStrikes(d, 'a', e); applyStrikes(d, 'b', e);
    if (ko(d)) return;
    if (e > 0) {
      // Silence is measured up to the end of the clock: a sweep that runs long after both left at the bell still judges by time.
      const cut = Math.min(nowMs, d.endAt + DUEL.reportGraceMs), gone = (s) => cut - Math.max(s.lastSeen, d.startAt) > DUEL.graceMs;
      const ga = gone(d.sides.a), gb = gone(d.sides.b);
      if (ga && gb) return finish(d, null, 'void');
      if (ga || gb) return finish(d, ga ? 'b' : 'a', 'forfeit');
    }
    if (e >= DUEL.ms + DUEL.reportGraceMs) finish(d, undefined, 'time');
  }
  function ko(d) {
    const a0 = d.sides.a.hp <= 0, b0 = d.sides.b.hp <= 0;
    if (!a0 && !b0) return false;
    finish(d, a0 && b0 ? null : a0 ? 'b' : 'a', 'ko');
    return true;
  }
  function duelView(d, k, since = 0, full = false) {
    const me = d.sides[k], them = d.sides[other(k)];
    const side = (s) => ({ name: s.name, classId: s.stats.classId, crew: s.stats.crew, abilities: s.stats.abilities, dragon: s.stats.dragon, hp: s.hp, maxHp: s.maxHp, applied: s.applied, mult: r1(s.mult * 100) / 100,
      ident: identOf(s.slug), rank: rankOf(s.slug) });
    const v = { id: d.id, kind: d.kind, mode: d.mode, stake: d.stake, status: d.status, startAt: d.startAt, endAt: d.endAt, joinBy: d.joinBy, seed: d.seed,
      me: { ...side(me), key: k, ackSeq: me.seq, clipped: r1(me.clipped) }, them: { ...side(them), ghost: d.ghost === other(k), power: them.stats.power },
      events: d.log.filter((x) => x.e > since && (x.side !== k || x.k === 'strike')), cursor: d.logNext - 1,
      result: d.result && { ...d.result, winner: d.result.winner === null ? null : d.result.winner === k ? 'me' : 'them', rating: { me: d.result.rating[k], them: d.result.rating[other(k)] }, hpPct: { me: d.result.hpPct[k], them: d.result.hpPct[other(k)] } } };
    if (full) v.sched = { mine: d.sched[k], theirs: d.sched[other(k)] };
    return v;
  }
  const chView = (ctx, c, slug) => ({ id: c.id, from: nameOf(ctx, c.from), to: nameOf(ctx, c.to), mine: c.from === slug, mode: c.mode, stake: c.stake, kind: c.kind, status: c.status,
    awaiting: c.awaiting === slug ? 'me' : 'them', at: c.at, expiresAt: c.expiresAt, counterBy: c.counterBy ? nameOf(ctx, c.counterBy) : null, vs: card(ctx, c.from === slug ? c.to : c.from) });

  // ---------- routes ----------
  const fail = (ctx, code, error, extra = {}) => ctx.send(code, { error, ...extra });
  function syncView(ctx, slug) {
    const p = S.players[slug];
    const esc = [];
    for (const d of Object.values(S.duels)) if ((d.status === 'waiting' || d.status === 'live') && keyOf(d, slug) && d.stake.kind !== 'glory') esc.push(d.stake);
    for (const c of Object.values(S.challenges)) if (c.from === slug && c.stake.kind !== 'glory') esc.push(c.stake);
    const open = Object.values(S.duels).find((d) => (d.status === 'waiting' || d.status === 'live') && keyOf(d, slug));
    const chs = Object.values(S.challenges).filter((c) => c.from === slug || c.to === slug).sort((x, y) => y.at - x.at);
    return {
      now: nowMs,
      me: { name: p.name, rating: Math.round(p.rating), w: p.w, l: p.l, d: p.d, unpaid: unpaid(slug), ghostWagers: !!p.ghostWagers, escrow: esc, hasSnapshot: !!p.stats,
        rank: rankOf(slug), peak: Math.round(p.peak), streak: p.streak, bestStreak: p.bestStreak, awards: p.awards,
        season: { n: S.season, startsAt: seasonStart(S.season), endsAt: seasonStart(S.season + 1), peak: Math.round(p.sPeak), games: p.sGames, tier: p.sGames ? seasonTier(Math.round(p.sPeak)) : null } },
      incoming: chs.filter((c) => c.awaiting === slug).map((c) => chView(ctx, c, slug)), outgoing: chs.filter((c) => c.awaiting !== slug).map((c) => chView(ctx, c, slug)),
      duel: open ? { id: open.id, status: open.status, kind: open.kind, vs: open.sides[other(keyOf(open, slug))].name, joined: open.sides[keyOf(open, slug)].joined, stake: open.stake, mode: open.mode } : null,
      settlements: S.settlements[slug] ?? [], notices: p.notices, history: p.history,
    };
  }

  async function handle(req, res, ctx) {
    nowMs = ctx.now();
    const url = new URL(req.url || '/', 'http://x');
    const parts = url.pathname.split('/').filter(Boolean); // ['__pvp', ...]
    const route = parts.slice(1).join('/');
    const me = ctx.player;
    if (typeof ctx.identityOf === 'function') identityOf = ctx.identityOf;
    rollover();
    sweep();
    const p = touch(ctx);
    if (!p) return fail(ctx, 503, 'full');
    const body = async (max = 4096) => (req.method === 'GET' ? {} : await ctx.readJson(max));

    if (route === '' || route === 'sync') {
      if (route === 'sync') {
        if (req.method !== 'POST') return fail(ctx, 405, 'method');
        const b = await body(); if (!b) return;
        const st = cleanStats(b.stats), h = cleanHolds(b.holds);
        if (st) p.stats = st;
        if (h) p.holds = h;
        if (typeof b.ghostWagers === 'boolean') p.ghostWagers = b.ghostWagers;
        dirty();
      }
      return ctx.send(200, syncView(ctx, me));
    }
    if (route === 'players' && req.method === 'GET') {
      const name = url.searchParams.get('name');
      if (name) { const s = slugByName(ctx, name); return s && S.players[s] && s !== me ? ctx.send(200, { player: card(ctx, s) }) : fail(ctx, 404, 'not_found'); }
      const all = Object.keys(S.players).filter((s) => s !== me && S.players[s].stats).sort((x, y) => S.players[y].rating - S.players[x].rating || S.players[y].seen - S.players[x].seen);
      return ctx.send(200, { players: all.slice(0, 50).map((s) => card(ctx, s)), recent: p.recent.filter((s) => S.players[s]).map((s) => card(ctx, s)) });
    }
    if (route === 'challenge' || route === 'ghost') {
      if (req.method !== 'POST') return fail(ctx, 405, 'method');
      const b = await body(); if (!b) return;
      const to = slugByName(ctx, b.to), t = to && S.players[to];
      if (!t || to === me) return fail(ctx, 404, 'not_found');
      const mode = b.mode === 'true' ? 'true' : 'fair', stake = cleanStake(b.stake);
      if (!stake) return fail(ctx, 400, 'stake');
      if (!p.stats) return fail(ctx, 409, 'no_snapshot');
      const wait = CREATE_GAP - (nowMs - (lastCreate.get(me) ?? -1e12));
      if (wait > 0) return fail(ctx, 429, 'slow', { retryAfter: Math.ceil(wait / 1000) });
      const dec = declines.get(`${me}>${to}`);
      if (dec !== undefined && nowMs - dec < DECLINE_COOLDOWN) return fail(ctx, 429, 'cooldown', { retryAfter: Math.ceil((DECLINE_COOLDOWN - (nowMs - dec)) / 1000) });
      const h = cleanHolds(b.holds) ?? p.holds;
      if (h) p.holds = h;
      const sp = stakeProblem(stake, me, to, p.holds, t.holds);
      if (sp) return fail(ctx, sp === 'unpaid' ? 409 : 400, sp);
      if (route === 'ghost') {
        if (online(t)) return fail(ctx, 409, 'online');
        if (!t.stats) return fail(ctx, 409, 'no_ghost');
        if (stake.kind !== 'glory' && !t.ghostWagers) return fail(ctx, 403, 'no_ghost_wagers');
        if (inDuel(me)) return fail(ctx, 409, 'in_duel');
        lastCreate.set(me, nowMs);
        const d = newDuel('ghost', mode, stake, me, to, 'b');
        commit();
        return ctx.send(201, { now: nowMs, duel: duelView(d, 'a', 0, true) });
      }
      if (Object.values(S.challenges).filter((c) => c.from === me).length >= OUT_MAX) return fail(ctx, 429, 'too_many');
      if (Object.values(S.challenges).some((c) => (c.from === me && c.to === to) || (c.from === to && c.to === me))) return fail(ctx, 409, 'exists');
      lastCreate.set(me, nowMs);
      const live = online(t) && b.async !== true, id = `c${S.next++}`;
      const c = S.challenges[id] = { id, from: me, to, mode, stake, kind: live ? 'live' : 'async', status: 'pending', awaiting: to, at: nowMs, expiresAt: nowMs + (live ? LIVE_TTL : ASYNC_TTL), counterBy: null };
      commit();
      return ctx.send(201, { now: nowMs, challenge: chView(ctx, c, me) });
    }
    if (route === 'respond') {
      if (req.method !== 'POST') return fail(ctx, 405, 'method');
      const b = await body(); if (!b) return;
      const c = S.challenges[b.id];
      if (!c || (c.from !== me && c.to !== me)) return fail(ctx, 404, 'not_found');
      const action = b.action;
      if (action === 'cancel') { if (c.awaiting === me) return fail(ctx, 409, 'not_yours'); delete S.challenges[c.id]; commit(); return ctx.send(200, { ok: true }); }
      if (c.awaiting !== me) return fail(ctx, 409, 'not_yours');
      const otherSlug = c.from === me ? c.to : c.from, o = S.players[otherSlug];
      if (action === 'decline') {
        delete S.challenges[c.id];
        declines.set(`${otherSlug}>${me}`, nowMs);
        commit();
        return ctx.send(200, { ok: true });
      }
      const h = cleanHolds(b.holds);
      if (h) p.holds = h;
      if (action === 'counter') {
        const stake = cleanStake(b.stake);
        if (!stake) return fail(ctx, 400, 'stake');
        const sp = stakeProblem(stake, c.from, c.to, S.players[c.from]?.holds, S.players[c.to]?.holds, c.id);
        if (sp) return fail(ctx, sp === 'unpaid' ? 409 : 400, sp);
        Object.assign(c, { stake, status: 'countered', awaiting: otherSlug, counterBy: me, expiresAt: Math.max(c.expiresAt, nowMs + (online(o) ? LIVE_TTL : ASYNC_TTL)) });
        commit();
        return ctx.send(200, { now: nowMs, challenge: chView(ctx, c, me) });
      }
      if (action !== 'accept') return fail(ctx, 400, 'action');
      if (!o) { delete S.challenges[c.id]; return fail(ctx, 410, 'gone'); }
      if (!p.stats) return fail(ctx, 409, 'no_snapshot');
      if (inDuel(me) || inDuel(otherSlug)) return fail(ctx, 409, 'in_duel');
      const sp = stakeProblem(c.stake, c.from, c.to, S.players[c.from].holds, S.players[c.to].holds, c.id);
      if (sp) return fail(ctx, sp === 'unpaid' ? 409 : 400, sp);
      delete S.challenges[c.id];
      const meKey = c.from === me ? 'a' : 'b';
      const d = online(o) ? newDuel('live', c.mode, c.stake, c.from, c.to, null, meKey) : newDuel('ghost', c.mode, c.stake, c.from, c.to, other(meKey));
      commit();
      return ctx.send(200, { now: nowMs, duel: duelView(d, meKey, 0, true) });
    }
    if (parts[1] === 'duel' && parts[2]) {
      const d = S.duels[parts[2]], k = d && keyOf(d, me);
      if (!d || !k) return fail(ctx, 404, 'not_found');
      const sub = parts[3] ?? '';
      if (sub === '' && req.method === 'GET') return ctx.send(200, { now: nowMs, duel: duelView(d, k, Number(url.searchParams.get('since')) || 0, true) });
      if (req.method !== 'POST') return fail(ctx, 405, 'method');
      if (sub === 'join') {
        if (d.status === 'waiting') { d.sides[k].joined = true; if (d.sides.a.joined && d.sides.b.joined) start(d); commit(); }
        return ctx.send(200, { now: nowMs, duel: duelView(d, k, 0, true) });
      }
      if (sub === 'act') {
        const b = await body(8192); if (!b) return;
        const s = d.sides[k];
        const pk = `${d.id}:${k}`, pc = posts.get(pk);
        if (pc && nowMs - pc.at < 1000) { if (++pc.n > POSTS_PER_S) return fail(ctx, 429, 'slow', { retryAfter: 1 }); } else posts.set(pk, { at: nowMs, n: 1 });
        const seq = Number(b.seq);
        if (d.status === 'live' && d.kind === 'live' && Number.isInteger(seq) && seq > s.seq) {
          s.seq = seq;
          s.lastSeen = nowMs;
          const e = nowMs - d.startAt, sched = d.sched[other(k)];
          refill(s, e); // before the counters: the refill's cap must not eat a parry's counter
          for (const g of Array.isArray(b.guards) ? b.guards.slice(0, 16) : []) {
            const st = sched[g?.n];
            if (!st || st.n < s.applied || s.guards[st.n] || !['perfect', 'good', 'whiff', 'none'].includes(g.tier) || e < st.teleAt) continue;
            s.guards[st.n] = g.tier;
            if (g.tier === 'perfect') s.budget += DUEL.counter * s.mult; // a parry's counter is damage this side may deal
            pushLog(d, { at: nowMs, side: k, k: 'guard', n: st.n, tier: g.tier });
          }
          const want = num(Number(b.dealt), 1e9), got = e < 0 ? 0 : Math.min(want, s.budget); // nothing lands before the bell
          s.budget -= got; s.clipped += want - got; s.dealt += got;
          const o = d.sides[other(k)];
          if (got > 0) { o.hp = Math.max(0, r1(o.hp - got)); pushLog(d, { at: nowMs, side: k, k: 'hit', amount: r1(got), taps: int(b.taps, 100) }); }
          if (b.ability === 'overdrive' || b.ability === 'skyfall') pushLog(d, { at: nowMs, side: k, k: 'ability', id: b.ability });
          if (EMOTES.includes(b.emote) && nowMs - s.emoteAt >= EMOTE_GAP_MS) { s.emoteAt = nowMs; pushLog(d, { at: nowMs, side: k, k: 'emote', id: b.emote }); }
          tickLive(d);
          dirty();
        } else if (d.status === 'waiting' || d.status === 'live') s.lastSeen = Math.max(s.lastSeen, nowMs);
        return ctx.send(200, { now: nowMs, duel: duelView(d, k, Number(b.since) || 0) });
      }
      if (sub === 'result') {
        const b = await body(); if (!b) return;
        if (d.kind !== 'ghost' || d.ghost === k) return fail(ctx, 409, 'not_ghost');
        if (d.status !== 'live') return ctx.send(200, { now: nowMs, duel: duelView(d, k) }); // a retried post: already settled once
        if (nowMs < d.startAt) return fail(ctx, 409, 'too_soon');
        const s = d.sides[k], o = d.sides[other(k)];
        const ms = clamp(Math.min(int(b.ms, DUEL.ms), nowMs - d.startAt), 0, DUEL.ms);
        // The ghost's crew always lands (it cannot be guarded): a report may not claim less damage taken than that.
        const parries = d.sched[other(k)].filter((x) => x.hitAt <= ms).length;
        const cap = maxDps(s.mult) * ms / 1000 + DUEL.skyfall * s.mult + DUEL.counter * s.mult * parries;
        const dealt = Math.min(num(Number(b.dealt), 1e9), cap), floorTaken = DUEL.crewDps * o.mult * ms / 1000;
        const taken = clamp(num(Number(b.taken), 1e9), floorTaken, s.maxHp);
        s.clipped += num(Number(b.dealt), 1e9) - dealt;
        s.dealt = dealt; o.hp = Math.max(0, r1(o.maxHp - dealt)); s.hp = Math.max(0, r1(s.maxHp - taken));
        if (!ko(d)) { if (ms >= DUEL.ms - 50) finish(d, undefined, 'time'); else finish(d, d.ghost, 'forfeit'); } // left early without a KO
        return ctx.send(200, { now: nowMs, duel: duelView(d, k) });
      }
      return fail(ctx, 404, 'not_found');
    }
    if (route === 'ack') {
      if (req.method !== 'POST') return fail(ctx, 405, 'method');
      const b = await body(); if (!b) return;
      const ids = new Set(Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string') : []);
      const seen = new Set(Array.isArray(b.seen) ? b.seen : []);
      if (S.settlements[me]) { S.settlements[me] = S.settlements[me].filter((s) => !ids.has(s.id)); if (!S.settlements[me].length) delete S.settlements[me]; }
      p.notices = p.notices.filter((n) => !seen.has(n.duelId));
      commit();
      return ctx.send(200, { ok: true, unpaid: unpaid(me) });
    }
    if (parts[1] === 'trial') {
      const day = dayOf(nowMs), t = trialOf(day), rec = (S.trials[day] ??= { runs: [], played: [] });
      for (const k of Object.keys(S.trials)) if (k < dayOf(nowMs - TRIAL.keepDays * 86_400_000)) delete S.trials[k];
      const board = () => rec.runs.map((r, i) => ({ rank: i + 1, name: nameOf(ctx, r.slug), classId: r.classId, score: r.score, ko: r.ko, mine: r.slug === me }));
      if (parts[2] === 'ghost') {
        const r = rec.runs[clamp(int(url.searchParams.get('rank') ?? 1, TRIAL.top) - 1, 0, TRIAL.top)];
        return r ? ctx.send(200, { day, name: nameOf(ctx, r.slug), classId: r.classId, score: r.score, dealt: r.dealt, ko: r.ko, inputs: r.inputs }) : fail(ctx, 404, 'not_found');
      }
      if (req.method === 'GET') {
        const mine = rec.runs.find((r) => r.slug === me);
        return ctx.send(200, { now: nowMs, day, trial: t, me: { played: rec.played.includes(me), score: mine?.score ?? null }, board: board() });
      }
      if (req.method !== 'POST') return fail(ctx, 405, 'method');
      const b = await body(TRIAL.inputsMax + 1024); if (!b) return;
      if (rec.played.includes(me)) return fail(ctx, 409, 'played');
      const inputs = typeof b.inputs === 'string' ? b.inputs : '';
      if (inputs.length > TRIAL.inputsMax || !/^[0-9a-z]*$/.test(inputs)) return fail(ctx, 400, 'inputs');
      const score = int(b.score, 1e9);
      if (score > trialMaxScore(t)) return fail(ctx, 400, 'implausible');
      rec.played.push(me);
      if (rec.played.length > PLAYERS_MAX) rec.played.splice(0, rec.played.length - PLAYERS_MAX);
      rec.runs.push({ slug: me, classId: p.stats?.classId ?? 'breaker', score, dealt: int(b.dealt, 1e9), ko: b.ko === true, ms: int(b.ms, DUEL.ms), inputs, at: nowMs });
      rec.runs.sort((x, y) => y.score - x.score || x.at - y.at);
      rec.runs.length = Math.min(rec.runs.length, TRIAL.top);
      commit();
      const rank = rec.runs.findIndex((r) => r.slug === me) + 1;
      return ctx.send(200, { rank: rank || null, board: board() });
    }
    return fail(ctx, 404, 'not_found');
  }

  return {
    handle,
    /** Write pending state now (tests; a graceful stop). */
    flush: commit,
    /** {slug: rating} of every rated player, after closing any finished season. */
    ratingsAt(ms) { nowMs = ms; rollover(); return Object.fromEntries(Object.entries(S.players).filter(([, p]) => rated(p)).map(([s, p]) => [s, Math.round(p.rating)])); },
    /** The season frame ids a player owns (newest first). */
    framesAt(ms, slug) { nowMs = ms; rollover(); const p = S.players[slug]; return p ? norm(p).awards.map(frameId).filter(Boolean) : []; },
    /** Test seams: the raw state and a forced sweep at a given time. */
    state: () => S,
    sweepAt(ms) { nowMs = ms; rollover(); sweep(); },
  };
}

let shared = null;
/** serve.mjs entry: one instance per host process, created on the first /__pvp request. */
export async function handle(req, res, ctx) { shared ??= createPvp(); return shared.handle(req, res, ctx); }
/** serve.mjs: GET /__leaderboard?metric=duelRating merges these (players who never duelled are 1000 there). */
export async function ratings() { shared ??= createPvp(); return shared.ratingsAt(Date.now()); }
/** serve.mjs: the season frames a player may equip (POST /__profile {seasonFrameId}). */
export async function seasonFrames(slug) { shared ??= createPvp(); return shared.framesAt(Date.now(), slug); }
/** For the leaderboard's `duelRating` metric: {slug: {rating, wins, losses, draws, reached}} from duel-ratings.json. */
export function readRatings(dir) {
  const d = dir ?? process.env.SKYREACH_PVP_DIR ?? resolve(process.env.SKYREACH_SAVES_DIR || 'C:/Users/Hunter/games/skyreach-host/saves', '..');
  try { const j = JSON.parse(readFileSync(join(d, 'duel-ratings.json'), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}
/** serve.mjs's graceful stop: write the batched state (HP mid-duel, notices) now instead of up to a second later. */
export function flush() { shared?.flush(); }
