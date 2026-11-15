// Sky Siege client (src/app/raid-client.ts) + its agreement with the server module (tools/serve/raid.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { floorHp } from '../../src/core/balance';
import {
  AppliedMail, AttackSim, BOSS_MOVES, BatchSender, RaidDefense, bossPlan, FeedCursor, GhostPlayer, backoff, badgeCount, bestClassFor, cacheProgress, exact, platesLeft, pollDelay, raidApi, rewardText,
  type Batch, type HitAnswer, type Out, type PartView, type RaidRules, type RaidState, type RaidStats, type Weather,
} from '../../src/app/raid-client';
// The server's own numbers: the client must agree with them, never restate them.
const server = (await import('../../../tools/serve/raid.mjs' as string)) as {
  RULES: RaidRules & Record<string, unknown>; WEATHERS: Weather[]; hpCeil(f: number): number; capAt(s: RaidStats, sec: number): { taps: number; tap: number; crew: number };
};
const rules: RaidRules = { ...server.RULES, pollLobbyMs: server.RULES.pollLobbyMs } as RaidRules;
const neutral: Weather = { id: 'x', name: 'x', text: '', tap: { plating: 1, frame: 1, heartstone: 1 }, crew: { plating: 1, frame: 1, heartstone: 1 } };
const parts = (p = 300, f = 400, h = 300): PartView[] => [
  { id: 'plating', name: 'Plating', max: p, hp: p }, { id: 'frame', name: 'Frame', max: f, hp: f }, { id: 'heartstone', name: 'Heartstone', max: h, hp: h }];
const stats = (o: Partial<RaidStats> = {}): RaidStats => ({ tapDamage: 10, crewDps: 5, critChance: 0, critMult: 5, classId: 'breaker', displayName: 'Ana', bestFloor: 30, ...o });

test('server hpCeil bounds every floor\'s HP (balance.ts), without being loose', () => {
  for (let f = 1; f <= 400; f++) {
    assert.ok(server.hpCeil(f) >= floorHp(f), `floor ${f}`);
    // v0.3: one uniform bound covers floors from a Warden body (1.3 normal enemies) to the biggest Shadow round (6.75 x 1.25), so
    // its looseness is that spread (8x), not the v0.2 floor's 5x (5 Sentinels per floor, Guardians <= 2).
    assert.ok(server.hpCeil(f) <= 8 * floorHp(f) + 1e-9 * floorHp(f), `floor ${f} not loose`);
  }
});

test('taps: at most 20 counted per second, combo grows +1% per quick hit and caps at x1.5, crits use critMult', () => {
  const sim = new AttackSim(stats({ critChance: 0.5 }), rules, neutral, parts(1e9, 1e9, 1e9), 1000, 'a', (() => { let i = 0; return () => (i++ % 2 ? 0.9 : 0.1); })());
  let n = 0;
  for (let t = 1000; t < 2000; t += 10) if (sim.tap(t)) n++; // 100 attempts in 1 s
  assert.equal(n, rules.tapsPerSecondMax);
  assert.equal(sim.tap(1995), null, 'the oldest of the last 20 (t=1000) is under 1 s old');
  assert.ok(sim.tap(2000), 'a second after it the window has room again');
  const fast = new AttackSim(stats(), rules, neutral, parts(1e9, 1e9, 1e9), 0);
  let last = null;
  for (let t = 0; t < 30_000; t += 100) last = fast.tap(t) ?? last;
  assert.equal(fast.comboMult(), rules.comboMax);
  assert.equal(last!.raw, 10 * rules.comboMax);
  const slow = new AttackSim(stats(), rules, neutral, parts(), 0);
  slow.tap(0); slow.tap(rules.comboWindowMs + 1);
  assert.equal(slow.combo, 1, 'a pause resets the combo');
  const crit = new AttackSim(stats({ critChance: 1 }), rules, neutral, parts(), 0);
  assert.deepEqual([crit.tap(0)!.crit, crit.tap(1)!.raw], [true, 10 * 5 * (1 + rules.comboStep)]);
  assert.equal(crit.tap(30_000), null, 'time up');
});

test('honest maximum play stays inside the server\'s plausibility bound', () => {
  const st = stats({ tapDamage: 1e6, crewDps: 3e5, critChance: 0.25, critMult: 7 });
  let seed = 7; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const sim = new AttackSim(st, rules, neutral, parts(1e30, 1e30, 1e30), 0, 'a', rng);
  let tapRaw = 0, crewRaw = 0;
  for (let t = 0; t <= 30_000; t += 50) { const r = sim.tap(t); if (r) tapRaw += r.raw; }
  for (let t = 100; t <= 30_000; t += 100) sim.crew(0.1, t);
  const b = sim.take(); crewRaw = b.crew;
  const cap = server.capAt(st, 30);
  assert.ok(b.taps <= cap.taps && tapRaw <= cap.tap && crewRaw <= cap.crew * (1 + 1e-9), `${tapRaw} <= ${cap.tap}, ${crewRaw} <= ${cap.crew}`);
  assert.ok(tapRaw > cap.tap / 3, 'and the bound is not absurdly loose');
});

test('part multipliers and weather drive the predicted damage; overflow predicts the next part', () => {
  const w = server.WEATHERS.find((x) => x.id === 'galeplate')!;
  const sim = new AttackSim(stats({ classId: 'breaker' }), rules, w, parts(30, 400, 300), 0);
  const r = sim.tap(0)!;
  assert.equal(r.part, 'plating');
  assert.ok(Math.abs(r.eff - 10 * 1.5 * 0.7) < 1e-9, 'Breaker x1.5 vs Plating, Gale-Forged taps x0.7');
  sim.tap(100); sim.tap(200);
  assert.equal(sim.part(), 'frame', '31.5 predicted damage broke the 30 HP Plating');
  assert.equal(sim.crew(1, 1300), 5 * 1 * 1, 'Breaker x1 vs Frame, crew x1');
  assert.equal(bestClassFor('heartstone', rules), 'stormcaller');
  assert.equal(bestClassFor('frame', rules), 'captain');
});

test('batches: take() empties the accumulators with rising seq and a hit sample of at most 40; ack moves prediction to truth', () => {
  const sim = new AttackSim(stats(), rules, neutral, parts(1000, 1000, 1000), 0, 'att');
  for (let t = 0; t < 2000; t += 40) sim.tap(t);
  sim.crew(2, 2000);
  const b1 = sim.take();
  assert.deepEqual([b1.attackId, b1.seq, b1.taps, b1.crew], ['att', 1, 40, 10]);
  assert.ok(b1.hits.length <= 40 && b1.hits.every((h, i) => i === 0 || h[0] >= b1.hits[i - 1][0]), 'sorted by time');
  assert.equal(sim.idle(), true, 'nothing new since the batch: the UI skips sending it');
  const b2 = sim.take();
  assert.deepEqual([b2.seq, b2.taps, b2.tap, b2.crew, b2.hits.length], [2, 0, 0, 0, 0]);
  const predicted = sim.parts()[0].hp;
  assert.ok(predicted < 1000);
  sim.ack(1, [{ ...parts()[0], hp: 900 }, parts()[1], parts()[2]].map((p, i) => (i ? { ...p, max: 1000, hp: 1000 } : { ...p, max: 1000 })));
  assert.equal(sim.parts()[0].hp, 900, 'after the answer the server is the truth');
  assert.equal(sim.pendingEff(), 0);
});

test('BatchSender: strict order, a failed batch is retried with the SAME seq, a rejected one is dropped', async () => {
  const seen: number[] = [], answered: number[] = [];
  let fail = 2;
  const send = async (b: Batch): Promise<Out<HitAnswer>> => {
    seen.push(b.seq);
    if (b.seq === 2 && fail-- > 0) return { ok: false, reason: 'offline' };
    if (b.seq === 4) return { ok: false, reason: 'rejected', error: 'settled' };
    return { ok: true, data: { applied: b.tap, capped: false, dup: false, siege: null, last: null } };
  };
  const s = new BatchSender(send, (_a, b) => answered.push(b.seq), async () => undefined);
  const mk = (seq: number): Batch => ({ attackId: 'a', seq, taps: 1, tap: seq, crew: 0, hits: [] });
  void s.push(mk(1)); void s.push(mk(2)); void s.push(mk(3)); await s.push(mk(4));
  await s.flush();
  assert.deepEqual(seen, [1, 2, 2, 2, 3, 4]);
  assert.deepEqual(answered, [1, 2, 3]);
  assert.equal(s.queued, 0);
});

test('polling: 1.5 s only in an attack, slower in the lobby, slowest for the badge; errors back off to 60 s', () => {
  assert.equal(pollDelay('attack', rules, 0), 1500);
  assert.equal(pollDelay('lobby', rules, 0), 10_000);
  assert.equal(pollDelay('badge', rules, 0), 60_000);
  assert.equal(pollDelay('attack', rules, 2), 6000);
  assert.equal(backoff(1500, 20), 60_000);
});

const baseState = (o: Partial<RaidState> = {}): RaidState => ({
  serverTime: 0, player: 'ana', displayName: 'Ana', clanId: 1, role: 'member', canSound: false, rules, week: { index: 1, endsAt: 1 }, weather: neutral,
  horns: { held: 0, max: 2, refillAt: 1 }, tier: { next: 1, maxCleared: 0, max: 6 }, charges: { left: 2, cap: 3, refillAt: 1 }, siege: null, board: [], caches: null,
  attackers: [], feed: { seq: 0, items: [] }, mail: [], coins: 0, keys: {}, badges: { topClimber: 0, skybreaker: 0 }, bestAttack: 0, shop: [], altitude: null, stars: null, last: null, myAttack: null, ...o,
});

test('badge = unclaimed mail + can attack + can sound', () => {
  const m = (id: string, claimedAt: number | null) => ({ id, at: 0, kind: 'cache' as const, title: '', items: [], claimedAt });
  assert.equal(badgeCount(null), 0);
  assert.equal(badgeCount(baseState({ mail: [m('a', null), m('b', 5)] })), 1);
  assert.equal(badgeCount(baseState({ siege: { parts: parts() } as unknown as RaidState['siege'] })), 1);
  assert.equal(badgeCount(baseState({ canSound: true, charges: { left: 0, cap: 3, refillAt: 0 } })), 1);
});

test('AppliedMail gives each mail\'s items to the game once, across a lost answer and a retried claim', () => {
  let saved: string | null = null;
  const store = { get: () => saved, set: (v: string) => { saved = v; } };
  const a = new AppliedMail(store);
  const gold = { kind: 'gold' as const, minutes: 5 };
  assert.deepEqual(a.take({ claimed: [{ id: 'm1', items: [gold] }], already: [] }), [gold]);
  const again = new AppliedMail(store); // a reload
  assert.deepEqual(again.take({ claimed: [], already: [{ id: 'm1', items: [gold] }, { id: 'm2', items: [gold] }] }), [gold], 'm2 lost its first answer; m1 was applied');
  const broken = new AppliedMail({ get: () => '{nope', set: () => { throw new Error('quota'); } });
  assert.deepEqual(broken.take({ claimed: [{ id: 'x', items: [gold] }], already: [] }), [gold], 'bad storage never blocks a claim');
});

test('FeedCursor returns each feed item once; GhostPlayer replays on the fight clock', () => {
  const f = new FeedCursor();
  const it = (seq: number) => ({ seq, displayName: 'Ben', classId: 'captain', amount: seq, crit: false, part: 'plating' as const, at: 0 });
  assert.equal(f.take({ seq: 2, items: [it(1), it(2)] }).length, 2);
  assert.deepEqual(f.take({ seq: 3, items: [it(2), it(3)] }).map((x) => x.seq), [3]);
  assert.equal(f.take({ seq: 1, items: [it(1)] }).length, 1, 'a restarted host (seq went back) is followed');
  const g = new GhostPlayer({ displayName: 'Ben', classId: 'captain', at: 0, total: 9, hits: [[900, 3, 0], [100, 1, 0], [500, 2, 1]] });
  assert.deepEqual(g.due(400).map((h) => h[1]), [1]);
  assert.deepEqual(g.due(1000).map((h) => h[1]), [2, 3]);
  assert.deepEqual(g.due(5000), []);
});

test('cache track progress and reward text', () => {
  const s = baseState({ caches: { reached: 1, damage: 15, track: [{ i: 0, share: 0.005, at: 10, items: [] }, { i: 1, share: 0.01, at: 20, items: [] }] } });
  assert.deepEqual(cacheProgress(s), { reached: 1, total: 2, next: { i: 1, at: 20, progress: 0.5 } });
  assert.equal(rewardText({ kind: 'gearKey', rarity: 'rare', amount: 1 }), 'rare gear cache + key');
  assert.equal(rewardText({ kind: 'gem', tier: 3, amount: 3 }), '3 tier-3 gems');
  assert.equal(rewardText({ kind: 'skyhearts', amount: 4 }), '+4 Skyhearts');
  assert.equal(rewardText({ kind: 'embers', amount: 1 }), '+1 Ember');
  assert.equal(exact(4_606_461.4), '4,606,461');
  assert.deepEqual([platesLeft(100, 100), platesLeft(60.1, 100), platesLeft(60, 100), platesLeft(0.01, 100), platesLeft(0, 100)], [5, 4, 3, 1, 0]);
});

test('raidApi maps host answers to reasons and never throws', async () => {
  const resp = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const answers: Record<string, Response | Error> = {
    '/__raid/state?after=0': resp(200, { serverTime: 1 }), '/__raid/horn': resp(403, { error: 'not_allowed' }),
    '/__raid/attack/start': resp(404, { error: 'no_raid' }), '/__raid/claim': new Error('offline'), '/__raid/shop': resp(503, { error: 'busy' }),
  };
  const api = raidApi({ fetch: async (u) => { const a = answers[u]; if (a instanceof Error) throw a; return a; } });
  assert.deepEqual(await api.state(), { ok: true, data: { serverTime: 1 } });
  assert.deepEqual(await api.horn(stats()), { ok: false, reason: 'rejected', status: 403, error: 'not_allowed', body: { error: 'not_allowed' } });
  assert.equal(((await api.start(stats())) as { reason: string }).reason, 'off');
  assert.equal(((await api.claim()) as { reason: string }).reason, 'offline');
  assert.equal(((await api.shop('x')) as { reason: string }).reason, 'busy');
});

test('the Colossus strikes back: a GIANT SLAM every other move (1.4 s wind-up), other moves between, all inside the 30 s, deterministic', () => {
  const ms = server.RULES.attackSeconds * 1000, a = bossPlan('a1b2c3', ms);
  assert.deepEqual(bossPlan('a1b2c3', ms), a, 'same seed, same plan');
  assert.notDeepEqual(bossPlan('zz9', ms).map((s) => s.move), [], 'another seed plans too');
  const moves = a.filter((s) => s.first);
  assert.equal(moves[0].move, 'slam');
  moves.forEach((m, i) => assert.equal(m.move === 'slam', i % 2 === 0, `move ${i}`));
  assert.ok(moves.some((m) => m.move !== 'slam'), 'not one note');
  assert.ok(moves.length >= 5, `${moves.length} moves in 30 s`);
  for (const s of a) { assert.ok(s.hitAt < ms - 500 && s.hitAt > s.teleAt); if (s.move === 'slam') assert.equal(s.hitAt - s.teleAt, 1400); }
  for (let i = 1; i < a.length; i++) assert.ok(a[i].hitAt > a[i - 1].hitAt, 'landings in order');
});

test('block: PERFECT takes nothing, GOOD a little, open takes it all; a whiff locks GUARD; 0 HP = down for good', () => {
  const slam = { move: 'slam' as const, teleAt: 1000, hitAt: 2400, first: true }, sweep = { move: 'sweep' as const, teleAt: 4000, hitAt: 4800, first: true };
  const slam2 = { move: 'slam' as const, teleAt: 6000, hitAt: 7400, first: true }, slam3 = { move: 'slam' as const, teleAt: 9000, hitAt: 10400, first: true };
  const d = new RaidDefense([slam, sweep, slam2, slam3], { perfect: 0.09, good: 0.2 });
  assert.equal(d.current(900), null);
  assert.equal(d.current(1500), slam, 'the slam winds up');
  assert.deepEqual(d.guard(2430), { tier: 'perfect', s: slam });
  assert.equal(d.current(2430), null, 'a blocked landing stops its telegraph');
  assert.deepEqual(d.step(2400), [{ k: 'land', s: slam, tier: 'perfect', taken: 0, hp: 1 }]);
  assert.deepEqual(d.guard(4650), { tier: 'good', s: sweep });
  const [g] = d.step(4800);
  assert.ok(g.k === 'land' && g.tier === 'good' && Math.abs(g.taken - BOSS_MOVES.sweep.dmg * BOSS_MOVES.sweep.good) < 1e-9);
  assert.deepEqual(d.guard(5500), { tier: 'whiff', s: null }, 'nothing near: a whiff');
  assert.deepEqual(d.guard(6000), { tier: 'locked', s: null }, 'locked for K.offBalance');
  assert.deepEqual(d.step(7500), [], 'an open landing waits out the late window');
  assert.deepEqual(d.guard(7590), { tier: 'good', s: slam2 }, 'a late GOOD still counts');
  d.step(7600);
  d.hp = BOSS_MOVES.slam.dmg * 0.7; // low HP: below one open slam (N11 tuning)
  assert.deepEqual(d.step(10600).map((e) => e.k), ['land', 'down'], 'an open slam on low HP: down');
  assert.equal(d.hp, 0);
  assert.equal(d.guard(11000), null, 'down: no guard, no revive');
  assert.deepEqual(d.step(99999), []);
});
