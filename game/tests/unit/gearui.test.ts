/** Gear UI pure helpers (slice-gearui): formatters, inventory filter/sort, grid windowing, compare, ordering, craft-all plan. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../src/core/gear-data';
import * as G from '../../src/core/gear';
import { procOf } from '../../src/core/gear';
import * as F from '../../src/ui/gear/format';
import * as M from '../../src/ui/gear/model';
import { fresh, mk, put } from './gear-helpers';

test('pct / odds / fmtNum: sizes and trimming', () => {
  assert.equal(F.pct(0.0523), '5.2%');
  assert.equal(F.pct(0.0085), '0.85%');
  assert.equal(F.pct(0.2), '20%');
  assert.equal(F.pct(1.5), '150%');
  assert.equal(F.odds(0.015), '1.5%');
  assert.equal(F.odds(0.51523), '51.52%');
  assert.equal(F.odds(0.00045), '0.045%');
  assert.equal(F.odds(0), '0%');
  assert.equal(F.fmtNum(9999), '9,999');
  assert.equal(F.fmtNum(Number.NaN), '0');
  assert.ok(F.fmtNum(26000).length <= 6, F.fmtNum(26000));
});

test('statValueText: units, reductions shown negative', () => {
  assert.equal(F.statValueText('tap', 0.052), '+5.2%');
  assert.equal(F.statValueText('critChance', 0.012), '+1.2%');
  assert.equal(F.statValueText('critDmg', 0.12), '+0.12x');
  assert.equal(F.statValueText('comboTime', 0.4), '+0.4 s');
  assert.equal(F.statValueText('cdr', 0.025), '-2.5%');
  assert.equal(F.statValueText('dr', 0.03), '-3%');
  assert.equal(F.deltaText('tap', -0.013), '1.3%');
});

test('procText fills numbers, shares as %, and fixes ordinals (22nd, 12th, 1st)', () => {
  const sky = D.UNIQUES.skysunder;
  assert.equal(F.procText(sky.text, sky.procs[2]), 'Every 22nd tap calls a chain storm for 75x tap damage; every 12th while your combo is 50+');
  const gal = D.UNIQUES.galestriders;
  assert.equal(F.procText(gal.text, gal.procs[0]), 'Your combo fades 50% as fast');
  const ev = D.UNIQUES.eventide;
  assert.match(F.procText(ev.text, ev.procs[2]), /\+2% tap damage until it breaks \(up to \+100%\)/);
  const pol = D.UNIQUES.polaris;
  assert.match(F.procText(pol.text, pol.procs[0]), /up to \+10 s/); // polaris cap is seconds, not a share
  const dw = D.UNIQUES.dawnwake;
  assert.match(F.procText(dw.text, dw.procs[0]), /pay \+100% gold/);
});

test('uniqueLines: now + next breakpoint (+10, then the cap), none at the cap', () => {
  const it = mk({ base: 'thunderclap', rarity: 4, main: { stat: 'tap', roll: 0.5 }, unique: 'thunderclap' });
  assert.equal(F.uniqueLines(it)!.now, F.procText(D.UNIQUES.thunderclap.text, procOf(it)!));
  assert.match(F.uniqueLines(it)!.next!, /^\+10: Every 45th tap/);
  it.plus = 10;
  assert.match(F.uniqueLines(it)!.next!, /^\+15: Every 40th tap/);
  it.plus = 15;
  assert.equal(F.uniqueLines(it)!.next, null);
  assert.equal(F.uniqueLines(mk({ base: 'driftBand', rarity: 2, main: { stat: 'gold', roll: 0.5 } })), null);
});

test('countdowns: local midnight and Monday from trusted time + tz', () => {
  const day0 = Date.UTC(2026, 10, 14); // Saturday
  assert.equal(F.msToMidnight(day0 + 3600000, 0), 23 * 3600000);
  assert.equal(F.msToMidnight(day0 + 3600000, 120), 21 * 3600000); // UTC+2: local 03:00
  assert.equal(F.msToWeek(day0 + 3600000, 0), 23 * 3600000 + 86400000); // Sat 01:00 -> Mon 00:00
  assert.equal(F.countdown(3 * 3600000 + 12 * 60000), '3 h 12 m');
  assert.equal(F.countdown(65000), '1 m 05 s');
  assert.equal(F.countdown(2 * 86400000 + 4 * 3600000), '2 d 4 h');
});

test('windowRange: visible rows + overscan, clamped; gridCols fills the width', () => {
  assert.deepEqual(M.windowRange(0, 400, 70, 100, 2), { first: 0, last: 8 });
  assert.deepEqual(M.windowRange(700, 400, 70, 100, 2), { first: 8, last: 18 });
  assert.deepEqual(M.windowRange(99999, 400, 70, 10, 2), { first: 10, last: 10 });
  assert.deepEqual(M.windowRange(-50, 400, 70, 3, 2), { first: 0, last: 3 });
  assert.deepEqual(M.windowRange(0, 400, 70, 0), { first: 0, last: 0 });
  // 375 px phone sheet (351 px inside the padding): 5 columns; 440 px: 6; drawer 736 px: 10
  assert.equal(M.gridCols(349).cols, 5);
  assert.equal(M.gridCols(414).cols, 6);
  assert.equal(M.gridCols(734).cols, 10);
  for (const w of [349, 378, 414, 734]) { const { cols, tile } = M.gridCols(w); assert.ok(cols * tile + (cols - 1) * 6 <= w, `fits ${w}`); assert.ok(tile >= 62); }
});

test('invItems: filters by kind/rarity/set/locked and sorts (power, rarity, ilvl, newest)', () => {
  const g = fresh();
  const a = put(g, mk({ base: 'driftBand', rarity: 1, ilvl: 10, main: { stat: 'gold', roll: 0.2 } }));
  const b = put(g, mk({ base: 'emberFang', rarity: 3, ilvl: 50, main: { stat: 'tap', roll: 0.9 }, set: 'wyrmfire' }));
  const c = put(g, mk({ base: 'aviatorCowl', rarity: 2, ilvl: 80, main: { stat: 'hp', roll: 0.5 }, locked: true }));
  const ids = (f: Partial<M.InvFilter>) => M.invItems(g, { ...M.DEFAULT_FILTER, ...f }).map((i) => i.id);
  assert.deepEqual(ids({}), [b.id, c.id, a.id].sort((x, y) => G.itemScore(G.itemById(g, y)!) - G.itemScore(G.itemById(g, x)!)));
  assert.deepEqual(ids({ kind: 'weapon' }), [b.id]);
  assert.deepEqual(ids({ kind: 'sets' }), [b.id]);
  assert.deepEqual(ids({ kind: 'locked' }), [c.id]);
  assert.deepEqual(ids({ rarities: (1 << 1) | (1 << 2) }), ids({}).filter((x) => x !== b.id));
  assert.deepEqual(ids({ sort: 'rarity' }), [b.id, c.id, a.id]);
  assert.deepEqual(ids({ sort: 'ilvl' }), [c.id, b.id, a.id]);
  assert.deepEqual(ids({ sort: 'newest' }), [c.id, b.id, a.id]);
});

test('salvagePreview skips equipped and locked; belowIds mirrors salvageBelow', () => {
  const g = fresh();
  const a = put(g, mk({ base: 'driftBand', rarity: 0, ilvl: 1, main: { stat: 'gold', roll: 0.2 } }));
  const b = put(g, mk({ base: 'emberFang', rarity: 0, ilvl: 1, main: { stat: 'tap', roll: 0.9 } }));
  const c = put(g, mk({ base: 'cometLoop', rarity: 1, ilvl: 1, main: { stat: 'gold', roll: 0.5 }, locked: true }));
  const s = put(g, mk({ base: 'cragGrips', rarity: 1, ilvl: 1, main: { stat: 'cdr', roll: 0.5 }, set: 'gilded' }));
  G.equip(g, 'weapon', b.id);
  const p = M.salvagePreview(g, [a.id, b.id, c.id]);
  assert.equal(p.n, 1);
  assert.equal(p.skipped, 2);
  assert.equal(p.glimmer, G.salvageValue(a).glimmer);
  assert.deepEqual(M.belowIds(g, 1), [a.id]); // b equipped, c locked, s a set piece
  void s;
});

test('compareTarget: same slot; rings fill an empty slot, else replace the weaker; compareLines deltas', () => {
  const g = fresh();
  const w1 = put(g, mk({ base: 'emberFang', rarity: 2, ilvl: 1, main: { stat: 'tap', roll: 0 } }));
  const w2 = put(g, mk({ base: 'cirrusSpike', rarity: 3, ilvl: 1, main: { stat: 'tap', roll: 1 } }));
  G.equip(g, 'weapon', w1.id);
  assert.equal(M.compareTarget(g, w2).other, w1);
  assert.equal(M.compareTarget(g, w1).other, w1); // the equipped item compares against itself
  const d = M.compareLines(w2, w1).find((l) => l.stat === 'tap')!;
  assert.ok(Math.abs(d.delta - (G.statValue('tap', 'main', 3, 1, 1, 0) - G.statValue('tap', 'main', 2, 1, 0, 0))) < 1e-12);
  const r1 = put(g, mk({ base: 'driftBand', rarity: 1, ilvl: 1, main: { stat: 'gold', roll: 0 } }));
  const r2 = put(g, mk({ base: 'cometLoop', rarity: 4, ilvl: 1, main: { stat: 'gold', roll: 1 } }));
  const r3 = put(g, mk({ base: 'sunwheelRing', rarity: 2, ilvl: 1, main: { stat: 'gold', roll: 0.5 } }));
  G.equip(g, 'ring1', r2.id);
  assert.deepEqual(M.compareTarget(g, r3), { slot: 'ring2', other: null });
  G.equip(g, 'ring2', r1.id);
  assert.deepEqual(M.compareTarget(g, r3), { slot: 'ring2', other: r1 });
});

test('questOrder: claimable, in progress, claimed; pityLeft; topRarity; trophyOrder; nextColor', () => {
  const q = (progress: number, target: number, claimed = false): D.QuestState => ({ id: 'taps', progress, target, claimed });
  assert.deepEqual(M.questOrder([q(1, 2), q(5, 5, true), q(3, 3), q(0, 4)]), [2, 0, 3, 1]);
  assert.deepEqual(M.pityLeft({ pulls: 0, sinceEpic: 6, sinceLegend: 23, guaranteed: false }), { epic: 4, legend: 37 });
  assert.equal(M.topRarity([{ rarity: 1 }, { rarity: 4 }, { rarity: 2 }]), 4);
  const row = (state: 'locked' | 'claimable' | 'claimed', progress: number, id: string) => ({ state, progress, def: { id } as D.TrophyDef });
  assert.deepEqual(M.trophyOrder([row('claimed', 1, 'a'), row('locked', 0.2, 'b'), row('claimable', 1, 'c'), row('locked', 0.8, 'd')]).map((r) => r.def.id), ['c', 'd', 'b', 'a']);
  assert.deepEqual(M.nextColor(0), { id: 'sky', color: '#7fd4ff', need: 500 });
  assert.equal(M.nextColor(99999), null);
});

test('trophyCat covers every trophy; craftAllPlan cascades upward within the Glimmer', () => {
  const cats = new Set(D.TROPHIES.map(M.trophyCat));
  for (const c of ['bosses', 'climb', 'gear', 'gems', 'login', 'hidden'] as const) assert.ok(cats.has(c), c);
  assert.equal(M.trophyCat(D.TROPHIES.find((t) => t.id === 'boss-1')!), 'bosses');
  // 9 T1 -> 3 T2 -> 1 T3: 4 crafts, 3 x 10 + 1 x 20 Glimmer
  assert.deepEqual(M.craftAllPlan([9, 0, 0, 0, 0, 0, 0, 0], 1e9), { crafts: 4, glimmer: 50 });
  assert.deepEqual(M.craftAllPlan([9, 0, 0, 0, 0, 0, 0, 0], 25), { crafts: 2, glimmer: 20 });
  assert.deepEqual(M.craftAllPlan([2, 2, 0, 0, 0, 0, 0, 0], 1e9), { crafts: 0, glimmer: 0 });
});

test('rewardChip and modsSummary read like the screens show them', () => {
  assert.deepEqual(F.rewardChip({ t: 'cur', cur: 'keys', n: 2 }), { icon: 'cache-key', text: '2', title: '2 Cache Keys' });
  assert.equal(F.rewardChip({ t: 'cur', cur: 'skyhearts', n: 1 }).title, '1 Skyheart');
  assert.equal(F.rewardChip({ t: 'gold', minutes: 30 }).text, '30 min');
  assert.equal(F.rewardChip({ t: 'item', rarity: 4, unique: true }).title, 'Legendary unique');
  assert.deepEqual(F.modsSummary(D.NEUTRAL_GEAR_MODS as D.GearMods), []);
  const m = { ...D.NEUTRAL_GEAR_MODS, tap: 1.38, crew: 1.22, cooldown: 0.94, critChance: 0.04, procs: [] } as D.GearMods;
  assert.deepEqual(F.modsSummary(m), ['Tap +38%', 'Crit +4%', 'Crew +22%', 'Cooldowns -6%']);
  assert.equal(F.gemIcon('ruby', 3), 'gem-ruby-1');
  assert.equal(F.gemIcon('ruby', 4), 'gem-ruby-2');
  assert.equal(F.gemIcon('ruby', 8), 'gem-ruby-3');
});
