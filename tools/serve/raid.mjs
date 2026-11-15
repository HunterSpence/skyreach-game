// Sky Siege: clan raids. serve.mjs delegates every /__raid path here: `export async function handle(req, res, ctx)`.
// Design, every rule and the plausibility bound: docs/design/2026-11-14-sky-siege.md. RULES/WEATHERS/SHOP are the single
// home of the numbers; the client reads them from GET /__raid/state.
// ctx (serve.mjs): {player, displayName, clanId, readJson(max), send(code, obj), now(), clanRole(slug), bestFloor(slug), clanMembers(clanId)}.
// clanRole is required for the Horn. bestFloor / clanMembers are optional; a bare number and a list of slugs work too (bestOf, membersOf).
// Storage: <dir>/clan-<id>.json, <dir>/player-<slug>.json, <dir>/ghosts-<id>.json (written only when an attack settles). Every
// request runs in ONE serial async queue (load -> mutate -> write), so interleaved batches never lose or double damage. Per batch
// the work is O(clan record), bounded by the member count, never by how many batches came before; the queue holds at most
// QUEUE_MAX requests (503 busy past it). Presence, the live feed (ring of 240) and attack traces (<= 120 hits) live in memory.
import { FLOOR_HP_MAX, sentinelHpAt } from './curve.mjs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

const S = 1000, H = 3600 * S, DAY = 24 * H, WEEK = 7 * DAY, MONDAY0 = 4 * DAY; // 1970-01-05 00:00 UTC was a Monday

export const PARTS = ['plating', 'frame', 'heartstone'];
export const PART_NAME = { plating: 'Plating', frame: 'Frame', heartstone: 'Heartstone' };
export const CLASS_IDS = ['breaker', 'captain', 'seeker', 'stormcaller'];
export const RULES = {
  attackSeconds: 30, graceSeconds: 10, latencySlack: 2, batchSeconds: 2, pollAttackMs: 1500, pollLobbyMs: 5000, presenceMs: 3000,
  tapsPerSecondMax: 20, critChanceMax: 0.8, critSlack: 0.15, critMultMax: 12, comboMax: 1.5, comboStep: 0.01, comboWindowMs: 600,
  harmony: 1.15, floorMax: 100_000, floorsAhead: 8, floorSlack: 25,
  hornsMax: 2, chargesBase: 3, chargesAfterT2: 4, chargeCycleHours: 12, siegeHours: 48,
  tierCharges: [3, 5, 7, 9, 12, 15], typicalTaps: 8, powerDays: 14, ghostDays: 7,
  partShare: { plating: 0.3, frame: 0.4, heartstone: 0.3 },
  classPart: {
    breaker: { plating: 1.5, frame: 1, heartstone: 0.75 },
    captain: { plating: 0.9, frame: 1.5, heartstone: 0.9 },
    seeker: { plating: 1.1, frame: 0.9, heartstone: 1.35 },
    stormcaller: { plating: 0.75, frame: 1, heartstone: 1.5 },
  },
  cacheShares: [0.005, 0.01, 0.02, 0.03, 0.045, 0.06, 0.08, 0.1, 0.125, 0.15, 0.18, 0.21, 0.25, 0.3, 0.35, 0.4],
  coinCap: 2000, coinsPerCharge: 10,
  altitude: { perCharge: 10, checkIn: 5, dailyCap: 50, clearPerTier: 25, levels: [0, 100, 300, 600, 1000, 1500, 2200, 3000, 4000], memberBase: 30, memberPerLevel: 5, officerBase: 2 },
  mailKeepDays: 30, claimedKeepDays: 7,
};
export const BOSS_NAMES = ['Cinder Colossus', 'Gale Colossus', 'Thunder Colossus', 'Aurora Colossus', 'Orbit Colossus', 'Star Colossus'];
const one = { plating: 1, frame: 1, heartstone: 1 };
export const WEATHERS = [
  { id: 'galeplate', name: 'Gale-Forged Plating', text: 'Plating shrugs off taps (x0.7) but the crew bites deeper (x1.3).', tap: { ...one, plating: 0.7 }, crew: { ...one, plating: 1.3 } },
  { id: 'sunfire', name: 'Sunfire-Cracked Heartstone', text: 'Taps on the Heartstone hit x1.3.', tap: { ...one, heartstone: 1.3 }, crew: { ...one } },
  { id: 'stillair', name: 'Still Air', text: 'The crew deals x1.25 everywhere; taps x0.9.', tap: { plating: 0.9, frame: 0.9, heartstone: 0.9 }, crew: { plating: 1.25, frame: 1.25, heartstone: 1.25 } },
  { id: 'rimeframe', name: 'Rime-Locked Frame', text: 'The Frame resists the crew (x0.75) but cracks under taps (x1.25).', tap: { ...one, frame: 1.25 }, crew: { ...one, frame: 0.75 } },
  { id: 'staticstorm', name: 'Static Storm', text: 'Taps x1.2 everywhere; the crew x0.85.', tap: { plating: 1.2, frame: 1.2, heartstone: 1.2 }, crew: { plating: 0.85, frame: 0.85, heartstone: 0.85 } },
];
// Reward items: gold {minutes} (minutes of current gold income, client applies) · embers {amount} (client) · clanCoins {amount}
// (server wallet, at claim) · gearKey {rarity, amount} (server tally `keys`; the client grants a gear cache of that grade + its key) ·
// gem {tier, amount} (client: random types) · skyhearts {amount} (client) · badge {id}.
export const SHOP = [
  { id: 'satchel', name: 'Updraft Satchel', text: '30 minutes of gold', price: 120, limit: 5, items: [{ kind: 'gold', minutes: 30 }] },
  { id: 'crate', name: "Climber's Crate", text: 'A common gear key and 10 minutes of gold', price: 200, limit: 3, items: [{ kind: 'gearKey', rarity: 'common', amount: 1 }, { kind: 'gold', minutes: 10 }] },
  { id: 'pouch', name: 'Ember Pouch', text: '2 Embers', price: 300, limit: 2, items: [{ kind: 'embers', amount: 2 }] },
  { id: 'cache', name: 'Sealed Gear Cache', text: 'A rare gear key', price: 450, limit: 1, items: [{ kind: 'gearKey', rarity: 'rare', amount: 1 }] },
];

// Clan Star Goals: weekly clan-wide thresholds; when the clan's total crosses one, EVERY member who opens the Siege that week
// gets its reward (delivered lazily on their next state read, idempotent by mail id). Works for a clan of 2.
export const STAR_GOALS = [
  { id: 'charges1', metric: 'charges', at: 10, label: 'Spend 10 Rally Charges', items: [{ kind: 'gold', minutes: 20 }] },
  { id: 'parts1', metric: 'parts', at: 3, label: 'Break 3 Colossus parts', items: [{ kind: 'gold', minutes: 30 }] },
  { id: 'clears1', metric: 'clears', at: 1, label: 'Fell a Colossus', items: [{ kind: 'clanCoins', amount: 80 }] },
  { id: 'charges2', metric: 'charges', at: 30, label: 'Spend 30 Rally Charges', items: [{ kind: 'embers', amount: 1 }, { kind: 'clanCoins', amount: 50 }] },
  { id: 'parts2', metric: 'parts', at: 6, label: 'Break 6 Colossus parts', items: [{ kind: 'gearKey', rarity: 'common', amount: 1 }] },
  { id: 'clears2', metric: 'clears', at: 2, label: 'Fell both Colossi this week', items: [{ kind: 'gearKey', rarity: 'rare', amount: 1 }] },
];

// ---------- time (server UTC only) ----------
export const weekOf = (now) => Math.floor((now - MONDAY0) / WEEK);
export const weekStart = (w) => MONDAY0 + w * WEEK;
export const cycleOf = (now) => Math.floor(now / (RULES.chargeCycleHours * H));
export const dayOf = (now) => Math.floor(now / DAY);
export const weatherOfWeek = (w) => WEATHERS[((w % WEATHERS.length) + WEATHERS.length) % WEATHERS.length];
export const weatherFor = (now) => weatherOfWeek(weekOf(now));
const weatherById = (id) => WEATHERS.find((w) => w.id === id) ?? WEATHERS[0];

/** >= the total HP of any floor f: FLOOR_HP_MAX normal enemies on the game's own curve (curve.mjs, which balance.ts imports;
 *  raid.test.ts proves the bound covers every floor). */
export function hpCeil(f) {
  return Math.min(1e300, FLOOR_HP_MAX * sentinelHpAt(f));
}

// ---------- stats, power and the plausibility bound ----------
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
export function boundStats(raw, ctxBest) {
  let B = Math.min(RULES.floorMax, Math.floor(num(raw?.bestFloor)));
  if (Number.isFinite(ctxBest)) B = Math.min(B, Math.max(0, ctxBest) + RULES.floorSlack);
  const ceil = hpCeil(B + RULES.floorsAhead);
  return {
    tapDamage: Math.min(num(raw?.tapDamage), ceil), crewDps: Math.min(num(raw?.crewDps), ceil),
    critChance: Math.min(num(raw?.critChance), RULES.critChanceMax), critMult: Math.max(1, Math.min(num(raw?.critMult) || 1, RULES.critMultMax)),
    classId: CLASS_IDS.includes(raw?.classId) ? raw.classId : null, bestFloor: B,
  };
}
// serve.mjs passes bestFloor(slug) and clanMembers(clanId) -> [{player, displayName, role}]; a bare number / a list of slugs also work.
const bestOf = (ctx) => (typeof ctx.bestFloor === 'function' ? ctx.bestFloor(ctx.player) : ctx.bestFloor);
const membersOf = (ctx) => (typeof ctx.clanMembers === 'function' ? new Set(ctx.clanMembers(ctx.clanId).map((m) => m?.player ?? m)) : null);
export const powerOf = (s) => RULES.attackSeconds * (RULES.typicalTaps * s.tapDamage * (1 + s.critChance * (s.critMult - 1)) + s.crewDps);
/** Raw (pre-multiplier) totals an attack may have reached `sec` seconds after its start. */
export function capAt(s, sec) {
  const t = Math.min(RULES.attackSeconds, Math.max(0, sec) + RULES.latencySlack);
  const critCap = 1 + Math.min(1, s.critChance + RULES.critSlack) * (s.critMult - 1);
  return { taps: RULES.tapsPerSecondMax * t, tap: RULES.tapsPerSecondMax * s.tapDamage * critCap * RULES.comboMax * t, crew: s.crewDps * t };
}
const classMult = (classId, part) => RULES.classPart[classId]?.[part] ?? 1;

/** Applies raw damage to the first unbroken part, overflow carrying on with the next part's multipliers. Mutates siege.parts. */
export function applyDamage(siege, classId, harmony, tapRaw, crewRaw) {
  const w = weatherById(siege.weather);
  let eff = 0, rt = tapRaw, rc = crewRaw;
  const broke = [];
  for (const part of siege.parts) {
    if (part.hp <= 0) continue;
    if (!(rt > 0 || rc > 0)) break;
    const cm = classMult(classId, part.id) * harmony;
    const want = rt * cm * w.tap[part.id] + rc * cm * w.crew[part.id];
    if (want < part.hp) { part.hp -= want; eff += want; rt = rc = 0; break; }
    const f = part.hp / want;
    eff += part.hp; part.hp = 0; broke.push(part.id);
    rt *= 1 - f; rc *= 1 - f;
  }
  return { eff, broke, cleared: siege.parts.every((p) => p.hp <= 0) };
}

// ---------- rewards ----------
const goldMin = (base, tier) => Math.round(base * (1 + 0.25 * (tier - 1)));
export function cacheItems(i, tier) {
  const items = [{ kind: 'gold', minutes: goldMin(5 + 2 * i, tier) }];
  if ((i + 1) % 4 === 0) items.push({ kind: 'embers', amount: 1 });
  if (i === 7) items.push({ kind: 'gearKey', rarity: 'common', amount: 1 });
  if (i === 15) items.push({ kind: 'gearKey', rarity: 'rare', amount: 1 });
  return items;
}
/** The Victory Chest (Hunter order 115, "tons of loot"): every member who spent a charge on the felled Colossus gets all of it, downed or not
 *  (the attack counts at its START, finish() pays every board row with attacks >= 1). Gold = 2 h of income at tier 1. */
export const rallyItems = (tier) => [{ kind: 'gold', minutes: goldMin(120, tier) }, { kind: 'embers', amount: tier >= 3 ? 3 : 2 }, { kind: 'clanCoins', amount: 60 * tier },
  { kind: 'gearKey', rarity: 'rare', amount: 1 }, { kind: 'gearKey', rarity: 'common', amount: 2 }, { kind: 'gem', tier: Math.min(6, 1 + tier), amount: 3 }, { kind: 'skyhearts', amount: 2 + tier }];
export const topItems = () => [{ kind: 'badge', id: 'topClimber' }, { kind: 'clanCoins', amount: 50 }, { kind: 'gearKey', rarity: 'rare', amount: 1 }];
export const skyItems = () => [{ kind: 'badge', id: 'skybreaker' }, { kind: 'clanCoins', amount: 50 }, { kind: 'embers', amount: 1 }];

export function altitudeOf(xp) {
  const L = RULES.altitude.levels, A = RULES.altitude;
  let level = 1;
  while (level < L.length && xp >= L[level]) level++;
  return { level, xp, levelAt: L[level - 1], nextAt: level < L.length ? L[level] : null,
    memberCap: A.memberBase + A.memberPerLevel * (level - 1), officerSlots: A.officerBase + Math.floor((level - 1) / 2) };
}

// ---------- records ----------
const newClan = (id) => ({ v: 1, id, hornWeek: -1, horns: 0, maxCleared: 0, nextSiege: 1, siege: null, last: null, power: {}, attacks: {}, done: {}, altitude: { xp: 0, day: -1, today: {}, seen: {} }, stars: { week: -1, charges: 0, parts: 0, clears: 0 } });
const newPlayer = (p) => ({ v: 1, player: p, used: { cycle: -1, n: 0 }, mail: [], coins: 0, keys: { common: 0, rare: 0, epic: 0 }, badges: { topClimber: 0, skybreaker: 0 }, shop: { week: -1, bought: {} }, attack: null });
const QUEUE_MAX = 256, TRACES_MAX = 500;
const safe = (s) => String(s).replace(/[^\w-]/g, '_').slice(0, 40);

export function createRaid({ dir, serial = true } = {}) {
  // ---------- store: async load/save (atomic replace); a corrupt file is moved aside, never overwritten ----------
  let made = null, tmpN = 0;
  const file = (name) => join(dir, `${name}.json`);
  async function load(name, init) {
    let raw;
    try { raw = await readFile(file(name), 'utf8'); } catch { return init(); }
    try { const j = JSON.parse(raw); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch {}
    try { await rename(file(name), `${file(name)}.corrupt-${Date.now()}`); } catch {}
    console.error(new Date().toISOString(), 'raid: unreadable', name, '(moved aside)');
    return init();
  }
  async function save(name, obj) {
    made ??= mkdir(dir, { recursive: true });
    await made;
    const f = file(name), tmp = `${f}.${process.pid}.${tmpN++}.tmp`;
    await writeFile(tmp, JSON.stringify(obj));
    for (let i = 0; ; i++) { // Windows: a scanner can hold the target for a moment
      try { await rename(tmp, f); return; } catch (e) { if (i >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(e?.code)) throw e; await new Promise((r) => setTimeout(r, 15 * (i + 1))); }
    }
  }
  // Write only what changed: the JSON before vs after.
  const tracked = new WeakMap(); // record -> its JSON when loaded (weak: records die with their request)
  async function open(name, init) { const o = await load(name, init); tracked.set(o, JSON.stringify(o)); return o; }
  async function commit(name, o) { const s = JSON.stringify(o); if (tracked.get(o) !== s) { await save(name, o); tracked.set(o, s); } }
  const clanFile = (id) => `clan-${safe(id)}`, playerFile = (p) => `player-${safe(p)}`, ghostFile = (id) => `ghosts-${safe(id)}`;
  const loadClan = (id) => open(clanFile(id), () => newClan(id));
  const loadPlayer = (p) => open(playerFile(p), () => newPlayer(p));

  // ---------- one serial queue for every raid request ----------
  let tail = Promise.resolve(), pending = 0;
  const queue = (fn) => {
    if (!serial) return fn();
    if (pending >= QUEUE_MAX) return Promise.resolve({ code: 503, obj: { error: 'busy' } });
    pending++;
    const run = tail.then(fn, fn).finally(() => { pending--; });
    tail = run.catch(() => {});
    return run;
  };

  // ---------- in-memory presence + live feed (lost on restart: harmless) ----------
  const live = new Map(), feeds = new Map(), traces = new Map(); // traces: attackId -> [[ms, amount, crit]] (<= 120)
  const liveOf = (cid) => live.get(cid) ?? live.set(cid, new Map()).get(cid);
  const feedOf = (cid) => feeds.get(cid) ?? feeds.set(cid, { seq: 0, items: [] }).get(cid);
  const present = (cid, now) => [...liveOf(cid)].filter(([, v]) => now - v.beat <= RULES.presenceMs);
  const beat = (cid, p, a, now) => liveOf(cid).set(p, { displayName: a.displayName, classId: a.stats.classId, attackId: a.id, since: liveOf(cid).get(p)?.since ?? now, beat: now });

  // ---------- helpers on records ----------
  function refresh(c, now) {
    const w = weekOf(now);
    if (c.hornWeek < w) { c.horns = RULES.hornsMax; c.hornWeek = w; }
    c.stars ??= { week: -1, charges: 0, parts: 0, clears: 0 };
    if (c.stars.week !== w) c.stars = { week: w, charges: 0, parts: 0, clears: 0 };
    if (c.siege && now >= c.siege.endsAt) { c.last = recapOf(c.siege, 'expired', now); c.siege = null; }
    for (const [id, d] of Object.entries(c.done)) if (now - d.at > 10 * 60 * S) delete c.done[id];
  }
  const chargeCap = (c) => (c.maxCleared >= 2 ? RULES.chargesAfterT2 : RULES.chargesBase);
  const chargesLeft = (c, pl, now) => Math.max(0, chargeCap(c) - (pl.used.cycle === cycleOf(now) ? pl.used.n : 0));
  function activity(c, p, pts, now) {
    const al = c.altitude, d = dayOf(now);
    if (al.day !== d) { al.day = d; al.today = {}; }
    const got = Math.max(0, Math.min(pts, RULES.altitude.dailyCap - (al.today[p] ?? 0)));
    al.today[p] = (al.today[p] ?? 0) + got; al.xp += got;
    return got;
  }
  function addMail(pl, mail) {
    if (pl.mail.some((m) => m.id === mail.id)) return false; // deterministic ids: a reward can never be created twice
    pl.mail.push({ claimedAt: null, ...mail });
    return true;
  }
  function pruneMail(pl, now) {
    pl.mail = pl.mail.filter((m) => (m.claimedAt ? now - m.claimedAt < RULES.claimedKeepDays * DAY : now - m.at < RULES.mailKeepDays * DAY));
  }
  const share = (sg, d) => (sg.hpMax > 0 ? d / sg.hpMax : 0);
  const boardOf = (sg) => Object.entries(sg.dmg).map(([p, d]) => ({ p, displayName: d.name, classId: d.classId, damage: d.damage, attacks: d.attacks, share: share(sg, d.damage) }))
    .sort((a, b) => b.damage - a.damage || a.displayName.localeCompare(b.displayName));
  function recapOf(sg, status, now) {
    const b = boardOf(sg);
    return { id: sg.id, tier: sg.tier, name: sg.name, weather: sg.weather, status, endedAt: now, hpMax: sg.hpMax,
      board: b.slice(0, 20).map(({ p, ...r }) => r), topClimber: status === 'cleared' ? b[0]?.displayName ?? null : null,
      skybreaker: status === 'cleared' ? sg.dmg[sg.finalBlow]?.name ?? null : null };
  }
  const siegeView = (sg) => sg && ({ id: sg.id, tier: sg.tier, name: sg.name, weather: sg.weather, startedAt: sg.startedAt, endsAt: sg.endsAt, soundedBy: sg.soundedBy,
    hpMax: sg.hpMax, hp: sg.parts.reduce((a, p) => a + p.hp, 0), parts: sg.parts.map((p) => ({ id: p.id, name: PART_NAME[p.id], max: p.max, hp: p.hp })),
    current: sg.parts.find((p) => p.hp > 0)?.id ?? null, breaks: sg.breaks });

  // Settle an attack: its ghost trace stays for clanmates; it stops counting as present.
  async function settle(c, a, now, pl) {
    const sg = c.siege && c.siege.id === a.siegeId ? c.siege : null;
    const rank = sg ? boardOf(sg).findIndex((r) => r.p === a.player) + 1 : 0;
    const own = pl ?? await loadPlayer(a.player);
    const best = own.bestAttack ?? 0, record = a.dealt > best;
    if (record) own.bestAttack = a.dealt; // "New Record": your best single charge, ever
    const recap = { attackId: a.id, damage: a.dealt, taps: a.raw.taps, capped: a.capped, broke: a.broke, caches: a.caches, cleared: a.cleared, finalBlow: a.finalBlow, rank, record, best };
    const trace = traces.get(a.id);
    traces.delete(a.id);
    if (trace?.length) {
      const g = await open(ghostFile(c.id), () => ({}));
      g[a.player] = { displayName: a.displayName, classId: a.stats.classId, at: a.startedAt, total: a.dealt, hits: trace };
      for (const [p, x] of Object.entries(g)) if (now - x.at > RULES.ghostDays * DAY) delete g[p];
      await commit(ghostFile(c.id), g);
    }
    c.done[a.id] = { player: a.player, at: now, recap };
    delete c.attacks[a.id];
    liveOf(c.id).delete(a.player);
    if (own.attack?.attackId === a.id) own.attack = null;
    if (!pl) await commit(playerFile(a.player), own);
    return recap;
  }
  async function sweep(c, now, pl) { // attacks never ended are settled 40 s after their start
    for (const a of Object.values(c.attacks)) if (now > a.endsAt + RULES.graceSeconds * S) await settle(c, a, now, a.player === pl?.player ? pl : null);
  }
  async function finish(c, sg, now, me) { // `me` = the caller's already-open record (route commits it; a second copy would clobber it)
    const b = boardOf(sg), top = b[0]?.p;
    for (const r of b) {
      if (r.attacks < 1) continue;
      const pl = r.p === me.player ? me : await loadPlayer(r.p);
      addMail(pl, { id: `${sg.id}-rally`, at: now, kind: 'rally', title: `Victory Chest: ${sg.name} (tier ${sg.tier})`, items: rallyItems(sg.tier) });
      if (r.p === top && addMail(pl, { id: `${sg.id}-top`, at: now, kind: 'top', title: 'Top Climber', items: topItems() })) pl.badges.topClimber++;
      if (r.p === sg.finalBlow && addMail(pl, { id: `${sg.id}-sky`, at: now, kind: 'sky', title: 'Skybreaker: the final blow', items: skyItems() })) pl.badges.skybreaker++;
      if (pl !== me) await commit(playerFile(r.p), pl);
    }
    c.maxCleared = Math.max(c.maxCleared, sg.tier);
    c.stars.clears++;
    c.altitude.xp += RULES.altitude.clearPerTier * sg.tier;
    c.last = recapOf(sg, 'cleared', now);
    c.siege = null;
  }

  // One batch: bound it, apply it, pay caches, feed the live view. Returns {applied, capped, dup}.
  async function applyBatch(c, a, b, now, pl) {
    if (b.seq <= a.seq) return { applied: 0, capped: false, dup: true };
    a.seq = b.seq;
    const cap = capAt(a.stats, (now - a.startedAt) / S);
    const room = (k) => Math.max(0, cap[k] - a.raw[k]);
    const taps = Math.min(b.taps, room('taps')), tap = Math.min(b.tap, room('tap')), crew = Math.min(b.crew, room('crew'));
    const capped = taps < b.taps || tap < b.tap || crew < b.crew;
    a.capped ||= capped;
    a.raw.taps += taps; a.raw.tap += tap; a.raw.crew += crew;
    const sg = c.siege && c.siege.id === a.siegeId ? c.siege : null;
    if (!sg || !(tap > 0 || crew > 0)) return { applied: 0, capped, dup: false };
    const part = sg.parts.find((p) => p.hp > 0)?.id;
    const classes = new Set(present(c.id, now).filter(([q]) => q !== a.player).map(([, v]) => v.classId).filter(Boolean));
    if (a.stats.classId) classes.add(a.stats.classId);
    const harmony = classes.size >= 2 ? RULES.harmony : 1;
    const r = applyDamage(sg, a.stats.classId, harmony, tap, crew);
    a.dealt += r.eff;
    const d = sg.dmg[a.player];
    d.damage += r.eff;
    for (const id of r.broke) { sg.breaks.push({ part: id, by: a.displayName, at: now }); a.broke.push(id); c.stars.parts++; }
    while (d.caches < RULES.cacheShares.length && share(sg, d.damage) >= RULES.cacheShares[d.caches] - 1e-12) {
      addMail(pl, { id: `${sg.id}-cache-${d.caches}`, at: now, kind: 'cache', title: `Summit Cache ${d.caches + 1}`, items: cacheItems(d.caches, sg.tier) });
      d.caches++; a.caches++;
    }
    // display sample: each hit at most this batch's real damage; the 12 biggest go to the live feed, all (thinned) to the ghost
    const hits = b.hits.map(([ms, amt, crit]) => [ms, Math.min(amt, r.eff), crit]).filter((h) => h[1] > 0);
    const f = feedOf(c.id);
    for (const [, amt, crit] of [...hits].sort((x, y) => y[1] - x[1]).slice(0, 12)) f.items.push({ seq: ++f.seq, player: a.player, displayName: a.displayName, classId: a.stats.classId, amount: amt, crit: !!crit, part, at: now });
    if (!hits.length) f.items.push({ seq: ++f.seq, player: a.player, displayName: a.displayName, classId: a.stats.classId, amount: r.eff, crit: false, part, at: now });
    if (f.items.length > 240) f.items.splice(0, f.items.length - 200);
    let tr = traces.get(a.id) ?? [];
    tr.push(...hits);
    while (tr.length > 120) tr = tr.filter((_, i) => i % 2 === 0); // thin, keep the whole 30 s
    traces.set(a.id, tr);
    if (traces.size > TRACES_MAX) traces.delete(traces.keys().next().value);
    if (r.cleared) { a.cleared = true; a.finalBlow = true; sg.finalBlow = a.player; await finish(c, sg, now, pl); }
    return { applied: r.eff, capped, dup: false, harmony: harmony > 1 };
  }

  // ---------- the lobby view ----------
  function stateView(c, pl, ctx, now, url) {
    const wk = weekOf(now), w = weatherFor(now);
    const base = {
      serverTime: now, player: ctx.player, displayName: ctx.displayName, clanId: ctx.clanId ?? null,
      rules: { attackSeconds: RULES.attackSeconds, batchSeconds: RULES.batchSeconds, pollAttackMs: RULES.pollAttackMs, pollLobbyMs: RULES.pollLobbyMs,
        tapsPerSecondMax: RULES.tapsPerSecondMax, comboMax: RULES.comboMax, comboStep: RULES.comboStep, comboWindowMs: RULES.comboWindowMs, harmony: RULES.harmony,
        classPart: RULES.classPart, partShare: RULES.partShare, cacheShares: RULES.cacheShares, coinCap: RULES.coinCap },
      week: { index: wk, endsAt: weekStart(wk + 1) },
      mail: [...pl.mail].sort((x, y) => (x.claimedAt ? 1 : 0) - (y.claimedAt ? 1 : 0) || y.at - x.at),
      coins: pl.coins, keys: pl.keys, badges: pl.badges, bestAttack: pl.bestAttack ?? 0,
      shop: SHOP.map((s) => ({ ...s, bought: pl.shop.week === wk ? pl.shop.bought[s.id] ?? 0 : 0 })),
    };
    const weatherV = (x) => ({ id: x.id, name: x.name, text: x.text, tap: x.tap, crew: x.crew });
    if (!c) return { ...base, role: null, canSound: false, weather: weatherV(w), horns: null, tier: null, charges: null, siege: null, board: [], caches: null, attackers: [], feed: { seq: 0, items: [] }, altitude: null, stars: null, last: null, myAttack: null };
    const role = typeof ctx.clanRole === 'function' ? ctx.clanRole(ctx.player) ?? null : null;
    const sg = c.siege, cap = chargeCap(c);
    const after = Number(url.searchParams.get('after')) || 0, f = feedOf(c.id);
    const others = present(c.id, now).filter(([q]) => q !== ctx.player);
    const d = sg?.dmg[ctx.player];
    return {
      ...base, role, canSound: (role === 'owner' || role === 'officer') && !sg && c.horns > 0,
      weather: weatherV(sg ? weatherById(sg.weather) : w),
      horns: { held: c.horns, max: RULES.hornsMax, refillAt: weekStart(wk + 1) },
      tier: { next: Math.min(RULES.tierCharges.length, c.maxCleared + 1), maxCleared: c.maxCleared, max: RULES.tierCharges.length },
      charges: { left: chargesLeft(c, pl, now), cap, refillAt: (cycleOf(now) + 1) * RULES.chargeCycleHours * H },
      siege: siegeView(sg),
      board: sg ? boardOf(sg).map(({ p, ...r }) => ({ ...r, me: p === ctx.player })) : [],
      caches: sg ? { reached: d?.caches ?? 0, damage: d?.damage ?? 0, track: RULES.cacheShares.map((s, i) => ({ i, share: s, at: s * sg.hpMax, items: cacheItems(i, sg.tier) })) } : null,
      attackers: others.map(([, v]) => ({ displayName: v.displayName, classId: v.classId, since: v.since })),
      feed: { seq: f.seq, items: f.items.filter((x) => x.seq > after && x.player !== ctx.player).slice(-60).map(({ player, ...x }) => x) },
      altitude: { ...altitudeOf(c.altitude.xp), today: c.altitude.day === dayOf(now) ? c.altitude.today[ctx.player] ?? 0 : 0, dailyCap: RULES.altitude.dailyCap },
      stars: { week: c.stars.week, goals: STAR_GOALS.map((g) => ({ id: g.id, label: g.label, metric: g.metric, at: g.at, value: c.stars[g.metric], done: c.stars[g.metric] >= g.at, items: g.items })) },
      last: c.last, myAttack: pl.attack && c.attacks[pl.attack.attackId] ? { id: pl.attack.attackId, endsAt: c.attacks[pl.attack.attackId].endsAt } : null,
    };
  }

  // ---------- body validation ----------
  const batchOf = (b) => {
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    if (typeof b?.attackId !== 'string' || !Number.isInteger(b.seq) || b.seq < 1) return null;
    const taps = n(b.taps ?? 0), tap = n(b.tap ?? 0), crew = n(b.crew ?? 0);
    if (taps === null || tap === null || crew === null) return null;
    const hits = (Array.isArray(b.hits) ? b.hits.slice(0, 60) : [])
      .filter((h) => Array.isArray(h) && n(h[0]) !== null && n(h[1]) !== null).map((h) => [Math.min(h[0], 40_000), h[1], h[2] ? 1 : 0]);
    return { attackId: b.attackId, seq: b.seq, taps, tap, crew, hits };
  };

  // ---------- routes ----------
  async function route(req, ctx, body) {
    const now = ctx.now(), url = new URL(req.url || '/', 'http://x'), sub = url.pathname.replace(/^\/__raid/, '').replace(/\/+$/, '') || '/state';
    const pl = await loadPlayer(ctx.player);
    pruneMail(pl, now);
    const cid = ctx.clanId ?? null;
    const c = cid === null ? null : await loadClan(cid);
    const out = (code, obj) => ({ code, obj });
    const done = async (code, obj) => { if (c) await commit(clanFile(cid), c); await commit(playerFile(ctx.player), pl); return out(code, obj); };
    if (c) { refresh(c, now); await sweep(c, now, pl); }
    if (pl.attack && (!c || pl.attack.clanId !== cid || !c.attacks[pl.attack.attackId])) pl.attack = null; // left the clan, or settled

    if (sub === '/state') {
      if (req.method !== 'GET') return out(405, { error: 'method' });
      if (c) {
        const al = c.altitude, d = dayOf(now);
        if (al.seen[ctx.player] !== d) { al.seen[ctx.player] = d; activity(c, ctx.player, RULES.altitude.checkIn, now); }
        for (const g of STAR_GOALS) if (c.stars[g.metric] >= g.at) addMail(pl, { id: `stars-${safe(cid)}-${c.stars.week}-${g.id}`, at: now, kind: 'star', title: `Star Goal: ${g.label}`, items: g.items });
        const a = c.attacks[url.searchParams.get('attack') ?? ''];
        if (a && a.player === ctx.player) beat(cid, ctx.player, a, now);
      }
      return done(200, stateView(c, pl, ctx, now, url));
    }
    if (req.method !== 'POST') return out(405, { error: 'method' });

    if (sub === '/claim') {
      const ids = Array.isArray(body.ids) ? new Set(body.ids.map(String)) : null;
      const res = { claimed: [], already: [], blocked: [] };
      for (const m of pl.mail) {
        if (ids && !ids.has(m.id)) continue;
        if (m.claimedAt) { if (ids) res.already.push({ id: m.id, items: m.items }); continue; }
        const coins = m.items.filter((i) => i.kind === 'clanCoins').reduce((x, i) => x + i.amount, 0);
        if (pl.coins + coins > RULES.coinCap) { res.blocked.push({ id: m.id, reason: 'coin_cap' }); continue; }
        pl.coins += coins;
        for (const i of m.items) if (i.kind === 'gearKey') pl.keys[i.rarity] = (pl.keys[i.rarity] ?? 0) + i.amount;
        m.claimedAt = now;
        res.claimed.push({ id: m.id, items: m.items });
      }
      return done(200, { ...res, coins: pl.coins, keys: pl.keys });
    }
    if (sub === '/shop') {
      const item = SHOP.find((s) => s.id === body.item);
      if (!item) return out(400, { error: 'item' });
      const wk = weekOf(now);
      if (pl.shop.week !== wk) pl.shop = { week: wk, bought: {} };
      const n = pl.shop.bought[item.id] ?? 0;
      if (n >= item.limit) return out(409, { error: 'limit' });
      if (pl.coins < item.price) return out(409, { error: 'coins' });
      pl.coins -= item.price; pl.shop.bought[item.id] = n + 1;
      const mail = { id: `shop-${wk}-${item.id}-${n + 1}`, at: now, kind: 'shop', title: item.name, items: item.items };
      addMail(pl, mail);
      return done(201, { mail: { claimedAt: null, ...mail }, coins: pl.coins });
    }
    if (!c) return out(409, { error: 'no_clan' });

    if (sub === '/horn') {
      const role = typeof ctx.clanRole === 'function' ? ctx.clanRole(ctx.player) : null;
      if (role !== 'owner' && role !== 'officer') return out(403, { error: 'not_allowed' });
      if (c.siege) return out(409, { error: 'siege_active' });
      if (c.horns < 1) return out(409, { error: 'no_horns' });
      const st = boundStats(body.stats, bestOf(ctx));
      c.power[ctx.player] = { power: powerOf(st), at: now };
      const members = membersOf(ctx);
      const sum = Object.entries(c.power).filter(([q, v]) => now - v.at <= RULES.powerDays * DAY && (!members || members.has(q))).reduce((x, [, v]) => x + v.power, 0);
      const tier = Math.min(RULES.tierCharges.length, c.maxCleared + 1);
      const hpMax = Math.min(1e300, Math.max(1, RULES.tierCharges[tier - 1] * sum));
      c.horns--;
      c.siege = { id: `c${safe(cid)}s${c.nextSiege++}`, tier, name: BOSS_NAMES[tier - 1], weather: weatherFor(now).id, startedAt: now, endsAt: now + RULES.siegeHours * H,
        soundedBy: ctx.displayName, hpMax, parts: PARTS.map((id) => ({ id, max: hpMax * RULES.partShare[id], hp: hpMax * RULES.partShare[id] })), dmg: {}, breaks: [], finalBlow: null };
      return done(201, { siege: siegeView(c.siege), horns: c.horns });
    }
    if (sub === '/attack/start') {
      if (!c.siege) return out(409, { error: 'no_siege' });
      if (pl.attack) { const a = c.attacks[pl.attack.attackId]; return out(409, { error: 'in_attack', attack: { id: a.id, endsAt: a.endsAt } }); }
      if (chargesLeft(c, pl, now) < 1) return out(409, { error: 'no_charges' });
      const st = boundStats(body.stats, bestOf(ctx));
      c.power[ctx.player] = { power: powerOf(st), at: now };
      const cy = cycleOf(now);
      pl.used = { cycle: cy, n: (pl.used.cycle === cy ? pl.used.n : 0) + 1 };
      pl.coins = Math.min(RULES.coinCap, pl.coins + RULES.coinsPerCharge);
      activity(c, ctx.player, RULES.altitude.perCharge, now);
      c.stars.charges++;
      const a = { id: randomBytes(8).toString('hex'), player: ctx.player, displayName: ctx.displayName, siegeId: c.siege.id, stats: st, startedAt: now,
        endsAt: now + RULES.attackSeconds * S, seq: 0, raw: { taps: 0, tap: 0, crew: 0 }, dealt: 0, broke: [], caches: 0, capped: false, cleared: false, finalBlow: false };
      c.attacks[a.id] = a;
      pl.attack = { clanId: cid, attackId: a.id };
      const d = (c.siege.dmg[ctx.player] ??= { name: ctx.displayName, classId: st.classId, damage: 0, attacks: 0, caches: 0 });
      d.name = ctx.displayName; d.classId = st.classId; d.attacks++;
      beat(cid, ctx.player, a, now);
      const g = await load(ghostFile(cid), () => ({})); // the most recent clanmate attack (<= 7 days), replayed when nobody else is on
      const ghost = Object.entries(g).filter(([q, x]) => q !== ctx.player && now - x.at <= RULES.ghostDays * DAY).sort((x, y) => y[1].at - x[1].at)[0]?.[1] ?? null;
      return done(201, { attack: { id: a.id, startedAt: a.startedAt, endsAt: a.endsAt, stats: st }, ghost, state: stateView(c, pl, ctx, now, url) });
    }
    if (sub === '/attack/hit' || sub === '/attack/end') {
      const b = batchOf(body);
      if (!b) return out(400, { error: 'bad_batch' });
      const prev = c.done[b.attackId];
      if (prev && prev.player === ctx.player) return sub === '/attack/end' ? done(200, { recap: prev.recap, dup: true, state: stateView(c, pl, ctx, now, url) }) : out(409, { error: 'settled' });
      const a = c.attacks[b.attackId];
      if (!a || a.player !== ctx.player) return out(404, { error: 'no_attack' });
      const r = await applyBatch(c, a, b, now, pl);
      if (sub === '/attack/hit') { if (c.attacks[a.id]) beat(cid, ctx.player, a, now); return done(200, { ...r, siege: siegeView(c.siege), last: c.siege ? null : c.last }); }
      const recap = await settle(c, a, now, pl);
      return done(200, { recap, state: stateView(c, pl, ctx, now, url) });
    }
    return out(404, { error: 'not_found' });
  }

  async function handle(req, _res, ctx) {
    if (!ctx?.player) return ctx.send(401, { error: 'login' });
    let body = {};
    if (req.method === 'POST') { body = await ctx.readJson(8192); if (body === null) return; } // readJson already answered 400/413
    const r = await queue(() => route(req, ctx, body));
    ctx.send(r.code, r.obj);
  }
  async function clanPerks(clanId) { const c = await queue(() => loadClan(clanId)); return altitudeOf(c.altitude.xp); }
  return { handle, clanPerks, load: (name) => load(name, () => null), files: { clan: clanFile, player: playerFile } };
}

// ---------- the host's instance (created on first use, so importing this module has no side effects) ----------
let host = null;
const hostRaid = () => (host ??= createRaid({ dir: process.env.SKYREACH_RAID_DIR || resolve(process.env.SKYREACH_SAVES_DIR || 'C:/Users/Hunter/games/skyreach-host/saves', '..', 'raid') }));
export const handle = (req, res, ctx) => hostRaid().handle(req, res, ctx);
/** Clan Altitude perks for the host to enforce (member cap, officer slots). */
export const clanPerks = (clanId) => hostRaid().clanPerks(clanId);
