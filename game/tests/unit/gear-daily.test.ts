/** Time rule, daily/weekly resets across midnight, DST and clock rollback; quests; the login calendar; the weekly trader. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as T from '../../src/core/daily';
import { feed } from '../../src/core/achievements';
import { at, ctx, fresh, rng } from './gear-helpers';

const dayOf = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 86400000;
const local = (y: number, m: number, d: number, h: number, min: number, tz: number) => Date.UTC(y, m - 1, d, h, min) - tz * 60000;

test('day key = local calendar day, also across US DST changes (23 h and 25 h days)', () => {
  // spring forward 2026-03-08: EST (-300) until 07:00Z, then EDT (-240)
  assert.equal(T.dayNumber(local(2026, 3, 7, 23, 59, -300), -300), dayOf(2026, 3, 7));
  assert.equal(T.dayNumber(local(2026, 3, 8, 0, 0, -300), -300), dayOf(2026, 3, 8));
  assert.equal(T.dayNumber(local(2026, 3, 8, 23, 59, -240), -240), dayOf(2026, 3, 8));
  assert.equal(T.dayNumber(local(2026, 3, 9, 0, 0, -240), -240), dayOf(2026, 3, 9));
  // fall back 2026-11-01: EDT (-240) until 06:00Z, then EST (-300)
  assert.equal(T.dayNumber(local(2026, 11, 1, 0, 0, -240), -240), dayOf(2026, 11, 1));
  assert.equal(T.dayNumber(local(2026, 11, 1, 23, 59, -300), -300), dayOf(2026, 11, 1));
  assert.equal(T.dayNumber(local(2026, 11, 2, 0, 0, -300), -300), dayOf(2026, 11, 2));
  // Rostov (+180) and a half-hour zone
  assert.equal(T.dayNumber(local(2026, 11, 14, 0, 30, 180), 180), dayOf(2026, 11, 14));
  assert.equal(T.dayNumber(local(2026, 11, 13, 23, 59, 330), 330), dayOf(2026, 11, 13));
});

test('civil dates and Monday weeks without Date', () => {
  assert.deepEqual(T.civilOf(dayOf(2026, 11, 14)), { y: 2026, m: 11, d: 14 });
  assert.deepEqual(T.civilOf(dayOf(2028, 2, 29)), { y: 2028, m: 2, d: 29 });
  assert.deepEqual(T.civilOf(0), { y: 1970, m: 1, d: 1 });
  assert.equal(T.weekOf(dayOf(2026, 11, 16)), T.weekOf(dayOf(2026, 11, 22))); // Mon..Sun
  assert.equal(T.weekOf(dayOf(2026, 11, 23)), T.weekOf(dayOf(2026, 11, 22)) + 1);
});

test('reset across local midnight: new quests, unclaimed done quests delivered, free pull, keys topped up', () => {
  const g = fresh();
  const c = ctx(80);
  T.refresh(g, { now: local(2026, 11, 14, 23, 58, -300), tz: -300 }, c, rng());
  const day = g.daily.day;
  assert.equal(g.daily.quests.length, 4);
  assert.deepEqual(g.daily.quests.map((q) => D.QUESTS[q.id].group), ['active', 'active', 'steady', 'gear']);
  for (const q of g.daily.quests) q.progress = q.target; // all done, none claimed
  g.wallet.keys = 0;
  g.daily.freePull = false;
  const before = g.wallet.skyglass;
  assert.equal(T.refresh(g, { now: local(2026, 11, 14, 23, 59, -300), tz: -300 }, c, rng()).events.length, 0); // same day: nothing
  const r = T.refresh(g, { now: local(2026, 11, 15, 0, 1, -300), tz: -300 }, c, rng());
  assert.equal(g.daily.day, day + 1);
  assert.ok(r.events.some((e) => e.t === 'quest' && e.what === 'auto'));
  assert.ok(r.events.some((e) => e.t === 'bonus' && e.kind === 'daily')); // the daily chest too
  assert.equal(g.wallet.skyglass - before, 4 * 40 + 100);
  assert.ok(g.daily.quests.every((q) => q.progress === 0 && !q.claimed));
  assert.equal(g.daily.freePull, true);
  assert.equal(g.wallet.keys, 3); // 2 active quests + the chest delivered 3 keys first; the top-up only fills up to 3
  g.wallet.keys = 1;
  T.refresh(g, { now: local(2026, 11, 16, 0, 1, -300), tz: -300 }, c, rng());
  assert.equal(g.wallet.keys, D.DAILY_KEY_TOPUP); // nothing done yesterday: topped up from 1 to 3
});

test('clock rollback: the device clock moved back changes nothing; host time pulls a forged future back', () => {
  const g = fresh();
  const c = ctx(40);
  T.refresh(g, at(2026, 11, 20), c, rng());
  const day = g.daily.day;
  const quests = JSON.stringify(g.daily.quests);
  assert.ok(T.claimLogin(g, at(2026, 11, 20, 13), c, rng()).ok);
  const r = T.refresh(g, at(2026, 11, 15), c, rng()); // device clock 5 days back
  assert.equal(r.events.length, 0);
  assert.equal(g.daily.day, day);
  assert.equal(JSON.stringify(g.daily.quests), quests);
  assert.equal(T.claimLogin(g, at(2026, 11, 15), c, rng()).ok, false);
  // forward jump offline: one new day only, borrowed from the future
  assert.ok(T.claimLogin(g, at(2026, 11, 23), c, rng()).ok);
  assert.equal(T.claimLogin(g, at(2026, 11, 23, 18), c, rng()).ok, false);
  // back online: the host says it is the 21st -> hw drops to host time, the day key does not go back
  T.refresh(g, at(2026, 11, 21, 12, 0, true), c, rng());
  assert.equal(g.clock.hw, at(2026, 11, 21).now);
  assert.equal(g.daily.day, dayOf(2026, 11, 23));
  assert.equal(T.claimLogin(g, at(2026, 11, 22, 12, 0, true), c, rng()).ok, false); // still "tomorrow" until the 24th
  assert.ok(T.claimLogin(g, at(2026, 11, 24, 12, 0, true), c, rng()).ok);
  assert.deepEqual(T.trustedNow(5, null, 9), { now: 9, host: false });
  assert.deepEqual(T.trustedNow(5, 7, 9), { now: 7, host: true });
});

test('quests: seeded (a reload never re-rolls), targets scale with progress, progress from LiveEvents, claim once', () => {
  const a = T.genDailies(123, 20000, ctx(10));
  assert.deepEqual(a, T.genDailies(123, 20000, ctx(10)));
  assert.notDeepEqual(T.genDailies(123, 20000, ctx(10)).map((q) => q.id).join(), T.genDailies(123, 20001, ctx(10)).map((q) => q.id).join() + 'x');
  const hi = T.genDailies(5, 1, ctx(300)).concat(T.genDailies(5, 2, ctx(300)), T.genDailies(5, 3, ctx(300)));
  const floorQ = hi.find((q) => q.id === 'floor');
  if (floorQ) assert.equal(floorQ.target, 240);
  for (let d = 0; d < 200; d++) assert.ok(!T.genDailies(9, d, { bestFloor: 50, dragon: false }).some((q) => q.id === 'breaths'));
  const g = fresh();
  T.refresh(g, at(2026, 11, 14), ctx(10), rng());
  g.daily.quests = [{ id: 'taps', target: 400, progress: 0, claimed: false }, { id: 'combo', target: 20, progress: 0, claimed: false },
    { id: 'kills', target: 150, progress: 0, claimed: false }, { id: 'enchant', target: 1, progress: 0, claimed: false }];
  feed(g, { t: 'tap', n: 399 }, ctx(10), rng());
  assert.equal(T.claimQuest(g, 'daily', 0, ctx(10), rng()).ok, false);
  const ev = feed(g, { t: 'tap', n: 5 }, ctx(10), rng());
  assert.ok(ev.some((e) => e.t === 'quest' && e.what === 'done'));
  feed(g, { t: 'combo', chain: 12 }, ctx(10), rng());
  feed(g, { t: 'combo', chain: 25 }, ctx(10), rng());
  assert.equal(g.daily.quests[1].progress, 20); // best value, capped at the target
  assert.ok(T.claimQuest(g, 'daily', 0, ctx(10), rng()).ok);
  assert.equal(T.claimQuest(g, 'daily', 0, ctx(10), rng()).ok, false);
  assert.equal(g.wallet.keys, D.DAILY_KEY_TOPUP + 1); // an active quest pays a key
  assert.equal(T.claimBonus(g, 'daily', ctx(10), rng()).ok, false); // not all claimed
  assert.equal(T.questText(g.daily.quests[0], 'daily'), 'Tap 400 times');
});

test('order 120: a check only on a claimed cell (a fresh save before the first day turnover shows none, not 28)', () => {
  const states = (g: ReturnType<typeof fresh>) => T.loginView(g).days.map((d) => d.state[0]).join('');
  const g = fresh();
  assert.equal(g.daily.day, -1);
  assert.ok(!states(g).includes('c'), states(g));
  const c = ctx(30);
  T.refresh(g, at(2026, 11, 10), c, rng());
  assert.equal(states(g), `t${'l'.repeat(27)}`);
  T.claimLogin(g, at(2026, 11, 10), c, rng());
  assert.equal(states(g), `c${'l'.repeat(27)}`);
  T.claimLogin(g, at(2026, 11, 11), c, rng());
  T.refresh(g, at(2026, 11, 12), c, rng());
  assert.equal(states(g), `cct${'l'.repeat(25)}`, 'day 3 with 2 claimed');
  assert.equal(T.loginView(g).cycleDay, 3);
  g.login = { ...g.login, claimed: D.LOGIN_DAYS, lastDay: g.daily.day }; // just finished a cycle: all 28 checked, cycle 1
  assert.deepEqual([states(g), T.loginView(g).cycle], ['c'.repeat(28), 1]);
  g.daily.day++;
  assert.deepEqual([states(g), T.loginView(g).cycle], [`t${'l'.repeat(27)}`, 2]);
});

test('login calendar: tap to claim, one per day, cumulative (a missed day waits), streak bonus resets only', () => {
  const g = fresh();
  const c = ctx(30);
  assert.ok(T.claimLogin(g, at(2026, 11, 10), c, rng()).ok); // day 1: gold 30 min, x1.05
  assert.equal(T.claimLogin(g, at(2026, 11, 10, 20), c, rng()).ok, false);
  const r2 = T.claimLogin(g, at(2026, 11, 11), c, rng());
  assert.equal(g.login.streak, 2);
  assert.equal(r2.events.find((e) => e.t === 'cur' && e.cur === 'skyglass')!.n, Math.round(100 * 1.1));
  const v = T.loginView(g);
  assert.equal(v.canClaim, false);
  assert.equal(v.cycleDay, 2);
  // skip the 12th: the calendar waits at day 3; the streak restarts at 1
  T.refresh(g, at(2026, 11, 13), c, rng());
  assert.equal(T.loginView(g).cycleDay, 3);
  assert.equal(T.loginView(g).streak, 1);
  assert.ok(T.claimLogin(g, at(2026, 11, 13), c, rng()).ok);
  assert.equal(g.login.claimed, 3);
  assert.equal(g.login.streak, 1);
  assert.equal(g.login.bestStreak, 2);
  assert.equal(T.claimLogin(g, at(2026, 11, 13, 1, 0), c, rng()).ok, false);
});

test('Skyhearts from the calendar only on days 7/14/21/28 of the cycle and on the 1st of a month', () => {
  const g = fresh();
  const c = ctx(30);
  const start = Date.UTC(2026, 10, 20); // a run that crosses Dec 1 and Jan 1
  for (let i = 0; i < 60; i++) {
    const now = start + i * 86400000 + 12 * 3600000;
    const cycleDay = (g.login.claimed % 28) + 1;
    const before = g.wallet.skyhearts;
    const r = T.claimLogin(g, { now, tz: 0 }, c, rng(i));
    assert.ok(r.ok);
    const got = g.wallet.skyhearts - before;
    const first = new Date(now).getUTCDate() === 1;
    const want = (D.SKYHEART_DAYS.includes(cycleDay) ? ({ 7: 3, 14: 3, 21: 3, 28: 5 } as Record<number, number>)[cycleDay] : 0) + (first ? 3 : 0);
    assert.equal(got, want, `claim ${i} (cycle day ${cycleDay}, 1st=${first})`);
    assert.equal(r.events.some((e) => e.t === 'login' && e.monthFirst), first);
  }
  assert.ok(g.items.some((i) => i.rarity === 4 && i.unique)); // day 28's guaranteed Legendary with a unique
  assert.ok(g.items.filter((i) => i.rarity === 3).length >= 2); // days 7 and 21
});

test('night owl: a claim between midnight and 4 am local unlocks the hidden trophy', () => {
  const g = fresh();
  T.claimLogin(g, { now: local(2026, 11, 14, 2, 30, 180), tz: 180 }, ctx(), rng());
  assert.equal(g.trophies['h-owl'], 1);
});

test('weekly trader: caps per week, reset on a new week', () => {
  const g = fresh();
  T.refresh(g, at(2026, 11, 16), ctx(), rng()); // a Monday
  g.wallet.glimmer = 1e5; g.wallet.starsilver = 100;
  assert.ok(T.trade(g, 'skyheart', ctx(), rng()).ok);
  assert.equal(T.trade(g, 'skyheart', ctx(), rng()).ok, false);
  assert.equal(g.wallet.skyhearts, 1);
  T.refresh(g, at(2026, 11, 22), ctx(), rng()); // Sunday: same week
  assert.equal(T.trade(g, 'skyheart', ctx(), rng()).ok, false);
  T.refresh(g, at(2026, 11, 23), ctx(), rng()); // next Monday
  assert.ok(T.trade(g, 'skyheart', ctx(), rng()).ok);
  assert.equal(T.trade(g, 'nope', ctx(), rng()).ok, false);
});
