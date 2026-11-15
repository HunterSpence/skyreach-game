/**
 * Trophies (UI spec §10): score and the next name colour, category chips, a virtualised list (only visible rows exist),
 * claimable rows first with a gold shimmer, tap-to-claim with the reward fly-out, "Claim all", hidden trophies as "???",
 * and the Titles button (the identity screen's Titles tab). Code-split (dynamic import).
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import { claimableCount, claimTrophy, trophyList, trophyRewards, trophyScore, type TrophyView } from '../../core/achievements';
import { icon, setIcon } from './art';
import { btn, press, type UiCtx } from './common';
import { burst, countTo, replay } from './fx';
import { fmtNum } from './format';
import { openIdentityScreen } from '../identity';
import { nextColor, trophyCat, trophyOrder, windowRange, type TrophyCat } from './model';
import { flyRewards } from './quests';
import { bar, rewardChips, setBar, wallet, type Sheet } from './sheet';

const CATS: [TrophyCat, string][] = [['all', 'All'], ['bosses', 'Bosses'], ['climb', 'Climb'], ['gear', 'Gear'], ['gems', 'Gems'], ['login', 'Login'], ['hidden', 'Hidden']];
const CUP = ['trophy-bronze', 'trophy-silver', 'trophy-gold', 'trophy-platinum'];
const ROW_H = 84;
let cat: TrophyCat = 'all';

export function openTrophies(c: UiCtx, s: Sheet): void {
  const { host } = c;
  s.el.classList.add('gx-trophysheet');
  const upWallet = wallet(host, s.aside, ['skyglass', 'skyhearts']);
  const score = h('b', { class: 'gx-tscore-n', tid: 'gx-trophy-score' });
  const nextLine = h('div', {});
  const claimAll = btn('Claim all', 'primary claim', 'gx-trophy-claimall');
  const titles = btn('Titles', 'secondary', 'gx-trophy-titles');
  s.body.append(h('div', { class: 'gx-thead' }, h('div', { class: 'gx-tscore' }, icon(host, 'trophy-gold'), h('div', {}, h('span', { class: 'gx-lbl' }, 'Trophy score'), score)), titles, claimAll), nextLine);
  const chips = h('div', { class: 'gx-chiprow', role: 'tablist' }, ...CATS.map(([k, label]) => {
    const b = h('button', { class: 'gx-chip', tid: `gx-trophy-cat-${k}`, 'data-k': k }, label);
    press(host, b, () => { cat = k; scroller.scrollTop = 0; s.update(); });
    return b;
  }));
  const spacer = h('div', { class: 'gx-spacer' });
  const scroller = h('div', { class: 'gx-vlist', tid: 'gx-trophy-list' }, spacer);
  s.body.append(chips, scroller);
  s.body.classList.add('gx-inv');
  // Order 125: one Titles menu for the game: every title (locked ones greyed with how to earn them), saved to the shared profile
  press(host, titles, () => openIdentityScreen('titles'));
  press(host, claimAll, () => {
    const ids = Object.entries(host.gear().trophies).filter(([, v]) => v === 1).map(([id]) => id);
    const res = c.act((g, ctx, rng) => {
      const ev: D.GearEvent[] = [];
      let gold = 0;
      for (const id of ids) { const r = claimTrophy(g, id, ctx, rng); if (r.ok) { ev.push(...r.events); gold += r.gold ?? 0; } }
      return { ok: ev.length > 0, events: ev, gold };
    }, null);
    if (res.ok) { host.sfx('chest'); burst(claimAll, '#ffd45c', 16, host, { dist: 80, confetti: true }); c.layer.toast(`Claimed ${ids.length} trophies`, { icon: 'trophy-gold' }); }
  }, null);

  let rows: TrophyView[] = [];
  const pool: HTMLElement[] = [];
  const assigned = new Map<HTMLElement, string>();
  const makeRow = () => {
    const cup = h('span', { class: 'gx-ico' });
    const name = h('b', { class: 'gx-tname' });
    const text = h('span', { class: 'gx-ttext' });
    const pb = bar(0, '');
    const rw = h('div', { class: 'gx-trw' });
    const claim = btn('Claim', 'primary claim', undefined);
    const state = h('span', { class: 'gx-tstate' });
    const row = h('div', { class: 'gx-trow' }, h('i', { class: 'gx-shine', 'aria-hidden': 'true' }), cup, h('div', { class: 'gx-tmain' }, name, text, pb, rw), claim, state);
    press(host, claim, () => {
      const id = row.dataset.id!;
      const def = D.TROPHIES.find((t) => t.id === id)!;
      const res = c.act((g, ctx, rng) => claimTrophy(g, id, ctx, rng), null);
      if (!res.ok) return;
      host.sfx('claim');
      replay(row, 'gx-claimed');
      burst(cup, D.TROPHY_TIER[def.tier].color, 12, host, { dist: 60 });
      flyRewards(c, rw, trophyRewards(def));
    }, null);
    row.hidden = true;
    scroller.append(row);
    pool.push(row);
    return row;
  };
  const fill = (row: HTMLElement, v: TrophyView) => {
    row.dataset.id = v.def.id;
    row.setAttribute('data-testid', `gx-trophy-${v.def.id}`);
    row.className = `gx-trow ${v.state}`;
    setIcon(host, row.children[1] as HTMLElement, v.def.hidden && v.state === 'locked' ? 'trophy-hidden' : CUP[v.def.tier]);
    setText(row.querySelector('.gx-tname')!, v.name);
    setText(row.querySelector('.gx-ttext')!, `${D.TROPHY_TIER[v.def.tier].name} · ${v.text}${v.def.title ? ` · title "${v.def.title}"` : ''}`);
    const have = host.gear().metrics[v.def.metric] ?? 0;
    setBar(row.querySelector('.gx-bar') as HTMLElement, v.progress, v.state === 'locked' ? (v.def.hidden ? '???' : `${fmtNum(Math.min(have, v.def.target))} / ${fmtNum(v.def.target)}`) : 'Done');
    const rw = row.querySelector('.gx-trw') as HTMLElement;
    rw.replaceChildren(rewardChips(host, trophyRewards(v.def)));
    const claim = row.querySelector('.gx-btn') as HTMLButtonElement;
    claim.hidden = v.state !== 'claimable';
    claim.setAttribute('data-testid', `gx-trophy-claim-${v.def.id}`);
    setText(row.querySelector('.gx-tstate')!, v.state === 'claimed' ? '✓' : '');
  };
  const render = () => {
    const P = Math.max(pool.length, Math.ceil(scroller.clientHeight / ROW_H) + 6);
    while (pool.length < P) makeRow();
    const { first, last } = windowRange(scroller.scrollTop, scroller.clientHeight, ROW_H, rows.length, 2);
    const live = new Set<HTMLElement>();
    for (let i = first; i < last; i++) {
      const row = pool[i % pool.length];
      live.add(row);
      const v = rows[i];
      const key = `${i}:${v.def.id}:${v.state}:${v.progress.toFixed(3)}`;
      if (assigned.get(row) !== key) { assigned.set(row, key); row.style.transform = `translateY(${i * ROW_H}px)`; fill(row, v); }
      row.hidden = false;
    }
    for (const r of pool) if (!live.has(r) && !r.hidden) { r.hidden = true; assigned.delete(r); }
  };
  let raf = 0;
  scroller.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }, { passive: true });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => render()) : null;
  ro?.observe(scroller);

  s.update = () => {
    const g = host.gear();
    upWallet();
    const sc = trophyScore(g);
    countTo(score, sc, fmtNum, host);
    const nc = nextColor(sc);
    nextLine.replaceChildren(nc ? bar(sc / nc.need, `Next name colour at ${fmtNum(nc.need)}: `, 'gx-ncbar') : h('p', { class: 'gx-note' }, 'Every name colour unlocked.'));
    if (nc) { const sw = h('i', { class: 'gx-swatch' }); sw.style.background = nc.color; nextLine.querySelector('.gx-bar-l')!.append(sw); }
    const n = claimableCount(g);
    claimAll.disabled = !n;
    setText(claimAll, n ? `Claim all (${n})` : 'Claim all');
    for (const b of Array.from(chips.children) as HTMLElement[]) b.setAttribute('aria-pressed', String(b.dataset.k === cat));
    const all = trophyList(g);
    rows = trophyOrder(cat === 'all' ? all : all.filter((v) => trophyCat(v.def) === cat));
    spacer.style.height = `${rows.length * ROW_H}px`;
    assigned.clear();
    render();
  };
  s.onClose = () => { ro?.disconnect(); cancelAnimationFrame(raf); };
  s.update();
}
