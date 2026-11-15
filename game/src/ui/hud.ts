/** The battle area's DOM (tap area, floor label, enemy bar, ability buttons, FPS number, settings gear) and the dock under it:
 *  gold, per tap, crew/s and the buy-amount switch on one row, then the next goal and the next milestone on one thin line. */
import { engine } from '../core';
import { ABILITY_IDS } from '../core/api';
import type { AbilityId, BuyMode, GameState, GameView } from '../core/api';
import { art } from './icons';
import { clock, h, replay, setAttr, setShown, setText } from './dom';
import { TID } from './testids';
import type { Actions, HudChips } from './types';
import { abilityInfo } from './abilities';
import type { InfoContent, createAbilityInfo } from './abilities';

import { fmt } from './fmt';
/** An ability appears (locked, with its floor) once the player is this close to its unlock floor. */
const NEAR_FLOORS = 1;
const MODES: { mode: BuyMode; text: string }[] = [{ mode: 1, text: '×1' }, { mode: 10, text: '×10' }, { mode: 'max', text: 'Max' }];
const SVG = 'http://www.w3.org/2000/svg';

/** A 24x24 stroke icon (tab bar, gear): original glyphs drawn from plain paths. */
export function icon(d: string, cls = 'ic'): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}
const EXPAND = 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5';
const COLLAPSE = 'M9 4v5H4 M15 4v5h5 M9 20v-5H4 M15 20v-5h5';
// an 8-tooth cog with a hub (Hunter 121: "look like a gear setting"), drawn as one outline on the 24 px grid
const GEAR = 'M9.91 4.69L10.37 1.73L13.63 1.73L14.09 4.69L15.68 5.35L18.11 3.59L20.41 5.89L18.65 8.32L19.31 9.91L22.27 10.37L22.27 13.63L19.31 14.09L18.65 15.68L20.41 18.11L18.11 20.41L15.68 18.65L14.09 19.31L13.63 22.27L10.37 22.27L9.91 19.31L8.32 18.65L5.89 20.41L3.59 18.11L5.35 15.68L4.69 14.09L1.73 13.63L1.73 10.37L4.69 9.91L5.35 8.32L3.59 5.89L5.89 3.59L8.32 5.35Z M15.1 12a3.1 3.1 0 1 0-6.2 0a3.1 3.1 0 1 0 6.2 0z';
const PHASE_NAME: Record<string, string> = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' };
const NEXT_PHASE: Record<string, string> = { dawn: 'day', day: 'dusk', dusk: 'night', night: 'dawn' };
/** "45 s", "12 min", "2 h 5 min". */
export const timeLeft = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.ceil(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
};

/** A buff or debuff on the party (CONTRACT 123/124: view.statuses from slice-status, debuffs first). */
export interface StatusView { id: string; kind: 'buff' | 'debuff'; name: string; icon: string; stacks: number; msLeft: number | null; text: string }
/** view.statuses once slice-status fills it; until then what the view already knows: active abilities, the sky phase's
 *  effects and the pet's buff (Hunter 123: "buffs more clear on you"). */
export function statusesOf(v: GameView): StatusView[] {
  const st = (v as GameView & { statuses?: StatusView[] }).statuses;
  if (st) return st;
  const out: StatusView[] = [];
  for (const id of ABILITY_IDS) {
    const a = v.abilities[id];
    if (a.active > 0) out.push({ id: `ab-${id}`, kind: 'buff', name: a.name, icon: id, stacks: 0, msLeft: a.active * 1000, text: a.text });
  }
  const sk = v.sky;
  if (sk?.phase && sk.mods?.length) out.push({ id: 'sky', kind: 'buff', name: PHASE_NAME[sk.phase] ?? sk.phase, icon: sk.phase === 'night' ? 'night' : 'day', stacks: 0, msLeft: sk.nextInMs, text: sk.mods.join(' \u00b7 ') });
  if (v.pet?.buff) out.push({ id: 'pet', kind: 'buff', name: v.pet.name, icon: 'pet', stacks: 0, msLeft: null, text: v.pet.buff });
  return out;
}
/** Status icons: original glyphs on the 24 px grid, each in its own colours (static markup, never player text). */
const SICON: Record<string, string> = {
  burn: '<path d="M12 2c1 3.6 5.2 5.6 5.2 10.6A5.2 5.2 0 0 1 12 22a5.2 5.2 0 0 1-5.2-5.3c0-2.4 1.2-3.8 2.5-5 .2 1.6.9 2.6 2 3.1 0-3.7-.8-6 .7-9.8z" fill="#ff7a2f"/><path d="M12 12.6c.9 1.7 2.7 2.5 2.7 4.6a2.7 2.7 0 0 1-5.4 0c0-1.4.9-2.5 2.7-4.6z" fill="#ffd166"/>',
  acid: '<path d="M12 2.5s-6.6 7.6-6.6 12.2a6.6 6.6 0 0 0 13.2 0C18.6 10.1 12 2.5 12 2.5z" fill="#a6e22e"/><circle cx="9.6" cy="14.8" r="1.7" fill="#eaffb0"/><circle cx="13.6" cy="18" r="1" fill="#eaffb0"/>',
  frozen: '<g fill="none" stroke="#bfe8ff" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.4 4.3 12 6.6l2.6-2.3M9.4 19.7 12 17.4l2.6 2.3M4.1 10.9l3.3-1-.8-3.4M19.9 13.1l-3.3 1 .8 3.4M4.1 13.1l3.3 1-.8 3.4M19.9 10.9l-3.3-1 .8-3.4"/></g>',
  weaken: '<path d="M14.5 3.5 20.5 9.5 11 19l-6-6z" fill="#b9a3ff"/><path d="M4 20l3.5-3.5" stroke="#b9a3ff" stroke-width="2.4" stroke-linecap="round"/><path d="M9 9l6 6" stroke="#1a0f2e" stroke-width="2.2"/><path d="M17 15v6m-2.6-2.6L17 21l2.6-2.6" fill="none" stroke="#ff4d5a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  overdrive: '<path d="M13.6 2 5 13.4h6.2L9.6 22 19 10h-6.2z" fill="#8ff5e6"/>',
  goldRush: '<circle cx="12" cy="12" r="9" fill="#ffd24a"/><circle cx="12" cy="12" r="6.3" fill="none" stroke="#b8860b" stroke-width="1.6"/><path d="M12 8.6v6.8" stroke="#b8860b" stroke-width="2.2" stroke-linecap="round"/>',
  skyfall: '<path d="M12 2.5l2.9 6.1 6.7.8-4.9 4.6 1.3 6.6L12 17.3l-6 3.3 1.3-6.6-4.9-4.6 6.7-.8z" fill="#ffb070"/>',
  day: '<circle cx="12" cy="12" r="4.6" fill="#ffd166"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="#ffd166" stroke-width="2" stroke-linecap="round"/>',
  night: '<path d="M15.6 3.2A8.8 8.8 0 1 0 20.8 15a7 7 0 0 1-5.2-11.8z" fill="#cfe0ff"/><circle cx="18.5" cy="5.5" r="1" fill="#fff"/>',
  pet: '<ellipse cx="12" cy="16.4" rx="4.8" ry="3.9" fill="#ffd2a0"/><circle cx="5.9" cy="10.8" r="2.1" fill="#ffd2a0"/><circle cx="9.5" cy="6.6" r="2.2" fill="#ffd2a0"/><circle cx="14.5" cy="6.6" r="2.2" fill="#ffd2a0"/><circle cx="18.1" cy="10.8" r="2.1" fill="#ffd2a0"/>',
  boon: '<path d="M12 2c.9 5 3 7.9 10 10-7 2.1-9.1 5-10 10-.9-5-3-7.9-10-10 7-2.1 9.1-5 10-10z" fill="#cdb8ff"/>',
  shield: '<path d="M12 2.5 20 5.6v6c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10v-6z" fill="#9fb6ff"/><path d="M12 2.5v19c-4.6-1.5-8-5-8-10v-6z" fill="#fff" fill-opacity=".25"/>',
};
SICON.atlas = SICON.boon;


const reduced = (): boolean => document.documentElement.classList.contains('reduce-motion');
/** Core sentences can carry a raw number ("+4.04e+49 Sparks"): the HUD shows short numbers only (K, M, B, aa...). */
export const shortNums = (s: string): string => s.replace(/\d+(?:\.\d+)?e[+-]?\d+/gi, (m) => fmt(Number(m)));

/** The enemies banner (Hunter 113: "how many enemies there are in a floor ... very clear at the top"): who stands in this wave,
 *  the wave (or a Guardian's escorts) beside it. */
export function enemyCount(v: Pick<GameView, 'enemies' | 'encounter'>): { kind: 'round' | 'mini' | 'boss'; cap: string; alive: number; total: number; side: [string, string] | null } {
  const e = v.encounter, alive = v.enemies.filter((x) => x.alive).length, total = v.enemies.length;
  if (e.label === 'BOSS') {
    const esc = v.enemies.filter((x) => x.alive && x.kind !== 'keeper').length;
    return { kind: 'boss', cap: 'BOSS', alive, total, side: esc ? [esc === 1 ? 'ESCORT' : 'ESCORTS', String(esc)] : null };
  }
  return { kind: e.label === 'ROUND' ? 'round' : 'mini', cap: e.label === 'ROUND' ? 'ENEMIES' : 'MINI-BOSS', alive, total, side: e.waves > 1 ? ['WAVE', `${e.wave}/${e.waves}`] : null };
}

// ---------- The top-right HUD cluster: round icon buttons (36-40 px) with a badge each, and a currency chip ----------
let clusterEl: HTMLElement | null = null;
let chipSlot: HTMLElement | null = null;
/** Badge: a count (99+), true for a dot, false / null / 0 to hide it. */
export type BadgeSetter = (v: number | boolean | null) => void;
export interface CurrencyChip { el: HTMLElement; icon: HTMLElement; set(n: number): void }
/**
 * The top-right cluster (test id hud-cluster), under the status bar. `add(btn, order)`: lower order sits further left; the
 * focus toggle (100) and the gear (101) are last. `chip()`: the currency chip, right-aligned under the buttons; its number rolls up.
 * Available once the shell is built.
 */
export const hudCluster = {
  add(btn: HTMLElement, order: number): BadgeSetter {
    if (!clusterEl) throw new Error('hudCluster: the HUD is not built yet');
    btn.classList.add('hc-btn');
    btn.style.order = String(order);
    const badge = h('b', { class: 'hc-badge', 'aria-hidden': 'true' });
    badge.hidden = true;
    btn.append(badge);
    clusterEl.append(btn);
    return (v) => {
      const on = v !== null && v !== false && v !== 0;
      setShown(badge, on);
      badge.classList.toggle('dot', v === true);
      setText(badge, typeof v === 'number' && on ? (v > 99 ? '99+' : String(v)) : '');
    };
  },
  /** A ready-made chip (the gear slice's Skyhearts pill) in the chip row. */
  addChip(el: HTMLElement): void {
    if (!chipSlot) throw new Error('hudCluster: the HUD is not built yet');
    chipSlot.append(el);
  },
  chip(iconId = 'gems'): CurrencyChip {
    if (!chipSlot) throw new Error('hudCluster: the HUD is not built yet');
    const ic = h('span', { class: 'ico', 'data-ico': iconId });
    const num = h('b', { class: 'num' }, '0');
    const el = h('span', { class: 'hc-chip' }, ic, num);
    chipSlot.append(el); // under the buttons, right of the altitude line: five buttons + the chip + the title fit at 375 px
    let shown = 0, target = 0, raf = 0;
    const tick = (): void => {
      shown = target - shown < 1 ? target : shown + (target - shown) * 0.35;
      setText(num, fmt(shown));
      raf = shown === target ? 0 : requestAnimationFrame(tick);
    };
    return {
      el, icon: ic,
      set(n: number): void {
        target = n;
        if (n <= shown || reduced()) { cancelAnimationFrame(raf); raf = 0; shown = n; setText(num, fmt(n)); return; }
        if (!raf) raf = requestAnimationFrame(tick);
      },
    };
  },
};

// ---------- Battle area ----------
export function createBattleArea(a: Actions, openSettings: () => void, toggleFocus: () => void, info: ReturnType<typeof createAbilityInfo>) {
  let lastV: GameView | null = null;
  const stage = h('div', { class: 'stage' });

  const tapArea = h('div', { class: 'tap-area', tid: TID.tapArea, role: 'button', 'aria-label': 'Tap to strike' });
  const down = new Set<number>(); // one tap per pointer, even if its pointerup is lost
  tapArea.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (down.has(e.pointerId)) return;
    down.add(e.pointerId);
    try { tapArea.setPointerCapture(e.pointerId); } catch { /* synthetic pointer: no capture */ }
    const r = tapArea.getBoundingClientRect();
    a.tap(e.clientX - r.left, e.clientY - r.top);
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) tapArea.addEventListener(t, (e) => down.delete(e.pointerId));

  const fps = h('span', { class: 'fps', tid: TID.fps, 'aria-label': 'Frames per second' });
  fps.hidden = true;
  const fpsSlot = h('span', { class: 'fps-slot' }, fps); // Show FPS's number; Settings > Performance overlay mounts its graph here too
  // A stacked title ("FLOOR" over the number) stays narrow beside a full cluster at 375 px; altitude and band ride on the sub row.
  const flN = h('span', { class: 'fl-n' });
  const flSub = h('span', { class: 'fl-sub' });
  const title = h('div', { class: 'fl-title' }, h('span', { class: 'fl-cap' }, 'Floor '), flN);
  const timer = h('span', { class: 'g-timer' });
  const gear = h('button', { class: 'hc-btn', type: 'button', tid: TID.openSettings, 'aria-label': 'Settings', onClick: openSettings }, icon(GEAR));
  const focusIcon = icon(EXPAND);
  const focus = h('button', { class: 'hc-btn', type: 'button', tid: TID.focusToggle, 'aria-label': 'Battle focus', 'aria-pressed': 'false', onClick: toggleFocus }, focusIcon);
  clusterEl = h('div', { class: 'hud-cluster', tid: TID.hudCluster });
  chipSlot = h('div', { class: 'hc-chips' });
  hudCluster.add(focus, 100);
  hudCluster.add(gear, 101); // the gear and the focus toggle stay last: wave 2 adds its buttons in front of them
  const hpFill = h('i');
  // the enemies banner: centred under the floor bar; red = the enemies' colour (their bars); one pip per foe, hollow once down
  const fPips = h('span', { class: 'foes-pips', 'aria-hidden': 'true' });
  const fCap = h('span', { class: 'foes-cap' });
  const fN = h('b', { class: 'foes-n' });
  const fTot = h('span', { class: 'foes-tot' });
  const fSideCap = h('span', { class: 'foes-cap' });
  const fSideVal = h('b', { class: 'foes-sv' });
  const fSide = h('span', { class: 'foes-side' }, fSideCap, fSideVal);
  const foes = h('div', { class: 'foes', tid: 'enemies-left', role: 'status' },
    fPips, h('span', { class: 'foes-main' }, fCap, h('span', { class: 'foes-num' }, fN, fTot)), fSide);
  let pipKey = '';
  // On a Guardian floor the HUD keeps a free strip on the right, under the timer and above the HP bar: measure() reports it as
  // hudGap and the battle sets the Guardian plate there (the cluster's buttons paint only background-images, which measure() skips).
  // measure() sizes the fight from the floor label's bottom (hudTop): the label is the whole HUD block (title row, HP bar,
  // altitude row), so the battle never puts the enemy under the HUD.
  // v0.2: the Skyclock phase (Dawn/Day/Dusk/Night, moon) and the next rival ride the altitude row; both hide until known.
  const phase = h('span', { class: 'phase-chip', tid: TID.phaseChip, role: 'img' }, h('i'), h('span'));
  phase.hidden = true;
  const rivalEl = h('span', { class: 'rival-chip', tid: TID.rivalChip });
  rivalEl.hidden = true;
  const label = h('div', { class: 'floor-label', tid: TID.floorLabel },
    h('div', { class: 'hud-row' }, fpsSlot, title, timer, clusterEl), h('div', { class: 'hp' }, hpFill), h('div', { class: 'hud-sub' }, h('div', { class: 'hs-l' }, phase, flSub, rivalEl), foes, chipSlot));
  // Hunter 122: hover (mouse) or tap (touch) the Day/Night chip: the phase, when it turns and what it does to the fight
  let phaseKey = '', skyLast: { phase: string; moon: string; nextInMs: number; mods: readonly string[] } | null = null, skyAt = 0;
  info.explain(phase, (): InfoContent => {
    const sk = skyLast!, name = PHASE_NAME[sk.phase] ?? sk.phase;
    return { title: `${name} \u00b7 ${sk.moon} moon`, text: sk.mods.length ? sk.mods.join(' \u00b7 ') : 'No sky effects right now.',
      stats: [['Next', `${PHASE_NAME[NEXT_PHASE[sk.phase]] ?? '?'} in ${timeLeft(sk.nextInMs - (performance.now() - skyAt))}`]] };
  }, phase);
  // Hunter 123: buffs and debuffs on YOU, right under the party HP (gold rim = buff, red = debuff, the ring = time left)
  const buffs = h('div', { class: 'buffs', tid: 'status-bar', role: 'group', 'aria-label': 'Buffs and debuffs' });
  label.append(buffs);
  const bufs = new Map<string, { el: HTMLElement; ico: HTMLElement; n: HTMLElement; icon: string; cur: StatusView; total: number }>();
  function statusUpdate(list: readonly StatusView[]): void {
    const seen = new Set<string>();
    list.slice(0, 10).forEach((st, i) => {
      seen.add(st.id);
      let e = bufs.get(st.id);
      if (!e) {
        const ico = h('span', { class: 'bf-ico' }), n = h('b', { class: 'bf-n' });
        const el = h('button', { class: 'bf', type: 'button', tid: `status-${st.id}` }, ico, n);
        const ent = { el, ico, n, icon: '', cur: st, total: 0 };
        info.explain(el, (): InfoContent => {
          const c = ent.cur, stats: [string, string][] = [['Type', c.kind === 'debuff' ? 'Debuff' : 'Buff']];
          if (c.stacks > 1) stats.push(['Stacks', String(c.stacks)]);
          if (c.msLeft !== null) stats.push(['Time left', timeLeft(c.msLeft)]);
          return { title: c.name, text: c.text, stats };
        }, el);
        bufs.set(st.id, e = ent);
        buffs.append(el);
      }
      if (e.icon !== st.icon) { e.icon = st.icon; e.ico.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${SICON[st.icon] ?? SICON.boon}</svg>`; }
      e.cur = st;
      e.total = Math.max(e.total, st.msLeft ?? 0); // the contract sends time left only: the longest seen is the full ring
      setAttr(e.el, 'data-kind', st.kind);
      e.el.style.order = String(i);
      e.el.style.setProperty('--p', st.msLeft === null || e.total <= 0 ? '1' : (st.msLeft / e.total).toFixed(3));
      setText(e.n, st.stacks > 1 ? String(st.stacks) : '');
      setAttr(e.el, 'aria-label', `${st.kind === 'debuff' ? 'Debuff' : 'Buff'}: ${st.name}${st.stacks > 1 ? ` x${st.stacks}` : ''}. ${st.text}`);
    });
    for (const [id, e] of bufs) if (!seen.has(id)) { e.el.remove(); bufs.delete(id); }
  }
  const hud: HudChips = {
    sky(sk) {
      setShown(phase, !!sk);
      if (!sk) return;
      skyLast = sk;
      skyAt = performance.now();
      const k = `${sk.phase}|${sk.moon}|${sk.mods.join()}`;
      if (k === phaseKey) return;
      phaseKey = k;
      phase.dataset.phase = sk.phase;
      setText(phase.lastElementChild as HTMLElement, PHASE_NAME[sk.phase] ?? sk.phase);
      const mods = sk.mods.length ? ` \u00b7 ${sk.mods.join(', ')}` : '';
      setAttr(phase, 'aria-label', `${PHASE_NAME[sk.phase] ?? sk.phase}, ${sk.moon} moon${mods}`);
    },
    rival(text, tip) {
      setShown(rivalEl, !!text);
      setText(rivalEl, text ?? '');
      rivalEl.title = tip ?? '';
    },
  };
  const top = h('div', { class: 'hud-top' }, label);

  const abilities = new Map<AbilityId, { wrap: HTMLElement; btn: HTMLButtonElement; cd: HTMLElement; name: HTMLElement; state: string }>();
  const bar = h('div', { class: 'abilities' });
  for (const id of ABILITY_IDS) {
    const cd = h('span', { class: 'cd' });
    const ico = h('span', { class: 'ico', 'data-ico': `ability-${id}` });
    art(ico, `ability-${id}`);
    const btn = h('button', { class: 'ability', type: 'button', tid: TID.ability(id), onClick: () => a.useAbility(id) }, h('i', { class: 'hold-fill', 'aria-hidden': 'true' }), ico, cd);
    const name = h('span', { class: 'ab-name' });
    const wrap = h('div', { class: 'ab' }, btn, name);
    wrap.hidden = true;
    abilities.set(id, { wrap, btn, cd, name, state: '' });
    info.explain(btn, () => ({ ...abilityInfo(lastV!.abilities[id]), ico: `ability-${id}` }), name); // hold / hover / tap the name
    bar.append(wrap);
  }

  // The hatch moment (G4d.1): a burst of light where the egg sat; the toast carries the words.
  const hatchEl = h('div', { class: 'hatch-moment', tid: TID.hatch, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
  hatchEl.hidden = true;
  let hatchTimer = 0;
  function hatch(): void {
    hatchEl.hidden = false;
    hatchEl.classList.remove('go');
    void hatchEl.offsetWidth; // restart the animation
    hatchEl.classList.add('go');
    clearTimeout(hatchTimer);
    hatchTimer = window.setTimeout(() => { hatchEl.hidden = true; }, 2400);
  }

  const el = h('section', { class: 'battle', tid: TID.battle }, stage, tapArea, top, bar, hatchEl);
  let started = false;

  function update(v: GameView): void {
    lastV = v;
    setText(flN, String(v.floor));
    flN.classList.toggle('long', v.floor >= 1000); // four digits: one size down, never cut
    setText(flSub, `${fmt(v.altitude)} m · ${v.band}`);
    hpFill.style.transform = `scaleX(${v.enemyMaxHp > 0 ? Math.min(1, Math.max(0, v.enemyHp / v.enemyMaxHp)) : 0})`;
    setShown(timer, v.isGuardian);
    el.classList.toggle('guardian', v.isGuardian);
    if (v.isGuardian) {
      setText(timer, clock(v.guardianTimeLeft));
      timer.classList.toggle('danger', v.guardianTimeLeft < 10);
    }
    statusUpdate(statusesOf(v));
    const fc = enemyCount(v);
    setShown(foes, fc.total > 0 && !v.camp); // N14: the camp stands with no foes: no ENEMIES / WAVE banner until FIGHT
    setAttr(foes, 'data-kind', fc.kind);
    setText(fCap, fc.cap);
    setText(fN, String(fc.alive));
    setText(fTot, `/${fc.total}`);
    setShown(fSide, !!fc.side);
    setText(fSideCap, fc.side?.[0] ?? '');
    setText(fSideVal, fc.side?.[1] ?? '');
    setAttr(foes, 'aria-label', `${fc.cap}: ${fc.alive} of ${fc.total} standing${fc.side ? `, ${fc.side[0].toLowerCase()} ${fc.side[1]}` : ''}`);
    const shown = v.enemies.slice(0, 8), pk = `${v.floor}|${v.encounter.wave}|${shown.length}`;
    if (pk !== pipKey) { fPips.replaceChildren(...shown.map(() => h('i'))); pipKey = pk; } // a new wave: fresh pips, no pops
    shown.forEach((e, i) => {
      const p = fPips.children[i] as HTMLElement, was = p.classList.contains('on');
      p.classList.toggle('on', e.alive);
      p.classList.toggle('big', e.kind === 'warden' || e.kind === 'keeper');
      if (was && !e.alive && started) replay(p, 'pop'); // the pip pops as its foe falls
    });

    for (const id of ABILITY_IDS) {
      const ab = v.abilities[id];
      const e = abilities.get(id)!;
      const near = ab.unlocked || v.floor >= ab.unlockFloor - NEAR_FLOORS;
      if (near && e.wrap.hidden && started) e.wrap.classList.add('pop'); // a new ability arriving is worth a flourish
      setShown(e.wrap, near);
      if (!near) continue;
      const state = !ab.unlocked ? 'locked' : ab.active > 0 ? 'active' : ab.ready ? 'ready' : 'cooldown';
      if (state === 'ready' && e.state === 'cooldown' && started) replay(e.btn, 'ping'); // the moment it comes back
      e.state = state;
      setAttr(e.btn, 'data-state', state);
      e.btn.disabled = !ab.ready;
      setAttr(e.btn, 'aria-label', ab.unlocked ? `${ab.name}: ${ab.text}` : `${ab.name}: unlocks at floor ${ab.unlockFloor}`);
      setText(e.cd, !ab.unlocked ? `F${ab.unlockFloor}` : ab.active > 0 ? String(Math.ceil(ab.active)) : ab.cooldown > 0 ? String(Math.ceil(ab.cooldown)) : '');
      setText(e.name, ab.name);
      const p = ab.unlocked && ab.cooldownTotal > 0 ? 1 - Math.min(1, ab.cooldown / ab.cooldownTotal) : 0;
      e.btn.style.setProperty('--p', p.toFixed(3));
    }
    started = true;
  }
  /** Settings > Show FPS: one number; null hides it. */
  function showFps(n: number | null): void {
    setShown(fps, n !== null);
    if (n !== null) setText(fps, String(n));
  }
  function setFocus(on: boolean): void {
    focus.setAttribute('aria-pressed', String(on));
    focus.setAttribute('aria-label', on ? 'Leave battle focus' : 'Battle focus');
    focusIcon.firstElementChild!.setAttribute('d', on ? COLLAPSE : EXPAND);
  }
  /** The one-time unlock hint over the ability's button; false when it was seen before or the button is not showing. */
  function hint(id: AbilityId, label: string): boolean {
    const e = abilities.get(id);
    return !!e && !e.wrap.hidden && info.hintFor(id, label, e.btn);
  }
  return { el, stage, update, hatch, fps: showFps, setFocus, hint, hud, fpsSlot };
}

// ---------- The dock: gold, rates and buy amount; next goal and next milestone ----------
export function createStatusStrip(a: Actions) {
  const gold = h('b', { class: 'num gold', tid: TID.gold });
  const tap = h('b', { class: 'num', tid: TID.tapDamage });
  const dps = h('b', { class: 'num', tid: TID.crewDps });
  const coin = h('span', { class: 'ico', 'data-ico': 'gold' });
  art(coin, 'gold');
  const modeBtns = MODES.map(({ mode, text }) =>
    h('button', { class: 'seg-btn', type: 'button', tid: TID.buyMode(mode), 'aria-pressed': 'false', onClick: () => a.setBuyMode(mode) }, text));
  const bar = h('div', { class: 'statbar' },
    h('div', { class: 'stat-gold' }, coin, gold),
    h('div', { class: 'rates' }, h('span', { class: 'rate' }, tap, h('span', { class: 'u' }, '/tap')), h('span', { class: 'rate' }, dps, h('span', { class: 'u' }, '/s'))),
    h('div', { class: 'seg mini', role: 'group', 'aria-label': 'Buy amount' }, ...modeBtns));

  const goal = h('span', { class: 'goal-text', tid: TID.nextGoal });
  const prog = h('i');
  const coach = h('p', { class: 'coach', tid: TID.coach });
  const fight = h('button', { class: 'fight', type: 'button', tid: TID.fight, onClick: () => a.challenge() }, 'Challenge');
  const chips = h('div', { class: 'chips', tid: TID.milestones });
  const goalBox = h('div', { class: 'goal' },
    h('div', { class: 'goal-main' }, goal, h('div', { class: 'meter' }, prog), coach), chips, fight);
  let chipKey = '';

  const el = h('section', { class: 'hud' }, bar, goalBox);
  let shown = NaN; // the gold on screen rolls up to the real total
  /** Hunter 86: gold spent (-X) or a Floor Bounty (+X) rises off the gold counter; at most 3 at once. */
  function floatGold(text: string, kind: 'spend' | 'bounty'): void {
    const box = gold.parentElement!;
    while (box.querySelectorAll('.gold-pop').length >= 3) box.querySelector('.gold-pop')!.remove();
    const pop = h('span', { class: `gold-pop ${kind}`, 'data-fx': '', 'aria-hidden': 'true' }, text);
    box.append(pop);
    window.setTimeout(() => pop.remove(), 1100);
  }

  function update(v: GameView, st: Readonly<GameState>): void {
    const target = v.gold;
    if (!Number.isFinite(shown) || target <= shown || reduced()) shown = target;
    else {
      if (target > shown * 1.25 + 1) replay(gold, 'bump'); // a big haul lands with a thump
      shown += (target - shown) * 0.5;
      if (target - shown <= target * 0.002) shown = target; // formatNumber truncates: land on the real total, never one digit under
    }
    setText(gold, fmt(shown));
    setText(tap, fmt(v.tapDamage));
    setText(dps, fmt(v.crewDps));
    for (const m of modeBtns) setAttr(m, 'aria-pressed', String(m.dataset.testid === TID.buyMode(st.buyMode)));
    setText(goal, shortNums(v.nextGoal));
    prog.style.transform = `scaleX(${v.nextGoalProgress})`;
    setShown(coach, v.farming && !!v.coach);
    setText(coach, shortNums(v.coach ?? ''));
    setShown(fight, v.farming);
    goalBox.classList.toggle('farming', v.farming);

    // Only the next milestone, as one chip: reached ones are history (the Summit tab counts the Embers).
    const next = v.milestones.find((m) => !m.reached);
    const key = next ? `${next.floor}` : '';
    if (key !== chipKey) {
      chipKey = key;
      chips.replaceChildren(...(next ? [h('span', { class: 'chip', title: `Floor ${next.floor}: ${next.reward}` }, `F${next.floor} · ${next.reward}`)] : []));
    }
  }
  return { el, update, floatGold };
}
