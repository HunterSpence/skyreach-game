/**
 * Skyreach balance simulator: gates G3 + G3b (per class, G3c.1) and G3c-G3h, docs/plan/2026-11-13-v0.1-gates.md.
 * `npm run sim` runs every gate on seeds 1-20 across a worker pool and exits 1 on any FAIL.
 * Flags: --quick (seeds 1-6, 3-day week runs; for iteration only, gates are judged on the full run)
 *        --seeds=1-5  --only=g3,g3c,g3e,g3f,g3g,g10,g11  --classes=breaker,captain  --workers=N  --quiet
 * v0.2 (2026-11-14): G10 (active play matters) and G11 (Sky Atlas routes) from docs/plan/2026-11-14-v0.2-gates.md; they replace
 * G3d (Boons), G3h (tap share) and the Idle half of G3.2.
 *        --set='{"dragonPower":[...]}' (JSON knob overrides for every job; write 1e9 for an open-ended segment)
 *        --trace=active|idle [--hours=1] [--class=id] (one seed's timeline, single-threaded)
 */
import { ATLAS_ROUTE_IDS, CLASS_IDS, CREW_IDS } from '../src/core/api';
import type { ClassId } from '../src/core/api';
import * as B from '../src/core/balance';
import * as E from '../src/core/engine';
import { ACTIVE, Bot, IDLE } from './bot';
import type { Reforge, Trace } from './bot';
import type { Job, ProfileName, Result } from './jobs';
import { defaultWorkers, runPool } from './pool';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.join('=') || 'true'];
  }),
);
const QUICK = args.quick === 'true';
const SET = args.set ? (JSON.parse(args.set) as Partial<typeof B.K>) : undefined;
if (SET) B.tune(SET);
const [s0, s1] = (args.seeds ?? (QUICK ? '1-6' : '1-20')).split('-').map(Number);
const SEEDS = Array.from({ length: (s1 ?? s0) - s0 + 1 }, (_, i) => s0 + i);
const CLASSES = (args.classes ? args.classes.split(',') : CLASS_IDS) as ClassId[];
const ONLY = args.only ? new Set(args.only.split(',')) : null;
const want = (g: string) => !ONLY || ONLY.has(g);
const WORKERS = Math.max(1, Number(args.workers ?? defaultWorkers()));
const WEEK_DAYS = QUICK ? 3 : 7;
const NO_DRAGON: Partial<typeof B.K> = { dragonHatchKills: 1e9 };

// ---------- Stats + output ----------
const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};
const fmt = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
let failed = 0;
function gate(id: string, label: string, values: number[], unit: string, ok: (v: number) => boolean, range: string, d = 1, seeds = SEEDS): void {
  const pass = values.length > 0 && values.every(ok);
  if (!pass) failed++;
  const mn = Math.min(...values), md = median(values), mx = Math.max(...values);
  console.log(`${id} ${label} ${fmt(md, d)}${unit} (min ${fmt(mn, d)} / med ${fmt(md, d)} / max ${fmt(mx, d)}) ${range} ${pass ? 'PASS' : 'FAIL'}`);
  if (!pass && !args.quiet && seeds.length === values.length) console.log(`    failing seeds: ${seeds.filter((_, i) => !ok(values[i])).join(',')}`);
}
/** A gate on one derived number (no per-seed spread). */
function check(id: string, label: string, value: number, ok: boolean, range: string, d = 3): void {
  if (!ok) failed++;
  console.log(`${id} ${label} ${fmt(value, d)} ${range} ${ok ? 'PASS' : 'FAIL'}`);
}
function longestGap(times: number[], horizon: number): number {
  const pts = [0, ...times.filter((t) => t <= horizon), horizon].sort((a, b) => a - b);
  let g = 0;
  for (let i = 1; i < pts.length; i++) g = Math.max(g, pts[i] - pts[i - 1]);
  return g;
}
const ratio = (r: Reforge) => B.sparkMult(r.after) / B.sparkMult(r.before);

// ---------- --trace: one seed's timeline (search aid, not a gate) ----------
if (args.trace) {
  const b = new Bot(args.trace === 'idle' ? IDLE : ACTIVE, SEEDS[0], { cls: (args.class ?? CLASS_IDS[0]) as ClassId });
  const hours = Number(args.hours ?? 1);
  let lastBest = 0;
  let lastR = 0;
  for (let sec = 1; sec <= hours * 3600; sec++) {
    b.play(1, B.TICK);
    if (b.s.bestFloor !== lastBest || b.tr.reforges.length !== lastR) {
      lastBest = b.s.bestFloor;
      lastR = b.tr.reforges.length;
      const s = b.s;
      console.log(`${fmt(b.t, 0).padStart(6)} s best ${s.bestFloor} climb ${s.climbBestFloor} floor ${s.floor} R${lastR} sparks ${s.sparks} x${fmt(B.sparkMult(s.sparks), 2)} tap ${E.tapDamage(s, false).toExponential(2)} dps ${E.crewDps(s).toExponential(2)} hp ${B.sentinelHp(s.floor).toExponential(2)} gold ${s.gold.toExponential(2)} pet ${s.roster.pet ?? '-'} L${s.roster.pet ? s.roster.pets[s.roster.pet].level : 0} embers ${s.embers} lv ${s.climberLevel},${Object.values(s.crew).join(',')}`);
    }
  }
  process.exit(0);
}

// ---------- The job plan ----------
const jobs: Job[] = [];
const add = (j: Omit<Job, 'id'>): void => {
  jobs.push({ ...j, id: jobs.length, set: SET || j.set ? { ...SET, ...j.set } : undefined });
};
const needCore = ['g3', 'g3c', 'g3e', 'g3f', 'g3g', 'g10'].some(want);
for (const cls of CLASSES) for (const seed of SEEDS) {
  if (needCore) {
    add({ profile: 'active', seed, cls, hours: 24 });
    add({ profile: 'idle', seed, cls, hours: 24 });
    add({ profile: 'casual', seed, cls, hours: 7 * 24 });
  }
  if (want('g3') || want('g3g')) add({ profile: 'failer', seed, cls, hours: 2 });
  if (want('g3')) {
    add({ profile: 'active', seed, cls, hours: WEEK_DAYS * 24, week: true });
    add({ profile: 'idle', seed, cls, hours: WEEK_DAYS * 24, week: true });
  }
  if (want('g3f')) add({ profile: 'active', seed, cls, hours: 1, abilities: false });
  if (want('g10')) add({ profile: 'active', seed, cls, hours: 1, skilled: true });
  if (want('g3g')) {
    add({ profile: 'active', seed, cls, hours: 24, set: NO_DRAGON });
    add({ profile: 'idle', seed, cls, hours: 24, set: NO_DRAGON });
    add({ profile: 'casual', seed, cls, hours: 24, set: NO_DRAGON });
  }
  if (want('g11')) for (const route of ATLAS_ROUTE_IDS) {
    add({ profile: 'active', seed, cls, hours: 2, route });
    add({ profile: 'idle', seed, cls, hours: 2, route });
    add({ profile: 'casual', seed, cls, hours: 2, route });
  }
}
if (want('g3c') && CLASSES.length === CLASS_IDS.length) for (const seed of SEEDS) {
  add({ profile: 'active', seed, cls: 'hopper', hours: 24 });
  add({ profile: 'idle', seed, cls: 'hopper', hours: 24 });
  add({ profile: 'casual', seed, cls: 'hopper', hours: 24 });
}

const t0 = Date.now();
const results = await runPool(jobs, WORKERS);
const find = (f: (j: Job) => boolean): Result[] => results.filter((r) => f(r.job)).sort((a, b) => a.job.seed - b.job.seed);
const plain = (j: Job) => !j.route && !j.skilled && j.abilities !== false && !j.week && !(j.set && 'dragonHatchKills' in j.set && j.set.dragonHatchKills !== SET?.dragonHatchKills);
const core = (cls: ClassId | 'hopper', p: ProfileName): Result[] => find((j) => j.cls === cls && j.profile === p && plain(j));

console.log(`Skyreach sim · seeds ${SEEDS[0]}-${SEEDS[SEEDS.length - 1]} · classes ${CLASSES.join(',')} · ${jobs.length} runs on ${WORKERS} workers · MAX_FLOOR ${B.maxFloor()}${QUICK ? ' · QUICK (not a gate run)' : ''}${SET ? ' · set ' + JSON.stringify(SET) : ''}`);

// ---------- G3 + G3b, once per class (G3c.1: every class passes every G3 and G3b gate) ----------
if (want('g3')) for (const cls of CLASSES) {
  const P = `[${cls}]`;
  const active = core(cls, 'active').map((r) => r.tr);
  const idle = core(cls, 'idle').map((r) => r.tr);
  const casual = core(cls, 'casual');
  const mins = (k: 'firstKill' | 'firstBuy' | 'floor5' | 'floor20') => active.map((t) => t[k]);
  console.log(`${P} info active first kill ${fmt(median(mins('firstKill')))} s · first buy ${fmt(median(mins('firstBuy')))} s · first Guardian (floor 5) ${fmt(median(mins('floor5')))} s (medians)`);
  gate(`${P} G3.1`, 'active first floor-20 at', active.map((t) => t.floor20 / 60), ' min', (v) => v >= 8 && v <= 15, 'in [8,15]');
  gate(`${P} G3.2`, 'active longest gap between progress events in first 60 min', active.map((t) => longestGap(t.progress, 3600)), ' s', (v) => v <= 180, '<= 180', 0);
  const r = (t: Trace) => (t.reforges.length ? t.t2 / t.climb1Reach[t.reforges[0].climbBest] : Infinity);
  gate(`${P} G3.3`, 'active T2/T1 (second climb back to B1)', active.map(r), '', (v) => v <= 0.5, '<= 0.5', 2);
  const idleReforged = idle.filter((t) => t.reforges.length && t.reforges[0].t <= 7200);
  console.log(`${P} info idle first Reforge at ${fmt(median(idle.map((t) => (t.reforges[0]?.t ?? Infinity) / 60)))} min (median); ${idleReforged.length}/${idle.length} seeds reforge within 2 h`);
  if (idleReforged.length) gate(`${P} G3.3`, 'idle T2/T1 (seeds that reforge within 2 h)', idle.map((t) => (t.reforges.length && t.reforges[0].t <= 7200 ? r(t) : 0)), '', (v) => v <= 0.5, '<= 0.5', 2);
  gate(`${P} G3b.1`, 'active first buy at', active.map((t) => t.firstBuy), ' s', (v) => v <= 10, '<= 10');
  gate(`${P} G3b.1`, 'active first arrival on floor 5 at', active.map((t) => t.floor5), ' s', (v) => v <= 90, '<= 90');
  gate(`${P} G3b.2`, 'casual 7 d: fewest affordable buys at a return session open', casual.map((c) => c.casual!.minAffordable), '', (v) => v >= 1, '>= 1 (session 1 at t=0 is a new game with 0 gold by the api.ts contract)', 0);
  gate(`${P} G3b.2`, 'casual 7 d: consecutive session pairs with no record or Reforge', casual.map((c) => c.casual!.dryPairs), '', (v) => v === 0, '== 0', 0);
  const failer = find((j) => j.cls === cls && j.profile === 'failer').map((x) => x.tr);
  console.log(`${P} info active Embers/h over 2 h: med ${fmt(median(active.map((t) => t.embers2h / 2)))}`);
  gate(`${P} G3b.3`, 'failer minus active Embers/h over 2 h', failer.map((t, i) => t.embers2h / 2 - active[i].embers2h / 2), '', (v) => v <= 0, '<= 0');
  gate(`${P} G3b.4`, 'active Reforges in 24 h', active.map((t) => t.reforges.length), '', (v) => v >= 5, '>= 5', 0);
  for (let k = 0; k < 5; k++)
    gate(`${P} G3b.4`, `Reforge #${k + 1} sparkMult ratio`, active.map((t) => (t.reforges[k] ? ratio(t.reforges[k]) : 0)), '', (v) => v >= 1.5 && v <= 4, 'in [1.5,4]', 2);
  for (const p of ['active', 'idle'] as const) {
    const wk = find((j) => j.cls === cls && j.profile === p && !!j.week);
    gate(`${P} G3b.5`, `${p} ${WEEK_DAYS} d hourly checks failing (floor >= MAX_FLOOR or a number non-finite / > 1e300)`, wk.map((x) => x.week!.bad), '', (v) => v === 0, '== 0', 0);
    for (const x of wk) if (x.week!.bad && !args.quiet) console.log(`    ${p} seed ${x.job.seed}: ${x.week!.badNumber}`);
    const fpd = median(wk.map((x) => x.week!.perDay));
    console.log(`${P} info ${p} ${WEEK_DAYS} d: top floor med ${median(wk.map((x) => x.week!.top))} · ${fmt(fpd)} floors/day · projected ${fmt(B.maxFloor() / fpd, 0)} days to MAX_FLOOR ${B.maxFloor()}`);
  }
}

// ---------- G3c: classes ----------
const PROFILES3 = ['active', 'idle', 'casual'] as const;
const at = (rs: Result[], h: number) => median(rs.map((r) => r.marks[h - 1]));
/** Median over seeds of the time the all-time best first reached floor f (Infinity for a seed that never did). */
const timeTo = (rs: Result[], f: number) => median(rs.map((r) => r.tr.bestAt[f] ?? Infinity));
if (want('g3c') && CLASSES.length === CLASS_IDS.length) {
  console.log('G3c class table: median best floor (1 h / 24 h) per profile, and Active first floor 20');
  console.log(`    ${'class'.padEnd(12)}${PROFILES3.map((p) => `${p} 1h/24h`.padStart(18)).join('')}   floor20 (min)`);
  for (const cls of CLASS_IDS)
    console.log(`    ${B.CLASS[cls].name.padEnd(12)}${PROFILES3.map((p) => `${fmt(at(core(cls, p), 1))} / ${fmt(at(core(cls, p), 24))}`.padStart(18)).join('')}   ${fmt(median(core(cls, 'active').map((r) => r.tr.floor20 / 60)), 2)}`);
  for (const p of PROFILES3) for (const h of [1, 24]) {
    const meds = CLASS_IDS.map((c) => at(core(c, p), h));
    check('G3c.2', `${p} ${h} h median best floor, best/worst class (${CLASS_IDS.map((c, i) => `${c} ${fmt(meds[i])}`).join(', ')})`, Math.max(...meds) / Math.min(...meds), Math.max(...meds) <= 1.12 * Math.min(...meds), '<= 1.12');
  }
  const f20 = CLASS_IDS.map((c) => median(core(c, 'active').map((r) => r.tr.floor20)));
  check('G3c.2', `active first floor 20, fastest/slowest class median (${CLASS_IDS.map((c, i) => `${c} ${fmt(f20[i] / 60, 2)} min`).join(', ')})`, Math.min(...f20) / Math.max(...f20), Math.min(...f20) >= 0.85 * Math.max(...f20), '>= 0.85');
  const top = Object.fromEntries(PROFILES3.map((p) => [p, Math.max(...CLASS_IDS.map((c) => at(core(c, p), 24)))]));
  for (const c of CLASS_IDS) {
    const near = PROFILES3.filter((p) => at(core(c, p), 24) >= 0.97 * top[p]);
    check('G3c.3', `${c} is top or within 3% on 24 h median best floor in: ${near.join(', ') || 'none'} (count)`, near.length, near.length >= 1, '>= 1', 0);
    const dominant = PROFILES3.every((p) => {
      const mine = at(core(c, p), 24);
      return CLASS_IDS.every((o) => o === c || mine > 1.03 * at(core(o, p), 24));
    });
    check('G3c.3', `${c} tops all three profiles by > 3% (1 = yes)`, dominant ? 1 : 0, !dominant, '== 0', 0);
  }
  for (const p of PROFILES3) {
    const F = Math.floor(Math.min(...CLASS_IDS.map((c) => at(core(c, p), 24))));
    const ts = CLASS_IDS.map((c) => timeTo(core(c, p), F));
    check('G3c.2b', `${p} time to first reach F = ${F} (lowest 24 h class median), slowest/fastest class median (${CLASS_IDS.map((c, i) => `${c} ${fmt(ts[i] / 3600, 2)} h`).join(', ')})`, Math.max(...ts) / Math.min(...ts), Math.max(...ts) <= 1.25 * Math.min(...ts), '<= 1.25');
  }
  for (const p of PROFILES3) {
    const hop = core('hopper', p);
    const picks = hop.map((r) => r.tr.classes);
    const mix = CLASS_IDS.map((c) => `${c} ${picks.flat().filter((x) => x === c).length}`).join(', ');
    check('G3c.4', `${p} hopper 24 h median best floor / best single class (${fmt(at(hop, 24))} vs ${fmt(top[p])}; picks: ${mix})`, at(hop, 24) / top[p], at(hop, 24) <= 1.05 * top[p], '<= 1.05');
  }
  const runs = results.filter((r) => !r.job.week && r.job.cls !== 'hopper');
  const bad = runs.filter((r) => r.tr.classes.length !== r.tr.reforges.length + 1).length;
  check('G3c.5', `runs where the free pick was not offered at the new game and every Reforge (of ${runs.length})`, bad, bad === 0, '== 0 (cost and view: unit tests)', 0);
}

// ---------- G11.1: Sky Atlas routes (replaces G3d) ----------
if (want('g11')) for (const cls of CLASSES) {
  const meds: Record<string, Record<string, number>> = {};
  for (const p of PROFILES3) {
    meds[p] = {};
    for (const r of ATLAS_ROUTE_IDS) meds[p][r] = at(find((j) => j.cls === cls && j.profile === p && j.route === r), 2);
  }
  for (const p of ['active', 'casual'] as const) {
    const m = median(ATLAS_ROUTE_IDS.map((r) => meds[p][r]));
    const devs = ATLAS_ROUTE_IDS.map((r) => meds[p][r] / m - 1);
    gate(`[${cls}] G11.1`, `${p} 2 h median best floor per route (${ATLAS_ROUTE_IDS.map((r) => `${r} ${fmt(meds[p][r])}`).join(', ')}) vs the all-route median ${fmt(m)} (deviation)`, devs.map((x) => x * 100), '%', (v) => Math.abs(v) <= 10, 'within ±10%', 1, []);
  }
  const ib = Math.max(...ATLAS_ROUTE_IDS.map((r) => meds.idle[r]));
  const near = ATLAS_ROUTE_IDS.filter((r) => meds.idle[r] >= 0.9 * ib);
  check(`[${cls}] G11.1`, `idle routes within 10% of the best idle route (${ATLAS_ROUTE_IDS.map((r) => `${r} ${fmt(meds.idle[r])}`).join(', ')}) (count)`, near.length, near.length >= 3, '>= 3', 0);
  const dominant = ATLAS_ROUTE_IDS.filter((r) => PROFILES3.every((p) => ATLAS_ROUTE_IDS.every((o) => o === r || meds[p][r] > 1.08 * meds[p][o])));
  check(`[${cls}] G11.1`, `routes that beat every other by > 8% in all three profiles (${dominant.join(',') || 'none'})`, dominant.length, dominant.length === 0, '== 0', 0);
}

// ---------- G3e: every unit matters ----------
if (want('g3e')) for (const cls of CLASSES) {
  const rs = core(cls, 'active');
  for (const c of CREW_IDS) {
    const unl = rs.filter((r) => r.unlocked2h[c]);
    if (!unl.length) continue;
    const share = unl.filter((r) => r.crew2h[c] >= 25).length / unl.length;
    check(`[${cls}] G3e`, `active 2 h: ${c} reaches Lv 25 on this share of the ${unl.length} seeds that unlock it (median top Lv ${median(unl.map((r) => r.crew2h[c]))})`, share, share >= 0.9, '>= 0.9', 2);
  }
}

// ---------- G3f: abilities matter ----------
if (want('g3f')) for (const cls of CLASSES) {
  const on = at(core(cls, 'active'), 1);
  const off = at(find((j) => j.cls === cls && j.profile === 'active' && j.abilities === false), 1);
  check(`[${cls}] G3f`, `active 1 h median best floor with / without abilities (${fmt(on)} / ${fmt(off)})`, on / off - 1, on / off >= 1.05 && on / off <= 1.35, 'in [+5%, +35%]');
}

// ---------- G3g: the dragon ----------
if (want('g3g')) for (const cls of CLASSES) {
  const P = `[${cls}]`;
  for (const p of ['active', 'idle', 'casual', 'failer'] as const) {
    const rs = p === 'failer' ? find((j) => j.cls === cls && j.profile === 'failer') : core(cls, p);
    gate(`${P} G3g.1`, `${p} dragon hatched at`, rs.map((r) => r.tr.hatchAt / 60), ' min', (v) => v <= 120, '<= 120');
  }
  for (const p of ['active', 'idle'] as const) {
    const rs = core(cls, p);
    gate(`${P} G3g.1`, `${p} dragon reaches ${B.DRAGON.stages.skyDragon} at`, rs.map((r) => r.tr.grownAt / 3600), ' h', (v) => v < 24, '< 24 (needed for G3g.2)');
    const share = rs.map((r) => {
      const d = r.tr.dmgGrown;
      return d.breath / (d.tap + d.crew + d.skyfall + d.breath);
    });
    check(`${P} G3g.2`, `${p} dragon share of all damage after it is grown, to 24 h (median; min ${fmt(Math.min(...share) * 100)}% / max ${fmt(Math.max(...share) * 100)}%)`, median(share) * 100, median(share) >= 0.08 && median(share) <= 0.25, '% in [8, 25]', 1);
  }
  for (const p of PROFILES3) {
    // Corrected G3g.3 (gates file rulings): time to reach the no-dragon 24 h median best floor, with vs without.
    const offRuns = find((j) => j.cls === cls && j.profile === p && !!j.set && j.set.dragonHatchKills === NO_DRAGON.dragonHatchKills && !j.route);
    const F = Math.floor(at(offRuns, 24));
    const tOff = timeTo(offRuns, F);
    const tOn = timeTo(core(cls, p), F);
    const cut = 1 - tOn / tOff;
    const label = `${p} time to the no-dragon 24 h best floor ${F}: ${fmt(tOn / 3600, 2)} h with vs ${fmt(tOff / 3600, 2)} h without (shorter by)`;
    if (p === 'casual') console.log(`${P} info G3g.3 ${label} ${fmt(cut * 100)}% (Casual times are quantised to its 8-hourly sessions; judged on Active and Idle)`);
    else check(`${P} G3g.3`, label, cut * 100, cut >= 0.05 && cut <= 0.3, '% in [5, 30]', 1);
  }
}
if (want('g3g') && want('g3c') && CLASSES.length === CLASS_IDS.length)
  console.log('G3g.4 the dragon is in play in every G3c run above (parity, niche, hopper): see those lines');

// ---------- G10: active play matters (v0.2) ----------
if (want('g10')) for (const cls of CLASSES) {
  const P = `[${cls}]`;
  const act = core(cls, 'active');
  const idl = core(cls, 'idle');
  const ratios = idl.map((ir, i) => {
    const F = ir.marks[0];
    return (ir.tr.bestAt[F] ?? Infinity) / (act[i].tr.bestAt[F] ?? Infinity);
  });
  gate(`${P} G10.1`, `T_idle(F) / T_active(F), F = idle's 60-min best floor (med F ${fmt(median(idl.map((r) => r.marks[0])), 0)})`, ratios, 'x', (v) => v >= 2 && v <= 3, 'in [2, 3]', 2);
  const share = act.map((r) => {
    const d = r.tr.dmg2 ?? r.tr.dmg;
    return (100 * d.tap) / (d.tap + d.crew + d.skyfall + d.breath);
  });
  gate(`${P} G10.2`, 'active taps\' share of all damage to Reforge 2', share, '%', (v) => v >= 40, '>= 40 every seed', 1);
  check(`${P} G10.2`, 'active taps\' share to Reforge 2, median', median(share), median(share) <= 75, '<= 75', 1);
  gate(`${P} G10.3`, 'Guardians 5/10/15/20 of climb 1 the crew-only fork at par did NOT lose', act.map((r) => [5, 10, 15, 20].filter((g) => r.tr.par[g] !== true).length), '', (v) => v === 0, '== 0', 0);
  const pairs = act.flatMap((r) => [5, 10, 15, 20].map((g) => r.tr.gWin[g]));
  check(`${P} G10.3`, `active wins climb-1 Guardians 5-20 on the first attempt (share of ${pairs.length} pairs)`, pairs.filter((x) => x === true).length / pairs.length, pairs.filter((x) => x === true).length >= 0.9 * pairs.length, '>= 0.9', 2);
  gate(`${P} G10.3`, 'active most losses at one climb-1 Guardian 5-20', act.map((r) => Math.max(0, ...[5, 10, 15, 20].map((g) => r.tr.gLoss[g] ?? 0))), '', (v) => v <= 1, '<= 1', 0);
  const sent = act.flatMap((r) => Array.from({ length: 14 }, (_, i) => i + 6).filter((f) => !B.isGuardianFloor(f) && f in r.tr.par).map((f) => r.tr.par[f]));
  check(`${P} G10.4`, `crew-only fork at par loses on Sentinel floors 6-19 (share of ${sent.length} pairs)`, sent.filter((x) => x).length / sent.length, sent.filter((x) => x).length >= 0.75 * sent.length, '>= 0.75', 2);
  gate(`${P} G10.5`, 'active downs before first floor 20', act.map((r) => r.tr.downs.filter((d) => d.t < r.tr.floor20).length), '', (v) => v <= 2, '<= 2', 0);
  gate(`${P} G10.6`, 'active slowest way back to the floor of a down (first 60 min)', act.map((r) => Math.max(0, ...r.tr.downs.filter((d) => d.t <= 3600 && d.back !== -1).map((d) => d.back - d.t))), ' s', (v) => v <= 120, '<= 120', 0);
  console.log(`${P} info active downs in the first hour: med ${median(act.map((r) => r.tr.downs.filter((d) => d.t <= 3600).length))} · idle: med ${median(idl.map((r) => r.tr.downs.filter((d) => d.t <= 3600).length))} · mean combo x at each Active tap: ${fmt(median(act.map((r) => r.tr.comboSum / Math.max(1, r.tr.tapN))), 2)} (taps would deal that much less without it)`);
  gate(`${P} G10.7`, 'idle downs in the first 60 min', idl.map((r) => r.tr.downs.filter((d) => d.t <= 3600).length), '', (v) => v >= 1, '>= 1', 0);
  const worst10 = (ts: number[]) => Math.max(0, ...ts.map((t) => ts.filter((u) => u >= t && u < t + 600).length));
  gate(`${P} G10.7`, 'idle most downs in any 10-min window over 24 h', idl.map((r) => worst10(r.tr.downs.map((d) => d.t))), '', (v) => v <= 3, '<= 3', 0);
  gate(`${P} G10.8`, 'idle first floor-20 at', idl.map((r) => r.tr.floor20 / 60), ' min', (v) => v <= 60, '<= 60');
  gate(`${P} G10.8`, 'idle longest gap between progress events in first 60 min', idl.map((r) => longestGap(r.tr.progress, 3600)), ' s', (v) => v <= 600, '<= 600', 0);
  // G10.10 (info, coordinator ruling 2026-11-14): Guard is a skill bonus, not mandatory. The plain Active bot never Guards (every
  // G10 line above); the skilled bot Guards 15% PERFECT / 50% GOOD (half on hard moves).
  const sk = find((j) => j.cls === cls && j.profile === 'active' && !!j.skilled);
  const F1 = act.map((r) => r.marks[0]);
  const speed = sk.map((r, i) => (act[i].tr.bestAt[F1[i]] ?? Infinity) / (r.tr.bestAt[F1[i]] ?? Infinity));
  console.log(`${P} info G10.10 skilled Guard vs non-blocking Active: 1 h median best floor ${fmt(median(sk.map((r) => r.marks[0])))} vs ${fmt(median(F1))}; time to the non-blocker's 1 h floor, non-blocker / skilled = ${fmt(median(speed), 2)}x (min ${fmt(Math.min(...speed), 2)} / max ${fmt(Math.max(...speed), 2)}); downs in 1 h ${median(sk.map((r) => r.tr.downs.filter((d) => d.t <= 3600).length))} vs ${median(act.map((r) => r.tr.downs.filter((d) => d.t <= 3600).length))}`);
}

const cpu = results.reduce((t, r) => t + r.ms, 0) / 1000;
console.log(`${failed === 0 ? 'ALL PASS' : `${failed} gate line(s) FAIL`} · ${((Date.now() - t0) / 1000).toFixed(1)} s wall · ${cpu.toFixed(0)} s cpu`);
process.exit(failed === 0 ? 0 : 1);
