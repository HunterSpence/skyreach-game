// The floor structure (docs/design/2026-11-14-bosses.md): rounds on x1-x4, a mini-boss on x5, a boss on x0, deterministic per seed.
import { test } from 'node:test';
import * as B from '../../src/core/balance';
import assert from 'node:assert/strict';
import { ENCOUNTER, encounterView, floorPlan, labelOf, waveOf } from '../../src/core/encounters';
import { BAND_KEYS } from '../../src/core/assets';
import { GUARDIAN_NAMES, bandIndex } from '../../src/core/balance';

const FLOORS = Array.from({ length: 130 }, (_, i) => i + 1);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test('floor plans are deterministic per seed and differ between seeds', () => {
  let differ = 0;
  for (const f of FLOORS) {
    assert.deepEqual(floorPlan(f, 7), floorPlan(f, 7));
    if (JSON.stringify(floorPlan(f, 7)) !== JSON.stringify(floorPlan(f, 8))) differ++;
  }
  assert.ok(differ > 60, `seeds should change most round floors (${differ})`);
});

test('every x5 is a MINI-BOSS (Warden) and every x0 a BOSS (Keeper); x1-x4 are rounds 1-4 of 4', () => {
  for (const f of FLOORS) {
    const p = floorPlan(f, 3), l = labelOf(f);
    if (f % 10 === 0) {
      assert.equal(p.kind, 'boss'); assert.equal(l.badge, 'BOSS'); assert.equal(p.boss?.tier, 'keeper'); assert.equal(p.boss?.badge, 'BOSS');
      assert.equal(p.boss?.hp, ENCOUNTER.keeperHp); assert.equal(p.boss?.escorts.length, 0); assert.equal(p.rounds.length, 0);
    } else if (f % 5 === 0) {
      assert.equal(p.kind, 'miniboss'); assert.equal(l.badge, 'MINI-BOSS'); assert.equal(p.boss?.tier, 'warden');
      assert.equal(p.boss?.hp, ENCOUNTER.wardenHp);
      assert.ok(p.boss!.escorts.length <= 2);
    } else {
      assert.equal(p.kind, 'round'); assert.equal(p.boss, undefined);
      assert.equal(l.text, `Round ${((f - 1) % 5) + 1}/4`);
      assert.deepEqual(p.round, { n: ((f - 1) % 5) + 1, of: 4 });
    }
    if (p.boss) {
      const slot = (Math.floor(f / 5) - 1) % 12;
      assert.equal(p.boss.name, GUARDIAN_NAMES[slot]); assert.equal(l.name, GUARDIAN_NAMES[slot]);
      assert.equal(p.boss.sprite, `guardian-${String(slot + 1).padStart(2, '0')}`);
      assert.ok(p.boss.intro.ms <= 1500 && p.boss.intro.skippable);
    }
  }
  assert.equal(floorPlan(5, 1).boss!.escorts.length, 0, 'the first Warden fights alone');
});

test('rounds: 3-5 waves of 1-4 minions from the floor band; HP total fixed by the rhythm', () => {
  for (const seed of [1, 2, 3]) for (const f of FLOORS) {
    const p = floorPlan(f, seed);
    if (p.kind !== 'round') continue;
    assert.ok(p.rounds.length >= 3 && p.rounds.length <= 5);
    const band = BAND_KEYS[Math.min(5, bandIndex(f))];
    let total = 0;
    for (const w of p.rounds) {
      assert.ok(w.spawns.length >= 1 && w.spawns.length <= 4, `floor ${f} wave ${w.index}`);
      for (const s of w.spawns) {
        assert.match(s.id, s.elite ? new RegExp(`^elite-${band}$`) : new RegExp(`^minion-${band}-[1-4]$`));
        assert.ok(s.hp > 0);
        total += s.hp;
      }
    }
    assert.ok(near(total, ENCOUNTER.roundHp[p.place - 1]), `floor ${f}: ${total}`);
  }
  assert.equal(floorPlan(1, 9).rounds[0].spawns.length, 1, 'floor 1 opens with a single minion');
});

test('HP rhythm: each Guardian body is tougher than a normal enemy, and every Keeper outweighs the Warden before it; rounds rise', () => {
  // INT-CORE re-tune (2026-11-14, measured in docs/plan/2026-11-14-v0.2-gates.md): the design's Warden 4x / Keeper 8x walled the
  // non-Guarding Active bot at par; G10.3 then set Warden 2.2 (crew-only must lose Warden 5) and Keeper 1.5 (Active must win Keeper 10
  // first try). The x0 = 2x x5 ratio cannot hold under G10.3; the absolute order (BOSS > MINI-BOSS before it) does.
  assert.ok(ENCOUNTER.wardenHp > 1 && ENCOUNTER.keeperHp > 1);
  for (let f = 10; f <= 200; f += 10) assert.ok(B.guardianHp(f) > B.guardianHp(f - 5), `Keeper ${f} vs Warden ${f - 5}`);
  for (let i = 1; i < 4; i++) assert.ok(ENCOUNTER.roundHp[i] > ENCOUNTER.roundHp[i - 1]);
});

test('elites in rounds: the stage elite on every floor ending in 7; otherwise never before floor 11 or on x1 floors, rare after', () => {
  let eligible = 0, seen = 0;
  for (let seed = 0; seed < 40; seed++) for (const f of FLOORS) {
    const p = floorPlan(f, seed);
    const elites = p.rounds.flatMap((w) => w.spawns).filter((s) => s.elite).length;
    // v0.3 (INT-CORE): stages.ts names an elite on every floor ending in 7 (gear's eliteKill drops); encounters now always
    // places one there, in the last wave. The random in-round elite rule below is unchanged for every other floor.
    if (f % 10 === 7) { assert.equal(elites, 1, `stage elite floor ${f}`); assert.ok(p.rounds[p.rounds.length - 1].spawns.some((x) => x.elite)); continue; }
    if (f < 11 || p.place === 1 || p.kind !== 'round') { assert.equal(elites, 0); continue; }
    assert.ok(elites <= 1);
    eligible++; seen += elites;
  }
  const rate = seen / eligible;
  assert.ok(rate > 0.06 && rate < 0.2, `elite rate ${rate}`);
});

test('a group never attacks in sync: first attacks 150-250 ms apart', () => {
  for (const f of FLOORS) for (const w of floorPlan(f, 4).rounds) {
    w.spawns.forEach((s, i) => {
      if (i === 0) return assert.equal(s.startMs, 0);
      const gap = s.startMs - w.spawns[i - 1].startMs;
      assert.ok(gap >= 150 && gap <= 250, `gap ${gap}`);
    });
  }
});

test('waveOf and encounterView agree with floorPlan', () => {
  assert.deepEqual(waveOf(12, 1, 5), floorPlan(12, 5).rounds[1]);
  assert.equal(waveOf(12, 99, 5), null);
  assert.equal(waveOf(10, 0, 5), null);
  const v = encounterView(12, 1, 5);
  assert.equal(v.round, 'Round 2/4');
  assert.equal(v.wave, `Wave 2/${floorPlan(12, 5).rounds.length}`);
  assert.deepEqual(encounterView(20, 0, 5), { badge: 'BOSS', round: null, wave: null, name: 'Nimbus Colossus', elite: false });
});

test('Sky Clock variants: Moonlit elites on a Full Moon, Shadow enemies on a New Moon', () => {
  let moonlit = 0;
  for (let seed = 0; seed < 30; seed++) for (let f = 11; f < 60; f++) {
    for (const s of floorPlan(f, seed, { eliteChance: 3, moonlit: true }).rounds.flatMap((w) => w.spawns)) {
      if (s.elite) { assert.equal(s.variant, 'moonlit'); moonlit++; } else assert.equal(s.variant, undefined);
    }
  }
  assert.ok(moonlit > 0);
  for (const s of floorPlan(14, 1, { shadow: true }).rounds.flatMap((w) => w.spawns)) assert.ok(s.variant === 'shadow' || s.elite);
});
