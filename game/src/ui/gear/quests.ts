/**
 * Quests (UI spec §8): Daily and Weekly tabs, rows sorted claimable -> in progress -> claimed, a Claim tap per quest with the
 * reward fly-out, and the all-done chest. Reset countdowns come from the injected trusted time (host.now(): GET /__time).
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { GearCtx, GearState, Res } from '../../core/gear-data';
import type { Rng } from '../../core/api';
import { claimBonus, claimQuest, questText, refresh } from '../../core/daily';
import { btn, press, type UiCtx } from './common';
import { burst, flyTo, replay } from './fx';
import { countdown, msToMidnight, msToWeek } from './format';
import { questOrder } from './model';
import { bar, keyed, rewardChips, setBar, tabs, wallet, type Sheet } from './sheet';
import type { GearUiHost } from './host';

type Kind = 'daily' | 'weekly';

/** Every claim refreshes first (design §8: refresh before any claim), in the same run: one save, one notify. */
export const withRefresh = <T>(host: GearUiHost, fn: (g: GearState, ctx: GearCtx, rng: Rng) => Res<T>) =>
  (g: GearState, ctx: GearCtx, rng: Rng): Res<T> => {
    const pre = refresh(g, host.now(), ctx, rng);
    const r = fn(g, ctx, rng);
    return { ...r, events: [...pre.events, ...r.events], gold: (pre.gold ?? 0) + (r.gold ?? 0) };
  };

/** Fly each reward chip of a row to its counter. */
export function flyRewards(c: UiCtx, chips: HTMLElement, rewards: readonly D.Reward[]): void {
  Array.from(chips.querySelectorAll<HTMLElement>('.gx-rchip .gx-ico')).forEach((ic, i) => {
    const r = rewards[i];
    flyTo(ic, c.target(r?.t === 'cur' ? r.cur : r?.t === 'gem' ? 'gem' : 'item'), c.host);
  });
}

export function openQuests(c: UiCtx, s: Sheet, arg?: string): void {
  const { host } = c;
  let kind: Kind = arg === 'weekly' ? 'weekly' : 'daily';
  const upWallet = wallet(host, s.aside, ['skyglass', 'glimmer', 'keys']);
  const t = tabs(s.body, [['daily', 'Daily'], ['weekly', 'Weekly']], (v) => { kind = v; s.update(); }, 'gx-quests-tab');
  const timer = h('p', { class: 'gx-timer', tid: 'gx-quests-timer' });
  const list = h('div', { class: 'gx-qlist', tid: 'gx-quest-list' });
  const chestIco = h('div', { class: 'gx-chest' }, h('i', { class: 'gx-lid' }), h('i', { class: 'gx-box' }), h('i', { class: 'gx-lock' }));
  const chestTxt = h('div', { class: 'gx-chesttxt' }, h('b', {}), h('span', {}));
  const chestRew = h('div', {});
  const chest = h('button', { class: 'gx-chestrow', tid: 'gx-quest-chest' }, chestIco, chestTxt, chestRew);
  s.body.append(timer, list, chest);
  let last: Kind | null = null;

  press(host, chest, () => {
    const res = c.act(withRefresh(host, (g, ctx, rng) => claimBonus(g, kind, ctx, rng)), null);
    if (!res.ok) return;
    host.sfx('chest');
    chest.classList.add('open');
    burst(chestIco, '#ffd45c', 18, host, { dist: 90, confetti: true });
    flyRewards(c, chestRew, kind === 'daily' ? D.DAILY_BONUS : D.WEEKLY_BONUS);
  }, null);

  s.update = () => {
    const g = host.gear();
    upWallet();
    t.set(kind);
    const now = host.now();
    const qs = kind === 'daily' ? g.daily.quests : g.daily.weekly;
    t.badge('daily', g.daily.quests.filter((q) => !q.claimed && q.progress >= q.target).length);
    t.badge('weekly', g.daily.weekly.filter((q) => !q.claimed && q.progress >= q.target).length);
    setText(timer, kind === 'daily' ? `New quests in ${countdown(msToMidnight(now.now, now.tz))}` : `New weekly quests in ${countdown(msToWeek(now.now, now.tz))} (Monday)`);
    if (last !== kind) list.replaceChildren();
    last = kind;
    keyed(list, questOrder(qs).map((i) => `${kind}${g.daily.day}-${i}`), (key) => {
      const i = Number(String(key).split('-').pop());
      const text = h('b', { class: 'gx-qtext' });
      const pb = bar(0, '');
      const rw = h('div', {});
      const claim = btn('Claim', 'primary claim', `gx-quest-claim-${kind}-${i}`);
      const done = h('span', { class: 'gx-qdone', 'aria-label': 'Claimed' }, '✓');
      const row = h('div', { class: 'gx-qrow', tid: `gx-quest-${kind}-${i}` }, h('div', { class: 'gx-qmain' }, text, pb, rw), claim, done);
      press(host, claim, () => {
        const q = (kind === 'daily' ? host.gear().daily.quests : host.gear().daily.weekly)[i];
        const rewards = kind === 'daily' ? D.dailyReward(D.progressBand(host.ctx().bestFloor), D.QUESTS[q.id].group) : D.WEEKLY_REWARD;
        const res = c.act(withRefresh(host, (gg, ctx, rng) => claimQuest(gg, kind, i, ctx, rng)), null);
        if (!res.ok) return;
        host.sfx('claim');
        replay(row, 'gx-claimed');
        flyRewards(c, rw, rewards);
      }, null);
      return row;
    }, (row, key) => {
      const i = Number(String(key).split('-').pop());
      const q = qs[i];
      if (!q) return;
      const ready = !q.claimed && q.progress >= q.target;
      row.classList.toggle('ready', ready);
      row.classList.toggle('claimed', q.claimed);
      setText(row.querySelector('.gx-qtext')!, questText(q, kind));
      setBar(row.querySelector('.gx-bar') as HTMLElement, q.progress / q.target, `${Math.floor(q.progress).toLocaleString('en-US')} / ${q.target.toLocaleString('en-US')}`);
      const rw = row.querySelector('.gx-qmain > div:last-child') as HTMLElement;
      if (!rw.childElementCount) rw.append(rewardChips(host, kind === 'daily' ? D.dailyReward(D.progressBand(host.ctx().bestFloor), D.QUESTS[q.id].group) : D.WEEKLY_REWARD));
      (row.querySelector('.gx-btn') as HTMLElement).hidden = !ready;
      (row.querySelector('.gx-qdone') as HTMLElement).hidden = !q.claimed;
    });
    if (!qs.length) list.replaceChildren(h('p', { class: 'gx-empty' }, 'Quests arrive with the next daily reset.'));
    // the all-done chest
    const all = qs.length > 0 && qs.every((q) => q.claimed);
    const taken = kind === 'daily' ? g.daily.bonus : g.daily.weeklyBonus;
    chest.disabled = !all || taken;
    chest.classList.toggle('ready', all && !taken);
    chest.classList.toggle('open', taken);
    setText(chestTxt.children[0], kind === 'daily' ? 'Daily chest' : 'Weekly chest');
    setText(chestTxt.children[1], taken ? 'Opened. Come back after the reset.' : all ? 'Tap to open!' : `Claim all ${qs.length} quests to open (${qs.filter((q) => q.claimed).length} / ${qs.length})`);
    if (chestRew.dataset.k !== kind) { chestRew.dataset.k = kind; chestRew.replaceChildren(rewardChips(host, kind === 'daily' ? D.DAILY_BONUS : D.WEEKLY_BONUS)); }
  };
  s.update();
  // countdown ticks once a second while open
  const tick = setInterval(() => { if (!s.el.isConnected) clearInterval(tick); else { const now = host.now(); setText(timer, kind === 'daily' ? `New quests in ${countdown(msToMidnight(now.now, now.tz))}` : `New weekly quests in ${countdown(msToWeek(now.now, now.tz))} (Monday)`); } }, 1000);
  s.onClose = () => clearInterval(tick);
}
