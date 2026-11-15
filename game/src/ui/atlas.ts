/** The Sky Atlas (v0.2 slice-atlas): a full-screen chart of floating sky-islands joined by wind currents. It opens when a pick
 *  is earned (a Guardian beaten), shows the whole chart so a player can plan a route, previews a node's exact numbers (from the
 *  core) and sends a comet down the wind current to the island picked. DOM + SVG + CSS transforms; no canvas, no Phaser.
 *  Our own concept and names (originality rule): islands, wind currents, four routes. */
import { engine } from '../core';
import { ATLAS_NODE_IDS, ATLAS_ROUTE_IDS, ATLAS_TIERS } from '../core/api';
import type { AtlasNodeId, AtlasNodeView, AtlasStat, AtlasView, GameState } from '../core/api';
import { ATLAS_TEXT, K } from '../core/balance';
import { h, setAttr, setShown, setText } from './dom';
import { art } from './icons';
import './atlas.css';

import { fmt } from './fmt';
const SVG = 'http://www.w3.org/2000/svg';
type Pt = { x: number; y: number };
type From = AtlasNodeId | 'origin';

export interface AtlasUi {
  el: HTMLElement;
  open(): void;
  close(): void;
  isOpen(): boolean;
}

const still = (): boolean =>
  document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;

function statText(x: AtlasStat, v: number): string {
  if (x.unit === '%') return `${v.toFixed(v < 10 ? 1 : 0)}%`;
  if (x.unit === 'x') return `x${v.toFixed(2)}`;
  if (x.unit === 's') return `${v.toFixed(1)} s`;
  return fmt(v);
}

export function mountAtlas(root: HTMLElement, o: {
  state: () => Readonly<GameState>;
  pick: (id: AtlasNodeId) => void;
  /** May it open on its own when a pick is earned (test mode: only with &atlas=1)? */
  autoOpen: boolean;
  /** Something else owns the screen (class picker, welcome back): wait. */
  busy: () => boolean;
}): AtlasUi {
  const view = (): AtlasView => engine.view(o.state() as GameState).atlas;

  // ---------- DOM ----------
  const sub = h('p', { class: 'sk-at-sub', tid: 'atlas-points' });
  const closeBtn = h('button', { class: 'sk-at-x', type: 'button', tid: 'atlas-close', 'aria-label': 'Close the Sky Atlas', onClick: () => close() }, 'Later');
  const head = h('header', { class: 'sk-at-head' }, h('div', {}, h('h2', {}, 'Sky Atlas'), sub), closeBtn);
  const clouds = [1, 2, 3].map((i) => h('div', { class: `sk-clouds l${i}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
  const links = document.createElementNS(SVG, 'svg');
  links.setAttribute('class', 'sk-links');
  links.setAttribute('aria-hidden', 'true');
  const world = h('div', { class: 'sk-world' }, links);
  const map = h('div', { class: 'sk-map', tid: 'atlas-map', role: 'application', 'aria-label': 'Sky Atlas chart: drag to look around' }, world);
  const routes = h('div', { class: 'sk-routes' });
  const zoomBtn = h('button', { class: 'sk-zoom', type: 'button', tid: 'atlas-zoom', 'aria-label': 'Zoom out to the whole chart', onClick: () => toggleZoom() }, h('i'));
  const foot = h('div', { class: 'sk-at-foot' }, routes, zoomBtn);
  // preview card
  const cRoute = h('span', { class: 'sk-card-route' });
  const cName = h('h3', {});
  const cText = h('p', { class: 'sk-card-text' });
  const cStats = h('div', { class: 'sk-card-stats' });
  const cNote = h('p', { class: 'sk-card-note' });
  const take = h('button', { class: 'sk-take', type: 'button', tid: 'atlas-take', onClick: () => confirm() }, 'Ride this current');
  const cardX = h('button', { class: 'sk-card-x', type: 'button', 'aria-label': 'Close the preview', onClick: () => select(null) });
  const card = h('div', { class: 'sk-card', tid: 'atlas-card', role: 'region', 'aria-live': 'polite' },
    h('div', { class: 'sk-card-top' }, cRoute, cardX), cName, cText, cStats, cNote, take);
  card.hidden = true;
  const el = h('div', { class: 'sk-atlas', tid: 'atlas', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sky Atlas' },
    h('div', { class: 'sk-at-sky', 'aria-hidden': 'true' }, ...clouds), head, map, foot, card);
  el.hidden = true;
  root.append(el);

  // ---------- chart layout (world px; tier 0 = Windgate at the bottom, climbing up) ----------
  const ROW = 104;
  const TOP = 48;
  let laneW = 92;
  const rows = ATLAS_TIERS + 2; // Windgate, tiers 1..6, Jetstream
  const pos = (tier: number, lane: number): Pt => ({ x: 12 + laneW * (lane + 0.5), y: TOP + ROW * (rows - 1 - tier) });
  const nodeEls = new Map<From, HTMLElement>();
  const linkEls = new Map<string, SVGPathElement>();
  const routeEls = new Map<string, HTMLElement>();
  const lk = (a: From, b: AtlasNodeId): string => `${a}>${b}`;

  const originEl = h('div', { class: 'sk-node origin', tid: 'atlas-node-origin', 'data-state': 'taken' },
    h('span', { class: 'sk-isle' }, h('span', { class: 'sk-rock' }, h('span', { class: 'sk-ico gate' }))), h('span', { class: 'sk-label' }, ATLAS_TEXT.start));
  world.append(originEl);
  nodeEls.set('origin', originEl);
  const v0 = view();
  ATLAS_NODE_IDS.forEach((id, i) => {
    const n = v0.nodes.find((x) => x.id === id)!;
    const ico = h('span', { class: 'sk-ico' });
    if (n.icon) art(ico, n.icon as Parameters<typeof art>[1]);
    // The button is a still hit area; the rock inside it floats (a moving target would dodge a finger).
    const rock = h('span', { class: 'sk-rock' }, ico);
    rock.style.setProperty('--bob', `${5 + (i % 5) * 0.7}s`);
    rock.style.setProperty('--delay', `${-(i * 0.83) % 5}s`);
    const isle = h('button', { class: 'sk-isle', type: 'button', 'aria-label': n.name, onClick: () => { if (!dragged) select(id); } }, rock);
    const node = h('div', { class: `sk-node${n.capstone ? ' cap' : ''}${id === 'jetstream' ? ' jet' : ''}`, tid: `atlas-node-${id}`, 'data-route': n.route ?? 'all' },
      isle, h('span', { class: 'sk-rank' }), h('span', { class: 'sk-label' }, n.name));
    world.append(node);
    nodeEls.set(id, node);
  });
  for (const [a, b] of v0.edges) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('class', 'sk-link');
    links.append(p);
    linkEls.set(lk(a, b), p);
  }
  for (const r of v0.routes) {
    const pips = h('span', { class: 'sk-pips' }, ...Array.from({ length: r.need }, () => h('i')));
    const chip = h('button', { class: 'sk-route', type: 'button', tid: `atlas-route-${r.id}`, 'data-route': r.id, onClick: () => selectRoute(r.id) },
      h('b', {}, r.short), pips);
    routes.append(chip);
    routeEls.set(r.id, chip);
  }

  function layout(): void {
    const w = map.clientWidth || root.clientWidth || 390;
    laneW = Math.max(84, Math.floor((w - 24) / ATLAS_ROUTE_IDS.length));
    const W = 24 + laneW * ATLAS_ROUTE_IDS.length;
    const H = TOP * 2 + ROW * (rows - 1);
    world.style.width = `${W}px`;
    world.style.height = `${H}px`;
    links.setAttribute('viewBox', `0 0 ${W} ${H}`);
    links.setAttribute('width', String(W));
    links.setAttribute('height', String(H));
    const at = (id: From): Pt => {
      if (id === 'origin') return pos(0, 1.5);
      const n = v0.nodes.find((x) => x.id === id)!;
      return pos(n.tier, n.lane);
    };
    for (const [id, node] of nodeEls) {
      const p = at(id);
      node.style.transform = `translate(${p.x}px, ${p.y}px)`;
      node.style.setProperty('--lw', `${laneW - 8}px`);
    }
    for (const [a, b] of v0.edges) {
      const p = at(a);
      const q = at(b);
      const r = 26;
      const midY = (p.y + q.y) / 2;
      linkEls.get(lk(a, b))!.setAttribute('d', `M ${p.x} ${p.y - r} C ${p.x} ${midY}, ${q.x} ${midY}, ${q.x} ${q.y + r}`);
    }
    clampPan();
    applyPan();
  }

  // ---------- pan + zoom ----------
  let px = 0, py = 0, zoom = 1, dragged = false;
  const pointers = new Map<number, Pt>();
  let downAt: Pt = { x: 0, y: 0 };
  let pinch0 = 0, zoom0 = 1;
  function clampPan(): void {
    const vw = map.clientWidth, vh = map.clientHeight;
    const W = world.offsetWidth * zoom, H = world.offsetHeight * zoom;
    px = W <= vw ? (vw - W) / 2 : Math.min(0, Math.max(vw - W, px));
    py = H <= vh ? (vh - H) / 2 : Math.min(0, Math.max(vh - H, py));
  }
  function applyPan(): void {
    world.style.transform = `translate3d(${px}px, ${py}px, 0) scale(${zoom})`;
    clouds.forEach((c, i) => { c.style.transform = `translate3d(${px * (0.12 + i * 0.14)}px, ${py * (0.12 + i * 0.14)}px, 0)`; });
    map.dataset.pan = `${Math.round(px)},${Math.round(py)}`;
  }
  map.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      dragged = false;
      downAt = { x: e.clientX, y: e.clientY };
    }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
      zoom0 = zoom;
    }
  });
  map.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size === 2 && pinch0 > 0) {
      const [a, b] = [...pointers.values()];
      setZoom(Math.min(1.4, Math.max(0.55, zoom0 * (Math.hypot(a.x - b.x, a.y - b.y) / pinch0))));
      dragged = true;
      return;
    }
    if (!dragged && Math.hypot(cur.x - downAt.x, cur.y - downAt.y) < 6) return; // a tap, not a drag (yet)
    if (!dragged) { dragged = true; px += cur.x - downAt.x; py += cur.y - downAt.y; }
    else { px += cur.x - prev.x; py += cur.y - prev.y; }
    clampPan();
    applyPan();
  });
  const up = (e: PointerEvent): void => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch0 = 0;
    setTimeout(() => { if (pointers.size === 0) dragged = false; }, 0);
  };
  map.addEventListener('pointerup', up);
  map.addEventListener('pointercancel', up);
  map.addEventListener('wheel', (e) => { e.preventDefault(); px -= e.deltaX; py -= e.deltaY; clampPan(); applyPan(); }, { passive: false });
  function setZoom(z: number): void {
    const vw = map.clientWidth / 2, vh = map.clientHeight / 2;
    // keep the chart point under the view's centre where it is
    const wx = (vw - px) / zoom, wy = (vh - py) / zoom;
    zoom = z;
    px = vw - wx * zoom;
    py = vh - wy * zoom;
    clampPan();
    applyPan();
    zoomBtn.classList.toggle('out', zoom < 0.9);
    setAttr(zoomBtn, 'aria-label', zoom < 0.9 ? 'Zoom in' : 'Zoom out to the whole chart');
  }
  function toggleZoom(): void {
    const fit = Math.min(1, map.clientHeight / world.offsetHeight, map.clientWidth / world.offsetWidth);
    world.classList.add('easing');
    setZoom(zoom < 0.9 ? 1 : Math.max(0.5, fit));
    setTimeout(() => world.classList.remove('easing'), 400);
  }
  function centreOn(id: From): void {
    const n = nodeEls.get(id);
    if (!n) return;
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(n.style.transform);
    if (!m) return;
    px = map.clientWidth / 2 - Number(m[1]) * zoom;
    py = map.clientHeight * 0.62 - Number(m[2]) * zoom;
    clampPan();
    applyPan();
  }

  // ---------- state ----------
  let v: AtlasView = v0;
  let selected: AtlasNodeId | null = null;
  let busyAnim = false;
  function render(): void {
    v = view();
    const pts = v.points;
    setText(sub, pts > 0 ? `${pts} ${pts === 1 ? 'pick' : 'picks'} to spend · tap a glowing island` : `Next pick: beat the Guardian on floor ${v.nextPickFloor}`);
    el.classList.toggle('can-pick', v.canPick);
    for (const n of v.nodes) {
      const node = nodeEls.get(n.id)!;
      setAttr(node, 'data-state', n.state);
      node.classList.toggle('sel', selected === n.id);
      setText(node.querySelector('.sk-rank')!, n.id === 'jetstream' && n.rank > 0 ? `x${n.rank}` : '');
    }
    const path: From[] = ['origin', ...(o.state().atlas.path as AtlasNodeId[])];
    const onPath = new Set<string>();
    for (let i = 1; i < path.length; i++) onPath.add(lk(path[i - 1], path[i] as AtlasNodeId));
    for (const [k, p] of linkEls) {
      const [a, b] = k.split('>') as [From, AtlasNodeId];
      const open = a === v.current && v.nodes.find((x) => x.id === b)?.state === 'reachable';
      setAttr(p, 'class', `sk-link${onPath.has(k) ? ' lit' : open ? ' open' : ''}${open && b === selected ? ' chosen' : ''}`);
      p.dataset.route = b === 'jetstream' ? 'all' : b.replace(/\d$/, '');
    }
    for (const r of v.routes) {
      const chip = routeEls.get(r.id)!;
      chip.classList.toggle('bonus', r.bonus);
      chip.querySelectorAll('.sk-pips i').forEach((p, i) => p.classList.toggle('on', i < r.count));
      chip.title = r.bonusText;
    }
    if (selected) showCard(v.nodes.find((x) => x.id === selected)!);
  }
  function showCard(n: AtlasNodeView): void {
    const route = v.routes.find((r) => r.id === n.route);
    setText(cRoute, route ? route.name : 'Every route');
    card.dataset.route = n.route ?? 'all';
    setText(cName, n.name + (n.capstone ? ' · capstone' : ''));
    setText(cText, n.text);
    cStats.replaceChildren(...(n.preview ?? []).map((x) =>
      h('div', { class: 'sk-stat' }, h('span', {}, x.label), h('b', {}, `${statText(x, x.before)} → ${statText(x, x.after)}`))));
    setShown(cStats, !!n.preview?.length);
    const note = n.state === 'reachable'
      ? (v.points > 0 ? (n.id === 'jetstream' ? ATLAS_TEXT.jetstreamRank(n.rank + 1, K.jetstreamMax) : '') : `Beat the Guardian on floor ${v.nextPickFloor} to earn a pick`)
      : n.state === 'taken' ? 'On your route this climb' : n.state === 'passed' ? 'Passed: the wind has carried you beyond it' : 'Locked: reach it along a wind current';
    setText(cNote, note);
    setShown(cNote, note !== '');
    setShown(take, n.state === 'reachable');
    (take as HTMLButtonElement).disabled = !(n.state === 'reachable' && v.points > 0) || busyAnim;
    card.hidden = false;
  }
  function select(id: AtlasNodeId | null): void {
    selected = id;
    if (!id) card.hidden = true;
    render();
  }
  function selectRoute(r: string): void {
    const route = v.routes.find((x) => x.id === r);
    if (!route) return;
    selected = null;
    setText(cRoute, route.name);
    card.dataset.route = r;
    setText(cName, route.bonus ? `${route.name}: set bonus active` : `${route.name}: ${route.count} of ${route.need} for the set bonus`);
    setText(cText, `${route.text}. ${route.bonusText}`);
    cStats.replaceChildren();
    setShown(cStats, false);
    setShown(cNote, false);
    setShown(take, false);
    card.hidden = false;
    render();
  }

  // ---------- picking: a comet rides the wind current to the new island ----------
  function confirm(): void {
    const id = selected;
    if (!id || busyAnim) return;
    const from = v.current;
    const n = v.nodes.find((x) => x.id === id);
    if (!n || n.state !== 'reachable' || v.points < 1) return;
    o.pick(id);
    const after = view();
    if (!after.nodes.find((x) => x.id === id && (x.state === 'taken' || x.rank > n.rank))) { render(); return; } // the core refused
    card.hidden = true;
    selected = null;
    const finish = (): void => {
      busyAnim = false;
      render();
      const node = nodeEls.get(id)!;
      node.classList.remove('burst');
      void node.offsetWidth;
      node.classList.add('burst');
      if (after.points < 1) setTimeout(() => { if (!el.hidden) close(); }, still() ? 300 : 1100);
      else setTimeout(() => centreOn(id), 250);
    };
    const path = linkEls.get(lk(from, id));
    if (still() || !path) return finish();
    busyAnim = true;
    path.setAttribute('class', 'sk-link open riding');
    const comet = document.createElementNS(SVG, 'circle');
    comet.setAttribute('class', 'sk-comet');
    comet.setAttribute('r', '7');
    links.append(comet);
    const len = path.getTotalLength();
    const t0 = performance.now();
    const MS = 720;
    const step = (t: number): void => {
      const k = Math.min(1, (t - t0) / MS);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const p = path.getPointAtLength(len * e);
      comet.setAttribute('cx', String(p.x));
      comet.setAttribute('cy', String(p.y));
      if (k < 1) requestAnimationFrame(step);
      else {
        comet.remove();
        finish();
      }
    };
    requestAnimationFrame(step);
  }

  // ---------- open / close ----------
  function open(): void {
    if (!el.hidden) return render();
    el.hidden = false;
    selected = null;
    card.hidden = true;
    render();
    requestAnimationFrame(() => {
      layout();
      centreOn(v.current);
      if (v.canPick) {
        const first = v.nodes.find((n) => n.state === 'reachable');
        if (first && document.activeElement === document.body) nodeEls.get(first.id)?.querySelector<HTMLElement>('.sk-isle')?.focus({ preventScroll: true });
      }
    });
    el.classList.remove('in');
    void el.offsetWidth;
    el.classList.add('in');
  }
  function close(): void {
    el.hidden = true;
    card.hidden = true;
    selected = null;
  }
  addEventListener('resize', () => { if (!el.hidden) layout(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  // Open on the earn event: unspent picks rose (a Guardian beaten, a Reforge from Basecamp, an old save's Boons migrated).
  let lastPoints = 0;
  setInterval(() => {
    if (document.hidden) return; // no work while the page is hidden (PERF-BUDGET)
    const p = o.state().atlas.points;
    if (p > lastPoints && o.autoOpen && el.hidden && !o.busy()) open();
    if (p <= lastPoints || (o.autoOpen && !o.busy()) || !o.autoOpen) lastPoints = p; // a busy screen keeps the rise pending
  }, 200);

  return { el, open, close, isOpen: () => !el.hidden };
}
