/** Hunter 85: the choice card (the floor-5 partner, the first-Guardian pet). Two big portraits with a role tag and one line each;
 *  "Later" keeps it waiting (the Hero tab carries a dot and a button to reopen it). The core resolves it: engine.pick. */
import type { GameView } from '../core/api';
import { h, setText } from './dom';
import { paintPortrait } from './roster/art';

type Pick = NonNullable<GameView['pick']>;
const TITLE: Record<string, [string, string]> = {
  partner: ['Choose your partner', 'They fight beside you from now on. The other can join later.'],
  firstPet: ['Choose your first pet', 'It arrives as an egg and hatches after a few battles, then fights beside you and grows with you.'],
};

export function createPickCard(onPick: (id: string, optionId: string) => void) {
  const title = h('h2', {});
  const sub = h('p', { class: 'pk-sub' });
  const opts = h('div', { class: 'pk-opts' });
  const later = h('button', { class: 'ghost', type: 'button', tid: 'pick-later', onClick: () => close() }, 'Later');
  const card = h('div', { class: 'pk-card' }, title, sub, opts, later);
  const el = h('div', { class: 'scrim pk-scrim', tid: 'pick-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose' }, card);
  el.hidden = true;
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  let key = '';
  let dismissed = '';
  let cur: Pick | null = null;

  function fill(p: Pick): void {
    const [t, s] = TITLE[p.id] ?? ['Choose', ''];
    setText(title, t);
    setText(sub, s);
    el.setAttribute('aria-label', t);
    opts.replaceChildren(...p.options.map((o) => {
      const pic = paintPortrait(h('span', { class: 'ico pk-pic' }), p.id === 'firstPet' ? 'pet' : 'ally', o.id); // the portrait, else a head crop, else the glyph
      return h('button', { class: 'pk-opt', type: 'button', tid: `pick-option-${o.id}`, onClick: () => { close(); onPick(p.id, o.id); } },
        pic, h('b', { class: 'pk-role' }, o.role.toUpperCase()), h('b', { class: 'pk-name' }, o.name), h('span', { class: 'pk-text' }, o.text));
    }));
  }
  function open(): void {
    if (!cur) return;
    fill(cur);
    el.hidden = false;
    (opts.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
  }
  function close(): void {
    el.hidden = true;
    if (cur) dismissed = key;
  }
  /** Opens on its own the first time a pick is pending (not over another screen); a pick made elsewhere closes it. */
  function update(v: GameView, canOpen: boolean): void {
    cur = v.pick ?? null;
    const k = cur ? `${cur.id}:${cur.options.map((o) => o.id).join()}` : '';
    if (!cur) { if (!el.hidden) el.hidden = true; key = ''; return; }
    if (k !== key) { key = k; if (!el.hidden) fill(cur); }
    if (el.hidden && dismissed !== key && canOpen) open();
  }
  return { el, update, open, pending: () => !!cur, label: () => (cur ? TITLE[cur.id]?.[0] ?? 'Choose' : ''), isOpen: () => !el.hidden };
}
