// Guardian movesets and the schedule generator (docs/design/2026-11-14-bosses.md): tier limits, twists, phases, spacing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ECLIPSE_TRIALS, GOOD_MIN_MS, GUARDIANS, TIERS, TWIST_MS, bossAffinityMods, bossScript, introOf, isHardMove, moveOf, newBossState,
  phaseOf, relationOf, resolveMechanic, shieldAfter, trialMods, type BossStep, type GuardianDef,
} from '../../src/core/bosses';
import { GUARDIAN_NAMES } from '../../src/core/balance';
import type { SkyPhase } from '../../src/core/skyclock';

const mulberry = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const allMoves = (g: GuardianDef) => [...g.moves, ...(g.phaseMove ? [g.phaseMove] : [])];

test('12 Guardians, names and Warden/Keeper tiers match the art direction', () => {
  assert.equal(GUARDIANS.length, 12);
  GUARDIANS.forEach((g, i) => {
    assert.equal(g.slot, i);
    assert.equal(g.name, GUARDIAN_NAMES[i]);
    assert.equal(g.tier, (i + 1) % 2 === 0 ? 'keeper' : 'warden', g.name); // floor (i+1)*5: every 10th is a Keeper
  });
});

test('each Guardian has >= 3 distinct moves; Wardens 3 with one hard, Keepers 4 with 1-2 hard, never all hard', () => {
  let lastKeeperHard = 0;
  for (const g of GUARDIANS) {
    const ids = new Set(g.moves.map((m) => m.id));
    assert.equal(ids.size, g.moves.length, `${g.name}: duplicate move id`);
    assert.ok(ids.size >= 3);
    const names = new Set(allMoves(g).map((m) => m.name));
    assert.ok(names.size >= 3);
    const hard = g.moves.filter(isHardMove).length;
    if (g.tier === 'warden') { assert.equal(g.moves.length, 3, g.name); assert.equal(hard, 1, g.name); assert.equal(g.phase2, null); }
    else {
      assert.equal(g.moves.length, 4, g.name);
      assert.ok(hard >= 1 && hard <= 2, g.name);
      assert.ok(hard >= lastKeeperHard, `${g.name}: later Keepers never get fewer hard moves`);
      lastKeeperHard = hard;
      assert.ok(g.phase2 && ids.has(g.phase2));
    }
    assert.ok(hard < g.moves.length);
    for (const id of [g.opener, g.enrage, g.weakens, ...g.rotation]) assert.ok(ids.has(id), `${g.name}: ${id}`);
    if (g.phaseMove) assert.ok(!isHardMove(g.phaseMove), `${g.name}: the phase-only move is never hard`);
    assert.equal(g.affinity === 'none', !g.phaseMove, `${g.name}: an affinity brings a phase-only move`);
  }
  const all = GUARDIANS.flatMap(allMoves).map((m) => m.name);
  assert.equal(new Set(all).size, all.length, 'every move name is unique');
});

test('every move respects its tier: wind-up range, GOOD >= 110 ms, one twist on hard hits only', () => {
  for (const t of Object.values(TIERS)) { assert.ok(t.good >= GOOD_MIN_MS); assert.ok(t.perfect < t.good); }
  assert.deepEqual([TIERS.easy.good, TIERS.easy.perfect, TIERS.normal.good, TIERS.normal.perfect, TIERS.hard.good, TIERS.hard.perfect], [200, 90, 150, 70, 110, 55]);
  assert.ok(TIERS.easy.tele[0] >= 900 && TIERS.normal.tele[0] === 600 && TIERS.normal.tele[1] === 800 && TIERS.hard.tele[0] === 400 && TIERS.hard.tele[1] === 550);
  for (const g of GUARDIANS) for (const m of allMoves(g)) {
    const pulses = m.mechanic?.t === 'bomb' ? m.mechanic.pulses : 1;
    for (const h of m.hits) {
      const [lo, hi] = TIERS[h.guard].tele, per = h.tele / pulses;
      assert.ok(per >= lo && per <= hi, `${g.name} ${m.name}: ${h.tele}`);
      if (h.guard === 'hard') assert.ok(h.twist, `${g.name} ${m.name}: a hard hit carries one twist`);
      else assert.equal(h.twist, undefined, `${g.name} ${m.name}: twists are for hard hits only`);
    }
    assert.ok(m.name && m.flavour && m.block && m.vfx && m.palette.length === 3);
  }
});

test('phases trigger at exactly 50% and 25%', () => {
  assert.equal(phaseOf(1), 1); assert.equal(phaseOf(0.5000001), 1); assert.equal(phaseOf(0.5), 2);
  assert.equal(phaseOf(0.2500001), 2); assert.equal(phaseOf(0.25), 3); assert.equal(phaseOf(0), 3);
});

interface Landing { at: number; good: number; double2: boolean }
/** Drive one fight from 100% to 0% HP and lay its landings on a timeline. */
function fight(slot: number, floor: number, sky: SkyPhase | undefined, seed: number, steps = 80): { steps: BossStep[]; lands: Landing[]; hps: number[] } {
  const sc = bossScript(slot, floor, sky), s = newBossState(), rng = mulberry(seed), out: BossStep[] = [], lands: Landing[] = [], hps: number[] = [];
  let t = 0;
  for (let i = 0; i < steps; i++) {
    s.hp = 1 - i / (steps - 1);
    hps.push(s.hp);
    const x = sc.nextMove(s, rng);
    out.push(x);
    t += x.teleMs;
    lands.push({ at: t, good: TIERS[x.guard].good, double2: false });
    if (x.twist === 'double') { t += TWIST_MS.double; lands.push({ at: t, good: TIERS[x.guard].good, double2: true }); }
    t += x.recoverMs;
  }
  return { steps: out, lands, hps };
}
const SKIES: (SkyPhase | undefined)[] = [undefined, 'day', 'night', 'dawn'];

test('schedules: landings >= 250 ms apart (only a declared double that close), Guard windows never overlap', () => {
  for (const g of GUARDIANS) for (const floor of [(g.slot + 1) * 5, (g.slot + 1) * 5 + 120]) for (const sky of SKIES) for (const seed of [1, 2, 3]) {
    const { lands } = fight(g.slot, floor, sky, seed);
    for (let i = 1; i < lands.length; i++) {
      const gap = lands[i].at - lands[i - 1].at;
      assert.ok(gap >= TWIST_MS.double, `${g.name} gap ${gap}`);
      if (gap < 280) assert.ok(lands[i].double2, `${g.name}: ${gap} ms without a declared double`);
      assert.ok(gap >= lands[i].good + lands[i - 1].good, `${g.name}: windows overlap (${gap} ms)`);
    }
  }
});

test('schedules: wind-ups stay in the tier (jitter only on jitter hits), feints lead by >= 300 ms, unblockable only on Charge', () => {
  for (const g of GUARDIANS) for (const floor of [(g.slot + 1) * 5, (g.slot + 1) * 5 + 240]) for (const sky of SKIES) {
    for (const x of fight(g.slot, floor, sky, 9).steps) {
      const [lo, hi] = TIERS[x.guard].tele, n = x.pulses ?? 1, j = x.twist === 'jitter' ? TWIST_MS.jitter : 0;
      assert.ok(x.teleMs >= lo * n - j && x.teleMs <= hi * n + j, `${g.name} ${x.name} ${x.teleMs}`);
      assert.equal(x.unblockable, x.kind === 'charge');
      if (x.twist === 'feint') { assert.ok(x.feintMs! > 0); assert.ok(x.teleMs - x.feintMs! >= TWIST_MS.feintLead); }
      else assert.equal(x.feintMs, undefined);
      assert.ok(x.guard === 'hard' ? !!x.twist : !x.twist);
    }
  }
});

test('opener first; phase 2 adds the Keeper move; the ENRAGE signature opens phase 3; deterministic per rng', () => {
  for (const g of GUARDIANS) {
    const { steps, hps } = fight(g.slot, (g.slot + 1) * 5, undefined, 5);
    assert.equal(steps[0].moveId, g.opener);
    steps.forEach((x, i) => assert.equal(x.phase, phaseOf(hps[i])));
    // the first move STARTED in phase ph (a combo running across the threshold finishes first)
    const firstNew = (ph: number) => steps.find((x, i) => i >= steps.findIndex((y) => y.phase >= ph) && x.hit === 0);
    const p3 = firstNew(3)!;
    assert.equal(p3.moveId, g.enrage, `${g.name}: enrage`);
    assert.ok(p3.signature);
    if (g.phase2) assert.equal(firstNew(2)!.moveId, g.phase2, `${g.name}: phase 2`);
    assert.deepEqual(fight(g.slot, 60, 'night', 5).steps, fight(g.slot, 60, 'night', 5).steps);
  }
});

test('later cycles tighten wind-ups but never below the tier floor', () => {
  for (const g of GUARDIANS) {
    const a = fight(g.slot, (g.slot + 1) * 5, undefined, 4).steps, b = fight(g.slot, (g.slot + 1) * 5 + 180, undefined, 4).steps;
    const sa = a.reduce((t, x) => t + x.teleMs, 0), sb = b.reduce((t, x) => t + x.teleMs, 0);
    assert.ok(sb <= sa, g.name);
  }
});

test('intro card: name, title, signature teaser, <= 1.5 s, skippable', () => {
  for (const g of GUARDIANS) {
    const c = introOf(g.slot);
    assert.equal(c.name, g.name);
    assert.ok(c.title.length > 0 && c.teaser.includes(moveOf(g, g.enrage).name));
    assert.ok(c.ms <= 1500 && c.repeatMs <= c.ms && c.skippable);
    assert.equal(c.badge, g.tier === 'keeper' ? 'BOSS' : 'MINI-BOSS');
  }
});

test('mechanics resolve as documented', () => {
  assert.deepEqual(resolveMechanic({ t: 'interrupt', taps: 9 }, 'none', 9), { cancel: true, stagger: true, armour: 0, mirrorMs: 0 });
  assert.equal(resolveMechanic({ t: 'interrupt', taps: 9 }, 'perfect', 8).cancel, false);
  assert.equal(resolveMechanic({ t: 'shield', take: 0.25, armour: 20 }, 'perfect', 0).armour, 0);
  assert.equal(resolveMechanic({ t: 'shield', take: 0.25, armour: 20 }, 'good', 5).armour, 15);
  assert.equal(resolveMechanic({ t: 'mirror', ms: 3000, reflect: 0.08, cap: 1 }, 'good', 0).mirrorMs, 0);
  assert.equal(resolveMechanic({ t: 'mirror', ms: 3000, reflect: 0.08, cap: 1 }, 'none', 0).mirrorMs, 3000);
  assert.equal(shieldAfter(3, 'tap'), 2); assert.equal(shieldAfter(0, 'tap'), 0); assert.equal(shieldAfter(12, 'perfect'), 0);
  const mechs = GUARDIANS.flatMap((g) => g.moves).filter((m) => m.mechanic).map((m) => m.mechanic!.t).sort();
  assert.deepEqual([...new Set(mechs)], ['bomb', 'interrupt', 'mirror', 'shield']);
});

test('Sky Clock affinity: +35% in the opposing phase, the weakened move loses its twist, the own phase adds its move', () => {
  assert.equal(relationOf('sunborn', 'night'), 'opposing'); assert.equal(relationOf('sunborn', 'day'), 'own'); assert.equal(relationOf('sunborn', 'dusk'), 'neutral');
  assert.equal(relationOf('moonborn', 'day'), 'opposing'); assert.equal(relationOf('twilight', 'dawn'), 'own'); assert.equal(relationOf('twilight', 'night'), 'opposing');
  assert.equal(relationOf('none', 'night'), 'neutral');
  for (const g of GUARDIANS) for (const ph of ['dawn', 'day', 'dusk', 'night'] as SkyPhase[]) {
    const a = bossAffinityMods(g.slot, ph);
    assert.ok(a.damageTaken >= 1, `${g.name} ${ph}: the Sky Clock never makes a mainline Guardian tougher`);
    if (a.relation === 'opposing') { assert.ok(a.damageTaken >= 1.35); assert.equal(a.weakened, g.weakens); }
    if (a.relation === 'own') assert.equal(a.phaseMove, g.phaseMove?.id ?? null);
    else assert.equal(a.phaseMove, null);
    if (g.affinity !== 'none') assert.ok(a.hint.length > 0);
  }
  // The Prism Sovereign's Refraction keeps its double by day and loses it at night.
  const twist = (sky: SkyPhase) => fight(7, 40, sky, 2, 120).steps.filter((x) => x.moveId === 'refraction').map((x) => x.twist ?? '');
  assert.ok(twist('day').every((t) => t === 'double') && twist('day').length > 0);
  assert.ok(twist('night').every((t) => t === '') && twist('night').length > 0);
  // Own phase: the phase-only move shows up in the fight.
  assert.ok(fight(0, 5, 'day', 3, 120).steps.some((x) => x.moveId === 'sunbloom'));
  assert.ok(!fight(0, 5, 'night', 3, 120).steps.some((x) => x.moveId === 'sunbloom'));
  // Eclipse locks: much easier, never a gate.
  assert.equal(bossAffinityMods(9, 'day').damageTaken, 1.6);
  assert.match(bossAffinityMods(9, 'night').hint, /much easier by Day/);
});

test('Eclipse Trials are optional and say so; open only in their phase', () => {
  for (const t of ECLIPSE_TRIALS) for (const ph of ['dawn', 'day', 'dusk', 'night'] as SkyPhase[]) {
    const m = trialMods(t.id, ph);
    assert.equal(m.open, t.phases.includes(ph));
    assert.equal(m.damageTaken, m.open ? 1.35 : 0);
    assert.match(m.hint, /\(optional\)$/);
  }
});
