// Laptop keyboard controls (src/app/keys.ts): tokens, matching, rebinding with conflicts, persistence, and the live listener.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BINDINGS, KEYS_STORAGE_KEY, eventToken, installKeys, keyLabel, matchAction, rebind, sanitizeBindings } from '../../src/app/keys';
import type { KeyAction, KeyLike } from '../../src/app/keys';

const k = (code: string, mods: Partial<KeyLike> = {}): KeyLike => ({ code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mods });
const B = sanitizeBindings(null);

test('defaults: Enter/A tap, 1/2/3 abilities, Space and C guard, F focus, Tab/Shift+Tab tabs, Esc menu', () => {
  const want: [KeyLike, KeyAction | null][] = [
    [k('Enter'), 'tap'], [k('KeyA'), 'tap'], [k('Digit1'), 'ability1'], [k('Numpad2'), 'ability2'], [k('Digit3'), 'ability3'],
    [k('Space'), 'guard'], [k('KeyC'), 'guard'], [k('KeyS'), null], [k('ShiftLeft', { shiftKey: true }), null],
    [k('KeyF'), 'focus'], [k('Tab'), 'nextTab'], [k('Tab', { shiftKey: true }), 'prevTab'], [k('Escape'), 'menu'],
  ];
  for (const [e, a] of want) assert.equal(matchAction(B, e), a, e.code);
  assert.deepEqual(sanitizeBindings(null), DEFAULT_BINDINGS);
});

test('chords: holding Shift never swallows 1/2/3; Ctrl/Alt/Meta chords are browser shortcuts, never game keys', () => {
  assert.equal(matchAction(B, k('Digit1', { shiftKey: true })), 'ability1');
  assert.equal(matchAction(B, k('KeyC', { shiftKey: true })), 'guard');
  assert.equal(matchAction(B, k('KeyC', { ctrlKey: true })), null);
  assert.equal(matchAction(B, k('KeyF', { metaKey: true })), null);
  assert.equal(matchAction(B, k('MetaLeft', { metaKey: true })), null);
  assert.equal(eventToken(k('')), null, 'no code (some virtual keyboards)');
  assert.equal(matchAction(B, k('KeyQ')), null);
});

test('rebind: a key used elsewhere moves (and says from where); Backspace-clear and append work; two slots max', () => {
  const r = rebind(B, 'focus', 0, 'KeyC');
  assert.equal(r.moved, 'guard');
  assert.deepEqual(r.bindings.focus, ['KeyC']);
  assert.deepEqual(r.bindings.guard, ['Space'], 'C left Guard');
  assert.equal(matchAction(r.bindings, k('KeyC')), 'focus');
  const c = rebind(B, 'tap', 1, null);
  assert.deepEqual(c.bindings.tap, ['Enter']);
  const a = rebind(B, 'focus', 1, 'KeyG');
  assert.deepEqual(a.bindings.focus, ['KeyF', 'KeyG']);
  assert.equal(a.moved, null);
  assert.deepEqual(rebind(a.bindings, 'focus', 5, 'KeyH').bindings.focus, ['KeyF', 'KeyH'], 'slot clamped to the last');
  assert.deepEqual(rebind(B, 'guard', 0, 'Space').bindings.guard, ['Space', 'KeyC'], 'rebinding a key to its own slot is a no-op');
  assert.deepEqual(B, DEFAULT_BINDINGS, 'never mutates the input');
});

test('sanitize: junk tokens dropped, one key one action, a store from before Guard gets Guard\'s defaults', () => {
  const s = sanitizeBindings({ tap: ['Enter', 42, '<script>', 'Enter'], focus: ['Enter'], menu: [] });
  assert.deepEqual(s.tap, ['Enter']);
  assert.deepEqual(s.focus, [], 'Enter already belongs to Tap');
  assert.deepEqual(s.menu, [], 'a deliberately cleared action stays cleared');
  const old = { ...DEFAULT_BINDINGS } as Record<string, unknown>;
  delete old.guard;
  assert.deepEqual(sanitizeBindings(old).guard, ['Space', 'KeyC']);
});

test('migration (order 111): a stored set still on an old Tap/Guard default moves to Space = Guard; a chosen one is kept', () => {
  const v1 = { ...DEFAULT_BINDINGS, tap: ['Space', 'Enter'], guard: ['KeyC', 'KeyS'] };
  assert.deepEqual(sanitizeBindings(v1), DEFAULT_BINDINGS, 'the KeyC/KeyS defaults');
  assert.deepEqual(sanitizeBindings({ ...v1, guard: ['KeyS', 'Shift'] }), DEFAULT_BINDINGS, 'the S/Shift defaults');
  const { guard: _g, ...preGuard } = v1;
  assert.deepEqual(sanitizeBindings(preGuard), DEFAULT_BINDINGS, 'a store from before Guard');
  const custom = sanitizeBindings({ ...v1, ability1: ['KeyA', 'Numpad1'], focus: ['KeyG'] });
  assert.deepEqual(custom.tap, ['Enter'], 'A stays on Ability 1 where the player put it');
  assert.deepEqual(custom.guard, ['Space', 'KeyC']);
  assert.deepEqual(custom.ability1, ['KeyA', 'Numpad1']);
  assert.deepEqual(custom.focus, ['KeyG'], 'other custom keys survive');
  assert.deepEqual(sanitizeBindings({ ...v1, guard: ['KeyG'] }).tap, ['Space', 'Enter'], 'a Guard the player chose: nothing moves');
  assert.deepEqual(sanitizeBindings({ ...v1, v: 2 }).guard, ['KeyC', 'KeyS'], 'saved after the change (v2): the player chose it');
});

test('labels', () => {
  assert.deepEqual(['Space', 'Digit1', 'Numpad1', 'KeyS', 'Shift', 'Shift+Tab', 'Escape', 'ArrowUp', 'BracketLeft'].map(keyLabel),
    ['Space', '1', 'Num 1', 'S', 'Shift', 'Shift+Tab', 'Esc', '\u2191', '[']);
});

// ---------- the live listener, on a fake window ----------
class KeyEv extends Event {
  code: string; shiftKey: boolean; ctrlKey = false; altKey = false; metaKey = false; repeat: boolean;
  constructor(code: string, o: { shift?: boolean; repeat?: boolean } = {}) { super('keydown', { cancelable: true }); this.code = code; this.shiftKey = !!o.shift; this.repeat = !!o.repeat; }
}
function fakeWin(modal = false) {
  const t = new EventTarget() as EventTarget & { document: unknown };
  t.document = { querySelector: () => (modal ? {} : null), activeElement: null, body: null };
  return t as unknown as Window;
}
const mem = () => { const d: Record<string, string> = {}; return { d, getItem: (x: string) => d[x] ?? null, setItem: (x: string, v: string) => { d[x] = v; } }; };

test('installKeys: fires actions, prevents the default, ignores repeats and modals, persists rebinds, captures', async () => {
  const win = fakeWin(), st = mem(), fired: string[] = [];
  const h = installKeys({ tap: () => fired.push('tap'), guard: () => fired.push('guard'), ability2: () => fired.push('a2') }, { win, storage: st });
  const press = (code: string, o = {}) => { const e = new KeyEv(code, o); win.dispatchEvent(e); return e; };
  assert.equal(press('Enter').defaultPrevented, true);
  press('Enter', { repeat: true });
  assert.equal(press('Space').defaultPrevented, true, 'Space guards: never a page scroll');
  press('Digit2', { shift: true });
  assert.equal(press('KeyF').defaultPrevented, false, 'no handler wired for Focus: the key stays the browser\'s');
  assert.deepEqual(fired, ['tap', 'guard', 'a2']);

  assert.equal(h.rebind('guard', 0, 'KeyG'), null);
  assert.deepEqual(JSON.parse(st.d[KEYS_STORAGE_KEY]).guard, ['KeyG', 'KeyC']);
  assert.equal(JSON.parse(st.d[KEYS_STORAGE_KEY]).v, 2);
  press('KeyG');
  assert.equal(fired.at(-1), 'guard');
  const again = installKeys({}, { win: fakeWin(), storage: st });
  assert.deepEqual(again.bindings().guard, ['KeyG', 'KeyC'], 'loaded back');

  const cap = h.capture();
  const swallowed = press('KeyQ');
  assert.equal(await cap, 'KeyQ');
  assert.equal(swallowed.defaultPrevented, true);
  assert.equal(fired.length, 4, 'the captured key never reaches the game');
  const cancel = h.capture(); press('Escape'); assert.equal(await cancel, null);
  const clear = h.capture(); press('Backspace'); assert.equal(await clear, '');
  h.reset();
  assert.deepEqual(h.bindings(), DEFAULT_BINDINGS);
  h.dispose();
  press('Enter');
  assert.equal(fired.length, 4, 'disposed');

  const modalWin = fakeWin(true), m: string[] = [];
  installKeys({ tap: () => m.push('tap') }, { win: modalWin, storage: null });
  modalWin.dispatchEvent(new KeyEv('Enter'));
  assert.deepEqual(m, [], 'a modal (the Settings screen) silences game keys');
});
