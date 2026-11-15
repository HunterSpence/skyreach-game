/**
 * Laptop controls: keyboard bindings (rebindable, persisted under KEYS_STORAGE_KEY). Mouse needs nothing here: a click is a
 * pointer event, so it already taps. `installKeys(actions)` listens on the window; the app wires the actions at merge.
 * Bindings are KeyboardEvent.code tokens (the physical key, so AZERTY players get the same places): 'Space', 'Digit1', 'KeyS',
 * 'Shift' (either Shift alone), 'Shift+Tab'. Ctrl/Alt/Meta chords are never game keys (browser shortcuts keep working).
 */
import type { StorageLike } from './gfx-store';

export type KeyAction = 'tap' | 'ability1' | 'ability2' | 'ability3' | 'guard' | 'focus' | 'nextTab' | 'prevTab' | 'menu';
export type Bindings = Record<KeyAction, string[]>;

/** Screen order + labels. */
export const KEY_ACTIONS: readonly (readonly [KeyAction, string])[] = [
  ['tap', 'Tap / attack'], ['ability1', 'Ability 1'], ['ability2', 'Ability 2'], ['ability3', 'Ability 3'], ['guard', 'Guard (parry)'],
  ['focus', 'Battle Focus'], ['nextTab', 'Next tab'], ['prevTab', 'Previous tab'], ['menu', 'Menu / close'],
];
/** Two slots per action. */
export const SLOTS = 2;
export const KEYS_STORAGE_KEY = 'skyreach.keys';
/** Hunter 11-14 (order 111): Space blocks; C stays Guard's second key, Enter and A tap (a click or touch taps as before). */
export const DEFAULT_BINDINGS: Readonly<Bindings> = {
  tap: ['Enter', 'KeyA'], ability1: ['Digit1', 'Numpad1'], ability2: ['Digit2', 'Numpad2'], ability3: ['Digit3', 'Numpad3'],
  guard: ['Space', 'KeyC'], focus: ['KeyF'], nextTab: ['Tab'], prevTab: ['Shift+Tab'], menu: ['Escape'],
};
/** Stored sets carry `v`; one without it whose Tap and Guard are still an earlier default (Space tapped) moves to today's. */
const KEYS_V = 2;
const OLD_TAP = ['Space', 'Enter'];
const OLD_GUARDS = [undefined, ['KeyC', 'KeyS'], ['KeyS', 'Shift']];
const same = (v: unknown, w: readonly string[] | undefined): boolean =>
  w === undefined ? v === undefined : Array.isArray(v) && v.length === w.length && v.every((t, i) => t === w[i]);
function migrate(r: Record<string, unknown>): Record<string, unknown> {
  if (r.v === KEYS_V || !same(r.tap, OLD_TAP) || !OLD_GUARDS.some((g) => same(r.guard, g))) return r;
  // a key the player moved to another action stays theirs
  const others = new Set(KEY_ACTIONS.filter(([a]) => a !== 'tap' && a !== 'guard').flatMap(([a]) => (Array.isArray(r[a]) ? r[a] as unknown[] : DEFAULT_BINDINGS[a])));
  const fresh = (a: 'tap' | 'guard') => DEFAULT_BINDINGS[a].filter((t) => !others.has(t));
  return { ...r, tap: fresh('tap'), guard: fresh('guard') };
}

const MODS: Readonly<Record<string, string>> = { ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', ControlRight: 'Control', AltLeft: 'Alt', AltRight: 'Alt' };
const TOKEN = /^(Shift\+)?[A-Z][A-Za-z0-9]{1,24}$/;

export interface KeyLike { code: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }

/** The binding token a key press stands for, or null when it can never be a game key (Meta, a Ctrl/Alt chord, no code). */
export function eventToken(e: KeyLike): string | null {
  if (!e.code || e.code.startsWith('Meta') || e.code.startsWith('OS')) return null;
  if (MODS[e.code]) return MODS[e.code];
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  return e.shiftKey ? `Shift+${e.code}` : e.code;
}

/** The action a key press triggers. A Shift chord with no binding of its own falls back to the plain key (holding Shift must
 *  not swallow 1/2/3). */
export function matchAction(b: Bindings, e: KeyLike): KeyAction | null {
  const t = eventToken(e);
  if (!t) return null;
  const find = (tok: string): KeyAction | null => {
    for (const [a] of KEY_ACTIONS) if (b[a].includes(tok)) return a;
    return null;
  };
  return find(t) ?? (t.startsWith('Shift+') ? find(t.slice(6)) : null);
}

export function sanitizeBindings(raw: unknown): Bindings {
  const r = migrate((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>);
  const out = {} as Bindings;
  const seen = new Set<string>();
  for (const [a] of KEY_ACTIONS) {
    const v = r[a];
    const list = Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string' && TOKEN.test(t)) : [...DEFAULT_BINDINGS[a]];
    out[a] = list.filter((t) => !seen.has(t) && (seen.add(t), true)).slice(0, SLOTS); // one key, one action
  }
  return out;
}

/** Put `token` in `action`'s slot (null clears it). A key already used elsewhere moves here; returns who lost it. */
export function rebind(b: Bindings, action: KeyAction, slot: number, token: string | null): { bindings: Bindings; moved: KeyAction | null } {
  const next = Object.fromEntries(KEY_ACTIONS.map(([a]) => [a, [...b[a]]])) as Bindings;
  let moved: KeyAction | null = null;
  for (const [a] of KEY_ACTIONS) {
    const i = token && a !== action ? next[a].indexOf(token) : -1;
    if (i >= 0) { next[a].splice(i, 1); moved = a; }
  }
  const list = next[action];
  const at = Math.max(0, Math.min(slot, SLOTS - 1));
  const cur = token ? list.indexOf(token) : -1;
  if (!token) list.splice(at, 1);
  else if (cur >= 0) { if (at < list.length) [list[cur], list[at]] = [list[at], list[cur]]; } // already this action's: swap slots
  else if (at < list.length) list[at] = token;
  else list.push(token);
  return { bindings: next, moved };
}

const NAMES: Readonly<Record<string, string>> = {
  Space: 'Space', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-',
  Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  Control: 'Ctrl', CapsLock: 'Caps', Backspace: 'Bksp', NumpadEnter: 'Num Enter',
};
/** "Space", "1", "Num 1", "S", "Shift", "Shift+Tab". */
export function keyLabel(token: string): string {
  const shift = token.startsWith('Shift+');
  const code = shift ? token.slice(6) : token;
  const name = NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
  return shift ? `Shift+${name}` : name;
}

export interface KeysHandle {
  bindings(): Bindings;
  /** Returns the action that lost the key, if any. */
  rebind(action: KeyAction, slot: number, token: string | null): KeyAction | null;
  reset(): void;
  subscribe(fn: (b: Bindings) => void): () => void;
  /** The next key press as a token (the game ignores it): null = cancelled (Esc), '' = clear the slot (Backspace/Delete). */
  capture(): Promise<string | null>;
  dispose(): void;
}

export interface KeysOptions {
  win?: Window;
  storage?: StorageLike | null;
  /** True while game keys must stay quiet. Default: a modal dialog (aria-modal) is showing. */
  blocked?: () => boolean;
}

const CAP = { capture: true }; // an object, not `true`: Node's EventTarget only matches the object form on removal
const isEl = (t: unknown): t is HTMLElement => typeof HTMLElement !== 'undefined' && t instanceof HTMLElement;
const isField = (t: EventTarget | null): boolean =>
  isEl(t) && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
const isButton = (t: EventTarget | null): boolean => isEl(t) && !!t.closest('button, a[href], [role="button"], [role="tab"]');

export function installKeys(actions: Partial<Record<KeyAction, () => void>>, opts: KeysOptions = {}): KeysHandle {
  const win = opts.win ?? window;
  const doc = win.document;
  const storage = opts.storage === undefined ? (() => { try { return win.localStorage; } catch { return null; } })() : opts.storage;
  const blocked = opts.blocked ?? (() => !!doc.querySelector('[aria-modal="true"]:not([hidden])'));
  let b = sanitizeBindings((() => { try { return JSON.parse(storage?.getItem(KEYS_STORAGE_KEY) ?? 'null'); } catch { return null; } })());
  const subs = new Set<(b: Bindings) => void>();
  let capturing: ((t: string | null) => void) | null = null;

  const save = (next: Bindings): void => {
    b = next;
    try { storage?.setItem(KEYS_STORAGE_KEY, JSON.stringify({ ...b, v: KEYS_V })); } catch { /* blocked storage: lasts this session */ }
    for (const fn of [...subs]) fn(b);
  };

  function onKey(e: KeyboardEvent): void {
    if (capturing) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const done = capturing;
      if (e.code === 'Escape') { capturing = null; done(null); return; }
      if (e.code === 'Backspace' || e.code === 'Delete') { capturing = null; done(''); return; }
      const t = eventToken(e);
      if (t) { capturing = null; done(t); }
      return;
    }
    if (e.defaultPrevented || e.repeat || isField(e.target) || blocked()) return;
    const a = matchAction(b, e);
    if (!a || !actions[a]) return;
    if (a === 'tap' && isButton(e.target)) return; // Enter on a keyboard-focused button keeps its native click (Space = Guard: never a click or a scroll)
    e.preventDefault();
    actions[a]!();
  }
  // A mouse click leaves the button focused (Chrome): drop that focus, so the next Enter taps instead of re-clicking it.
  function onPointerUp(e: PointerEvent): void {
    if (e.pointerType !== 'mouse' || blocked()) return;
    const el = doc.activeElement;
    if (isEl(el) && el !== doc.body && isButton(el)) el.blur();
  }
  win.addEventListener('keydown', onKey, CAP);
  win.addEventListener('pointerup', onPointerUp, CAP);
  return {
    bindings: () => b,
    rebind(action, slot, token) {
      const r = rebind(b, action, slot, token);
      save(r.bindings);
      return r.moved;
    },
    reset: () => save(sanitizeBindings(null)),
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    capture: () => new Promise((res) => { capturing?.(null); capturing = res; }),
    dispose() {
      capturing?.(null);
      capturing = null;
      win.removeEventListener('keydown', onKey, CAP);
      win.removeEventListener('pointerup', onPointerUp, CAP);
    },
  };
}
