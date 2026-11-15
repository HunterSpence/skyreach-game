/** Welcome-back screen, Boon pick sheet, toast and the perf line. */
import { engine } from '../core';
import { OFFLINE_RATE } from '../core/balance';
import type { GameView } from '../core/api';
import { h, replay, setShown, setText, span } from './dom';
import { glyph } from './panels';
import { TID } from './testids';
import type { Actions, WelcomeInfo } from './types';

import { fmt } from './fmt';
const COUNT_UP_MS = 1100;

export function createOverlays(a: Actions, root: HTMLElement) {
  // ----- toast -----
  const toastEl = h('div', { class: 'toast', tid: TID.toast, role: 'status', 'aria-live': 'polite' });
  toastEl.hidden = true;
  let toastTimer = 0;
  /** Where a toast lands: on the dock's goal line, growing upward (the battle's top lane belongs to the floor banner and the
   *  damage numbers; the lists below belong to the player). In Battle Focus, with the dock away, under the top HUD. */
  function placeToast(): void {
    const r = root.getBoundingClientRect();
    if (document.documentElement.dataset.layout === 'drawer') { // desktop: over the battle, top-centre, under the HUD and the party strip
      const below = Math.max(...['.hud-top', '.sk-strip'].map((q) => root.querySelector(q)?.getBoundingClientRect().bottom ?? 0));
      toastEl.style.bottom = 'auto';
      toastEl.style.top = `${Math.round(Math.max(64, below - r.top + 10))}px`;
      return;
    }
    const goal = root.classList.contains('focus') ? null : root.querySelector('.goal');
    if (goal) { const g = goal.getBoundingClientRect(); toastEl.style.top = 'auto'; toastEl.style.bottom = `${Math.round(r.bottom - g.bottom - (g.height > 24 ? 0 : 1))}px`; return; }
    const hud = root.querySelector('.hud-top');
    toastEl.style.bottom = 'auto';
    toastEl.style.top = `${hud ? Math.round(hud.getBoundingClientRect().bottom - r.top + 10) : 64}px`;
  }
  function toast(msg: string, ms = 3200): void {
    placeToast();
    setText(toastEl, msg);
    toastEl.hidden = false;
    replay(toastEl, 'in'); // restart the entrance (a class swap: no forced layout)
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toastEl.hidden = true; }, ms);
  }

  // ----- welcome back -----
  const away = h('p', { class: 'u center' });
  const gFrom = h('span', { class: 'from' });
  const gTo = h('b', { class: 'num to' });
  const gGain = h('span', { class: 'gain' });
  const fFrom = h('span', { class: 'from' });
  const fTo = h('b', { class: 'num to' });
  const fGain = h('span', { class: 'gain' });
  const bFrom = h('span', { class: 'from' });
  const bTo = h('b', { class: 'num to' });
  const nextBuy = h('p', { class: 'center' });
  const note = h('p', { class: 'u center' });
  const dismiss = h('button', { class: 'cta wide', type: 'button', tid: TID.welcomeDismiss, onClick: () => close() }, 'Claim');
  const diff = (label: string, tid: string | null, ...kids: HTMLElement[]) =>
    h('div', { class: 'diff', tid }, h('span', { class: 'u' }, label), ...kids);
  const welcome = h('div', { class: 'scrim rush', tid: TID.welcome, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Welcome back' },
    h('i', { class: 'rays', 'aria-hidden': 'true' }),
    h('div', { class: 'card sheet-card' },
      h('h2', {}, 'Welcome back'), away,
      h('div', { class: 'diffs' },
        diff('Gold', TID.welcomeGold, gFrom, gTo, gGain),
        diff('Floor', TID.welcomeFloors, fFrom, fTo, fGain),
        diff('Best floor', null, bFrom, bTo)),
      nextBuy, note, dismiss));
  welcome.hidden = true;
  let raf = 0;
  function close(): void {
    cancelAnimationFrame(raf);
    welcome.hidden = true;
    a.closeWelcome();
  }
  function showWelcome(i: WelcomeInfo): void {
    const { before, after, off, view } = i;
    setText(away, off.capped ? `Away ${span(off.awaySeconds)} · counted ${span(off.seconds)}` : `Away ${span(off.awaySeconds)}`);
    setText(gFrom, `${fmt(before.gold)} →`);
    // QA R3-6: offline auto-buy (order 90) spends the away gold, so the wallet can end LOWER: the gain is what was earned, and the
    // spend is said, never a drop drawn as a gain
    const spent = before.gold + off.gold - after.gold;
    setText(gGain, `+${fmt(off.gold)} earned`);
    gTo.classList.toggle('down', after.gold < before.gold);
    setText(fFrom, `${fmt(before.floor)} →`);
    setText(fTo, fmt(after.floor));
    setText(fGain, off.floorsGained > 0 ? `+${fmt(off.floorsGained)} ${off.floorsGained === 1 ? 'floor' : 'floors'}` : 'same floor');
    setText(bFrom, `${fmt(before.best)} →`);
    setText(bTo, fmt(after.best));
    const best = view.bestBuy ? view.units.find((u) => u.id === view.bestBuy) : undefined;
    nextBuy.hidden = !best;
    if (best) setText(nextBuy, `Best next buy: ${best.name} (${fmt(best.cost)} gold)`);
    setText(note, `${spent > Math.max(1, off.gold * 1e-3) ? `Auto-buy spent ${fmt(spent)} gold on upgrades · ` : ''}Earning at ${Math.round(OFFLINE_RATE * 100)}% while away, cap ${view.offlineCapHours} h`);
    welcome.hidden = false;
    // Count the gold up from the old to the new total (instant for reduced motion).
    cancelAnimationFrame(raf);
    const t0 = performance.now();
    const still = document.documentElement.classList.contains('reduce-motion'); // the resolved setting (OS preference unless overridden)
    const step = (t: number): void => {
      const k = still ? 1 : Math.min(1, (t - t0) / COUNT_UP_MS);
      const e = 1 - (1 - k) ** 3;
      setText(gTo, fmt(before.gold + (after.gold - before.gold) * e));
      if (k < 1) raf = requestAnimationFrame(step);
      else replay(gTo, 'landed'); // the haul lands with a burst
    };
    step(t0);
    dismiss.focus({ preventScroll: true });
  }

  // ----- boon pick sheet -----
  const sheetOpts = h('div', { class: 'opts' });
  const later = h('button', { class: 'ghost wide', type: 'button', onClick: () => { dismissed = true; sheet.hidden = true; root.classList.remove('has-sheet'); } }, 'Decide later');
  const sheet = h('div', { class: 'sheet', tid: TID.boonOffer, role: 'dialog', 'aria-label': 'Choose a Boon' }, h('h2', {}, 'Choose a Boon'), sheetOpts, later);
  sheet.hidden = true;
  let dismissed = false;
  let offerKey = '';
  function updateSheet(v: GameView): void {
    const offer = v.boonOffer;
    if (!offer) {
      offerKey = '';
      dismissed = false;
    } else {
      const k = offer.map((o) => o.id).join();
      if (k !== offerKey) {
        offerKey = k;
        dismissed = false;
        sheetOpts.replaceChildren(...offer.map((o, i) =>
          h('button', { class: 'opt', type: 'button', tid: TID.boonOption(i), onClick: () => a.pickBoon(i) },
            glyph(o.id), h('span', { class: 'txt' }, h('b', { class: 'nm' }, o.name), h('span', { class: 'u' }, o.text)))));
      }
    }
    const open = !!offer && !dismissed;
    if (sheet.hidden === open) sheet.hidden = !open;
    root.classList.toggle('has-sheet', open);
  }
  const reopen = (): void => { dismissed = false; };

  // ----- defeat: a Guardian won. Two ways forward (upgrade the best unit, open the perks), under the HUD like a toast -----
  const dTitle = h('b', { class: 'df-t' });
  const dSub = h('span', { class: 'u' });
  const dUp = h('button', { class: 'cta df-up', type: 'button', tid: TID.defeatUpgrade });
  const dAlt = h('button', { class: 'ghost df-alt', type: 'button', tid: TID.defeatAlt });
  const defeatEl = h('div', { class: 'defeat', tid: TID.defeat, role: 'status' }, h('div', { class: 'df-txt' }, dTitle, dSub), h('div', { class: 'df-acts' }, dUp, dAlt));
  defeatEl.hidden = true;
  let defeatTimer = 0;
  const hideDefeat = (): void => { defeatEl.hidden = true; clearTimeout(defeatTimer); };
  function defeat(title: string, sub: string, up: { label: string; run(): void } | null, alt: { label: string; run(): void }): void {
    setText(dTitle, title);
    setText(dSub, sub);
    setShown(dUp, !!up);
    if (up) { setText(dUp, up.label); dUp.onclick = () => { hideDefeat(); up.run(); }; }
    setText(dAlt, alt.label);
    dAlt.onclick = () => { hideDefeat(); alt.run(); };
    const hud = root.querySelector('.hud-top');
    if (hud) defeatEl.style.top = `${Math.round(hud.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 10)}px`;
    toastEl.hidden = true;
    defeatEl.hidden = false;
    replay(defeatEl, 'in');
    clearTimeout(defeatTimer);
    defeatTimer = window.setTimeout(hideDefeat, 7000);
  }

  // ----- power rush (a Reforge): rays, a big line, a short flash; never blocks a tap -----
  const rushTitle = h('b', { class: 'rush-t' });
  const rushSub = h('span', { class: 'rush-s' });
  const rushEl = h('div', { class: 'power-rush', tid: TID.powerRush, 'aria-hidden': 'true' }, h('i', { class: 'rays' }), h('div', { class: 'rush-c' }, rushTitle, rushSub));
  rushEl.hidden = true;
  let rushTimer = 0;
  function rush(title: string, sub: string): void {
    setText(rushTitle, title);
    setText(rushSub, sub);
    rushEl.hidden = false;
    replay(rushEl, 'go');
    clearTimeout(rushTimer);
    rushTimer = window.setTimeout(() => { rushEl.hidden = true; }, 1700);
  }

  // ----- perf line -----
  const perf = h('div', { class: 'perf', tid: TID.perfOverlay });
  perf.hidden = true;

  const el = h('div', { class: 'overlays' }, perf, toastEl, defeatEl, sheet, welcome, rushEl);
  return {
    el, toast, rush, defeat, showWelcome, updateSheet, reopen,
    sheetClosed: () => dismissed,
    welcomeOpen: () => !welcome.hidden,
    perfLine(text: string): void { perf.hidden = text === ''; setText(perf, text); },
  };
}
