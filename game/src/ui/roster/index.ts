/**
 * Roster screens (v0.2 slice-roster): Allies (+ ally detail), Pet den, Hero talent tree, behind RosterUiHost.
 * Wave 2 code-splits this module (`import('./ui/roster')`). Design: docs/design/2026-11-14-roster-pets-talents.md §5.
 */
import './roster.css';
import { h } from '../dom';
import { branchSprite } from './art';
import type { RosterHandle, RosterScreen, RosterUiHost } from './host';
import { alliesScreen } from './allies-view';
import { petDen } from './pet-den';
import { heroTree } from './hero-tree';
import type { RosterResult } from '../../core/roster-codec';

export type { RosterUiHost, RosterHandle, RosterScreen } from './host';
/** A screen inside the shell: render on show and on every change; leave cleans up listeners. */
export interface ScreenPart { el: HTMLElement; update(): void; leave?(): void; open?(arg: string): void }
export interface Shell {
  host: RosterUiHost;
  /** act() + a toast on refusal; returns the result. */
  run(a: Parameters<RosterUiHost['act']>[0]): RosterResult;
  toast(text: string, kind?: 'ok' | 'err'): void;
  sheet(content: HTMLElement | null, label?: string): void;
}

const TABS: { id: RosterScreen; label: string }[] = [
  { id: 'allies', label: 'Allies' }, { id: 'pets', label: 'Pets' }, { id: 'tree', label: 'Hero Tree' },
];

export function mountRoster(el: HTMLElement, host: RosterUiHost, opts: { screen?: RosterScreen; arg?: string } = {}): RosterHandle {
  const root = h('div', { class: 'ro', tid: 'roster', role: 'dialog', 'aria-label': 'Roster' });
  root.insertAdjacentHTML('afterbegin', branchSprite());
  const tabs = h('nav', { class: 'ro-tabs', role: 'tablist' });
  const tabBtn = new Map<RosterScreen, HTMLButtonElement>();
  for (const t of TABS) {
    const b = h('button', { class: 'ro-tab', role: 'tab', tid: `roster-tab-${t.id}`, onClick: () => show(t.id) }, t.label);
    tabBtn.set(t.id, b);
    tabs.append(b);
  }
  const close = h('button', { class: 'ro-close', tid: 'roster-close', 'aria-label': 'Close', onClick: () => host.close() });
  close.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  const head = h('header', { class: 'ro-head' }, close, tabs);
  const body = h('main', { class: 'ro-body' });
  const toastEl = h('div', { class: 'ro-toast', role: 'status', 'aria-live': 'polite', tid: 'roster-toast' });
  const sheetWrap = h('div', { class: 'ro-sheet-wrap', tid: 'roster-sheet-wrap', hidden: true });
  const sheetBox = h('div', { class: 'ro-sheet', role: 'dialog' });
  sheetWrap.append(sheetBox);
  sheetWrap.addEventListener('click', (e) => { if (e.target === sheetWrap) shell.sheet(null); });
  root.append(head, body, sheetWrap, toastEl);
  el.append(root);

  let toastT = 0;
  const shell: Shell = {
    host,
    run(a) {
      const r = host.act(a);
      if (!r.ok && r.error) shell.toast(r.error, 'err');
      return r;
    },
    toast(text, kind = 'ok') {
      toastEl.textContent = text;
      toastEl.dataset.kind = kind;
      toastEl.classList.add('on');
      clearTimeout(toastT);
      toastT = window.setTimeout(() => toastEl.classList.remove('on'), 2200);
    },
    sheet(content, label = '') {
      if (!content) { sheetWrap.hidden = true; sheetBox.replaceChildren(); onSheetClose?.(); onSheetClose = null; return; }
      sheetBox.setAttribute('aria-label', label);
      sheetBox.replaceChildren(content);
      sheetWrap.hidden = false;
      sheetBox.scrollTop = 0;
    },
  };
  let onSheetClose: (() => void) | null = null;
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    if (!sheetWrap.hidden) shell.sheet(null);
    else host.close();
  };
  window.addEventListener('keydown', onKey);

  const parts = new Map<RosterScreen, ScreenPart>();
  const make = (s: RosterScreen): ScreenPart =>
    s === 'allies' ? alliesScreen(shell) : s === 'pets' ? petDen(shell) : heroTree(shell);
  let current: RosterScreen | null = null;
  function show(s: RosterScreen, arg?: string): void {
    if (current !== s) {
      if (current) parts.get(current)?.leave?.();
      shell.sheet(null);
      let p = parts.get(s);
      if (!p) { p = make(s); parts.set(s, p); }
      body.replaceChildren(p.el);
      root.dataset.screen = s;
      for (const [id, b] of tabBtn) { b.setAttribute('aria-selected', String(id === s)); b.classList.toggle('on', id === s); }
      current = s;
    }
    const p = parts.get(s)!;
    p.update();
    if (arg && p.open) p.open(arg);
  }
  const off = host.onChange(() => { if (current) parts.get(current)?.update(); });
  show(opts.screen ?? 'allies', opts.arg);
  return {
    show,
    update: () => { if (current) parts.get(current)?.update(); },
    destroy() {
      off();
      window.removeEventListener('keydown', onKey);
      for (const p of parts.values()) p.leave?.();
      clearTimeout(toastT);
      root.remove();
    },
  };
}

// ---------- Shared bits for the screens ----------
export const pct = (x: number, digits = 0): string => `${(x * 100).toFixed(digits)}%`;
export const signed = (x: number, digits = 0): string => `${x >= 0 ? '+' : '-'}${Math.abs(x * 100).toFixed(digits)}%`;
export const times = (x: number): string => `×${x >= 10 ? x.toFixed(1) : x.toFixed(2)}`;
/** Inline SVG markup we generate ourselves from static tables (never user or network text), so innerHTML is safe here. */
export function svgSpan(cls: string, markup: string): HTMLSpanElement {
  const s = h('span', { class: cls });
  s.innerHTML = markup;
  return s;
}
export function bar(value: number, max: number, cls = ''): HTMLElement {
  const fill = h('span', { class: 'ro-bar-fill' });
  fill.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, value / max)) : 1})`;
  return h('span', { class: `ro-bar ${cls}`, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(max)), 'aria-valuenow': String(Math.round(value)) }, fill);
}
