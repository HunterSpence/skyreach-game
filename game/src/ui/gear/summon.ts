/**
 * Summons (UI spec §11; video lane V1: a physical altar, the ticket cost, a pity bar, a skip toggle). Our own altar: the
 * Starcall Altar. Two banners (Skyward, Featured), x1 / x10 with their cost, the pity counters, the full odds sheet. The reveal
 * (reveal.ts) is code-split. Earned currency only: there is no purchase flow anywhere.
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { BannerId } from '../../core/gear-data';
import { canPay } from '../../core/gear';
import { oddsDetail, pull, pullCost } from '../../core/gacha';
import { icon } from './art';
import { btn, press, type UiCtx } from './common';
import { countdown, curIcon, CUR_NAME, fmtNum, msToWeek, odds } from './format';
import { pityLeft } from './model';
import { wallet, type Sheet } from './sheet';

let banner: BannerId = 'standard';
let skipReveal = false;

export function openSummon(c: UiCtx, s: Sheet, arg?: string): void {
  const { host } = c;
  if (arg === 'featured' || arg === 'standard') banner = arg;
  const upWallet = wallet(host, s.aside, ['skyglass', 'sigils', 'skyhearts']);
  s.el.classList.add('gx-summonsheet');
  const cards = h('div', { class: 'gx-banners', tid: 'gx-banners' });
  const mk = (id: BannerId) => {
    const altar = h('div', { class: 'gx-altar', 'aria-hidden': 'true' }, h('i', { class: 'gx-altar-ring' }), h('i', { class: 'gx-altar-ring two' }), h('i', { class: 'gx-altar-core' }), h('i', { class: 'gx-altar-base' }));
    const tag = h('span', { class: 'gx-btag' });
    const title = h('b', { class: 'gx-btitle' });
    const sub = h('span', { class: 'gx-bsub' });
    const show = h('div', { class: 'gx-bshow' });
    const el = h('button', { class: `gx-banner ${id}`, tid: `gx-banner-${id}`, 'data-b': id }, altar, show, h('div', { class: 'gx-btxt' }, tag, title, sub));
    press(host, el, () => { banner = id; s.update(); });
    cards.append(el);
    return { el, tag, title, sub, show };
  };
  const B = { standard: mk('standard'), featured: mk('featured') };
  const dots = h('div', { class: 'gx-pager' }, h('i', {}), h('i', {}));
  const pityE = h('div', { class: 'gx-pity', tid: 'gx-pity-epic' }, h('span', {}), h('div', { class: 'gx-track' }, h('i', { class: 'gx-fill' })));
  const pityL = h('div', { class: 'gx-pity legend', tid: 'gx-pity-legend' }, h('span', {}), h('div', { class: 'gx-track' }, h('i', { class: 'gx-fill' })));
  const one = h('button', { class: 'gx-btn primary pull', tid: 'gx-pull-1' }, h('b', {}, 'Summon x1'), h('span', { class: 'gx-pcost' }));
  const ten = h('button', { class: 'gx-btn primary pull ten', tid: 'gx-pull-10' }, h('b', {}, 'Summon x10'), h('span', { class: 'gx-pcost' }));
  const skip = h('button', { class: 'gx-switch', role: 'switch', tid: 'gx-skip-reveal' }, h('i', {}), h('span', {}, 'Quick reveal'));
  const oddsBtn = h('button', { class: 'gx-pill', tid: 'gx-odds' }, 'Odds & rules');
  const note = h('p', { class: 'gx-note' });
  s.body.append(cards, dots, h('div', { class: 'gx-pities' }, pityE, pityL), h('div', { class: 'gx-pullrow' }, one, ten), h('div', { class: 'gx-row2 tight' }, skip, oddsBtn), note);
  press(host, skip, () => { skipReveal = !skipReveal; s.update(); });
  press(host, oddsBtn, () => oddsSheet(c, banner));
  const doPull = async (count: 1 | 10) => {
    const res = c.act((g, ctx, rng) => pull(g, banner, count, ctx, rng), null);
    if (!res.ok || !res.value) return;
    const { reveal } = await import('./reveal');
    await reveal(c, res.value, res.events, { quick: skipReveal, again: () => { const g = host.gear(); if (canPay(g, costOf(g, banner, count))) void doPull(count); } });
  };
  press(host, one, () => void doPull(1), null);
  press(host, ten, () => void doPull(10), null);
  cards.addEventListener('scroll', () => {
    const i = Math.round(cards.scrollLeft / Math.max(1, cards.scrollWidth - cards.clientWidth));
    const want: BannerId = i ? 'featured' : 'standard';
    if (want !== banner && cards.scrollWidth > cards.clientWidth + 4) { banner = want; s.update(); }
  }, { passive: true });

  s.update = () => {
    const g = host.gear();
    upWallet();
    const week = g.daily.week;
    const feat = D.featuredFor(week);
    const now = host.now();
    for (const id of ['standard', 'featured'] as BannerId[]) {
      const b = B[id];
      b.el.setAttribute('aria-pressed', String(id === banner));
      setText(b.title, id === 'standard' ? 'Skyward Summon' : `Featured: ${D.SETS[feat.set].name}`);
      setText(b.tag, id === 'standard' ? 'Starcall Altar' : `Rotates in ${countdown(msToWeek(now.now, now.tz))}`);
      setText(b.sub, id === 'standard' ? 'Every rarity from Uncommon up. Free pull every day.' : `${D.UNIQUES[feat.unique].name} rate-up · 75% of Rare+ are ${D.SETS[feat.set].name} pieces`);
      b.show.replaceChildren(...(id === 'featured' ? [icon(host, `gear-${feat.unique}`, 'gx-bshow-u'), icon(host, `set-${feat.set}`, 'gx-bshow-s')] : [icon(host, 'sigil', 'gx-bshow-u')]));
      if (id === 'featured') b.show.style.color = D.RARITY[4].color;
    }
    (dots.children[0] as HTMLElement).classList.toggle('on', banner === 'standard');
    (dots.children[1] as HTMLElement).classList.toggle('on', banner === 'featured');
    const p = g.pity[banner];
    const left = pityLeft(p);
    setText(pityE.children[0], `Epic or better guaranteed within ${left.epic} pull${left.epic === 1 ? '' : 's'}`);
    (pityE.querySelector('.gx-fill') as HTMLElement).style.transform = `scaleX(${p.sinceEpic / D.PITY.epic})`;
    setText(pityL.children[0], `Legendary guaranteed within ${left.legend}${banner === 'featured' && p.guaranteed ? ' · next is the featured unique' : ''}`);
    (pityL.querySelector('.gx-fill') as HTMLElement).style.transform = `scaleX(${p.sinceLegend / D.PITY.legendHard})`;
    for (const [b, n] of [[one, 1], [ten, 10]] as const) {
      const c1 = pullCost(g, banner, n);
      const cost = b.querySelector('.gx-pcost') as HTMLElement;
      const parts: HTMLElement[] = [];
      if (c1.free) parts.push(h('span', { class: 'free' }, 'FREE today'));
      if (c1.sigils) parts.push(h('span', {}, icon(host, 'sigil'), `${c1.sigils}`));
      if (c1.n) parts.push(h('span', {}, icon(host, curIcon(c1.cur)), fmtNum(c1.n)));
      cost.replaceChildren(...parts);
      b.disabled = !canPay(g, costOf(g, banner, n));
      b.classList.toggle('freebie', !!c1.free);
    }
    skip.setAttribute('aria-checked', String(skipReveal));
    setText(note, banner === 'standard'
      ? `Summon Sigils are used first, then ${CUR_NAME.skyglass} (100 each, 1,000 for x10). Skyglass comes from quests, the calendar and trophies.`
      : `Featured pulls cost ${CUR_NAME.skyhearts}: 1 each, ${D.BANNER.featured.ten} for x10. Its pity counters are separate and carry over between rotations.`);
  };
  s.update();
  requestAnimationFrame(() => { if (banner === 'featured') cards.scrollLeft = cards.scrollWidth; });
}

const costOf = (g: D.GearState, b: BannerId, n: 1 | 10): [D.Currency, number][] => { const c = pullCost(g, b, n); return [['sigils', c.sigils], [c.cur, c.n]]; };

/** Every published rate: by rarity (base and with pity), per slot kind, per unique, and the rules in plain words. */
function oddsSheet(c: UiCtx, b: BannerId): void {
  const { host } = c;
  const s = c.layer.open({ id: 'odds', title: b === 'standard' ? 'Skyward odds' : 'Featured odds' });
  const o = oddsDetail(b, host.gear().daily.week);
  const row = (cells: (string | HTMLElement)[], cls = '') => h('div', { class: `gx-orow ${cls}` }, ...cells.map((x) => (typeof x === 'string' ? h('span', {}, x) : x)));
  s.body.append(
    h('p', { class: 'gx-note' }, 'Every rate here is exact. "With pity" is the long-run share once the guarantees are counted.'),
    row(['Rarity', 'Base', 'With pity'], 'head'),
    ...[1, 2, 3, 4].map((r) => row([h('b', { 'data-r': r, class: 'gx-rname' }, D.RARITY[r].name), odds(o.base[r]), odds(o.effective[r])])),
    h('p', { class: 'gx-split' }, `One Legendary every ${o.perLegend.toFixed(2)} pulls on average. Never Common; Celestial gear is forged, never summoned.`),
    h('p', { class: 'gx-lbl' }, 'Rules'),
    h('ul', { class: 'gx-rules' },
      h('li', {}, `Epic or better is guaranteed within every ${D.PITY.epic} pulls.`),
      h('li', {}, `From pull ${D.PITY.legendSoft} without a Legendary, its chance rises ${Math.round(D.PITY.softStep * 100)}% per pull; pull ${D.PITY.legendHard} is always Legendary.`),
      h('li', {}, `Each slot kind is equally likely (${odds(o.perKind)} each).`),
      ...(o.featured ? [h('li', {}, `A Legendary is the featured ${D.UNIQUES[o.featured.unique].name} 50% of the time; after a miss, the next Legendary is guaranteed to be it. ${Math.round(D.FEATURED_SET_RATE * 100)}% of Rare and better pulls are ${D.SETS[o.featured.set].name} pieces.`)] : []),
      h('li', {}, `A unique you already own turns into ${D.DUPE_DUST.glimmer} Glimmer + ${D.DUPE_DUST.starsilver} Starsilver (Echo).`)),
    h('p', { class: 'gx-lbl' }, 'Each unique (chance per pull)'),
    ...o.uniques.map((u) => row([h('span', { class: 'gx-uname' }, icon(host, `gear-${u.id}`), D.UNIQUES[u.id].name), odds(u.p)], 'two')),
  );
}
