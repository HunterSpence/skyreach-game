/**
 * Enchant / Reshape / Rebind (UI spec §6). Enchant: the chance ring (base + Resolve), costs, the Resolve (pity) bar, the
 * Ward toggle, and the strike sequence: BUILD-UP (hammer raise, glow ramp) -> STRIKE (shake, sparks) -> success burst and a
 * "+7" stamp, or a soft fail (materials fly off, "Resolve +50%" floats up). Hold the button to repeat.
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { Item } from '../../core/gear-data';
import { itemById, itemName, kindOf, statValue } from '../../core/gear';
import { enchant, enchantQuote, rebind, reshape } from '../../core/enchant';
import { icon } from './art';
import { btn, press, rarityAttr, tile, updateTile, type UiCtx } from './common';
import { burst, calm, floatText, replay, Timeline } from './fx';
import { fmtNum, pct, statValueText } from './format';
import { costChip, tabs, wallet, type Sheet } from './sheet';

type Tab = 'enchant' | 'reshape' | 'rebind';
const HAMMER = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M20 6h18v10H20z" fill="#c9d3e6"/><path d="M20 6h18v3H20z" fill="#fff" fill-opacity=".6"/><path d="M26 16h6v28h-6z" fill="#8a5b2e"/><path d="M14 8h6v6h-6z" fill="#9aa6bd"/></svg>';
let stopOnFail = false;

export function openEnchant(c: UiCtx, s: Sheet, arg: string): void {
  const { host } = c;
  const [idS, tabS] = arg.split(':');
  const id = Number(idS);
  let tab: Tab = (tabS as Tab) || 'enchant';
  const live = (): Item | undefined => itemById(host.gear(), id);
  const upWallet = wallet(host, s.aside, ['glimmer', 'starsilver', 'skyhearts']);
  s.el.classList.add('gx-enchsheet');
  // ---- stage (shared by all tabs) ----
  const big = tile(host, null, { size: 'lg', tid: 'gx-ench-tile' });
  const hammer = h('span', { class: 'gx-hammer', 'aria-hidden': 'true' });
  hammer.innerHTML = HAMMER;
  const stamp = h('b', { class: 'gx-stamp', tid: 'gx-ench-stamp', 'aria-hidden': 'true' });
  const stage = h('div', { class: 'gx-anvil', tid: 'gx-ench-stage' }, h('i', { class: 'gx-anvil-glow' }), big, hammer, stamp);
  const nm = h('h3', { class: 'gx-iname center' });
  const step = h('p', { class: 'gx-step', tid: 'gx-ench-step' });
  s.body.append(stage, nm, step);
  const t = tabs(s.body, [['enchant', 'Enchant'], ['reshape', 'Reshape'], ['rebind', 'Rebind']], (v) => { tab = v; s.update(); }, 'gx-ench-tab');
  const panes = { enchant: h('div', { class: 'gx-pane' }), reshape: h('div', { class: 'gx-pane' }), rebind: h('div', { class: 'gx-pane' }) };
  s.body.append(panes.enchant, panes.reshape, panes.rebind);
  s.foot.hidden = false;
  s.el.classList.add('gx-has-foot');

  // ---- Enchant pane ----
  const ringBase = svgArc('gx-ring-base'), ringPity = svgArc('gx-ring-pity');
  const ringN = h('b', { class: 'gx-ring-n', tid: 'gx-ench-chance' });
  const ring = h('div', { class: 'gx-ring' }, svgRing(ringBase, ringPity), h('div', { class: 'gx-ring-t' }, ringN, h('span', {}, 'success')));
  const split = h('p', { class: 'gx-split' });
  const before = h('div', { class: 'gx-ba', tid: 'gx-ench-lines' });
  const costs = h('div', { class: 'gx-costs', tid: 'gx-ench-cost' });
  const resolve = h('div', { class: 'gx-resolve', tid: 'gx-ench-resolve' }, h('span', { class: 'gx-lbl' }, 'Resolve'), h('div', { class: 'gx-track' }, h('i', { class: 'gx-fill' })), h('span', { class: 'gx-bar-l' }));
  const ward = h('button', { class: 'gx-switch ward', tid: 'gx-ench-ward', role: 'switch' }, h('i', {}), h('span', {}));
  const sof = h('button', { class: 'gx-switch', tid: 'gx-ench-stoponfail', role: 'switch' }, h('i', {}), h('span', {}, 'Stop on fail'));
  panes.enchant.append(h('div', { class: 'gx-enchtop' }, ring, h('div', { class: 'gx-enchinfo' }, split, costs, resolve)), before, h('div', { class: 'gx-toggles' }, ward, sof),
    h('p', { class: 'gx-note' }, 'A failed enchant costs only the materials and raises your next chance (Resolve). Nothing breaks or drops a level. Hold the button to keep going.'));
  const go = btn('Enchant', 'primary wide', 'gx-ench-go');
  let wardOn = false, busy = false;
  press(host, ward, () => { wardOn = !wardOn; s.update(); });
  press(host, sof, () => { stopOnFail = !stopOnFail; s.update(); });

  /** One attempt with its animation; resolves to the outcome (null = could not try). */
  const attempt = async (): Promise<boolean | null> => {
    const it = live();
    if (!it || busy) return null;
    const q = enchantQuote(it);
    if (q.capped) return null;
    busy = true;
    go.classList.add('busy');
    const quick = calm(host);
    const tl = new Timeline();
    stage.classList.add('charging');
    await tl.wait(quick ? 0 : 260);
    host.sfx('strike');
    const res = c.act((g, _ctx, rng) => enchant(g, id, rng, { ward: wardOn && q.ward !== null }), null);
    stage.classList.remove('charging');
    replay(stage, 'struck');
    burst(stage, '#ffd27a', 4, host, { dist: 34 });
    busy = false;
    go.classList.remove('busy');
    if (!res.ok) { s.update(); return null; }
    const ok = !!res.value;
    const after = live()!;
    if (ok) {
      host.sfx('success');
      setText(stamp, `+${after.plus}`);
      replay(stamp, 'show');
      replay(stage, 'win');
      burst(stage, D.RARITY[after.rarity].color, after.plus >= 10 ? 18 : 12, host, { dist: 90, confetti: after.rarity >= 3 && after.plus % 5 === 0 });
      if (wardOn) wardOn = false;
    } else {
      host.sfx('fail');
      replay(stage, 'lose');
      floatText(stage, `Resolve +${Math.round(D.ENCHANT_PITY_STEP * 100)}%`, 'resolve');
      for (const cur of ['glimmer', 'starsilver'] as const) {
        if (cur === 'starsilver' && !q.starsilver) continue;
        const f = icon(host, `cur-${cur}`, 'gx-matfly');
        f.style.setProperty('--dx', cur === 'glimmer' ? '-60px' : '60px');
        f.addEventListener('animationend', () => f.remove(), { once: true });
        setTimeout(() => f.remove(), 1200);
        stage.append(f);
      }
    }
    s.update();
    return ok;
  };
  // tap = one attempt; hold = repeat until success, the cap, no materials, or a failure with "stop on fail"
  let holdT = 0, holding = false, held = false;
  const stopHold = () => { clearTimeout(holdT); holding = false; go.classList.remove('holding'); };
  go.addEventListener('pointerdown', () => {
    held = false;
    holdT = window.setTimeout(async () => {
      held = holding = true;
      go.classList.add('holding');
      while (holding) {
        const r = await attempt();
        if (r === null || r === true || (r === false && stopOnFail)) break;
        await new Timeline().wait(calm(host) ? 60 : 380);
      }
      stopHold();
    }, 450);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const) go.addEventListener(ev, stopHold);
  window.addEventListener('pointerup', stopHold);
  s.onClose = () => { stopHold(); window.removeEventListener('pointerup', stopHold); };
  go.addEventListener('click', () => { if (held) { held = false; return; } void attempt(); }); // the click that ends a hold is not a tap

  // ---- Reshape pane ----
  let pick = 0;
  const rlist = h('div', { class: 'gx-stack', tid: 'gx-reshape-list' });
  const rcost = h('div', { class: 'gx-costs' });
  panes.reshape.append(h('p', { class: 'gx-note' }, 'Pick a substat to reroll. The new stat is never the main stat, another substat or the old one.'), rlist, rcost);
  const reshapeGo = btn('Reshape', 'primary wide', 'gx-reshape-go');
  press(host, reshapeGo, async () => {
    const res = c.act((g, _x, rng) => reshape(g, id, pick, rng), 'reshape');
    if (!res.ok) return;
    s.update();
    const row = rlist.children[pick] as HTMLElement | undefined;
    if (row) { replay(row, 'gx-flip'); burst(row, '#8ff7ff', 6, host, { dist: 40 }); }
  }, null);

  // ---- Rebind pane ----
  let other: number | null = null;
  const blist = h('div', { class: 'gx-stack', tid: 'gx-rebind-list' });
  const bsum = h('p', { class: 'gx-split', tid: 'gx-rebind-sum' });
  panes.rebind.append(h('p', { class: 'gx-note' }, 'Move an enchant level between two items of the same slot for 20% of the Glimmer spent on it. A better drop never feels like a loss.'), blist, bsum);
  const rebindGo = btn('Rebind', 'primary wide', 'gx-rebind-go');
  press(host, rebindGo, () => {
    const it = live(), o = other === null ? undefined : itemById(host.gear(), other);
    if (!it || !o) return;
    const [from, to] = it.plus > o.plus ? [it, o] : [o, it];
    if (c.act((g) => rebind(g, from.id, to.id), 'success').ok) { replay(stage, 'win'); burst(stage, '#8ff7ff', 12, host); }
  }, null);

  s.update = () => {
    const g = host.gear(), it = live();
    if (!it) { s.close(); return; }
    upWallet();
    const celestial = it.rarity === D.CELESTIAL;
    if (celestial && tab === 'reshape') tab = 'enchant';
    t.set(tab);
    (t.el.children[1] as HTMLElement).hidden = celestial;
    for (const k of Object.keys(panes) as Tab[]) panes[k].hidden = k !== tab;
    updateTile(host, big, it, null);
    setText(nm, itemName(it));
    rarityAttr(nm, it.rarity);
    rarityAttr(stage, it.rarity);
    const q = enchantQuote(it);
    const cap = D.RARITY[it.rarity].cap;
    setText(step, q.capped ? `+${it.plus} · at its cap` : `+${it.plus}  →  +${it.plus + 1}`);
    s.foot.replaceChildren(tab === 'enchant' ? go : tab === 'reshape' ? reshapeGo : rebindGo);
    if (tab === 'enchant') {
      const base = q.capped ? 0 : D.ENCHANT_CHANCE[it.plus];
      const total = wardOn && q.ward !== null ? 1 : q.chance;
      setArc(ringBase, Math.min(base, total));
      setArc(ringPity, total, Math.min(base, total));
      setText(ringN, q.capped ? 'MAX' : pct(total));
      setText(split, q.capped ? `Enchant level ${it.plus} of ${cap}.` : wardOn && q.ward !== null ? 'Ward: this attempt cannot fail.' : total > base ? `${pct(base)} + ${pct(total - base)} Resolve` : `${pct(base)} base chance`);
      costs.replaceChildren(...(q.capped ? [] : [costChip(host, g, 'glimmer', q.glimmer), ...(q.starsilver ? [costChip(host, g, 'starsilver', q.starsilver)] : []),
        ...(wardOn && q.ward !== null ? [costChip(host, g, 'skyhearts', q.ward)] : [])]));
      // Resolve bar: failures so far vs the failures that make the next try certain
      const need = base >= 1 || q.capped ? 0 : Math.ceil((1 / base - 1) / D.ENCHANT_PITY_STEP);
      (resolve.querySelector('.gx-fill') as HTMLElement).style.transform = `scaleX(${need ? Math.min(1, it.fails / need) : 0})`;
      setText(resolve.querySelector('.gx-bar-l')!, need ? (it.fails >= need ? 'Next try is certain' : `${it.fails} / ${need} · certain after ${need - it.fails} more`) : 'No risk at this level');
      resolve.hidden = q.capped;
      ward.hidden = q.ward === null || q.capped;
      ward.setAttribute('aria-checked', String(wardOn));
      ward.disabled = q.ward !== null && g.wallet.skyhearts < q.ward && !wardOn;
      setText(ward.children[1], `Ward · ${q.ward ?? 0} Skyheart${q.ward === 1 ? '' : 's'}`);
      sof.setAttribute('aria-checked', String(stopOnFail));
      const lines = [{ stat: it.main.stat, role: 'main' as const, roll: it.main.roll }, ...it.subs.map((l) => ({ stat: l.stat, role: 'sub' as const, roll: l.roll }))];
      before.replaceChildren(...lines.map((l) => {
        const a = statValue(l.stat, l.role, it.rarity, it.ilvl, l.roll, it.plus);
        const b = statValue(l.stat, l.role, it.rarity, it.ilvl, l.roll, it.plus + 1);
        return h('div', { class: `gx-baline ${l.role}` }, h('span', {}, D.STAT[l.stat].name), h('b', {}, statValueText(l.stat, a)),
          q.capped ? null : h('span', { class: 'gx-arrow' }, '→'), q.capped ? null : h('b', { class: 'up' }, statValueText(l.stat, b)));
      }));
      const can = !q.capped && g.wallet.glimmer >= q.glimmer && g.wallet.starsilver >= q.starsilver && (!wardOn || q.ward === null || g.wallet.skyhearts >= q.ward);
      go.disabled = !can;
      setText(go, q.capped ? 'At the cap' : can ? (wardOn ? 'Enchant with Ward' : 'Enchant') : 'Not enough materials');
    } else if (tab === 'reshape') {
      const cost = D.reshapeCost(it.rarity, it.reshapes);
      if (pick >= it.subs.length) pick = 0;
      rlist.replaceChildren(...it.subs.map((l, i) => {
        const b = h('button', { class: 'gx-pickrow', tid: `gx-reshape-${i}`, 'aria-pressed': String(i === pick) }, h('i', { class: 'gx-radio' }),
          h('span', {}, D.STAT[l.stat].name), h('b', {}, statValueText(l.stat, statValue(l.stat, 'sub', it.rarity, it.ilvl, l.roll, it.plus))),
          h('span', { class: 'gx-roll' }, `${Math.round(l.roll * 100)}% roll`));
        press(host, b, () => { pick = i; s.update(); });
        return b;
      }));
      rcost.replaceChildren(costChip(host, g, 'glimmer', cost.glimmer), costChip(host, g, 'starsilver', cost.starsilver));
      reshapeGo.disabled = !it.subs.length || g.wallet.glimmer < cost.glimmer || g.wallet.starsilver < cost.starsilver;
    } else {
      const peers = g.items.filter((o) => o.id !== id && kindOf(o) === kindOf(it) && o.plus !== it.plus).sort((a, b) => b.plus - a.plus);
      if (other !== null && !peers.some((p) => p.id === other)) other = null;
      blist.replaceChildren(...(peers.length ? peers.map((o) => {
        const b = h('button', { class: 'gx-pickrow', tid: `gx-rebind-${o.id}`, 'aria-pressed': String(o.id === other) }, h('i', { class: 'gx-radio' }),
          tile(host, o, { size: 'sm' }), h('span', {}, itemName(o)), h('b', {}, o.plus ? `+${o.plus}` : '+0'));
        press(host, b, () => { other = o.id; s.update(); });
        return b;
      }) : [h('p', { class: 'gx-empty' }, 'No other item of this slot has a different level.')]));
      const o = other === null ? undefined : itemById(g, other);
      if (o) {
        const [from, to] = it.plus > o.plus ? [it, o] : [o, it];
        const lv = Math.min(from.plus, D.RARITY[to.rarity].cap);
        const cost = Math.max(10, Math.round(D.REBIND_SHARE * from.spent.glimmer));
        setText(bsum, `Move +${lv} from ${itemName(from)} to ${itemName(to)} for ${fmtNum(cost)} Glimmer.${lv < from.plus ? ` (${D.RARITY[to.rarity].name} caps at +${lv}.)` : ''}`);
        rebindGo.disabled = g.wallet.glimmer < cost;
      } else { setText(bsum, peers.length ? 'Pick the other item.' : ''); rebindGo.disabled = true; }
    }
  };
  s.update();
}

// ---- the chance ring (two arcs on one circle; strokes only, no animated shadows) ----
const NS = 'http://www.w3.org/2000/svg';
const R = 40, C = 2 * Math.PI * R;
function svgArc(cls: string): SVGCircleElement {
  const a = document.createElementNS(NS, 'circle');
  a.setAttribute('class', cls);
  a.setAttribute('cx', '50'); a.setAttribute('cy', '50'); a.setAttribute('r', String(R));
  a.setAttribute('stroke-dasharray', `0 ${C}`);
  return a;
}
function svgRing(...arcs: SVGCircleElement[]): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('aria-hidden', 'true');
  const bg = document.createElementNS(NS, 'circle');
  bg.setAttribute('class', 'gx-ring-bg'); bg.setAttribute('cx', '50'); bg.setAttribute('cy', '50'); bg.setAttribute('r', String(R));
  s.append(bg, ...arcs);
  return s;
}
/** Arc from `from` to `to` (shares of the circle). */
function setArc(a: SVGCircleElement, to: number, from = 0): void {
  const len = Math.max(0, to - from) * C;
  a.setAttribute('stroke-dasharray', `${len} ${C}`);
  a.setAttribute('stroke-dashoffset', String(-from * C));
}
