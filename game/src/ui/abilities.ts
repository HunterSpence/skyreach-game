/** What an ability does, where the player can see it: a card on press-and-hold (touch), hover (mouse) or a tap on the ability's
 *  name; a one-time "hold to see" hint when one unlocks; and the Abilities codex (Menu). Numbers come from the view: today's
 *  fields, plus `mult`, `duration` and `upgrades` when the core provides them (additive, slice-atlas v0.2). */
import { engine } from '../core';
import { ABILITY_IDS } from '../core/api';
import type { AbilityId, GameView } from '../core/api';
import { art } from './icons';
import { h, setShown, setText } from './dom';
import { TID } from './testids';

import { fmt } from './fmt';
const HOLD_MS = 400;
const HOVER_MS = 120;
const HINT_MS = 3800; // Hunter 11-14 (88, D5): tooltips leave on their own within 4 s
const HINT_KEY = 'skyreach.abilityHints';

type AbView = GameView['abilities'][AbilityId] & { mult?: number; duration?: number; upgrades?: readonly string[] };
/** Something the card can explain: an ability, or (via `explain`) any other HUD control such as the Guard button or a meter. */
export interface InfoContent { title: string; text: string; ico?: string; stats: [label: string, value: string][]; ups?: readonly string[] }

const secs = (n: number): string => `${Math.round(n)} s`;
export function abilityInfo(a: AbView): InfoContent {
  const stats: [string, string][] = [];
  if (typeof a.mult === 'number') stats.push(['Power', `×${fmt(a.mult)}`]);
  if (typeof a.duration === 'number') stats.push(['Lasts', secs(a.duration)]);
  if (a.cooldownTotal > 0) stats.push(['Cooldown', secs(a.cooldownTotal)]);
  stats.push(!a.unlocked ? ['Unlocks', `floor ${a.unlockFloor}`] : a.active > 0 ? ['Active', `${Math.ceil(a.active)} s left`]
    : a.cooldown > 0 ? ['Ready in', `${Math.ceil(a.cooldown)} s`] : ['Status', 'Ready']);
  return { title: a.name, text: a.text, stats, ups: a.upgrades };
}

function readSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(HINT_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}

export function createAbilityInfo() {
  const hint = h('div', { class: 'ab-hint', tid: TID.abilityHint, role: 'status' }, h('span', {}), h('i', { class: 'abc-arrow' }));
  hint.hidden = true;
  // ----- the card -----
  const ico = h('span', { class: 'ico abc-ico' });
  const title = h('b', { class: 'nm' });
  const text = h('p', { class: 'abc-text' });
  const stats = h('div', { class: 'abc-stats' });
  const ups = h('p', { class: 'abc-ups' });
  const arrow = h('i', { class: 'abc-arrow' });
  const card = h('div', { class: 'ab-card', tid: TID.abilityCard, role: 'dialog', 'aria-live': 'polite' },
    h('div', { class: 'abc-head' }, ico, title), text, stats, ups, arrow);
  card.hidden = true;
  let anchor: HTMLElement | null = null;
  let source: (() => InfoContent) | null = null;
  let key = '';

  function fill(c: InfoContent): void {
    const k = JSON.stringify(c);
    if (k === key) return;
    key = k;
    setText(title, c.title);
    setText(text, c.text);
    card.setAttribute('aria-label', c.title);
    if (c.ico && ico.dataset.ico !== c.ico) { ico.dataset.ico = c.ico; ico.classList.remove('has-art'); ico.style.backgroundImage = ''; art(ico, c.ico as Parameters<typeof art>[1]); }
    setShown(ico, !!c.ico);
    stats.replaceChildren(...c.stats.map(([l, v]) => h('span', { class: 'abc-stat', 'data-k': l }, h('span', { class: 'u' }, l), h('b', {}, v))));
    setShown(ups, !!c.ups?.length);
    setText(ups, c.ups?.length ? `Upgrades from: ${c.ups.join(', ')}` : '');
  }
  /** Opens the card over `el`: above it when there is room, else below; the arrow points at it; it never covers `el`. */
  function open(el: HTMLElement, content: () => InfoContent): void {
    hint.hidden = true; // one bubble at a time
    anchor = el;
    source = content;
    key = '';
    fill(content());
    card.hidden = false;
    const host = card.offsetParent as HTMLElement | null ?? card.parentElement!;
    const o = host.getBoundingClientRect(), b = el.getBoundingClientRect(), c = card.getBoundingClientRect(); // one layout read per open
    const left = Math.max(8, Math.min(o.width - c.width - 8, b.left - o.left + b.width / 2 - c.width / 2));
    const above = b.top - o.top - c.height - 12 >= 8;
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(above ? b.top - o.top - c.height - 12 : b.bottom - o.top + 12)}px`;
    card.classList.toggle('below', !above);
    arrow.style.left = `${Math.round(b.left - o.left + b.width / 2 - left - 7)}px`;
  }
  function close(): void {
    card.hidden = true;
    anchor = null;
    source = null;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !card.hidden) close(); });
  document.addEventListener('pointerdown', (e) => {
    if (card.hidden || !anchor) return;
    const t = e.target as Node;
    if (!card.contains(t) && !anchor.contains(t)) close();
  }, true);

  /** Hold (touch) or hover (mouse) on `btn` shows the card; a tap still runs `btn`'s own click. `tapEl` (a name label) toggles it. */
  function explain(btn: HTMLElement, content: () => InfoContent, tapEl?: HTMLElement): void {
    let timer = 0, quietUntil = 0, held = false;
    const disarm = (): void => { clearTimeout(timer); timer = 0; btn.classList.remove('arming'); };
    btn.addEventListener('pointerdown', (e) => {
      quietUntil = 0; // a new press: only the click that ends a hold is swallowed
      if (e.pointerType === 'mouse') return;
      disarm();
      held = false;
      btn.classList.add('arming'); // the radial fill shows the hold
      timer = window.setTimeout(() => { held = true; btn.classList.remove('arming'); open(btn, content); }, HOLD_MS);
    });
    const release = (e: PointerEvent): void => {
      if (e.pointerType === 'mouse') return;
      disarm();
      if (held) { quietUntil = performance.now() + 400; if (anchor === btn) close(); }
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { disarm(); if (anchor === btn) close(); } else release(e); });
    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(timer);
      timer = window.setTimeout(() => open(btn, content), HOVER_MS);
    });
    // a hold is not a cast: swallow the click that ends it
    btn.addEventListener('click', (e) => { if (performance.now() < quietUntil) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    tapEl?.addEventListener('click', () => { if (anchor === btn) close(); else open(btn, content); });
  }

  // ----- one-time unlock hints -----
  let hintTimer = 0;
  /** "<Name> unlocked: hold to see what it does", once per ability per device. False when it was seen before. */
  function hintFor(id: AbilityId, name: string, btn: HTMLElement): boolean {
    const seen = readSeen();
    if (seen.has(id)) return false;
    seen.add(id);
    try { localStorage.setItem(HINT_KEY, JSON.stringify([...seen])); } catch { /* private mode: it may show again next visit */ }
    setText(hint.firstElementChild!, `${name} unlocked: hold to see what it does`);
    hint.hidden = false;
    const host = hint.offsetParent as HTMLElement | null ?? hint.parentElement!;
    const o = host.getBoundingClientRect(), b = btn.getBoundingClientRect(), c = hint.getBoundingClientRect();
    // never over the Guard (its left edge bounds the card) nor over the ability row (the card sits above the row's top)
    const guard = document.querySelector('[data-testid="guard"]')?.getBoundingClientRect();
    const row = btn.closest('.abilities')?.getBoundingClientRect() ?? b;
    const maxRight = guard && guard.width > 0 && guard.top < b.bottom ? Math.min(o.width - 8, guard.left - o.left - 8) : o.width - 8;
    const left = Math.max(8, Math.min(maxRight - c.width, b.left - o.left + b.width / 2 - c.width / 2));
    hint.style.left = `${Math.round(left)}px`;
    hint.style.top = `${Math.round(Math.min(row.top, guard && guard.width > 0 ? guard.top : row.top) - o.top - c.height - 12)}px`;
    (hint.lastElementChild as HTMLElement).style.left = `${Math.round(b.left - o.left + b.width / 2 - left - 7)}px`;
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => { hint.hidden = true; }, HINT_MS);
    return true;
  }

  // ----- the codex (Menu → Abilities) -----
  const list = h('div', { class: 'codex-list' });
  const done = h('button', { class: 'cta s-done', type: 'button', tid: TID.codexClose, onClick: () => closeCodex() }, 'Done');
  const codex = h('div', { class: 'set-scrim', tid: TID.codexSheet, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Abilities' },
    h('div', { class: 'set-sheet' }, h('div', { class: 'set-head' }, h('h2', {}, 'Abilities'), done),
      h('div', { class: 's-body' }, h('p', { class: 's-note' }, 'Tap an ability to use it. Hold it (or hover with a mouse) to see this card in battle.'), list)));
  codex.hidden = true;
  let codexKey = '';
  function renderCodex(v: GameView): void {
    const k = ABILITY_IDS.map((id) => JSON.stringify(abilityInfo(v.abilities[id] as AbView))).join('|');
    if (k === codexKey) return;
    codexKey = k;
    list.replaceChildren(...ABILITY_IDS.map((id) => {
      const a = v.abilities[id] as AbView, c = abilityInfo(a);
      const g = h('span', { class: 'ico', 'data-ico': `ability-${id}` });
      art(g, `ability-${id}`);
      return h('div', { class: `card codex-row${a.unlocked ? '' : ' locked'}`, tid: TID.codexRow(id) },
        g, h('span', { class: 'txt' }, h('b', { class: 'nm' }, c.title), h('span', { class: 'u' }, c.text),
          h('span', { class: 'abc-stats' }, ...c.stats.map(([l, val]) => h('span', { class: 'abc-stat', 'data-k': l }, h('span', { class: 'u' }, l), h('b', {}, val)))),
          c.ups?.length ? h('span', { class: 'u' }, `Upgrades from: ${c.ups.join(', ')}`) : null));
    }));
  }
  let last: GameView | null = null;
  function openCodex(): void { if (last) renderCodex(last); codex.hidden = false; done.focus({ preventScroll: true }); }
  function closeCodex(): void { codex.hidden = true; }
  codex.addEventListener('pointerdown', (e) => { if (e.target === codex) closeCodex(); });
  codex.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCodex(); });

  function update(v: GameView): void {
    last = v;
    if (source && !card.hidden) fill(source()); // live numbers (cooldown) while it is open
    if (!codex.hidden) renderCodex(v);
  }
  return { els: [card, hint, codex], explain, hintFor, update, openCodex, close };
}
