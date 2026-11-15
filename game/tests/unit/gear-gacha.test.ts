/** Summons: odds tables, pity rules, 1e5 seeded pulls vs the published effective odds, costs, featured 50/50 + guarantee. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as S from '../../src/core/gacha';
import { close, ctx, fresh, rng } from './gear-helpers';

test('base odds sum to 1, never Common; soft and hard pity hand values', () => {
  assert.ok(close(D.SUMMON_ODDS.reduce((a, b) => a + b, 0), 1));
  assert.equal(D.SUMMON_ODDS[0], 0);
  assert.ok(close(S.legendRate(44), 0.015));
  assert.ok(close(S.legendRate(45), 0.075));
  assert.ok(close(S.legendRate(59), 0.915));
  assert.equal(S.legendRate(60), 1);
  assert.deepEqual(S.pullOdds({ sinceEpic: 9, sinceLegend: 9 }), [0, 0, 0, 0.985, 0.015]);
  const o = S.pullOdds({ sinceEpic: 0, sinceLegend: 0 });
  assert.ok(close(o.reduce((a, b) => a + b, 0), 1));
});

test('1e5 seeded pulls: rates match effectiveOdds; pity guarantees never break', () => {
  const p = { pulls: 0, sinceEpic: 0, sinceLegend: 0, guaranteed: false };
  const r = rng(2026);
  const n = 100000;
  const counts = [0, 0, 0, 0, 0];
  let sinceE = 0, sinceL = 0, maxE = 0, maxL = 0;
  for (let i = 0; i < n; i++) {
    const { rarity } = S.drawRarity(p, r);
    counts[rarity]++;
    sinceE = rarity >= 3 ? 0 : sinceE + 1;
    sinceL = rarity === 4 ? 0 : sinceL + 1;
    maxE = Math.max(maxE, sinceE); maxL = Math.max(maxL, sinceL);
  }
  const eff = S.effectiveOdds();
  assert.ok(close(eff.rates.reduce((a, b) => a + b, 0), 1, 1e-9));
  for (let k = 1; k <= 4; k++) {
    const got = counts[k] / n;
    // 4 standard errors of a binomial share
    const tol = 4 * Math.sqrt((eff.rates[k] * (1 - eff.rates[k])) / n);
    assert.ok(Math.abs(got - eff.rates[k]) <= tol, `rarity ${k}: ${got} vs ${eff.rates[k]} (tol ${tol})`);
  }
  assert.ok(maxE <= D.PITY.epic - 1, `Epic+ gap ${maxE}`);
  assert.ok(maxL <= D.PITY.legendHard - 1, `Legendary gap ${maxL}`);
  assert.ok(Math.abs(n / counts[4] - eff.perLegend) / eff.perLegend < 0.03, `pulls per Legendary ${n / counts[4]} vs ${eff.perLegend}`);
  assert.ok(eff.rates[4] > D.SUMMON_ODDS[4] && eff.rates[3] > D.SUMMON_ODDS[3]); // pity lifts both
});

test('costs: free daily pull, then sigils, then Skyglass; featured costs Skyhearts with a x10 discount', () => {
  const g = fresh();
  g.daily.freePull = true;
  g.wallet.sigils = 3;
  g.wallet.skyglass = 1000;
  assert.deepEqual(S.pullCost(g, 'standard', 1), { free: 1, sigils: 0, cur: 'skyglass', n: 0 });
  assert.ok(S.pull(g, 'standard', 1, ctx(), rng()).ok);
  assert.equal(g.daily.freePull, false);
  assert.deepEqual(S.pullCost(g, 'standard', 10), { free: 0, sigils: 3, cur: 'skyglass', n: 700 });
  const r = S.pull(g, 'standard', 10, ctx(), rng());
  assert.ok(r.ok && r.value!.length === 10);
  assert.equal(g.wallet.skyglass, 300);
  assert.equal(g.wallet.sigils, 0);
  assert.equal(S.pull(g, 'standard', 10, ctx(), rng()).ok, false); // 300 < 1000
  assert.deepEqual(S.pullCost(g, 'featured', 10), { free: 0, sigils: 0, cur: 'skyhearts', n: 9 });
  assert.equal(g.metrics.pull, 11);
});

test('featured: a Legendary is the featured unique 50/50; after a miss the next is guaranteed; a dupe converts to dust', () => {
  const g = fresh();
  g.daily.week = 0; // rotation 0 = Tempest + Thunderclap
  g.wallet.skyhearts = 100;
  g.pity.featured = { pulls: 0, sinceEpic: 0, sinceLegend: 59, guaranteed: true };
  const r = S.pull(g, 'featured', 1, ctx(), rng());
  assert.equal(r.value![0].rarity, 4);
  assert.ok(r.value![0].featured);
  assert.equal(g.items.find((i) => i.id === r.value![0].id)!.unique, 'thunderclap');
  assert.equal(g.pity.featured.guaranteed, false);
  // force a miss: rng 0.99 on the 50/50 (draw order: rarity, set-rate, 50/50 ...)
  g.pity.featured.sinceLegend = 59;
  const miss = S.pull(g, 'featured', 1, ctx(), (() => { const xs = [0.5, 0.9, 0.99, 0.9]; let i = 0; return () => xs[i++ % xs.length]; })());
  assert.equal(miss.value![0].rarity, 4);
  assert.equal(miss.value![0].featured, false);
  assert.equal(g.pity.featured.guaranteed, true);
  // guaranteed next, but the featured unique is already owned -> converts
  g.pity.featured.sinceLegend = 59;
  const glim = g.wallet.glimmer;
  const dupe = S.pull(g, 'featured', 1, ctx(), rng(4));
  assert.ok(dupe.value![0].dupe && dupe.value![0].id === null);
  assert.equal(g.wallet.glimmer - glim, D.DUPE_DUST.glimmer);
});

test('odds detail: per-kind equal, per-unique listed; featured share of Legendaries is 2/3 in the long run', () => {
  const st = S.oddsDetail('standard', 0);
  assert.ok(close(st.perKind, 1 / 7));
  assert.equal(st.uniques.length, 10);
  assert.ok(close(st.uniques.reduce((t, u) => t + u.p, 0), D.SUMMON_ODDS[4] * D.UNIQUE_CHANCE));
  const ft = S.oddsDetail('featured', 1);
  assert.equal(ft.featured!.unique, 'embermantle');
  assert.ok(close(ft.uniques[0].p, D.SUMMON_ODDS[4] * 2 / 3));
});

test('Legendary selector: 60 Skyhearts for a chosen unique; refused when owned or short', () => {
  const g = fresh();
  g.wallet.skyhearts = 130;
  assert.ok(S.buySelector(g, { unique: 'sunsand' }, ctx(), rng()).ok);
  assert.equal(S.buySelector(g, { unique: 'sunsand' }, ctx(), rng()).ok, false);
  const r = S.buySelector(g, { kind: 'boots', set: 'gilded' }, ctx(), rng());
  const it = g.items.find((i) => i.id === r.value)!;
  assert.equal(it.rarity, 4);
  assert.equal(it.set, 'gilded');
  assert.equal(g.wallet.skyhearts, 10);
});
