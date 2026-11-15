/** STATUS (Hunter orders 124 + 129): party debuffs from unguarded Guardian / elite landings, buffs in v.statuses, Second Wind.
 *  Run: npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core/index';
import * as B from '../../src/core/balance';
import * as E from '../../src/core/engine';
import { GUARDIANS, MOVE_STATUS } from '../../src/core/bosses';
import { afflict, burnDps, coalesceStatus, newStatusRun, STATUS, statusOfHit } from '../../src/core/status';
import type { GameEvent, GameState } from '../../src/core/api';
import { pair } from './v3-helpers';

const of = <T extends GameEvent['t']>(ev: readonly GameEvent[], t: T) => ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);
const fresh = (): GameState => { const s = engine.newGame(); engine.pickClass(s, 'breaker'); pair(s); s.guardTip = true; return s; };

/** Floor 10 (Dawnspire Keeper; opener Sunrise Lance = Burn): tick to its first resolved landing. `guard`: ms off the landing to
 *  press at (null = no press, 'whiff' = a press 500 ms early during the wind-up). */
function firstLanding(guard: number | null | 'whiff'): { s: GameState; ev: GameEvent[] } {
  const s = fresh();
  engine.setFloor(s, 10);
  const ev: GameEvent[] = [];
  let pressed = false;
  for (let i = 0; i < 400 && !of(ev, 'enemyStrike').length; i++) {
    const p = s.party;
    if (!pressed && guard === 'whiff' && p.strikeIn > 0.4 && p.strikeIn <= p.tele) { pressed = true; ev.push(...engine.guard(s, s.stats.playSeconds * 1000)); }
    if (!pressed && typeof guard === 'number' && p.pend > 0) { pressed = true; ev.push(...engine.guard(s, p.landMs + guard)); }
    ev.push(...engine.tick(s, 0.02, engine.rng(i)));
  }
  assert.equal(of(ev, 'enemyStrike').length, 1, 'the Keeper landed once');
  return { s, ev };
}

test('an UNGUARDED Guardian landing applies its move status (Sunrise Lance = Burn): event, view entry, debuffs first', () => {
  const { s, ev } = firstLanding(null);
  assert.equal(of(ev, 'enemyStrike')[0].blocked, 'none');
  assert.deepEqual(of(ev, 'status'), [{ t: 'status', id: 'burn', kind: 'debuff', on: true }]);
  const v = engine.view(s);
  const b = v.statuses[0];
  assert.equal(b.id, 'burn');
  assert.equal(b.kind, 'debuff');
  assert.equal(b.icon, 'burn');
  assert.equal(b.stacks, 1);
  assert.ok(b.msLeft !== null && b.msLeft > 4800 && b.msLeft <= 5000, `msLeft ${b.msLeft}`);
  assert.ok(b.text.includes('0.4%'), b.text);
  const firstBuff = v.statuses.findIndex((x) => x.kind === 'buff');
  assert.ok(firstBuff < 0 || v.statuses.slice(firstBuff).every((x) => x.kind === 'buff'), 'debuffs first');
});

test('a PERFECT or GOOD Guard prevents the status; a whiff does not', () => {
  const perfect = firstLanding(0);
  assert.equal(of(perfect.ev, 'enemyStrike')[0].blocked, 'perfect');
  assert.equal(of(perfect.ev, 'status').length, 0);
  assert.equal(engine.view(perfect.s).statuses.filter((x) => x.kind === 'debuff').length, 0);
  const good = firstLanding(B.K.guardTiers.normal.perfect * 1000 + 20);
  assert.equal(of(good.ev, 'enemyStrike')[0].blocked, 'good');
  assert.equal(of(good.ev, 'status').length, 0);
  const whiff = firstLanding('whiff');
  assert.ok(of(whiff.ev, 'guardResult').some((e) => e.result === 'whiff'));
  assert.equal(of(whiff.ev, 'enemyStrike')[0].blocked, 'none');
  assert.deepEqual(of(whiff.ev, 'status').map((e) => [e.id, e.on]), [['burn', true]]);
});

test('Burn stacks to 3 and refreshes; a full stack costs <= 6% max HP; durations end with one status-off event', () => {
  const r = newStatusRun();
  assert.equal(afflict(r, 'burn'), true);
  assert.equal(afflict(r, 'burn'), false);
  afflict(r, 'burn');
  afflict(r, 'burn');
  assert.equal(r.stacks, STATUS.burn.maxStacks);
  assert.equal(r.left.burn, STATUS.burn.seconds);
  assert.ok(burnDps(r, 1) * STATUS.burn.seconds <= 0.06 + 1e-12, 'a full Burn is at most 6% of max HP');
  // engine: a Burn ends after its seconds, HP falls by exactly its DoT, and the end is one event
  const s = fresh();
  engine.setFloor(s, 3);
  s.party.strikeIn = 99; // no landings: only the Burn
  for (const f of s.foes) f.hp = f.max = 1e30; // nothing dies
  E.statusOf(s).left.burn = 0;
  afflict(E.statusOf(s), 'burn');
  const hp0 = s.party.hp;
  const ev = engine.elapse(s, STATUS.burn.seconds + 1, engine.rng(1)).events;
  assert.deepEqual(of(ev, 'status'), [{ t: 'status', id: 'burn', kind: 'debuff', on: false }]);
  assert.ok(Math.abs(hp0 - s.party.hp - STATUS.burn.perStack * STATUS.burn.seconds * E.partyMaxHp(s)) < 1e-6 * E.partyMaxHp(s), `${hp0 - s.party.hp}`);
  assert.equal(engine.view(s).statuses.some((x) => x.id === 'burn'), false);
});

test('partition-invariant: one elapse() equals many ticks with Burn, Acid, Frozen and Weaken up on a Guardian floor', () => {
  const run = (split: boolean): GameState => {
    const s = fresh();
    engine.setFloor(s, 10);
    for (const k of ['burn', 'acid', 'frozen', 'weaken'] as const) afflict(E.statusOf(s), k);
    if (split) for (let i = 0; i < 300; i++) engine.tick(s, 0.02, engine.rng(1));
    else engine.elapse(s, 6, engine.rng(1));
    return s;
  };
  const a = run(false), b = run(true);
  assert.ok(Math.abs(a.party.hp - b.party.hp) < 1e-6 * E.partyMaxHp(a), `hp ${a.party.hp} vs ${b.party.hp}`);
  assert.ok(Math.abs(a.foes[0].hp - b.foes[0].hp) < 1e-6 * a.foes[0].max, `boss hp ${a.foes[0].hp} vs ${b.foes[0].hp}`);
});

test('Frozen narrows Guard windows (GOOD never under 110 ms) and slows the allies; Weaken cuts them; Acid raises damage taken', () => {
  const s = fresh();
  engine.setFloor(s, 3);
  const w0 = E.guardWin(s, 'normal');
  const crew = (): number => { const ev = engine.tick(s, 0.001, engine.rng(1)); return of(ev, 'hit').filter((h) => h.src === 'crew').reduce((t, h) => t + h.amount, 0); };
  const c0 = crew();
  afflict(E.statusOf(s), 'frozen');
  const w1 = E.guardWin(s, 'normal');
  assert.ok(Math.abs(w1.perfect - w0.perfect * (1 - STATUS.frozen.guard)) < 1e-12);
  assert.ok(w1.good >= 0.11 - 1e-12 && w1.good < w0.good);
  assert.ok(E.guardWin(s, 'hard').good >= 0.11 - 1e-12);
  assert.ok(Math.abs(crew() / c0 - (1 - STATUS.frozen.slow)) < 1e-6);
  afflict(E.statusOf(s), 'weaken');
  assert.ok(Math.abs(crew() / c0 - (1 - STATUS.frozen.slow) * (1 - STATUS.weaken.cut)) < 1e-6);
  // Acid: the same unguarded landing deals x(1 + taken)
  const land = (acid: boolean): number => {
    const t = fresh();
    engine.setFloor(t, 10);
    if (acid) afflict(E.statusOf(t), 'acid');
    let dmg = -1;
    for (let i = 0; i < 400 && dmg < 0; i++) for (const e of engine.tick(t, 0.02, engine.rng(i))) if (e.t === 'enemyStrike') dmg = e.dmg;
    return dmg;
  };
  const d0 = land(false), d1 = land(true);
  assert.ok(d0 > 0 && Math.abs(d1 / d0 - (1 + STATUS.acid.taken)) < 1e-9, `${d1} / ${d0}`);
});

test('a floor clear cleanses every debuff (one off event each); an offline gap cleanses; catch-up batches never spam events', () => {
  const s = fresh();
  engine.setFloor(s, 4);
  afflict(E.statusOf(s), 'burn');
  afflict(E.statusOf(s), 'acid');
  const ev: GameEvent[] = [];
  for (let i = 0; i < 20 && s.floor === 4; i++) {
    for (const f of s.foes) if (f.hp > 0) f.hp = 1e-9;
    ev.push(...engine.tap(s, () => 0.99));
  }
  assert.ok(of(ev, 'floorClear').length === 1);
  assert.deepEqual(of(ev, 'status').map((e) => [e.id, e.on]).sort(), [['acid', false], ['burn', false]]);
  assert.equal(engine.view(s).statuses.filter((x) => x.kind === 'debuff').length, 0);
  const o = fresh();
  afflict(E.statusOf(o), 'frozen');
  const off = engine.elapse(o, 3600, engine.rng(2)).events;
  assert.deepEqual(of(off, 'status'), [{ t: 'status', id: 'frozen', kind: 'debuff', on: false }]);
  const batch: GameEvent[] = [];
  for (let i = 0; i < 5; i++) batch.push({ t: 'status', id: 'burn', kind: 'debuff', on: true }, { t: 'status', id: 'burn', kind: 'debuff', on: false });
  assert.deepEqual(coalesceStatus(batch), [{ t: 'status', id: 'burn', kind: 'debuff', on: false }]);
});

test('move -> status data: every mapped move exists; minions and Charges never afflict; elites by kind', () => {
  const ids = new Set(GUARDIANS.flatMap((g) => [...g.moves, ...(g.phaseMove ? [g.phaseMove] : [])].map((m) => m.id)));
  for (const id of Object.keys(MOVE_STATUS)) assert.ok(ids.has(id), `unknown move ${id}`);
  for (const k of ['burn', 'acid', 'frozen', 'weaken'] as const) assert.ok(Object.values(MOVE_STATUS).includes(k), `no Guardian applies ${k}`);
  assert.equal(statusOfHit('minion', null, 'venom'), null);
  assert.equal(statusOfHit('guardian', 'totality', 'charge'), null);
  assert.equal(statusOfHit('guardian', 'frostglass-breath', 'venom'), 'frozen');
  assert.equal(statusOfHit('guardian', 'jewel-beam', 'strike'), null);
  assert.equal(statusOfHit('guardian', 'some-unlisted', 'venom'), 'acid');
  assert.equal(statusOfHit('elite', null, 'stun'), 'frozen');
  assert.equal(statusOfHit('elite', null, 'strike'), null);
  // minions on round floors never afflict: 60 s unguarded on floor 2
  const s = fresh();
  engine.setFloor(s, 2);
  for (const f of s.foes) f.elite = false;
  const ev = engine.elapse(s, 60, engine.rng(5)).events;
  assert.equal(of(ev, 'status').length, 0);
});

test('v.statuses buffs: abilities, the sky phase, Second Wind (order 129: regen 10%, live) with the contract shape', () => {
  const s = fresh();
  engine.setFloor(s, 3);
  s.abilities.overdrive.active = 4;
  engine.setSky(s, Date.UTC(2026, 10, 14, 13, 0), 'America/New_York');
  afflict(E.statusOf(s), 'frozen');
  const v = engine.view(s);
  assert.equal(B.K.regen, 0.1);
  for (const x of v.statuses) {
    assert.equal(typeof x.id, 'string');
    assert.ok(x.kind === 'buff' || x.kind === 'debuff');
    assert.ok(x.name.length > 0 && x.text.length > 0 && typeof x.icon === 'string', JSON.stringify(x));
    assert.ok(Number.isInteger(x.stacks) && x.stacks >= 1);
    assert.ok(x.msLeft === null || (Number.isFinite(x.msLeft) && x.msLeft > 0));
  }
  assert.equal(v.statuses[0].id, 'frozen');
  const od = v.statuses.find((x) => x.id === 'overdrive');
  assert.ok(od && od.kind === 'buff' && od.icon === 'overdrive' && od.msLeft === 4000);
  assert.ok(v.statuses.some((x) => x.id === 'sky' && x.icon === 'day'));
  const sw = v.statuses.find((x) => x.id === 'secondWind');
  assert.ok(sw && sw.icon === 'heal' && sw.name === 'Second Wind' && sw.msLeft === null);
  assert.equal(sw.text, `Each kill heals your party ${+(E.regenShare(s) * 100).toFixed(1)}% HP.`);
});
