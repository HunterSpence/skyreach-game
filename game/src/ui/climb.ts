/** Climb tab: the auto-buy header and the unit list (Dark Room reveal: unlocked units + one teaser).
 *  A row: portrait, name + level, effect now → after the buy (+gain), progress to the next ×2 level, and the buy button
 *  (glows when affordable; otherwise fills toward its cost). Hold the button to keep buying. */
import { engine } from '../core';
import { CREW_IDS, UNIT_IDS } from '../core/api';
import type { CrewId, GameState, GameView, UnitId, UnitView } from '../core/api';
import { artFirst, art } from './icons';
import { CLASS_TINT } from '../core/assets';
import { K, MILESTONE_LEVELS, tapCrewShare } from '../core/balance';
import { classSprite } from './picker';
import { h, replay, setAttr, setShown, setText } from './dom';
import { TID } from './testids';
import { paintPortrait } from './roster/art';
import type { Actions } from './types';

import { fmt } from './fmt';
/** Press-and-hold: the first repeat after HOLD_MS, then faster and faster down to HOLD_MIN_MS. */
const HOLD_MS = 400;
const HOLD_FIRST_MS = 220;
const HOLD_MIN_MS = 55;
const HOLD_ACCEL = 0.82;
/** A finger that moves this far is scrolling the list, not holding a button. */
const HOLD_SLOP_PX = 10;
/** Buys this close together share one number pop. */
const POP_MERGE_MS = 260;
const POP_MS = 900;

/** Rounds to 2 significant digits (436 -> 440, 1920 -> 1900): a price that follows the income, shown without jitter. */
const sig2 = (n: number): number => { const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 1); return Math.round(n / p) * p; };

interface Row {
  el: HTMLElement; info: HTMLButtonElement; nm: HTMLElement; lv: HTMLElement; eff: HTMLElement; msT: HTMLElement; msBar: HTMLElement;
  ms: HTMLElement; buy: HTMLButtonElement; lab: HTMLElement; cnt: HTMLElement; cost: HTMLElement; detail: HTMLElement; d1: HTMLElement; d2: HTMLElement;
  kind: 'full' | 'teaser' | null; badge: HTMLElement | null; portrait: HTMLElement; cls: string; afford: number; effKey: string;
  flashes: number; pop: { el: HTMLElement; at: number; levels: number } | null; ms0: string; note: HTMLElement | null;
}

/** Repeats `fire` while the button is held; a plain tap is one click. A drag (list scroll) or a cancel stops it at once. */
function holdToRepeat(btn: HTMLButtonElement, fire: () => void): void {
  let timer = 0, x = 0, y = 0, pid = -1, n = 0, quietUntil = 0;
  const stop = (): void => {
    if (btn.classList.contains('holding')) quietUntil = performance.now() + 400; // the click that ends a hold is not one more buy
    clearTimeout(timer);
    timer = 0;
    pid = -1;
    btn.classList.remove('holding');
  };
  const step = (): void => {
    if (btn.disabled) { stop(); return; }
    btn.classList.add('holding');
    fire();
    n++;
    if (btn.disabled) { stop(); return; } // stops at the first level it cannot pay for
    timer = window.setTimeout(step, Math.max(HOLD_MIN_MS, HOLD_FIRST_MS * HOLD_ACCEL ** n));
  };
  btn.addEventListener('pointerdown', (e) => {
    if (btn.disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    stop();
    quietUntil = 0;
    n = 0; x = e.clientX; y = e.clientY; pid = e.pointerId;
    timer = window.setTimeout(step, HOLD_MS);
  });
  btn.addEventListener('pointermove', (e) => { if (e.pointerId === pid && Math.hypot(e.clientX - x, e.clientY - y) > HOLD_SLOP_PX) stop(); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'] as const) btn.addEventListener(t, (e) => { if (e.pointerId === pid) stop(); });
  btn.addEventListener('click', () => { if (performance.now() >= quietUntil) fire(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press must never open a menu
}

export function createClimb(a: Actions, fxLayer: () => HTMLElement | null, openAllies: () => void = () => undefined) {
  const auto = h('button', { class: 'toggle auto', type: 'button', tid: TID.autoBuy, 'aria-pressed': 'false', onClick: () => a.toggleAutoBuy() },
    h('span', { class: 'sw' }), h('span', { class: 't' }, 'Auto-buy'));
  const autoChip = h('span', { class: 'auto-chip', 'aria-hidden': 'true' }, 'AUTO');
  const hint = h('span', { class: 'head-hint' });
  // Hunter 90: how much gold auto-buy leaves alone (a small segmented picker; hidden until the engine offers setAutoReserve)
  const RESERVES = [0, 0.1, 0.25, 0.5] as const;
  const resBtns = RESERVES.map((x) => h('button', { class: 'seg-btn', type: 'button', tid: `auto-reserve-${Math.round(x * 100)}`, 'aria-pressed': 'false', onClick: () => a.setAutoReserve?.(x) }, `${Math.round(x * 100)}%`));
  const reserve = h('div', { class: 'seg mini auto-reserve', role: 'group', 'aria-label': 'Gold auto-buy keeps', title: 'Gold auto-buy keeps' }, h('span', { class: 'res-l' }, 'Keep'), ...resBtns);
  reserve.hidden = !a.setAutoReserve;
  const head = h('div', { class: 'climb-head' }, auto, autoChip, reserve, hint);
  let lastAutoAt = 0;
  const flashedAt = new Map<UnitId, number>();
  const list = h('div', { class: 'unit-list', tid: TID.unitList });
  // v0.3 roster: only the Climber and the 2 active allies level here; the other allies wait on the bench (Hero tab, Allies).
  const swapNote = h('span', { class: 'u' }, 'Two allies fight beside you. Benched allies keep their levels.');
  let swapKey = '';
  const swap = h('button', { class: 'card swap-row', type: 'button', tid: 'swap-allies', onClick: openAllies },
    h('span', { class: 'txt' }, h('b', { class: 'nm' }, 'Swap allies'), swapNote),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '\u203a'));
  const el = h('section', { class: 'panel', role: 'tabpanel', tid: TID.panel('climb'), id: 'panel-climb' }, head, list);

  const rows = new Map<UnitId, Row>();
  const best = h('span', { class: 'best-tag', tid: TID.bestValue }, 'Best');
  const open = new Set<UnitId>();
  let first = true;
  const nextCache = new Map<UnitId, { key: string; next: number }>();

  function makeRow(id: UnitId): Row {
    const portrait = h('span', { class: 'ico portrait', 'data-ico': id });
    if (id === 'climber') art(portrait, 'climber'); // allies: their roster sprite once the view names it (fill)
    const nm = h('b', { class: 'nm' });
    const badge = id === 'climber' ? h('span', { class: 'class-badge', tid: TID.classBadge }) : null;
    const lv = h('span', { class: 'lv', tid: TID.unitLevel(id) });
    const eff = h('span', { class: 'eff' });
    const msT = h('span', { class: 'ms-t' });
    const msBar = h('i');
    const ms = h('span', { class: 'ms' }, msBar);
    // D16: the Climber's first level costs far more than a floor pays: one line says why, so the row never reads as dead
    const note = id === 'climber' ? h('span', { class: 'cl-note', tid: 'climber-note' }, 'Costs more: powers every tap') : null;
    const info = h('button', { class: 'info', type: 'button', 'aria-expanded': 'false' },
      h('span', { class: 'pwrap' }, portrait),
      h('span', { class: 'txt' }, h('span', { class: 'l1' }, nm, badge, lv), h('span', { class: 'l2' }, eff, msT), note, ms));
    const cnt = h('span', { class: 'cnt' });
    const lab = h('span', { class: 'lab' }, cnt);
    const cost = h('b', { class: 'cost' });
    const buy = h('button', { class: 'buy', type: 'button', tid: TID.buy(id) }, lab, cost);
    holdToRepeat(buy, () => a.buy(id));
    const d1 = h('span');
    const d2 = h('span');
    const detail = h('div', { class: 'detail' }, d1, d2);
    detail.hidden = true;
    const el = h('div', { class: 'row', tid: TID.unitRow(id), 'data-unit': id }, info, buy, detail);
    info.addEventListener('click', () => {
      if (row.kind !== 'full') return;
      const on = !open.has(id);
      if (on) open.add(id); else open.delete(id);
      detail.hidden = !on;
      info.setAttribute('aria-expanded', String(on));
    });
    const row: Row = { el, info, nm, lv, eff, msT, msBar, ms, buy, lab, cnt, cost, detail, d1, d2, kind: null, badge, portrait, cls: '', afford: -1, effKey: '', flashes: 0, pop: null, ms0: '', note };
    return row;
  }

  /** The unit's power after this buy: the engine's own view of a copy with the level raised (no balance math here). */
  function nextPower(u: UnitView, st: Readonly<GameState>): number {
    const n = Math.max(1, u.count);
    const key = `${u.level}|${n}|${u.power}`;
    const c = nextCache.get(u.id);
    if (c && c.key === key) return c.next;
    const s2 = structuredClone(st) as GameState;
    if (u.id === 'climber') s2.climberLevel = u.level + n;
    else s2.crew[u.id as CrewId] = u.level + n;
    const next = engine.view(s2).units.find((x) => x.id === u.id)?.power ?? u.power;
    nextCache.set(u.id, { key, next });
    return next;
  }

  function update(v: GameView, st: Readonly<GameState>): void {
    auto.disabled = !v.autoBuyAvailable;
    setAttr(auto, 'aria-pressed', String(v.autoBuyAvailable && v.autoBuy));
    setShown(autoChip, v.autoBuyAvailable && v.autoBuy);
    // Hunter 90: the core says what auto-buy is doing ("Auto: saving for Brann Lv 25 (x2) \u00b7 6 s"); it never points at Steady Hands
    setText(hint, (v as { autoBuyHint?: string | null }).autoBuyHint || (v.autoBuy ? 'Auto: buying' : 'Auto is off'));
    const res = (v as { autoReserve?: number }).autoReserve ?? 0;
    resBtns.forEach((b, k) => setAttr(b, 'aria-pressed', String(Math.abs(RESERVES[k] - res) < 1e-6)));
    setShown(reserve, !!a.setAutoReserve && v.autoBuy);
    // the row auto-buy just bought pulses with its "+N Lv" (once: a buy event may already have flashed it)
    const last = (v as { autoBuyLast?: { unit: string; levels: number; at: number } | null }).autoBuyLast;
    if (last && last.at !== lastAutoAt) {
      const firstSeen = lastAutoAt === 0;
      lastAutoAt = last.at;
      const u = last.unit as UnitId;
      if (!firstSeen && performance.now() - (flashedAt.get(u) ?? -1e9) > 400) bought(u, last.levels, false, true);
    }

    // v0.3: the roster unlocks allies (no floor teaser); the list is the Climber + the active pair, then the swap entry.
    const teaser = v.allies ? undefined : CREW_IDS.find((c) => !v.units.find((u) => u.id === c)?.unlocked);
    let anchor: Node | null = null;
    for (const id of UNIT_IDS) {
      const u = v.units.find((x) => x.id === id);
      if (!u) continue;
      const kind: Row['kind'] = u.unlocked ? 'full' : id === teaser ? 'teaser' : null;
      let row = rows.get(id);
      if (kind === null) { row?.el.remove(); continue; }
      if (!row) { row = makeRow(id); rows.set(id, row); }
      if (row.el.parentNode !== list) list.insertBefore(row.el, anchor ? anchor.nextSibling : list.firstChild);
      anchor = row.el;
      if (row.kind !== kind) {
        if (row.kind === 'teaser' && kind === 'full' && !first) row.el.classList.add('unlocked-now'); // the reveal is worth a flourish
        row.kind = kind;
        setAttr(row.el, 'data-kind', kind);
      }
      kind === 'full' ? fill(row, u, v, st) : fillTeaser(row, u);
    }
    if (swap.parentNode !== list || swap.nextSibling) list.append(swap);
    // Hunter 86: filling an empty slot is free; a swap into a taken slot costs gold (a never-fought ally costs the recruit price)
    // D17: a recruit costs K.sinkMinutes of income (engine goldCost), so the price follows the income: say so, and round it to 2
    // significant digits so the line moves only on a real change (436 / 1.92K / 633 read as random)
    const gc = (v as { goldCosts?: Record<string, number> }).goldCosts;
    const swapTxt = gc && gc.allySwap > 0 ? `Empty slots fill free \u00b7 a swap ${fmt(sig2(gc.allySwap))} gold` : 'Slots and swaps are free';
    const sk = gc ? `${swapTxt} \u00b7 a new recruit costs ${K.sinkMinutes.allyRecruit} min of income (~${fmt(sig2(gc.allyRecruit))} gold now)` : '';
    if (sk !== swapKey) {
      swapKey = sk;
      setText(swapNote, sk || 'Two allies fight beside you. Benched allies keep their levels.');
    }
    first = false;
    const bestRow = v.bestBuy ? rows.get(v.bestBuy) : undefined;
    if (bestRow && bestRow.kind === 'full') { if (best.parentNode !== bestRow.lab) bestRow.lab.prepend(best); } else best.remove();
    for (const [id, r] of rows) r.el.classList.toggle('best', v.bestBuy === id);
  }

  function fillTeaser(r: Row, u: UnitView): void {
    setText(r.nm, u.name);
    setText(r.lv, '');
    setText(r.eff, `Reach floor ${u.unlockFloor} to hire`);
    setText(r.msT, '');
    r.ms.hidden = true;
    r.buy.hidden = true;
    r.detail.hidden = true;
    r.info.disabled = true;
  }

  function fill(r: Row, u: UnitView, v: GameView, st: Readonly<GameState>): void {
    const climber = u.id === 'climber';
    setText(r.nm, u.name);
    if (r.badge) {
      setText(r.badge, v.climberClass.name);
      if (r.cls !== v.climberClass.id) { // the portrait shows the class's look (its art, else its tint)
        r.cls = v.climberClass.id;
        const sprite = classSprite(v.climberClass.id);
        r.el.style.setProperty('--c', CLASS_TINT[sprite]);
        r.portrait.classList.remove('has-art');
        r.portrait.style.backgroundImage = '';
        artFirst(r.portrait, [sprite, 'climber']);
      }
    } else if (!climber) {
      const sp = v.allies?.find((x) => x.id === u.id)?.sprite;
      if (sp && r.cls !== sp) { // a swap changes the face: paintPortrait (portrait icon, else a head crop, else the glyph on its colour): never blank
        r.cls = sp;
        paintPortrait(r.portrait, 'ally', u.id);
      }
    }
    setText(r.lv, `Lv ${u.level}`);
    if (r.note) setShown(r.note, u.level === 0);
    const unit = climber ? '/tap' : '/s';
    const next = nextPower(u, st);
    const effKey = `${u.power}|${next}|${unit}`;
    if (effKey !== r.effKey) {
      r.effKey = effKey;
      const gain = Math.max(0, next - u.power);
      r.eff.replaceChildren(...(u.level === 0 && !climber
        ? [h('span', { class: 'now' }, 'Hire for '), h('b', { class: 'nxt' }, `${fmt(next)}${unit}`)]
        : [h('b', { class: 'now' }, fmt(u.power)), h('span', { class: 'un' }, unit), h('span', { class: 'arr' }, ' → '), h('b', { class: 'nxt' }, fmt(next)), h('span', { class: 'dlt' }, ` +${fmt(gain)}`)]));
    }
    const into = u.level % MILESTONE_LEVELS;
    setText(r.msT, `×2 at ${u.nextMilestone}`);
    r.ms.hidden = false;
    const ms = `scaleX(${(into / MILESTONE_LEVELS).toFixed(3)})`;
    if (ms !== r.ms0) { r.ms0 = ms; r.msBar.style.transform = ms; }
    r.buy.hidden = false;
    r.info.disabled = false;
    setText(r.cnt, u.level === 0 && !climber ? 'Hire' : `+${Math.max(1, u.count)}`);
    setText(r.cost, fmt(u.cost));
    r.buy.disabled = !u.affordable;
    r.el.classList.toggle('can', u.affordable);
    const afford = u.affordable ? 1 : u.cost > 0 ? Math.min(1, Math.max(0, v.gold / u.cost)) : 0;
    if (Math.abs(afford - r.afford) >= 0.005) { r.afford = afford; r.buy.style.setProperty('--afford', afford.toFixed(3)); }
    setText(r.d1, climber ? `Taps add ${(tapCrewShare(u.level) * 100).toFixed(1)}% of crew DPS` : v.crewDps > 0 ? `${Math.round((u.power / v.crewDps) * 100)}% of crew damage` : 'Not hired yet');
    setText(r.d2, climber ? v.climberClass.text : `Every ${MILESTONE_LEVELS} levels doubles its damage`);
    r.detail.hidden = !open.has(u.id);
  }

  /** A buy event (a tap, a hold or auto-buy) lands on the row of `e.unit`, never on a list position. The row flash is a class swap
   *  (no layout read); the number pops are batched into one animation frame that reads every rect before it writes anything. */
  const pending = new Map<Row, { levels: number; milestone: boolean; auto: boolean }>();
  let popFrame = 0;
  function bought(unit: UnitId, levels: number, milestone: boolean, isAuto: boolean): void {
    const r = rows.get(unit);
    if (!r || r.kind !== 'full') return;
    flashedAt.set(unit, performance.now());
    r.flashes++;
    r.el.dataset.bought = String(r.flashes);
    r.el.classList.remove(...(milestone ? ['bought', 'bought-2'] : ['milestone', 'milestone-2']));
    replay(r.el, milestone ? 'milestone' : 'bought');
    r.el.classList.toggle('auto-hit', isAuto);
    const p = pending.get(r);
    pending.set(r, { levels: (p?.levels ?? 0) + levels, milestone: milestone || !!p?.milestone, auto: isAuto });
    popFrame ||= requestAnimationFrame(flushPops);
  }

  function flushPops(): void {
    popFrame = 0;
    const layer = fxLayer();
    if (!layer || el.hidden) { pending.clear(); return; }
    const L = list.getBoundingClientRect(), o = layer.getBoundingClientRect();
    const at = [...pending].map(([r, p]) => ({ r, p, b: r.buy.getBoundingClientRect() })); // every read first
    pending.clear();
    const now = performance.now();
    for (const { r, p, b } of at) {
      if (b.height === 0 || b.bottom < L.top || b.top > L.bottom) continue; // scrolled out of view: the row flash is enough
      const text = (n: number): string => (p.milestone ? `×2 damage! +${n} Lv` : `${p.auto ? 'Auto ' : ''}+${n} Lv`);
      if (r.pop && r.pop.el.isConnected && now - r.pop.at < POP_MERGE_MS && !p.milestone) {
        r.pop.levels += p.levels;
        r.pop.at = now;
        setText(r.pop.el, text(r.pop.levels));
        replay(r.pop.el, 'go');
        continue;
      }
      const pop = h('span', { class: p.milestone ? 'pop-num big go' : 'pop-num go', 'data-fx': '', 'aria-hidden': 'true' }, text(p.levels));
      pop.style.left = `${Math.round(b.left - o.left + b.width / 2)}px`;
      pop.style.top = `${Math.round(b.top - o.top)}px`;
      layer.append(pop);
      r.pop = { el: pop, at: now, levels: p.levels };
      window.setTimeout(() => pop.remove(), p.milestone ? POP_MS * 1.6 : POP_MS);
    }
  }

  /** The next buy's gain for a unit, in percent (the defeat card's "Upgrade Brann (+40%)"); null when unknown. */
  function gainPct(id: UnitId): number | null {
    const c = nextCache.get(id), r = rows.get(id);
    const cur = r ? Number(r.effKey.split('|')[0]) : NaN;
    return c && cur > 0 ? Math.round((c.next / cur - 1) * 100) : null;
  }
  /** Bring a row into view and flash it (the defeat card's Upgrade). */
  function focusRow(id: UnitId): void {
    const r = rows.get(id);
    if (!r) return;
    r.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    replay(r.el, 'bought');
  }
  return { el, update, bought, gainPct, focusRow };
}
