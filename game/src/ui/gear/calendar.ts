/**
 * Login calendar pop-up (UI spec §9): a centred card, "Day 9 of 28", the streak flame and multiplier, a 7 x 4 grid (claimed
 * checks, today's pulsing ring, later days dimmed, Skyheart days 7/14/21/28 with a pink-gold corner gem, day 28 the Legendary
 * finale), the 1st-of-the-month ribbon, lifetime milestones, and the claim: the cell flips and its rewards fly to their counters.
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import { claimLogin, loginView } from '../../core/daily';
import { icon } from './art';
import { btn, press, type UiCtx } from './common';
import { burst, replay } from './fx';
import { countdown, msToMidnight, rewardChip } from './format';
import { flyRewards } from './quests';
import { bar, rewardChips, type Sheet } from './sheet';

const MILESTONES = [30, 100, 365, 1000];

export function openCalendar(c: UiCtx, s: Sheet): void {
  const { host } = c;
  s.el.classList.add('gx-calsheet');
  const flame = h('div', { class: 'gx-streak', tid: 'gx-cal-streak' }, h('i', { class: 'gx-flame', 'aria-hidden': 'true' }), h('b', {}), h('span', {}));
  const ribbon = h('div', { class: 'gx-ribbon2', tid: 'gx-cal-month' }, icon(host, 'cur-skyhearts'), h('span', {}, `+${(D.MONTH_FIRST[0] as { n: number }).n} Skyhearts today: the 1st of the month!`));
  const grid = h('div', { class: 'gx-calgrid', tid: 'gx-cal-grid' });
  const cells = D.LOGIN.map((rw, i) => {
    const sh = rw.find((r) => r.t === 'cur' && r.cur === 'skyhearts');
    const main = sh ?? rw.find((r) => r.t === 'item') ?? rw[rw.length - 1];
    const chip = rewardChip(main);
    const ic = icon(host, chip.icon);
    if (chip.rarity !== undefined) ic.style.color = `var(--r${chip.rarity})`;
    const cell = h('button', { class: `gx-day ${sh ? 'heart' : ''} ${i === 27 ? 'finale' : ''}`, tid: `gx-cal-day-${i + 1}`, 'aria-label': `Day ${i + 1}` },
      h('span', { class: 'gx-dn' }, String(i + 1)), ic, h('span', { class: 'gx-damt' }, chip.text), h('i', { class: 'gx-dcheck', 'aria-hidden': 'true' }));
    press(host, cell, () => { pick = i; draw(); if (cell.classList.contains('today')) void claim(); });
    grid.append(cell);
    return cell;
  });
  const detail = h('div', { class: 'gx-caldetail', tid: 'gx-cal-detail' });
  const claimBtn = btn('Claim', 'primary wide claim', 'gx-cal-claim');
  const later = h('p', { class: 'gx-timer', tid: 'gx-cal-later' });
  const life = h('div', { class: 'gx-life' });
  s.body.append(flame, ribbon, grid, detail, life);
  s.foot.hidden = false;
  s.el.classList.add('gx-has-foot');
  s.foot.append(claimBtn, later);
  let pick = -1, busy = false;

  const claim = async () => {
    if (busy) return;
    const v = loginView(host.gear());
    if (!v.canClaim) return;
    busy = true;
    const idx = v.cycleDay - 1;
    const cell = cells[idx];
    const res = c.act((g, ctx, rng) => claimLogin(g, host.now(), ctx, rng), null);
    busy = false;
    if (!res.ok) { draw(); return; }
    host.sfx('claim');
    replay(cell, 'gx-cflip');
    burst(cell, D.LOGIN[idx].some((r) => r.t === 'cur' && r.cur === 'skyhearts') ? '#ff7eb6' : '#ffd45c', 14, host, { dist: 70, confetti: idx === 27 });
    const rw = rewardChips(host, [...D.LOGIN[idx], ...(v.monthFirst ? D.MONTH_FIRST : [])]);
    rw.classList.add('gx-ghost');
    cell.append(rw);
    flyRewards(c, rw, [...D.LOGIN[idx], ...(v.monthFirst ? D.MONTH_FIRST : [])]);
    setTimeout(() => rw.remove(), 600);
    pick = -1;
    draw();
  };
  press(host, claimBtn, () => void claim(), null);

  const draw = () => {
    const g = host.gear();
    const v = loginView(g);
    s.setTitle(`Day ${v.cycleDay} of ${D.LOGIN_DAYS}`);
    const mult = D.streakMult(v.streak);
    setText(flame.children[1], `x${mult.toFixed(2)}`);
    setText(flame.children[2], `${v.streak}-day streak${v.streak >= D.STREAK_MAX ? ' (max bonus)' : ''}`);
    flame.classList.toggle('hot', v.streak >= 3);
    ribbon.hidden = !(v.monthFirst && v.canClaim);
    v.days.forEach((d, i) => {
      const cell = cells[i];
      cell.classList.toggle('claimed', d.state === 'claimed');
      cell.classList.toggle('today', d.state === 'today');
      cell.classList.toggle('later', d.state === 'later');
      cell.classList.toggle('picked', i === pick);
    });
    const show = pick >= 0 ? pick : v.cycleDay - 1;
    detail.replaceChildren(h('b', {}, `Day ${show + 1}${show === v.cycleDay - 1 ? (v.canClaim ? ' · today' : ' · claimed') : ''}`),
      rewardChips(host, [...D.LOGIN[show], ...(show === v.cycleDay - 1 && v.monthFirst && v.canClaim ? D.MONTH_FIRST : [])], mult));
    claimBtn.hidden = !v.canClaim;
    setText(claimBtn, `Claim day ${v.cycleDay}`);
    later.hidden = v.canClaim;
    const now = host.now();
    setText(later, `Come back tomorrow · next reward in ${countdown(msToMidnight(now.now, now.tz))}`);
    const days = g.metrics.loginDays ?? 0;
    const next = MILESTONES.find((m) => m > days) ?? MILESTONES[MILESTONES.length - 1];
    life.replaceChildren(h('span', { class: 'gx-lbl' }, 'Lifetime'), bar(days / next, `${days} / ${next} logins · Old Friend ${['I', 'II', 'III', 'IV'][MILESTONES.indexOf(next)]}`));
  };
  s.update = draw;
  draw();
  const tick = setInterval(() => { if (!s.el.isConnected) clearInterval(tick); else if (!later.hidden) { const now = host.now(); setText(later, `Come back tomorrow · next reward in ${countdown(msToMidnight(now.now, now.tz))}`); } }, 1000);
  s.onClose = () => clearInterval(tick);
}
