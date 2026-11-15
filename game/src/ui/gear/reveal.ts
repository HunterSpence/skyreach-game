/**
 * The summon reveal (UI spec §11 + video lane V2): BUILD-UP (the altar portal spins up, cards rise face-down, the beam of the
 * HIGHEST rarity charges behind them) -> BURST (cards flip in sequence, 50 ms apart; each flashes its own rarity beam; Epic+
 * holds with a starburst, a Legendary gets slow-mo + a gold screen-edge glow + confetti) -> SETTLE (overshoot, summary row).
 * Tap the grid to flip everything; Skip jumps to the end. Code-split (dynamic import from summon.ts).
 */
import { h } from '../dom';
import * as D from '../../core/gear-data';
import type { GearEvent } from '../../core/gear-data';
import type { PullResult } from '../../core/gacha';
import { itemById, itemName } from '../../core/gear';
import { icon } from './art';
import { btn, press, tile, type UiCtx } from './common';
import { burst, calm, EASE_POP, Timeline } from './fx';
import { fmtNum } from './format';
import { topRarity } from './model';

const STAGGER = 50;

export async function reveal(c: UiCtx, pulls: readonly PullResult[], events: readonly GearEvent[], o: { quick: boolean; again: () => void }): Promise<void> {
  const { host } = c;
  const quick = o.quick || calm(host);
  const tl = new Timeline();
  const top = topRarity(pulls);
  const g = host.gear();
  const echo = events.filter((e): e is Extract<GearEvent, { t: 'salvage' }> => e.t === 'salvage' && e.auto === 'dupe').reduce((t, e) => ({ gl: t.gl + e.glimmer, ss: t.ss + e.starsilver }), { gl: 0, ss: 0 });
  // ---- build the stage ----
  const beam = h('i', { class: 'gx-beam', 'data-r': top });
  const portal = h('div', { class: 'gx-portal', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {}));
  const grid = h('div', { class: `gx-rgrid n${pulls.length}`, tid: 'gx-reveal-grid' });
  const cards = pulls.map((p, i) => {
    const it = p.id === null ? null : itemById(g, p.id) ?? null;
    const face = h('div', { class: 'gx-cface', 'data-r': p.rarity },
      it ? tile(host, it, { size: pulls.length > 1 ? 'md' : 'lg' }) : h('div', { class: 'gx-tile md', 'data-r': p.rarity }, icon(host, 'gear-random')),
      h('b', { class: 'gx-cname', 'data-r': p.rarity }, it ? itemName(it) : p.dupe ? 'Echo' : D.RARITY[p.rarity].name),
      h('span', { class: 'gx-crar' }, D.RARITY[p.rarity].name),
      h('div', { class: 'gx-ctags' }, p.pity ? h('i', { class: 'pity' }, 'Pity') : null, p.dupe ? h('i', { class: 'echo' }, 'Echo') : null, p.featured ? h('i', { class: 'feat' }, 'Featured') : null));
    const back = h('div', { class: 'gx-cback' }, icon(host, 'vfx-cardback'));
    const card = h('div', { class: 'gx-rcard', tid: `gx-reveal-card-${i}`, 'data-r': p.rarity }, h('i', { class: 'gx-cbeam' }), back, face);
    card.style.setProperty('--i', String(i));
    grid.append(card);
    return card;
  });
  const skip = h('button', { class: 'gx-skip', tid: 'gx-reveal-skip' }, 'Skip');
  const newN = pulls.filter((p) => p.id !== null).length;
  const summary = h('div', { class: 'gx-rsum', tid: 'gx-reveal-summary' },
    h('p', {}, h('b', {}, `${newN} new item${newN === 1 ? '' : 's'}`), echo.gl ? h('span', {}, ` · Echo +${fmtNum(echo.gl)} Glimmer, +${fmtNum(echo.ss)} Starsilver`) : null));
  const again = btn('Summon again', 'primary', 'gx-reveal-again');
  const inv = btn('Inventory', 'secondary', 'gx-reveal-inv');
  const done = btn('Done', 'ghost', 'gx-reveal-done');
  summary.append(h('div', { class: 'gx-row3' }, done, inv, again));
  summary.hidden = true;
  const edge = h('i', { class: 'gx-edge' });
  const root = h('div', { class: `gx-reveal ${pulls.length > 1 ? 'ten' : 'one'}`, tid: 'gx-reveal', 'data-top': top }, h('i', { class: 'gx-rdark' }), edge, beam, portal, grid, summary, skip);
  c.layer.root.append(root);

  let finished = false;
  const close = () => { root.classList.add('gx-out'); setTimeout(() => root.remove(), 220); };
  const ended = new Promise<void>((res) => {
    press(host, done, () => { close(); res(); });
    press(host, inv, () => { close(); res(); void c.open('inventory', 'all'); });
    press(host, again, () => { close(); res(); o.again(); });
  });
  press(host, skip, () => tl.skip(), null);
  grid.addEventListener('click', () => { if (!finished) tl.skip(); });

  // ---- BUILD-UP ----
  host.sfx('portal');
  root.classList.add('charge');
  await tl.wait(quick ? 0 : 600);
  root.classList.add('beam');
  if (top >= 3) host.sfx(top >= 4 ? 'legendary' : 'flipRare');
  await tl.wait(quick ? 0 : top >= 4 ? 700 : 380);
  // ---- BURST: flip in sequence ----
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i], r = pulls[i].rarity;
    if (tl.skipped) break;
    const slow = r >= 4;
    if (slow) { root.classList.add('slowmo'); edge.classList.add('on'); }
    card.classList.add('flip');
    host.sfx(r >= 3 ? 'flipRare' : 'flip');
    if (r >= 3 && !quick) burst(card, D.RARITY[r].color, slow ? 22 : 12, host, { dist: slow ? 110 : 70, confetti: true });
    await tl.wait(quick ? 0 : slow ? 900 : r >= 3 ? 400 + STAGGER : STAGGER);
    root.classList.remove('slowmo');
  }
  // skipped or done: every card face up, the summary in
  for (const card of cards) card.classList.add('flip', 'settled');
  finished = true;
  skip.hidden = true;
  summary.hidden = false;
  summary.animate?.([{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: quick ? 80 : 320, easing: EASE_POP });
  host.sfx('claim');
  await ended;
}
