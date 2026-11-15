/**
 * Inventory (UI spec §4): a virtualised grid (only visible rows + 2 overscan rows exist; tiles are pooled by index modulo
 * the pool so a scroll of one row rewrites one row of tiles), filters, sort, multi-select salvage with a confirmation, lock
 * toggles and the auto-salvage rules.
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { Item, Rarity } from '../../core/gear-data';
import { salvage, salvageBelow, setLock } from '../../core/enchant';
import { press, tile, updateTile, type UiCtx } from './common';
import { fmtNum, KIND_NAME } from './format';
import { belowIds, DEFAULT_FILTER, gridCols, invItems, salvagePreview, windowRange, type InvFilter, type InvKind, type InvSort } from './model';
import { wallet, type Sheet } from './sheet';

let lastFilter: InvFilter = { ...DEFAULT_FILTER };
const SORTS: [InvSort, string][] = [['power', 'Power'], ['rarity', 'Rarity'], ['ilvl', 'Item level'], ['newest', 'Newest']];
const GAP = 6;

/** Rolling update timings of the grid (ms per scroll frame), read by the perf e2e. */
export const gridStats: number[] = [];

export function openInventory(c: UiCtx, s: Sheet, arg?: string | number): void {
  const { host } = c;
  const f: InvFilter = { ...lastFilter, ...(typeof arg === 'string' ? { kind: arg as InvKind } : {}) };
  const upWallet = wallet(host, s.aside, ['glimmer', 'starsilver']);
  // ---- toolbar ----
  const count = h('span', { class: 'gx-count', tid: 'gx-inv-count' });
  const sortBtn = h('button', { class: 'gx-pill', tid: 'gx-inv-sort' });
  const selBtn = h('button', { class: 'gx-pill', tid: 'gx-inv-select' }, 'Select');
  const menuBtn = h('button', { class: 'gx-pill icon', tid: 'gx-inv-menu', 'aria-label': 'Salvage rules' }, '•••');
  const kinds: [InvKind, string][] = [['all', 'All'], ...D.SLOT_KINDS.map((k): [InvKind, string] => [k, KIND_NAME[k]]), ['sets', 'Sets'], ['locked', 'Locked']];
  const chips = h('div', { class: 'gx-chiprow', role: 'tablist' }, ...kinds.map(([k, label]) => {
    const b = h('button', { class: 'gx-chip', tid: `gx-inv-kind-${k}`, 'data-k': k }, label);
    press(host, b, () => { f.kind = k; changed(); });
    return b;
  }));
  const dots = h('div', { class: 'gx-rdots' }, h('span', { class: 'gx-lbl' }, 'Rarity'), ...D.RARITIES.map((r) => {
    const b = h('button', { class: 'gx-rdot', tid: `gx-inv-r${r}`, 'data-r': r, 'aria-label': D.RARITY[r].name, title: D.RARITY[r].name });
    press(host, b, () => { f.rarities ^= 1 << r; changed(); });
    return b;
  }));
  s.body.classList.add('gx-inv');
  s.body.append(h('div', { class: 'gx-invbar' }, count, sortBtn, selBtn, menuBtn), chips, dots);
  // ---- grid ----
  const spacer = h('div', { class: 'gx-spacer' });
  const scroller = h('div', { class: 'gx-grid', tid: 'gx-inv-grid' }, spacer);
  const empty = h('p', { class: 'gx-empty', tid: 'gx-inv-empty' }, 'Nothing here yet. Gear drops from Guardians, caches and summons.');
  s.body.append(scroller, empty);
  // ---- bulk bar ----
  const selInfo = h('span', { class: 'gx-selinfo', tid: 'gx-inv-selinfo' });
  const lockAll = h('button', { class: 'gx-btn secondary', tid: 'gx-inv-lock' }, 'Lock');
  const salv = h('button', { class: 'gx-btn danger', tid: 'gx-inv-salvage' }, 'Salvage');
  s.foot.append(selInfo, lockAll, salv);

  let items: Item[] = [];
  let selecting = false;
  const sel = new Set<number>();
  let cols = 5, tileW = 64, rowH = 70, pool: HTMLElement[] = [];
  const assigned = new Map<HTMLElement, number>();

  const layout = () => {
    const w = scroller.clientWidth - 2;
    if (w <= 0) return;
    ({ cols, tile: tileW } = gridCols(w, 62, GAP, 84));
    rowH = tileW + GAP;
    const rows = Math.ceil(items.length / cols);
    spacer.style.height = `${rows * rowH}px`;
    const P = (Math.ceil(scroller.clientHeight / rowH) + 5) * cols;
    while (pool.length < P) {
      const t = tile(host, null, { size: 'md' });
      t.classList.add('gx-vt');
      t.hidden = true;
      scroller.append(t);
      pool.push(t);
    }
    for (const t of pool) { t.style.width = t.style.height = `${tileW}px`; assigned.delete(t); }
    render();
  };
  const render = () => {
    const t0 = performance.now();
    const g = host.gear();
    const rows = Math.ceil(items.length / cols);
    const { first, last } = windowRange(scroller.scrollTop, scroller.clientHeight, rowH, rows, 2);
    const P = pool.length;
    const lo = first * cols, hi = Math.min(items.length, last * cols);
    const live = new Set<HTMLElement>();
    for (let i = lo; i < hi; i++) {
      const t = pool[i % P];
      live.add(t);
      const it = items[i];
      if (assigned.get(t) !== i) {
        assigned.set(t, i);
        t.style.transform = `translate(${(i % cols) * (tileW + GAP)}px, ${Math.floor(i / cols) * rowH}px)`;
        t.dataset.id = String(it.id);
        t.setAttribute('data-testid', `gx-inv-item-${it.id}`);
      }
      updateTile(host, t, it, g);
      t.classList.toggle('sel', sel.has(it.id));
      if (t.hidden) t.hidden = false;
    }
    for (const t of pool) if (!live.has(t) && !t.hidden) { t.hidden = true; assigned.delete(t); t.removeAttribute('data-testid'); delete t.dataset.id; }
    gridStats.push(performance.now() - t0);
    if (gridStats.length > 600) gridStats.splice(0, 300);
  };
  let raf = 0;
  scroller.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }, { passive: true });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layout()) : null;
  ro?.observe(scroller);
  scroller.addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('.gx-vt');
    if (!t?.dataset.id) return;
    const id = Number(t.dataset.id);
    host.sfx('tap');
    if (selecting) {
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      t.classList.toggle('sel', sel.has(id));
      bulk();
    } else void c.open('item', id);
  });

  const bulk = () => {
    s.foot.hidden = !selecting;
    s.el.classList.toggle('gx-has-foot', selecting);
    setText(selBtn, selecting ? 'Done' : 'Select');
    selBtn.setAttribute('aria-pressed', String(selecting));
    const p = salvagePreview(host.gear(), sel);
    setText(selInfo, sel.size ? `${sel.size} picked · +${fmtNum(p.glimmer)} Glimmer${p.starsilver ? ` · +${fmtNum(p.starsilver)} Starsilver` : ''}` : 'Tap items to pick them');
    salv.disabled = p.n === 0;
    lockAll.disabled = sel.size === 0;
    const g = host.gear();
    setText(lockAll, [...sel].some((id) => !g.items.find((i) => i.id === id)?.locked) ? 'Lock' : 'Unlock');
  };
  press(host, selBtn, () => { selecting = !selecting; sel.clear(); bulk(); render(); });
  press(host, lockAll, () => {
    const g = host.gear();
    const lock = [...sel].some((id) => !g.items.find((i) => i.id === id)?.locked);
    c.act((gg) => { for (const id of sel) setLock(gg, id, lock); return { ok: true, events: [] }; }, 'lock');
    bulk();
  }, null);
  press(host, salv, async () => {
    const p = salvagePreview(host.gear(), sel);
    const ok = await c.layer.confirm({
      title: `Salvage ${p.n} item${p.n === 1 ? '' : 's'}?`, ok: 'Salvage', danger: true, tid: 'gx-confirm-salvage',
      text: `You get ${fmtNum(p.glimmer)} Glimmer${p.starsilver ? ` and ${fmtNum(p.starsilver)} Starsilver` : ''}. Socketed gems return to your pouch.${p.skipped ? ` ${p.skipped} locked or equipped item${p.skipped === 1 ? ' is' : 's are'} kept.` : ''}`,
    });
    if (!ok) return;
    const r = c.act((g) => salvage(g, [...sel]), 'salvage');
    if (r.ok) { c.layer.toast(`Salvaged ${r.value!.length} · +${fmtNum(p.glimmer)} Glimmer`, { icon: 'cur-glimmer' }); sel.clear(); selecting = false; bulk(); }
  }, null);
  press(host, sortBtn, () => { const i = SORTS.findIndex(([k]) => k === f.sort); f.sort = SORTS[(i + 1) % SORTS.length][0]; changed(); });
  press(host, menuBtn, () => openRules(c));

  const changed = () => {
    lastFilter = { ...f };
    for (const b of Array.from(chips.children) as HTMLElement[]) b.setAttribute('aria-pressed', String(b.dataset.k === f.kind));
    for (const b of Array.from(dots.querySelectorAll<HTMLElement>('.gx-rdot'))) b.setAttribute('aria-pressed', String(!!(f.rarities & (1 << Number(b.dataset.r)))));
    setText(sortBtn, `Sort: ${SORTS.find(([k]) => k === f.sort)![1]}`);
    s.update();
    scroller.scrollTop = 0;
    render();
  };
  s.update = () => {
    const g = host.gear();
    items = invItems(g, f);
    setText(count, `${g.items.length} / ${D.INVENTORY_CAP}`);
    count.classList.toggle('full', g.items.length >= D.INVENTORY_CAP - 10);
    empty.hidden = items.length > 0;
    for (const id of [...sel]) if (!g.items.some((i) => i.id === id)) sel.delete(id);
    upWallet();
    layout();
    if (selecting) bulk();
  };
  s.onClose = () => {
    ro?.disconnect();
    cancelAnimationFrame(raf);
    if (host.gear().items.some((i) => i.fresh)) c.act((g) => { for (const i of g.items) i.fresh = false; return { ok: true, events: [] }; }, null);
  };
  changed();
}

/** The grid's menu: one-tap salvage of Common/Uncommon and the auto-salvage setting. */
function openRules(c: UiCtx): void {
  const { host } = c;
  const s = c.layer.open({ id: 'inv-rules', title: 'Salvage rules', card: true });
  const lines = h('div', { class: 'gx-stack' });
  s.body.append(lines);
  const draw = () => {
    const g = host.gear();
    lines.replaceChildren();
    for (const r of [0, 1] as Rarity[]) {
      const ids = belowIds(g, r);
      const p = salvagePreview(g, ids);
      const b = h('button', { class: 'gx-btn danger wide', tid: `gx-salvage-below-${r}` }, `Salvage all ${r === 0 ? 'Common' : 'Common + Uncommon'} (${ids.length})`);
      b.disabled = !ids.length;
      press(host, b, async () => {
        const ok = await c.layer.confirm({ title: `Salvage ${ids.length} items?`, ok: 'Salvage', danger: true, tid: 'gx-confirm-below',
          text: `+${fmtNum(p.glimmer)} Glimmer. Equipped, locked, set, unique and forged items are never included.` });
        if (ok && c.act((gg) => salvageBelow(gg, r), 'salvage').ok) c.layer.toast(`Salvaged ${ids.length} items`, { icon: 'cur-glimmer' });
      }, null);
      lines.append(b);
    }
    lines.append(h('p', { class: 'gx-note' }, 'Auto-salvage new items (never set pieces or uniques):'));
    const seg = h('div', { class: 'gx-seg' });
    for (const [v, label] of [[-1, 'Off'], [0, 'Common'], [1, 'Uncommon']] as const) {
      const b = h('button', { class: 'gx-segbtn', tid: `gx-auto-${v}`, 'aria-pressed': String(g.autoSalvage === v) }, label);
      press(host, b, () => { c.act((gg) => { gg.autoSalvage = v; return { ok: true, events: [] }; }, null); draw(); });
      seg.append(b);
    }
    lines.append(seg);
  };
  s.update = draw;
  draw();
}
