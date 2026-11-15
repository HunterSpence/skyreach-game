// Sky Siege server rules: node --test tools/serve/raid.test.mjs
// Calls raid.mjs's handle() directly with a fake host ctx (the shape serve.mjs passes, plus clanRole). Temp dirs only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RULES, STAR_GOALS, WEATHERS, capAt, createRaid, hpCeil, rallyItems, weatherFor, weekOf, weekStart } from './raid.mjs';
import { FLOOR_HP_MAX, HP_BASE, sentinelHpAt } from './curve.mjs';

const HOUR = 3600_000, DAY = 24 * HOUR;
/** A Monday 01:00 UTC whose week's weather is `id`. */
function mondayWith(id) {
  for (let w = weekOf(Date.UTC(2026, 10, 16)); ; w++) if (weatherFor(weekStart(w)).id === id) return weekStart(w) + HOUR;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function world({ serial = true, start = mondayWith('sunfire') } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'skyraid-'));
  const raid = createRaid({ dir, serial });
  const w = { raid, dir, clock: start, roles: {}, jitter: 0 };
  /** One request as player `p` ({player, name, clanId}). Returns {code, obj}. */
  w.call = async (p, method, path, body) => {
    const out = { code: 0, obj: null };
    const ctx = {
      player: p.player, displayName: p.name, clanId: p.clanId ?? null, now: () => w.clock, clanRole: (q) => w.roles[q] ?? null,
      readJson: async () => { if (w.jitter) await wait(Math.random() * w.jitter); return body ?? {}; },
      send: (code, obj) => { out.code = code; out.obj = obj; },
    };
    await raid.handle({ method, url: `/__raid${path}`, headers: {} }, {}, ctx);
    return out;
  };
  w.state = (p, q = '') => w.call(p, 'GET', `/state${q}`);
  w.horn = (p, stats) => w.call(p, 'POST', '/horn', { stats });
  w.start = (p, stats) => w.call(p, 'POST', '/attack/start', { stats });
  w.hit = (p, b) => w.call(p, 'POST', '/attack/hit', b);
  w.end = (p, b) => w.call(p, 'POST', '/attack/end', b);
  return w;
}
const P = (name, cls = 'breaker', clanId = 1) => ({ player: name.toLowerCase(), name, clanId, cls });
const stats = (p, o = {}) => ({ tapDamage: 1000, crewDps: 0, critChance: 0.05, critMult: 5, classId: p.cls, displayName: p.name, bestFloor: 40, ...o });
const partHp = (sg, id) => sg.parts.find((x) => x.id === id).hp;

test('horn: only owner/officer, one Siege at a time, 2 per week, back to 2 (never more) at Monday 00:00 UTC server time', async () => {
  const w = world(), own = P('Ana'), off = P('Ben'), mem = P('Cy'), lone = P('Dee', 'breaker', null);
  w.roles = { ana: 'owner', ben: 'officer', cy: 'member' };
  assert.equal((await w.horn(mem, stats(mem))).code, 403, 'a member cannot sound');
  assert.equal((await w.horn(lone, stats(lone))).obj.error, 'no_clan');
  const noRole = createRaid({ dir: mkdtempSync(join(tmpdir(), 'skyraid-')) }); // a host without clanRole fails closed
  const r0 = { code: 0 }; await noRole.handle({ method: 'POST', url: '/__raid/horn', headers: {} }, {}, { player: 'ana', displayName: 'Ana', clanId: 1, now: () => w.clock, readJson: async () => ({}), send: (c) => { r0.code = c; } });
  assert.equal(r0.code, 403);
  const h1 = await w.horn(off, stats(off));
  assert.equal(h1.code, 201, 'an officer can sound');
  assert.equal(h1.obj.horns, 1);
  assert.equal((await w.horn(own, stats(own))).obj.error, 'siege_active');
  w.clock += 49 * HOUR; // the first Siege expires (48 h)
  const s = await w.state(own);
  assert.equal(s.obj.siege, null);
  assert.equal(s.obj.last.status, 'expired');
  assert.equal((await w.horn(own, stats(own))).code, 201, 'the owner can sound the second Horn');
  w.clock += 49 * HOUR;
  assert.equal((await w.horn(own, stats(own))).obj.error, 'no_horns', 'only 2 per week');
  const mon = weekStart(weekOf(w.clock) + 1);
  w.clock = mon - 1; // Sunday 23:59:59.999 UTC
  assert.equal((await w.state(own)).obj.horns.held, 0);
  w.clock = mon;
  assert.equal((await w.state(own)).obj.horns.held, 2, 'refilled exactly at Monday 00:00 UTC');
  w.clock += 3 * 7 * DAY; // weeks without a Siege never stack past the cap
  assert.equal((await w.state(own)).obj.horns.held, RULES.hornsMax);
});

test('charges: 3 per 12 h cycle (00:00/12:00 UTC), no stacking, 4 once the clan cleared tier 2', async () => {
  const w = world(), a = P('Ana');
  w.roles = { ana: 'owner' };
  await w.horn(a, stats(a));
  const spend = async () => { const s = await w.start(a, stats(a)); if (s.code === 201) await w.end(a, { attackId: s.obj.attack.id, seq: 1 }); return s; };
  for (let i = 0; i < 3; i++) assert.equal((await spend()).code, 201, `charge ${i + 1}`);
  assert.equal((await spend()).obj.error, 'no_charges');
  const st = await w.state(a);
  assert.equal(st.obj.charges.left, 0);
  w.clock = st.obj.charges.refillAt - 1;
  assert.equal((await w.state(a)).obj.charges.left, 0);
  w.clock = st.obj.charges.refillAt;
  assert.equal((await w.state(a)).obj.charges.left, 3, 'a new cycle refills');
  w.clock += 36 * HOUR; // three unused cycles still hold 3 (and the Siege has expired by now)
  assert.equal((await w.state(a)).obj.charges.left, 3);
  // clear tier 1 and tier 2 with an overwhelming hit, then the cap is 4
  for (let t = 1; t <= 2; t++) {
    w.clock = weekStart(weekOf(w.clock) + 1) + HOUR; // fresh week: 2 Horns
    assert.equal((await w.horn(a, stats(a))).obj.siege.tier, t, `tier ${t} is the highest unlocked`);
    w.clock += 1;
    const s = await w.start(a, stats(a, { tapDamage: 1e9, crewDps: 1e9 }));
    w.clock += 25_000;
    const e = await w.end(a, { attackId: s.obj.attack.id, seq: 1, taps: 400, tap: 4e11, crew: 2.5e10 });
    assert.equal(e.obj.recap.cleared, true, `tier ${t} cleared`);
  }
  const after = await w.state(a);
  assert.equal(after.obj.tier.maxCleared, 2);
  assert.equal(after.obj.tier.next, 3, 'the next tier unlocked on the clear');
  assert.equal(after.obj.charges.cap, 4);
});

test('plausibility: posted stats are bounded by best floor, and each attack by 30 s x 20 taps/s x crit cap x combo', async () => {
  const w = world(), a = P('Ana');
  w.roles = { ana: 'owner' };
  await w.horn(a, stats(a, { tapDamage: 1e6 }));
  const wild = await w.start(a, stats(a, { tapDamage: 1e300, crewDps: 1e300, critChance: 5, critMult: 999, bestFloor: 10 }));
  assert.equal(wild.code, 201);
  const st = wild.obj.attack.stats;
  assert.equal(st.tapDamage, hpCeil(10 + RULES.floorsAhead), 'tap damage <= the HP 8 floors above the best floor');
  assert.equal(st.crewDps, hpCeil(18));
  assert.equal(st.critChance, RULES.critChanceMax);
  assert.equal(st.critMult, RULES.critMultMax);
  await w.end(a, { attackId: wild.obj.attack.id, seq: 1 });
  // a sane attack: 1 s in, the bound is 3 s worth (1 s + 2 s slack)
  const s = (await w.start(a, stats(a, { tapDamage: 100, crewDps: 50, critChance: 0.1, critMult: 5 }))).obj.attack;
  w.clock += 1000;
  const cap = capAt(s.stats, 1);
  assert.equal(cap.tap, 20 * 100 * (1 + 0.25 * 4) * 1.5 * 3);
  const r = await w.hit(a, { attackId: s.id, seq: 1, taps: 10_000, tap: 1e12, crew: 1e12 });
  assert.equal(r.obj.capped, true);
  assert.equal(r.obj.applied, (cap.tap + cap.crew) * 1.5 /* Breaker vs Plating */, 'clamped to the bound, then the part multiplier');
  // the host's leaderboard value tightens the posted floor
  const tight = createRaid({ dir: mkdtempSync(join(tmpdir(), 'skyraid-')) });
  const o = {}; const ctx = (path, body) => ({ player: 'ana', displayName: 'Ana', clanId: 1, bestFloor: 12, clanRole: () => 'owner', now: () => w.clock, readJson: async () => body, send: (c, x) => { o.code = c; o.obj = x; } });
  await tight.handle({ method: 'POST', url: '/__raid/horn' }, {}, ctx('/horn', { stats: stats(a) }));
  await tight.handle({ method: 'POST', url: '/__raid/attack/start' }, {}, ctx('/attack/start', { stats: stats(a, { tapDamage: 1e300, bestFloor: 99_999 }) }));
  assert.equal(o.obj.attack.stats.bestFloor, 12 + RULES.floorSlack);
});

test('parts break in order; overflow carries into the next part with its own multiplier; a clear unlocks the next tier', async () => {
  const w = world(), cap = P('Cap', 'captain');
  w.roles = { cap: 'owner' };
  const h = (await w.horn(cap, stats(cap))).obj.siege;
  assert.deepEqual(h.parts.map((p) => p.id), ['plating', 'frame', 'heartstone']);
  assert.equal(h.name, 'Cinder Colossus');
  const pl = partHp(h, 'plating');
  const s = (await w.start(cap, stats(cap, { tapDamage: 1e9 }))).obj.attack;
  w.clock += 20_000;
  // Captain: Plating x0.9, Frame x1.5 (sunfire week: taps neutral on both). Raw R breaks Plating with pl/0.9, the rest hits Frame at x1.5.
  const R = pl / 0.9 + 1000;
  const r = await w.hit(cap, { attackId: s.id, seq: 1, taps: 10, tap: R });
  assert.deepEqual(r.obj.siege.breaks.map((b) => b.part), ['plating']);
  assert.equal(partHp(r.obj.siege, 'plating'), 0);
  assert.ok(Math.abs(partHp(r.obj.siege, 'frame') - (partHp(h, 'frame') - 1000 * 1.5)) < 1e-6 * pl, 'overflow used the Frame multiplier');
  assert.equal(r.obj.siege.current, 'frame');
  const e = await w.end(cap, { attackId: s.id, seq: 2, taps: 10, tap: 1e15 });
  assert.equal(e.obj.recap.cleared, true);
  assert.equal(e.obj.recap.finalBlow, true);
  assert.deepEqual(e.obj.state.last.board.length, 1);
  assert.equal(e.obj.state.last.skybreaker, 'Cap');
  assert.equal(e.obj.state.tier.next, 2);
  w.clock += 1000;
  assert.equal((await w.horn(cap, stats(cap))).obj.siege.name, 'Gale Colossus', 'tier 2 next');
});

/** 5 members, 20 batches each, all five sending at once (each in order, as a client does): 100 interleaved submits. */
async function stress(serial) {
  const w = world({ serial });
  const team = ['Ana', 'Ben', 'Cy', 'Dee', 'Eve'].map((n) => P(n));
  w.roles = { ana: 'owner' };
  const sg = (await w.horn(team[0], stats(team[0]))).obj.siege;
  const ids = [];
  for (const p of team) ids.push((await w.start(p, stats(p))).obj.attack.id);
  w.clock += 20_000;
  w.jitter = 3; // every body arrives after a random 0-3 ms, so requests interleave at every await
  let applied = 0, errors = 0;
  const sent = Object.fromEntries(team.map((p) => [p.name, 0]));
  await Promise.all(team.map(async (p, i) => {
    for (let k = 1; k <= 20; k++) {
      const tap = 7 * i + k; // distinct integers; Breaker vs Plating = x1.5, so every sum is exact
      try { const r = await w.hit(p, { attackId: ids[i], seq: k, taps: 1, tap }); if (r.code === 200) { applied += r.obj.applied; sent[p.name] += tap * 1.5; } else errors++; } catch { errors++; }
    }
  }));
  w.jitter = 0;
  const s = await w.state(team[0]);
  const disk = await w.raid.load(w.raid.files.clan(1));
  return { w, sg, s: s.obj, applied, errors, sent, disk };
}

test('concurrency: 100 interleaved batches from 5 members land exactly (no lost or double damage)', async () => {
  const { sg, s, applied, errors, sent, disk } = await stress(true);
  assert.equal(errors, 0);
  const total = Object.values(sent).reduce((a, b) => a + b, 0);
  assert.equal(applied, total, 'every batch applied once');
  for (const r of s.board) assert.equal(r.damage, sent[r.displayName], `${r.displayName}: board == what they sent`);
  assert.equal(s.board.reduce((a, r) => a + r.damage, 0), total);
  const plating = partHp(s.siege, 'plating');
  assert.ok(Math.abs(partHp(sg, 'plating') - total - plating) < 1e-6, `HP removed == damage dealt (${partHp(sg, 'plating') - plating} vs ${total})`);
  assert.equal(disk.siege.parts[0].hp, plating, 'the file on disk agrees with the answer');
});

test('concurrency control: the same run WITHOUT the queue loses damage (the stress test can fail)', async () => {
  const { applied, errors, disk, sg } = await stress(false);
  const onDisk = partHp(sg, 'plating') - disk.siege.parts[0].hp;
  assert.ok(errors > 0 || applied - onDisk > 0.5, `expected lost updates without the queue (answered ${applied}, on disk ${onDisk})`);
});

test('Summit Caches are paid once each; claims are idempotent; coin mail waits when the wallet is full', async () => {
  const w = world(), a = P('Ana');
  w.roles = { ana: 'owner' };
  const sg = (await w.horn(a, stats(a))).obj.siege;
  const s = (await w.start(a, stats(a, { tapDamage: 1e9 }))).obj.attack;
  w.clock += 20_000;
  const raw = (share) => (share * sg.hpMax) / 1.5; // Breaker vs Plating
  await w.hit(a, { attackId: s.id, seq: 1, taps: 1, tap: raw(0.025) }); // passes 0.5, 1, 2 %
  await w.hit(a, { attackId: s.id, seq: 1, taps: 1, tap: raw(0.5) }); // a retried batch (same seq) is ignored
  let st = (await w.state(a)).obj;
  assert.equal(st.caches.reached, 3);
  assert.deepEqual(st.mail.filter((m) => m.kind === 'cache').map((m) => m.id).sort(), [0, 1, 2].map((i) => `${sg.id}-cache-${i}`));
  await w.hit(a, { attackId: s.id, seq: 2, taps: 1, tap: raw(0.04) }); // 6.5 % total: + 3 % and 4.5 %, 6 %
  st = (await w.state(a)).obj;
  assert.equal(st.caches.reached, 6);
  assert.equal(new Set(st.mail.map((m) => m.id)).size, st.mail.length, 'no duplicate mail');
  const coins0 = st.coins;
  const c1 = (await w.call(a, 'POST', '/claim', {})).obj;
  assert.equal(c1.claimed.length, 6);
  const keys = c1.keys.common;
  const c2 = (await w.call(a, 'POST', '/claim', { ids: c1.claimed.map((m) => m.id) })).obj;
  assert.equal(c2.claimed.length, 0);
  assert.equal(c2.already.length, 6, 'a repeated claim returns the same items as `already`');
  assert.equal(c2.coins, coins0);
  assert.equal(c2.keys.common, keys, 'nothing credited twice');
  // wallet cap: the Rally Bonus carries coins
  const e = await w.end(a, { attackId: s.id, seq: 3, taps: 1, tap: 1e15 });
  assert.equal(e.obj.recap.cleared, true);
  const disk = await w.raid.load(w.raid.files.player('ana'));
  disk.coins = RULES.coinCap - 10;
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(w.dir, `${w.raid.files.player('ana')}.json`), JSON.stringify(disk));
  const c3 = (await w.call(a, 'POST', '/claim', {})).obj;
  assert.ok(c3.blocked.some((b) => b.reason === 'coin_cap'), 'coin mail over the cap waits');
  assert.ok(c3.coins <= RULES.coinCap);
  assert.ok((await w.state(a)).obj.mail.some((m) => !m.claimedAt && m.kind === 'rally'), 'it is still in the mailbox');
});

test('a clear pays the Rally Bonus to everyone who attacked, Top Climber to the most damage, Skybreaker to the final blow, clan XP', async () => {
  const w = world(), a = P('Ana'), b = P('Ben', 'stormcaller'), c = P('Cy');
  w.roles = { ana: 'owner' };
  const sg = (await w.horn(a, stats(a))).obj.siege;
  const sa = (await w.start(a, stats(a, { tapDamage: 1e9 }))).obj.attack, sb = (await w.start(b, stats(b, { tapDamage: 1e9 }))).obj.attack;
  w.clock += 20_000;
  await w.hit(a, { attackId: sa.id, seq: 1, taps: 1, tap: (sg.hpMax * 0.29) / 1.5 / 1.15 });
  const xp0 = (await w.state(a)).obj.altitude.xp;
  const fin = await w.end(b, { attackId: sb.id, seq: 1, taps: 1, tap: 1e15 });
  assert.equal(fin.obj.recap.finalBlow, true);
  const sa2 = await w.state(a), sb2 = await w.state(b), sc2 = await w.state(c);
  const kinds = (st) => st.obj.mail.map((m) => m.kind).filter((k) => k !== 'star').sort(); // Star Goals have their own test
  assert.equal(sa2.obj.last.status, 'cleared');
  assert.equal(sa2.obj.last.topClimber, 'Ben');
  assert.equal(sa2.obj.last.skybreaker, 'Ben');
  assert.ok(kinds(sa2).includes('rally'));
  assert.deepEqual(kinds(sb2).filter((k) => k !== 'cache'), ['rally', 'sky', 'top']);
  assert.deepEqual(kinds(sc2), [], 'no charge spent, no Rally Bonus');
  assert.equal(sb2.obj.badges.topClimber, 1);
  assert.equal(sb2.obj.badges.skybreaker, 1);
  assert.equal(sa2.obj.altitude.xp, xp0 + RULES.altitude.clearPerTier * 1 + RULES.altitude.checkIn /* Cy's first visit */ * 0);
  await w.end(a, { attackId: sa.id, seq: 2, taps: 1, tap: 1 }); // a batch after the clear applies nothing
  assert.equal((await w.state(b)).obj.mail.filter((m) => m.kind === 'top').length, 1);
});

test('Victory Chest: a member downed with 0 damage is paid the same full chest as the killer (no rez needed, order 115)', async () => {
  const w = world(), a = P('Ana'), b = P('Ben', 'stormcaller');
  w.roles = { ana: 'owner' };
  await w.horn(a, stats(a));
  const sa = (await w.start(a, stats(a))).obj.attack;
  w.clock += 31_000;
  const downed = await w.end(a, { attackId: sa.id, seq: 1, taps: 0, tap: 0 }); // knocked out before a single hit landed
  assert.equal(downed.obj.recap.damage, 0);
  const sb = (await w.start(b, stats(b, { tapDamage: 1e9 }))).obj.attack;
  w.clock += 20_000;
  assert.equal((await w.end(b, { attackId: sb.id, seq: 1, taps: 1, tap: 1e15 })).obj.recap.cleared, true);
  const chest = (st) => st.obj.mail.find((m) => m.kind === 'rally');
  const ca = chest(await w.state(a)), cb = chest(await w.state(b));
  assert.ok(ca && cb, 'both attackers have a Victory Chest');
  assert.deepEqual(ca.items, cb.items, 'the downed member gets exactly what the killer gets');
  assert.deepEqual(ca.items, rallyItems(1));
  assert.match(ca.title, /^Victory Chest/);
  const kinds = new Set(ca.items.map((i) => i.kind));
  for (const k of ['gold', 'embers', 'clanCoins', 'gearKey', 'gem', 'skyhearts']) assert.ok(kinds.has(k), k);
  assert.ok(ca.items.find((i) => i.kind === 'gold').minutes >= 120, 'tons of loot: 2 h of gold or more');
  const cl = (await w.call(a, 'POST', '/claim', { ids: [ca.id] })).obj;
  assert.deepEqual(cl.claimed.map((m) => m.id), [ca.id]);
  assert.equal(cl.keys.rare, 1);
  assert.equal(cl.keys.common, 2);
});

test('fight together: presence (3 s), the live feed, Harmony for mixed classes, and the ghost of a settled attack', async () => {
  const w = world(), a = P('Ana'), b = P('Ben', 'stormcaller');
  w.roles = { ana: 'owner' };
  await w.horn(a, stats(a));
  const sa = (await w.start(a, stats(a))).obj;
  assert.equal(sa.ghost, null, 'nobody has attacked yet');
  const sb = (await w.start(b, stats(b))).obj.attack;
  w.clock += 1000;
  let st = (await w.state(a, `?attack=${sa.attack.id}`)).obj;
  assert.deepEqual(st.attackers.map((x) => [x.displayName, x.classId]), [['Ben', 'stormcaller']]);
  const r = await w.hit(b, { attackId: sb.id, seq: 1, taps: 2, tap: 100, hits: [[200, 70, 0], [700, 400, 1]] });
  assert.equal(r.obj.harmony, true, 'Breaker + Stormcaller attacking together');
  assert.equal(r.obj.applied, 100 * 0.75 * 1.15, 'Stormcaller vs Plating x0.75, Harmony x1.15');
  st = (await w.state(a, `?attack=${sa.attack.id}`)).obj;
  assert.deepEqual(st.feed.items.map((x) => [x.displayName, x.crit]), [['Ben', true], ['Ben', false]]);
  assert.ok(st.feed.items.every((x) => x.amount <= r.obj.applied), 'display hits never exceed the real damage');
  const seq = st.feed.seq;
  assert.equal((await w.state(a, `?attack=${sa.attack.id}&after=${seq}`)).obj.feed.items.length, 0, 'after= returns only new hits');
  assert.equal((await w.state(b, `?attack=${sb.id}`)).obj.feed.items.length, 0, 'your own hits are not echoed back');
  w.clock += RULES.presenceMs + 1;
  st = (await w.state(a, `?attack=${sa.attack.id}`)).obj;
  assert.equal(st.attackers.length, 0, 'silent for 3 s = gone');
  await w.end(b, { attackId: sb.id, seq: 2 });
  await w.end(a, { attackId: sa.attack.id, seq: 1 });
  const again = (await w.start(a, stats(a))).obj;
  assert.equal(again.ghost.displayName, 'Ben');
  assert.equal(again.ghost.classId, 'stormcaller');
  assert.deepEqual(again.ghost.hits.map((h) => h[0]), [200, 700]);
});

test('attacks settle: a late batch is `settled` (a late /end still gets its recap), an unended attack is settled after 40 s, and /end is idempotent', async () => {
  const w = world(), a = P('Ana');
  w.roles = { ana: 'owner' };
  await w.horn(a, stats(a));
  const s1 = (await w.start(a, stats(a))).obj.attack;
  assert.equal((await w.start(a, stats(a))).obj.error, 'in_attack', 'one attack at a time');
  w.clock += 5000;
  const e1 = await w.end(a, { attackId: s1.id, seq: 1, taps: 5, tap: 5000 });
  const e2 = await w.end(a, { attackId: s1.id, seq: 1, taps: 5, tap: 5000 });
  assert.equal(e2.obj.dup, true);
  assert.equal(e1.obj.recap.record, true, 'a first charge is a New Record');
  assert.equal(e1.obj.state.bestAttack, e1.obj.recap.damage);
  assert.deepEqual(e2.obj.recap, e1.obj.recap);
  assert.equal((await w.hit(a, { attackId: s1.id, seq: 2, tap: 1 })).obj.error, 'settled');
  const s2 = (await w.start(a, stats(a))).obj.attack;
  w.clock += 41_000;
  assert.equal((await w.hit(a, { attackId: s2.id, seq: 1, tap: 1 })).obj.error, 'settled');
  assert.equal((await w.end(a, { attackId: s2.id, seq: 1, tap: 1 })).obj.recap.attackId, s2.id);
  const s3 = (await w.start(a, stats(a))).obj.attack;
  w.clock += 45_000;
  const st = (await w.state(a)).obj;
  assert.equal(st.myAttack, null, 'swept');
  assert.equal(st.charges.left, 0, 'the swept attack still spent its charge');
  assert.equal((await w.hit(a, { attackId: s3.id, seq: 1, tap: 1 })).obj.error, 'settled');
  assert.equal((await w.hit(a, { attackId: 'nope', seq: 1 })).obj.error, 'no_attack');
  assert.equal((await w.hit(a, { attackId: s3.id, seq: 0 })).obj.error, 'bad_batch');
});

test('weather: 5 traits rotate weekly by server time; a Siege keeps the weather it was sounded under', async () => {
  const w0 = weekOf(Date.UTC(2026, 10, 16));
  const ids = [0, 1, 2, 3, 4].map((i) => weatherFor(weekStart(w0 + i)).id);
  assert.equal(new Set(ids).size, WEATHERS.length);
  assert.equal(weatherFor(weekStart(w0 + 5)).id, ids[0]);
  assert.equal(weatherFor(weekStart(w0 + 1) - 1).id, ids[0], 'Sunday 23:59:59.999 is still last week');
  const w = world({ start: weekStart(w0 + 1) - 2 * HOUR }), a = P('Ana');
  w.roles = { ana: 'owner' };
  const sg = (await w.horn(a, stats(a))).obj.siege;
  assert.equal(sg.weather, ids[0]);
  w.clock += 4 * HOUR; // into the next week
  const st = (await w.state(a)).obj;
  assert.equal(st.weather.id, ids[0], 'the live Siege keeps its weather');
  assert.equal(st.siege.weather, ids[0]);
});

test('Clan Altitude: activity capped per member per UTC day, levels raise the member cap and officer slots; the shop', async () => {
  const w = world(), a = P('Ana'), b = P('Ben');
  w.roles = { ana: 'owner' };
  await w.horn(a, stats(a));
  for (let i = 0; i < 3; i++) { const s = (await w.start(a, stats(a))).obj.attack; await w.end(a, { attackId: s.id, seq: 1 }); }
  let st = (await w.state(a)).obj;
  assert.equal(st.altitude.today, 35, '5 check-in + 3 x 10');
  w.clock = st.charges.refillAt;
  for (let i = 0; i < 3; i++) { const s = (await w.start(a, stats(a))).obj.attack; await w.end(a, { attackId: s.id, seq: 1 }); }
  st = (await w.state(a)).obj;
  assert.equal(st.altitude.today, RULES.altitude.dailyCap, 'capped at 50 a day');
  await w.state(b);
  assert.equal((await w.state(a)).obj.altitude.xp, RULES.altitude.dailyCap + RULES.altitude.checkIn, 'another member still adds');
  assert.equal(st.altitude.memberCap, 30);
  assert.equal(st.altitude.officerSlots, 2);
  const perks = await w.raid.clanPerks(1);
  assert.equal(perks.level, 1);
  const { altitudeOf } = await import('./raid.mjs');
  assert.deepEqual([altitudeOf(4000).level, altitudeOf(4000).memberCap, altitudeOf(4000).officerSlots], [9, 70, 6]);
  // shop: 6 charges = 60 coins, the satchel costs 120
  assert.equal((await w.call(a, 'POST', '/shop', { item: 'satchel' })).obj.error, 'coins');
  assert.equal((await w.call(a, 'POST', '/shop', { item: 'nope' })).code, 400);
});

test('shop limits reset at Monday 00:00 UTC; purchases arrive as mail', async () => {
  const w = world(), a = P('Ana');
  const disk = { v: 1, player: 'ana', used: { cycle: -1, n: 0 }, mail: [], coins: 1500, keys: { common: 0, rare: 0, epic: 0 }, badges: { topClimber: 0, skybreaker: 0 }, shop: { week: -1, bought: {} }, attack: null };
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(w.dir, { recursive: true });
  writeFileSync(join(w.dir, 'player-ana.json'), JSON.stringify(disk));
  const b1 = await w.call(a, 'POST', '/shop', { item: 'cache' });
  assert.equal(b1.code, 201);
  assert.equal(b1.obj.coins, 1050);
  assert.equal((await w.call(a, 'POST', '/shop', { item: 'cache' })).obj.error, 'limit');
  w.clock = weekStart(weekOf(w.clock) + 1);
  assert.equal((await w.call(a, 'POST', '/shop', { item: 'cache' })).code, 201, 'a new week resets the limit');
  const c = (await w.call(a, 'POST', '/claim', {})).obj;
  assert.equal(c.keys.rare, 2);
});

test('the queue is bounded: past 256 waiting requests it answers 503 busy, then recovers', async () => {
  const w = world(), a = P('Ana');
  const rs = await Promise.all(Array.from({ length: 400 }, () => w.state(a)));
  assert.ok(rs.some((r) => r.code === 503 && r.obj.error === 'busy'));
  assert.ok(rs.filter((r) => r.code === 200).length >= 256);
  assert.equal((await w.state(a)).code, 200);
});

test('Clan Star Goals: weekly clan totals pay EVERY member who looks, once each, and reset at Monday 00:00 UTC', async () => {
  const w = world(), a = P('Ana'), b = P('Ben');
  w.roles = { ana: 'owner' };
  const sg = (await w.horn(a, stats(a))).obj.siege;
  const s = (await w.start(a, stats(a, { tapDamage: 1e9 }))).obj.attack;
  w.clock += 20_000;
  await w.end(a, { attackId: s.id, seq: 1, taps: 1, tap: 1e15 }); // fells it: 3 parts, 1 clear, 1 charge
  const st = (await w.state(a)).obj;
  const done = st.stars.goals.filter((g) => g.done).map((g) => g.id).sort();
  assert.deepEqual(done, ['clears1', 'parts1']);
  const starMail = (x) => x.mail.filter((m) => m.kind === 'star').map((m) => m.id).sort();
  assert.equal(starMail(st).length, 2);
  const bs = (await w.state(b)).obj;
  assert.equal(starMail(bs).length, 2, 'a member who never attacked still gets the clan goals');
  assert.deepEqual(starMail((await w.state(b)).obj), starMail(bs), 'once each');
  assert.equal(sg.tier, 1);
  w.clock = weekStart(weekOf(w.clock) + 1);
  const nx = (await w.state(a)).obj;
  assert.equal(nx.stars.goals.filter((g) => g.done).length, 0, 'a new week starts from zero');
  assert.equal(STAR_GOALS.length, nx.stars.goals.length);
});

test('the ctx serve.mjs really passes: bestFloor(slug) and clanMembers(clanId) -> [{player, ...}] bound the attack and sum only the members', async () => {
  const w = world(), a = P('Ana');
  const calls = [];
  const host = (members) => { const o = {}; return [o, (body) => ({ player: 'ana', displayName: 'Ana', clanId: 7, clanRole: () => 'owner', now: () => w.clock, readJson: async () => body, send: (c, x) => { o.code = c; o.obj = x; },
    bestFloor: (slug) => { calls.push(['best', slug]); return 12; }, clanMembers: (id) => { calls.push(['members', id]); return members; } })]; };
  const [o1, c1] = host([{ player: 'ana', displayName: 'Ana', role: 'owner' }, { player: 'bob', displayName: 'Bob', role: 'member' }]);
  const raid = createRaid({ dir: mkdtempSync(join(tmpdir(), 'skyraid-')) });
  await raid.handle({ method: 'POST', url: '/__raid/horn' }, {}, c1({ stats: stats(a, { bestFloor: 99_999 }) }));
  assert.equal(o1.code, 201);
  assert.ok(o1.obj.siege.hpMax > 1, `a member listed by {player} counts toward the Siege's HP (got ${o1.obj.siege.hpMax})`);
  await raid.handle({ method: 'POST', url: '/__raid/attack/start' }, {}, c1({ stats: stats(a, { bestFloor: 99_999 }) }));
  assert.equal(o1.obj.attack.stats.bestFloor, 12 + RULES.floorSlack, 'the host function bounds the posted floor');
  assert.deepEqual(calls.filter((x) => x[0] === 'members').map((x) => x[1]), [7], 'clanMembers is asked for the caller\'s clan');
  assert.ok(calls.some((x) => x[0] === 'best' && x[1] === 'ana'), 'bestFloor is asked for the caller');
  // a departed player's power no longer counts: only the listed members are summed
  const [o2, c2] = host([{ player: 'zed', displayName: 'Zed', role: 'owner' }]);
  const raid2 = createRaid({ dir: mkdtempSync(join(tmpdir(), 'skyraid-')) });
  await raid2.handle({ method: 'POST', url: '/__raid/horn' }, {}, c2({ stats: stats(a) }));
  assert.equal(o2.obj.siege.hpMax, 1, 'the caller is not in the member list: nobody\'s power is summed (HP floors at 1)');
});

test('hpCeil covers the biggest floor the game can build: x4 rounds (6.75), the Keeper (8), both x1.25 on a New Moon Shadow night', () => {
  const MOST = [['4 rounds', 6.75], ['the Keeper', 8]], SHADOW = 1.25;
  assert.equal(HP_BASE, sentinelHpAt(1), 'the curve starts at its base');
  const floors = [...Array.from({ length: 300 }, (_, i) => i + 1), 1000, 5000, RULES.floorMax];
  for (const f of floors) for (const [what, n] of MOST) for (const night of [1, SHADOW]) {
    const need = Math.min(1e300, n * night * sentinelHpAt(f));
    assert.ok(hpCeil(f) >= need, `floor ${f}, ${what}${night > 1 ? ', Shadow night' : ''}: bound ${hpCeil(f)} < ${need}`);
  }
  assert.ok(FLOOR_HP_MAX >= 8 * SHADOW, `FLOOR_HP_MAX ${FLOOR_HP_MAX} holds the Keeper's 8 x ${SHADOW}`);
  // not loose: the bound is the curve, not a free pass (a Warden floor, 4 Sentinels, is the smallest a floor gets)
  for (const f of [1, 10, 50, 200]) assert.ok(hpCeil(f) <= 5 * 4 * sentinelHpAt(f), `floor ${f}: at most 5x the smallest floor's HP`);
});
