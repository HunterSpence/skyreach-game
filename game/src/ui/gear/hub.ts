/**
 * The live-ops hub (video lane V1: a mode picker of full-width banner cards with timers and currency chips) and the
 * Skyhearts popover (UI spec §1: balance, where they come from, what they buy).
 */
import { h } from '../dom';
import * as D from '../../core/gear-data';
import { claimableCount } from '../../core/achievements';
import { loginView } from '../../core/daily';
import { codexCount } from '../../core/gear';
import { forgeList } from '../../core/forge';
import { icon } from './art';
import { press, type UiCtx } from './common';
import { countdown, fmtNum, msToMidnight, msToWeek } from './format';
import type { GearScreen } from './host';
import type { Sheet } from './sheet';

export function openHub(c: UiCtx, s: Sheet): void {
  const { host } = c;
  s.el.classList.add('gx-hubsheet');
  const list = h('div', { class: 'gx-hublist', tid: 'gx-hub' });
  s.body.append(list);
  s.update = () => {
    const g = host.gear(), now = host.now();
    const day = countdown(msToMidnight(now.now, now.tz)), week = countdown(msToWeek(now.now, now.tz));
    const dq = g.daily.quests, wq = g.daily.weekly;
    const ready = (qs: D.QuestState[]) => qs.filter((q) => !q.claimed && q.progress >= q.target).length;
    const forgeReady = forgeList(g, host.ctx()).filter((f) => f.canCraft).length;
    const v = loginView(g);
    const feat = D.featuredFor(g.daily.week);
    const cards: [GearScreen, string, string, string, string, number | string, string?][] = [
      ['summon', 'summon', 'Summon', g.daily.freePull ? 'Your free pull is ready' : `Featured: ${D.SETS[feat.set].name} + ${D.UNIQUES[feat.unique].name}`, `rotates in ${week}`, g.daily.freePull ? 'FREE' : 0, 'standard'],
      ['calendar', 'hud-calendar', 'Login calendar', v.canClaim ? `Day ${v.cycleDay} is waiting` : `Day ${v.cycleDay} claimed · streak ${v.streak}`, v.canClaim ? 'claim now' : `next in ${day}`, v.canClaim ? '!' : 0],
      ['quests', 'quests', 'Daily quests', `${dq.filter((q) => q.claimed).length} / ${dq.length} claimed`, `resets in ${day}`, ready(dq), 'daily'],
      ['quests', 'quests', 'Weekly quests', `${wq.filter((q) => q.claimed).length} / ${wq.length} claimed`, `resets in ${week}`, ready(wq), 'weekly'],
      ['caches', 'cache-gale', 'Sky Caches', `${g.caches.drift + g.caches.gale + g.caches.zenith} caches · ${g.wallet.keys} keys`, `level ${g.cacheLevel}`, 0],
      ['forge', 'forge', 'Forge', forgeReady ? `${forgeReady} recipe${forgeReady === 1 ? '' : 's'} ready` : 'Craft Epic, Legendary and Celestial weapons', `${g.stageFirsts.length} stage bosses down`, forgeReady],
      ['trader', 'trader', 'Weekly trader', 'Keys, Sigils, Starsilver and a Skyheart', `restocks in ${week}`, 0],
      ['trophies', 'trophy-gold', 'Trophies', `${Object.values(g.trophies).filter((x) => x === 2).length} / ${D.TROPHIES.length} claimed`, 'titles and name colours', claimableCount(g)],
      ['gems', 'hud-gempouch', 'Gem codex', `${codexCount(g)} / 48 found`, 'from bosses only', 0],
    ];
    list.replaceChildren(...cards.map(([scr, ic, title, sub, timer, badge, arg]) => {
      const b = h('button', { class: `gx-hubcard ${scr}`, tid: `gx-hub-${scr}${arg ? `-${arg}` : ''}` }, icon(host, ic),
        h('div', { class: 'gx-hubtxt' }, h('div', { class: 'gx-hubtitle' }, h('b', {}, title),
          badge ? h('i', { class: `gx-inbadge ${badge === '!' ? 'dot' : ''}` }, badge === '!' ? '' : String(badge)) : null), h('span', {}, sub)),
        h('span', { class: 'gx-hubtimer' }, timer));
      press(host, b, () => void c.open(scr, arg));
      return b;
    }));
  };
  s.update();
}

const SOURCES = ['Login calendar days 7, 14, 21 and 28', 'The 1st of every month (+3)', 'First kill of each stage boss', 'Gold and Platinum trophies', 'All weekly quests done (+2)', 'The weekly trader (1 a week)'];
export function openSkyhearts(c: UiCtx, s: Sheet): void {
  const { host } = c;
  s.el.classList.add('gx-skysheet');
  const n = h('b', { class: 'gx-skyn', tid: 'gx-skyhearts-balance' });
  s.body.append(h('div', { class: 'gx-skytop' }, icon(host, 'cur-skyhearts', 'gx-skyico'), n),
    h('p', { class: 'gx-note' }, 'Skyhearts are the rare currency. They are never sold: you earn them.'),
    h('p', { class: 'gx-lbl' }, 'Where they come from'), h('ul', { class: 'gx-rules' }, ...SOURCES.map((x) => h('li', {}, x))),
    h('p', { class: 'gx-lbl' }, 'What they buy'));
  const links: [GearScreen, string, string?][] = [['summon', `Featured summons: 1 each, ${D.BANNER.featured.ten} for x10`, 'featured'], ['forge', 'Forge recipes (Legendary and Celestial)'],
    ['enchant', 'Ward: a certain enchant from +7'], ['inventory', `An extra gem socket (${D.EXTRA_SOCKET_SKYHEARTS})`]];
  s.body.append(h('div', { class: 'gx-stack' }, ...links.map(([scr, label, arg]) => {
    const b = h('button', { class: 'gx-linkrow', tid: `gx-sky-${scr}` }, h('span', {}, label), h('i', { class: 'gx-chev', 'aria-hidden': 'true' }));
    press(host, b, () => { s.close(); void c.open(scr === 'enchant' ? 'inventory' : scr, arg); });
    return b;
  })));
  s.update = () => { n.textContent = fmtNum(host.gear().wallet.skyhearts); };
  s.update();
}
