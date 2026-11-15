/**
 * Sky Caches (UI spec §12): three grades with counts, open one or auto-open with a stop filter, the cache level card with the
 * odds now and at the next level side by side; the opening: the chest shakes (build-up), the lid lifts, a rarity beam rises,
 * the item pops (settle). Weekly trader (§14): offers with weekly caps and the Monday restock countdown. Code-split.
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { CacheGrade, Rarity } from '../../core/gear-data';
import { cacheOdds, itemName, openCache, openCaches, upgradeCacheLevel, canPay } from '../../core/gear';
import { trade } from '../../core/daily';
import { icon } from './art';
import { btn, press, tile, type UiCtx } from './common';
import { burst, calm, flyTo, replay, Timeline } from './fx';
import { countdown, msToWeek, odds, rewardChip } from './format';
import { costChip, wallet, type Sheet } from './sheet';

let grade: CacheGrade = 'drift';
let stopAt: Rarity = 3;

export function openCachesScreen(c: UiCtx, s: Sheet): void {
  const { host } = c;
  s.el.classList.add('gx-cachesheet');
  const upWallet = wallet(host, s.aside, ['keys', 'glimmer']);
  const picks = h('div', { class: 'gx-cachepick' }, ...D.CACHE_GRADES.map((gr) => {
    const b = h('button', { class: `gx-cachetile ${gr}`, tid: `gx-cache-${gr}`, 'data-g': gr }, icon(host, `cache-${gr}`), h('b', {}, D.CACHE[gr].name), h('span', { class: 'gx-ccount' }));
    press(host, b, () => { grade = gr; s.update(); });
    return b;
  }));
  const chest = h('div', { class: 'gx-chest big' }, h('i', { class: 'gx-lid' }), h('i', { class: 'gx-box' }), h('i', { class: 'gx-lock' }));
  const result = h('div', { class: 'gx-cresult', tid: 'gx-cache-result' });
  const stage = h('div', { class: 'gx-cstage', tid: 'gx-cache-stage' }, h('i', { class: 'gx-cbeam2' }), chest, result);
  const oddsBox = h('div', { class: 'gx-codds', tid: 'gx-cache-odds' });
  const lvl = h('div', { class: 'gx-clevel' });
  const stopRow = h('div', { class: 'gx-chiprow wrap' });
  const open1 = btn('Open', 'primary', 'gx-cache-open');
  const auto = btn('Auto-open', 'secondary', 'gx-cache-auto');
  s.body.append(picks, stage, h('div', { class: 'gx-row2' }, auto, open1), h('p', { class: 'gx-lbl' }, 'Auto-open stops at'), stopRow, oddsBox, lvl);
  let busy = false;
  const show = async (fn: Parameters<UiCtx['act']>[0]) => {
    if (busy) return;
    busy = true;
    const quick = calm(host);
    const tl = new Timeline();
    result.replaceChildren();
    stage.classList.remove('opened');
    stage.classList.add('shake');
    host.sfx('strike');
    await tl.wait(quick ? 0 : 520);
    const res = c.act(fn as (g: D.GearState, ctx: D.GearCtx, rng: () => number) => D.Res<D.Item | null>, null);
    stage.classList.remove('shake');
    busy = false;
    if (!res.ok && !res.events.length) return;
    const it = res.value;
    const r = it?.rarity ?? 0;
    stage.dataset.r = String(r);
    host.sfx(r >= 3 ? 'flipRare' : 'chest');
    replay(stage, 'opened');
    const opened = res.events.filter((e) => e.t === 'cache' && e.n < 0).length;
    if (it) {
      const t = tile(host, it, { size: 'lg' });
      result.replaceChildren(t, h('b', { 'data-r': r, class: 'gx-cname' }, itemName(it)), h('span', { class: 'gx-muted' }, `${D.RARITY[r].name}${opened > 1 ? ` · after ${opened} caches` : ''}`));
      press(host, t, () => void c.open('item', it.id));
      burst(stage, D.RARITY[r].color, r >= 3 ? 20 : 10, host, { dist: 90, confetti: r >= 3 });
    } else result.replaceChildren(h('b', {}, opened ? `Opened ${opened} caches` : 'Salvaged on arrival'), h('span', { class: 'gx-muted' }, 'No stop item found: everything went to your bag.'));
  };
  press(host, open1, () => void show((g, ctx, rng) => openCache(g, grade, ctx, rng)), null);
  press(host, auto, () => void show((g, ctx, rng) => openCaches(g, grade, 50, { rarity: stopAt }, ctx, rng)), null);

  s.update = () => {
    const g = host.gear();
    upWallet();
    for (const b of Array.from(picks.children) as HTMLElement[]) {
      b.setAttribute('aria-pressed', String(b.dataset.g === grade));
      setText(b.querySelector('.gx-ccount')!, `x${g.caches[b.dataset.g as CacheGrade]}`);
    }
    chest.dataset.g = grade;
    const can = g.caches[grade] > 0 && g.wallet.keys > 0;
    open1.disabled = auto.disabled = !can;
    setText(open1, g.caches[grade] < 1 ? 'No caches' : g.wallet.keys < 1 ? 'No keys' : 'Open · 1 key');
    stopRow.replaceChildren(...([2, 3, 4] as Rarity[]).map((r) => {
      const b = h('button', { class: 'gx-chip', 'data-r': r, tid: `gx-cache-stop-${r}`, 'aria-pressed': String(stopAt === r) }, `${D.RARITY[r].name}+`);
      press(host, b, () => { stopAt = r; s.update(); });
      return b;
    }));
    const o = cacheOdds(g.cacheLevel, grade);
    oddsBox.replaceChildren(h('div', { class: 'gx-orow head' }, h('span', {}, 'Rarity'), h('span', {}, `Level ${g.cacheLevel}`), h('span', {}, o.next ? `Level ${g.cacheLevel + 1}` : 'Max')),
      ...[0, 1, 2, 3, 4].filter((r) => o.now[r] > 0).map((r) => h('div', { class: 'gx-orow' }, h('b', { class: 'gx-rname', 'data-r': r }, D.RARITY[r].name), h('span', {}, odds(o.now[r])),
        h('span', { class: o.next && o.next[r] > o.now[r] ? 'up' : '' }, o.next ? odds(o.next[r]) : '—'))));
    lvl.replaceChildren();
    if (g.cacheLevel < D.CACHE_LEVEL_MAX) {
      const cost = D.cacheLevelCost(g.cacheLevel);
      const opened = g.metrics.cacheOpen ?? 0;
      const up = btn(`Raise to level ${g.cacheLevel + 1}`, 'secondary', 'gx-cache-level');
      up.disabled = opened < cost.opened || !canPay(g, [['glimmer', cost.glimmer]]);
      press(host, up, () => c.act((gg) => upgradeCacheLevel(gg), 'success'), null);
      lvl.append(h('p', { class: 'gx-split' }, `Cache level ${g.cacheLevel}: caches opened ${Math.min(opened, cost.opened)} / ${cost.opened}`), costChip(host, g, 'glimmer', cost.glimmer), up);
    } else lvl.append(h('p', { class: 'gx-split' }, `Cache level ${g.cacheLevel} (max).`));
  };
  s.update();
}
export function openTrader(c: UiCtx, s: Sheet): void {
  const { host } = c;
  s.el.classList.add('gx-tradersheet');
  const upWallet = wallet(host, s.aside, ['glimmer', 'starsilver']);
  const timer = h('p', { class: 'gx-timer', tid: 'gx-trader-timer' });
  const list = h('div', { class: 'gx-stack', tid: 'gx-trader-list' });
  s.body.append(timer, list);
  s.update = () => {
    const g = host.gear();
    upWallet();
    const now = host.now();
    setText(timer, `Restocks Monday · in ${countdown(msToWeek(now.now, now.tz))}`);
    const bought = g.trader.week === g.daily.week ? g.trader.bought : {};
    list.replaceChildren(...D.TRADER.map((o) => {
      const left = o.cap - (bought[o.id] ?? 0);
      const chip = rewardChip(o.get);
      const gi = icon(host, chip.icon);
      const buy = btn(left > 0 ? 'Trade' : 'Sold out', 'primary', `gx-trade-${o.id}`);
      buy.disabled = left <= 0 || !canPay(g, o.give);
      press(host, buy, () => {
        flyTo(gi, c.target(o.get.t === 'cur' ? o.get.cur : 'item'), host); // before the run: the list re-renders after it
        c.act((gg, ctx, rng) => trade(gg, o.id, ctx, rng), 'coin');
      }, null);
      return h('div', { class: `gx-offer ${left <= 0 ? 'out' : ''}` }, h('div', { class: 'gx-offg' }, gi, h('b', {}, chip.title)), h('div', { class: 'gx-offtxt' }, h('div', { class: 'gx-costs' }, ...o.give.map(([cur, n]) => costChip(host, g, cur, n))),
        h('span', {}, `${left} / ${o.cap} left this week`)), buy);
    }));
  };
  s.update();
}
