/**
 * Sheet stack, tabs, dialogs, toasts and shared widgets for the gear screens. Phones: a bottom sheet under the status bar.
 * Wide screens (>= 900 px or html[data-layout="drawer"]): a centred drawer, max 760 px wide, rising from the bottom.
 */
import { h, setText } from '../dom';
import type { Currency, GearState, Reward } from '../../core/gear-data';
import { icon, setIcon } from './art';
import { countTo } from './fx';
import { CUR_NAME, curIcon, fmtNum, rewardChip } from './format';
import type { GearUiHost } from './host';

export interface Sheet {
  el: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  /** Right side of the header (wallet chips). */
  aside: HTMLElement;
  setTitle(t: string): void;
  close(): void;
  /** Called on every state change while open. */
  update: () => void;
  onClose?: () => void;
}

export class Layer {
  readonly root: HTMLElement;
  private stack: Sheet[] = [];
  private toasts: HTMLElement;
  constructor(private host: GearUiHost) {
    this.root = h('div', { class: 'gx-layer', tid: 'gx-layer' });
    this.toasts = h('div', { class: 'gx-toasts', 'aria-live': 'polite' });
    this.root.append(this.toasts);
    (host.root ?? document.body).append(this.root);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.stack.length) { e.stopPropagation(); this.top()?.close(); } });
  }
  top(): Sheet | undefined { return this.stack[this.stack.length - 1]; }
  get depth(): number { return this.stack.length; }
  sheets(): readonly Sheet[] { return this.stack; }

  /** A sheet: header (close, title, aside), a scrolling body and a footer that stays put. */
  open(o: { id: string; title: string; cls?: string; card?: boolean }): Sheet {
    const scrim = h('div', { class: 'gx-scrim' });
    const close = h('button', { class: 'gx-x', 'aria-label': 'Close', tid: `gx-close-${o.id}` });
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    const title = h('h2', { class: 'gx-title' }, o.title);
    const aside = h('div', { class: 'gx-aside' });
    const head = h('header', { class: 'gx-head' }, close, title, aside);
    const body = h('div', { class: 'gx-body' });
    const foot = h('footer', { class: 'gx-foot' });
    foot.hidden = true;
    const el = h('section', { class: `gx-sheet ${o.card ? 'gx-card-sheet' : ''} ${o.cls ?? ''}`, tid: `gx-sheet-${o.id}`, role: 'dialog', 'aria-label': o.title }, head, body, foot);
    const wrap = h('div', { class: `gx-wrap ${o.card ? 'gx-wrap-card' : ''}` }, scrim, el);
    wrap.style.zIndex = String(10 + this.stack.length * 2);
    this.root.append(wrap);
    this.host.sfx('open');
    const sheet: Sheet = {
      el, head, body, foot, aside,
      setTitle: (t) => setText(title, t),
      close: () => {
        const i = this.stack.indexOf(sheet);
        if (i < 0) return;
        this.stack.splice(i, 1);
        el.removeAttribute('data-testid'); // a closing sheet is never found by id
        sheet.onClose?.();
        this.host.sfx('close');
        wrap.classList.add('gx-out');
        const gone = () => wrap.remove();
        el.addEventListener('animationend', gone, { once: true });
        setTimeout(gone, 260);
        this.root.classList.toggle('gx-on', this.stack.length > 0);
      },
      update: () => {},
    };
    close.addEventListener('click', () => sheet.close());
    scrim.addEventListener('click', () => sheet.close());
    this.stack.push(sheet);
    this.root.classList.add('gx-on');
    return sheet;
  }
  closeAll(): void { for (const s of [...this.stack].reverse()) s.close(); }
  updateAll(): void { for (const s of this.stack) s.update(); }

  /** A centred yes/no card. */
  confirm(o: { title: string; text: string; ok: string; danger?: boolean; tid?: string }): Promise<boolean> {
    return new Promise((res) => {
      const s = this.open({ id: o.tid ?? 'confirm', title: o.title, card: true, cls: 'gx-confirm' });
      s.body.append(h('p', { class: 'gx-confirm-text' }, o.text));
      const no = h('button', { class: 'gx-btn ghost', tid: 'gx-confirm-no' }, 'Cancel');
      const yes = h('button', { class: `gx-btn ${o.danger ? 'danger' : 'primary'}`, tid: 'gx-confirm-yes' }, o.ok);
      s.foot.hidden = false;
      s.foot.append(no, yes);
      let done = false;
      const end = (v: boolean) => { if (done) return; done = true; res(v); s.close(); };
      no.addEventListener('click', () => end(false));
      yes.addEventListener('click', () => end(true));
      s.onClose = () => { if (!done) { done = true; res(false); } };
    });
  }
  /** A small toast at the top; `group` lines stack under a title ("Delivered"). */
  toast(text: string, opts: { icon?: string; lines?: string[]; tid?: string } = {}): void {
    const t = h('div', { class: 'gx-toast', tid: opts.tid ?? 'gx-toast', role: 'status' },
      opts.icon ? icon(this.host, opts.icon) : null, h('div', {}, h('b', {}, text), ...(opts.lines ?? []).map((l) => h('span', {}, l))));
    this.toasts.append(t);
    setTimeout(() => { t.classList.add('gx-out'); setTimeout(() => t.remove(), 300); }, 2600 + (opts.lines?.length ?? 0) * 300);
  }
}

/** Segmented tabs; returns a setter. */
export function tabs<T extends string>(parent: HTMLElement, items: readonly [T, string][], on: (t: T) => void, tidPrefix: string): { set(t: T): void; el: HTMLElement; badge(t: T, n: number | boolean): void } {
  const btns = new Map<T, HTMLButtonElement>();
  const el = h('div', { class: 'gx-tabs', role: 'tablist' });
  for (const [id, label] of items) {
    const b = h('button', { class: 'gx-tab', role: 'tab', tid: `${tidPrefix}-${id}` }, h('span', {}, label));
    b.addEventListener('click', () => { api.set(id); on(id); });
    btns.set(id, b);
    el.append(b);
  }
  parent.append(el);
  const api = {
    el,
    set(t: T) { for (const [id, b] of btns) b.setAttribute('aria-selected', String(id === t)); },
    badge(t: T, n: number | boolean) {
      const b = btns.get(t)!;
      let d = b.querySelector<HTMLElement>('.gx-tbadge');
      if (!n) { d?.remove(); return; }
      if (!d) { d = h('b', { class: 'gx-tbadge' }); b.append(d); }
      setText(d, n === true ? '' : String(n));
      d.classList.toggle('dot', n === true);
    },
  };
  return api;
}

/** Wallet chips in a sheet header (count up on change). */
export function wallet(host: GearUiHost, parent: HTMLElement, curs: readonly Currency[]): () => void {
  const nums = curs.map((c) => {
    const n = h('b', { class: 'gx-wnum', tid: `gx-wallet-${c}` });
    parent.append(h('span', { class: 'gx-wchip', title: CUR_NAME[c], 'data-cur': c }, icon(host, curIcon(c)), n));
    return [c, n] as const;
  });
  const upd = () => { const g = host.gear(); for (const [c, n] of nums) countTo(n, g.wallet[c], fmtNum, host); };
  upd();
  return upd;
}

/** A row of reward chips (icon + short text). */
export function rewardChips(host: GearUiHost, rewards: readonly Reward[], mult = 1): HTMLElement {
  const row = h('div', { class: 'gx-rewards' });
  for (const r of rewards) {
    const scaled: Reward = mult !== 1 && r.t === 'cur' && (r.cur === 'skyglass' || r.cur === 'glimmer' || r.cur === 'starsilver') ? { ...r, n: Math.round(r.n * mult) }
      : mult !== 1 && r.t === 'gold' ? { ...r, minutes: Math.round(r.minutes * mult) } : r;
    const c = rewardChip(scaled);
    const ic = icon(host, c.icon);
    if (c.rarity !== undefined) ic.style.color = `var(--r${c.rarity})`;
    row.append(h('span', { class: 'gx-rchip', title: c.title, ...(c.rarity !== undefined ? { 'data-r': c.rarity } : {}) }, ic, h('span', {}, c.text)));
  }
  return row;
}

/** A thin progress bar with a label ("312 / 800"). */
export function bar(p: number, label: string, cls = ''): HTMLElement {
  const fill = h('i', { class: 'gx-fill' });
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, p))})`;
  return h('div', { class: `gx-bar ${cls}`.trim() }, h('div', { class: 'gx-track' }, fill), h('span', { class: 'gx-bar-l' }, label));
}
export function setBar(el: HTMLElement, p: number, label: string): void {
  (el.querySelector('.gx-fill') as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(1, p))})`;
  setText(el.querySelector('.gx-bar-l')!, label);
}

/** Reuses child elements by key: create once, update every call, remove the ones whose key left. Keeps order. */
export function keyed<K>(parent: HTMLElement, keys: readonly K[], make: (k: K) => HTMLElement, upd: (el: HTMLElement, k: K) => void): void {
  const old = new Map<string, HTMLElement>();
  for (const c of Array.from(parent.children) as HTMLElement[]) if (c.dataset.key !== undefined) old.set(c.dataset.key, c);
  let prev: Element | null = null;
  for (const k of keys) {
    const id = String(k);
    let el = old.get(id);
    if (el) old.delete(id); else { el = make(k); el.dataset.key = id; }
    upd(el, k);
    const want: Element | null = prev ? prev.nextElementSibling : parent.firstElementChild;
    if (want !== el) parent.insertBefore(el, want);
    prev = el;
  }
  for (const el of old.values()) el.remove();
}

/** Small "Have / Need" cost chip: red when short. */
export function costChip(host: GearUiHost, g: GearState, cur: Currency, need: number): HTMLElement {
  const short = g.wallet[cur] < need;
  return h('span', { class: `gx-cost ${short ? 'short' : ''}`, title: CUR_NAME[cur] }, icon(host, curIcon(cur)), h('b', {}, fmtNum(need)));
}
export { setIcon };
