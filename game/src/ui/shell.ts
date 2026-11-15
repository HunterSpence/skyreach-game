/** Builds the whole DOM once; render() only patches what changed (a replaced button would swallow the tap in flight). */
import { engine } from '../core';
import type { GameEvent, GameState, GameView } from '../core/api';
import { chatAllowed, isStandalone } from '../app/platform';
import { mountChat } from './chat';
import { mountChatTicker } from './chat';
import { createAbilityInfo } from './abilities';
import { createClimb } from './climb';
import { h, replay, setShown, setText } from './dom';
import { createBattleArea, createStatusStrip, icon } from './hud';
import { createOverlays } from './overlays';
import { createPicker } from './picker';
import { createDevPanel } from './dev';
import { mountRanks, RANKS_TID } from './ranks';
import { createSafety } from './safety';
import { DRAGON, K } from '../core/balance';
import { createAtlasPanel, createHeroPanel, createMenu, createSummit } from './panels';
import { GROUP, SUBS, TABS, TID } from './testids';
import type { SubId, TabId } from './testids';
import type { Actions, ShellPorts, Ui, WelcomeInfo } from './types';
import { paintPortrait } from './roster/art';
import { createPickCard } from './pick';
import { showCamp, showFloorClear } from './floor-clear';
import { fmt } from './fmt';

const TAB_TEXT: Record<TabId, string> = { climb: 'Climb', atlas: 'Atlas', hero: 'Hero', social: 'Social', menu: 'Menu' };
const SUB_TEXT: Record<SubId, string> = {
  climb: 'Upgrades', summit: 'Summit', atlas: 'Atlas', hero: 'Hero', ranks: 'Ranks', chat: 'Chat', clan: 'Clan', arena: 'Arena', raid: 'Raid', menu: 'Menu',
};
/** Tab glyphs: plain 24x24 stroke paths (original). */
const TAB_ICON: Record<TabId, string> = {
  climb: 'M3.5 20 9.5 10l4 6 2.5-3.5 4.5 7.5z M12 2.5v5 M9.5 5 12 2.5 14.5 5',
  atlas: 'M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9z M19 3v3.5 M17.3 4.7h3.5',
  hero: 'M12 3.5l7 2.6v5.2c0 4.3-2.9 7.6-7 9.2-4.1-1.6-7-4.9-7-9.2V6.1z M12 8v7.5 M8.6 11.2h6.8',
  social: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3.5 19.5c.6-3 2.8-5 5.5-5s4.9 2 5.5 5 M15.5 5.2a3 3 0 0 1 0 5.6 M17 14.3c2 .5 3.3 2.3 3.6 5.2',
  menu: 'M4.5 7h15 M4.5 12h15 M4.5 17h15',
};
/** Battle Focus: remembered per device; the panels slide away over FOCUS_MS. */
const FOCUS_KEY = 'skyreach.focus';
/** Wide screens (a laptop, a phone turned sideways on a tablet): the fight fills the viewport and the tabs open a sheet over it. */
const DRAWER_MQ = '(min-aspect-ratio: 4/3) and (min-width: 900px)';
const FOCUS_MS = 260;
/** A drag this far down the dock (or up the ticker) toggles Battle Focus. */
const SWIPE_PX = 40;
/** The level a dragon stage starts at: growing into it earns a toast. */
const DRAGON_STAGE_START: Record<string, number> = { drake: K.dragonStageAt.drake, skyDragon: K.dragonStageAt.skyDragon };

export function buildShell(root: HTMLElement, a: Actions, pickerAllowed = true, ports: ShellPorts = {}): Ui {
  const info = createAbilityInfo();
  const battle = createBattleArea(a, () => ports.openSettings?.(), () => setFocus(!focused), info);
  const strip = createStatusStrip(a);
  const ov = createOverlays(a, root);
  const climb = createClimb(a, () => ov.el, () => ports.openRoster?.('allies'));
  const picker = createPicker(a);
  const pickCard = createPickCard((id, o) => ports.pick?.(id, o));
  const atlasPanel = createAtlasPanel(info, () => ports.openAtlas?.(), () => ports.atlasReroll?.());
  const heroPanel = createHeroPanel((sc) => ports.openRoster?.(sc));
  const summit = createSummit(a);
  const safety = createSafety(a);
  const menu = createMenu(a, () => ports.openSettings?.(), safety);
  const dev = a.dev ? createDevPanel(a, a.dev) : null;
  const onPlayer = (name: string): void => ports.challenge?.(name); // chat names and Ranks rows: Challenge opens the Arena composer
  const chat = mountChat({ enabled: chatAllowed, onPlayer });
  // N7: board rows come back classId null (the reporter sends no stats), so my own rows take my class here; others fall back to the Climber art
  const ranks = mountRanks({ enabled: chatAllowed, bestFloor: () => last?.s.bestFloor ?? 1, myClass: () => last?.s.climberClass ?? null, onPlayer, onGift: (g) => ports.onGift?.(g) });
  const holder = (t: SubId, kid?: HTMLElement) => h('section', { class: 'panel social', role: 'tabpanel', tid: TID.panel(t), id: `panel-${t}` }, h('h2', { class: 'ribbon' }, SUB_TEXT[t]), ...(kid ? [kid] : []));
  const loading = (t: SubId) => h('p', { class: 'explain', tid: `${t}-loading` }, chatAllowed ? 'Loading\u2026' : `${SUB_TEXT[t]} works on the shared Skyreach link.`);
  const panels: Record<SubId, HTMLElement> = {
    climb: climb.el, summit: summit.el, atlas: atlasPanel.el, hero: heroPanel.el, menu: menu.el,
    ranks: holder('ranks', ranks.el), chat: holder('chat', chat.el), clan: holder('clan'), arena: holder('arena', loading('arena')), raid: holder('raid', loading('raid')),
  };
  /** One leaderboard instance serves Ranks and Clan (its "My Clan" view): it moves to the panel that shows (two copies would
   *  double every clan id and the polling). */
  const seg = (tid: string): void => (ranks.el.querySelector(`[data-testid="${tid}"]`) as HTMLElement | null)?.click();
  const ranksIn = (x: 'ranks' | 'clan'): void => { if (ranks.el.parentElement !== panels[x]) panels[x].append(ranks.el); };
  /** Sub-panels that start polling when shown and stop when left (chat, ranks + clan, and the lazily mounted arena/raid). */
  const life: Partial<Record<SubId, { show?(): void; hide?(): void }>> = {
    chat,
    ranks: { show() { if (ranks.el.parentElement !== panels.ranks) { ranksIn('ranks'); seg(RANKS_TID.segPlayers); } ranks.show(); }, hide: ranks.hide },
    clan: { show() { ranksIn('clan'); seg(RANKS_TID.segMine); ranks.show(); }, hide: ranks.hide },
  };
  for (const t of TABS) if (SUBS[t].length > 1) for (const x of SUBS[t]) panels[x].classList.add('sub'); // the sub-tab bar is their header

  let tab: TabId = 'climb';
  let sub: SubId = 'climb';
  const lastSub: Record<TabId, SubId> = { climb: 'climb', atlas: 'atlas', hero: 'hero', social: 'ranks', menu: 'menu' };
  const badges = new Map<TabId | SubId, HTMLElement>();
  const counts: Partial<Record<SubId, number | boolean>> = {};
  const mkBadge = (t: TabId | SubId): HTMLElement => {
    const b = h('b', { class: 'tab-badge', tid: TID.tabBadge(t), 'aria-hidden': 'true' });
    b.hidden = true;
    badges.set(t, b);
    return b;
  };
  /** A count (99+) or a dot (true); 0 / false hides it. Only for things that can be claimed or read right now. */
  function setBadge(t: TabId | SubId, v: number | boolean): void {
    const b = badges.get(t);
    if (!b) return;
    const on = v !== false && v !== 0;
    const txt = typeof v === 'number' && on ? (v > 99 ? '99+' : String(v)) : '';
    if (on && (b.hidden || b.textContent !== txt) && typeof v === 'number') replay(b, 'bump');
    setShown(b, on);
    b.classList.toggle('dot', v === true);
    setText(b, txt);
  }
  const tabBtns = TABS.map((t) => h('button', { class: 'tab', type: 'button', role: 'tab', tid: TID.tab(t), 'aria-controls': `panel-${SUBS[t][0]}`, onClick: () => tabClick(t) },
    icon(TAB_ICON[t]), h('span', { class: 'tab-t' }, TAB_TEXT[t]), mkBadge(t)));
  // ----- sub-tab bars (Climb: Upgrades | Summit + the active allies; Social: Ranks | Chat | Clan | Arena | Raid) -----
  const subBtns = new Map<SubId, HTMLButtonElement>();
  const subBars = new Map<TabId, HTMLElement>();
  const allyChips = [0, 1].map((i) => h('button', { class: 'ally-chip', type: 'button', tid: TID.allyChip(i), 'aria-label': 'Allies', onClick: () => ports.openRoster?.('allies') }, h('span', { class: 'ico' })));
  const petChip = h('button', { class: 'ally-chip pet', type: 'button', tid: TID.petChip, 'aria-label': 'Pet', onClick: () => ports.openRoster?.('pets') }, h('span', { class: 'ico' }));
  const party = h('div', { class: 'party-chips', role: 'group', 'aria-label': 'Your allies' }, ...allyChips, petChip);
  party.hidden = true;
  for (const t of TABS) {
    if (SUBS[t].length < 2) continue;
    const btns = SUBS[t].map((x) => {
      const b = h('button', { class: 'subtab', type: 'button', role: 'tab', tid: TID.subTab(x), 'aria-controls': `panel-${x}`, onClick: () => go(x) },
        h('span', {}, SUB_TEXT[x]), ...(GROUP[x] === x ? [] : [mkBadge(x)])); // the group's own panel: its badge is the main tab's
      subBtns.set(x, b);
      return b;
    });
    subBars.set(t, h('nav', { class: `subtabs sub-${t}`, role: 'tablist', 'aria-label': TAB_TEXT[t] }, ...btns, ...(t === 'climb' ? [party] : [])));
  }
  chat.onUnread((n) => { counts.chat = n; setBadge('chat', n); socialBadge(); });
  function socialBadge(): void {
    let n = 0, dot = false;
    for (const x of SUBS.social) { const v = counts[x]; if (typeof v === 'number') n += v; else if (v) dot = true; }
    setBadge('social', n || dot);
  }

  /** Show a panel: its main tab, then the sub-tab. Leaving a sub stops its polling; showing one starts it. */
  function go(x: SubId): void {
    const t = GROUP[x];
    const prevSub = sub;
    const prev = tab;
    tab = t;
    sub = x;
    lastSub[t] = x;
    TABS.forEach((y, i) => {
      tabBtns[i].setAttribute('aria-selected', String(y === t));
      tabBtns[i].tabIndex = y === t ? 0 : -1;
    });
    for (const [y, b] of subBtns) { b.setAttribute('aria-selected', String(y === x)); b.tabIndex = y === x ? 0 : -1; }
    for (const [y, bar] of subBars) setShown(bar, y === t);
    for (const y of Object.keys(panels) as SubId[]) setShown(panels[y], y === x);
    root.dataset.tab = t; // the buy-amount switch shows on Climb only
    root.dataset.sub = x;
    ports.onGo?.(x);
    if (prevSub !== x) {
      const p = panels[x];
      stagger(p);
      p.classList.remove('slide-l', 'slide-r'); // it was display:none until now, so the slide starts fresh
      p.classList.add(TABS.indexOf(t) > TABS.indexOf(prev) || (t === prev && SUBS[t].indexOf(x) > SUBS[t].indexOf(prevSub)) ? 'slide-l' : 'slide-r');
      life[prevSub]?.hide?.();
      life[x]?.show?.();
    }
    last && render(last.v, last.s);
  }
  /** A main tab: its last sub-tab, or the first one when it is already showing (tap Climb again: back to the upgrades). */
  const select = (t: TabId): void => go(t === tab ? SUBS[t][0] : lastSub[t]);
  // ----- Drawer layout (html[data-layout="drawer"]): a tab opens its panel as a sheet over the fight; the same tab, Esc or a tap
  // outside closes it. Phones keep the docked layout. -----
  const html = document.documentElement;
  let drawerOpen = false;
  function setDrawer(on: boolean): void {
    drawerOpen = on;
    root.classList.toggle('drawer-open', on);
  }
  function tabClick(t: TabId): void {
    if (html.dataset.layout === 'drawer') {
      if (drawerOpen && t === tab) { setDrawer(false); return; }
      if (!drawerOpen) { setDrawer(true); go(lastSub[t]); return; }
      setDrawer(true);
    }
    select(t);
  }
  const wide = matchMedia(DRAWER_MQ);
  /** Desktop scale (Hunter 11-14: "way too small on full screen"): HUD type and spacing grow with the window height (x1..x1.6 from
   *  700 px tall), ability buttons are 60-76 px and the Guard 1.35x that. Numbers, because CSS zoom takes a number. */
  const desktopScale = (): void => {
    const hgt = innerHeight, ab = Math.min(76, Math.max(60, Math.round(hgt * 0.066)));
    html.style.setProperty('--dk', Math.min(1.6, Math.max(1, hgt / 700)).toFixed(3));
    html.style.setProperty('--ab', `${ab}px`);
    html.style.setProperty('--abk', (ab / 44).toFixed(3));
    html.style.setProperty('--gk', ((ab * 1.35) / 60).toFixed(3));
  };
  const applyLayout = (): void => {
    if (wide.matches) { html.dataset.layout = 'drawer'; desktopScale(); }
    else { delete html.dataset.layout; setDrawer(false); }
    nudgeResize(0);
  };
  wide.addEventListener('change', applyLayout);
  addEventListener('resize', () => { if (wide.matches) desktopScale(); });
  applyLayout();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawerOpen) setDrawer(false); });
  root.addEventListener('pointerdown', (e) => { // a tap on the fight closes the sheet (and is not a strike)
    if (!drawerOpen || (e.target as Element).closest('.bottom, .hud, .overlays, .hud-top')) return;
    setDrawer(false);
    e.stopPropagation();
    e.preventDefault();
  }, true);

  for (const p of Object.values(panels)) p.addEventListener('animationend', (e) => { if (e.target === p) p.classList.remove('slide-l', 'slide-r'); });
  const bottom = h('section', { class: 'bottom', tid: TID.bottomPanel },
    ...subBars.values(), ...Object.values(panels), h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Sections' }, ...tabBtns));

  // ----- Battle Focus: the dock, the panel and the tabs slide down out of view; the fight fills the screen; the chat ticker stays -----
  const ticker = mountChatTicker({ enabled: chatAllowed });
  const tickerSlot = h('div', { class: 'ticker-slot', tid: TID.tickerSlot }, ticker.el);
  let focused = false;
  let spanTimer = 0;
  function setFocus(on: boolean, animate = true): void {
    if (on === focused) return;
    focused = on;
    clearTimeout(spanTimer);
    root.classList.toggle('focus', on);
    if (on) {
      root.classList.add('focus-span'); // the battle spans every row at once: the panels slide off a full-size fight
      document.documentElement.dataset.focus = '1';
      ticker.show();
    } else {
      delete document.documentElement.dataset.focus;
      ticker.hide();
      // the fight keeps its full size until the panels have slid back over it
      if (!animate || document.documentElement.classList.contains('reduce-motion')) root.classList.remove('focus-span');
      else spanTimer = window.setTimeout(() => root.classList.remove('focus-span'), FOCUS_MS);
    }
    battle.setFocus(on);
    nudgeResize(on ? 0 : animate ? FOCUS_MS + 20 : 0);
    try { localStorage.setItem(FOCUS_KEY, on ? '1' : '0'); } catch { /* private mode: the choice lasts this visit */ }
  }
  /** Cards and rows of a panel coming into view land one after another (30-60 ms apart): transform and opacity only. */
  function stagger(p: HTMLElement): void {
    const items = Array.from(p.querySelectorAll<HTMLElement>('.row, .card')).slice(0, 12);
    items.forEach((it, i) => it.style.setProperty('--d', `${Math.round(i * 30 + Math.random() * 30)}ms`));
    p.classList.remove('enter');
    p.classList.add('enter');
    window.setTimeout(() => p.classList.remove('enter'), 900);
  }
  /** The battle's Phaser scale manager re-reads its parent on a window resize; the grid change alone can leave its display size stale. */
  function nudgeResize(ms: number): void {
    window.setTimeout(() => requestAnimationFrame(() => dispatchEvent(new Event('resize'))), ms);
  }
  /** A vertical swipe on `el`: down (+1) or up (-1) by SWIPE_PX, mostly vertical. */
  function onSwipe(el: HTMLElement, dir: 1 | -1, run: () => void): void {
    let y0 = NaN, x0 = 0, id = -1;
    el.addEventListener('pointerdown', (e) => { y0 = e.clientY; x0 = e.clientX; id = e.pointerId; });
    el.addEventListener('pointerup', (e) => {
      if (e.pointerId !== id || !Number.isFinite(y0)) return;
      const dy = (e.clientY - y0) * dir, dx = Math.abs(e.clientX - x0);
      y0 = NaN;
      if (dy > SWIPE_PX && dy > dx * 1.5) run();
    });
    el.addEventListener('pointercancel', () => { y0 = NaN; });
  }
  onSwipe(strip.el, 1, () => setFocus(true));
  onSwipe(tickerSlot, -1, () => setFocus(false));

  root.append(battle.el, strip.el, bottom, tickerSlot, ov.el);
  // Hunter 84: the CLEARED moment over the battle (slice-title: the tally counts up; ~1.1 s, a boss 1.6 s; never over the Guard)
  // BREAK (order 109): an Infinity hold = the break card; it closes itself when the engine leaves the break (catch-up, Auto-continue)
  let endBreak: (() => void) | null = null;
  function floorClear(e: Extract<GameEvent, { t: 'floorClear' }>, holdS: number): void {
    const brk = holdS === Infinity;
    const end = showFloorClear(battle.el, e, { reduceMotion: html.classList.contains('reduce-motion'),
      ms: e.label === 'BOSS' ? undefined : Math.max(400, holdS * 1000), brk: brk ? { onNext: () => a.nextFloor() } : undefined });
    endBreak = brk ? end : null;
  }
  // BREAK (order 127): the CAMP card while the engine camps (boot, until FIGHT); the boot's Welcome back fills its away line
  let endCamp: (() => void) | null = null;
  let campAway: { gold: number; floors: number } | null = null;
  ov.el.append(...info.els, picker.el, pickCard.el);
  if (dev) ov.el.append(dev.open, dev.sheet);
  ov.el.append(...safety.els); // last: above every other sheet
  let last: { v: GameView; s: Readonly<GameState> } | null = null;
  const standalone = isStandalone();

  function render(v: GameView, s: Readonly<GameState>): void {
    last = { v, s };
    if (endBreak && v.clearHold !== Infinity) { endBreak(); endBreak = null; }
    if (v.camp && !endCamp) {
      endCamp = showCamp(battle.el, { floor: v.floor, stage: v.stage?.name ?? '', away: campAway, reduceMotion: html.classList.contains('reduce-motion'),
        fmt, onFight: () => a.nextFloor(), onGo: (to) => go(to) });
    } else if (!v.camp && endCamp) { endCamp(); endCamp = null; }
    const rootStyle = root.style;
    rootStyle.setProperty('--band', String(v.bandIndex));
    root.dataset.band = String(Math.min(v.bandIndex, 5));
    if (v.bandIndex > 5) rootStyle.setProperty('--hue-shift', String(((v.bandIndex - 5) * 47) % 360));
    battle.update(v);
    battle.hud.sky(s.sky?.phase ? v.sky : null); // neutral until the host clock answers (engine.setSky): no phase shown before then
    info.update(v);
    strip.update(v, s);
    ov.updateSheet(v);
    picker.update(v, pickerAllowed && !ov.welcomeOpen());
    // D11: a choice card offers itself only at a calm moment (camp, the floor-clear break, the Hero tab), never mid-fight; the Hero dot waits
    const calm = v.camp || v.clearHold > 0 || tab === 'hero';
    pickCard.update(v, calm && !ov.welcomeOpen() && !picker.open());
    // N1/N3: a choice is resolved first: the camp (and its FIGHT) or the break card steps aside while one is on screen
    battle.el.classList.toggle('sf-held', picker.open() || pickCard.isOpen() || ov.welcomeOpen());
    heroPanel.setPick(pickCard.pending() ? pickCard.label() : null, pickCard.open);
    climb.update(v, s);
    summit.update(v);
    atlasPanel.update(v, tab === 'atlas');
    menu.update(v, s, standalone, tab === 'menu');
    const sReady = summit.ready(v);
    setBadge('summit', sReady);
    setBadge('climb', sReady && sub !== 'summit');
    setBadge('atlas', !!v.atlas?.canPick);
    const pts = (v as { hero?: { points: number } }).hero?.points ?? 0;
    setBadge('hero', pickCard.pending() ? true : pts > 0 ? pts : false); // a waiting choice card, else unspent hero points
    renderParty(v);
  }
  // The two active allies and the pet (v0.2 roster, INT-CORE's view; hidden until the view carries them).
  let partyKey = '';
  function renderParty(v: GameView): void {
    const r = v as { allies?: { id: string; name: string; sprite: string }[]; pet?: { id: string; name: string; sprite: string; tier?: number } | null };
    const egg = r.pet ? null : v.petEgg ?? null; // D23: the egg waiting to hatch shows on the pet chip
    const key = r.allies ? `${r.allies.map((x) => x.sprite).join()}|${r.pet?.sprite ?? ''}|${r.pet?.name ?? ''}|${egg ? `${egg.id}${egg.hatch}${egg.name}` : ''}` : '';
    if (key === partyKey) return;
    partyKey = key;
    setShown(party, !!r.allies);
    if (!r.allies) return;
    const fill = (b: HTMLElement, it: { name: string; sprite: string; id?: string; egg?: boolean } | null | undefined, what: string): void => {
      setShown(b, !!it);
      if (!it) return;
      b.setAttribute('aria-label', `${what}: ${it.name}`);
      b.title = it.name;
      const id = (it as { id?: string }).id ?? '';
      // a pet's art is numbered by growth tier from 0 (the view's tier counts from 1); paintPortrait picks the face (portrait, sprite crop, glyph)
      paintPortrait(b.firstElementChild as HTMLElement, what === 'Pet' ? 'pet' : 'ally', id, { tier: ((it as { tier?: number }).tier ?? 1) - 1, egg: (it as { egg?: boolean }).egg });
    };
    allyChips.forEach((b, i) => fill(b, r.allies![i], 'Ally'));
    fill(petChip, r.pet ?? (egg ? { id: egg.id, name: `${egg.name} (egg, hatches after ${egg.hatch} more battle${egg.hatch === 1 ? '' : 's'})`, sprite: '', egg: true } : null), 'Pet');
    petChip.classList.toggle('egg', !!egg);
  }

  function events(ev: readonly GameEvent[], v: GameView): void {
    for (const e of ev) {
      if (e.t === 'buy') climb.bought(e.unit, e.levels, e.milestone, (e as { auto?: boolean }).auto === true); // `auto`: additive (core v0.2)
      else if (e.t === 'unlock') {
        if (e.what === 'crew') ov.toast(`${v.units.find((u) => u.id === e.id)?.name ?? 'A new ally'} is ready to hire`);
        else if (e.what === 'ability') {
          const id = e.id as keyof GameView['abilities'], name = v.abilities[id]?.name ?? 'An ability';
          // after this batch renders (the button may only appear in it): the hint says it where the button is, else a toast
          queueMicrotask(() => { if (!battle.hint(id, name)) ov.toast(`${name} unlocked`); });
        }
        else ov.toast('Reforge unlocked');
      } else if (e.t === 'milestone') ov.toast(`Floor ${e.floor} reached: +${e.embers} Embers`);
      else if (e.t === 'floorClear') floorClear(e, (v as { clearHold?: number }).clearHold ?? 1.1);
      else if (e.t === 'spend' && e.gold > 0) strip.floatGold(`-${fmt(e.gold)}`, 'spend');
      else if (e.t === 'gold' && e.src === 'bounty') strip.floatGold(`+${fmt(e.amount)} bounty`, 'bounty');
      else if (e.t === 'guardianFail') {
        const best = v.bestBuy ? v.units.find((u) => u.id === v.bestBuy) : undefined;
        const pct = best ? climb.gainPct(best.id) : null;
        ov.defeat(`The Guardian of floor ${e.floor} held`, `Back to floor ${e.floor - 1} · +${engine.formatNumber(e.embers)} Embers`,
          best ? { label: `Upgrade ${best.name.split(' ')[0]}${pct ? ` (+${pct}%)` : ''}`, run: () => { go('climb'); climb.focusRow(best.id); } } : null,
          v.atlas?.canPick ? { label: 'Sky Atlas', run: () => ports.openAtlas?.() } : { label: 'Gear', run: () => go('hero') });
      }
      else if (e.t === 'reforge') { ov.rush('Reforged!', `+${engine.formatNumber(e.sparksGained)} Sparks`); ov.toast(`Reforged: +${engine.formatNumber(e.sparksGained)} Sparks`); }
      else if (e.t === 'dragon') {
        if (e.what === 'egg') ov.toast(DRAGON.found, 4000);
        else if (e.what === 'hatch') { ov.toast(DRAGON.hatched(DRAGON.name), 4500); battle.hatch(); }
        else if (e.level === DRAGON_STAGE_START[e.stage]) ov.toast(DRAGON.grew(DRAGON.name, DRAGON.stages[e.stage]), 3500);
      }
    }
  }

  go('climb');
  chat.hide(); // the Chat tab starts hidden: slow polling keeps its unread badge fresh
  ranks.hide();
  ticker.hide();
  try { if (localStorage.getItem(FOCUS_KEY) === '1') setFocus(true, false); } catch { /* no storage: start unfocused */ }
  return {
    stage: battle.stage,
    render,
    events,
    welcome: (i: WelcomeInfo) => { // an open camp card is rebuilt on the next render with the away line and the new floor
      campAway = { gold: i.off.gold, floors: i.off.floorsGained };
      if (endCamp) { endCamp(); endCamp = null; }
      ov.showWelcome(i);
    },
    welcomeOpen: ov.welcomeOpen,
    pickerOpen: () => picker.open() || pickCard.isOpen(), // live time waits while a choice is on screen
    toast: ov.toast,
    perfLine: ov.perfLine,
    fps: battle.fps,
    notice: safety.notice,
    compare: safety.compare,
    passive: safety.passive,
    openBackups: safety.openBackups,
    go,
    tab: () => sub,
    cycleTab(dir) { const i = TABS.indexOf(tab); tabClick(TABS[(i + dir + TABS.length) % TABS.length]); },
    toggleFocus: () => setFocus(!focused),
    closeDrawer: () => { if (!drawerOpen) return false; setDrawer(false); return true; },
    mount(x, el, l) {
      const p = panels[x];
      p.querySelector(`[data-testid="${x}-loading"]`)?.remove();
      p.append(el);
      if (l) { life[x] = l; if (sub === x) l.show?.(); }
    },
    badge(x, v) {
      setBadge(x, v);
      if (x in GROUP) { counts[x as SubId] = v; if (GROUP[x as SubId] === 'social') socialBadge(); }
    },
    heroSlot: heroPanel.gearSlot,
    hud: battle.hud,
    fpsSlot: battle.fpsSlot,
    explain: (el, c) => info.explain(el, c),
    view: () => last?.v ?? null,
  };
}
