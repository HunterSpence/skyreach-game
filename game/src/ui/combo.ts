/** The battle status strip (v0.2 slice-atlas): party HP, the tap combo counter, holding / downed states, the red hit vignette
 *  and the Sky Atlas button. It reads the live state every frame (a few numbers, no view build), so the combo pops on the tap
 *  that raised it and the vignette lands with the strike. Mounted once by the atlas block in app/app.ts. */
import { engine } from '../core';
import { CREW_IDS } from '../core/api';
import type { GameEvent, GameState } from '../core/api';
import * as B from '../core/balance';
import { comboCap, comboGrace, comboMultOf, nextMove, partyMaxHp, strikeOn } from '../core/engine';
import { h, setAttr, setShown, setText } from './dom';
import { icon } from './hud';
import './atlas.css';

import { fmt } from './fmt';

const HEART = 'M12 20.5s-7.6-4.6-9.4-9.4C1.3 7.7 3.4 4.2 6.9 4.2c2.1 0 3.6 1.2 5.1 3.1 1.5-1.9 3-3.1 5.1-3.1 3.5 0 5.6 3.5 4.3 6.9-1.8 4.8-9.4 9.4-9.4 9.4z';

export interface ComboStrip {
  el: HTMLElement;
  /** Press Guard now (the on-screen button and any key binding call this). */
  guard(): void;
  /** Engine events, in order (Guard results, coach line). */
  events(ev: readonly GameEvent[]): void;
  /** The key bound to Guard (keys.ts label), shown on the button and in the coach line on the desktop layout; null = none. */
  setGuardKey(label: string | null): void;
  destroy(): void;
}

export function mountCombo(battle: HTMLElement, o: {
  state: () => Readonly<GameState>;
  openAtlas: () => void;
  /** engine.guard through the app (events, save); atMs is game time. */
  guard: (atMs: number) => readonly GameEvent[];
}): ComboStrip {
  // ----- party HP -----
  const hpFill = h('i', { class: 'sk-hp-fill' });
  const hpLag = h('i', { class: 'sk-hp-lag' });
  const hpNum = h('b', { class: 'sk-hp-num' });
  const hpBar = h('div', { class: 'sk-hp', role: 'meter', 'aria-label': 'Your HP', 'aria-valuemin': '0' }, hpLag, hpFill);
  // Hunter 113: YOUR health reads at a glance: a heart + "HP" + current / max, green (amber, red as it drops); the shield is Guard's only
  const party = h('div', { class: 'sk-party', tid: 'party-hp' }, icon(HEART, 'sk-heart'), h('span', { class: 'sk-hp-cap', 'aria-hidden': 'true' }, 'HP'), hpBar, hpNum);
  // ----- combo -----
  const cMult = h('b', { class: 'sk-combo-mult' });
  const cHits = h('span', { class: 'sk-combo-hits' });
  const cRing = h('i', { class: 'sk-combo-ring' });
  const combo = h('div', { class: 'sk-combo', tid: 'combo', 'aria-live': 'off' }, cRing, cMult, cHits);
  combo.hidden = true;
  // ----- atlas button -----
  const badge = h('span', { class: 'sk-atlas-badge' });
  const atlasBtn = h('button', { class: 'sk-atlas-btn', type: 'button', tid: 'atlas-open', 'aria-label': 'Open the Sky Atlas', onClick: () => o.openAtlas() },
    h('span', { class: 'sk-atlas-glyph', 'aria-hidden': 'true' }), badge);
  // ----- holding chip, downed moment, vignette -----
  const hold = h('div', { class: 'sk-hold', tid: 'party-hold' });
  hold.hidden = true;
  const downSub = h('span', { class: 'sk-down-sub' });
  const downBar = h('i');
  const downed = h('div', { class: 'sk-downed', tid: 'party-downed', 'aria-live': 'assertive' },
    h('b', { class: 'sk-down-title' }, 'Downed'), downSub, h('span', { class: 'sk-down-bar' }, downBar));
  downed.hidden = true;
  const vignette = h('div', { class: 'sk-vignette', 'aria-hidden': 'true' });
  const ko = h('div', { class: 'sk-ko', tid: 'crew-ko' });
  ko.hidden = true;
  // ----- Guard: a still 60 px button bottom-right; a ring shrinks onto its edge at the landing -----
  const gRing = h('i', { class: 'sk-guard-ring' });
  const guardBtn = h('button', { class: 'sk-guard', type: 'button', tid: 'guard', 'aria-label': 'Guard' },
    gRing, h('span', { class: 'sk-guard-glyph', 'aria-hidden': 'true' }), h('b', {}, 'GUARD'));
  const gKey = h('kbd', { class: 'sk-guard-key', tid: 'guard-key', 'aria-hidden': 'true' });
  gKey.hidden = true;
  guardBtn.append(gKey);
  let keyName: string | null = null;
  const desktop = () => document.documentElement.dataset.layout === 'drawer';
  const gPop = h('div', { class: 'sk-guard-pop', tid: 'guard-pop', 'aria-live': 'polite' });
  gPop.hidden = true;
  const tip = h('div', { class: 'sk-tip', tid: 'guard-tip', role: 'status' });
  tip.hidden = true;
  guardBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
  guardBtn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } });

  const row = h('div', { class: 'sk-strip-row' }, party, combo, atlasBtn);
  const el = h('div', { class: 'sk-strip', tid: 'battle-strip' }, row, hold, ko, tip); // the tip stacks under the chips: never over them
  battle.append(vignette, downed, el, guardBtn, gPop);

  let popTimer = 0;
  let tipTimer = 0;
  function pop(kind: 'perfect' | 'good' | 'whiff' | 'locked'): void {
    setText(gPop, kind === 'perfect' ? 'PERFECT!' : kind === 'good' ? 'GOOD' : kind === 'whiff' ? 'WHIFF \u00b7 off-balance' : 'OFF-BALANCE');
    gPop.dataset.kind = kind;
    gPop.hidden = false;
    gPop.classList.remove('go');
    void gPop.offsetWidth;
    gPop.classList.add('go');
    clearTimeout(popTimer);
    popTimer = window.setTimeout(() => { gPop.hidden = true; }, 900);
  }
  /** Game ms now: the state's clock plus the wall time since the app last advanced it (between two frames). */
  function press(): void {
    const s = o.state();
    const since = Math.max(0, Math.min(250, Date.now() - s.lastSeenMs));
    const ev = o.guard(s.stats.playSeconds * 1000 + since);
    for (const e of ev) if (e.t === 'guard' && e.result !== 'armed') pop(e.result);
    guardBtn.classList.remove('press');
    void guardBtn.offsetWidth;
    guardBtn.classList.add('press');
  }
  function events(ev: readonly GameEvent[]): void {
    for (const e of ev) {
      if (e.t === 'enemyStrike' && e.blocked && e.blocked !== 'none') pop(e.blocked);
      else if (e.t === 'coach') {
        setText(tip, keyName && desktop() ? e.text.replace(/^Tap GUARD/, `Press ${keyName}`) : e.text);
        tip.hidden = false;
        clearTimeout(tipTimer);
        tipTimer = window.setTimeout(() => { tip.hidden = true; }, 5000);
      }
    }
  }

  // Sit just under the HUD (its height changes with a Guardian plate or a farming line), never over it.
  const hud = battle.querySelector<HTMLElement>('.hud-top');
  const place = (): void => {
    if (!hud || hud.contains(el)) { el.style.top = ''; return; } // inside the floor label (app.ts): it flows there, an offset floats it over the fight
    const top = hud.getBoundingClientRect().bottom - battle.getBoundingClientRect().top + 6;
    el.style.top = `${Math.max(0, Math.round(top))}px`;
  };
  const ro = typeof ResizeObserver !== 'undefined' && hud ? new ResizeObserver(place) : null;
  if (ro && hud) { ro.observe(hud); ro.observe(battle); }

  let last = { hp: -1, max: -1, chain: -1, mult: -1, points: -1, down: false, hold: '', floor: 0, ko: '', ring: '' };
  let raf = 0;
  let placed = 0;
  const flash = (k: number): void => {
    vignette.style.setProperty('--k', String(Math.min(1, 0.35 + k * 2.5)));
    vignette.classList.remove('hit');
    void vignette.offsetWidth; // restart the animation
    vignette.classList.add('hit');
    hpBar.classList.remove('shake');
    void hpBar.offsetWidth;
    hpBar.classList.add('shake');
  };

  function frame(): void {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    if (placed++ % 30 === 0) place(); // cheap safety net for layouts ResizeObserver misses
    const s = o.state();
    const max = partyMaxHp(s as GameState);
    const hp = s.party.hp;
    const down = s.party.down > 0;
    // HP
    if (hp !== last.hp || max !== last.max) {
      const k = Math.max(0, Math.min(1, hp / max));
      hpFill.style.transform = hpLag.style.transform = `scaleX(${k})`; // the lag bar's slower, delayed transition shows the bite
      setText(hpNum, `${fmt(Math.ceil(hp))} / ${fmt(Math.ceil(max))}`);
      setAttr(hpBar, 'aria-valuenow', String(Math.round(hp)));
      setAttr(hpBar, 'aria-valuemax', String(Math.round(max)));
      party.dataset.level = k < 0.25 ? 'low' : k < 0.5 ? 'mid' : 'ok';
      if (!down && last.hp >= 0 && hp < last.hp - 1e-9 && max === last.max) flash((last.hp - hp) / max);
      last.hp = hp;
      last.max = max;
    }
    // combo
    const chain = s.combo.heat > 0 ? s.combo.chain : 0;
    const mult = comboMultOf(s as GameState);
    if (chain !== last.chain || Math.abs(mult - last.mult) > 0.004) {
      setShown(combo, chain > 0);
      if (chain > 0) {
        setText(cMult, `x${mult.toFixed(1)}`);
        setText(cHits, `${chain} ${chain === 1 ? 'hit' : 'hits'}`);
        const cap = comboCap(s as GameState);
        combo.dataset.tier = mult >= cap - 1e-9 ? 'max' : mult >= 1 + (cap - 1) * 0.5 ? 'hot' : 'warm';
        if (chain > last.chain) {
          combo.classList.remove('pop');
          void combo.offsetWidth;
          combo.classList.add('pop');
        }
      }
      last.chain = chain;
      last.mult = mult;
    }
    if (chain > 0) {
      const left = Math.max(0, comboGrace(s as GameState) - s.combo.since);
      cRing.style.setProperty('--g', String(left / comboGrace(s as GameState)));
      combo.classList.toggle('fading', left <= 0);
    }
    // atlas badge
    if (s.atlas.points !== last.points) {
      setText(badge, s.atlas.points > 0 ? String(s.atlas.points) : '');
      atlasBtn.classList.toggle('has-picks', s.atlas.points > 0);
      setAttr(atlasBtn, 'aria-label', s.atlas.points > 0 ? `Open the Sky Atlas: ${s.atlas.points} to pick` : 'Open the Sky Atlas');
      last.points = s.atlas.points;
    }
    // downed moment
    if (down !== last.down) {
      setShown(downed, down);
      if (down) {
        setText(downSub, 'Combo broken \u00b7 back on your feet in a moment'); // int-core 1d03a04: a down costs time, never floors
        downed.classList.remove('go');
        void downed.offsetWidth;
        downed.classList.add('go');
      }
      last.down = down;
    }
    if (down) downBar.style.transform = `scaleX(${1 - s.party.down / B.K.downSeconds})`;
    // holding (after a down with no taps)
    const holdText = s.party.hold > 0 && s.floor >= s.party.hold && !down ? 'Holding the line \u00b7 tap to fight on' : '';
    if (holdText !== last.hold) {
      setShown(hold, holdText !== '');
      setText(hold, holdText);
      last.hold = holdText;
    }
    if (s.floor !== last.floor) {
      party.title = `Enemy strikes for ${fmt(strikeOn(s as GameState, s.floor))} HP`;
      last.floor = s.floor;
    }
    // knocked-out / stunned crew
    let koText = '';
    for (const c of CREW_IDS) {
      const m = s.party.crew[c];
      if (s.crew[c] > 0 && m.down > 0) koText += `${koText ? '  ' : ''}${B.UNIT[c].short} ${m.stun ? 'stunned' : 'KO'} ${Math.ceil(m.down)}s`;
    }
    if (koText !== last.ko) {
      setShown(ko, koText !== '');
      setText(ko, koText);
      last.ko = koText;
    }
    // the Guard ring: visible through the wind-up, it meets the button's edge at the landing (scale 1)
    const p = s.party;
    const tele = Math.max(0.05, p.tele);
    const showing = !down && p.pend <= 0 && p.stagger <= 0 && p.strikeIn <= tele + 1e-6;
    if (showing) {
      const m = nextMove(s as GameState);
      const k = Math.max(0, Math.min(1, p.strikeIn / tele));
      gRing.style.transform = `scale(${(1 + 1.6 * k).toFixed(3)})`;
      const state = `${B.K.attacks[m.kind].unblockable ? 'nope' : m.guard}`;
      if (state !== last.ring) { guardBtn.dataset.tier = state; last.ring = state; }
      guardBtn.classList.toggle('near', p.strikeIn <= B.K.guardTiers[m.guard].good);
    } else if (last.ring !== '') {
      guardBtn.dataset.tier = '';
      guardBtn.classList.remove('near');
      last.ring = '';
    }
    guardBtn.classList.toggle('off', p.off > 0 || down);
  }
  raf = requestAnimationFrame(frame);
  place();

  return {
    el,
    guard: press,
    events,
    setGuardKey(label) {
      keyName = label;
      setText(gKey, label ?? '');
      gKey.hidden = !label;
      guardBtn.setAttribute('aria-label', label ? `Guard (${label})` : 'Guard');
    },
    destroy() {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      for (const x of [el, vignette, downed, guardBtn, gPop]) x.remove();
    },
  };
}
