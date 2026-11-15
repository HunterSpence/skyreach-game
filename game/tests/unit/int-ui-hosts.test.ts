/** INT-UI: the app's GearUiHost / RosterUiHost over the live GameState (src/app/hosts.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import type { GameEvent, GameState } from '../../src/core/api';
import { createGearHost, createRosterHost, rewardGold, type HostDeps } from '../../src/app/hosts';
import { incomeWithin } from '../../src/core/engine';
import { sentinelGold } from '../../src/core/balance';

function deps(s: GameState) {
  const emitted: GameEvent[] = [];
  let saves = 0;
  const d: HostDeps = {
    state: () => s, rng: engine.rng(7), emit: (ev) => { emitted.push(...ev); }, save: () => { saves++; },
    manifest: () => null, clock: { now: () => null, ready: Promise.resolve(false) }, reduced: () => true, inFight: () => false,
  };
  return { d, emitted, saves: () => saves };
}

test('roster host: a refused action returns the reducer text and changes, emits and saves nothing', () => {
  const s = engine.newGame(1);
  const { d, emitted, saves } = deps(s);
  const h = createRosterHost(d, () => undefined);
  const before = JSON.stringify(s.roster);
  const r = h.act({ t: 'swap', slot: 1, ally: 'sorrel' }); // not owned in a new game
  assert.equal(r.ok, false);
  assert.ok(typeof r.error === 'string' && r.error.length > 0, 'the refusal says why');
  assert.equal(JSON.stringify(s.roster), before);
  assert.deepEqual(emitted, []);
  assert.equal(saves(), 0);
});

test('gear host: ctx() is the engine context and leaves the state untouched; run() applies an ok reducer once, saves and notifies', () => {
  const s = engine.newGame(1);
  s.gold = 1234;
  const { d, saves } = deps(s);
  const h = createGearHost(d);
  const code = engine.exportSave(s);
  const c = h.ctx();
  assert.equal(c.bestFloor, s.bestFloor);
  assert.equal(c.gold, 1234);
  assert.equal(engine.exportSave(s), code, 'reading the context changes nothing');
  let heard = 0;
  h.subscribe(() => { heard++; });
  const no = h.run(() => ({ ok: false, events: [], error: 'nope' }));
  assert.equal(no.ok, false);
  assert.equal(saves(), 0);
  const keys0 = s.gear.wallet.keys;
  const yes = h.run((g) => { g.wallet.keys += 2; return { ok: true, events: [] }; });
  assert.equal(yes.ok, true);
  assert.equal(s.gear.wallet.keys, keys0 + 2, 'the reducer ran on the live gear state, once');
  assert.equal(saves(), 1);
  assert.equal(heard, 1);
});

test('rewardGold: "minutes of income" pays the climb\'s GOLD per minute, never damage per second (red-team 11-14 #2)', () => {
  for (const floor of [5, 70, 139]) {
    const s = engine.newGame(1);
    engine.setFloor(s, floor);
    s.climberLevel = 120;
    s.crew.brann = 120;
    const perMin = Math.max(incomeWithin(s, 60), sentinelGold(s.bestFloor));
    assert.equal(rewardGold(s, 30), 30 * perMin, `floor ${floor}: 30 minutes = 30 x gold per minute`);
    // the same measure the engine pays for a gear reward of 30 minutes (one rule for every "minutes of income" reward)
    const t = structuredClone(s);
    const g0 = t.gold;
    engine.gearAct(t, () => ({ ok: true, events: [], gold: 30 }), engine.rng(3));
    assert.ok(Math.abs((t.gold - g0) - rewardGold(s, 30)) <= 1e-9 * rewardGold(s, 30), `floor ${floor}: equals engine.gearAct's 30-minute reward`);
  }
  const s = engine.newGame(1);
  assert.equal(rewardGold(s, 0), 0);
  assert.equal(rewardGold(s, Number.NaN), 0);
  assert.equal(rewardGold(s, -5), 0);
});
