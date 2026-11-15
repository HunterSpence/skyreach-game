// Sky Duels fight engine (src/app/pvp-client.ts DuelCore): guard windows on every boundary, damage by tier and kind, taps and
// combo, abilities, determinism + Trial replay, the ghost AI, honest play inside the host's plausibility bucket, LiveLink netcode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DUEL, DuelCore, LiveLink, STEP, TIERS, decodeInputs, encodeInputs, ghostInputs, sideInit, strikeTaken, trialCore, trialScore,
  type CoreEvent, type DuelInput, type DuelView, type Strike, type TrialInfo,
} from '../../src/app/pvp-client';
// @ts-ignore -- the host module is plain JS (tsx runs it)
import * as HOST from '../../../tools/serve/pvp.mjs';

const H = HOST as unknown as { makeSchedule(seed: number, stats: unknown, mult: number): Strike[]; maxDps(m: number): number; bucketCap(m: number): number; trialOf(day: string): TrialInfo; trialMaxScore(t: TrialInfo): number };
const STATS = { classId: 'breaker', crew: ['crew1', 'crew2', 'crew3'], abilities: ['overdrive', 'skyfall'] };
const strike = (over: Partial<Strike> = {}): Strike => ({ n: 0, kind: 'strike', tier: 'normal', teleAt: 1000, hitAt: 1800, good: 150, perfect: 70, dmg: 46, dot: 0, twist: null, ...over });
const core = (atMe: Strike[], extra: Partial<ConstructorParameters<typeof DuelCore>[0]> = {}) =>
  new DuelCore({ me: { ...sideInit('Me', STATS, 'fair', 1), crewDps: 0 }, them: { ...sideInit('Them', STATS, 'fair', 1), crewDps: 0 }, atMe, atThem: [], ...extra });
const near = (a: number, b: number, m = '') => assert.ok(Math.abs(a - b) < 1e-6, `${m} ${a} != ${b}`);
const guardsOf = (c: DuelCore) => c.events.filter((e): e is Extract<CoreEvent, { k: 'guard' }> => e.k === 'guard');
const hitsOf = (c: DuelCore) => c.events.filter((e): e is Extract<CoreEvent, { k: 'strike' }> => e.k === 'strike');

test('guard windows: PERFECT / GOOD / WHIFF on every boundary of every tier', () => {
  for (const [tier, T] of Object.entries(TIERS)) {
    const s = strike({ tier: tier as Strike['tier'], good: T.good, perfect: T.perfect, teleAt: 2000 - T.tele[0] });
    const judge = (offset: number) => { const c = core([{ ...s, hitAt: 2000 }]); c.advance(2000 + offset - STEP); c.press('guard', 2000 + offset); c.advance(4000); return guardsOf(c)[0].tier; };
    const p = Math.floor(T.perfect / STEP) * STEP; // presses land on the 10 ms grid: the last grid point inside the window
    assert.equal(judge(0), 'perfect', tier);
    assert.equal(judge(-p), 'perfect'); assert.equal(judge(p), 'perfect');
    assert.equal(judge(p + STEP), 'good'); assert.equal(judge(-p - STEP), 'good');
    assert.equal(judge(T.good), 'good'); assert.equal(judge(-T.good), 'good');
    assert.equal(judge(-T.good - 10), 'whiff', 'early inside the 450 ms window');
    assert.equal(judge(-DUEL.earlyMs - 50), 'whiff', 'nothing due yet');
  }
});

test('guard outcomes: damage share by tier, charge red tail, venom and stun only when not blocked, whiff = off-balance', () => {
  const run = (s: Strike, offset: number | null) => {
    const c = core([s]);
    if (offset !== null) { c.advance(s.hitAt + offset - STEP); c.press('guard', s.hitAt + offset); }
    c.advance(s.hitAt + 400);
    return { c, taken: DUEL.hp - c.sides[0].hp };
  };
  assert.equal(run(strike(), 0).taken, 0, 'perfect: nothing');
  assert.ok(run(strike(), 0).c.sides[1].hp < DUEL.hp, 'perfect: a counter lands');
  near(run(strike(), 100).taken, 46 * 0.4);
  near(run(strike({ kind: 'charge', dmg: 69 }), 100).taken, 69 * 0.7, 'GOOD stops only 30% of a charge');
  assert.equal(run(strike({ kind: 'charge', dmg: 69 }), 0).taken, 0, 'PERFECT stops a charge');
  near(run(strike({ kind: 'venom', dmg: 18.4, dot: 36.8 }), null).taken, 18.4 + 36.8, 'unblocked venom');
  near(run(strike({ kind: 'venom', dmg: 18.4, dot: 36.8 }), 100).taken, 18.4 * 0.4, 'blocked venom: no poison');
  const w = run(strike(), -300);
  near(w.taken, 46); assert.ok(w.c.sides[0].offBal > 0, 'whiff: off-balance');
  // stunned: taps do nothing for 1.2 s
  const st = run(strike({ kind: 'stun', dmg: 32.2 }), null);
  const hp = st.c.sides[1].hp;
  st.c.press('tap'); st.c.advance(st.c.t + 50);
  assert.equal(st.c.sides[1].hp, hp, 'stunned');
  st.c.advance(st.c.t + DUEL.stunMs); st.c.press('tap'); st.c.advance(st.c.t + 50);
  assert.ok(st.c.sides[1].hp < hp, 'stun wears off');
  // off-balance locks the guard
  const ob = core([strike({ n: 0, hitAt: 1800 }), strike({ n: 1, teleAt: 2200, hitAt: 3000 })]);
  ob.advance(2490); ob.press('guard', 2500); ob.advance(2990); ob.press('guard', 3000); ob.advance(3400);
  assert.deepEqual(guardsOf(ob).map((g) => g.tier), ['whiff', 'locked']);
  assert.equal(hitsOf(ob)[1].tier, 'none');
});

test('taps: <= 12/s count, combo builds to x2.5 over 15 taps and fades after 1 s; Overdrive and Skyfall', () => {
  const c = core([]);
  for (let i = 1; i <= 40; i++) c.press('tap', i * 50); // 20/s offered
  c.advance(2100);
  const taps = c.events.filter((e) => e.k === 'tap').length;
  assert.ok(taps <= Math.ceil(2 * DUEL.tapsPerSec) && taps >= 18, `taps counted ${taps}`);
  assert.ok(Math.abs(c.comboMult(0) - DUEL.comboMax) < 1e-9);
  c.advance(2000 + DUEL.comboHoldMs + DUEL.comboFadeMs + 100);
  assert.equal(c.comboMult(0), 1, 'faded');
  const od = core([]); od.press('od', 100); od.press('tap', 200); od.advance(300);
  const plain = core([]); plain.press('tap', 200); plain.advance(300);
  assert.ok(Math.abs((DUEL.hp - od.sides[1].hp) / (DUEL.hp - plain.sides[1].hp) - DUEL.odMult) < 1e-9);
  od.press('od', 400); od.advance(500); assert.equal(od.events.filter((e) => e.k === 'ability').length, 1, 'Overdrive on cooldown');
  const sf = core([]); sf.press('sf', 100); sf.advance(200); assert.equal(DUEL.hp - sf.sides[1].hp, DUEL.skyfall);
});

test('determinism: the same inputs give the same fight; a recorded Trial run replays to the same score', () => {
  const trial = H.trialOf('2026-11-14');
  const live = trialCore(trial, STATS);
  let t = 0;
  const script = (i: number) => (i % 9 === 0 ? 'guard' : i % 97 === 0 ? 'od' : i % 151 === 0 ? 'sf' : 'tap') as DuelInput['type'];
  for (let i = 0; t < DUEL.ms; i++) { t += 97 + ((i * 37) % 60); live.advance(t - STEP); live.press(script(i), t + 3); }
  live.advance(DUEL.ms + 100);
  assert.ok(live.done);
  const code = encodeInputs(live.recorded);
  assert.ok(code.length < 8192, `encoded ${code.length} chars`);
  assert.deepEqual(decodeInputs(code), live.recorded);
  const replay = trialCore(trial, STATS, decodeInputs(code));
  replay.advance(DUEL.ms + 100);
  assert.equal(trialScore(replay), trialScore(live));
  assert.equal(replay.sides[0].hp, live.sides[0].hp);
  assert.ok(trialScore(live) <= H.trialMaxScore(trial), 'inside the host bound');
});

test('ghost AI: deterministic, guards at a skilled rate, beats an idle player, loses to strong play', () => {
  const schedA = H.makeSchedule(11, STATS, 1), schedB = H.makeSchedule(12, STATS, 1);
  const a = ghostInputs(99, schedB, { od: true, sf: true });
  assert.deepEqual(a, ghostInputs(99, schedB, { od: true, sf: true }));
  const fight = (meInputs: DuelInput[] | undefined) => {
    const c = new DuelCore({ me: sideInit('Me', STATS, 'fair', 1), them: sideInit('Ghost', STATS, 'fair', 1), atMe: schedA, atThem: schedB, themInputs: ghostInputs(99, schedB, { od: true, sf: true }), meInputs });
    c.advance(DUEL.ms + 100);
    return c;
  };
  const g = fight([]);
  assert.equal(g.winner, 1, 'an idle player loses to a ghost');
  // the guard rate, over 20 full-length fights (an unkillable dummy keeps every strike in play)
  const tiers: string[] = [];
  for (let seed = 1; seed <= 20; seed++) {
    const at = H.makeSchedule(seed, STATS, 1);
    const c = new DuelCore({ me: { ...sideInit('Me', STATS, 'fair', 1), hp: 1e9 }, them: { ...sideInit('Ghost', STATS, 'fair', 1), hp: 1e9 }, atMe: [], atThem: at, themInputs: ghostInputs(seed, at, { od: true, sf: true }) });
    c.advance(DUEL.ms + 100);
    for (const e of c.events) if (e.k === 'strike' && e.side === 0) tiers.push(e.tier);
  }
  const share = (t: string) => tiers.filter((x) => x === t).length / tiers.length;
  assert.ok(Math.abs(share('perfect') - 0.45) < 0.06 && Math.abs(share('good') - 0.35) < 0.06, `ghost parry ${share('perfect').toFixed(2)} good ${share('good').toFixed(2)} of ${tiers.length}`);
  // a skilled human: taps at ~8/s, parries every strike on the beat, abilities on cooldown
  const skilled: DuelInput[] = [];
  for (let t = 200; t < DUEL.ms; t += 120) skilled.push({ t, type: 'tap' });
  for (const s of schedA) skilled.push({ t: Math.round(s.hitAt / STEP) * STEP, type: 'guard' });
  for (let t = 500; t < DUEL.ms; t += DUEL.odCdMs) skilled.push({ t, type: 'od' });
  for (let t = 700; t < DUEL.ms; t += DUEL.sfCdMs) skilled.push({ t, type: 'sf' });
  skilled.sort((x, y) => x.t - y.t);
  const w = fight(skilled);
  assert.equal(w.winner, 0, `skill wins (me ${w.sides[0].hp.toFixed(0)} vs ghost ${w.sides[1].hp.toFixed(0)})`);
  assert.ok(w.t > 25_000, `a real fight, not a one-shot (${w.t} ms)`);
});

test('two ghosts (average skilled play) fight 40-60 s: the pacing the design asks for', () => {
  const ends: number[] = [];
  for (let seed = 1; seed <= 12; seed++) {
    const sa = H.makeSchedule(seed * 2, STATS, 1), sb = H.makeSchedule(seed * 2 + 1, STATS, 1);
    const c = new DuelCore({ me: sideInit('A', STATS, 'fair', 1), them: sideInit('B', STATS, 'fair', 1), atMe: sa, atThem: sb, meInputs: ghostInputs(seed, sa, { od: true, sf: true }), themInputs: ghostInputs(seed + 100, sb, { od: true, sf: true }) });
    c.advance(DUEL.ms + 100);
    ends.push(c.t);
  }
  const mean = ends.reduce((a, b) => a + b, 0) / ends.length;
  assert.ok(mean >= 40_000 && mean <= DUEL.ms + 100, `mean fight ${Math.round(mean)} ms (${ends.join(', ')})`);
});

test('honest max play never exceeds the host plausibility bucket over any 1 s window', () => {
  const sched = H.makeSchedule(5, STATS, 1);
  const inputs: DuelInput[] = [];
  for (let t = 10; t < DUEL.ms; t += 90) inputs.push({ t, type: 'tap' });
  for (const s of sched) inputs.push({ t: Math.round(s.hitAt / 10) * 10, type: 'guard' });
  for (let t = 20; t < DUEL.ms; t += DUEL.odCdMs) inputs.push({ t, type: 'od' });
  for (let t = 30; t < DUEL.ms; t += DUEL.sfCdMs) inputs.push({ t, type: 'sf' });
  inputs.sort((a, b) => a.t - b.t);
  const c = new DuelCore({ me: sideInit('Me', STATS, 'fair', 1), them: { ...sideInit('T', STATS, 'fair', 1), hp: 1e9 }, atMe: sched, atThem: [], meInputs: inputs });
  let budget = DUEL.skyfall, prevDealt = 0, parries = 0; // the host starts each side with one Skyfall in the bucket
  for (let t = 1000; t <= DUEL.ms; t += 1000) {
    c.advance(t);
    const p = c.sides[0].perfect;
    budget = Math.min(H.bucketCap(1), budget + H.maxDps(1)) + (p - parries) * DUEL.counter; parries = p;
    const got = c.sides[0].dealt - prevDealt; prevDealt = c.sides[0].dealt;
    assert.ok(got <= budget + 1e-6, `t=${t}: dealt ${got.toFixed(1)} > budget ${budget.toFixed(1)}`);
    budget -= got;
  }
});

test('LiveLink: ordered seq posts, a failed post is re-sent with the same seq, HP reconciles to the host', async () => {
  const sched = H.makeSchedule(3, STATS, 1);
  let t = 0;
  const bodies: { seq: number; dealt: number }[] = [];
  let fail = false, serverThem = DUEL.hp, ack = 0;
  const view = (): DuelView => ({ id: 'd1', kind: 'live', mode: 'fair', stake: { kind: 'glory', amount: 0 }, status: 'live', startAt: 0, endAt: DUEL.ms, joinBy: 0, seed: 1,
    me: { name: 'Me', classId: 'breaker', crew: [], abilities: [], dragon: null, hp: DUEL.hp, maxHp: DUEL.hp, applied: 0, mult: 1, key: 'a', ackSeq: ack, clipped: 0 },
    them: { name: 'Them', classId: 'seeker', crew: [], abilities: [], dragon: null, hp: serverThem, maxHp: DUEL.hp, applied: 0, mult: 1, ghost: false, power: 1 },
    events: [{ e: 1, at: 0, side: 'b', k: 'emote', id: 'gg' }], cursor: 1, result: null, sched: { mine: [], theirs: sched } });
  const deps = {
    now: () => t,
    fetch: async (_u: string, init: { body?: string }) => {
      const b = JSON.parse(init.body ?? '{}') as { seq: number; dealt: number };
      bodies.push(b);
      if (fail) throw new Error('net');
      if (b.seq > ack) { ack = b.seq; serverThem -= b.dealt; }
      return { ok: true, status: 200, json: async () => ({ now: t + 5000, duel: view() }) };
    },
  };
  const c = new DuelCore({ me: sideInit('Me', STATS, 'fair', 1), them: sideInit('Them', STATS, 'fair', 1), atMe: sched, atThem: [], remote: true });
  const link = new LiveLink(deps, view(), c);
  c.press('tap', 10); c.advance(20); t = 1000;
  const ev = await link.pump();
  assert.deepEqual(ev?.map((e) => e.k), [], 'the cursor starts at the view');
  assert.equal(bodies[0].seq, 1);
  assert.ok(Math.abs(link.offset - 5000) < 1, 'clock offset learned');
  c.press('tap', 200); c.advance(300); fail = true; t = 1500;
  await link.pump();
  fail = false; t = 2000; c.press('tap', 400); c.advance(500);
  await link.pump();
  assert.deepEqual(bodies.map((b) => b.seq), [1, 2, 2], 'same seq again after a failure');
  assert.equal(bodies[1].dealt, bodies[2].dealt, 'the same batch');
  t = 2500; await link.pump();
  assert.equal(bodies[3].seq, 3);
  const dealt = c.sides[0].dealt;
  assert.ok(Math.abs(DUEL.hp - serverThem - dealt) < 1e-6, 'the host saw every point exactly once');
  assert.ok(Math.abs(c.sides[1].hp - serverThem) < 1e-6, 'display HP = host HP once everything is acked');
});

test('strikes resolve on time even with no guard press; the core reports every resolved strike', () => {
  const sched = H.makeSchedule(8, STATS, 1);
  const c = core(sched);
  c.advance(DUEL.ms + 100);
  const hits = hitsOf(c);
  assert.equal(hits.length, sched.length);
  for (const h of hits) near(h.amount, strikeTaken(h.s, 'none'));
  assert.equal(c.resolvedMine(), sched.length);
});
