/**
 * The Settings screen (v0.2): full-screen, game-style, eight categories (left rail on wide screens, tabs on phones), every
 * control persisted the moment it changes and applied live. CODE-SPLIT: the app loads this module (and its CSS) with
 * `import('../ui/settings-menu')` on the first open (PERF-BUDGET.md). It owns no game state: everything comes in through
 * SettingsMenuDeps (stores from src/app/gfx-store.ts, keys from src/app/keys.ts, and the ports below, wired at merge).
 * Contracts + consumer table: docs/design/2026-11-14-settings.md.
 */
import './settings-menu.css';
import {
  HZ120_MIN, MUSIC_STYLES, PRESET_BLURB, TIER_LABEL, UI_SCALE_MAX, UI_SCALE_MIN, autoTierOf, formatBig, valuesOf,
} from '../core/gfx';
import type { AudioPrefs, GfxPresetValues, MusicStyle, NumberFormat, PlayPrefs } from '../core/gfx';
import type { GfxStore, PrefStore } from '../app/gfx-store';
import { KEY_ACTIONS, SLOTS, keyLabel } from '../app/keys';
import type { KeyAction, KeysHandle } from '../app/keys';
import { readDevice } from '../app/gfx-bench';
import type { SaveCard } from './types';

// ---------- ports (interfaces the app fills at merge; stubs below keep the screen usable before that) ----------
/** Everything the Audio page shows. music/sfx/muted live in GameState.settings; master/ui/style/bgMute in the audio prefs
 *  store; silent in the platform prefs (Actions.silentMode). */
export interface AudioView extends AudioPrefs { music: number; sfx: number; muted: boolean; silent: boolean }
export interface AudioPort {
  get(): AudioView;
  /** commit = the slider was released (GameState fields write the save now). */
  set(p: Partial<AudioView>, commit: boolean): void;
  /** A short sound on the given bus at its current volume (the live slider preview). */
  blip(bus: 'master' | 'music' | 'sfx' | 'ui'): void;
  /** Play `ms` of a soundtrack style (slice-sound). Absent = not available yet: the Preview buttons are disabled. */
  previewStyle?: (style: MusicStyle, ms: number) => void;
  /** End a running preview now (the menu closed). */
  stopPreview?: () => void;
  /** navigator.audioSession exists (Safari 16.4+): "play in silent mode" works. */
  silentSupported(): boolean;
}
/** slice-chat's social client (getProfile / setDisplayName); signOut posts /__logout. */
export interface Profile { name: string | null; signedIn: boolean }
export interface AccountPort {
  getProfile(): Promise<Profile>;
  setDisplayName(name: string): Promise<{ ok: true } | { ok: false; error: string }>;
  signOut(): Promise<{ ok: boolean; note: string }>;
}
export interface DataPort {
  exportSave(): string;
  describeSave(code: string): SaveCard | { error: string };
  /** Any confirm has already happened (this screen asks). */
  importSave(code: string): { ok: true } | { ok: false; error: string };
  /** The Backups screen (ui/safety.ts). The menu closes first. */
  openBackups(): void;
  /** A new game; the replaced save is kept as the undo copy (app action, wired at merge). */
  resetProgress(): void;
}
export interface SettingsMenuDeps {
  gfx: GfxStore;
  play: PrefStore<PlayPrefs>;
  audio: AudioPort;
  /** installKeys()'s handle; null = no keyboard layer (the Controls page says so). */
  keys: KeysHandle | null;
  account: AccountPort;
  data: DataPort;
  /** The measured rAF rate (Hz): 120 fps is offered only above HZ120_MIN. */
  measuredHz(): number;
  /** Re-run Auto detection (gfx-bench autoDetect(store, window, true)). */
  redetect?: () => Promise<unknown>;
  /** The battle's live backing scale, when mounted. */
  renderScale?: () => number;
  /** "Skyreach v0.2" + build id. */
  build: string;
  /** Short number formatter the game uses (engine.formatNumber), for the number-format examples. */
  short?: (n: number) => string;
  onClose?: () => void;
}

export type Category = 'graphics' | 'audio' | 'gameplay' | 'controls' | 'access' | 'account' | 'data' | 'about';
export const CATEGORIES: readonly (readonly [Category, string, string])[] = [
  ['graphics', 'Graphics', 'M4 5h16v11H4zM9 20h6M12 16v4'],
  ['audio', 'Audio', 'M4 10v4h4l5 4V6L8 10zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11'],
  ['gameplay', 'Gameplay', 'M5 19 19 5M14 5h5v5M9 14l-4 4 1 1 4-4'],
  ['controls', 'Controls', 'M3 7h18v10H3zM6 10h1M9 10h1M12 10h1M15 10h1M18 10h1M7 14h10'],
  ['access', 'Accessibility', 'M12 4a1.6 1.6 0 1 0 0 .1M5 8l7 1.5L19 8M12 9.5V14l-3 6M12 14l3 6'],
  ['account', 'Account', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0'],
  ['data', 'Data', 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3'],
  ['about', 'About', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5'],
];
export interface SettingsMenu { el: HTMLElement; open(cat?: Category): void; close(): void; isOpen(): boolean; dispose(): void }

// ---------- tiny DOM kit ----------
type Kid = Node | string | null | false | undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'tid') e.setAttribute('data-testid', String(v));
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}
const on = <T extends EventTarget>(t: T, ev: string, fn: (e: Event) => void): T => { t.addEventListener(ev, fn); return t; };
const setText = (n: Node, s: string): void => { if (n.textContent !== s) n.textContent = s; };
function icon(d: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
const key = (v: string | number | boolean): string => (typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v));

interface Row { el: HTMLElement; sync(): void }
interface RowOpts { stack?: boolean; hint?: string | (() => string); disabled?: () => boolean }

function shell(id: string, label: string, control: HTMLElement, o: RowOpts): { el: HTMLElement; hint: HTMLElement; syncHint(): void } {
  const hint = el('span', { class: 'sm-hint', tid: `sm-hint-${id}` });
  const txt = el('div', { class: 'sm-txt' }, el('span', { class: 'sm-lab', id: `sm-l-${id}` }, label), hint);
  const row = el('div', { class: `sm-row${o.stack ? ' stack' : ''}` }, txt, control);
  const syncHint = (): void => {
    const h = typeof o.hint === 'function' ? o.hint() : o.hint ?? '';
    setText(hint, h);
    hint.hidden = !h;
  };
  return { el: row, hint, syncHint };
}

function seg<T extends string | number | boolean>(id: string, label: string, opts: readonly (readonly [T, string])[], read: () => T | null, write: (v: T) => void, o: RowOpts & { optDisabled?: (v: T) => boolean } = {}): Row {
  const btns = opts.map(([v, text]) =>
    on(el('button', { class: 'sm-seg-b', type: 'button', tid: `sm-opt-${id}-${key(v)}`, 'aria-pressed': 'false' }, text), 'click', () => write(v)));
  const group = el('div', { class: 'sm-seg', role: 'group', 'aria-labelledby': `sm-l-${id}`, tid: `sm-${id}`, 'data-sm-kind': 'seg' }, ...btns);
  if (opts.length > 3) group.classList.add(`n${opts.length}`);
  const s = shell(id, label, group, { stack: o.stack ?? opts.length > 3, ...o });
  return {
    el: s.el,
    sync() {
      const cur = read();
      opts.forEach(([v], i) => {
        btns[i].setAttribute('aria-pressed', String(v === cur));
        btns[i].disabled = !!o.disabled?.() || !!o.optDisabled?.(v);
      });
      s.syncHint();
    },
  };
}

function toggle(id: string, label: string, read: () => boolean, write: (v: boolean) => void, o: RowOpts = {}): Row {
  const b = on(el('button', { class: 'sm-tg', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': `sm-l-${id}`, tid: `sm-${id}`, 'data-sm-kind': 'toggle' },
    el('span', { class: 'sm-knob' })), 'click', () => write(!read()));
  const s = shell(id, label, b, o);
  return {
    el: s.el,
    sync() {
      b.setAttribute('aria-checked', String(read()));
      b.disabled = !!o.disabled?.();
      s.syncHint();
    },
  };
}

function slider(id: string, label: string, min: number, max: number, stepV: number, read: () => number, write: (v: number, commit: boolean) => void, fmt: (v: number) => string, o: RowOpts = {}): Row {
  const r = el('input', { class: 'sm-range', type: 'range', min: String(min), max: String(max), step: String(stepV), tid: `sm-${id}`, 'aria-labelledby': `sm-l-${id}`, 'data-sm-kind': 'range' });
  const val = el('output', { class: 'sm-val', tid: `sm-val-${id}` });
  const paint = (v: number): void => {
    r.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
    setText(val, fmt(v));
    r.setAttribute('aria-valuetext', fmt(v));
  };
  on(r, 'input', () => { paint(Number(r.value)); write(Number(r.value), false); });
  on(r, 'change', () => write(Number(r.value), true));
  const s = shell(id, label, el('div', { class: 'sm-slide' }, r, val), { stack: true, ...o });
  return {
    el: s.el,
    sync() {
      const v = read();
      if (document.activeElement !== r) r.value = String(v);
      paint(Number(r.value));
      r.disabled = !!o.disabled?.();
      s.syncHint();
    },
  };
}

function action(id: string, label: string, btnLabel: string, run: () => void, o: RowOpts & { danger?: boolean } = {}): Row {
  const b = on(el('button', { class: `sm-btn${o.danger ? ' danger' : ''}`, type: 'button', tid: `sm-${id}` }, btnLabel), 'click', run);
  const s = shell(id, label, b, o);
  return { el: s.el, sync() { b.disabled = !!o.disabled?.(); s.syncHint(); } };
}

const group = (title: string, ...rows: (Row | HTMLElement)[]): HTMLElement =>
  el('section', { class: 'sm-group' }, el('h3', {}, title), el('div', { class: 'sm-card' }, ...rows.map((r) => (r instanceof HTMLElement ? r : r.el))));

// ---------- the screen ----------
export function createSettingsMenu(d: SettingsMenuDeps): SettingsMenu {
  const g = d.gfx, P = d.play, A = d.audio;
  const R = () => g.get();
  const rows: Row[] = [];
  const add = <T extends Row>(r: T): T => { rows.push(r); return r; };
  const field = <K extends keyof GfxPresetValues>(k: K) => (v: GfxPresetValues[K]): void => g.setField(k, v);
  const SUF = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi'];
  const short = d.short ?? ((n: number) => { // the app passes engine.formatNumber; this is only the fallback
    const k = Math.min(SUF.length - 1, Math.max(0, Math.floor(Math.log10(Math.abs(n) || 1) / 3)));
    return k ? `${(n / 1000 ** k).toFixed(1)}${SUF[k]}` : String(Math.round(n));
  });
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const ONOFF_HINT = (s: string) => () => s;

  // ----- toast + confirm (inside the screen: the game's own toasts sit under it) -----
  const toastEl = el('div', { class: 'sm-toast', role: 'status', 'aria-live': 'polite', tid: 'sm-toast' });
  let toastT = 0;
  const toast = (msg: string, ms = 3200): void => {
    setText(toastEl, msg);
    toastEl.classList.add('show');
    clearTimeout(toastT);
    toastT = window.setTimeout(() => toastEl.classList.remove('show'), ms);
  };
  const dlg = el('div', { class: 'sm-dlg', hidden: true, role: 'alertdialog', 'aria-modal': 'true', tid: 'sm-confirm' });
  let dlgDone: ((ok: boolean) => void) | null = null;
  function ask(title: string, body: string, ok: string, o: { danger?: boolean; word?: string } = {}): Promise<boolean> {
    dlgDone?.(false);
    const input = o.word ? el('input', { class: 'sm-input', tid: 'sm-confirm-word', autocomplete: 'off', 'aria-label': `Type ${o.word} to confirm` }) : null;
    const yes = el('button', { class: `sm-btn${o.danger ? ' danger' : ' primary'}`, type: 'button', tid: 'sm-confirm-yes' }, ok);
    const no = el('button', { class: 'sm-btn', type: 'button', tid: 'sm-confirm-no' }, 'Cancel');
    if (input) { yes.disabled = true; on(input, 'input', () => { yes.disabled = input.value.trim().toUpperCase() !== o.word; }); }
    dlg.replaceChildren(el('div', { class: 'sm-dlg-box' }, el('h4', {}, title), el('p', {}, body), input, el('div', { class: 'sm-dlg-row' }, no, yes)));
    dlg.hidden = false;
    (input ?? no).focus();
    return new Promise((res) => {
      dlgDone = (v) => { dlg.hidden = true; dlgDone = null; res(v); };
      on(yes, 'click', () => dlgDone?.(true));
      on(no, 'click', () => dlgDone?.(false));
    });
  }

  // ----- GRAPHICS -----
  const autoLine = el('p', { class: 'sm-note', tid: 'sm-auto-line' });
  const redetect = on(el('button', { class: 'sm-link', type: 'button', tid: 'sm-redetect' }, 'Re-detect'), 'click', () => {
    if (!d.redetect) return;
    redetect.disabled = true;
    setText(autoLine, 'Measuring this device…');
    void d.redetect().finally(() => { redetect.disabled = false; syncAll(); });
  });
  if (!d.redetect) redetect.hidden = true;
  const preset = add(seg('preset', 'Quality preset',
    [['auto', 'Auto'], ['ultra', 'Ultra'], ['high', 'High'], ['balanced', 'Balanced'], ['battery', 'Battery'], ['custom', 'Custom']],
    () => R().preset, (v) => g.setPreset(v), { hint: () => PRESET_BLURB[R().preset] }));
  preset.el.append(el('div', { class: 'sm-auto' }, autoLine, redetect));
  const hz = (): number => Math.max(d.measuredHz(), g.auto()?.hz ?? 0);
  const HZ_HELP = 'On iPhone, 120 needs ProMotion and Safari’s flag: Settings › Apps › Safari › Advanced › Feature Flags › turn off “Prefer Page Rendering Updates near 60fps”.';
  const live = el('p', { class: 'sm-note sm-live', tid: 'sm-live' });
  const graphics = [
    group('Quality', preset),
    group('Display',
      add(seg('resolution', 'Render resolution', [['auto', 'Auto'], [3, 'Native'], [2, '2×'], [1.5, '1.5×'], [1, '1×']], () => R().resolution, field('resolution'),
        { hint: () => `Auto adapts to the frame time. Native = your screen’s ${Math.min(3, window.devicePixelRatio || 1)}× pixels${d.renderScale ? `; drawing at ${d.renderScale().toFixed(2)}× now` : ''}` })),
      add(seg('fps', 'Frame rate cap', [[30, '30'], [60, '60'], [120, '120']], () => R().frameCap, field('fps'),
        { stack: false, optDisabled: (v) => v === 120 && !(hz() > HZ120_MIN), hint: () => (hz() > HZ120_MIN ? `${Math.round(hz())} Hz display measured: 120 is available` : HZ_HELP) })),
    ),
    group('Effects',
      add(seg('particles', 'Particles', [['off', 'Off'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High'], ['ultra', 'Ultra']], () => R().particles, field('particles'),
        { hint: () => (R().particles === 'off' ? 'Hit sparks only' : '') })),
      add(seg('glow', 'Bloom & glow', [['off', 'Off'], ['low', 'Soft'], ['high', 'Bloom']], () => R().glow, field('glow'), { stack: false })),
      add(toggle('lighting', 'Dynamic lighting', () => R().lighting, field('lighting'), { hint: ONOFF_HINT('Cores and abilities light the crew') })),
      add(toggle('weather', 'Weather & ambience', () => R().weather, field('weather'))),
      add(toggle('parallax', 'Background parallax & motion', () => valuesOf(g.settings(), g.auto()).parallax, field('parallax'),
        { hint: () => (g.settings().hideBgMotion ? 'Held still by Accessibility › Hide background motion' : '') })),
      add(toggle('shadows', 'Shadows', () => R().shadows, field('shadows'))),
      add(toggle('grading', 'Colour grading', () => R().grading, field('grading'), { hint: ONOFF_HINT('A mood per sky band, plus a soft vignette') })),
      add(toggle('richFx', 'Ultra effects', () => R().richFx, field('richFx'), { hint: ONOFF_HINT('Extra weather layer and stronger bloom') })),
    ),
    group('Combat feel',
      add(seg('shake', 'Screen shake', [[0, 'Off'], [0.5, 'Low'], [1, 'Full']], () => { const s = g.settings().shake; return s === 0 ? 0 : s <= 0.6 ? 0.5 : 1; },
        (v) => g.patch({ shake: v }), { stack: false, disabled: () => R().reduceMotion, hint: () => (R().reduceMotion ? 'Off while Reduce motion is on' : '') })),
      add(toggle('hitStop', 'Hit-stop', () => g.settings().hitStop, (v) => g.patch({ hitStop: v }), { hint: ONOFF_HINT('A short freeze on crits and kills') })),
      add(seg('damageNumbers', 'Damage numbers', [['all', 'Full'], ['crits', 'Compact'], ['off', 'Off']], () => R().damageNumbers, (v) => g.patch({ damageNumbers: v }),
        { stack: false, hint: () => (R().damageNumbers === 'crits' ? 'Crits and gold only' : R().damageNumbers === 'off' ? 'Gold still shows' : '') })),
      add(toggle('critFlash', 'Crit flash', () => g.settings().critFlash, (v) => g.patch({ critFlash: v }), { disabled: () => R().reduceFlashing, hint: () => (R().reduceFlashing ? 'Off while Reduce flashing is on' : '') })),
    ),
    group('Performance',
      add(toggle('showFps', 'FPS counter', () => R().showFps, (v) => g.patch({ showFps: v }), { hint: ONOFF_HINT('One number, top-left') })),
      add(toggle('perfOverlay', 'Performance overlay', () => R().perfOverlay, (v) => g.patch({ perfOverlay: v }), { hint: ONOFF_HINT('FPS plus a frame-time graph') })),
      live,
      add(action('gfxReset', 'Graphics defaults', 'Reset', () => g.reset())),
    ),
    el('p', { class: 'sm-note' }, 'Changes apply instantly. Hold Peek to see the game behind this screen.'),
  ];
  function syncAuto(): void {
    const a = g.auto(), s = g.settings();
    const t = a ? TIER_LABEL[autoTierOf(a)] : null;
    const line = !a ? 'Auto has not measured this device yet.'
      : s.preset === 'auto' ? `Auto is running ${t}. ${a.stepDown ? `Stepped down ${a.stepDown} after slow play. ` : ''}Detected: ${a.why}.`
        : `Auto would pick ${t} here.`;
    setText(autoLine, line);
  }
  function syncLive(): void {
    const r = R(), h = d.measuredHz();
    setText(live, `Now: ${h ? `${Math.round(h)} fps` : 'measuring'} · ${r.tier ? TIER_LABEL[r.tier] : 'Custom'} · up to ${r.dprCap}× pixels${d.renderScale ? ` · drawing ${d.renderScale().toFixed(2)}×` : ''}`);
  }

  // ----- AUDIO -----
  const vol = (id: 'master' | 'music' | 'sfx' | 'ui', label: string): Row => {
    let last = 0;
    return add(slider(id, label, 0, 100, 5, () => Math.round(A.get()[id] * 100), (v, commit) => {
      A.set({ [id]: v / 100 }, commit);
      const now = performance.now();
      if (commit || now - last > 140) { last = now; A.blip(id); }
    }, (v) => (v ? `${v}%` : 'Off'), { disabled: () => A.get().muted && id !== 'ui' }));
  };
  const PREVIEW_MS = 10_000;
  let previewOff = 0;
  const styleBtns = MUSIC_STYLES.map(([id, name, blurb]) => {
    const pick = on(el('button', { class: 'sm-style', type: 'button', tid: `sm-opt-style-${id}`, 'aria-pressed': 'false' },
      el('b', {}, name), el('span', {}, blurb)), 'click', () => A.set({ style: id }, true));
    const prev = on(el('button', { class: 'sm-btn sm-prev', type: 'button', tid: `sm-preview-${id}`, 'aria-label': `Preview ${name} for 10 seconds` }, 'Preview'), 'click', () => {
      A.previewStyle?.(id, PREVIEW_MS);
      for (const s of styleBtns) s.prev.classList.toggle('playing', s.prev === prev);
      clearTimeout(previewOff);
      previewOff = window.setTimeout(() => prev.classList.remove('playing'), PREVIEW_MS);
    });
    return { id, pick, prev, wrap: el('div', { class: 'sm-style-row' }, pick, prev) };
  });
  const styles: Row = add({
    el: el('div', { class: 'sm-styles', role: 'group', 'aria-label': 'Soundtrack', tid: 'sm-style', 'data-sm-kind': 'seg' }, ...styleBtns.map((s) => s.wrap)),
    sync() {
      const cur = A.get().style;
      for (const s of styleBtns) {
        s.pick.setAttribute('aria-pressed', String(s.id === cur));
        s.prev.disabled = !A.previewStyle;
        s.prev.title = A.previewStyle ? '' : 'Preview arrives with the new soundtrack';
      }
    },
  });
  const audio = [
    group('Volume', vol('master', 'Master'), vol('music', 'Music'), vol('sfx', 'Effects'), vol('ui', 'Interface'),
      add(toggle('muted', 'Mute all', () => A.get().muted, (v) => A.set({ muted: v }, true)))),
    group('Soundtrack', styles),
    group('Device',
      add(toggle('silent', 'Play in silent mode', () => A.get().silent, (v) => A.set({ silent: v }, true),
        { hint: () => (A.silentSupported() ? 'On: sound plays even with the iPhone ring switch on silent' : 'Only iPhone Safari can do this') })),
      add(toggle('bgMute', 'Mute in background', () => A.get().bgMute, (v) => A.set({ bgMute: v }, true), { hint: ONOFF_HINT('Silence when you switch apps or lock the phone') })),
    ),
  ];

  // ----- GAMEPLAY -----
  const pp = <K extends keyof PlayPrefs>(k: K) => (v: PlayPrefs[K]): void => P.set({ [k]: v } as Partial<PlayPrefs>);
  const ex = (f: NumberFormat): string => formatBig(1.234e15, f, short);
  const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  const gameplay = [
    group('Numbers',
      add(seg('numberFormat', 'Number format', [['short', 'Short'], ['sci', 'Scientific'], ['eng', 'Engineering']], () => P.get().numberFormat, pp('numberFormat'),
        { stack: true, hint: () => `1.234 quadrillion shows as ${ex(P.get().numberFormat)}` })),
      add(seg('damageNumberSize', 'Damage number size', [['s', 'S'], ['m', 'M'], ['l', 'L']], () => P.get().damageNumberSize, pp('damageNumberSize'))),
    ),
    group('Actions',
      add(toggle('confirmBig', 'Confirm big actions', () => P.get().confirmBig, pp('confirmBig'), { hint: ONOFF_HINT('Ask before Reforge and other one-way choices') })),
      add(toggle('autoBuyDefault', 'Auto-buy starts on', () => P.get().autoBuyDefault, pp('autoBuyDefault'), { hint: ONOFF_HINT('After a Reforge and in a new run') })),
      add(toggle('focusDefault', 'Open in Battle Focus', () => P.get().focusDefault, pp('focusDefault'))),
      // BREAK (order 109)
      add(toggle('autoContinue', 'Auto-continue to the next floor', () => P.get().autoContinue, pp('autoContinue'),
        { hint: ONOFF_HINT('Skip the break after each floor (idle play)') })),
    ),
    group('Feedback',
      add(toggle('showCombo', 'Combo counter', () => P.get().showCombo, pp('showCombo'))),
      add(seg('tapFeedback', 'Tap feedback', [['full', 'Full'], ['subtle', 'Subtle'], ['off', 'Off']], () => P.get().tapFeedback, pp('tapFeedback'))),
      add(toggle('vibrate', 'Vibration', () => canVibrate && P.get().vibrate, pp('vibrate'),
        { disabled: () => !canVibrate, hint: () => (canVibrate ? '' : 'Not supported on iPhone web (no vibration API in Safari)') })),
    ),
    group('Guard',
      add(seg('guardCue', 'Guard timing cue', [['ring', 'Ring'], ['ring-sound', 'Ring + tick'], ['off', 'Off']], () => P.get().guardCue, pp('guardCue'), { stack: true })),
      add(seg('guardSide', 'Guard button side', [['left', 'Left'], ['right', 'Right']], () => P.get().guardSide, pp('guardSide'), { hint: ONOFF_HINT('Left suits left-handed play') })),
    ),
    group('Reset', add(action('playReset', 'Gameplay defaults', 'Reset', () => P.reset()))),
  ];

  // ----- CONTROLS -----
  const K = d.keys;
  let capturing: HTMLButtonElement | null = null;
  const chips: { a: KeyAction; i: number; b: HTMLButtonElement }[] = [];
  const keyRows = KEY_ACTIONS.map(([a, label]) => {
    const slots = Array.from({ length: SLOTS }, (_, i) => {
      const b = on(el('button', { class: 'sm-key', type: 'button', tid: `sm-key-${a}-${i}` }), 'click', () => void capture(a, i, b)) as HTMLButtonElement;
      chips.push({ a, i, b });
      return b;
    });
    return el('div', { class: 'sm-row sm-keyrow' }, el('div', { class: 'sm-txt' }, el('span', { class: 'sm-lab' }, label)), el('div', { class: 'sm-keys' }, ...slots));
  });
  async function capture(a: KeyAction, i: number, b: HTMLButtonElement): Promise<void> {
    if (!K || capturing) return;
    capturing = b;
    b.classList.add('wait');
    setText(b, 'Press a key…');
    const t = await K.capture();
    capturing = null;
    b.classList.remove('wait');
    if (t !== null) {
      const moved = K.rebind(a, i, t || null);
      if (moved) toast(`${keyLabel(t)} moved from ${KEY_ACTIONS.find(([x]) => x === moved)?.[1]} to ${KEY_ACTIONS.find(([x]) => x === a)?.[1]}`);
    }
    syncKeys();
    b.focus();
  }
  function syncKeys(): void {
    for (const c of chips) {
      if (c.b === capturing) continue;
      const t = K?.bindings()[c.a][c.i];
      setText(c.b, t ? keyLabel(t) : '—');
      c.b.classList.toggle('empty', !t);
      c.b.disabled = !K;
      c.b.setAttribute('aria-label', `${KEY_ACTIONS.find(([x]) => x === c.a)?.[1]}, key ${c.i + 1}: ${t ? keyLabel(t) : 'none'}. Press to change.`);
    }
  }
  const controls = [
    group('Mouse', el('p', { class: 'sm-note' }, 'Click anywhere in the fight to tap. Click an enemy to focus it.')),
    group('Keyboard', ...(K ? [] : [el('p', { class: 'sm-note' }, 'Keyboard controls start with the game.')]), ...keyRows,
      el('p', { class: 'sm-note' }, 'Click a key to change it, then press the new key. Backspace clears it, Esc cancels. Tab switches tabs while you play: clear it to move between buttons with Tab instead.'),
      add(action('keysReset', 'Default keys', 'Reset', () => { K?.reset(); syncKeys(); }, { disabled: () => !K }))),
  ];

  // ----- ACCESSIBILITY -----
  const RARITY: readonly (readonly [string, string, string])[] = [
    ['common', 'Common', '●'], ['rare', 'Rare', '◆'], ['epic', 'Epic', '▲'], ['legend', 'Legendary', '★'], ['celestial', 'Celestial', '✦'],
  ];
  const cbPreview = el('div', { class: 'sm-cb', 'aria-label': 'Colour preview', tid: 'sm-cb-preview' },
    el('div', { class: 'sm-chips' }, ...RARITY.map(([k, n, ic]) => el('span', { class: `sm-rar r-${k}` }, el('i', { 'aria-hidden': 'true' }, ic), n))),
    el('div', { class: 'sm-hpdemo' }, el('span', { class: 'sm-hpbar hp-ok' }, el('i', {})), el('b', {}, '♥ HP 82%'),
      el('span', { class: 'sm-hpbar hp-low' }, el('i', {})), el('b', {}, '⚠ HP 18%')));
  const access = [
    group('Text and size',
      add(seg('textSize', 'Text size', [['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']], () => R().textSize, (v) => g.patch({ textSize: v }), { stack: false })),
      add(slider('uiScale', 'Interface size', UI_SCALE_MIN * 100, UI_SCALE_MAX * 100, 5, () => Math.round(g.settings().uiScale * 100), (v) => g.patch({ uiScale: v / 100 }), (v) => `${v}%`)),
    ),
    group('Colour',
      add(toggle('highContrast', 'High contrast', () => R().highContrast, (v) => g.patch({ highContrast: v }))),
      add(toggle('colorBlind', 'Colour-blind safe', () => R().colorBlind, (v) => g.patch({ colorBlind: v }), { hint: ONOFF_HINT('Rarity and HP use safe colours; every state also has a shape and a label') })),
      cbPreview,
    ),
    group('Motion and flashing',
      add(seg('reduceMotion', 'Reduce motion', [['sys', 'System'], ['on', 'On'], ['off', 'Off']], () => { const v = g.settings().reduceMotion; return v === null ? 'sys' : v ? 'on' : 'off'; },
        (v) => g.patch({ reduceMotion: v === 'sys' ? null : v === 'on' }), { stack: false, hint: () => `No shake, slow-mo or hit-stop; pops become fades${g.settings().reduceMotion === null ? ` (system: ${R().reduceMotion ? 'on' : 'off'})` : ''}` })),
      add(toggle('hideBgMotion', 'Hide background motion', () => g.settings().hideBgMotion, (v) => g.patch({ hideBgMotion: v }), { hint: ONOFF_HINT('The sky holds still; the fight still moves') })),
      add(toggle('reduceFlashing', 'Reduce flashing', () => R().reduceFlashing, (v) => g.patch({ reduceFlashing: v }), { hint: ONOFF_HINT('No crit, impact or lightning flashes') })),
    ),
  ];

  // ----- ACCOUNT -----
  const nameIn = el('input', { class: 'sm-input', tid: 'sm-name', maxlength: '20', autocomplete: 'nickname', 'aria-label': 'Display name', spellcheck: 'false' });
  const nameMsg = el('span', { class: 'sm-hint', tid: 'sm-name-msg', 'aria-live': 'polite' });
  const nameSave = on(el('button', { class: 'sm-btn primary', type: 'button', tid: 'sm-name-save' }, 'Save'), 'click', async () => {
    const v = nameIn.value.trim();
    if (v.length < 2) { setText(nameMsg, 'Use 2 to 20 characters.'); return; }
    nameSave.disabled = true;
    const r = await d.account.setDisplayName(v).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : 'Could not save' }));
    nameSave.disabled = false;
    setText(nameMsg, r.ok ? 'Saved.' : r.error);
  });
  on(nameIn, 'keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') nameSave.click(); });
  const signOut = add(action('signOut', 'Sign out of this device', 'Sign out', async () => {
    if (!(await ask('Sign out?', 'Your progress stays on this device and in the cloud save. Log in again with your username and password.', 'Sign out', { danger: true }))) return;
    const r = await d.account.signOut().catch(() => ({ ok: false, note: 'Could not reach the server.' }));
    toast(r.note, 5000);
  }, { danger: true }));
  const info = el('dl', { class: 'sm-info', tid: 'sm-device' });
  let devInfo: ReturnType<typeof readDevice> | null = null; // the renderer probe makes a WebGL context: once per screen
  function syncInfo(): void {
    const dev = (devInfo ??= readDevice());
    const a = g.auto();
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const pairs: [string, string][] = [
      ['Device', `${dev.kind} · ${dev.short}×${dev.long} @${dev.dpr}×`],
      ['Graphics', dev.renderer ?? 'no WebGL'],
      ['Display', d.measuredHz() ? `${Math.round(d.measuredHz())} Hz measured` : 'measuring'],
      ['Auto', a ? `${TIER_LABEL[autoTierOf(a)]}${a.benchMs >= 0 ? ` · bench ${a.benchMs} ms` : ''}` : 'not measured'],
      ['Mode', standalone ? 'Home Screen app' : 'Browser tab'],
      ['Build', d.build],
    ];
    info.replaceChildren(...pairs.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
  }
  const account = [
    group('Profile', el('div', { class: 'sm-row stack' }, el('div', { class: 'sm-txt' }, el('span', { class: 'sm-lab' }, 'Display name'), nameMsg),
      el('div', { class: 'sm-inline' }, nameIn, nameSave)), signOut),
    group('This device', info),
  ];

  // ----- DATA -----
  const code = el('textarea', { class: 'sm-code', tid: 'sm-code', rows: '3', spellcheck: 'false', 'aria-label': 'Save code', placeholder: 'Paste a save code here to import it' });
  const data = [
    group('Save code',
      code,
      el('div', { class: 'sm-inline' },
        on(el('button', { class: 'sm-btn', type: 'button', tid: 'sm-export' }, 'Copy my save'), 'click', async () => {
          code.value = d.data.exportSave();
          try { await navigator.clipboard.writeText(code.value); toast('Save code copied.'); } catch { code.select(); toast('Select and copy the code above.'); }
        }),
        on(el('button', { class: 'sm-btn', type: 'button', tid: 'sm-import' }, 'Import'), 'click', async () => {
          const c = code.value.trim();
          const card = d.data.describeSave(c);
          if (!c) { toast('Paste a save code first.'); return; }
          if ('error' in card) { toast(card.error); return; }
          if (!(await ask('Replace your progress?', `This save: floor ${card.floor}, best ${card.best}. Your current save is kept as the undo copy in Backups.`, 'Import', { danger: true }))) return;
          const r = d.data.importSave(c);
          toast(r.ok ? 'Save imported.' : r.error, 5000);
        }))),
    group('Backups', add(action('backups', 'Every copy this device can reach', 'Open Backups', () => { close(); d.data.openBackups(); }))),
    group('Danger zone',
      add(action('resetAll', 'Every setting back to default', 'Reset settings', async () => {
        if (!(await ask('Reset every setting?', 'Graphics, audio, gameplay and keys go back to their defaults. Your progress is not touched.', 'Reset'))) return;
        g.reset(); P.reset(); K?.reset();
        toast('Settings reset.');
      })),
      add(action('resetProgress', 'Start over from floor 1', 'Reset progress', async () => {
        if (!(await ask('Reset all progress?', 'Floors, gold, crew, Reforges and the dragon go back to the start.', 'Continue', { danger: true }))) return;
        if (!(await ask('Are you sure?', 'This cannot be undone from here (the old save stays in Backups as the undo copy). Type RESET to confirm.', 'Reset progress', { danger: true, word: 'RESET' }))) return;
        d.data.resetProgress();
        toast('Progress reset.', 5000);
      }, { danger: true }))),
  ];

  // ----- ABOUT -----
  const licences = el('ul', { class: 'sm-lic', tid: 'sm-licences' }, el('li', {}, 'Loading…'));
  let licLoaded = false;
  async function loadLicences(): Promise<void> {
    if (licLoaded) return;
    licLoaded = true;
    const lines: string[] = ['Phaser 4 game engine — MIT', 'Fonts: your device’s system fonts (none bundled)'];
    try {
      // The asset pipeline's own log (docs/assets/license-log.json): one line per model set, with the files it made.
      const mods = import.meta.glob('../../../docs/assets/license-log.json', { import: 'default' });
      const load = Object.values(mods)[0];
      const log = load ? ((await load()) as unknown) : [];
      const by = new Map<string, { lic: string; n: number }>();
      for (const e of Array.isArray(log) ? log : []) {
        const r = e as { model?: unknown; modelLicense?: unknown; file?: unknown };
        if (typeof r.model !== 'string' || typeof r.modelLicense !== 'string') continue;
        const kind = typeof r.file === 'string' && r.file.startsWith('music') ? 'Music' : 'Art';
        const k = `${kind}: ${r.model}`;
        const cur = by.get(k) ?? { lic: r.modelLicense, n: 0 };
        cur.n++;
        by.set(k, cur);
      }
      for (const [k, v] of by) lines.push(`${k} — ${v.lic} (${v.n} file${v.n === 1 ? '' : 's'})`);
    } catch { lines.push('The asset licence log could not be loaded.'); }
    licences.replaceChildren(...lines.map((l) => el('li', {}, l)));
  }
  const about = [
    group('Skyreach', el('p', { class: 'sm-about' }, el('b', { tid: 'sm-version' }, d.build)),
      el('p', { class: 'sm-note' }, 'An original game made by Hunter and the Skyreach crew. Every image and track was made for this game with open models on our own machine; nothing is taken from other games.')),
    group('Open licences', licences),
  ];

  // ----- frame: header, nav, panes -----
  const pages: Record<Category, HTMLElement[]> = { graphics, audio, gameplay, controls, access, account, data, about };
  const tabs = new Map<Category, HTMLButtonElement>();
  const panes = new Map<Category, HTMLElement>();
  for (const [c, label, path] of CATEGORIES) {
    const t = on(el('button', { class: 'sm-tab', type: 'button', role: 'tab', id: `sm-tab-${c}`, 'aria-controls': `sm-pane-${c}`, 'aria-selected': 'false', tabindex: '-1', tid: `sm-nav-${c}` },
      icon(path), el('span', {}, label)), 'click', () => show(c)) as HTMLButtonElement;
    tabs.set(c, t);
    panes.set(c, el('section', { class: 'sm-page', role: 'tabpanel', id: `sm-pane-${c}`, 'aria-labelledby': `sm-tab-${c}`, tid: `sm-page-${c}`, hidden: true },
      el('h2', { class: 'sm-page-h' }, label), ...pages[c]));
  }
  const nav = el('nav', { class: 'sm-nav', role: 'tablist', 'aria-label': 'Settings categories', 'aria-orientation': 'vertical' }, ...tabs.values());
  const navEnd = (): void => { nav.classList.toggle('end', nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2); };
  on(nav, 'scroll', navEnd);
  const pane = el('div', { class: 'sm-pane', tid: 'sm-pane' }, ...panes.values());
  const closeBtn = on(el('button', { class: 'sm-x', type: 'button', 'aria-label': 'Close settings', tid: 'sm-close' }, icon('M6 6l12 12M18 6 6 18')), 'click', () => close());
  const peek = el('button', { class: 'sm-peek', type: 'button', tid: 'sm-peek', 'aria-label': 'Hold to peek at the game' }, icon('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'), el('span', {}, 'Peek'));
  const box = el('div', { class: 'sm-shell' },
    el('header', { class: 'sm-head' }, el('h1', { id: 'sm-title' }, 'Settings'), peek, closeBtn), nav, pane);
  const root = el('div', { class: 'sm-root', tid: 'sm-root', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sm-title', hidden: true }, box, dlg, toastEl);
  const peekOn = (): void => root.classList.add('peeking');
  const peekOff = (): void => root.classList.remove('peeking');
  on(peek, 'pointerdown', (e) => { (e as PointerEvent).preventDefault(); peekOn(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) on(peek, ev, peekOff);
  on(peek, 'keydown', (e) => { const k = (e as KeyboardEvent).key; if (k === ' ' || k === 'Enter') { e.preventDefault(); peekOn(); } });
  on(peek, 'keyup', peekOff);
  on(peek, 'blur', peekOff);

  let cur: Category = 'graphics';
  function show(c: Category, focusTab = false): void {
    cur = c;
    for (const [k, t] of tabs) {
      const sel = k === c;
      t.setAttribute('aria-selected', String(sel));
      t.tabIndex = sel ? 0 : -1;
      panes.get(k)!.hidden = !sel;
    }
    pane.scrollTop = 0;
    const t = tabs.get(c)!;
    if (focusTab) t.focus({ preventScroll: true });
    t.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    navEnd();
    if (c === 'about') void loadLicences();
    if (c === 'account') { syncInfo(); void d.account.getProfile().then((p) => { if (document.activeElement !== nameIn) nameIn.value = p.name ?? ''; setText(nameMsg, p.signedIn ? 'You can change your name once.' : 'Not signed in: the name is used for chat and the leaderboard.'); }).catch(() => undefined); }
    try { localStorage.setItem('skyreach.settings.tab', c); } catch { /* a convenience only */ }
  }
  on(nav, 'keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    const order = CATEGORIES.map(([c]) => c);
    const i = order.indexOf(cur);
    const next = k === 'ArrowDown' || k === 'ArrowRight' ? order[(i + 1) % order.length]
      : k === 'ArrowUp' || k === 'ArrowLeft' ? order[(i + order.length - 1) % order.length]
        : k === 'Home' ? order[0] : k === 'End' ? order[order.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    show(next, true);
  });
  // Esc closes (the confirm first); Tab stays inside the screen.
  on(root, 'keydown', (e) => {
    const ev = e as KeyboardEvent;
    if (ev.key === 'Escape') { ev.preventDefault(); if (dlgDone) dlgDone(false); else close(); return; }
    if (ev.key !== 'Tab') return;
    const scope = dlgDone ? dlg : box;
    const f = [...scope.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex="0"]')].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  });

  function syncAll(): void {
    for (const r of rows) r.sync();
    syncAuto();
    syncLive();
    syncKeys();
  }
  const unsubs: (() => void)[] = [];
  let poll = 0;
  let opener: Element | null = null;
  function open(c?: Category): void {
    if (!root.isConnected) document.body.append(root);
    opener = document.activeElement;
    let start = c;
    if (!start) { try { start = (localStorage.getItem('skyreach.settings.tab') as Category | null) ?? undefined; } catch { /* default */ } }
    syncAll();
    root.hidden = false;
    show(start && tabs.has(start) ? start : 'graphics', true);
    if (!unsubs.length) unsubs.push(g.subscribe(syncAll), P.subscribe(syncAll), ...(K ? [K.subscribe(syncKeys)] : []));
    clearInterval(poll);
    poll = window.setInterval(() => { syncLive(); for (const r of rows) r.sync(); }, 1000); // the measured Hz and live scale move
  }
  function close(): void {
    if (root.hidden) return;
    dlgDone?.(false);
    root.hidden = true;
    peekOff();
    clearInterval(poll);
    A.stopPreview?.(); // a soundtrack preview ends with the menu
    for (const b of styleBtns) b.prev.classList.remove('playing');
    while (unsubs.length) unsubs.pop()!();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    d.onClose?.();
  }
  const menu: SettingsMenu = {
    el: root, open, close, isOpen: () => !root.hidden,
    dispose() { close(); root.remove(); },
  };
  if (new URLSearchParams(location.search).get('test') === '1') {
    (window as unknown as { __skySettings?: unknown }).__skySettings = {
      snapshot: () => JSON.parse(JSON.stringify({ gfx: g.settings(), auto: g.auto(), play: P.get(), audio: A.get(), keys: K?.bindings() ?? null })) as unknown,
      open, close, isOpen: menu.isOpen,
    };
  }
  return menu;
}

/** Test-only entry until the gear button is wired: `?settings=1` (optionally `&cat=<category>`) opens the screen at boot. */
export function maybeOpenFromUrl(d: SettingsMenuDeps, loc: Location = location): SettingsMenu | null {
  const q = new URLSearchParams(loc.search);
  if (q.get('settings') !== '1') return null;
  const m = createSettingsMenu(d);
  const c = q.get('cat') as Category | null;
  m.open(c && CATEGORIES.some(([x]) => x === c) ? c : 'graphics');
  return m;
}

// ---------- adapters the app uses at merge (and the stubs the screen falls back to before then) ----------
/** The Audio page over the game's three homes for sound: GameState.settings (music/sfx/muted, via Actions.setSettings), the
 *  audio prefs store (master/ui/style/bgMute) and the silent-mode pref. `engine` = slice-sound's mixer when merged. */
export function createAudioPort(o: {
  game: { get(): { music: number; sfx: number; muted: boolean }; set(p: Partial<{ music: number; sfx: number; muted: boolean }>, commit: boolean): void };
  prefs: PrefStore<AudioPrefs>;
  silent: { get(): boolean; set(on: boolean): void };
  engine?: { previewStyle?(style: MusicStyle, ms: number): void; stopPreview?(): void; blip?(bus: 'master' | 'music' | 'sfx' | 'ui'): void };
}): AudioPort {
  let ctx: AudioContext | null = null;
  const view = (): AudioView => ({ ...o.prefs.get(), ...o.game.get(), silent: o.silent.get() });
  function blip(bus: 'master' | 'music' | 'sfx' | 'ui'): void {
    if (o.engine?.blip) { o.engine.blip(bus); return; }
    const v = view();
    const level = v.muted && bus !== 'ui' ? 0 : v.master * (bus === 'master' ? 1 : v[bus]);
    if (!(level > 0)) return;
    try {
      ctx ??= new AudioContext();
      void ctx.resume();
      const t = ctx.currentTime, osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = bus === 'sfx' ? 'square' : bus === 'ui' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(bus === 'sfx' ? 196 : bus === 'ui' ? 1046 : bus === 'music' ? 523 : 659, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18 * level, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + (bus === 'ui' ? 0.06 : 0.16));
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    } catch { /* no Web Audio: the slider still works */ }
  }
  return {
    get: view,
    set(p, commit) {
      const { music, sfx, muted, silent, ...prefs } = p;
      const game = Object.fromEntries(Object.entries({ music, sfx, muted }).filter(([, v]) => v !== undefined));
      if (Object.keys(game).length) o.game.set(game, commit);
      if (silent !== undefined) o.silent.set(silent);
      if (Object.keys(prefs).length) o.prefs.set(prefs);
    },
    blip,
    previewStyle: o.engine?.previewStyle ? (s, ms) => o.engine!.previewStyle!(s, ms) : undefined,
    stopPreview: o.engine?.stopPreview,
    silentSupported: () => 'audioSession' in navigator,
  };
}

/** POST /__logout (the host clears its login cookie), then back to the login page. A server without it answers 404: say so, change nothing. */
export async function logoutViaServer(): Promise<{ ok: boolean; note: string }> {
  try {
    const r = await fetch('/__logout', { method: 'POST', credentials: 'same-origin' });
    if (r.status === 404) return { ok: false, note: 'This server has no sign-out; nothing changed.' };
    if (r.ok) location.replace('/'); // the host answers / with its login page now
    return r.ok ? { ok: true, note: 'Signed out.' } : { ok: false, note: `Sign-out failed (${r.status}).` };
  } catch { return { ok: false, note: 'Could not reach the server.' }; }
}

const NAME_ERR: Record<string, string> = { taken: 'That name is taken.', rename_used: 'You already used your one name change.', short: 'Use 2 to 16 characters.', long: 'Use 2 to 16 characters.', chars: 'Use letters, numbers, spaces, - and _ only.' };
/** The host's profile route (GET / POST /__profile; one name change per account). A host without it (dev, offline): the name lives on this device only. */
export function localAccount(storage: Storage | null): AccountPort {
  const K = 'skyreach.profile.local';
  const local = (): string | null => { try { return storage?.getItem(K) ?? null; } catch { return null; } };
  return {
    async getProfile() {
      try {
        const r = await fetch('/__profile', { credentials: 'same-origin' });
        const j = r.ok ? ((await r.json()) as { displayName?: unknown }) : null;
        if (typeof j?.displayName === 'string') return { name: j.displayName, signedIn: true };
      } catch { /* no host: this device's name */ }
      return { name: local(), signedIn: false };
    },
    async setDisplayName(name) {
      if (/[\u0000-\u001f\u007f‪-‮⁦-⁩]/.test(name)) return { ok: false, error: 'That name has characters we cannot show.' };
      try {
        const r = await fetch('/__profile', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayName: name }) });
        const j = (await r.json().catch(() => null)) as { displayName?: unknown; error?: unknown } | null;
        if (r.ok && typeof j?.displayName === 'string') return { ok: true };
        if (typeof j?.error === 'string') return { ok: false, error: NAME_ERR[j.error] ?? `Could not save (${j.error}).` };
        if (r.status === 429) return { ok: false, error: 'Too many changes; try again later.' };
      } catch { /* no host: keep it on this device */ }
      try { storage?.setItem(K, name); return { ok: true }; } catch { return { ok: false, error: 'This browser blocked saving it.' }; }
    },
    signOut: logoutViaServer,
  };
}
