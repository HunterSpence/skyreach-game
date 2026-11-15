/** Shared screen context and the rarity-framed item tile (used by the paper-doll, inventory, cards, reveals and the forge). */
import { h, setText } from '../dom';
import type { Rng } from '../../core/api';
import * as D from '../../core/gear-data';
import type { Currency, GearCtx, GearState, Item, Res } from '../../core/gear-data';
import { isEquipped } from '../../core/gear';
import { setIcon } from './art';
import { itemIcon } from './format';
import type { GearScreen, GearSfx, GearUiHost } from './host';
import type { Layer } from './sheet';

export interface UiCtx {
  host: GearUiHost;
  layer: Layer;
  open(screen: GearScreen, arg?: string | number): Promise<void>;
  /** host.run + error toast and sound on failure, then every open sheet and the cluster refresh. */
  act<T>(fn: (g: GearState, ctx: GearCtx, rng: Rng) => Res<T>, sfx?: GearSfx | null): Res<T>;
  refresh(): void;
  /** Where a reward of this currency flies to (the Skyhearts chip, a wallet chip of the top sheet), if shown. */
  target(cur: Currency | 'item' | 'gem'): HTMLElement | null;
}

/** Rarity CSS class and custom property hooks on any element (the tokens live in gear.css as --r0..--r5). */
export const rarityAttr = (el: HTMLElement, r: number): void => { if (el.dataset.r !== String(r)) el.dataset.r = String(r); };

export interface TileOpts { size?: 'sm' | 'md' | 'lg'; tid?: string }
/**
 * An item tile: rarity frame + glow, icon (manifest art or the slot silhouette), rarity pips (colour-independent), the
 * enchant chip (+N), socket dots, and the equipped / locked / new marks. Celestial tiles carry the rotating gold-edged frame.
 */
export function tile(host: GearUiHost, it: Item | null, o: TileOpts = {}): HTMLElement {
  const ic = h('span', { class: 'gx-ico' });
  const el = h('div', { class: `gx-tile ${o.size ?? 'md'}`, ...(o.tid ? { tid: o.tid } : {}) },
    h('span', { class: 'gx-cel', 'aria-hidden': 'true' }), ic,
    h('span', { class: 'gx-pips', 'aria-hidden': 'true' }), h('b', { class: 'gx-plus' }), h('span', { class: 'gx-sock', 'aria-hidden': 'true' }),
    h('span', { class: 'gx-mark', 'aria-hidden': 'true' }));
  updateTile(host, el, it, null);
  return el;
}
/** Re-points a tile at an item (cheap when nothing changed: every write is guarded). g = for the equipped mark. */
export function updateTile(host: GearUiHost, el: HTMLElement, it: Item | null, g: GearState | null): void {
  const ic = el.children[1] as HTMLElement;
  if (!it) {
    rarityAttr(el, -1);
    el.classList.add('empty');
    return;
  }
  el.classList.remove('empty');
  rarityAttr(el, it.rarity);
  setIcon(host, ic, itemIcon(it));
  const pips = el.children[2] as HTMLElement;
  const np = it.rarity + 1;
  if (pips.childElementCount !== np) pips.replaceChildren(...Array.from({ length: np }, () => document.createElement('i')));
  setText(el.children[3], it.plus > 0 ? `+${it.plus}` : '');
  const sock = el.children[4] as HTMLElement;
  const sig = it.sockets.map((s) => (s ? s[0] : '-')).join();
  if (sock.dataset.sig !== sig) {
    sock.dataset.sig = sig;
    sock.replaceChildren(...it.sockets.map((s) => {
      const d = document.createElement('i');
      if (s) d.style.background = D.GEM[s[0]].color; else d.className = 'open';
      return d;
    }));
  }
  const mark = g && isEquipped(g, it.id) ? 'eq' : it.locked ? 'lock' : it.fresh ? 'new' : '';
  const m = el.children[5] as HTMLElement;
  if (m.dataset.m !== mark) { m.dataset.m = mark; m.textContent = mark === 'eq' ? 'E' : ''; }
  el.setAttribute('aria-label', `${D.RARITY[it.rarity].name} item${it.plus ? ` +${it.plus}` : ''}${mark === 'eq' ? ', equipped' : ''}${it.locked ? ', locked' : ''}`);
}

/** A press handler that also squashes (CSS :active does the visual) and plays the tap sound. */
export function press(host: GearUiHost, el: HTMLElement, fn: () => void, sfx: GearSfx | null = 'tap'): void {
  el.addEventListener('click', (e) => {
    if ((el as HTMLButtonElement).disabled) return;
    e.stopPropagation();
    if (sfx) host.sfx(sfx);
    fn();
  });
}
export const btn = (label: string, cls: string, tid?: string): HTMLButtonElement =>
  h('button', { class: `gx-btn ${cls}`, ...(tid ? { tid } : {}) }, label);
