/**
 * Hero talent tree "Skyforged Paths" drawn as a tree flowing DOWN (Hunter order 91): a glowing root crest (the hub) at the top, a
 * bark trunk that splits into six coloured LANES; each lane is its 12-node spine with a fork off spine 4 (left) and one off spine 8
 * (right), both ending in a keystone pair joined by a "choose one" ribbon; bridges arch between neighbouring lanes (the Fortune ->
 * Blade bridge wraps through a portal at the far edge). The layout is UI-only: core's x/y stay the radial map.
 * Perf (PERF-BUDGET.md): edges are a few SVG paths per lane, set only on change; nodes are DOM in one transformed layer; pan and
 * zoom write one transform per rAF; programmatic moves glide with a CSS transition; idle motion is CSS only (available pulse,
 * keystone aura, the learned-energy dash flow in its own layer, paused while panning).
 */
import './hero-tree.css';
import { h, setText } from '../dom';
import { blockReason, freeRespecIn, heroFree, heroPatch, heroPoints, heroRespecCost, pathTo, recommendedPath } from '../../core/talents';
import {
  BRANCHES, FORK, LEFT_AT, MAX_KEYSTONES, NOTABLE_FORK_AT, PRESETS, PRESET_IDS, PROC_TEXT, RIGHT_AT, SPINE, patchText, siblingKeystone, talentGraph,
} from '../../core/talents-data';
import type { Effect, PresetId, TalentNode } from '../../core/talents-data';
import type { Patch, TalentProc } from '../../core/allies-data';
import { glyph } from './art';
import type { ScreenPart, Shell } from './index';

// ---------- Layout (world units; CSS px at zoom 1) ----------
const LW = 310, PAD = 30, WW = PAD * 2 + LW * 6, CX = WW / 2;
const CREST_Y = 112, FAN_Y = 300, HEAD_Y = 420, TOP = 540, ROW = 96, NOTE = 40, FORK_DX = 104, KEY_DX = 92, BRIDGE_DX = 134;
const laneX = (bi: number): number => PAD + LW * (bi + 0.5);
/** Spine rows, with extra room under each notable for its name and effect. */
const spineY = (i: number): number => TOP + i * ROW + NOTE * [LEFT_AT, RIGHT_AT, SPINE - 1].filter((n) => n < i).length;
const rightY = (j: number): number => spineY(RIGHT_AT) + ROW * (j + 1) + (j > NOTABLE_FORK_AT ? NOTE : 0);
const END_Y = rightY(FORK - 1);
const L0 = spineY(LEFT_AT) + ROW, LSTEP = (END_Y - L0) / (FORK - 1);
const leftY = (j: number): number => L0 + j * LSTEP;
const KEY_Y = END_Y + 140;
const BRIDGE_Y = Math.round(L0 + LSTEP / 2); // between the next lane's first two left-fork nodes, clear of both labels
const WH = KEY_Y + 200;
/** The Fortune -> Blade bridge's far end: a portal above Blade's left fork (at bridge height it would sit on the fork). */
const GHOST = { x: laneX(0) - 125, y: spineY(LEFT_AT) - 70 };
const HIT: Record<TalentNode['kind'], number> = { hub: 66, keystone: 40, notable: 29, small: 19 };
const KMIN = 0.12, KMAX = 1.8;
const laneOf = (n: TalentNode): number => BRANCHES.findIndex((b) => b.id === (n.branch === 'bridge' ? n.id.slice(7) : n.branch));

function place(n: TalentNode): { x: number; y: number } {
  if (n.kind === 'hub') return { x: CX, y: CREST_Y };
  const x = laneX(laneOf(n));
  if (n.branch === 'bridge') return { x: x + BRIDGE_DX, y: BRIDGE_Y };
  const m = /\.([slr])(\d+)$/.exec(n.id);
  if (!m) return { x: x + (n.key === 'ka' ? -KEY_DX : KEY_DX), y: KEY_Y };
  const j = Number(m[2]) - 1;
  return m[1] === 's' ? { x, y: spineY(j) } : m[1] === 'l' ? { x: x - FORK_DX, y: leftY(j) } : { x: x + FORK_DX, y: rightY(j) };
}

// ---------- Glyphs (static tables, never user text, so innerHTML is safe) ----------
const SYM: Record<string, string> = {
  tap: '<path d="M12 2.5l1.9 5.6 5.6-2.1-3.3 5 4.3 3.4-5.6.4.6 5.7-3.5-4.3-3.5 4.3.6-5.7-5.6-.4 4.3-3.4-3.3-5 5.6 2.1z" fill="currentColor"/>',
  crit: '<circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
  boss: '<path d="M3 17.5L2 7l5.5 4L12 3.5l4.5 7.5L22 7l-1 10.5z" fill="currentColor"/><path d="M4 21h16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  heart: '<path d="M12 21s-8.5-5.3-8.5-11.2A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 8.5 2.8C20.5 15.7 12 21 12 21z" fill="currentColor"/>',
  shield: '<path d="M12 2.5l8 3v6.2c0 5-3.6 8.3-8 9.8-4.4-1.5-8-4.8-8-9.8V5.5z" fill="currentColor"/>',
  regen: '<path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" fill="currentColor"/>',
  combo: '<path d="M4 5l7 7-7 7M12 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
  bolt: '<path d="M13.5 2L4 13.5h6.5L9 22l11-12.5h-6.8z" fill="currentColor"/>',
  hourglass: '<path d="M6.5 3h11M6.5 21h11M8 3c0 6 8 5 8 9s-8 3-8 9M16 3c0 6-8 5-8 9s8 3 8 9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  paw: '<ellipse cx="12" cy="16" rx="5" ry="4" fill="currentColor"/><circle cx="5.5" cy="10" r="2.2" fill="currentColor"/><circle cx="9.8" cy="6" r="2.2" fill="currentColor"/><circle cx="14.2" cy="6" r="2.2" fill="currentColor"/><circle cx="18.5" cy="10" r="2.2" fill="currentColor"/>',
  crew: '<circle cx="8" cy="8" r="3.2" fill="currentColor"/><circle cx="16.5" cy="8" r="3.2" fill="currentColor"/><path d="M2.5 20c0-4 2.6-6.5 5.5-6.5s5.5 2.5 5.5 6.5zM11.5 20c.3-3.6 2.3-6.5 5-6.5 2.9 0 5 2.5 5 6.5z" fill="currentColor"/>',
  coin: '<circle cx="12" cy="12" r="9" fill="currentColor"/><path d="M12 6.5v11M9.3 9.3h4.2a1.6 1.6 0 0 1 0 3.2h-3a1.6 1.6 0 0 0 0 3.2h4.3" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.8" stroke-linecap="round"/>',
  moon: '<path d="M15 3a9 9 0 1 0 6 12.5A7.5 7.5 0 0 1 15 3z" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 7v5l3.5 2.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  gem: '<path d="M12 3l8 9-8 9-8-9z" fill="currentColor"/>',
  portal: '<path d="M20 12a8 8 0 1 1-2.6-5.9M20 3.5v5h-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="currentColor"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  emblem: '<path d="M1.5 21l7.5-12 3.5 5 3.5-6 6.5 13z" fill="currentColor"/><path d="M16 1l1 2.4 2.5.2-1.9 1.6.6 2.5L16 6.3l-2.2 1.4.6-2.5-1.9-1.6 2.5-.2z" fill="currentColor"/>',
};
const ICON: Record<string, string> = {
  tap: 'tap', critChance: 'crit', critMult: 'crit', bossDamage: 'boss', hp: 'heart', allyHp: 'heart', damageReduction: 'shield', guardWindowMs: 'shield',
  strikeEvery: 'shield', regen: 'regen', comboTime: 'combo', comboCap: 'combo', abilityPower: 'bolt', cooldown: 'hourglass', petPower: 'paw', petEvery: 'paw',
  petBuff: 'paw', crew: 'crew', duoBoost: 'crew', answer: 'crew', gold: 'coin', offlineGold: 'moon', guardianTime: 'clock', goldRushTime: 'clock',
};
const sprite = (): string => `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(SYM)
  .map(([k, v]) => `<symbol id="rs-${k}" viewBox="0 0 24 24">${v}</symbol>`).join('')}</svg>`;
const ico = (id: string, cls = 'tn-ico'): string => `<svg class="${cls}" aria-hidden="true"><use href="#rs-${id}"/></svg>`;
const iconOf = (e: Effect): string => ICON[Object.keys(e.add ?? e.mul ?? {})[0] ?? ''] ?? 'gem';

// ---------- Effect text, toned: buffs green, costs red, procs neutral ----------
const LOWER_BETTER = new Set(['cooldown', 'petEvery']);
type Part = { t: string; tone: 'up' | 'down' | '' };
function parts(e: Effect): Part[] {
  const out: Part[] = [];
  const good = (k: string, v: number, base: number): Part['tone'] => (v === base ? '' : (v > base) !== LOWER_BETTER.has(k) ? 'up' : 'down');
  for (const [k, v] of Object.entries(e.add ?? {}) as [string, number][]) out.push({ t: patchText({ [k]: v } as Patch), tone: good(k, v, 0) });
  for (const [k, v] of Object.entries(e.mul ?? {}) as [string, number][]) out.push({ t: patchText({ [k]: v } as Patch, true), tone: good(k, v, 1) });
  if (e.proc) out.push({ t: (PROC_TEXT[e.proc.t] as (p: TalentProc) => string)(e.proc), tone: '' });
  return out;
}
/** "+2% tap damage" -> ["+2%", "tap damage"]. */
const split = (t: string): [string, string] => { const m = /^([+-]?[\d.]+(?:%| pts|x| s| ms))\s(.+)$/.exec(t); return m ? [m[1], m[2]] : [t, '']; };
const partEls = (e: Effect, cls: string): HTMLElement[] => parts(e).map((p) => h('span', { class: `${cls} ${p.tone}` }, p.t));

export function heroTree(shell: Shell): ScreenPart {
  const host = shell.host;
  const g = talentGraph();
  const pos = g.nodes.map(place);
  const el = h('section', { class: 'ro-screen rt', tid: 'roster-tree' });
  el.insertAdjacentHTML('afterbegin', sprite());

  // ---------- Bar: points · search · Reset / lanes / recommended paths ----------
  const ptsChip = h('span', { class: 'rt-pts ro-num', tid: 'roster-tree-points' });
  const search = h('input', { class: 'rt-search', type: 'search', placeholder: 'Search', 'aria-label': 'Search talents', tid: 'roster-tree-search', enterkeyhint: 'search' }) as HTMLInputElement;
  const found = h('span', { class: 'rt-found ro-num', 'aria-live': 'polite' });
  const respecCost = h('span', { class: 'rt-reset-cost ro-num' });
  const respecBtn = h('button', { class: 'rt-reset', tid: 'roster-tree-respec', title: 'Reset every talent (respec)' }, h('span', {}, 'Reset'), respecCost);
  respecBtn.insertAdjacentHTML('afterbegin', ico('coin', 'rt-reset-ico'));
  respecBtn.addEventListener('click', () => { sel = null; confirmRespec = true; paint(); });
  const laneBtn = (bi: number | null): HTMLButtonElement => {
    const b = bi === null ? null : BRANCHES[bi];
    const btn = h('button', { class: 'rt-lane', tid: `roster-tree-lane-${b?.id ?? 'all'}`, 'aria-pressed': 'false', onClick: () => focusLane(bi) }, b?.name ?? 'Whole tree');
    if (b) { btn.style.setProperty('--bc', b.color); btn.insertAdjacentHTML('afterbegin', glyph(b.id, 16)); }
    return btn;
  };
  const laneBtns = [laneBtn(null), ...BRANCHES.map((_, bi) => laneBtn(bi))];
  const presetChips = PRESET_IDS.map((p) => {
    const b = h('button', { class: 'rt-chip', tid: `roster-tree-preset-${p}`, 'aria-pressed': 'false', title: PRESETS[p].text }, PRESETS[p].name);
    b.addEventListener('click', () => { preset = preset === p ? null : p; paint(); });
    return b;
  });
  const bar = h('div', { class: 'rt-bar' },
    h('div', { class: 'rt-row' }, ptsChip, h('label', { class: 'rt-searchwrap' }, search, found), respecBtn),
    h('div', { class: 'rt-lanes', role: 'toolbar', 'aria-label': 'Lanes' }, ...laneBtns),
    h('div', { class: 'rt-recs', role: 'toolbar', 'aria-label': 'Recommended paths' }, h('span', { class: 'rt-recs-l' }, 'Recommended path'), ...presetChips));

  // ---------- World: sky bands, trunk, edges, nodes ----------
  const view = h('div', { class: 'rt-view', tid: 'roster-tree-view', tabindex: '0', 'aria-label': 'Talent tree: drag to pan, pinch or ctrl+scroll to zoom' });
  const world = h('div', { class: 'rt-world', tid: 'roster-tree-world' });
  world.style.width = `${WW}px`;
  world.style.height = `${WH}px`;
  world.append(h('div', { class: 'rt-horizon' }));
  for (const [bi, b] of BRANCHES.entries()) {
    const band = h('div', { class: 'rt-band' });
    band.style.left = `${laneX(bi) - LW / 2}px`;
    band.style.width = `${LW}px`;
    band.style.setProperty('--bc', b.color);
    const mark = h('span', { class: 'rt-mark' });
    mark.innerHTML = glyph(b.id, 150);
    mark.style.top = `${(spineY(SPINE - 1) + KEY_Y) / 2}px`;
    band.append(mark);
    world.append(band);
  }
  const NS = 'http://www.w3.org/2000/svg';
  const mkSvg = (cls: string): SVGSVGElement => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', cls);
    s.setAttribute('viewBox', `0 0 ${WW} ${WH}`);
    s.setAttribute('width', String(WW));
    s.setAttribute('height', String(WH));
    s.setAttribute('aria-hidden', 'true');
    world.append(s);
    return s;
  };
  const mkPath = (svg: SVGElement, cls: string, d = '', stroke?: string): SVGPathElement => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('class', cls);
    if (d) p.setAttribute('d', d);
    if (stroke) p.setAttribute('stroke', stroke);
    svg.append(p);
    return p;
  };
  // Edge shapes: spine segments sway a little (bark, not ruler lines), forks sprout as elbows, bridges arch sideways.
  const side = (a: { x: number; y: number }, b: { x: number; y: number }): string => `M${a.x} ${a.y}C${(a.x + b.x) / 2} ${a.y} ${(a.x + b.x) / 2} ${b.y} ${b.x} ${b.y}`;
  const down = (a: { x: number; y: number }, b: { x: number; y: number }): string => {
    const dy = b.y - a.y;
    if (a.x === b.x) { const w = (Math.round(a.y / 7) % 2 ? 1 : -1) * 9; return `M${a.x} ${a.y}C${a.x + w} ${a.y + dy * 0.36} ${a.x - w} ${a.y + dy * 0.64} ${b.x} ${b.y}`; }
    return `M${a.x} ${a.y}C${a.x + (b.x - a.x) * 0.35} ${a.y + dy * 0.6} ${b.x} ${a.y + dy * 0.3} ${b.x} ${b.y}`;
  };
  const wrapEdge = (e: readonly [number, number]): boolean => g.nodes[e[0]].branch === 'bridge' && laneOf(g.nodes[e[0]]) === BRANCHES.length - 1 && laneOf(g.nodes[e[1]]) === 0;
  const segD = g.edges.map((e) => {
    const [a, b] = e, A = pos[a], B = pos[b];
    if (g.nodes[a].kind === 'hub') return `M${CX} ${FAN_Y}C${CX} ${FAN_Y + 60} ${B.x} ${HEAD_Y - 90} ${B.x} ${HEAD_Y}L${B.x} ${B.y}`;
    if (wrapEdge(e)) return side(A, { x: WW + 30, y: A.y + 60 }) + side({ x: -30, y: GHOST.y - 40 }, GHOST) + down(GHOST, B);
    return g.nodes[a].branch === 'bridge' || g.nodes[b].branch === 'bridge' ? side(A, B) : down(A, B);
  });
  const edgeLane = g.edges.map(([a, b]) => laneOf(g.nodes[g.nodes[a].branch === 'bridge' || g.nodes[a].kind === 'hub' ? b : a]));
  const edgeAt = new Map<number, number>();
  g.edges.forEach(([a, b], i) => { edgeAt.set(a * 1000 + b, i); edgeAt.set(b * 1000 + a, i); });
  const segBetween = (a: number, b: number): string => { const i = edgeAt.get(a * 1000 + b); return i === undefined ? '' : segD[i]; };

  const base = mkSvg('rt-edges');
  const defs = document.createElementNS(NS, 'defs');
  defs.innerHTML = '<linearGradient id="rt-bark" x1="0" x2="1"><stop offset="0" stop-color="#1b1420"/><stop offset=".45" stop-color="#3a2a34"/><stop offset="1" stop-color="#140f1a"/></linearGradient>'
    + '<radialGradient id="rt-crestglow"><stop offset="0" stop-color="#ffd166" stop-opacity=".55"/><stop offset="1" stop-color="#ffd166" stop-opacity="0"/></radialGradient>';
  base.append(defs);
  mkPath(base, 'rt-glowdisc').setAttribute('d', `M${CX - 220} ${CREST_Y}a220 220 0 1 0 440 0a220 220 0 1 0-440 0`);
  mkPath(base, 'rt-trunk', `M${CX - 26} ${CREST_Y + 40}C${CX - 26} ${FAN_Y - 50} ${CX - 34} ${FAN_Y - 20} ${CX - 74} ${FAN_Y + 14}L${CX + 74} ${FAN_Y + 14}C${CX + 34} ${FAN_Y - 20} ${CX + 26} ${FAN_Y - 50} ${CX + 26} ${CREST_Y + 40}Z`);
  const all = segD.join('');
  mkPath(base, 'rt-bark', all);
  mkPath(base, 'rt-bark2', all);
  mkPath(base, 'rt-groove', all);
  const eReach = mkPath(base, 'rt-e-reach');
  const litGlow = BRANCHES.map((b) => mkPath(base, 'rt-lit-glow', '', b.color));
  const lit = BRANCHES.map((b) => mkPath(base, 'rt-lit', '', b.color));
  const ePlan = mkPath(base, 'rt-e-plan');
  const ePath = mkPath(base, 'rt-e-path');
  const flowSvg = mkSvg('rt-flow');
  const flow = BRANCHES.map(() => mkPath(flowSvg, 'rt-flowp'));
  const freshSvg = mkSvg('rt-fresh');

  // Lane headers, keystone ribbons and the wrap-around portal (decor; taps go through the hit-test).
  for (const [bi, b] of BRANCHES.entries()) {
    const head = h('div', { class: 'rt-lhead' }, h('span', { class: 'rt-lname' }, b.name), h('span', { class: 'rt-lblurb' }, b.blurb));
    head.insertAdjacentHTML('afterbegin', `<span class="rt-medal">${glyph(b.id, 28)}</span>`);
    head.style.left = `${laneX(bi)}px`;
    head.style.top = `${HEAD_Y}px`;
    head.style.setProperty('--bc', b.color);
    const rib = h('div', { class: 'rt-ribbon' }, h('span', {}, 'Choose one'));
    rib.style.left = `${laneX(bi)}px`;
    rib.style.top = `${KEY_Y}px`;
    rib.style.width = `${KEY_DX * 2}px`;
    rib.style.setProperty('--bc', b.color);
    world.append(head, rib);
  }
  const wrapBridge = g.nodes.find((n) => n.branch === 'bridge' && laneOf(n) === BRANCHES.length - 1)!;
  const portal = h('div', { class: 'rt-portal' }, h('span', { class: 'tn-label' }, h('b', { class: 'tn-n' }, wrapBridge.name), h('span', { class: 'tn-e' }, `links to ${BRANCHES[BRANCHES.length - 1].name}`)));
  portal.insertAdjacentHTML('afterbegin', ico('portal', 'rt-portal-ico'));
  portal.style.left = `${GHOST.x}px`;
  portal.style.top = `${GHOST.y}px`;
  portal.style.setProperty('--bc', BRANCHES[BRANCHES.length - 1].color);
  world.append(portal);

  // Nodes.
  const nodeEl: HTMLButtonElement[] = [];
  const crestLv = h('b', { class: 'rt-crest-lv ro-num' });
  const crestPts = h('span', { class: 'rt-crest-pts ro-num' });
  for (const n of g.nodes) {
    const b = h('button', { class: `tn tn-${n.kind}`, 'data-id': n.id, tid: `tn-${n.id}`, 'aria-label': `${n.name}: ${n.text || 'start'}` });
    b.style.left = `${pos[n.i].x}px`;
    b.style.top = `${pos[n.i].y}px`;
    const lane = laneOf(n);
    if (lane >= 0) b.style.setProperty('--bc', BRANCHES[lane].color);
    if (n.kind === 'small') {
      b.innerHTML = `<span class="tn-gem">${ico(iconOf(n.eff))}</span>`;
      const ps = parts(n.eff);
      b.append(h('span', { class: `tn-label${ps.length > 1 ? ' two' : ''}` }, ...ps.map((p) => { const [v, s] = split(p.t); return h('span', { class: 'tn-line' }, h('b', { class: `tn-v ${p.tone}` }, v), s ? h('span', { class: 'tn-s' }, s) : null); })));
    } else if (n.kind === 'notable') {
      b.innerHTML = `<span class="tn-hex">${ico(iconOf(n.eff))}</span>`;
      b.append(h('span', { class: 'tn-label' }, h('b', { class: 'tn-n' }, n.name), ...partEls(n.eff, 'tn-e')));
    } else if (n.kind === 'keystone') {
      b.innerHTML = `<span class="tn-aura"></span><span class="tn-crest">${glyph(String(n.branch), 30)}</span><span class="tn-lock">${ico('lock', 'tn-lock-ico')}</span>`;
      b.append(h('span', { class: 'tn-label' }, h('b', { class: 'tn-n' }, n.name), ...partEls(n.eff, 'tn-e')));
    } else {
      b.innerHTML = `<span class="tn-ring"></span><span class="tn-emb">${ico('emblem', 'tn-emb-ico')}</span>`;
      const cls = host.climber?.()?.className;
      b.append(h('span', { class: 'tn-label rt-crest-label' }, h('span', { class: 'rt-crest-name' }, cls ? `${cls} · ${n.name}` : n.name), crestLv, crestPts));
    }
    b.addEventListener('click', (e) => { if (e.detail === 0) select(n.id, false); }); // keyboard; pointer taps hit-test below
    nodeEl.push(b);
    world.append(b);
  }
  view.append(world);
  const zoomBox = h('div', { class: 'rt-zoom' },
    h('button', { class: 'rt-zb', 'aria-label': 'Zoom in', tid: 'roster-tree-zoomin', onClick: () => zoomAt(1.35) }, '+'),
    h('button', { class: 'rt-zb', 'aria-label': 'Zoom out', tid: 'roster-tree-zoomout', onClick: () => zoomAt(1 / 1.35) }, '−'),
    h('button', { class: 'rt-zb', 'aria-label': 'Whole tree', tid: 'roster-tree-center', onClick: () => focusLane(null) }, '⌂'));
  const card = h('div', { class: 'rt-card', tid: 'roster-tree-card', hidden: true });
  const planBar = h('div', { class: 'rt-plan', tid: 'roster-tree-plan', hidden: true });
  const hint = h('div', { class: 'rt-hint', 'aria-hidden': 'true' }, 'Tap a lane to zoom in');
  const stage = h('div', { class: 'rt-stage' }, view, zoomBox, planBar, hint, card);
  el.append(bar, stage);

  // ---------- State ----------
  let sel: string | null = null;
  let preset: PresetId | null = null;
  let query = '';
  let confirmRespec = false;
  let focus: number | null = null;
  let k = 0.5, tx = 0, ty = 0, lastK = -1, raf = 0, placed = false, glideT = 0;
  let fresh: { ids: string[]; before: Set<string> } | null = null;
  let lastOpen = new Set<number>();
  const nodeCls: string[] = [];
  const litWas: string[] = [];

  // ---------- Pan and zoom (one transform per frame; programmatic moves glide in CSS) ----------
  const vw = () => view.clientWidth || 1, vh = () => view.clientHeight || 1;
  const phone = () => vw() < 1100;
  const laneK = () => Math.min(1.3, (vw() - 12) / (LW + 20));
  const clampPan = (): void => {
    const W = WW * k, H = WH * k, m = 48, below = phone() ? vh() * 0.55 : m; // phones: the keystones can rise above the bottom sheet
    tx = W + m * 2 <= vw() ? (vw() - W) / 2 : Math.min(m, Math.max(vw() - W - m, tx));
    ty = H + m * 2 <= vh() ? (vh() - H) / 2 : Math.min(m, Math.max(vh() - H - below, ty));
  };
  const apply = (): void => {
    raf = 0;
    world.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${k})`;
    if (k !== lastK) {
      lastK = k;
      world.style.setProperty('--inv', String(Math.max(1, 1 / k))); // labels never render under their CSS size
      world.style.setProperty('--finv', String(Math.max(1, 0.62 / k))); // lane medals stay tappable-looking in the overview
      world.style.setProperty('--cinv', String(Math.max(1, 0.4 / k)));
      const z = k < 0.5 ? 'far' : k < 0.92 ? 'mid' : 'near';
      if (world.dataset.z !== z) { world.dataset.z = z; stage.dataset.z = z; }
    }
  };
  const schedule = (): void => { k = Math.min(KMAX, Math.max(KMIN, k)); clampPan(); if (!raf) raf = requestAnimationFrame(apply); };
  const glide = (): void => {
    if (lastK < 0) return; // the first placement lands, it does not fly in from the identity transform
    world.classList.add('glide');
    clearTimeout(glideT);
    glideT = window.setTimeout(() => world.classList.remove('glide'), 560);
  };
  const still = (): void => { if (world.classList.contains('glide')) { clearTimeout(glideT); world.classList.remove('glide'); } };
  function zoomAt(f: number, cx = vw() / 2, cy = vh() / 2): void {
    const nk = Math.min(KMAX, Math.max(KMIN, k * f));
    const wx = (cx - tx) / k, wy = (cy - ty) / k;
    k = nk;
    tx = cx - wx * k;
    ty = cy - wy * k;
    schedule();
  }
  /** Desktop: the whole width at the top (scroll down the tree). Phone: the fitted overview. */
  function home(): void {
    const fitW = (vw() - 8) / WW;
    if (!phone()) { k = Math.min(1.15, fitW); tx = (vw() - WW * k) / 2; ty = 8; }
    else k = Math.min(fitW, (vh() - 8) / WH);
    schedule();
  }
  function focusLane(bi: number | null): void {
    focus = bi;
    glide();
    if (bi === null) home();
    else { k = laneK(); tx = vw() / 2 - laneX(bi) * k; ty = 10 - (HEAD_Y - 46) * k; schedule(); }
    laneBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0 ? null : i - 1) === focus)));
  }
  /** A pointer the browser already dropped cannot be captured; the pan still works without capture. */
  const capture = (id: number): void => { try { view.setPointerCapture(id); } catch { /* released already */ } };
  const ptrs = new Map<number, { x: number; y: number }>();
  let gest = { x0: 0, y0: 0, tx0: 0, ty0: 0, k0: 1, d0: 0, mx: 0, my: 0, panning: false };
  const local = (e: PointerEvent | WheelEvent | MouseEvent) => { const rc = view.getBoundingClientRect(); return { x: e.clientX - rc.left, y: e.clientY - rc.top }; };
  view.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    still();
    ptrs.set(e.pointerId, local(e));
    const pts = [...ptrs.values()];
    if (pts.length === 1) gest = { x0: pts[0].x, y0: pts[0].y, tx0: tx, ty0: ty, k0: k, d0: 0, mx: 0, my: 0, panning: false };
    else if (pts.length === 2) {
      const [a, b] = pts;
      gest = { ...gest, d0: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, tx0: tx, ty0: ty, k0: k, panning: true };
      capture(e.pointerId);
      view.classList.add('panning');
    }
  });
  view.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, local(e));
    const pts = [...ptrs.values()];
    if (pts.length === 1) {
      const dx = pts[0].x - gest.x0, dy = pts[0].y - gest.y0;
      if (!gest.panning && Math.hypot(dx, dy) > 6) { gest.panning = true; capture(e.pointerId); view.classList.add('panning'); }
      if (gest.panning) { tx = gest.tx0 + dx; ty = gest.ty0 + dy; schedule(); }
    } else if (pts.length === 2 && gest.d0 > 0) {
      const [a, b] = pts;
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const wx = (gest.mx - gest.tx0) / gest.k0, wy = (gest.my - gest.ty0) / gest.k0;
      k = Math.min(KMAX, Math.max(KMIN, gest.k0 * (d / gest.d0))); tx = mx - wx * k; ty = my - wy * k;
      schedule();
    }
  });
  const end = (e: PointerEvent): void => {
    if (!ptrs.has(e.pointerId)) return;
    const p = ptrs.get(e.pointerId)!;
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) {
      view.classList.remove('panning');
      if (!gest.panning && e.type === 'pointerup') tapAt(p.x, p.y);
    } else gest.panning = true; // lifting one finger of a pinch is never a tap
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  // Wheel scrolls the tree (it is tall); ctrl/cmd + wheel and trackpad pinch (ctrlKey) zoom at the pointer.
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    still();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? vh() : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) { const p = local(e); zoomAt(Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.008), p.x, p.y); return; }
    if (e.shiftKey && !dx) tx -= dy; else { tx -= dx; ty -= dy; }
    schedule();
  }, { passive: false });
  view.addEventListener('dblclick', (e) => { const p = local(e); glide(); zoomAt(1.6, p.x, p.y); });
  view.addEventListener('keydown', (e) => {
    const step = 80;
    if (e.key === 'ArrowLeft') tx += step; else if (e.key === 'ArrowRight') tx -= step;
    else if (e.key === 'ArrowUp') ty += step; else if (e.key === 'ArrowDown') ty -= step;
    else if (e.key === '+' || e.key === '=') return zoomAt(1.25); else if (e.key === '-') return zoomAt(0.8);
    else return;
    e.preventDefault();
    schedule();
  });
  /** Overview: a tap zooms into the lane under it. Closer: the nearest node within 22 screen px (the portal stands for its bridge). */
  function tapAt(x: number, y: number): void {
    const wx = (x - tx) / k, wy = (y - ty) / k;
    if (world.dataset.z === 'far') { focusLane(Math.min(BRANCHES.length - 1, Math.max(0, Math.floor((wx - PAD) / LW)))); return; }
    let best: TalentNode | null = null, bd = Infinity;
    for (const n of g.nodes) { const d = (Math.hypot(pos[n.i].x - wx, pos[n.i].y - wy) - HIT[n.kind]) * k; if (d < bd) { bd = d; best = n; } }
    const dp = (Math.hypot(GHOST.x - wx, GHOST.y - wy) - 18) * k;
    if (dp < bd) { bd = dp; best = wrapBridge; }
    if (best && bd <= 22) select(best.id, false);
    else if (sel || confirmRespec) { sel = null; confirmRespec = false; paint(); }
  }
  /** Selecting keeps the node clear of the card: above the bottom sheet on phones, left of the side card on desktop. */
  function select(id: string, center: boolean): void {
    sel = id;
    confirmRespec = false;
    const n = g.byId.get(id)!, p = pos[n.i];
    if (center) {
      glide();
      k = Math.max(k, phone() ? laneK() : 0.95);
      // A keystone on a phone centres its lane, so both crests and their ribbon show.
      tx = (phone() ? 0.5 : 0.4) * vw() - (phone() && n.kind === 'keystone' ? laneX(laneOf(n)) : p.x) * k;
      ty = (phone() ? 0.3 : 0.45) * vh() - p.y * k;
      schedule();
    } else if (phone() && p.y * k + ty > vh() * 0.44) { glide(); ty = vh() * 0.32 - p.y * k; schedule(); }
    paint();
  }

  // ---------- Search ----------
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); paint(); });
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const first = g.nodes.find((n) => matches(n));
    if (first) { select(first.id, true); search.blur(); }
  });
  const hay = g.nodes.map((n) => `${n.name} ${n.text} ${n.branch} ${n.kind}`.toLowerCase());
  const matches = (n: TalentNode): boolean => query.length > 0 && hay[n.i].includes(query);

  // ---------- Paint (class and path changes only on state change) ----------
  function paint(): void {
    const r = host.state();
    const alloc = new Set(r.hero.talents);
    const free = heroFree(r.hero);
    const total = heroPoints(r.hero);
    setText(ptsChip, `Lv ${r.hero.level} · ${free} free / ${total}`);
    ptsChip.classList.toggle('has', free > 0);
    setText(crestLv, `Lv ${r.hero.level}`);
    setText(crestPts, free > 0 ? `${free} ${free === 1 ? 'point' : 'points'} to spend` : `${total} points spent`);
    crestPts.classList.toggle('has', free > 0);
    const respecFree = freeRespecIn(r.hero, host.ctx().day) === 0;
    setText(respecCost, respecFree ? 'free' : host.fmt(heroRespecCost(host.ctx())));
    const path = sel && !alloc.has(sel) ? pathTo(alloc, sel) : null;
    const pathSet = new Set(path ?? []);
    const plan = preset ? recommendedPath(preset, free, r.hero.talents) : [];
    const planSet = new Set(plan);
    const open = new Set<number>();
    let hits = 0;
    for (const n of g.nodes) {
      const on = alloc.has(n.id);
      const blocked = !on && n.kind === 'keystone' && !!blockReason(alloc, n.id);
      const near = !on && !blocked && g.adj[n.i].some((j) => alloc.has(g.nodes[j].id));
      if (near) open.add(n.i);
      const hit = matches(n);
      if (hit) hits++;
      const c = `tn tn-${n.kind}${on ? ' on' : near ? ' open' : ''}${blocked ? ' blocked' : ''}${pathSet.has(n.id) ? ' path' : ''}${planSet.has(n.id) ? ' plan' : ''}${hit ? ' hit' : ''}${query && !hit ? ' dim' : ''}${sel === n.id ? ' sel' : ''}`;
      if (nodeCls[n.i] !== c) { nodeCls[n.i] = c; nodeEl[n.i].className = c; }
    }
    portal.classList.toggle('on', alloc.has(wrapBridge.id));
    setText(found, query ? `${hits} found` : '');
    presetChips.forEach((b, i) => b.setAttribute('aria-pressed', String(PRESET_IDS[i] === preset)));
    // Edges: learned per lane (glow + core + the flowing energy), reach = learned -> available.
    const litD = BRANCHES.map(() => '');
    let reach = '';
    g.edges.forEach(([a, b], i) => {
      const ia = alloc.has(g.nodes[a].id), ib = alloc.has(g.nodes[b].id);
      if (ia && ib) litD[edgeLane[i]] += segD[i];
      else if ((ia && open.has(b)) || (ib && open.has(a))) reach += segD[i];
    });
    litD.forEach((d, i) => {
      if (litWas[i] === d) return;
      litWas[i] = d;
      lit[i].setAttribute('d', d);
      litGlow[i].setAttribute('d', d);
      flow[i].setAttribute('d', d);
    });
    if (eReach.getAttribute('d') !== reach) eReach.setAttribute('d', reach);
    ePath.setAttribute('d', chainEdges(alloc, path ?? []));
    ePlan.setAttribute('d', chainEdges(alloc, plan));
    if (fresh) { playFresh(fresh.ids, fresh.before, open); fresh = null; }
    lastOpen = open;
    planBar.hidden = !preset;
    if (preset) {
      const cost = plan.reduce((t, id) => t + g.byId.get(id)!.cost, 0);
      planBar.replaceChildren(
        h('span', { class: 'rt-plan-txt' }, h('b', {}, `${PRESETS[preset].name} path`), ` · ${plan.length} nodes · ${cost} points`),
        h('button', { class: 'rt-learn sm', tid: 'roster-tree-learnplan', disabled: plan.length === 0, onClick: () => learn(plan, `Learned ${plan.length} talents`) }, 'Learn path'));
    }
    renderCard(alloc, free, path);
  }
  function learn(ids: string[], msg: string): void {
    const before = new Set(host.state().hero.talents);
    fresh = { ids: [...ids], before };
    if (shell.run({ t: 'hero', nodes: ids }).ok) shell.toast(msg);
    else fresh = null;
  }
  /** One-shot: a bright pulse runs down each newly learned segment in order, then into the nodes it opened; each node bursts. */
  function playFresh(ids: string[], before: Set<string>, open: Set<number>): void {
    freshSvg.replaceChildren();
    const have = new Set(before);
    let step = 0;
    const run = (d: string, delay: number): void => {
      if (!d) return;
      for (const cls of ['rt-fresh-glow', 'rt-fresh-core']) {
        const p = mkPath(freshSvg, cls, d);
        p.setAttribute('pathLength', '1');
        p.style.animationDelay = `${delay}ms`;
      }
    };
    for (const id of ids) {
      const n = g.byId.get(id)!;
      const j = g.adj[n.i].find((x) => have.has(g.nodes[x].id));
      if (j !== undefined) run(segBetween(j, n.i), step * 110);
      const burst = h('span', { class: 'tn-burst' });
      burst.style.animationDelay = `${step * 110 + 180}ms`;
      burst.addEventListener('animationend', () => burst.remove());
      nodeEl[n.i].append(burst);
      have.add(id);
      step++;
    }
    for (const i of open) if (!lastOpen.has(i)) {
      const j = g.adj[i].find((x) => ids.includes(g.nodes[x].id));
      if (j !== undefined) run(segBetween(j, i), step * 110 + 120);
    }
  }
  /** Edges along a chain of new nodes, each joined to the first learned-or-chain neighbour. */
  function chainEdges(alloc: Set<string>, chain: readonly string[]): string {
    const have = new Set(alloc);
    let d = '';
    for (const id of chain) {
      const n = g.byId.get(id)!;
      const j = g.adj[n.i].find((x) => have.has(g.nodes[x].id));
      if (j !== undefined) d += segBetween(j, n.i);
      have.add(id);
    }
    return d;
  }
  function renderCard(alloc: Set<string>, free: number, path: string[] | null): void {
    const r = host.state();
    if (confirmRespec) {
      const isFree = freeRespecIn(r.hero, host.ctx().day) === 0;
      const cost = heroRespecCost(host.ctx());
      card.hidden = false;
      card.style.removeProperty('--bc');
      card.replaceChildren(
        h('div', { class: 'rt-card-top' }, h('span', { class: 'rt-kind' }, 'Respec'), h('span', { class: 'rt-branch' }, ''),
          h('button', { class: 'rt-x', 'aria-label': 'Close', tid: 'roster-tree-card-close', onClick: () => { confirmRespec = false; paint(); } }, '×')),
        h('h3', { class: 'rt-name' }, 'Reset every talent?'),
        h('p', { class: 'rt-note' }, isFree ? 'Free this time (one free reset every 7 days).' : `Costs ${host.fmt(cost)} gold (30 min of income). Next free reset in ${freeRespecIn(r.hero, host.ctx().day)} days.`),
        h('div', { class: 'rt-actions' },
          h('button', { class: 'rt-learn gold', tid: 'roster-tree-respec-yes', disabled: r.hero.talents.length <= 1, onClick: () => { confirmRespec = false; if (shell.run({ t: 'heroRespec' }).ok) shell.toast('Talents reset'); } }, isFree ? 'Reset · free' : `Reset · ${host.fmt(cost)} gold`),
          h('button', { class: 'rt-ghost', onClick: () => { confirmRespec = false; paint(); } }, 'Cancel')));
      return;
    }
    if (!sel) { card.hidden = true; return; }
    const n = g.byId.get(sel)!;
    const on = alloc.has(n.id);
    const cost = (path ?? []).reduce((t, id) => t + g.byId.get(id)!.cost, 0);
    const why = on ? null : blockReason(alloc, n.id) ?? (path === null ? 'No path from your learned talents' : cost > free ? `Needs ${cost} points (${free} free)` : null);
    const totals = heroPatch([...alloc]).add;
    const keys = Object.keys(n.eff.add ?? {}) as (keyof Patch)[];
    const now: Patch = {};
    for (const key of keys) now[key] = totals[key] ?? 0;
    const sib = siblingKeystone(n);
    const lane = laneOf(n);
    // Prerequisites in order, repeats folded: "Brace ×2 → Thick Hide".
    const pre = (path ?? []).slice(0, -1).map((id) => g.byId.get(id)!.name)
      .reduce<[string, number][]>((a, nm) => { const l = a[a.length - 1]; if (l && l[0] === nm) l[1]++; else a.push([nm, 1]); return a; }, [])
      .map(([nm, c]) => (c > 1 ? `${nm} ×${c}` : nm));
    const ks = [...alloc].filter((id) => g.byId.get(id)?.kind === 'keystone').length;
    card.hidden = false;
    if (lane >= 0) card.style.setProperty('--bc', BRANCHES[lane].color); else card.style.removeProperty('--bc');
    const kindTxt = n.kind === 'hub' ? 'Root' : n.kind === 'small' ? (n.branch === 'bridge' ? 'Bridge' : 'Talent') : n.kind === 'notable' ? 'Ability' : 'Keystone';
    card.replaceChildren(...[
      h('div', { class: 'rt-card-top' },
        h('span', { class: `rt-kind ${n.kind}` }, kindTxt),
        h('span', { class: 'rt-branch' }, n.branch === 'bridge' ? `${BRANCHES[lane].name} ↔ ${BRANCHES[(lane + 1) % BRANCHES.length].name}` : lane >= 0 ? BRANCHES[lane].name : ''),
        h('button', { class: 'rt-x', 'aria-label': 'Close', tid: 'roster-tree-card-close', onClick: () => { sel = null; paint(); } }, '×')),
      h('h3', { class: 'rt-name' }, n.name),
      h('div', { class: 'rt-effs', tid: 'roster-tree-effect' }, ...(n.kind === 'hub' ? [h('span', { class: 'rt-eff' }, 'Every path starts here.')] : partEls(n.eff, 'rt-eff'))),
      n.kind === 'hub' ? null : h('div', { class: 'rt-meta' },
        h('span', { class: 'rt-tag ro-num' }, `Cost ${n.cost} ${n.cost === 1 ? 'point' : 'points'}`),
        on ? h('span', { class: 'rt-tag ok' }, 'Learned') : pre.length ? h('span', { class: 'rt-tag ro-num' }, `Path ${path!.length} nodes · ${cost} points`) : null),
      on || n.kind === 'hub' ? null : h('p', { class: 'rt-note' }, pre.length ? `Requires first: ${pre.join(' → ')}` : path ? 'Connected to your path.' : 'Not reachable yet.'),
      sib ? h('p', { class: 'rt-note warn' }, `Choose one: learning it locks out ${g.byId.get(sib)!.name}. Keystones ${ks} / ${MAX_KEYSTONES}.`) : null,
      keys.length ? h('p', { class: 'rt-note dim ro-num' }, `Your talents now: ${patchText(now)}`) : null,
      on || n.kind === 'hub' ? null : h('div', { class: 'rt-actions' },
        h('button', {
          class: 'rt-learn', tid: 'roster-tree-learn', disabled: !!why,
          onClick: () => { if (path) learn(path, path.length > 1 ? `Learned ${path.length} talents` : `Learned ${n.name}`); },
        }, path && path.length > 1 ? `Learn path · ${cost} points` : `Learn · ${n.cost} ${n.cost === 1 ? 'point' : 'points'}`),
        why ? h('span', { class: 'rt-why' }, why) : null),
    ].filter(Boolean) as Node[]);
  }

  const part: ScreenPart = {
    el,
    update() {
      paint();
      if (!placed && view.clientWidth > 0) { placed = true; home(); }
      else if (!placed) requestAnimationFrame(() => { if (!placed && view.clientWidth > 0) { placed = true; home(); } });
    },
    open(arg) { if (g.byId.has(arg)) select(arg, true); },
    leave() { if (raf) cancelAnimationFrame(raf); raf = 0; clearTimeout(glideT); ptrs.clear(); },
  };
  return part;
}
