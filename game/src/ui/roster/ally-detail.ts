/** Ally detail sheet: stats with live numbers, signature, answers, duos, slot buttons and the ally's own 19-node talent tree. */
import { h } from '../dom';
import { ALLIES, ALLY_CAPSTONE, ALLY_CAPSTONE_NEEDS, ALLY_RANK_MAX, ALLY_TREE, ALLY_TREE_STEPS, allyXpToNext, duosWith, sourceText } from '../../core/allies-data';
import type { AllyId, Slot } from '../../core/allies-data';
import { allyPoints, allyRespecCost, rosterModsCached } from '../../core/allies';
import { allySpent } from '../../core/roster-codec';
import type { Shell } from './index';
import { bar } from './index';
import { allyArt, allyNumbers, kindName } from './allies-view';

/** The selected node survives the re-render after a Learn. */
let lastSel = { id: '', i: -1 };
const TARGET: Record<string, string> = { front: 'Front enemy', back: 'Back row', all: 'All enemies', boss: 'Bosses first', low: 'Weakest enemy' };

export function allyDetail(shell: Shell, id: AllyId, done: () => void): HTMLElement {
  const host = shell.host;
  const r = host.state();
  const d = ALLIES[id];
  const st = r.allies[id];
  const n = allyNumbers(shell, r, id);
  const slot = r.active.indexOf(id);
  const root = h('div', { class: 'ro-detail', tid: `roster-detail-${id}` });
  root.style.setProperty('--c', d.color);
  const back = h('button', { class: 'ro-back', tid: 'roster-detail-close', onClick: done }, '‹ Back');
  const xpMax = allyXpToNext(st.rank);
  root.append(
    back,
    h('div', { class: 'ro-dhead' }, allyArt(shell, id, 88, !st.owned), h('div', { class: 'ro-dhead-txt' },
      h('h2', { class: 'ro-h1' }, d.name),
      h('span', { class: 'ro-sub' }, `${d.role} · ${d.weapon}`),
      st.owned
        ? h('span', { class: 'ro-rank' }, h('span', { class: 'ro-num' }, `Rank ${st.rank}${st.rank < ALLY_RANK_MAX ? ` · ${host.fmt(st.xp)} / ${host.fmt(xpMax)} XP` : ' · max'}`), bar(st.rank < ALLY_RANK_MAX ? st.xp : 1, st.rank < ALLY_RANK_MAX ? xpMax : 1))
        : h('span', { class: 'ro-unlock' }, `Unlock: ${(host.sources?.(id) ?? d.sources).map(sourceText).join(' or ')}`))),
  );
  const stat = (k: string, v: string) => h('div', { class: 'ro-stat' }, h('span', { class: 'ro-stat-k' }, k), h('span', { class: 'ro-stat-v ro-num' }, v));
  root.append(h('div', { class: 'ro-statgrid' },
    stat('Climb level', st.owned ? String(st.level) : '—'),
    stat('DPS', st.owned ? host.fmt(n.dps) : '—'),
    stat('HP', String(n.hp)),
    stat('Attack', `${n.every} s · ${d.type}`),
    stat('Targets', TARGET[d.target]),
    stat('Answers', `${kindName(d.answer.kind)} −${Math.round(d.answer.cut * 100)}%`),
  ));
  root.append(h('div', { class: 'ro-block' }, h('h3', { class: 'ro-h3' }, `Signature · ${d.signature.name}`), h('p', { class: 'ro-p' }, n.sig),
    d.phase ? h('p', { class: 'ro-p dim' }, `+${Math.round((d.phase.mult - 1) * 100)}% damage at ${d.phase.phase === 'day' ? 'Day' : 'Night'} (the Skyclock)`) : null));
  const active = rosterModsCached(r).duo;
  root.append(h('div', { class: 'ro-block' }, h('h3', { class: 'ro-h3' }, 'Duos'),
    ...duosWith(id).map((x) => {
      const other = ALLIES[x.pair[0] === id ? x.pair[1] : x.pair[0]];
      return h('p', { class: `ro-p ro-duoline${active?.id === x.id ? ' on' : ''}` }, h('b', {}, `${x.name} · with ${other.short}`), ` — ${x.text}`, active?.id === x.id ? h('span', { class: 'ro-badge' }, 'Active') : null);
    })));
  if (st.owned) {
    const boss = host.ctx().boss;
    const slotBtn = (s: Slot) => h('button', {
      class: `ro-btn${slot === s ? ' ghost' : ''}`, tid: `roster-put-${s === 0 ? 'a' : 'b'}`, disabled: slot === s || boss,
      onClick: () => { const res = shell.run({ t: 'swap', slot: s, ally: id }); if (res.ok) shell.toast(`${d.short} joins slot ${s === 0 ? 'A' : 'B'}`); },
    }, slot === s ? `In slot ${s === 0 ? 'A' : 'B'}` : `Put in slot ${s === 0 ? 'A' : 'B'}`);
    root.append(h('div', { class: 'ro-btnrow' }, slotBtn(0), slotBtn(1)), boss ? h('p', { class: 'ro-p dim' }, 'Swaps wait until the boss fight ends.') : '');
  }
  root.append(allyTree(shell, id));
  return root;
}

function allyTree(shell: Shell, id: AllyId): HTMLElement {
  const host = shell.host;
  const r = host.state();
  const d = ALLIES[id];
  const st = r.allies[id];
  const spent = allySpent(st.tal);
  const pts = allyPoints(st.rank);
  let sel = lastSel.id === id ? lastSel.i : -1;
  const info = h('div', { class: 'ro-tinfo', tid: 'roster-ally-tinfo' });
  const has = (i: number) => (st.tal & (1 << i)) !== 0;
  const can = (i: number) => st.owned && !has(i) && spent < pts &&
    (i === ALLY_CAPSTONE ? spent >= ALLY_CAPSTONE_NEEDS : i % ALLY_TREE_STEPS === 0 || has(i - 1));
  const label = (i: number) => (i === ALLY_CAPSTONE ? `${d.capstone.name}: ${d.capstone.text}` : ALLY_TREE[Math.floor(i / ALLY_TREE_STEPS)][i % ALLY_TREE_STEPS].label);
  const nodes: HTMLButtonElement[] = [];
  const node = (i: number, cls = ''): HTMLButtonElement => {
    const b = h('button', { class: `ro-anode ${cls} ${has(i) ? 'on' : can(i) ? 'open' : 'off'}`, tid: `roster-anode-${i}`, 'aria-pressed': String(has(i)) },
      i === ALLY_CAPSTONE ? d.capstone.name : label(i));
    b.addEventListener('click', () => { sel = i; lastSel = { id, i }; paint(); });
    nodes[i] = b;
    return b;
  };
  function paint(): void {
    for (const [i, b] of nodes.entries()) b?.classList.toggle('sel', i === sel);
    info.replaceChildren();
    if (sel < 0) { info.append(h('span', { class: 'ro-p dim' }, st.owned ? 'Tap a node to see it. Each rank gives one point.' : 'Recruit this ally to grow its talents.')); return; }
    const learn = h('button', { class: 'ro-btn sm', tid: 'roster-anode-learn', disabled: !can(sel), onClick: () => { const res = shell.run({ t: 'allyTalent', ally: id, node: sel }); if (res.ok) shell.toast('Learned'); } },
      has(sel) ? 'Learned' : 'Learn');
    const why = has(sel) ? '' : !st.owned ? 'Not recruited' : spent >= pts ? 'Rank up for more points'
      : sel === ALLY_CAPSTONE && spent < ALLY_CAPSTONE_NEEDS ? `Needs ${ALLY_CAPSTONE_NEEDS} points in this tree` : !can(sel) ? 'Learn the node above first' : '';
    info.append(h('span', { class: 'ro-tinfo-txt' }, h('b', {}, label(sel)), why ? h('span', { class: 'dim' }, ` — ${why}`) : null), learn);
  }
  const cols = h('div', { class: 'ro-atree' });
  for (let b = 0; b < 3; b++) {
    const col = h('div', { class: 'ro-acol' }, h('span', { class: 'ro-acol-name' }, d.branches[b]));
    for (let s = 0; s < ALLY_TREE_STEPS; s++) col.append(node(b * ALLY_TREE_STEPS + s, s === ALLY_TREE_STEPS - 1 ? 'notable' : ''));
    cols.append(col);
  }
  const cost = allyRespecCost(st.rank, host.ctx());
  const respec = h('button', { class: 'ro-btn sm ghost', tid: 'roster-ally-respec', disabled: st.tal === 0, onClick: () => shell.run({ t: 'allyRespec', ally: id }) },
    cost ? `Reset · ${host.fmt(cost)} gold` : 'Reset · free');
  const wrap = h('div', { class: 'ro-block ro-tree-block' },
    h('div', { class: 'ro-rowhead' }, h('h3', { class: 'ro-h3' }, 'Talents'), h('span', { class: 'ro-count ro-num', tid: 'roster-ally-points' }, `${spent} / ${pts} points`), respec),
    cols, h('div', { class: 'ro-acap' }, node(ALLY_CAPSTONE, 'capstone')), info);
  paint();
  return wrap;
}
