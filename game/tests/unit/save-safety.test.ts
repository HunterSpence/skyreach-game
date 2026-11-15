// Save safety (src/app/save.ts): the clock rule (F), the cloud decision (A), backup retention and the store's write guards (B, D).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from '../../src/core';
import { OFFLINE_MIN_SECONDS } from '../../src/core';
import type { GameState } from '../../src/core/api';
import { backupsToDrop, cloudChoice, createSaves, payableSeconds } from '../../src/app/save';
import type { Store } from '../../src/app/save';

const H = 3600_000;
const T0 = Date.UTC(2026, 10, 13, 12);

// ---------- F: the clock ----------
test('F: an honest gap pays in full; a live frame plays; a clock moved back pays nothing', () => {
  assert.equal(payableSeconds(T0 + H, T0, T0, OFFLINE_MIN_SECONDS), 3600);
  assert.equal(payableSeconds(T0 + 16, T0, T0, OFFLINE_MIN_SECONDS), 0.016);
  assert.ok(payableSeconds(T0 - H, T0, T0, OFFLINE_MIN_SECONDS) <= 0, 'backwards: elapse pays nothing');
});

test('F: back-then-forward clock jumps never pay the same window twice', () => {
  // Replays the app's loop: away = payable(now, lastSeen, hw); then lastSeen = now, hw = max(hw, now).
  let lastSeen = T0, hw = T0, paid = 0;
  const visit = (now: number): number => {
    const away = payableSeconds(now, lastSeen, hw, OFFLINE_MIN_SECONDS);
    lastSeen = now;
    hw = Math.max(hw, now);
    const pay = away >= OFFLINE_MIN_SECONDS ? away : 0;
    paid += pay;
    return pay;
  };
  assert.equal(visit(T0 + 13 * H), 13 * 3600, 'the first jump forward pays (the client cannot tell it from real time)');
  assert.equal(visit(T0), 0, 'back again: nothing');
  assert.equal(visit(T0 + 13 * H), 0, 'forward over the same window: nothing (this paid 13 h again before F)');
  for (let i = 0; i < 5; i++) { visit(T0 + 60_000); visit(T0 + 13 * H); }
  assert.equal(paid, 13 * 3600, 'five more round trips pay nothing');
  assert.equal(visit(T0 + 14 * H), 3600, 'time past the high-water mark still pays');
});

test('F: live play goes on normally while the clock is behind the high-water mark', () => {
  const hw = T0 + 13 * H; // the clock was moved back after a jump
  assert.equal(payableSeconds(T0 + 1016, T0 + 1000, hw, OFFLINE_MIN_SECONDS), 0.016, 'a frame still plays');
  assert.equal(payableSeconds(T0 + 2 * H, T0, hw, OFFLINE_MIN_SECONDS), 0, 'an offline gap inside the paid window pays nothing');
});

// ---------- A: the cloud decision ----------
test('A: cloud newer by more than 5 s loads a fresh game silently, asks otherwise; older or equal does nothing', () => {
  assert.equal(cloudChoice(10, null), 'none');
  assert.equal(cloudChoice(10, 15), 'none', '+5 s is not newer');
  assert.equal(cloudChoice(10, 15.5), 'load', 'fresh (< 60 s) device');
  assert.equal(cloudChoice(59, 600), 'load');
  assert.equal(cloudChoice(60, 600), 'ask', 'a minute played: ask');
  assert.equal(cloudChoice(5000, 600), 'none', 'this device is ahead: it will upload');
});

// ---------- D: retention ----------
test('D: at most 5 backups per slot, newest kept, other slots untouched', () => {
  const keys = [1, 7, 3, 9, 2, 5, 8].map((t) => `skyreach.corrupt.a.${t}`).concat(['skyreach.corrupt.b.1', 'skyreach.slot.a']);
  assert.deepEqual(backupsToDrop(keys, 'skyreach.corrupt.a.').sort(), ['skyreach.corrupt.a.1', 'skyreach.corrupt.a.2']);
  assert.deepEqual(backupsToDrop(keys, 'skyreach.corrupt.b.'), []);
});

// ---------- the store ----------
const mem = (full = false) => {
  const m = new Map<string, string>();
  const st: Store & { m: Map<string, string>; full: boolean } = {
    m, full,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { if (st.full && !m.has(k)) throw new DOMException('full', 'QuotaExceededError'); m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
  return st;
};
const played = (seconds: number): GameState => {
  const s = engine.newGame();
  s.classPending = false;
  s.stats.playSeconds = seconds; // live play time (an offline elapse does not add to it)
  return s;
};
const slotPlay = (st: Store, ns = 'skyreach.') => {
  const code = st.getItem(`${ns}slot.${st.getItem(`${ns}slot.ptr`) === 'b' ? 'b' : 'a'}`)!;
  const r = engine.importSave(code);
  assert.ok(r.ok);
  return r.state.stats.playSeconds;
};
/** A save from a newer build: valid checksum, a key this version rejects (red-team bothcorrupt.mts). */
async function newerBuild(s: GameState): Promise<string> {
  const { fnv1a32 } = await import('../../src/core/codec');
  const b = JSON.parse(atob(engine.exportSave(s).split(':')[1]));
  b.futureField = 1;
  const nb = btoa(JSON.stringify(b));
  return `SKY1:${nb}:${fnv1a32(nb)}`;
}

test('B: a stale tab cannot overwrite newer progress (red team: 630 s lost to a 30 s tab)', () => {
  const st = mem();
  const saves = createSaves(st, 'skyreach.');
  const tabA = played(30);
  assert.deepEqual(saves.write(tabA), { ok: true });
  const tabB = played(630);
  assert.deepEqual(saves.write(tabB), { ok: true });
  const snap = new Map(st.m);
  const r = saves.write(tabA);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.stale, true, 'the stale tab is told to go passive');
  assert.equal(slotPlay(st), 630, 'B’s progress is still the save');
  saves.write(tabA); // a second attempt (before the fix: this one overwrote the other slot too)
  assert.deepEqual(new Map(st.m), snap, 'nothing was written');
  assert.deepEqual(saves.write(tabA, true), { ok: true }, 'force (import, restore) is the player’s choice');
  assert.equal(slotPlay(st), 30);
  assert.deepEqual(saves.write(played(90)), { ok: true }, 'within the 60 s slack: normal saving');
});

test('D: the write path copies an unreadable slot aside before writing over it', async () => {
  const st = mem();
  const saves = createSaves(st, 'skyreach.');
  saves.write(played(10));
  const odd = await newerBuild(played(500));
  const inactive = st.getItem('skyreach.slot.ptr') === 'b' ? 'skyreach.slot.a' : 'skyreach.slot.b';
  st.setItem(inactive, odd); // e.g. a newer build in another tab wrote it
  assert.deepEqual(saves.write(played(20)), { ok: true });
  const copies = st.keys().filter((k) => k.startsWith('skyreach.corrupt.'));
  assert.equal(copies.length, 1);
  assert.equal(st.getItem(copies[0]), odd, 'the only copy of that data survives');
  saves.write(played(30));
  saves.write(played(40));
  assert.equal(st.keys().filter((k) => k.startsWith('skyreach.corrupt.')).length, 1, 'no duplicate copies');
});

test('D: both slots unreadable: nothing is destroyed over boots, said once, and listed for Backups', async () => {
  const st = mem();
  const a = await newerBuild(played(800));
  st.setItem('skyreach.slot.a', a);
  st.setItem('skyreach.slot.b', 'SKY1:garbage:00000000');
  const boot = () => { const s = createSaves(st, 'skyreach.'); const l = s.load(); s.write(l.state ?? engine.newGame()); return l; };
  const l1 = boot();
  assert.equal(l1.state, null);
  assert.equal(l1.kept, 2);
  const l2 = boot();
  const l3 = boot();
  assert.equal(l2.kept + l3.kept, 0, 'the notice is one-time');
  assert.deepEqual([l2.notes, l3.notes], [[], []]);
  const kept = st.keys().filter((k) => k.startsWith('skyreach.corrupt.')).map((k) => st.getItem(k)).sort();
  assert.deepEqual(kept, [a, 'SKY1:garbage:00000000'].sort());
  const list = createSaves(st, 'skyreach.').copies();
  assert.deepEqual(list.filter((c) => c.kind === 'corrupt').map((c) => c.code).sort(), kept);
  assert.equal(list.filter((c) => c.kind === 'slot').length, 2);
});

test('D: when the copy cannot be stored, the unreadable slot is left untouched and the write is refused', () => {
  const st = mem();
  st.setItem('skyreach.slot.a', 'SKY1:junk:00000000');
  st.setItem('skyreach.slot.ptr', 'b'); // the write target is slot a
  st.full = true;
  const saves = createSaves(st, 'skyreach.');
  const r = saves.write(played(10));
  assert.equal(r.ok, false);
  assert.equal(st.getItem('skyreach.slot.a'), 'SKY1:junk:00000000');
});

test('D: at most five copies per slot survive repeated corruption', () => {
  const st = mem();
  const saves = createSaves(st, 'skyreach.');
  for (let i = 0; i < 7; i++) {
    saves.write(played(10)); // target alternates; corrupt whatever the next write targets
    const target = st.getItem('skyreach.slot.ptr') === 'b' ? 'a' : 'b';
    st.setItem(`skyreach.slot.${target}`, `SKY1:junk${i}:00000000`);
    saves.write(played(10));
  }
  const kept = st.keys().filter((k) => k.startsWith('skyreach.corrupt.')).map((k) => st.getItem(k)).sort();
  assert.deepEqual(kept, [2, 3, 4, 5, 6].map((i) => `SKY1:junk${i}:00000000`), 'the newest five of seven');
});

test('dev mode keeps its own keys and the real save is never touched', () => {
  const st = mem();
  createSaves(st, 'skyreach.').write(played(100));
  const before = new Map(st.m);
  createSaves(st, 'skyreach.dev.').write(engine.newGame());
  for (const [k, v] of before) assert.equal(st.getItem(k), v);
});
