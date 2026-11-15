// Sky Duels client (src/app/pvp-client.ts): the mirror of the host's rules, stake eligibility, settlement idempotency and the
// Arena poll state machine (badge 20 s / open 3 s / hidden none / backoff), with fake deps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArenaClient, DUEL, EMOTES, GEM_TYPES, GLORY, Ledger, POLL, STAKE_CAP, TIERS, TRIAL, applyOnce, applyToWallet, coverOf, elo, stakeOptions, stakeText, takenShare,
  type PvpDeps, type Settlement, type Stakes, type SyncView,
} from '../../src/app/pvp-client';
// The host module is plain JS; its pure exports are the source of truth the client mirrors.
// @ts-ignore -- no .d.ts for the host module (tsx runs it)
import * as HOST from '../../../tools/serve/pvp.mjs';

const H = HOST as unknown as Record<string, unknown> & { stakeCap(s: unknown, a: unknown, b: unknown): number; cleanHolds(h: unknown): unknown; elo(a: number, b: number, s: number): number; takenShare(t: string, k: string): number };

test('the client mirrors the host rules exactly (duel numbers, guard tiers, emotes, stake caps, trial)', () => {
  assert.deepEqual({ ...DUEL }, H.DUEL);
  assert.deepEqual(TIERS, H.TIERS);
  assert.deepEqual(EMOTES.map((e) => e.id), H.EMOTES);
  assert.deepEqual([...GEM_TYPES], H.GEM_TYPES);
  assert.deepEqual({ ...STAKE_CAP }, H.STAKE_CAP);
  assert.deepEqual({ ...TRIAL }, H.TRIAL);
  for (const tier of ['perfect', 'good', 'whiff', 'none'] as const) for (const kind of ['strike', 'charge', 'venom'] as const) assert.equal(takenShare(tier, kind), H.takenShare(tier, kind));
  for (const [a, b, s] of [[1000, 1000, 1], [1200, 1000, 0], [900, 1400, 0.5]]) assert.equal(elo(a, b, s), H.elo(a, b, s));
  assert.ok(Object.values(TIERS).every((t) => t.good >= 110), 'GOOD never narrower than 110 ms');
});

const holds = (gold: number, keys: number, glimmer: number, ruby: [number, number] = [0, 0]): Stakes => ({ gold, keys, glimmer, gems: { ruby } });

test('stake options: glory first, only what BOTH can cover, the host agrees on every cap', () => {
  const me = holds(10_000, 10, 5000, [8, 8]), them = holds(500, 1, 40, [1, 0]);
  const opts = stakeOptions(me, coverOf(them));
  assert.deepEqual(opts[0].stake, GLORY);
  const max = Object.fromEntries(opts.slice(1).map((o) => [o.label, o.max]));
  assert.deepEqual(max, { Gold: 50, 'Cache Keys': 1, Glimmer: 4, 'Ruby T1': 1 });
  for (const o of opts.slice(1)) assert.equal(o.max, H.stakeCap(o.stake, H.cleanHolds(me), H.cleanHolds(them)), o.label);
  assert.equal(stakeOptions(me, null).length, 1, 'unknown opponent: glory only');
  assert.equal(stakeOptions(holds(5, 0, 0), coverOf(them)).length, 1, 'a poor player: 10% of 5 gold rounds to 0, glory only');
  // escrow: what I already promised is not offered again
  const esc = stakeOptions(me, coverOf(holds(1e6, 10, 1e6)), [{ kind: 'gold', amount: 9_950 }]);
  assert.equal(esc.find((o) => o.label === 'Gold')?.max, 50);
  assert.ok(!stakeOptions(me, coverOf(them)).some((o) => ['skyhearts', 'sparks', 'embers', 'gear'].includes(o.stake.kind)));
  assert.equal(stakeText({ kind: 'keys', amount: 1 }), '1 Cache Key');
  assert.equal(stakeText({ kind: 'gem', amount: 2, gem: 'ruby', tier: 2 }), '2 Ruby T2 gems');
});

const settle = (id: string, delta: number, kind: 'gold' | 'keys' | 'gem' = 'gold'): Settlement =>
  ({ id, duelId: id.split(':')[0], outcome: delta > 0 ? 'win' : delta < 0 ? 'loss' : 'draw', stake: kind === 'gem' ? { kind, amount: Math.abs(delta), gem: 'ruby', tier: 1 } : { kind, amount: Math.abs(delta) }, delta, opponent: 'Cousin', at: 0 });

test('settlements: applied once per id (ledger), a debit never goes below zero, a refund changes nothing', () => {
  let w = holds(100, 2, 0, [3, 0]);
  const ledger = new Ledger();
  let calls = 0;
  const apply = (s: Settlement) => { calls++; w = applyToWallet(w, s); return true; };
  assert.ok(applyOnce(ledger, settle('d1:L', -40), apply));
  assert.ok(applyOnce(ledger, settle('d1:L', -40), apply));
  assert.equal(calls, 1); assert.equal(w.gold, 60);
  applyOnce(ledger, settle('d2:L', -500), apply);
  assert.equal(w.gold, 0, 'clamped at what the save holds');
  applyOnce(ledger, settle('d3:W', 2, 'keys'), apply); assert.equal(w.keys, 4);
  applyOnce(ledger, settle('d4:L', -1, 'gem'), apply); assert.deepEqual(w.gems.ruby, [2, 0]);
  const before = JSON.stringify(w); applyOnce(ledger, settle('d5:R', 0), apply); assert.equal(JSON.stringify(w), before);
  // a failed apply is not recorded, so it is tried again
  const l2 = new Ledger();
  assert.equal(applyOnce(l2, settle('d9:L', -1), () => false), false);
  assert.equal(l2.has('d9:L'), false);
  // the ring stays bounded and survives JSON
  const big = new Ledger([], 5);
  for (let i = 0; i < 9; i++) big.add(`x${i}`);
  assert.deepEqual(big.toJSON(), ['x4', 'x5', 'x6', 'x7', 'x8']);
  assert.ok(new Ledger(JSON.parse(JSON.stringify(big))).has('x8'));
});

// ---------- the poll state machine ----------
interface Fake extends PvpDeps { t: number; timers: { fn: () => void; at: number; id: number }[]; posts: { url: string; body: unknown }[]; vis: boolean; reply: (url: string, body: unknown) => { status: number; body: unknown }; run(ms: number): Promise<void> }
function fake(): Fake {
  let id = 0;
  const f: Fake = {
    t: 0, timers: [], posts: [], vis: true, reply: () => ({ status: 200, body: view() }),
    now: () => f.t, visible: () => f.vis,
    setTimer: (fn, ms) => { const tm = { fn, at: f.t + ms, id: ++id }; f.timers.push(tm); return tm.id; },
    clearTimer: (x) => { f.timers = f.timers.filter((tm) => tm.id !== x); },
    fetch: async (url, init) => { const body = init.body ? JSON.parse(init.body) : undefined; f.posts.push({ url, body }); const r = f.reply(url, body); return { ok: r.status < 300, status: r.status, json: async () => r.body }; },
    async run(ms) { const end = f.t + ms; for (;;) { f.timers.sort((a, b) => a.at - b.at); const n = f.timers[0]; if (!n || n.at > end) break; f.timers.shift(); f.t = n.at; n.fn(); await new Promise((r) => setTimeout(r, 0)); } f.t = end; },
  };
  return f;
}
function view(extra: Partial<SyncView> = {}): SyncView {
  return { now: 0, me: { name: 'Me', rating: 1000, w: 0, l: 0, d: 0, unpaid: false, ghostWagers: false, escrow: [], hasSnapshot: true }, incoming: [], outgoing: [], duel: null, settlements: [], notices: [], history: [], ...extra };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
function client(f: Fake, applied: Settlement[] = []) {
  const ledger = new Ledger();
  const syncs: SyncView[] = [];
  const c = new ArenaClient(f, { stats: () => ({ classId: 'breaker', power: 10, crew: ['crew1'], abilities: [], bestFloor: 5 }), holds: () => holds(100, 1, 0), apply: (s) => { applied.push(s); return true; }, onSync: (v) => syncs.push(v), ledger });
  return { c, syncs, ledger };
}
const syncCount = (f: Fake) => f.posts.filter((p) => p.url === '/__pvp/sync').length;

test('poll: 20 s badge cadence while visible, 3 s while open, none while hidden, none during a duel', async () => {
  const f = fake(); const { c } = client(f);
  c.start(); await flush();
  assert.equal(syncCount(f), 1, 'boot sync (settlements apply on boot)');
  assert.deepEqual(Object.keys((f.posts[0].body as Record<string, unknown>)), ['stats', 'holds'], 'the snapshot rides on every sync');
  await f.run(POLL.badgeMs * 3); assert.equal(syncCount(f), 4);
  c.setOpen(true); await flush(); const open0 = syncCount(f);
  await f.run(POLL.openMs * 5); assert.equal(syncCount(f) - open0, 5);
  c.setOpen(false); f.vis = false; c.onVisible(false);
  const hid = syncCount(f); await f.run(POLL.badgeMs * 5); assert.equal(syncCount(f), hid, 'hidden: no polling');
  f.vis = true; c.onVisible(true); await flush(); assert.equal(syncCount(f), hid + 1, 'visible again: poll at once');
  c.setDuel(true); const d0 = syncCount(f); await f.run(POLL.badgeMs * 3); assert.equal(syncCount(f), d0, 'the duel link polls instead');
});

test('poll: a live challenge out polls at 3 s; errors back off exponentially to 60 s; 401 stops', async () => {
  const f = fake(); const { c } = client(f);
  f.reply = () => ({ status: 200, body: view({ outgoing: [{ kind: 'live' } as SyncView['outgoing'][number]] }) });
  c.start(); await flush();
  assert.equal(c.interval(), POLL.openMs);
  f.reply = () => ({ status: 503, body: { error: 'x' } });
  const delays: number[] = [];
  for (let i = 0; i < 7; i++) { await f.run(c.interval()); delays.push(c.interval()); }
  assert.deepEqual(delays.slice(0, 4), [6000, 12000, 24000, 48000]);
  assert.equal(delays[6], POLL.maxBackoffMs);
  assert.equal(c.status, 'offline');
  f.reply = () => ({ status: 401, body: {} });
  await f.run(POLL.maxBackoffMs); assert.equal(c.status, 'unauth');
  const n = syncCount(f); await f.run(POLL.maxBackoffMs * 3); assert.equal(syncCount(f), n, 'logged out: stopped');
});

test('poll: settlements apply once (even when the host repeats them before the ack lands), then ack; badge counts', async () => {
  const f = fake(); const applied: Settlement[] = []; const { c } = client(f, applied);
  const s = settle('d1:L', -40);
  let ackOk = false;
  f.reply = (url) => (url === '/__pvp/ack' ? (ackOk ? { status: 200, body: { ok: true, unpaid: false } } : { status: 503, body: {} }) : { status: 200, body: view({ settlements: [s], incoming: [{ id: 'c1' } as SyncView['incoming'][number]] }) });
  c.start(); await flush(); await flush();
  assert.equal(applied.length, 1);
  assert.equal(c.badge(), 1);
  await f.run(POLL.badgeMs); await flush();
  assert.equal(applied.length, 1, 'the ack failed and the host repeats it: still applied once');
  ackOk = true;
  await f.run(POLL.badgeMs); await flush();
  const acks = f.posts.filter((p) => p.url === '/__pvp/ack');
  assert.ok(acks.length >= 2 && acks.every((p) => JSON.stringify(p.body) === JSON.stringify({ ids: ['d1:L'] })));
  await f.run(POLL.badgeMs); await flush();
  assert.equal(f.posts.filter((p) => p.url === '/__pvp/ack').length, acks.length, 'acked once successfully, never again');
});
