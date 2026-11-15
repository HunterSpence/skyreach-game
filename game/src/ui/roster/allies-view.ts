/** Allies screen: two active slots, the duo banner, the party's pet, and every ally card. Swap by tapping a slot then an ally,
 *  by dragging a card onto a slot (mouse at once, touch after a short hold), or from the ally's detail sheet. */
import { h, setText } from '../dom';
import { ALLIES, ALLY_IDS, duoOf, duosWith, sourceText } from '../../core/allies-data';
import type { AllyId, Slot } from '../../core/allies-data';
import { allyCombat, allyDps, petBuffNow, rosterModsCached } from '../../core/allies';
import { PETS } from '../../core/pets-data';
import { petTier } from '../../core/pets-data';
import { nextEgg } from '../../core/pets';
import type { RosterState } from '../../core/roster-codec';
import { paintPortrait, portraitEl } from './art';
import { allyDetail } from './ally-detail';
import type { ScreenPart, Shell } from './index';

export const CREW_HP = 100; // slice-atlas K.crewHp (each ally's HP = this x its HP multiplier)
const KIND: Record<string, string> = { strike: 'Strike', volley: 'Volley', slam: 'Slam', venom: 'Venom', stun: 'Stun', charge: 'Charge' };
export const kindName = (k: string): string => KIND[k] ?? k;

/** Portrait: the face from paintPortrait (the portrait icon, else a head crop of the battle sprite, else the weapon glyph on its colour). */
export function allyArt(_shell: Shell, id: AllyId, size: number, locked = false): HTMLElement {
  const wrap = h('span', { class: `ro-art${locked ? ' locked' : ''}` });
  wrap.style.width = wrap.style.height = `${size}px`;
  return paintPortrait(wrap, 'ally', id);
}
/** Live numbers for an ally in a slot (inactive: as if in slot A without a duo). */
export function allyNumbers(shell: Shell, r: RosterState, id: AllyId): { dps: number; hp: number; every: number; sig: string; mult: number } {
  const m = rosterModsCached(r);
  const live = m.allies.find((a) => a.id === id);
  const c = live ?? allyCombat(r, id, 0);
  return { dps: allyDps(Math.max(1, r.allies[id].level)) * c.dpsMult * m.crew, hp: Math.round(CREW_HP * c.hpMult * m.hp), every: c.every, sig: ALLIES[id].signature.text(c.sigPower), mult: c.dpsMult };
}

export function alliesScreen(shell: Shell): ScreenPart {
  const host = shell.host;
  const el = h('section', { class: 'ro-screen ro-allies', tid: 'roster-allies' });
  const slotsEl = h('div', { class: 'ro-slots' });
  const hint = h('p', { class: 'ro-hint', tid: 'roster-swap-hint' });
  const duoEl = h('div', { class: 'ro-duo', tid: 'roster-duo' });
  const petRow = h('button', { class: 'ro-petrow', tid: 'roster-petrow' });
  const listHead = h('div', { class: 'ro-listhead' });
  const list = h('div', { class: 'ro-cards', tid: 'roster-cards' });
  el.append(
    h('div', { class: 'ro-sec-head' }, h('h2', { class: 'ro-h2' }, 'Active allies'), hint),
    slotsEl, duoEl, petRow, listHead, list,
  );
  let pick: Slot | null = null;
  let detail: AllyId | null = null;

  const swapTo = (slot: Slot, id: AllyId): void => {
    const res = shell.run({ t: 'swap', slot, ally: id });
    if (res.ok) shell.toast(`${ALLIES[id].short} joins slot ${slot === 0 ? 'A' : 'B'}`);
    pick = null;
    part.update();
  };

  function slotCard(r: RosterState, slot: Slot): HTMLElement {
    const id = r.active[slot];
    const owned = ALLY_IDS.filter((a) => r.allies[a].owned).length;
    const b = h('button', { class: `ro-slot${pick === slot ? ' pick' : ''}${id ? '' : ' empty'}`, tid: `roster-slot-${slot === 0 ? 'a' : 'b'}`, 'data-slot': String(slot), 'aria-pressed': String(pick === slot) });
    b.addEventListener('click', () => { pick = pick === slot ? null : slot; part.update(); });
    const tag = h('span', { class: 'ro-slot-tag' }, `Slot ${slot === 0 ? 'A' : 'B'}`);
    if (!id) {
      b.append(tag, h('span', { class: 'ro-slot-empty' }, slot === 1 && owned < 2 ? 'Recruit a second ally' : 'Tap, then pick an ally'));
      return b;
    }
    const d = ALLIES[id];
    const n = allyNumbers(shell, r, id);
    b.style.setProperty('--c', d.color);
    b.append(tag, allyArt(shell, id, 46), h('span', { class: 'ro-slot-txt' },
      h('span', { class: 'ro-name' }, d.name),
      h('span', { class: 'ro-sub' }, `${d.role} · Lv ${r.allies[id].level}`),
      h('span', { class: 'ro-sub ro-num' }, `DPS ${host.fmt(n.dps)} · HP ${n.hp}`)));
    return b;
  }

  function card(r: RosterState, id: AllyId): HTMLElement {
    const d = ALLIES[id];
    const st = r.allies[id];
    const slot = r.active.indexOf(id);
    const c = h('div', { class: `ro-card${st.owned ? '' : ' locked'}${slot >= 0 ? ' active' : ''}`, tid: `roster-card-${id}`, role: 'button', tabindex: '0', 'data-ally': id });
    c.style.setProperty('--c', d.color);
    const top = h('div', { class: 'ro-card-top' },
      h('span', { class: 'ro-name' }, d.name),
      slot >= 0 ? h('span', { class: 'ro-badge' }, `Slot ${slot === 0 ? 'A' : 'B'}`) : !st.owned ? h('span', { class: 'ro-badge dim lockb' }, '\u{1F512} Locked') : null);
    const lines: (HTMLElement | null)[] = [top, h('span', { class: 'ro-sub' }, `${d.role} · ${d.weapon}`)];
    if (st.owned) {
      const n = allyNumbers(shell, r, id);
      lines.push(h('span', { class: 'ro-stats ro-num' },
        h('span', {}, `Lv ${st.level}`), h('span', {}, `Rank ${st.rank}`), h('span', {}, `DPS ${host.fmt(n.dps)}`), h('span', {}, `HP ${n.hp}`), h('span', {}, `${n.every} s`)));
      lines.push(h('span', { class: 'ro-sig' }, h('b', {}, `${d.signature.name}: `), n.sig));
    } else {
      lines.push(h('span', { class: 'ro-sig' }, h('b', {}, `${d.signature.name}: `), d.signature.text(1)));
      lines.push(h('span', { class: 'ro-unlock' }, `Unlock: ${(host.sources?.(id) ?? d.sources).map(sourceText).join(' or ')}`));
    }
    const duo = duosWith(id).map((x) => ALLIES[x.pair[0] === id ? x.pair[1] : x.pair[0]].short);
    lines.push(h('span', { class: 'ro-chips' },
      h('span', { class: 'ro-chip ans' }, `Answers ${kindName(d.answer.kind)} −${Math.round(d.answer.cut * 100)}%`),
      duo.length ? h('span', { class: 'ro-chip duo' }, `Duo: ${duo.join(', ')}`) : null));
    c.append(allyArt(shell, id, 52, !st.owned), h('div', { class: 'ro-card-txt' }, ...lines));
    c.addEventListener('click', () => {
      if (drag.moved) return;
      if (pick !== null && st.owned) swapTo(pick, id);
      else openDetail(id);
    });
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.click(); } });
    c.addEventListener('pointerdown', (e) => startDrag(e, id, c, st.owned));
    return c;
  }

  // ---------- Drag a card onto a slot (transform-only ghost) ----------
  const drag = { id: null as AllyId | null, ghost: null as HTMLElement | null, x0: 0, y0: 0, moved: false, timer: 0, pointer: -1, active: false };
  function startDrag(e: PointerEvent, id: AllyId, cardEl: HTMLElement, owned: boolean): void {
    if (!owned || e.button > 0) return;
    Object.assign(drag, { id, x0: e.clientX, y0: e.clientY, moved: false, pointer: e.pointerId, active: false });
    const begin = (): void => {
      drag.active = true;
      const g = cardEl.querySelector('.ro-art')!.cloneNode(true) as HTMLElement;
      g.classList.add('ro-ghost');
      g.style.left = `${drag.x0 - 30}px`;
      g.style.top = `${drag.y0 - 30}px`;
      el.ownerDocument.body.append(g);
      drag.ghost = g;
      try { cardEl.setPointerCapture(e.pointerId); } catch { /* released already: window listeners still track it */ }
      el.classList.add('dragging');
    };
    if (e.pointerType !== 'mouse') drag.timer = window.setTimeout(begin, 280);
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== drag.pointer) return;
      const dx = ev.clientX - drag.x0, dy = ev.clientY - drag.y0;
      if (!drag.active) {
        if (Math.hypot(dx, dy) > 8) { clearTimeout(drag.timer); if (e.pointerType === 'mouse') begin(); else return cleanup(); }
        else return;
      }
      drag.moved = true;
      drag.ghost!.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.08)`;
      for (const s of slotsEl.querySelectorAll<HTMLElement>('.ro-slot')) {
        const rc = s.getBoundingClientRect();
        s.classList.toggle('drop', ev.clientX >= rc.left && ev.clientX <= rc.right && ev.clientY >= rc.top && ev.clientY <= rc.bottom);
      }
    };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== drag.pointer) return;
      const target = drag.active ? slotsEl.querySelector<HTMLElement>('.ro-slot.drop') : null;
      cleanup();
      if (target && drag.id) swapTo(Number(target.dataset.slot) as Slot, drag.id);
      window.setTimeout(() => { drag.moved = false; }, 0);
    };
    const cleanup = (): void => {
      clearTimeout(drag.timer);
      drag.ghost?.remove();
      drag.ghost = null;
      drag.active = false;
      el.classList.remove('dragging');
      for (const s of slotsEl.querySelectorAll('.ro-slot')) s.classList.remove('drop');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function openDetail(id: AllyId): void {
    detail = id;
    shell.sheet(allyDetail(shell, id, () => { detail = null; shell.sheet(null); }), ALLIES[id].name);
  }

  const part: ScreenPart = {
    el,
    update() {
      const r = host.state();
      const scroll = el.parentElement?.scrollTop ?? 0;
      slotsEl.replaceChildren(slotCard(r, 0), slotCard(r, 1));
      setText(hint, pick === null ? 'Tap a slot, then an ally — or drag a card onto a slot' : `Pick an ally for slot ${pick === 0 ? 'A' : 'B'}`);
      el.classList.toggle('picking', pick !== null);
      const m = rosterModsCached(r);
      const duo = duoOf(r.active[0], r.active[1]);
      duoEl.replaceChildren();
      duoEl.classList.toggle('on', !!duo);
      if (duo) duoEl.append(h('span', { class: 'ro-duo-name' }, `Duo · ${duo.name}`), h('span', { class: 'ro-duo-text' }, duo.text));
      else {
        const a = r.active[0];
        const next = a ? duosWith(a)[0] : null;
        duoEl.append(h('span', { class: 'ro-duo-text' }, next
          ? `Pair ${ALLIES[a!].short} with ${ALLIES[next.pair[0] === a ? next.pair[1] : next.pair[0]].short} for ${next.name}: ${next.text}`
          : 'Some pairs fight better together: look for the Duo chip.'));
      }
      petRow.replaceChildren();
      if (r.pet) {
        const p = r.pets[r.pet];
        petRow.append(portraitEl('pet', r.pet, { size: 52, tier: petTier(p.level) }),
          h('span', { class: 'ro-petrow-txt' }, h('span', { class: 'ro-name' }, `${p.nick ?? PETS[r.pet].name} · Lv ${p.level}`), h('span', { class: 'ro-sub' }, PETS[r.pet].buff.text(petBuffNow(r, r.pet)))),
          h('span', { class: 'ro-go' }, 'Den ›'));
      } else if (nextEgg(r)) { // D23: the picked egg shows as the pet-to-be, not "No pet yet"
        const e = nextEgg(r)!, n = r.pets[e].hatch;
        petRow.append(portraitEl('pet', e, { size: 52, egg: true }), // QA R3-14: the egg, not the grown whale
          h('span', { class: 'ro-petrow-txt' }, h('span', { class: 'ro-name' }, `${r.pets[e].nick ?? PETS[e].name} · Egg`), h('span', { class: 'ro-sub' }, `Hatches after ${n} more battle${n === 1 ? '' : 's'}`)),
          h('span', { class: 'ro-go' }, 'Den ›'));
      } else petRow.append(h('span', { class: 'ro-petrow-txt' }, h('span', { class: 'ro-name' }, 'No pet yet'), h('span', { class: 'ro-sub' }, 'Pets come from Guardians, eggs and summons')), h('span', { class: 'ro-go' }, 'Den ›'));
      petRow.onclick = () => (el.closest('.ro')?.querySelector('[data-testid="roster-tab-pets"]') as HTMLElement | null)?.click();
      const owned = ALLY_IDS.filter((a) => r.allies[a].owned);
      listHead.replaceChildren(h('h2', { class: 'ro-h2' }, 'Roster'), h('span', { class: 'ro-count ro-num' }, `${owned.length} / ${ALLY_IDS.length} recruited`));
      const order = [...owned, ...ALLY_IDS.filter((a) => !r.allies[a].owned)];
      list.replaceChildren(...order.map((id) => card(r, id)));
      if (el.parentElement) el.parentElement.scrollTop = scroll;
      if (detail) shell.sheet(allyDetail(shell, detail, () => { detail = null; shell.sheet(null); }), ALLIES[detail].name);
    },
    open(arg) { if ((ALLY_IDS as readonly string[]).includes(arg)) openDetail(arg as AllyId); },
    leave() { pick = null; detail = null; },
  };
  return part;
}
