/** Trophies (unlock + claim once), stages/eras invariants, boss-only gem drops and stage-only materials (fuzz), first kills. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as A from '../../src/core/achievements';
import * as St from '../../src/core/stages';
import { shardOf } from '../../src/core/gems';
import { pull } from '../../src/core/gacha';
import { openCache, WELCOME } from '../../src/core/gear';
import { ctx, fresh, rng } from './gear-helpers';

test('trophy table: 99 trophies, unique ids, four tiers, every metric reachable from the code', () => {
  assert.equal(D.TROPHIES.length, 99);
  assert.equal(new Set(D.TROPHIES.map((t) => t.id)).size, 99);
  for (const tier of [0, 1, 2, 3]) assert.ok(D.TROPHIES.some((t) => t.tier === tier));
  assert.ok(D.TROPHIES.filter((t) => t.id.startsWith('boss-')).length === 12);
});

test('trophies unlock from progress, are claimed by tap once, and pay their rewards (boss ones add a gem)', () => {
  const g = fresh();
  const c = ctx(10);
  A.feed(g, { t: 'tap', n: 999 }, c, rng());
  assert.equal(A.trophyState(g, 'taps-1'), 'locked');
  const ev = A.feed(g, { t: 'tap', n: 1 }, c, rng());
  assert.ok(ev.some((e) => e.t === 'trophy' && e.id === 'taps-1' && e.what === 'unlock'));
  assert.equal(A.claimableCount(g), 1);
  const sg = g.wallet.skyglass;
  const r = A.claimTrophy(g, 'taps-1', c, rng());
  assert.ok(r.ok);
  assert.equal(g.wallet.skyglass - sg, 10);
  assert.equal(r.gold, 10);
  assert.equal(A.claimTrophy(g, 'taps-1', c, rng()).ok, false);
  assert.equal(A.trophyScore(g), 10);
  A.feed(g, { t: 'guardianKill', floor: 5 }, c, rng()); // Mossback Warden, first kill
  assert.equal(A.trophyState(g, 'boss-1'), 'claimable');
  const rb = A.claimTrophy(g, 'boss-1', c, rng());
  assert.ok(rb.events.some((e) => e.t === 'gem' && e.src === 'trophy:boss-1'));
  const hidden = A.trophyList(g).find((t) => t.def.id === 'h-t8')!;
  assert.equal(hidden.name, '???');
});

test('titles and name colours: only earned ones can be set', () => {
  const g = fresh();
  assert.equal(A.setTitle(g, 'Legend').ok, false);
  g.trophies['legends-4'] = 2;
  assert.ok(A.setTitle(g, 'Legend').ok);
  assert.equal(A.setColor(g, 'sky').ok, false);
  for (const t of D.TROPHIES.slice(0, 30)) g.trophies[t.id] = 2;
  assert.ok(A.trophyScore(g) >= 500);
  assert.ok(A.setColor(g, 'sky').ok);
});

test('stage table invariants: contiguous from floor 1, bosses on Keeper floors, elites never on Guardian floors', () => {
  let next = 1;
  for (const s of St.STAGES) {
    assert.equal(s.first, next);
    assert.equal(s.last % 10, 0);
    next = s.last + 1;
  }
  assert.equal(new Set(St.STAGES.map((s) => s.bg)).size, St.STAGES.length); // a background of its own per stage
  for (let f = 1; f <= 3000; f++) {
    const s = St.stageOf(f);
    assert.ok(s.first <= f && f <= s.last, `floor ${f}`);
    assert.deepEqual(St.stageByNumber(s.n), s);
    if (St.isElite(f)) assert.notEqual(f % 5, 0);
    assert.equal(St.isStageBossFloor(f), f === s.last);
  }
  assert.equal(St.stageOf(201).name, 'Endless Sky I');
  assert.equal(St.stageOf(251).name, 'Endless Sky II');
  assert.equal(St.stageBoss(1).name, 'Dawnspire Keeper');
  assert.equal(St.stageBoss(6).name, 'The Last Light');
  assert.equal(St.stageBoss(3).floor, 30);
});

test('eras: Reforge count thresholds; stageBg swaps only the far layer after Era I', () => {
  assert.deepEqual([0, 1, 4, 5, 14, 15, 39, 40, 1e9].map((r) => St.eraOf(r).name), ['Dawn', 'Dusk', 'Dusk', 'Starfall', 'Starfall', 'Eclipse', 'Eclipse', 'Celestial', 'Celestial']);
  assert.deepEqual(St.stageBg(3, 1), { bg: 'storm', far: 'bg-storm-far', mid: 'bg-storm-mid', near: 'bg-storm-near', era: St.ERAS[0] });
  const b = St.stageBg(3, 4);
  assert.equal(b.far, 'bg-eclipse-far'); // post.py needs bg-<set>-<layer>: no dash inside the set id
  assert.equal(b.mid, 'bg-storm-mid');
  assert.equal(St.stageBg(12, 1).bg, 'drift');
  assert.equal(St.stageBg(13, 1).bg, 'rift');
});

test('fuzz: gems and shards drop only from boss and elite kills, shards only of the stage of the kill', () => {
  const g = fresh();
  const r = rng(99);
  const kinds = ['tap', 'kill', 'eliteKill', 'guardianKill', 'guardianFail', 'floor', 'ability', 'combo', 'breath', 'reforge', 'atlasCapstone', 'partyDown', 'play', 'clanJoin'] as const;
  let gems = 0, mats = 0;
  for (let i = 0; i < 20000; i++) {
    g.daily.day = Math.floor(i / 500); // a new day every 500 events, so the daily caps reset
    const t = kinds[Math.floor(r() * kinds.length)];
    const floor = 1 + Math.floor(r() * 400);
    const e: D.LiveEvent = t === 'eliteKill' ? { t, floor: Math.floor(floor / 10) * 10 + 7 } : t === 'guardianKill' ? { t, floor: Math.max(5, floor - (floor % 5)) }
      : t === 'floor' ? { t, floor } : t === 'combo' ? { t, chain: floor } : t === 'tap' || t === 'kill' || t === 'breath' ? { t, n: 1 + (floor % 7) }
      : t === 'play' ? { t, seconds: floor } : { t } as D.LiveEvent;
    const ev = A.feed(g, e, ctx(400), r);
    for (const x of ev) {
      if (x.t === 'gem') {
        gems++;
        assert.ok(e.t === 'guardianKill' || e.t === 'eliteKill', `gem from ${e.t}`);
        const stage = St.stageOf((e as { floor: number }).floor).n;
        const row = D.GEM_STAGE[Math.min(stage, D.GEM_STAGE.length) - 1];
        assert.ok(row.types.includes(x.gem) && (row.tiers[x.tier - 1] ?? 0) > 0, `gem ${x.gem} T${x.tier} at stage ${stage}`);
      }
      if (x.t === 'mat') {
        mats++;
        assert.ok(e.t === 'guardianKill' || e.t === 'eliteKill');
        const stage = St.stageOf((e as { floor: number }).floor).n;
        const [lo, hi] = D.MATERIALS[x.mat].stages;
        assert.ok(stage >= lo && stage <= hi && x.mat === shardOf(stage), `${x.mat} at stage ${stage}`);
      }
    }
  }
  assert.ok(gems > 100 && mats > 100);
});

test('no gem anywhere else: calendar, quests, chests, trader, welcome, caches and summons never give gems', () => {
  const tables: (readonly D.Reward[])[] = [...D.LOGIN, D.MONTH_FIRST, D.DAILY_BONUS, D.WEEKLY_REWARD, D.WEEKLY_BONUS, WELCOME,
    D.dailyReward(3, 'active'), D.dailyReward(0, 'gear'), D.TRADER.map((o) => o.get), ...D.TROPHY_REWARD];
  for (const t of tables) assert.ok(!t.some((x) => x.t === 'gem'));
  const g = fresh();
  g.caches = { drift: 300, gale: 300, zenith: 300 }; g.wallet.keys = 900; g.wallet.skyglass = 1e6;
  const r = rng(5);
  for (const grade of D.CACHE_GRADES) for (let i = 0; i < 300; i++) assert.ok(!openCache(g, grade, ctx(), r).events.some((e) => e.t === 'gem'));
  for (let i = 0; i < 50; i++) assert.ok(!pull(g, 'standard', 10, ctx(), r).events.some((e) => e.t === 'gem'));
});

test('stage-boss first kill pays Skyhearts once ever; repeated kills never do; elite firsts are recorded', () => {
  const g = fresh();
  g.daily.day = 1;
  const pay = (floor: number) => A.feed(g, { t: 'guardianKill', floor }, ctx(), rng(floor)).filter((e) => e.t === 'cur' && e.cur === 'skyhearts').reduce((t, e) => t + (e as { n: number }).n, 0);
  assert.equal(pay(10), 1);
  assert.equal(pay(10), 0);
  assert.equal(pay(20), 1);
  assert.equal(pay(80), 2); // stage 7+: 2
  assert.equal(pay(15), 0); // a Warden, not a stage boss
  assert.deepEqual(g.stageFirsts, [1, 2, 7]);
  assert.equal(g.metrics.stagesCleared, 7);
  A.feed(g, { t: 'eliteKill', floor: 27 }, ctx(), rng());
  assert.deepEqual(g.eliteFirsts, [3]);
});
