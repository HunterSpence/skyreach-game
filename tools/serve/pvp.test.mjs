// Sky Duels host tests: node --test tools/serve/pvp.test.mjs
// Each test builds its own module instance (createPvp) on a temp dir, behind a tiny HTTP server that plays serve.mjs's part:
// the x-p header stands in for the signed login, ctx.now() is a fake clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPvp, cleanStats, ALLY_KINDS, CREW_KINDS, DUEL, elo, maxDps, bucketCap, makeSchedule, stakeCap, cleanHolds, strikeTaken, trialOf, trialMaxScore, readRatings, TIERS, SEASON, seasonOf, seasonStart, seasonTier, frameId } from './pvp.mjs';

const T0 = Date.UTC(2026, 10, 14, 12, 0, 0);
const NAMES = { hunter: 'Hunter', cousin: 'Cousin Joe', rio: 'Rio', sam: 'Sam', ada: 'Ada', ben: 'Ben', cy: 'Cy', dee: 'Dee' };
const RICH = { gold: 10_000, keys: 10, glimmer: 5000, gems: { ruby: [8, 8], sapphire: [2, 0] } };
const STATS = (classId = 'breaker', power = 100) => ({ classId, crew: ['crew1', 'crew2'], abilities: ['overdrive', 'skyfall'], power, bestFloor: 40 });

async function rig(opts = {}) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'skypvp-'));
  const clock = { t: T0 };
  const pvp = (opts.factory ?? createPvp)({ dir, log: () => {} });
  const srv = createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const readJson = async (max = 2048) => {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > max) { send(413, { error: 'too large' }); return null; } chunks.push(c); }
      try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (b && typeof b === 'object' && !Array.isArray(b)) return b; } catch {}
      send(400, { error: 'bad body' }); return null;
    };
    const p = String(req.headers['x-p']);
    const ctx = { player: p, displayName: NAMES[p] ?? p, clanId: null, clanRole: () => null, displayNameOf: (s) => NAMES[s] ?? s, readJson, send, now: () => clock.t, ...(opts.identityOf ? { identityOf: opts.identityOf } : {}) };
    try { await pvp.handle(req, res, ctx); } catch (e) { send(500, { error: String(e?.stack ?? e) }); }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (who, method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'x-p': who, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const sync = (who, extra = {}) => call(who, 'POST', '/__pvp/sync', { stats: STATS(), holds: RICH, ...extra });
  return { dir, clock, pvp, call, sync, close: () => new Promise((r) => srv.close(r)), adv: (ms) => { clock.t += ms; } };
}

/** Two online players with snapshots; A = hunter challenges B = cousin; returns the live duel id after both joined. */
async function liveDuel(R, stake = { kind: 'glory' }, mode = 'fair') {
  await R.sync('hunter'); await R.sync('cousin');
  const c = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', mode, stake });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const a = await R.call('cousin', 'POST', '/__pvp/respond', { id: c.body.challenge.id, action: 'accept', holds: RICH });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.duel.status, 'waiting');
  const j = await R.call('hunter', 'POST', `/__pvp/duel/${a.body.duel.id}/join`, {});
  assert.equal(j.body.duel.status, 'live');
  return { id: a.body.duel.id, startAt: j.body.duel.startAt, sched: j.body.duel.sched };
}
const act = (R, who, id, seq, dealt, extra = {}) => R.call(who, 'POST', `/__pvp/duel/${id}/act`, { seq, dealt, ...extra });

test('challenge lifecycle: live challenge, incoming toast data, accept, join handshake, countdown', async () => {
  const R = await rig();
  try {
    await R.sync('hunter'); await R.sync('cousin');
    const c = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'cousin joe', mode: 'fair', stake: { kind: 'gold', amount: 100 } });
    assert.equal(c.status, 201);
    assert.equal(c.body.challenge.kind, 'live');
    assert.equal(c.body.challenge.expiresAt - T0, 10 * 60_000, 'online target: 10 min');
    const inc = (await R.call('cousin', 'GET', '/__pvp')).body.incoming;
    assert.equal(inc.length, 1);
    assert.deepEqual(inc[0].stake, { kind: 'gold', amount: 100 });
    assert.equal(inc[0].from, 'Hunter');
    assert.equal(inc[0].awaiting, 'me');
    assert.equal((await R.call('hunter', 'GET', '/__pvp')).body.outgoing[0].awaiting, 'them');
    // only the awaited side may accept
    assert.equal((await R.call('hunter', 'POST', '/__pvp/respond', { id: c.body.challenge.id, action: 'accept' })).status, 409);
    const a = await R.call('cousin', 'POST', '/__pvp/respond', { id: c.body.challenge.id, action: 'accept', holds: RICH });
    assert.equal(a.body.duel.status, 'waiting');
    assert.ok(a.body.duel.sched.mine.length > 15 && a.body.duel.sched.theirs.length > 15, 'both schedules sent');
    const s = (await R.call('hunter', 'GET', '/__pvp')).body;
    assert.equal(s.duel.status, 'waiting'); assert.equal(s.duel.joined, false);
    assert.deepEqual(s.me.escrow, [{ kind: 'gold', amount: 100 }], 'stake held in escrow');
    const j = await R.call('hunter', 'POST', `/__pvp/duel/${a.body.duel.id}/join`, {});
    assert.equal(j.body.duel.status, 'live');
    assert.equal(j.body.duel.startAt - T0, DUEL.countdownMs);
    // dealt during the countdown is clipped to 0
    const pre = await act(R, 'hunter', a.body.duel.id, 1, 50);
    assert.equal(pre.body.duel.them.hp, DUEL.hp);
  } finally { await R.close(); }
});

test('expiry: live 10 min, async 24 h; a join that never comes voids the duel after 30 s', async () => {
  const R = await rig();
  try {
    await R.sync('hunter'); await R.sync('cousin'); await R.sync('rio');
    R.adv(60_000); await R.sync('hunter'); await R.sync('cousin'); // rio is now offline
    const live = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', stake: { kind: 'glory' } });
    R.adv(2100);
    const asy = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Rio', stake: { kind: 'glory' } });
    assert.equal(asy.body.challenge.kind, 'async');
    assert.equal(asy.body.challenge.expiresAt - R.clock.t, 24 * 3600_000);
    R.adv(10 * 60_000);
    let out = (await R.call('hunter', 'GET', '/__pvp')).body.outgoing.map((c) => c.id);
    assert.ok(!out.includes(live.body.challenge.id) && out.includes(asy.body.challenge.id), 'live expired, async kept');
    R.adv(24 * 3600_000);
    out = (await R.call('hunter', 'GET', '/__pvp')).body.outgoing;
    assert.equal(out.length, 0, 'async expired');
    // join handshake timeout
    await R.sync('cousin');
    R.adv(2100);
    const c = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', stake: { kind: 'glory' } });
    const a = await R.call('cousin', 'POST', '/__pvp/respond', { id: c.body.challenge.id, action: 'accept' });
    R.adv(DUEL.joinMs + 1);
    const g = await R.call('cousin', 'GET', `/__pvp/duel/${a.body.duel.id}`);
    assert.equal(g.body.duel.status, 'void');
  } finally { await R.close(); }
});

test('rate limits: 2 s between creates, max 5 pending outgoing, 60 s after a decline, one challenge per pair', async () => {
  const R = await rig();
  try {
    for (const p of ['hunter', 'cousin', 'rio', 'sam', 'ada', 'ben', 'cy']) await R.sync(p);
    const ch = (to) => R.call('hunter', 'POST', '/__pvp/challenge', { to, stake: { kind: 'glory' } });
    assert.equal((await ch('Rio')).status, 201);
    const fast = await ch('Sam');
    assert.equal(fast.status, 429); assert.equal(fast.body.error, 'slow');
    R.adv(2100); assert.equal((await ch('Rio')).body.error, 'exists');
    for (const n of ['Sam', 'Ada', 'Ben', 'Cy']) { R.adv(2100); assert.equal((await ch(n)).status, 201, n); }
    R.adv(2100);
    const six = await ch('Cousin Joe');
    assert.equal(six.status, 429); assert.equal(six.body.error, 'too_many');
    // decline cooldown
    const inc = (await R.call('rio', 'GET', '/__pvp')).body.incoming[0];
    assert.equal((await R.call('rio', 'POST', '/__pvp/respond', { id: inc.id, action: 'decline' })).status, 200);
    R.adv(2100);
    const again = await ch('Rio');
    assert.equal(again.status, 429); assert.equal(again.body.error, 'cooldown');
    R.adv(60_000); await R.sync('rio');
    assert.equal((await ch('Rio')).status, 201, 'allowed after 60 s');
  } finally { await R.close(); }
});

test('stake eligibility: only common stakes, 10% of the POORER gold, both must hold it, no over-commit', async () => {
  // pure rules
  const rich = cleanHolds(RICH), poor = cleanHolds({ gold: 500, keys: 1, glimmer: 40, gems: { ruby: [1, 0] } });
  assert.equal(stakeCap({ kind: 'gold', amount: 1 }, rich, poor), 50, '10% of the poorer gold');
  assert.equal(stakeCap({ kind: 'keys', amount: 1 }, rich, rich), 3, 'keys capped at 3');
  assert.equal(stakeCap({ kind: 'gem', amount: 1, gem: 'ruby', tier: 1 }, rich, poor), 1);
  assert.equal(stakeCap({ kind: 'glimmer', amount: 1 }, rich, poor), 4);
  const R = await rig();
  try {
    await R.sync('hunter'); await R.sync('cousin', { holds: { gold: 500, keys: 1, glimmer: 40, gems: { ruby: [1, 0] } } });
    const ch = (stake) => { R.adv(2100); return R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', stake }); };
    assert.equal((await ch({ kind: 'gold', amount: 51 })).body.error, 'stake_cap');
    for (const bad of [{ kind: 'skyhearts', amount: 1 }, { kind: 'gem', amount: 1, gem: 'ruby', tier: 3 }, { kind: 'gear', amount: 1 }, { kind: 'sparks', amount: 1 }, { kind: 'gold', amount: 1.5 }, { kind: 'gold', amount: -3 }]) {
      const r = await ch(bad);
      assert.equal(r.status, 400, JSON.stringify(bad)); assert.equal(r.body.error, 'stake');
    }
    assert.equal((await ch({ kind: 'keys', amount: 2 })).body.error, 'stake_cap', 'cousin holds 1 key');
    const ok = await ch({ kind: 'gold', amount: 50 });
    assert.equal(ok.status, 201);
    // hunter's 10,000 gold covers 50; a second pending gold stake to someone else may not exceed what he holds
    await R.sync('rio', { holds: { gold: 1e6, keys: 0, glimmer: 0, gems: {} } });
    await R.sync('hunter', { holds: { gold: 1000, keys: 10, glimmer: 5000, gems: {} } });
    R.adv(2100);
    const over = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Rio', stake: { kind: 'gold', amount: 100 } });
    assert.equal(over.status, 201, '50 + 100 <= 1000');
    // the cousin spends down before accepting: accept re-checks both holdings
    const inc = (await R.call('cousin', 'GET', '/__pvp')).body.incoming[0];
    const acc = await R.call('cousin', 'POST', '/__pvp/respond', { id: inc.id, action: 'accept', holds: { gold: 30, keys: 0, glimmer: 0, gems: {} } });
    assert.equal(acc.status, 400); assert.equal(acc.body.error, 'stake_cap');
  } finally { await R.close(); }
});

test('counter-wager flips the challenge back to the challenger with the new stake', async () => {
  const R = await rig();
  try {
    await R.sync('hunter'); await R.sync('cousin');
    const c = await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', stake: { kind: 'gold', amount: 100 } });
    const k = await R.call('cousin', 'POST', '/__pvp/respond', { id: c.body.challenge.id, action: 'counter', stake: { kind: 'keys', amount: 2 } });
    assert.equal(k.status, 200);
    assert.equal(k.body.challenge.awaiting, 'them');
    const mine = (await R.call('hunter', 'GET', '/__pvp')).body.incoming[0];
    assert.deepEqual(mine.stake, { kind: 'keys', amount: 2 }); assert.equal(mine.status, 'countered'); assert.equal(mine.counterBy, 'Cousin Joe');
    const a = await R.call('hunter', 'POST', '/__pvp/respond', { id: mine.id, action: 'accept', holds: RICH });
    assert.equal(a.status, 200); assert.deepEqual(a.body.duel.stake, { kind: 'keys', amount: 2 });
  } finally { await R.close(); }
});

test('strikes: the server applies unguarded strikes after the grace and honours a reported guard tier', async () => {
  const R = await rig();
  try {
    const { id, sched } = await liveDuel(R);
    const s0 = sched.theirs[0], s1 = sched.theirs[1]; // thrown at hunter
    R.adv(DUEL.countdownMs + s0.hitAt + 10);
    let v = await act(R, 'hunter', id, 1, 0, { guards: [{ n: 0, tier: 'perfect' }] });
    assert.equal(v.body.duel.me.applied, 1); assert.equal(v.body.duel.me.hp, DUEL.hp, 'a parry takes nothing');
    await act(R, 'cousin', id, 1, 0);
    R.adv(s1.hitAt - s0.hitAt + DUEL.reportGraceMs);
    v = await act(R, 'hunter', id, 2, 0);
    assert.equal(v.body.duel.me.applied, 2);
    assert.equal(v.body.duel.me.hp, Math.round((DUEL.hp - strikeTaken(s1, 'none')) * 10) / 10, 'no report: full damage');
    // a report before the telegraph starts is ignored (no pre-claiming parries)
    const late = sched.theirs[5];
    v = await act(R, 'hunter', id, 3, 0, { guards: [{ n: 5, tier: 'perfect' }] });
    R.adv(late.hitAt + DUEL.reportGraceMs);
    await act(R, 'cousin', id, 2, 0);
    v = await act(R, 'hunter', id, 4, 0);
    assert.ok(v.body.duel.events.some((e) => e.k === 'strike' && e.n === 5 && e.tier === 'none'), 'pre-claimed parry ignored');
  } finally { await R.close(); }
});

test('plausibility: dealt is clipped to the token bucket (max DPS, bank, counters), never rejected', async () => {
  const R = await rig();
  try {
    const { id } = await liveDuel(R);
    R.adv(DUEL.countdownMs + 1000);
    const v = await act(R, 'hunter', id, 1, 1e6);
    const want = maxDps(1) + DUEL.skyfall; // 1 s of refill on top of the Skyfall that is ready at the bell
    assert.ok(Math.abs(DUEL.hp - v.body.duel.them.hp - want) < 0.2, `1 s of budget (${want}), got ${DUEL.hp - v.body.duel.them.hp}`);
    assert.ok(v.body.duel.me.clipped > 900_000);
    let seq = 2;
    for (let i = 0; i < 12; i++) { R.adv(1000); await act(R, 'cousin', id, i + 1, 0); await act(R, 'hunter', id, seq++, 0); } // the bank caps at bankS s + one Skyfall
    const before = (await act(R, 'hunter', id, seq++, 0)).body.duel.them.hp;
    const after = (await act(R, 'hunter', id, seq, 1e6)).body.duel.them.hp;
    assert.ok(Math.abs(before - after - bucketCap(1)) < 0.2, `bank cap ${bucketCap(1)}, got ${before - after}`);
    // a retried seq never double-counts
    const dup = (await act(R, 'hunter', id, seq, 1e6)).body.duel.them.hp;
    assert.equal(dup, after);
  } finally { await R.close(); }
});

test('concurrency: simultaneous posts from both players land on exact HP', async () => {
  const R = await rig();
  try {
    const { id } = await liveDuel(R);
    R.adv(DUEL.countdownMs + 4000);
    const posts = [];
    for (let i = 1; i <= 15; i++) { posts.push(act(R, 'hunter', id, i, 7)); posts.push(act(R, 'cousin', id, i, 5)); }
    await Promise.all(posts);
    const d = R.pvp.state().duels[id];
    assert.equal(d.sides.a.dealt + d.sides.a.clipped, 15 * 7);
    assert.equal(d.sides.b.dealt + d.sides.b.clipped, 15 * 5);
    assert.equal(d.sides.b.hp, Math.round((DUEL.hp - d.sides.a.dealt - d.sides.b.taken) * 10) / 10, 'B hp exact');
    assert.equal(d.sides.a.hp, Math.round((DUEL.hp - d.sides.b.dealt - d.sides.a.taken) * 10) / 10, 'A hp exact');
    assert.equal(d.sides.a.dealt, 105, 'within budget: nothing clipped');
  } finally { await R.close(); }
});

test('KO, Elo, escrow settle once, ack, unpaid block (glory still allowed), and ratings file', async () => {
  const R = await rig();
  try {
    const { id } = await liveDuel(R, { kind: 'gold', amount: 200 });
    let seq = 1;
    for (let t = 0; t < 30; t++) {
      R.adv(1000);
      await act(R, 'cousin', id, seq, 0);
      const v = await act(R, 'hunter', id, seq++, 1e6);
      if (v.body.duel.status === 'done') break;
    }
    const v = await R.call('hunter', 'GET', `/__pvp/duel/${id}`);
    assert.equal(v.body.duel.status, 'done'); assert.equal(v.body.duel.result.reason, 'ko'); assert.equal(v.body.duel.result.winner, 'me');
    assert.deepEqual(v.body.duel.result.rating, { me: 16, them: -16 }, 'K=32 at equal ratings');
    const sa = R.pvp.state().settlements;
    assert.deepEqual(sa.hunter.map((s) => [s.id, s.delta]), [[`${id}:W`, 200]]);
    assert.deepEqual(sa.cousin.map((s) => [s.id, s.delta]), [[`${id}:L`, -200]]);
    // settle is idempotent: late posts, a re-fetch and a sweep after the KO write nothing new
    R.adv(500); await act(R, 'hunter', id, seq + 5, 1e6); await act(R, 'cousin', id, seq + 5, 1e6);
    await R.call('cousin', 'GET', `/__pvp/duel/${id}`); R.pvp.sweepAt(R.clock.t + DUEL.ms);
    assert.equal(R.pvp.state().settlements.hunter.length, 1); assert.equal(R.pvp.state().settlements.cousin.length, 1);
    assert.equal(R.pvp.state().players.hunter.w, 1, 'one rating update');
    // the loser owes: wagered duels blocked, glory fine
    R.adv(2100);
    assert.equal((await R.call('cousin', 'POST', '/__pvp/challenge', { to: 'Hunter', stake: { kind: 'gold', amount: 5 } })).body.error, 'unpaid');
    assert.equal((await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', stake: { kind: 'gold', amount: 5 } })).body.error, 'unpaid', 'the winner cannot wager the debtor either');
    R.adv(2100);
    const g = await R.call('cousin', 'POST', '/__pvp/challenge', { to: 'Hunter', stake: { kind: 'glory' } });
    assert.equal(g.status, 201, 'glory is still allowed');
    assert.equal((await R.call('cousin', 'GET', '/__pvp')).body.me.unpaid, true);
    const ack = await R.call('cousin', 'POST', '/__pvp/ack', { ids: [`${id}:L`] });
    assert.equal(ack.body.unpaid, false);
    assert.equal((await R.call('cousin', 'POST', '/__pvp/ack', { ids: [`${id}:L`] })).body.unpaid, false, 'ack is idempotent');
    assert.equal(R.pvp.state().settlements.cousin, undefined);
    const ratings = readRatings(R.dir);
    assert.equal(ratings.hunter.rating, 1016); assert.equal(ratings.cousin.wins, 0); assert.equal(ratings.cousin.losses, 1);
  } finally { await R.close(); }
});

test('time-out: equal HP is a draw that refunds both (delta 0) and moves Elo by 0.5', async () => {
  const R = await rig();
  try {
    const { id } = await liveDuel(R, { kind: 'keys', amount: 1 });
    // both guard every strike perfectly and deal equal damage
    const d = R.pvp.state().duels[id];
    let seq = 1;
    for (let t = 0; t <= DUEL.countdownMs + DUEL.ms + DUEL.reportGraceMs + 1000; t += 1000) {
      R.adv(1000);
      const e = R.clock.t - d.startAt;
      const g = (sched) => sched.filter((s) => s.teleAt <= e).map((s) => ({ n: s.n, tier: 'perfect' }));
      await act(R, 'hunter', id, seq, 10, { guards: g(d.sched.b) });
      await act(R, 'cousin', id, seq++, 10, { guards: g(d.sched.a) });
    }
    const v = (await R.call('hunter', 'GET', `/__pvp/duel/${id}`)).body.duel;
    assert.equal(v.status, 'done'); assert.equal(v.result.reason, 'time'); assert.equal(v.result.winner, null);
    assert.deepEqual(v.result.rating, { me: 0, them: 0 });
    for (const p of ['hunter', 'cousin']) assert.deepEqual(R.pvp.state().settlements[p].map((s) => [s.id, s.delta, s.outcome]), [[`${id}:R`, 0, 'draw']]);
    assert.equal((await R.call('hunter', 'GET', '/__pvp')).body.me.unpaid, false, 'a refund is not a debt');
    assert.equal(Math.round(elo(1000, 1000, 0.5)), 1000);
  } finally { await R.close(); }
});

test('Elo maths: K=32, expected score, symmetric', () => {
  assert.equal(elo(1000, 1000, 1), 1016);
  assert.equal(elo(1000, 1000, 0), 984);
  const up = elo(1200, 1000, 1) - 1200, down = elo(1000, 1200, 0) - 1000;
  assert.ok(Math.abs(up + down) < 1e-9, 'zero-sum');
  assert.ok(Math.abs(up - 32 * (1 - 1 / (1 + 10 ** (-200 / 400)))) < 1e-9);
  assert.ok(elo(1000, 1400, 1) - 1000 > 29, 'an upset pays more');
});

test('disconnect: 10 s of silence after the start forfeits; both silent voids with no rating change', async () => {
  const R = await rig();
  try {
    const { id } = await liveDuel(R, { kind: 'gold', amount: 10 });
    R.adv(DUEL.countdownMs + 5000); await act(R, 'hunter', id, 1, 0);
    R.adv(6000); // cousin silent 11 s after the start
    const v = (await act(R, 'hunter', id, 2, 0)).body.duel;
    assert.equal(v.status, 'done'); assert.equal(v.result.reason, 'forfeit'); assert.equal(v.result.winner, 'me');
    // both silent
    R.adv(2100);
    const { id: id2 } = await liveDuel(R);
    R.adv(DUEL.countdownMs + DUEL.graceMs + 1);
    R.pvp.sweepAt(R.clock.t);
    assert.equal(R.pvp.state().duels[id2].status, 'void');
    assert.equal(R.pvp.state().duels[id2].result.rating.a, 0);
  } finally { await R.close(); }
});

test('ghost duel: offline target only, wager needs their opt-in, result capped, abandon = loss, target notified', async () => {
  const R = await rig();
  try {
    await R.sync('hunter'); await R.sync('cousin');
    assert.equal((await R.call('hunter', 'POST', '/__pvp/ghost', { to: 'Cousin Joe', stake: { kind: 'glory' } })).body.error, 'online');
    R.adv(60_000); await R.sync('hunter');
    assert.equal((await R.call('hunter', 'POST', '/__pvp/ghost', { to: 'Cousin Joe', stake: { kind: 'gold', amount: 10 } })).body.error, 'no_ghost_wagers');
    const g = await R.call('hunter', 'POST', '/__pvp/ghost', { to: 'Cousin Joe', mode: 'fair', stake: { kind: 'glory' } });
    assert.equal(g.status, 201); assert.equal(g.body.duel.status, 'live'); assert.equal(g.body.duel.them.ghost, true);
    const id = g.body.duel.id;
    R.adv(DUEL.countdownMs + 8000);
    const r = await R.call('hunter', 'POST', `/__pvp/duel/${id}/result`, { myHp: 1500, theirHp: 0, dealt: 1e9, taken: 0, ms: 8000 });
    const v = r.body.duel;
    assert.ok(v.them.hp > 0, 'an implausible KO is clipped');
    assert.ok(v.me.hp < DUEL.hp, 'the ghost crew always lands');
    assert.equal(v.result.reason, 'forfeit', 'left early without a KO');
    const n = (await R.call('cousin', 'GET', '/__pvp')).body.notices;
    assert.equal(n.length, 1); assert.equal(n[0].vs, 'Hunter'); assert.equal(n[0].outcome, 'win');
    // opt-in ghost wager, abandoned
    await R.sync('cousin', { ghostWagers: true }); R.adv(60_000); await R.sync('hunter');
    const g2 = await R.call('hunter', 'POST', '/__pvp/ghost', { to: 'Cousin Joe', stake: { kind: 'gold', amount: 10 } });
    assert.equal(g2.status, 201);
    R.adv(DUEL.countdownMs + DUEL.ms + DUEL.ghostAbandonMs + 1);
    R.pvp.sweepAt(R.clock.t);
    const d2 = R.pvp.state().duels[g2.body.duel.id];
    assert.equal(d2.result.reason, 'abandon'); assert.equal(d2.result.winner, 'b');
    assert.equal(R.pvp.state().settlements.hunter.find((s) => s.duelId === d2.id).delta, -10);
    const retry = await R.call('hunter', 'POST', `/__pvp/duel/${d2.id}/result`, { myHp: 1500, theirHp: 0, dealt: 1500, taken: 0, ms: 60_000 });
    assert.equal(retry.body.duel.result.winner, 'them', 'a late result cannot overturn the abandon');
    assert.equal(R.pvp.state().settlements.hunter.filter((s) => s.duelId === d2.id).length, 1, 'settled once');
  } finally { await R.close(); }
});

test('emotes: known ids only, at most one per 3 s per side', async () => {
  const R = await rig();
  try {
    const { id } = await liveDuel(R);
    R.adv(DUEL.countdownMs + 100);
    await act(R, 'hunter', id, 1, 0, { emote: 'gg' });
    R.adv(1000); await act(R, 'hunter', id, 2, 0, { emote: 'oof' });
    R.adv(100); await act(R, 'hunter', id, 3, 0, { emote: '<script>' });
    R.adv(2000); await act(R, 'hunter', id, 4, 0, { emote: 'nice' });
    const ev = (await act(R, 'cousin', id, 1, 0)).body.duel.events.filter((e) => e.k === 'emote').map((e) => e.id);
    assert.deepEqual(ev, ['gg', 'nice']);
  } finally { await R.close(); }
});

test('persistence: survives a restart; a corrupt file is moved aside and the module starts empty', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skypvp-'));
  const R = await rig({ dir });
  await R.sync('hunter'); await R.sync('cousin');
  await R.call('hunter', 'POST', '/__pvp/challenge', { to: 'Cousin Joe', stake: { kind: 'glory' } });
  R.pvp.flush(); await R.close();
  const R2 = await rig({ dir });
  try { assert.equal((await R2.call('cousin', 'GET', '/__pvp')).body.incoming.length, 1, 'challenge survived'); } finally { R2.pvp.flush(); await R2.close(); }
  writeFileSync(join(dir, 'pvp.json'), '{"v":1,"players":');
  const R3 = await rig({ dir });
  try {
    assert.equal((await R3.call('cousin', 'GET', '/__pvp')).status, 200);
    assert.ok(readdirSync(dir).some((f) => f.startsWith('pvp.json.corrupt-')), 'moved aside');
    R3.pvp.flush();
    assert.ok(JSON.parse(readFileSync(join(dir, 'pvp.json'), 'utf8')).v === 1, 'rewritten whole');
  } finally { await R3.close(); }
  assert.ok(!readdirSync(dir).some((f) => f.endsWith('.tmp')), 'no temp files left');
});

test('bounded memory: the player registry, the duel log and finished duels are capped', async () => {
  process.env.SKYREACH_PVP_PLAYERS_MAX = '20';
  const mod = await import(`./pvp.mjs?cap=${Date.now()}`);
  delete process.env.SKYREACH_PVP_PLAYERS_MAX;
  const R = await rig({ factory: mod.createPvp });
  try {
    for (let i = 0; i < 40; i++) { await R.call(`p${i}`, 'POST', '/__pvp/sync', { stats: STATS(), holds: RICH }); R.adv(10); }
    assert.ok(Object.keys(R.pvp.state().players).length <= 20);
    const { id } = await liveDuel(R);
    R.adv(DUEL.countdownMs + 1);
    for (let i = 1; i <= 260; i++) { R.adv(60); await act(R, 'hunter', id, i, 0.01, { emote: 'gg' }); if (i % 50 === 0) await act(R, 'cousin', id, i, 0); }
    assert.ok(R.pvp.state().duels[id].log.length <= 200);
    R.adv(DUEL.ms + 5000); R.pvp.sweepAt(R.clock.t);
    assert.equal(R.pvp.state().duels[id].status, 'void', 'both went silent mid-fight');
    R.pvp.sweepAt(R.clock.t + 10 * 60_000 + 1);
    assert.equal(R.pvp.state().duels[id], undefined, 'finished duels are dropped after 10 min');
    assert.ok(R.pvp.state().players.hunter.history.length <= 20);
  } finally { await R.close(); }
});

test('Daily Sky Trial: one seed per day, one ranked run per player, implausible scores refused, top 20, ghost fetch', async () => {
  const R = await rig();
  try {
    const t = (await R.call('hunter', 'GET', '/__pvp/trial')).body;
    assert.equal(t.day, '2026-11-14');
    assert.deepEqual(t.trial, trialOf('2026-11-14'), 'same trial for everyone');
    assert.equal(t.me.played, false);
    assert.equal((await R.call('hunter', 'POST', '/__pvp/trial', { score: trialMaxScore(t.trial) + 1, inputs: '' })).body.error, 'implausible');
    assert.equal((await R.call('hunter', 'POST', '/__pvp/trial', { score: 10, inputs: 'a<b' })).body.error, 'inputs');
    const r = await R.call('hunter', 'POST', '/__pvp/trial', { score: 1800, dealt: 1800, ms: 60000, inputs: '5t5t9g' });
    assert.equal(r.body.rank, 1);
    assert.equal((await R.call('hunter', 'POST', '/__pvp/trial', { score: 1900, inputs: '' })).body.error, 'played');
    for (let i = 0; i < 25; i++) await R.call(`q${i}`, 'POST', '/__pvp/trial', { score: 100 + i, inputs: 't' });
    const b = (await R.call('cousin', 'GET', '/__pvp/trial')).body.board;
    assert.equal(b.length, 20); assert.equal(b[0].name, 'Hunter'); assert.equal(b[19].score, 106);
    const gh = await R.call('cousin', 'GET', '/__pvp/trial/ghost?rank=1');
    assert.equal(gh.body.inputs, '5t5t9g');
    R.adv(86_400_000);
    assert.equal((await R.call('hunter', 'GET', '/__pvp/trial')).body.me.played, false, 'a new day, a new run');
  } finally { await R.close(); }
});

test('schedule: deterministic, GOOD never narrower than 110 ms, tiers mostly easy/normal, kinds from class + crew', () => {
  const a = makeSchedule(42, STATS('seeker'), 1), b = makeSchedule(42, STATS('seeker'), 1);
  assert.deepEqual(a, b);
  const big = []; for (let s = 1; s < 60; s++) big.push(...makeSchedule(s, STATS(['breaker', 'captain', 'seeker', 'stormcaller'][s % 4]), 1));
  assert.ok(big.every((s) => s.good >= 110 && s.perfect < s.good));
  const hard = big.filter((s) => s.tier === 'hard').length / big.length;
  assert.ok(hard > 0.1 && hard < 0.32, `hard share ${hard}`);
  assert.ok(big.every((s) => s.hitAt - s.teleAt >= TIERS[s.tier].tele[0] - 10 || s.twist === 'feint' || s.twist === 'double2'));
  assert.ok(makeSchedule(1, STATS('seeker'), 1).every((s) => ['volley', 'venom', 'strike'].includes(s.kind)), 'seeker + crew1/crew2 kinds');
  for (let i = 1; i < a.length; i++) assert.ok(a[i].hitAt > a[i - 1].hitAt, 'ordered');
  assert.ok(existsSync(new URL('./pvp.mjs', import.meta.url)));
});

/** Hunter KOs Cousin Joe in a live glory duel. */
async function koDuel(R) {
  const { id } = await liveDuel(R);
  let seq = 1;
  for (let t = 0; t < 30; t++) {
    R.adv(1000);
    await act(R, 'cousin', id, seq, 0);
    if ((await act(R, 'hunter', id, seq++, 1e6)).body.duel.status === 'done') break;
  }
  return id;
}

test('identity: cards and duel sides carry ident (ctx.identityOf) and the rated rank; sync me has peak, streak and the season', async () => {
  const IDS = { hunter: { portraitId: 'boss-6', titleId: 'bane-6', nameColorId: 'ember', seasonFrameId: null } };
  const R = await rig({ identityOf: (slug) => IDS[slug] ?? null });
  try {
    const { id } = await liveDuel(R);
    const v = await R.call('cousin', 'GET', `/__pvp/duel/${id}`);
    assert.deepEqual(v.body.duel.them.ident, IDS.hunter, 'the duel view carries the opponent identity');
    assert.equal(v.body.duel.me.ident, null);
    assert.equal(v.body.duel.them.rank, null, 'nobody is ranked before a first duel');
    let seq = 1;
    for (let t = 0; t < 30; t++) { R.adv(1000); await act(R, 'cousin', id, seq, 0); if ((await act(R, 'hunter', id, seq++, 1e6)).body.duel.status === 'done') break; }
    const h = (await R.call('hunter', 'GET', '/__pvp')).body.me, c = (await R.call('cousin', 'GET', '/__pvp')).body.me;
    assert.deepEqual([h.rank, h.peak, h.streak, h.bestStreak], [1, 1016, 1, 1]);
    assert.deepEqual([c.rank, c.peak, c.streak], [2, 1000, 0], 'a loss resets the streak; peak never falls');
    assert.equal(h.season.n, seasonOf(T0)); assert.equal(h.season.games, 1); assert.equal(h.season.tier, 'fledgling', '1016 is below Gale');
    assert.equal(h.season.endsAt - h.season.startsAt, SEASON.ms);
    const card = (await R.call('cousin', 'GET', '/__pvp/players?name=Hunter')).body.player;
    assert.deepEqual([card.rank, card.ident?.titleId, card.streak, card.peak], [1, 'bane-6', 1, 1016]);
  } finally { await R.close(); }
});

test('seasons: lazy rollover keeps a frame per tier reached + placements, soft-resets ratings halfway, survives a restart', async () => {
  const R = await rig();
  try {
    await koDuel(R);
    const n = seasonOf(R.clock.t), hp = R.pvp.state().players.hunter;
    hp.rating = 1260; hp.sPeak = 1260; // a strong season (the Elo path to it is tested above)
    assert.equal(seasonTier(1260), 'tempest'); assert.equal(seasonTier(1099), 'fledgling'); assert.equal(seasonTier(1400), 'skyborn'); assert.equal(seasonTier(1650), 'apex');
    assert.deepEqual(R.pvp.framesAt(R.clock.t, 'hunter'), [], 'no frame while the season runs');
    R.clock.t = seasonStart(n + 1) + 3_600_000; // the next season: the first request closes the old one
    const me = (await R.call('hunter', 'GET', '/__pvp')).body.me;
    assert.deepEqual(me.awards, [{ season: n, tier: 'tempest', place: 1, peak: 1260 }]);
    assert.equal(me.rating, 1130, 'soft reset: halfway back to 1000');
    assert.deepEqual([me.season.n, me.season.games, me.season.tier], [n + 1, 0, null]);
    const cz = R.pvp.state().players.cousin;
    assert.deepEqual(cz.awards, [{ season: n, tier: 'fledgling', place: 2, peak: 1000 }], 'every duellist keeps at least the Fledgling frame');
    assert.equal(Math.round(cz.rating), 992);
    assert.deepEqual(R.pvp.framesAt(R.clock.t, 'hunter'), [`s${n}-tempest`]); assert.deepEqual(R.pvp.framesAt(R.clock.t, 'cousin'), [`s${n}-fledgling`]);
    assert.equal(frameId({ season: 3, tier: 'gale' }), 's3-gale');
    assert.deepEqual(R.pvp.ratingsAt(R.clock.t), { hunter: 1130, cousin: 992 }, 'ratings() = rated players, after the rollover');
    assert.equal(readRatings(R.dir).hunter.rating, 1130, 'the ratings file follows the reset');
    // a season with no duels: ratings ease further, nobody gains an award, the old frame stays
    R.clock.t = seasonStart(n + 2) + 1000;
    await R.call('hunter', 'GET', '/__pvp');
    assert.equal(R.pvp.state().players.hunter.awards.length, 1);
    assert.equal(Math.round(R.pvp.state().players.hunter.rating), 1065);
    assert.equal(R.pvp.state().seasons[0].season, n + 1); assert.deepEqual(R.pvp.state().seasons[1].top.map((x) => x.slug), ['hunter', 'cousin']);
    R.pvp.flush();
    const R2 = await rig({ dir: R.dir });
    try {
      R2.clock.t = R.clock.t;
      assert.deepEqual(R2.pvp.framesAt(R2.clock.t, 'hunter'), [`s${n}-tempest`], 'awards survive a restart');
      assert.equal(R2.pvp.state().season, n + 2);
    } finally { await R2.close(); }
  } finally { await R.close(); }
});

test('seasons: a pvp.json from before seasons starts counting now, with no awards; a lone duellist gets no placement', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skypvp-'));
  writeFileSync(join(dir, 'pvp.json'), JSON.stringify({ v: 1, next: 5, players: { hunter: { name: 'Hunter', seen: T0, stats: STATS(), holds: RICH, ghostWagers: false, rating: 1500, w: 30, l: 0, d: 0, reached: T0, recent: [], history: [], notices: [] } }, challenges: {}, duels: {}, settlements: {}, trials: {} }));
  const R = await rig({ dir });
  try {
    const me = (await R.call('hunter', 'GET', '/__pvp')).body.me;
    assert.deepEqual([me.awards, me.peak, me.season.n, me.season.games, me.streak], [[], 1500, seasonOf(T0), 0, 0], 'old records get the new fields');
    R.pvp.state().players.hunter.sGames = 1; R.pvp.state().players.hunter.sPeak = 1500;
    R.clock.t = seasonStart(seasonOf(T0) + 1) + 1;
    const after = (await R.call('hunter', 'GET', '/__pvp')).body.me;
    assert.deepEqual(after.awards, [{ season: seasonOf(T0), tier: 'skyborn', place: null, peak: 1500 }]);
  } finally { await R.close(); }
});

// ---------- v0.2 stats: allies and pets (the client, app.ts, posts crew = ally ids and dragon = the pet id; ids only, no levels or tiers) ----------
const V2 = (over = {}) => ({ classId: 'seeker', crew: ['dagny', 'nix'], abilities: ['overdrive'], power: 200, bestFloor: 60, dragon: 'vesper', ...over });

test('stats v0.2: ally and pet ids are kept, v0.1 crew and dragon ids still work, anything else is dropped', () => {
  assert.deepEqual(cleanStats(V2()).crew, ['dagny', 'nix']);
  assert.equal(cleanStats(V2()).dragon, 'vesper');
  assert.deepEqual(cleanStats(V2({ crew: ['crew1', 'brann', 'crew1', 'brann'], dragon: 'drake' })), { ...cleanStats(V2()), crew: ['crew1', 'brann'], dragon: 'drake' }, 'v0.1 ids, de-duplicated');
  assert.deepEqual(cleanStats(V2({ crew: ['bogus', 'constructor', '__proto__', ['brann'], 7, null, 'sorrel'], dragon: 'bogus' })).crew, ['sorrel'], 'unknown ids, prototype keys and non-strings are dropped');
  assert.equal(cleanStats(V2({ dragon: 'bogus' })).dragon, null);
  assert.equal(cleanStats(V2({ dragon: null })).dragon, null);
  assert.equal(cleanStats(V2({ crew: Object.keys(ALLY_KINDS) })).crew.length, 5, 'at most 5 squad ids');
  assert.deepEqual(Object.keys(ALLY_KINDS).sort(), ['astra', 'brann', 'corin', 'dagny', 'hale', 'kesh', 'lumen', 'marro', 'nix', 'sela', 'sorrel', 'wren'], 'the 12 v0.2 allies');
  for (const [crew, ally] of [['crew1', 'brann'], ['crew2', 'wren'], ['crew3', 'lumen'], ['crew4', 'kesh'], ['crew5', 'astra']]) assert.equal(ALLY_KINDS[ally], CREW_KINDS[crew], `${ally} keeps ${crew}'s kind`);
});

test('stats v0.2: a sync round-trips allies and the pet, and the ghost throws the allies kinds', async () => {
  const R = await rig();
  try {
    await R.sync('hunter', { stats: V2() });
    assert.equal((await R.call('cousin', 'POST', '/__pvp/sync', { stats: V2({ classId: 'seeker', crew: ['dagny', 'nix', 'bogus'], dragon: 'vesper' }), holds: RICH })).status, 200);
    const card = (await R.call('hunter', 'GET', '/__pvp/players?name=Cousin%20Joe')).body.player;
    assert.deepEqual(card.crew, ['dagny', 'nix'], 'the card shows the allies');
    assert.deepEqual([R.pvp.state().players.cousin.stats.crew, R.pvp.state().players.cousin.stats.dragon], [['dagny', 'nix'], 'vesper']);
    R.adv(60_000); await R.sync('hunter', { stats: V2() });
    const g = await R.call('hunter', 'POST', '/__pvp/ghost', { to: 'Cousin Joe', mode: 'fair', stake: { kind: 'glory' } });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    assert.deepEqual([g.body.duel.them.crew, g.body.duel.them.dragon], [['dagny', 'nix'], 'vesper'], 'the ghost keeps its allies and pet');
    const kinds = new Set((await R.call('hunter', 'GET', `/__pvp/duel/${g.body.duel.id}`)).body.duel.sched.theirs.map((x) => x.kind));
    assert.ok([...kinds].every((k) => ['volley', 'venom', 'charge'].includes(k)) && kinds.has('charge'), `seeker + dagny (charge) + nix (venom): ${[...kinds]}`);
  } finally { await R.close(); }
});

test('schedule: allies change what the ghost throws; no allies and unknown ids are the class alone', () => {
  const none = makeSchedule(7, { ...V2(), crew: [] }, 1), withAllies = makeSchedule(7, V2(), 1), junk = makeSchedule(7, { ...V2(), crew: ['bogus'] }, 1);
  assert.notDeepEqual(withAllies.map((x) => x.kind), none.map((x) => x.kind), 'allies add kinds to the pool');
  assert.deepEqual(junk, none, 'an unknown id adds nothing');
  assert.deepEqual(makeSchedule(7, V2(), 1), withAllies, 'still deterministic');
  assert.ok(none.every((x) => ['volley', 'venom'].includes(x.kind)) && withAllies.some((x) => x.kind === 'charge'));
});
