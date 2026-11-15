/**
 * Saves on this device. Two slots: write the inactive one, read it back, importSave must accept it, then flip the pointer.
 * Around them, the copies that make progress hard to lose: unreadable slots (`corrupt.<slot>.<ts>`, never overwritten before
 * a verified copy exists), the save an import replaced (`undo`) and the wall clock's high-water mark (`clock.hw`).
 * No DOM here except watchTabs, so the rules run under node:test with a Map behind `Store`.
 */
import { engine } from '../core';
import type { GameState } from '../core/api';

export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; keys(): string[] }

/** The browser's localStorage as a Store. Every call can throw (blocked storage); the callers below catch. */
export const browserStore: Store = {
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
  keys: () => Object.keys(localStorage),
};

/** Under a minute played: nothing to lose, so a newer cloud save loads without asking and an import needs no confirm. */
export const FRESH_SECONDS = 60;
/** A tab whose state is this much behind the stored save is stale and must not write (the host uses the same slack). */
export const STALE_SLACK_S = 60;
export const CORRUPT_KEPT = 5;

type Slot = 'a' | 'b';
const other = (s: Slot): Slot => (s === 'a' ? 'b' : 'a');

// ---------- pure rules ----------
/** F. Seconds the next elapse may cover. A live frame always plays (a clock moved back gives a negative gap: nothing is paid);
 *  a payable gap counts only from the high-water mark, so a back-then-forward jump never pays one window twice. */
export function payableSeconds(now: number, lastSeenMs: number, hw: number, liveBelow: number): number {
  const real = (now - lastSeenMs) / 1000;
  return real < liveBelow ? real : Math.max(0, (now - Math.max(lastSeenMs, hw)) / 1000);
}

/** A. What to do with a readable cloud save: nothing (not newer), load it (this device has nothing to lose) or ask. */
export function cloudChoice(localPlay: number, cloudPlay: number | null): 'none' | 'load' | 'ask' {
  if (cloudPlay === null || !(cloudPlay > localPlay + 5)) return 'none';
  return localPlay < FRESH_SECONDS ? 'load' : 'ask';
}

/** D. Keys under `prefix` (`…corrupt.a.`) to delete so the newest `keep` remain. */
export function backupsToDrop(keys: readonly string[], prefix: string, keep = CORRUPT_KEPT): string[] {
  const ts = (k: string) => Number(k.slice(prefix.length)) || 0;
  return keys.filter((k) => k.startsWith(prefix)).sort((x, y) => ts(y) - ts(x)).slice(keep);
}

// ---------- the store ----------
export type WriteResult = { ok: true } | { ok: false; error: string; stale?: true };
export interface Loaded { state: GameState | null; notes: string[]; kept: number }
export interface StoredCopy { kind: 'undo' | 'corrupt' | 'slot'; key: string; code: string; at: number | null; slot?: Slot; current?: boolean }

export function createSaves(st: Store, ns: string) {
  const SLOT = (s: Slot) => `${ns}slot.${s}`;
  const PTR = `${ns}slot.ptr`;
  const CORRUPT = `${ns}corrupt.`;
  const UNDO = `${ns}undo`;
  const HW = `${ns}clock.hw`;
  const pointed = (): Slot => {
    try { return st.getItem(PTR) === 'b' ? 'b' : 'a'; } catch { return 'a'; } // blocked storage must not stop the boot
  };

  /** D. Before `slot` may be written, an unreadable value in it must exist as a verified copy. 'blocked' = leave it alone. */
  function secure(slot: Slot): 'ok' | 'copied' | 'blocked' {
    const raw = st.getItem(SLOT(slot));
    if (raw === null || engine.importSave(raw).ok) return 'ok';
    const pre = `${CORRUPT}${slot}.`;
    const mine = st.keys().filter((k) => k.startsWith(pre));
    if (mine.some((k) => st.getItem(k) === raw)) return 'ok'; // already kept
    const t = Math.max(Date.now(), ...mine.map((k) => Number(k.slice(pre.length)) + 1 || 0)); // newer copy, larger stamp
    const key = `${pre}${t}`;
    try {
      st.setItem(key, raw);
      if (st.getItem(key) !== raw) return 'blocked';
    } catch { return 'blocked'; } // storage full: the slot itself stays untouched
    for (const k of backupsToDrop([...mine, key], pre)) st.removeItem(k);
    return 'copied';
  }

  /** Never throws. `force` = the player chose this state (import, restore, cloud, reset): skip the stale-tab check. */
  function write(s: GameState, force = false): WriteResult {
    try {
      const code = engine.exportSave(s);
      const cur = pointed();
      if (!force) { // B: another tab (or an older copy of this one) saved more progress: refuse instead of overwriting it
        const raw = st.getItem(SLOT(cur));
        const r = raw === null ? null : engine.importSave(raw);
        if (r?.ok && r.state.stats.playSeconds > s.stats.playSeconds + STALE_SLACK_S) {
          return { ok: false, stale: true, error: 'Newer progress was saved in another tab' };
        }
      }
      const next = other(cur);
      if (secure(next) === 'blocked') return { ok: false, error: 'Storage is full' };
      st.setItem(SLOT(next), code); // FAULT-SEAM:save-write
      const back = st.getItem(SLOT(next));
      if (back !== code || !engine.importSave(back).ok) return { ok: false, error: 'Save did not verify' };
      st.setItem(PTR, next);
      try { st.setItem(HW, String(Math.max(readHw(), Date.now()))); } catch { /* the save itself is done */ }
      return { ok: true };
    } catch (e) {
      const quota = e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22);
      return { ok: false, error: quota ? 'Storage is full' : `Save failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** The pointed slot, else the other. Every unreadable slot is copied aside first (D); `kept` counts new copies. */
  function load(): Loaded {
    const notes: string[] = [];
    let state: GameState | null = null;
    let kept = 0;
    const first = pointed();
    for (const slot of [first, other(first)]) {
      try {
        const raw = st.getItem(SLOT(slot));
        if (raw === null) continue;
        const r = engine.importSave(raw);
        if (r.ok) { state ??= r.state; continue; }
        const done = secure(slot);
        if (done === 'ok') continue; // kept on an earlier boot: said once already
        if (done === 'copied') kept++;
        notes.push(done === 'blocked' ? `Save slot ${slot} is unreadable (${r.error}) and storage is full; it is left untouched`
          : `Save slot ${slot} was unreadable (${r.error}); a copy is kept`);
      } catch { notes.push('Storage is blocked; progress will not persist'); break; }
    }
    return { state, notes, kept };
  }

  function readHw(): number {
    try { return Number(st.getItem(HW)) || 0; } catch { return 0; }
  }

  /** C. The save an import is about to replace. False = not stored, so the import must not go ahead. */
  function keepUndo(code: string): boolean {
    try { st.setItem(UNDO, code); return st.getItem(UNDO) === code; } catch { return false; }
  }

  /** E. Every copy on this device, newest kind first: undo, unreadable copies (newest first), then the two slots. */
  function copies(): StoredCopy[] {
    const out: StoredCopy[] = [];
    try {
      const u = st.getItem(UNDO);
      if (u) out.push({ kind: 'undo', key: UNDO, code: u, at: null });
      for (const slot of ['a', 'b'] as const) {
        const pre = `${CORRUPT}${slot}.`;
        const keys = st.keys().filter((k) => k.startsWith(pre)).sort((x, y) => Number(y.slice(pre.length)) - Number(x.slice(pre.length)));
        for (const k of keys) out.push({ kind: 'corrupt', key: k, code: st.getItem(k) ?? '', at: Number(k.slice(pre.length)) || null, slot });
      }
      const cur = pointed();
      for (const slot of [cur, other(cur)]) {
        const code = st.getItem(SLOT(slot));
        if (code !== null) out.push({ kind: 'slot', key: SLOT(slot), code, at: null, slot, current: slot === cur });
      }
    } catch { /* blocked storage: nothing to list */ }
    return out;
  }

  /** B. The newest tab on an origin wins: each boot says hello; a tab that hears another's hello, or (no BroadcastChannel)
   *  sees another tab move the slot pointer, calls `older` and must stop saving. Dev and real saves never block each other. */
  function watchTabs(older: () => void): void {
    const id = `${Date.now()}.${Math.random()}`;
    try {
      const ch = new BroadcastChannel('skyreach');
      ch.onmessage = (e: MessageEvent<{ t?: string; id?: string; ns?: string }>) => {
        if (e.data?.t === 'hello' && e.data.ns === ns && e.data.id !== id) older();
      };
      ch.postMessage({ t: 'hello', id, ns });
    } catch { /* no BroadcastChannel: the storage event and the write check still hold */ }
    addEventListener('storage', (e) => { if (e.key === PTR) older(); });
  }

  return { write, load, readHw, keepUndo, undo: (): string | null => { try { return st.getItem(UNDO); } catch { return null; } }, copies, watchTabs };
}
export type Saves = ReturnType<typeof createSaves>;
