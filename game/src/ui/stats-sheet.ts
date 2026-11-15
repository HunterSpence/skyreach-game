/**
 * The stat sheet (STATS slice, Hunter order 87): Hero / Ally 1 / Ally 2 / Pet with a portrait, the six attributes and the combat
 * stats, each as BASE (white) + BONUS (green); tap a stat for where its bonus comes from. The hero spends attribute points here
 * (+ buttons, hold to repeat) and resets them (first reset free, then gold).
 *
 * Every number comes from engine.sheet(): this file only draws. The sheet is computed when the screen opens, when a unit is picked
 * and after an action (never per frame); updates patch text in place so a held + button never loses its pointer.
 *
 * Mount (INT-UI): `openStatsSheet(host)` from the Hero tab's "Stats" button; `v.attrPoints` is the badge count.
 */
import './stats-sheet.css';
import { engine } from '../core/index';
import type { GameEvent, GameState } from '../core/api';
import { attrFree, newAttrs } from '../core/attributes';
import type { AttrId } from '../core/attributes';
import { SHEET_UNITS } from '../core/statsheet';
import type { SheetAttr, SheetFmt, SheetRow, SheetUnit, StatSheet } from '../core/statsheet';
import { h, replay, setShown, setText } from './dom';
import { portraitEl } from './identity';
import { portraitEl as facePortrait } from './roster/art';

export interface StatsHost {
  /** The live state (read only here). */
  state(): GameState;
  /** Runs an engine action the way the app does (events to the battle/UI, save, re-render) and returns its events. */
  act(run: (s: GameState) => GameEvent[]): readonly GameEvent[];
  /** engine.formatNumber by default. */
  fmt?(x: number): string;
  /** The player's identity portrait id (null: the class portrait). */
  portrait?(): string | null;
  /** Called after the sheet closes. */
  onClose?(): void;
}
export interface StatsHandle { el: HTMLElement; show(unit: SheetUnit): void; update(): void; close(): void }

export const STATS_TID = {
  root: 'stats-sheet', close: 'stats-close', tab: (u: SheetUnit) => `stats-unit-${u}`, portrait: 'stats-portrait', name: 'stats-name', points: 'stats-points',
  reset: 'stats-reset', attr: (a: AttrId) => `stats-attr-${a}`, plus: (a: AttrId) => `stats-plus-${a}`, row: (id: string) => `stats-row-${id}`,
  bonus: (id: string) => `stats-bonus-${id}`, breakdown: (id: string) => `stats-breakdown-${id}`, empty: 'stats-empty',
} as const;
const TAB_LABEL: Record<SheetUnit, string> = { hero: 'Hero', ally1: 'Ally 1', ally2: 'Ally 2', pet: 'Pet' };
const BASE_LABEL: Record<SheetUnit, string> = { hero: 'Base (climb level and class)', ally1: 'Base (level, rank and role)', ally2: 'Base (level, rank and role)', pet: 'Base (level)' };

// ---------- number formats ----------
const dec = (x: number): number => (Math.abs(x) < 10 ? 1 : 0);
function fmtVal(x: number, f: SheetFmt, num: (x: number) => string): string {
  switch (f) {
    case 'num': return num(x);
    case 'pct': return `${(x * 100).toFixed(dec(x * 100))}%`;
    case 'sec': return `${x.toFixed(x < 10 ? 2 : 1)} s`;
    case 'mult': return `x${x.toFixed(2)}`;
    case 'rate': return `${x.toFixed(2)}/s`;
  }
}
const sign = (x: number): string => (x < 0 ? '−' : '+');
/** The green part: +X% of base for a relative row, +X in the row's units for a flat one. '' when there is none. */
function fmtBonus(r: Pick<SheetRow, 'kind' | 'fmt'>, d: number, num: (x: number) => string): string {
  if (!(Math.abs(d) > 1e-9)) return '';
  if (r.kind === 'rel') { const p = Math.abs(d * 100); return `${sign(d)}${p.toFixed(p < 10 ? 1 : 0)}%`; }
  const a = Math.abs(d);
  switch (r.fmt) {
    case 'pct': return `${sign(d)}${(a * 100).toFixed(a * 100 < 10 ? 1 : 0)}%`;
    case 'sec': return `${sign(d)}${a.toFixed(2)} s`;
    case 'mult': return `${sign(d)}${a.toFixed(2)}`;
    case 'rate': return `${sign(d)}${a.toFixed(2)}/s`;
    default: return `${sign(d)}${num(a)}`;
  }
}
const good = (r: SheetRow, d: number): boolean => (r.lowerIsBetter ? d < 0 : d > 0);

// ---------- portraits: the art when it exists, the class / role art underneath, never a blank box ----------
function portrait(sh: StatSheet, size: number, host: StatsHost): HTMLElement {
  const wrap = h('span', { class: 'ss-port', tid: STATS_TID.portrait, 'data-kind': sh.portrait.kind, 'data-ref': sh.portrait.ref, role: 'img', 'aria-label': sh.name });
  wrap.style.setProperty('--pc', sh.portrait.color);
  wrap.style.setProperty('--sz', `${size}px`);
  if (sh.portrait.kind === 'class') {
    wrap.append(portraitEl(host.portrait?.() ?? null, { classId: sh.portrait.ref, size, label: sh.role, cls: 'ss-idp' }));
    return wrap;
  }
  if (sh.available || sh.egg) { // an ally / pet (or the pet's egg, D23): paintPortrait (portrait icon, else a head crop, else the glyph on its colour)
    wrap.append(facePortrait(sh.portrait.kind, sh.portrait.ref, { tier: sh.portrait.tier, egg: !sh.available && sh.egg !== undefined }));
    return wrap;
  }
  const fallback = h('span', { class: 'ss-fallback' }); // an empty slot: the plus
  fallback.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  wrap.append(fallback);
  return wrap;
}

// ---------- hold to repeat ----------
function holdRepeat(btn: HTMLElement, fire: () => boolean): void {
  let timer = 0, n = 0;
  const stop = () => { window.clearTimeout(timer); timer = 0; btn.classList.remove('is-held'); };
  const step = () => { if (!fire()) return stop(); n++; timer = window.setTimeout(step, Math.max(45, 160 - n * 12)); };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    btn.setPointerCapture?.(e.pointerId);
    btn.classList.add('is-held');
    n = 0;
    if (fire()) timer = window.setTimeout(step, 380);
    else stop();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) btn.addEventListener(ev, stop);
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } });
}

// ---------- the screen ----------
export function openStatsSheet(host: StatsHost, opts: { unit?: SheetUnit; root?: HTMLElement } = {}): StatsHandle {
  const num = (x: number) => (host.fmt ? host.fmt(x) : engine.formatNumber(x));
  let unit: SheetUnit = opts.unit ?? 'hero';
  let sh = engine.sheet(host.state(), unit);
  let open: string | null = null;
  let armReset = 0;

  const closeBtn = h('button', { class: 'ss-x', tid: STATS_TID.close, 'aria-label': 'Close stats' });
  closeBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const badge = h('span', { class: 'ss-badge', tid: 'stats-badge' });
  const head = h('header', { class: 'ss-head' }, closeBtn, h('h2', { class: 'ss-title' }, 'Stats'), badge);
  const tabs = h('nav', { class: 'ss-tabs', role: 'tablist', 'aria-label': 'Unit' });
  const tabEls = new Map<SheetUnit, { el: HTMLButtonElement; port: HTMLElement; lv: HTMLElement; dot: HTMLElement }>();
  const body = h('div', { class: 'ss-body' });
  const panel = h('section', { class: 'ss-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Stats' }, head, tabs, body);
  const root = h('div', { class: 'ss-root', tid: STATS_TID.root }, h('div', { class: 'ss-scrim' }), panel);

  // tabs: a mini portrait, the label and the level of each unit
  function buildTabs(): void {
    tabs.textContent = '';
    tabEls.clear();
    const s = host.state();
    for (const u of SHEET_UNITS) {
      const t = engine.sheet(s, u);
      const lv = h('span', { class: 'ss-tab-lv' });
      const dot = h('span', { class: 'ss-dot', 'aria-hidden': 'true' });
      const port = h('span', { class: 'ss-tab-port' }, portrait(t, 34, host));
      const el = h('button', { class: 'ss-tab', role: 'tab', tid: STATS_TID.tab(u), 'aria-selected': String(u === unit), 'data-empty': t.available || t.egg ? null : 'true', onClick: () => show(u) },
        port, h('span', { class: 'ss-tab-text' }, h('span', { class: 'ss-tab-label' }, TAB_LABEL[u]), lv), dot) as HTMLButtonElement;
      setText(lv, t.available ? `Lv ${t.level}` : t.egg ? 'Egg' : 'Empty');
      tabs.append(el);
      tabEls.set(u, { el, port, lv, dot });
    }
  }

  // per-unit refs, rebuilt when the unit changes, patched on update
  let attrRefs = new Map<AttrId, { el: HTMLElement; base: HTMLElement; bonus: HTMLElement; eff: HTMLElement; plus: HTMLButtonElement | null }>();
  let rowRefs = new Map<string, { el: HTMLElement; btn: HTMLButtonElement; base: HTMLElement; bonus: HTMLElement; total: HTMLElement; bd: HTMLElement }>();
  let pointsEl: HTMLElement | null = null, resetBtn: HTMLButtonElement | null = null, nameEl: HTMLElement | null = null, subEl: HTMLElement | null = null, lvEl: HTMLElement | null = null;

  function act(run: (s: GameState) => GameEvent[]): boolean {
    const ev = host.act(run);
    update();
    return ev.length > 0;
  }
  function alloc(a: AttrId): boolean {
    if (!sh.points || sh.points.free <= 0) return false;
    const ok = act((s) => engine.allocAttr(s, a, 1));
    const r = attrRefs.get(a);
    if (ok && r) replay(r.el, 'is-pop');
    return ok && (sh.points?.free ?? 0) > 0;
  }

  function attrRow(a: SheetAttr, hero: boolean): HTMLElement {
    const base = h('span', { class: 'ss-v-base' }), bonus = h('span', { class: 'ss-v-bonus' }), eff = h('span', { class: 'ss-attr-eff' });
    const plus = hero ? h('button', { class: 'ss-plus', tid: STATS_TID.plus(a.id), 'aria-label': `Add a point to ${a.name}` }) as HTMLButtonElement : null;
    if (plus) { plus.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'; holdRepeat(plus, () => alloc(a.id)); }
    const el = h('div', { class: 'ss-attr', tid: STATS_TID.attr(a.id), 'data-attr': a.id },
      h('span', { class: 'ss-glyph', 'aria-hidden': 'true' }, a.short),
      h('span', { class: 'ss-attr-text' }, h('span', { class: 'ss-attr-name' }, a.name), h('span', { class: 'ss-attr-desc' }, a.text), eff),
      h('span', { class: 'ss-attr-val' }, base, bonus),
      plus);
    attrRefs.set(a.id, { el, base, bonus, eff, plus });
    return el;
  }
  function statRow(r: SheetRow): HTMLElement {
    const base = h('span', { class: 'ss-v-base' }), bonus = h('span', { class: 'ss-v-bonus', tid: STATS_TID.bonus(r.id) }), total = h('span', { class: 'ss-total' });
    const chev = h('span', { class: 'ss-chev', 'aria-hidden': 'true' });
    const btn = h('button', { class: 'ss-row-btn', 'aria-expanded': 'false', onClick: () => toggle(r.id) },
      h('span', { class: 'ss-row-label' }, r.label), h('span', { class: 'ss-row-val' }, base, bonus), chev) as HTMLButtonElement;
    const bd = h('div', { class: 'ss-bd', tid: STATS_TID.breakdown(r.id), hidden: true });
    const el = h('div', { class: 'ss-row', tid: STATS_TID.row(r.id), 'data-row': r.id }, btn, bd);
    rowRefs.set(r.id, { el, btn, base, bonus, total, bd });
    return el;
  }
  function toggle(id: string): void {
    open = open === id ? null : id;
    patch();
  }
  function fillBreakdown(r: SheetRow, bd: HTMLElement): void {
    bd.textContent = '';
    bd.append(h('p', { class: 'ss-bd-text' }, r.text));
    const max = Math.max(1e-12, ...r.parts.map((p) => Math.abs(p.delta)));
    const line = (label: string, val: string, cls: string, w: number | null) => {
      let bar: HTMLElement | null = null;
      if (w !== null) {
        const fill = h('i', {});
        fill.style.transform = `scaleX(${Math.max(0.04, w).toFixed(3)})`;
        bar = h('span', { class: 'ss-bar' }, fill);
      }
      return h('div', { class: `ss-bd-line ${cls}` }, h('span', { class: 'ss-bd-name' }, label), bar, h('span', { class: 'ss-bd-val' }, val));
    };
    bd.append(line(BASE_LABEL[unit], fmtVal(r.base, r.fmt, num), 'is-base', null));
    if (!r.parts.length) bd.append(h('p', { class: 'ss-bd-none' }, 'No bonuses on this yet: gear, enchants, gems, talents and attribute points add here.'));
    for (const p of r.parts) bd.append(line(p.name, fmtBonus(r, p.delta, num), good(r, p.delta) ? 'is-good' : 'is-bad', Math.abs(p.delta) / max));
    bd.append(line('Total', fmtVal(r.value, r.fmt, num), 'is-total', null));
  }

  function build(): void {
    body.textContent = '';
    attrRefs = new Map();
    rowRefs = new Map();
    pointsEl = resetBtn = null;
    root.dataset.unit = unit;
    if (!sh.available) {
      body.append(h('div', { class: 'ss-empty', tid: STATS_TID.empty }, portrait(sh, 96, host), h('h3', {}, sh.name), h('p', {}, sh.sub)));
      return;
    }
    nameEl = h('h3', { class: 'ss-name', tid: STATS_TID.name }, sh.name);
    lvEl = h('span', { class: 'ss-lv' });
    subEl = h('span', { class: 'ss-sub' });
    const info = h('div', { class: 'ss-info' }, nameEl, h('div', { class: 'ss-meta' }, h('span', { class: 'ss-role' }, sh.role), lvEl), subEl);
    if (sh.points) {
      pointsEl = h('div', { class: 'ss-points', tid: STATS_TID.points, 'aria-live': 'polite' });
      info.append(pointsEl);
    }
    const card = h('div', { class: 'ss-card' }, portrait(sh, 92, host), info);
    const attrHead = h('div', { class: 'ss-sec-head' }, h('h4', { class: 'ss-sec' }, 'Attributes'));
    if (sh.points) {
      resetBtn = h('button', { class: 'ss-reset', tid: STATS_TID.reset, onClick: onReset }) as HTMLButtonElement;
      attrHead.append(resetBtn);
    }
    const attrs = h('div', { class: 'ss-attrs' }, ...sh.attrs.map((a) => attrRow(a, !!sh.points)));
    const rows = h('div', { class: 'ss-rows' }, ...sh.rows.map(statRow));
    const legend = h('p', { class: 'ss-legend' }, h('span', { class: 'ss-v-base' }, 'Base'), ' + ', h('span', { class: 'ss-v-bonus' }, 'bonus'), ' · tap a stat to see where it comes from');
    body.append(
      h('div', { class: 'ss-col ss-col-a' }, card, attrHead, attrs),
      h('div', { class: 'ss-col ss-col-b' }, h('div', { class: 'ss-sec-head' }, h('h4', { class: 'ss-sec' }, 'Combat stats')), legend, rows),
    );
  }
  function onReset(): void {
    if (!sh.points) return;
    const paid = sh.points.resetCost > 0;
    if (paid && Date.now() > armReset) { armReset = Date.now() + 3000; patch(); window.setTimeout(patch, 3050); return; }
    armReset = 0;
    act((s) => engine.resetAttrs(s));
  }
  /** Writes the current sheet into the built DOM (text only; nothing is rebuilt). */
  function patch(): void {
    const s = host.state();
    const free = attrFree(s.attrs ?? newAttrs(), s.roster.hero.level);
    setText(badge, free > 0 ? `${free} point${free === 1 ? '' : 's'}` : '');
    setShown(badge, free > 0);
    for (const [u, t] of tabEls) {
      t.el.setAttribute('aria-selected', String(u === unit));
      setShown(t.dot, u === 'hero' && free > 0);
    }
    if (!sh.available) return;
    if (lvEl) setText(lvEl, `Lv ${sh.level}`);
    if (subEl) setText(subEl, sh.sub);
    if (pointsEl && sh.points) {
      setText(pointsEl, sh.points.free > 0 ? `${sh.points.free} point${sh.points.free === 1 ? '' : 's'} to spend` : `${sh.points.spent} of ${sh.points.earned} points spent`);
      pointsEl.classList.toggle('has-free', sh.points.free > 0);
    }
    if (resetBtn && sh.points) {
      const p = sh.points;
      const armed = armReset > Date.now();
      setText(resetBtn, p.spent === 0 ? 'Reset' : armed ? `Confirm: ${num(p.resetCost)} gold` : p.resetCost === 0 ? 'Reset · free' : `Reset · ${num(p.resetCost)} gold`);
      resetBtn.disabled = p.spent === 0 || (!armed && p.resetCost > s.gold);
      resetBtn.classList.toggle('is-armed', armed);
      resetBtn.title = p.resetCost === 0 ? 'Your first reset is free' : 'Costs gold: minutes of your current income';
    }
    for (const a of sh.attrs) {
      const r = attrRefs.get(a.id);
      if (!r) continue;
      setText(r.base, String(a.base));
      setText(r.bonus, a.bonus > 0 ? `+${a.bonus}` : '');
      setText(r.eff, a.effect);
      if (r.plus) { r.plus.disabled = !sh.points || sh.points.free <= 0; setShown(r.plus, true); }
    }
    for (const row of sh.rows) {
      const r = rowRefs.get(row.id);
      if (!r) continue;
      setText(r.base, fmtVal(row.base, row.fmt, num));
      const b = fmtBonus(row, row.bonus, num);
      setText(r.bonus, b);
      r.bonus.classList.toggle('is-bad', !!b && !good(row, row.bonus));
      const isOpen = open === row.id;
      r.btn.setAttribute('aria-expanded', String(isOpen));
      r.el.classList.toggle('is-open', isOpen);
      if (isOpen) fillBreakdown(row, r.bd);
      setShown(r.bd, isOpen);
    }
  }
  function show(u: SheetUnit): void {
    unit = u;
    open = null;
    sh = engine.sheet(host.state(), unit);
    build();
    patch();
  }
  function update(): void {
    const fresh = engine.sheet(host.state(), unit);
    const same = fresh.available === sh.available && fresh.id === sh.id && fresh.rows.length === sh.rows.length && fresh.attrs.length === sh.attrs.length && !!fresh.points === !!sh.points && fresh.egg === sh.egg;
    sh = fresh;
    if (!same) build();
    patch();
  }
  function close(): void {
    root.remove();
    document.removeEventListener('keydown', onKey);
    host.onClose?.();
  }
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  closeBtn.addEventListener('click', close);
  (root.firstChild as HTMLElement).addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  buildTabs();
  build();
  patch();
  (opts.root ?? document.body).append(root);
  closeBtn.focus({ preventScroll: true });
  return { el: root, show, update: () => { buildTabs(); update(); }, close };
}
