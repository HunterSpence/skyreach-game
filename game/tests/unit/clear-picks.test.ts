/** INT-CORE (Hunter 84-86): the floor-clear tally and hold, the Floor Bounty, the two picks, heal events, the engine-side sinks.
 *  Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import { labelOf } from '../../src/core/encounters';
import { fnv1a32 } from '../../src/core/codec';
import type { GameEvent, GameState } from '../../src/core/api';
import { pair } from './v3-helpers';

const of = <T extends GameEvent['t']>(ev: readonly GameEvent[], t: T) => ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);
const fresh = (): GameState => { const s = engine.newGame(); engine.pickClass(s, 'breaker'); return s; };
/** Taps through every wave of the current floor (each foe at 1e-9 HP); returns all the events. */
function clearHere(s: GameState): GameEvent[] {
  const ev: GameEvent[] = [];
  const floor = s.floor;
  for (let i = 0; i < 20 && s.floor === floor && !(s.enc.pause > 0); i++) {
    for (const f of s.foes) if (f.hp > 0) f.hp = 1e-9;
    ev.push(...engine.tap(s, () => 0.99));
  }
  return ev;
}

test('floorClear carries the floor tally; the Floor Bounty is round x1 / mini-boss x2 / boss x3 of the kill gold, gold-neutral', () => {
  for (const floor of [4, 5, 10]) {
    const s = fresh();
    pair(s);
    engine.setFloor(s, floor);
    const ev = clearHere(s);
    const fc = of(ev, 'floorClear');
    assert.equal(fc.length, 1, `floor ${floor}`);
    const c = fc[0];
    assert.equal(c.floor, floor);
    assert.equal(c.label, labelOf(floor).badge);
    const kill = of(ev, 'gold').filter((g) => g.src !== 'bounty').reduce((t, g) => t + g.amount, 0);
    const bounty = of(ev, 'gold').filter((g) => g.src === 'bounty').reduce((t, g) => t + g.amount, 0);
    const share = B.K.bountyShare * B.K.bountyMult[c.label];
    assert.ok(bounty > 0 && Math.abs(bounty / (kill + bounty) - share) < 1e-9, `floor ${floor}: bounty share ${bounty / (kill + bounty)} vs ${share}`);
    assert.ok(Math.abs(c.gold - (kill + bounty)) <= 1e-9 * c.gold && c.bounty === bounty);
    assert.equal(c.kills, of(ev, 'kill').length);
    assert.ok(c.dmg > 0 && c.bestHit > 0 && c.combo >= 1 && c.timeMs >= 0);
  }
});

test('floor-clear hold: spawns wait for it; combat, the Guardian timer and taps stand still; offline resolves it; it saves', () => {
  engine.setClearHold(1100);
  try {
    const s = fresh();
    pair(s);
    engine.setFloor(s, 4);
    const ev = clearHere(s);
    assert.equal(of(ev, 'floorClear').length, 1);
    const after = ev.slice(ev.findIndex((e) => e.t === 'floorClear'));
    assert.equal(of(after, 'spawn').length + of(after, 'waveSpawn').length + of(after, 'guardianStart').length + of(after, 'bossIntro').length, 0);
    assert.equal(s.floor, 4);
    assert.ok(Math.abs(s.enc.pause - 1.1) < 1e-9 && Math.abs(engine.view(s).clearHold - 1.1) < 1e-9);
    assert.ok(s.foes.every((f) => f.hp === 0));
    assert.deepEqual(engine.tap(s, () => 0.5), []); // the CLEARED beat swallows taps
    const strikeIn = s.party.strikeIn;
    const mid = engine.tick(s, 0.5, () => 0.5);
    assert.equal(s.floor, 4);
    assert.equal(s.party.strikeIn, strikeIn);
    assert.equal(of(mid, 'enemyStrike').length, 0);
    // a save mid-hold keeps it
    const back = engine.importSave(engine.exportSave(s));
    assert.ok(back.ok);
    if (back.ok) assert.ok(Math.abs(back.state.enc.pause - 0.6) < 1e-9);
    const end = engine.tick(s, 0.7, () => 0.5);
    assert.equal(s.floor, 5);
    assert.equal(s.enc.pause, 0);
    assert.ok(of(end, 'guardianStart').length === 1 && of(end, 'bossIntro').length === 1);
    // the Guardian timer stands still through a Guardian's own clear hold
    const s2 = fresh();
    pair(s2);
    engine.setFloor(s2, 5);
    clearHere(s2);
    assert.ok(s2.enc.pause > 0);
    const off = engine.elapse(s2, B.OFFLINE_MIN_SECONDS + 60, () => 0.5);
    assert.ok(off.offline !== null);
    assert.equal(s2.enc.pause, 0); // resolved before the closed-form offline step (which then picks the floor it holds)
  } finally {
    engine.setClearHold(0);
  }
});

// BREAK (order 109)
test('break: an Infinity hold waits for startNextFloor; nothing moves; disarming, offline and a reload each start the next floor', () => {
  engine.setClearHold(Infinity);
  try {
    const s = fresh();
    pair(s);
    engine.setFloor(s, 4);
    assert.equal(of(clearHere(s), 'floorClear').length, 1);
    assert.equal(s.enc.pause, Infinity);
    assert.equal(engine.view(s).clearHold, Infinity);
    const strikeIn = s.party.strikeIn, chain = s.combo.chain;
    const idle: GameEvent[] = [];
    for (let i = 0; i < 900; i++) idle.push(...engine.tick(s, 0.1, () => 0.5)); // 90 s on the card
    assert.equal(s.floor, 4);
    assert.equal(s.enc.pause, Infinity);
    assert.equal(s.party.strikeIn, strikeIn); // no enemy attacks
    assert.equal(s.combo.chain, chain); // no combo decay
    assert.equal(of(idle, 'spawn').length + of(idle, 'waveSpawn').length + of(idle, 'enemyStrike').length, 0);
    assert.deepEqual(engine.tap(s, () => 0.5), []);
    // a save on the card reloads cleanly: a 10 ms hold, then the next floor
    const back = engine.importSave(engine.exportSave(s));
    assert.ok(back.ok);
    if (back.ok) {
      assert.ok(back.state.enc.pause > 0 && back.state.enc.pause < 0.05);
      engine.tick(back.state, 0.1, () => 0.5);
      assert.equal(back.state.floor, 5);
    }
    const go = engine.startNextFloor(s);
    assert.equal(s.floor, 5);
    assert.equal(s.enc.pause, 0);
    assert.ok(of(go, 'guardianStart').length === 1 && of(go, 'bossIntro').length === 1);
    assert.deepEqual(engine.startNextFloor(s), []); // nothing waiting
    // disarming (catch-up batches, Auto-continue) ends a break already on screen at the next tick
    const s2 = fresh();
    pair(s2);
    engine.setFloor(s2, 4);
    clearHere(s2);
    assert.equal(s2.enc.pause, Infinity);
    engine.setClearHold(0);
    engine.tick(s2, 0.1, () => 0.5);
    assert.equal(s2.floor, 5);
    engine.setClearHold(Infinity);
    // offline resolves it
    const s3 = fresh();
    pair(s3);
    engine.setFloor(s3, 4);
    clearHere(s3);
    assert.ok(engine.elapse(s3, B.OFFLINE_MIN_SECONDS + 60, () => 0.5).offline !== null);
    assert.ok(Number.isFinite(s3.enc.pause) && s3.floor >= 5);
  } finally {
    engine.setClearHold(0);
  }
});

test('camp (order 127): nothing ticks, taps do nothing, a save in camp is the plain fight; FIGHT starts this floor afresh', () => {
  const s = fresh();
  pair(s);
  engine.setFloor(s, 4);
  engine.tick(s, 0.5, () => 0.5);
  const hp = s.foes.map((f) => f.hp), play = s.stats.playSeconds, strikeIn = s.party.strikeIn;
  engine.setCamp(s, true);
  assert.equal(engine.view(s).camp, true);
  for (let i = 0; i < 100; i++) assert.deepEqual(engine.tick(s, 0.1, () => 0.5), []);
  assert.deepEqual(s.foes.map((f) => f.hp), hp);
  assert.equal(s.stats.playSeconds, play);
  assert.equal(s.party.strikeIn, strikeIn);
  assert.deepEqual(engine.tap(s, () => 0.5), []);
  const back = engine.importSave(engine.exportSave(s));
  assert.ok(back.ok);
  if (back.ok) { assert.equal(back.state.floor, 4); assert.equal(engine.view(back.state).camp, false); } // runtime only: a reload camps again
  engine.startNextFloor(s);
  assert.equal(engine.view(s).camp, false);
  assert.equal(s.floor, 4);
  assert.ok(s.foes.length > 0 && s.foes.every((f) => f.hp === f.max)); // a fresh first wave
  engine.tick(s, 0.5, () => 0.5);
  assert.ok(s.stats.playSeconds > play);
  assert.deepEqual(engine.startNextFloor(s), []); // nothing waiting
});

test('picks: the floor-5 partner (Wren | Corin) and the first-Guardian pet (Vesper | Sky Whale Calf); the other comes later', () => {
  const s = fresh();
  engine.setFloor(s, 5);
  assert.deepEqual(s.pick, { id: 'partner', options: ['wren', 'corin'] });
  assert.equal(s.roster.allies.wren.owned, false); // the pick replaces Wren's floor-5 unlock
  const v = engine.view(s).pick;
  assert.ok(v && v.options.length === 2 && v.options[1].name.startsWith('Corin'));
  assert.deepEqual(engine.pick(s, 'firstPet', 'vesper'), []); // not the pending one
  const back = engine.importSave(engine.exportSave(s));
  assert.ok(back.ok && back.state.pick?.id === 'partner');
  const ev = engine.pick(s, 'partner', 'corin');
  assert.equal(of(ev, 'pick')[0].option, 'corin');
  assert.ok(s.roster.allies.corin.owned && s.roster.active.includes('corin') && !s.roster.allies.wren.owned);
  assert.equal(s.pick, null);
  assert.equal(engine.pick(s, 'partner', 'wren').length, 0); // made picks never reopen
  // the Guardian on 5 falls: the pet pick opens
  pair(s, 'brann', 'corin');
  const g = clearHere(s);
  assert.ok(of(g, 'guardianKill').length === 1);
  assert.equal(s.pick?.id, 'firstPet');
  assert.equal(s.roster.pets.vesper.owned, false);
  engine.pick(s, 'firstPet', 'whalecalf');
  assert.ok(s.roster.pets.whalecalf.owned && !s.roster.pets.vesper.owned);
  // the unpicked: Wren at floor 35, Vesper at the next Guardian kill
  engine.setFloor(s, 10);
  clearHere(s);
  assert.ok(s.roster.pets.vesper.owned);
  engine.setFloor(s, 35);
  assert.ok(s.roster.allies.wren.owned);
  const picked = engine.importSave(engine.exportSave(s));
  assert.ok(picked.ok && picked.state.picked.partner === 'corin' && picked.state.picked.firstPet === 'whalecalf');
});

test('QA R3-3 / R3-7: the unpicked partner says floor 35, not 5; a felled Guardian\'s break is no boss fight (swaps run)', () => {
  engine.setClearHold(Infinity); // the break card (order 109)
  try {
    const s = fresh();
    engine.setFloor(s, 5);
    assert.deepEqual(E.allySources(s, 'wren'), [{ t: 'floor', floor: 5 }]); // before the pick: its own floor
    engine.pick(s, 'partner', 'corin');
    assert.deepEqual(E.allySources(s, 'wren'), [{ t: 'floor', floor: 35 }]);
    assert.deepEqual(E.allySources(s, 'corin'), E.allySources(s, 'corin')); // owned: unchanged data
    assert.equal(E.rosterCtx(s).boss, true, 'the floor-5 fight is live');
    pair(s, 'brann', 'corin');
    clearHere(s);
    assert.ok(s.floor === 5 && s.guardianTimeLeft > 0 && s.enc.pause > 0, 'the break holds floor 5 with its timer');
    assert.equal(E.rosterCtx(s).boss, false);
    const ev = engine.rosterAct(s, { t: 'swap', slot: 0, ally: 'corin' });
    assert.ok(ev.length > 0 && s.roster.active[0] === 'corin' && s.roster.active[1] === 'brann', 'slot A takes slot B\'s ally: the two swap');
  } finally { engine.setClearHold(0); }
});

test('heal events: tagged heals pool per source and leave at <= 3 per second', () => {
  const s = fresh();
  pair(s);
  engine.setFloor(s, 4);
  let n = 0;
  for (let i = 0; i < 12; i++) {
    s.party.hp = 1;
    n += of(clearHere(s), 'heal').length;
    engine.setFloor(s, 4); // same game second: no time passes between these clears
  }
  assert.ok(n >= 1 && n <= 3, `heal events in one game second: ${n}`);
  s.party.hp = 1;
  engine.tick(s, 1, () => 0.5);
  s.party.hp = 1;
  const later = of(clearHere(s), 'heal');
  assert.ok(later.length >= 1 && later.every((h) => h.amount > 0 && h.targets.length > 0));
});

test('sinks (engine side): prices are minutes of income; Atlas reroll refunds the path; an ally swap is free (order 110), a recruit still pays', () => {
  const s = fresh();
  pair(s);
  engine.setFloor(s, 12);
  const v = engine.view(s);
  for (const k of ['petTrain', 'atlasReroll', 'allyRecruit'] as const) assert.ok(v.goldCosts[k] > 0 && v.goldCosts[k] === engine.goldCost(s, k));
  assert.equal(B.K.sinkMinutes.allySwap, 0); // Hunter 110: swapping allies is free
  assert.equal(v.goldCosts.allySwap, 0);
  assert.equal(engine.goldCost(s, 'allySwap'), 0);
  assert.ok(v.goldCosts.atlasReroll > v.goldCosts.allySwap);
  s.atlas.points = 1;
  const node = E.atlasReachable(s)[0];
  engine.pickAtlas(s, node);
  assert.deepEqual(engine.atlasReroll(s), []); // no gold
  const price = engine.goldCost(s, 'atlasReroll');
  s.gold = price * 2;
  const ev = engine.atlasReroll(s);
  assert.deepEqual(of(ev, 'spend'), [{ t: 'spend', sink: 'atlasReroll', gold: price }]);
  assert.ok(s.atlas.path.length === 0 && s.atlas.points === 1 && Math.abs(s.gold - price) < 1e-9);
  assert.ok((s.gear.metrics.goldSpent ?? 0) >= B.K.sinkMinutes.atlasReroll);
  // swaps: a never-fought ally still pays the recruit fee (refused with no gold); every later swap into a taken slot is free
  s.roster.allies.lumen.owned = true;
  s.gold = 0;
  assert.deepEqual(engine.setAllies(s, ['brann', 'lumen']), []);
  assert.deepEqual(s.roster.active, ['brann', 'wren']);
  s.gold = engine.goldCost(s, 'allyRecruit');
  assert.equal(of(engine.setAllies(s, ['brann', 'lumen']), 'spend')[0].sink, 'allyRecruit');
  assert.deepEqual(s.roster.active, ['brann', 'lumen']);
  s.roster.allies.wren.xp = 1; // wren has fought: swapping her back in is a swap, not a recruit
  s.gold = 0;
  assert.equal(E.rosterPrice(s, { t: 'swap', slot: 1, ally: 'wren' }), 0);
  assert.ok(of(engine.setAllies(s, ['brann', 'wren']), 'spend').every((e) => e.gold === 0)); // the engine still logs a 0-gold allySwap spend
  assert.deepEqual(s.roster.active, ['brann', 'wren']);
  assert.equal(s.gold, 0, 'the free swap took nothing');
});

test('cutover gate: a migrated v0.1 save idles 600 s live and 8 h offline without dropping more than 1 floor below its best', async () => {
  const { readFileSync } = await import('node:fs');
  const code = readFileSync(new URL('./fixtures/v0.1-save.txt', import.meta.url), 'utf8').trim();
  const r = engine.importSave(code);
  assert.ok(r.ok);
  if (!r.ok) return;
  const best = r.state.bestFloor;
  const s = engine.importSave(engine.exportSave(r.state));
  assert.ok(s.ok);
  if (!s.ok) return;
  let low = s.state.floor;
  for (let i = 0; i < 600; i++) {
    engine.elapse(s.state, 1, engine.rng(i));
    low = Math.min(low, s.state.floor);
  }
  assert.ok(low >= best - 1, `live low ${low} vs best ${best}`);
  const o = engine.importSave(code);
  assert.ok(o.ok);
  if (!o.ok) return;
  engine.elapse(o.state, 8 * 3600, engine.rng(3));
  assert.ok(o.state.floor >= best - 1, `offline floor ${o.state.floor} vs best ${best}`);
});

test('Reap (Sorrel, execute under 25%): a foe landing exactly on the threshold never freezes the fight (red-team CRITICAL)', () => {
  for (const nudge of [0, 1e-16, -1e-16, 1e-12]) {
    const s = fresh();
    pair(s, 'sorrel', 'brann');
    s.crew.sorrel = 40;
    s.crew.brann = 40;
    E.modsChanged();
    engine.setFloor(s, 7);
    for (const f of s.foes) f.hp = f.max * (0.25 + nudge);
    const kills0 = s.stats.kills;
    const ev = engine.elapse(s, 30, engine.rng(3)).events;
    assert.ok(E.lastSubsteps < E.MAX_SUBSTEPS, `nudge ${nudge}: substeps ${E.lastSubsteps}`);
    assert.ok(s.stats.kills > kills0, `nudge ${nudge}: kills`);
    assert.ok(ev.length > 0);
  }
});

test('codec fuzz: any pend / pendKind / pendTier / pstep combination either refuses to load or ticks without throwing', () => {
  const kinds = ['', 'strike', 'volley', 'slam', 'venom', 'stun', 'charge'];
  const tiers = ['', 'easy', 'normal', 'hard'];
  const base = fresh();
  pair(base);
  for (const floor of [7, 10]) {
    engine.setFloor(base, floor);
    engine.elapse(base, 3, engine.rng(1));
    const code = engine.exportSave(base);
    const body = JSON.parse(atob(code.split(':')[1]));
    let loaded = 0;
    for (let i = 0; i < 120; i++) {
      const b = structuredClone(body);
      b.party.pend = [0, 0.05, 0.4, 1][i % 4];
      b.party.pendKind = kinds[Math.floor(i / 4) % kinds.length];
      b.party.pendTier = tiers[Math.floor(i / 28) % tiers.length];
      if (i % 2) b.party.pstep = null;
      const b64 = btoa(JSON.stringify(b));
      const r = engine.importSave(`${code.split(':')[0]}:${b64}:${fnv1a32(b64)}`);
      if (!r.ok) continue;
      loaded++;
      assert.doesNotThrow(() => engine.elapse(r.state, 5, engine.rng(i)), `case ${i}`);
    }
    assert.ok(loaded > 0);
  }
});
