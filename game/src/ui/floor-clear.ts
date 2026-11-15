/**
 * The "floor cleared" moment. showFloorClear(host, event, opts) lays a banner over the battle area (upper-middle, never over the
 * bottom-right Guard button) with a tally that counts up over ~450 ms: gold, the floor bounty, damage, best hit, kills, crits, best
 * streak and time. ~1.1 s on screen (a boss 1.6 s), then it fades; a new call replaces the old banner instantly. pointer-events: none.
 * Reduce motion: the final numbers at once and a plain fade. The count-up is the only rAF loop and stops when the banner goes.
 * BREAK (order 109): with `brk` the banner is the break card instead: it stays (no timer), dims the fight, and adds a NEXT FLOOR
 * button (also Enter or N) plus an AFK countdown that presses it after `afkS` s with no input. Returns the teardown.
 */
import './floor-clear.css';
import { fmt as gameFmt } from './fmt';

export interface FloorClearEvent {
  t: 'floorClear'; floor: number; label: 'ROUND' | 'MINI-BOSS' | 'BOSS';
  gold: number; bounty: number; dmg: number; kills: number; crits: number; bestHit: number; timeMs: number; combo: number;
}

const COUNT_MS = 450, COUNT_DELAY_MS = 140, FADE_MS = 280;
const live = new Map<HTMLElement, () => void>(); // host -> teardown of its banner (a new call replaces the old one instantly)

const mk = (cls: string, text?: string): HTMLDivElement => { const d = document.createElement('div'); d.className = cls; if (text !== undefined) d.textContent = text; return d; };

export interface FloorBreak { onNext: () => void; afkS?: number }
const ARM_MS = 450; // the button ignores the tap-mash that finished the floor
const modalUp = (): boolean => !!document.querySelector('[aria-modal="true"]:not([hidden])');
const isField = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function showFloorClear(host: HTMLElement, e: FloorClearEvent,
  o: { reduceMotion: boolean; fmt?: (n: number) => string; ms?: number; brk?: FloorBreak }): () => void {
  live.get(host)?.();
  const f = o.fmt ?? gameFmt;
  const boss = e.label === 'BOSS', mini = e.label === 'MINI-BOSS';
  const ms = Math.max(400, o.ms ?? (boss ? 1600 : 1100));
  const title = boss ? `BOSS DEFEATED · FLOOR ${e.floor}` : mini ? `MINI-BOSS DOWN · FLOOR ${e.floor}` : `FLOOR ${e.floor} CLEARED`;
  const secs = Math.max(0, Math.round(e.timeMs / 1000));

  const brk = o.brk;
  const root = mk(`sky-fc ${boss ? 'sf-boss' : mini ? 'sf-mini' : 'sf-round'}${o.reduceMotion ? ' sf-rm' : ''}${brk ? ' sf-break' : ''}`);
  root.dataset.testid = 'floor-clear';
  root.setAttribute('role', 'status');
  root.style.setProperty('--sf-out', `${Math.max(0, ms - FADE_MS)}ms`);
  const head = mk('sf-title');
  head.setAttribute('aria-label', title);
  if (boss || mini) {
    // two lines (the verdict big, the floor under it); the middle dot stays in the text for screen readers and tests
    const a = document.createElement('span'), b = document.createElement('span'), sep = document.createElement('span');
    a.className = 'sf-a'; a.textContent = boss ? 'BOSS DEFEATED' : 'MINI-BOSS DOWN';
    sep.className = 'sf-sep'; sep.textContent = ' \u00b7 ';
    b.className = 'sf-b'; b.textContent = `FLOOR ${e.floor}`;
    head.append(a, sep, b);
  } else head.textContent = title;
  const goldRow = mk('sf-gold');
  const coin = mk('sf-coin');
  coin.setAttribute('aria-hidden', 'true');
  const goldNum = document.createElement('span');
  goldNum.className = 'sf-num';
  goldRow.append(coin, goldNum);
  const bountyRow = mk('sf-bounty');
  const bountyNum = document.createElement('span');
  bountyRow.append('Floor bounty ', bountyNum);
  const grid = mk('sf-grid');
  const stat = (label: string, text: (v: number) => string, v: number): ((k: number) => void) => {
    const c = mk('sf-stat'), val = mk('sf-val'), lab = mk('sf-lab', label);
    c.append(val, lab);
    grid.append(c);
    const set = (k: number): void => { val.textContent = text(v * k); };
    set(0);
    return set;
  };
  const rows: ((k: number) => void)[] = [
    (k) => { goldNum.textContent = `+${f(e.gold * k)}`; },
    (k) => { bountyNum.textContent = `+${f(e.bounty * k)}`; },
    stat('Damage', (v) => f(v), e.dmg),
    stat('Best hit', (v) => f(v), e.bestHit),
    stat('Kills', (v) => String(Math.round(v)), e.kills),
    stat('Crits', (v) => String(Math.round(v)), e.crits),
  ];
  // best streak and time are not "counted": they pop in with the card. N2: e.combo is the best tap chain (hits), never a multiplier
  const cc = mk('sf-stat'); cc.append(mk('sf-val', String(Math.round(e.combo))), mk('sf-lab', 'Best streak'));
  const tt = mk('sf-stat'); tt.append(mk('sf-val', `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`), mk('sf-lab', 'Time'));
  grid.append(cc, tt);
  root.append(head, goldRow, bountyRow, grid);

  const paint = (k: number): void => rows.forEach((r) => r(k));
  let raf = 0, timer = 0;
  let unbreak = (): void => undefined;
  const end = (): void => {
    cancelAnimationFrame(raf); clearTimeout(timer);
    unbreak();
    root.remove();
    if (live.get(host) === end) live.delete(host);
  };
  live.set(host, end);
  if (brk) unbreak = breakCard(host, root, brk, () => live.get(host) === end && (end(), true));
  host.append(root);

  if (o.reduceMotion) paint(1);
  else {
    paint(0);
    const t0 = performance.now() + COUNT_DELAY_MS;
    const step = (now: number): void => {
      const p = Math.min(1, Math.max(0, (now - t0) / COUNT_MS));
      paint(1 - (1 - p) ** 3); // ease-out cubic
      raf = p < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }
  if (!brk) timer = window.setTimeout(end, ms);
  return end;
}

/** The break card's NEXT FLOOR button, hint and AFK countdown (on startWiring); returns its teardown. `close` ends the card. */
function breakCard(host: HTMLElement, root: HTMLElement, brk: FloorBreak, close: () => boolean): () => void {
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Floor cleared: take a break');
  const btn = startButton('floor-next', 'NEXT FLOOR');
  const hint = mk('sf-hint');
  const keys = mk('sf-keys');
  keys.innerHTML = '<kbd>Enter</kbd> or <kbd>N</kbd>';
  const auto = document.createElement('span');
  auto.className = 'sf-auto';
  hint.append(keys, auto);
  root.append(btn, hint);
  return startWiring(host, btn, () => { if (close()) brk.onNext(); }, Math.max(1, Math.round(brk.afkS ?? 60)), auto);
}

const startButton = (tid: string, text: string): HTMLButtonElement => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sf-next';
  btn.dataset.testid = tid;
  btn.disabled = true;
  btn.append(mk('sf-next-t', text), mk('sf-next-i'));
  return btn;
};

/** Shared by the break card and the camp: the dim, the button (armed after ARM_MS), Enter / N, and an optional AFK countdown that
 *  presses the button after `afk` s with no input (null: none). Returns the teardown. */
function startWiring(host: HTMLElement, btn: HTMLButtonElement, go: () => void, afk: number | null, auto?: HTMLElement): () => void {
  const dim = mk('sf-dim');
  dim.setAttribute('aria-hidden', 'true');
  host.append(dim);
  let left = afk ?? 0;
  const paintAuto = (): void => { if (auto) auto.textContent = `Auto-continue in ${left}s`; };
  paintAuto();
  const reset = (): void => { if (afk !== null && left !== afk) { left = afk; paintAuto(); } };
  const onKey = (ev: KeyboardEvent): void => {
    reset();
    if (ev.repeat || btn.disabled || isField(ev.target) || modalUp()) return;
    const enter = ev.code === 'Enter' || ev.code === 'NumpadEnter';
    if (!enter && ev.code !== 'KeyN') return;
    if (enter && ev.target instanceof HTMLButtonElement && ev.target !== btn) return; // Enter on another focused button is its own
    ev.preventDefault();
    go();
  };
  btn.addEventListener('click', go);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', reset, true);
  const arm = window.setTimeout(() => { btn.disabled = false; }, ARM_MS);
  const tick = afk === null ? 0 : window.setInterval(() => {
    if (document.hidden) return; // a hidden tab's catch-up ends the break itself (the app disarms the hold)
    if (modalUp()) { reset(); return; } // N15: a pick card (or any dialog) over the break holds the countdown at full
    if (--left <= 0) go();
    else paintAuto();
  }, 1000);
  return () => {
    clearTimeout(arm); clearInterval(tick);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', reset, true);
    dim.remove();
  };
}

export type CampLink = 'climb' | 'hero' | 'atlas';
/** BREAK (order 127): the CAMP card over a calm battle (no foes): "Floor N", the stage, the away summary, a big FIGHT button (Enter or
 *  N) and links to prepare first. No countdown: it waits until pressed. Returns the teardown. */
export function showCamp(host: HTMLElement, o: { floor: number; stage: string; away: { gold: number; floors: number } | null;
  reduceMotion: boolean; fmt?: (n: number) => string; onFight: () => void; onGo: (to: CampLink) => void }): () => void {
  const f = o.fmt ?? gameFmt;
  const root = mk(`sky-fc sf-break sf-camp${o.reduceMotion ? ' sf-rm' : ''}`);
  root.dataset.testid = 'camp';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', `Camp: floor ${o.floor}`);
  const fire = mk('sf-fire');
  fire.setAttribute('aria-hidden', 'true');
  fire.append(mk('sf-fl sf-fl1'), mk('sf-fl sf-fl2'), mk('sf-fl sf-fl3'), mk('sf-logs'));
  const eyebrow = mk('sf-eyebrow', 'Camp');
  const title = mk('sf-title', `FLOOR ${o.floor}`);
  const stage = mk('sf-stage', o.stage);
  root.append(fire, eyebrow, title);
  if (o.stage) root.append(stage);
  if (o.away && (o.away.gold > 0 || o.away.floors > 0)) {
    const away = mk('sf-away');
    away.append('While you were away ', mk('sf-away-v', `+${f(o.away.gold)} gold`));
    if (o.away.floors > 0) away.append(' \u00b7 ', mk('sf-away-v', `+${o.away.floors} floor${o.away.floors === 1 ? '' : 's'}`));
    root.append(away);
  }
  const btn = startButton('camp-fight', 'FIGHT');
  const links = mk('sf-links');
  for (const [to, label] of [['climb', 'Upgrades'], ['hero', 'Hero'], ['atlas', 'Atlas']] as const) {
    const a = document.createElement('button');
    a.type = 'button';
    a.className = 'sf-link';
    a.dataset.testid = `camp-go-${to}`;
    a.textContent = label;
    a.addEventListener('click', () => o.onGo(to));
    links.append(a);
  }
  const hint = mk('sf-hint');
  const keys = mk('sf-keys');
  keys.innerHTML = '<kbd>Enter</kbd> to fight';
  hint.append(keys);
  root.append(btn, hint, links);
  let done = false;
  let unwire = (): void => undefined;
  const end = (): void => { if (done) return; done = true; unwire(); root.remove(); };
  unwire = startWiring(host, btn, () => { if (!done) { end(); o.onFight(); } }, null);
  host.append(root);
  return end;
}
