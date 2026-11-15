/**
 * Gear economy simulator (v0.2 slice-gear, design §9): 30 days of an ACTIVE and an IDLE player through the real reducers
 * (calendar, quests, trophies, boss drops, caches, summons, enchanting, gems, the Forge, the trader). Prints the currency flow
 * per week by source and sink, and the power multiples against the design's budget.  Run: npx tsx sim/gear-econ.ts [--seeds=3]
 * shortcut: best floor per day is an assumed curve (FLOORS), not the engine sim; wave 2 swaps in the engine sim's marks.
 */
import * as D from '../src/core/gear-data';
import type { GearCtx, GearEvent, GearState, StatId } from '../src/core/gear-data';
import * as G from '../src/core/gear';
import * as T from '../src/core/daily';
import { claimTrophy, feed } from '../src/core/achievements';
import { pull } from '../src/core/gacha';
import { enchant, enchantQuote, salvageBelow } from '../src/core/enchant';
import { craftGem, socketGem } from '../src/core/gems';
import { forge, forgeList, refine } from '../src/core/forge';

type Profile = 'active' | 'idle';
/** Assumed best floor at the end of day 1, 7 and 30 (linear between). */
const FLOORS: Record<Profile, [number, number, number]> = { active: [80, 130, 220], idle: [55, 95, 160] };
const BUDGET = {
  active: [1.4, 2.5, 5.0], idleCap: [1.15, 1.35, 1.7], gold: [1.15, 1.4, 1.9], survival: [1.25, 1.8, 3.0],
} as const;
const TOL = 0.35;
const WEIGHTS: Record<Profile, Partial<Record<StatId, number>>> = {
  active: { tap: 1.5, critChance: 1.5, critDmg: 1.5, abilityPower: 1.2, cdr: 1.2, crew: 0.3, offline: 0.2 },
  idle: { crew: 1.5, gold: 1.5, offline: 1.5, dragon: 1.2, tap: 0.5, critChance: 0.5, critDmg: 0.5 },
};
const floorOn = (p: Profile, d: number): number => {
  const [a, b, c] = FLOORS[p];
  return Math.round(d <= 1 ? a : d <= 7 ? a + ((b - a) * (d - 1)) / 6 : b + ((c - b) * (d - 7)) / 23);
};

interface Flow { src: Record<string, Record<string, number>>; sink: Record<string, Record<string, number>> }
function note(flow: Flow, week: number, tag: string, ev: GearEvent[]) {
  for (const e of ev) if (e.t === 'cur' && e.n !== 0) {
    const side = e.n > 0 ? flow.src : flow.sink;
    const k = `w${week}|${e.cur}|${tag}`;
    side[k] ??= { n: 0 };
    side[k].n += Math.abs(e.n);
  }
}

function playDay(g: GearState, p: Profile, d: number, rng: () => number, flow: Flow): void {
  const week = Math.min(5, Math.ceil(d / 7));
  const best = floorOn(p, d);
  const ctx: GearCtx = { bestFloor: best, dragon: d >= 1, abilities: true, gold: 1e300, goldPerMin: 1 };
  const clock = { now: Date.UTC(2026, 10, 15 + d, 9), tz: 0 }; // 09:00 local, one day apart
  const log = (tag: string, r: { events: GearEvent[] }) => { note(flow, week, tag, r.events); return r; };
  log('refresh', T.refresh(g, clock, ctx, rng));
  if (d === 1) log('welcome', G.welcome(g, ctx, rng));
  log('login', T.claimLogin(g, clock, ctx, rng));
  // the day's play, as LiveEvents
  const active = p === 'active';
  const climbs = active ? 2 : 1;
  const ev: GearEvent[] = [];
  const f = (e: D.LiveEvent) => ev.push(...feed(g, e, ctx, rng));
  for (let c = 0; c < climbs; c++) {
    for (let fl = 1; fl <= best; fl++) {
      f({ t: 'floor', floor: fl });
      if (fl % 5 === 0) f({ t: 'guardianKill', floor: fl });
      if (fl % 10 === 7) f({ t: 'eliteKill', floor: fl });
    }
    f({ t: 'reforge' });
  }
  f({ t: 'kill', n: active ? 1500 : 800 });
  f({ t: 'play', seconds: active ? 90 * 60 : 10 * 60 });
  f({ t: 'breath', n: active ? 1500 : 600 });
  if (active) {
    f({ t: 'tap', n: 6000 });
    f({ t: 'combo', chain: 40 + d * 3 });
    for (let i = 0; i < 60; i++) f({ t: 'ability' });
  }
  note(flow, week, 'bosses+play', ev);
  // gear upkeep the player does in the menus
  const cacheEv: GearEvent[] = []; // keys go to the best caches first
  for (const grade of ['zenith', 'gale', 'drift'] as const) for (let r = G.openCache(g, grade, ctx, rng); r.ok; r = G.openCache(g, grade, ctx, rng)) cacheEv.push(...r.events);
  note(flow, week, 'caches', cacheEv);
  if (g.daily.freePull) log('summon', pull(g, 'standard', 1, ctx, rng));
  while (g.wallet.skyglass + g.wallet.sigils * 100 >= 1000) log('summon', pull(g, 'standard', 10, ctx, rng));
  while (g.wallet.sigils > 0 || g.wallet.skyglass >= 100) log('summon', pull(g, 'standard', 1, ctx, rng));
  // enchant the equipped item with the lowest level while Glimmer lasts (keep 300 for crafting)
  for (let guard = 0; guard < 400; guard++) {
    const its = G.equippedItems(g).filter((i) => !enchantQuote(i).capped).sort((a, b) => a.plus - b.plus);
    const it = its[0];
    if (!it) break;
    const q = enchantQuote(it);
    if (g.wallet.glimmer - q.glimmer < 300 || g.wallet.starsilver < q.starsilver) break;
    log('enchant', enchant(g, it.id, rng));
  }
  // then the Forge; Skyhearts above a reserve for it go to featured summons
  for (const s of D.SHARD_IDS) if (g.mats[s] >= D.REFINE_IN) log('forge', refine(g, s, Math.floor(g.mats[s] / D.REFINE_IN)));
  for (const st of forgeList(g, ctx)) if (st.canCraft) log('forge', forge(g, st.recipe.id, ctx, rng));
  while (g.wallet.skyhearts >= 9 + 20) log('summon', pull(g, 'featured', 10, ctx, rng));
  // gems: craft up while keeping 3 of each tier for recipes; socket the best fits
  for (const t of D.GEM_TYPES) for (let tier = 1; tier < D.GEM_TIERS; tier++) while (g.gems[t][tier - 1] >= 6 && craftGem(g, t, tier).ok) { /* craft */ }
  const w = (s: StatId) => WEIGHTS[p][s] ?? 1;
  G.equipBest(g, w);
  for (const it of G.equippedItems(g)) it.sockets.forEach((s, i) => {
    if (s) return;
    for (const t of D.SOCKET_TYPES[G.kindOf(it)]) {
      if (it.sockets.some((x) => x?.[0] === t)) continue;
      for (let tier = D.GEM_TIERS; tier >= 1; tier--) if (g.gems[t][tier - 1] > 0) { socketGem(g, it.id, i, t, tier); return; }
    }
  });
  log('salvage', salvageBelow(g, 2)); // keeps Epic+, set pieces, uniques, locked and equipped items
  // claims: quests, chests, trophies (all by tap)
  g.daily.quests.forEach((_, i) => log('quests', T.claimQuest(g, 'daily', i, ctx, rng)));
  log('quests', T.claimBonus(g, 'daily', ctx, rng));
  g.daily.weekly.forEach((_, i) => log('weekly', T.claimQuest(g, 'weekly', i, ctx, rng)));
  log('weekly', T.claimBonus(g, 'weekly', ctx, rng));
  for (const [id, v] of Object.entries(g.trophies)) if (v === 1) log('trophies', claimTrophy(g, id, ctx, rng));
  if (active) log('trader', T.trade(g, 'skyheart', ctx, rng));
}

function run(p: Profile, seed: number) {
  const g = G.newGearState(seed);
  const rng = T.seeded(seed * 7919);
  const flow: Flow = { src: {}, sink: {} };
  const marks: Record<number, ReturnType<typeof snapshot>> = {};
  for (let d = 1; d <= 30; d++) {
    playDay(g, p, d, rng, flow);
    if (d === 1 || d === 7 || d === 30) marks[d] = snapshot(g);
  }
  return { g, flow, marks };
}
function snapshot(g: GearState) {
  const m = G.gearMods(g);
  return {
    active: G.activeMult(m), idle: G.idleMult(m), gold: m.gold, survival: G.survivalMult(m), score: G.gearScore(g),
    parts: `tap x${m.tap.toFixed(2)} crit +${m.critChance.toFixed(3)}/+${m.critMult.toFixed(2)}x ap x${m.abilityPower.toFixed(2)} cd x${m.cooldown.toFixed(2)}`,
    gear: G.equippedItems(g).map((i) => `${"CURELX"[i.rarity]}+${i.plus}`).join(" "),
  };
}

const seeds = Number(process.argv.find((a) => a.startsWith('--seeds='))?.slice(8) ?? 3);
const res = { active: [] as ReturnType<typeof run>[], idle: [] as ReturnType<typeof run>[] };
for (const p of ['active', 'idle'] as const) for (let s = 1; s <= seeds; s++) res[p].push(run(p, s));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const f2 = (x: number) => x.toFixed(2);

console.log(`gear-econ: 30 days x ${seeds} seeds per profile; floors assumed ${JSON.stringify(FLOORS)}`);
for (const p of ['active', 'idle'] as const) {
  console.log(`\n== ${p.toUpperCase()}: currency flow per week (mean per seed), sources + / sinks -`);
  const keys = new Set<string>();
  for (const r of res[p]) for (const side of [r.flow.src, r.flow.sink]) for (const k of Object.keys(side)) keys.add(k.split('|').slice(1).join('|'));
  const byCur: Record<string, string[]> = {};
  for (const k of [...keys].sort()) {
    const [cur, tag] = k.split('|');
    const cells = [1, 2, 3, 4, 5].map((w) => {
      const plus = mean(res[p].map((r) => r.flow.src[`w${w}|${k}`]?.n ?? 0));
      const minus = mean(res[p].map((r) => r.flow.sink[`w${w}|${k}`]?.n ?? 0));
      return plus || minus ? `${plus ? '+' + Math.round(plus) : ''}${minus ? '-' + Math.round(minus) : ''}` : '.';
    });
    (byCur[cur] ??= []).push(`    ${tag.padEnd(12)} ${cells.map((c) => c.padStart(9)).join('')}`);
  }
  for (const [cur, lines] of Object.entries(byCur)) console.log(`  ${cur}   (weeks 1-4, then days 29-30)\n${lines.join('\n')}`);
  const fin = res[p].map((r) => r.g);
  console.log(`  end wallet: ${D.CURRENCIES.map((c) => `${c} ${Math.round(mean(fin.map((g) => g.wallet[c])))}`).join(', ')}`);
  console.log(`  end: items ${Math.round(mean(fin.map((g) => g.items.length)))}, Legendary+ found ${f2(mean(fin.map((g) => g.metrics.legendaryItems ?? 0)))}, forged ${f2(mean(fin.map((g) => g.metrics.forged ?? 0)))}, ` +
    `codex ${Math.round(mean(fin.map((g) => G.codexCount(g))))}/48, trophies claimed ${Math.round(mean(fin.map((g) => Object.values(g.trophies).filter((v) => v === 2).length)))}, cache level ${f2(mean(fin.map((g) => g.cacheLevel)))}`);
}

console.log('\n== POWER vs budget (x over no gear; mean of seeds)');
let fails = 0;
const check = (label: string, got: number, want: number, kind: 'near' | 'max' | 'min') => {
  const ok = kind === 'near' ? Math.abs(got - want) / want <= TOL : kind === 'max' ? got <= want : got >= want;
  if (!ok) fails++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label.padEnd(34)} ${f2(got).padStart(6)}  ${kind === 'near' ? `target ${want} ±${TOL * 100}%` : kind === 'max' ? `<= ${want}` : `>= ${want}`}`);
};
[1, 7, 30].forEach((d, i) => {
  const A = res.active.map((r) => r.marks[d]);
  const I = res.idle.map((r) => r.marks[d]);
  check(`day ${d} active damage (active player)`, mean(A.map((m) => m.active)), BUDGET.active[i], 'near');
  check(`day ${d} idle damage (idle player)`, mean(I.map((m) => m.idle)), BUDGET.idleCap[i], 'max');
  check(`day ${d} gold (active player)`, mean(A.map((m) => m.gold)), BUDGET.gold[i], 'near');
  check(`day ${d} survival (active player)`, mean(A.map((m) => m.survival)), BUDGET.survival[i], 'near');
  if (d >= 7) check(`day ${d} active/idle ratio`, mean(A.map((m) => m.active)) / mean(I.map((m) => m.idle)), 2, 'min');
  console.log(`       gear score active ${Math.round(mean(A.map((m) => m.score)))} / idle ${Math.round(mean(I.map((m) => m.score)))}; idle player's own active x${f2(mean(I.map((m) => m.active)))}; seed-1 active wears ${A[0].gear}; ${A[0].parts}`);
});
console.log(fails ? `\n${fails} budget line(s) FAIL` : '\nall budget lines PASS');
process.exitCode = fails ? 1 : 0;
