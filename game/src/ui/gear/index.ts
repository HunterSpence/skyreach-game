/**
 * Gear + live-ops UI entry (v0.2 slice-gearui). Wave 2 wiring:
 *   const ui = gearUi(host);                                   // host: GearUiHost (host.ts), one per game
 *   const { buttons, chip } = buildLiveOpsCluster(host);       // top-right: Gems · Trophies · Calendar, then the Skyhearts chip
 *   for (const b of buttons) hudCluster.add(b.el, b.order);    // the buttons carry their own badges
 *   ui.mountHero(heroTabPanel);                                // the Hero tab (paper-doll + hub row)
 *   ui.events(res.events) after feed()/refresh() outside run() // "Delivered" toasts, badge pops
 *   ui.maybeAutoCalendar() at boot and on resume               // once per day, never in a Guardian fight
 * Forge, Trophies, Summons (+ the reveal) and Caches/Trader are code-split with import().
 */
import { h, setText } from '../dom';
import * as D from '../../core/gear-data';
import type { Currency, GearEvent } from '../../core/gear-data';
import { claimableCount } from '../../core/achievements';
import { loginView, refresh } from '../../core/daily';
import { icon } from './art';
import { press, type UiCtx } from './common';
import { countTo, replay } from './fx';
import { fmtNum } from './format';
import { codexNew, openGems } from './gems';
import { heroView } from './hero';
import type { GearScreen, GearUiHost } from './host';
import { openCalendar } from './calendar';
import { openEnchant } from './enchant';
import { openHub, openSkyhearts } from './hub';
import { openInventory } from './inventory';
import { openItem } from './item-card';
import { openQuests } from './quests';
import { Layer, type Sheet } from './sheet';
import './gear.css'; // the screens' styles ship with the gear chunk (before INT-UI only the harness imported them: the app's cluster and sheets were unstyled)

export type { GearScreen, GearSfx, GearUiHost, ArtRef } from './host';

type Screen = (c: UiCtx, s: Sheet, arg?: string | number) => void;
const SCREENS: Record<GearScreen, { title: string; card?: boolean; tall?: boolean; load: () => Promise<Screen> | Screen }> = {
  hero: { title: 'Hero', load: () => (c, s) => { const v = heroView(c, s.body); s.update = v.update; } },
  inventory: { title: 'Inventory', tall: true, load: () => openInventory as Screen },
  item: { title: 'Item', load: () => ((c, s, a) => openItem(c, s, Number(a))) as Screen },
  enchant: { title: 'Enchant', load: () => ((c, s, a) => openEnchant(c, s, String(a))) as Screen },
  gems: { title: 'Gems', load: () => ((c, s, a) => openGems(c, s, a as string | undefined)) as Screen },
  quests: { title: 'Quests', load: () => ((c, s, a) => openQuests(c, s, a as string | undefined)) as Screen },
  calendar: { title: 'Login calendar', card: true, load: () => ((c, s) => openCalendar(c, s)) as Screen },
  skyhearts: { title: 'Skyhearts', card: true, load: () => ((c, s) => openSkyhearts(c, s)) as Screen },
  hub: { title: 'Live', load: () => ((c, s) => openHub(c, s)) as Screen },
  forge: { title: 'Forge', load: async () => { const m = await import('./forge'); return ((c, s, a) => m.openForge(c, s, a as string | undefined)) as Screen; } },
  trophies: { title: 'Trophies', tall: true, load: async () => { const m = await import('./trophies'); return ((c, s) => m.openTrophies(c, s)) as Screen; } },
  summon: { title: 'Summon', load: async () => { const m = await import('./summon'); return ((c, s, a) => m.openSummon(c, s, a as string | undefined)) as Screen; } },
  caches: { title: 'Sky Caches', load: async () => { const m = await import('./caches'); return ((c, s) => m.openCachesScreen(c, s)) as Screen; } },
  trader: { title: 'Weekly trader', load: async () => { const m = await import('./caches'); return ((c, s) => m.openTrader(c, s)) as Screen; } },
};

export interface LiveOpsCluster { buttons: { el: HTMLElement; order: number }[]; chip: HTMLElement }
export interface GearUi {
  /** Opens a screen as a sheet over everything (resolves once it is on screen). */
  open(screen: GearScreen, arg?: string | number): Promise<void>;
  close(): void;
  closeAll(): void;
  /** Re-reads the state into every open screen, the Hero panel and the cluster badges. */
  refresh(): void;
  /** Things that happened outside run() (feed / refresh results): "Delivered" toasts, badge pops. */
  events(ev: readonly GearEvent[]): void;
  /** The Hero tab: the paper-doll inside a panel the shell owns. */
  mountHero(parent: HTMLElement): { destroy(): void };
  /** Opens the login calendar once per local day when today's reward waits (never during a Guardian fight). */
  maybeAutoCalendar(): boolean;
  readonly cluster: LiveOpsCluster;
  readonly layer: Layer;
}

const uis = new WeakMap<GearUiHost, GearUi>();
/** The one UI per host (the cluster and the screens share it). */
export function gearUi(host: GearUiHost): GearUi {
  let ui = uis.get(host);
  if (!ui) { ui = createGearUi(host); uis.set(host, ui); }
  return ui;
}
/** The top-right buttons (Gems, Trophies, Calendar, in that order) and the Skyhearts chip, for hudCluster at merge. */
export const buildLiveOpsCluster = (host: GearUiHost): LiveOpsCluster => gearUi(host).cluster;

const AUTO_KEY = 'skyreach.gx.calAuto';

/** The rarity tokens as CSS custom properties (one home: RARITY in gear-data.ts). */
export function rarityTokens(el: HTMLElement = document.documentElement): void {
  D.RARITY.forEach((r, i) => {
    el.style.setProperty(`--r${i}`, r.color);
    el.style.setProperty(`--r${i}-dark`, r.dark);
    el.style.setProperty(`--r${i}-glow`, r.glow);
  });
  el.style.setProperty('--r5-edge', D.RARITY[5].edge ?? '#ffe9a8');
}

export function createGearUi(host: GearUiHost): GearUi {
  rarityTokens();
  const layer = new Layer(host);
  const heroes = new Set<{ update(): void }>();
  let inAct = false;
  let ui!: GearUi;
  const c: UiCtx = {
    host, layer,
    open: (s, a) => ui.open(s, a),
    act(fn, sfx = 'tap') {
      inAct = true;
      let res;
      try { res = host.run(fn); } finally { inAct = false; }
      if (!res.ok) { host.sfx('error'); if (res.error) layer.toast(res.error, { tid: 'gx-toast-error' }); }
      else if (sfx) host.sfx(sfx);
      ui.refresh();
      return res;
    },
    refresh: () => ui.refresh(),
    target(cur) {
      if (cur === 'skyhearts' && cluster.chip.isConnected) return cluster.chip.querySelector('.gx-ico');
      if (cur === 'gem') return cluster.buttons[0].el.isConnected ? cluster.buttons[0].el : null;
      const top = layer.top();
      return (top?.aside.querySelector(`[data-cur="${cur as Currency}"] .gx-ico`) as HTMLElement | null) ?? null;
    },
  };
  // ---- the top-right cluster ----
  const hcBtn = (id: string, ic: string, label: string, screen: GearScreen) => {
    const b = h('button', { class: 'gx-hc', tid: `gx-hc-${id}`, 'aria-label': label, title: label }, icon(host, ic), h('b', { class: 'gx-hcbadge', tid: `gx-hc-${id}-badge` }));
    press(host, b, () => void ui.open(screen));
    return b;
  };
  const gemsBtn = hcBtn('gems', 'hud-gempouch', 'Gems', 'gems');
  const trophyBtn = hcBtn('trophies', 'hud-trophy', 'Trophies', 'trophies');
  const calBtn = hcBtn('calendar', 'hud-calendar', 'Login calendar', 'calendar');
  const chipN = h('b', { class: 'gx-chipn', tid: 'gx-hc-skyhearts-n' });
  const chip = h('button', { class: 'gx-hcchip', tid: 'gx-hc-skyhearts', 'aria-label': 'Skyhearts', title: 'Skyhearts: rare currency' }, icon(host, 'cur-skyhearts'), chipN,
    h('span', { class: 'gx-chiplbl', 'aria-hidden': 'true' }, 'Skyhearts')); // the word shows on desktop (gear.css): never read as lives
  chip.style.order = '40';
  press(host, chip, () => void ui.open('skyhearts'));
  const cluster: LiveOpsCluster = { buttons: [{ el: gemsBtn, order: 10 }, { el: trophyBtn, order: 20 }, { el: calBtn, order: 30 }], chip };
  const badge = (b: HTMLElement, v: number | boolean) => {
    const d = b.querySelector('.gx-hcbadge') as HTMLElement;
    const txt = v === true ? '' : typeof v === 'number' && v > 0 ? (v > 9 ? '9+' : String(v)) : '';
    const on = v === true || (typeof v === 'number' && v > 0);
    const sig = `${on}${txt}`;
    if (d.dataset.sig === sig) return;
    const grew = on && (d.dataset.sig === undefined || d.dataset.sig.startsWith('false') || Number(txt) > Number(d.textContent || 0));
    d.dataset.sig = sig;
    d.hidden = !on;
    d.classList.toggle('dot', v === true);
    setText(d, txt);
    if (grew) replay(d, 'gx-badgepop');
  };
  const updateCluster = () => {
    const g = host.gear();
    badge(calBtn, g.daily.day >= 0 && g.login.lastDay < g.daily.day); // = loginView(g).canClaim, without building the 28 cells
    badge(trophyBtn, claimableCount(g));
    badge(gemsBtn, codexNew(g.codex));
    countTo(chipN, g.wallet.skyhearts, fmtNum, host, 600);
  };

  ui = {
    layer,
    cluster,
    async open(screen, arg) {
      sync();
      const def = SCREENS[screen];
      const fn = await def.load();
      const s = layer.open({ id: screen, title: def.title, card: def.card, cls: def.tall ? 'gx-tall' : '' });
      fn(c, s, arg);
    },
    close: () => layer.top()?.close(),
    closeAll: () => layer.closeAll(),
    refresh() {
      layer.updateAll();
      for (const v of heroes) v.update();
      updateCluster();
    },
    events(ev) {
      const delivered = ev.filter((e) => e.t === 'quest' && e.what === 'auto').length;
      if (delivered) layer.toast('Delivered', { icon: 'quests', lines: [`${delivered} finished quest${delivered === 1 ? '' : 's'} from yesterday`, 'Rewards added to your wallet'], tid: 'gx-toast-delivered' });
      ui.refresh();
    },
    mountHero(parent) {
      const wrap = h('div', { class: 'gx-heropanel', tid: 'gx-hero-panel' });
      parent.append(wrap);
      const v = heroView(c, wrap);
      heroes.add(v);
      return { destroy: () => { heroes.delete(v); wrap.remove(); } };
    },
    maybeAutoCalendar() {
      sync();
      const g = host.gear();
      if (!loginView(g).canClaim || host.inFight?.()) return false;
      let last = -1;
      try { last = Number(localStorage.getItem(AUTO_KEY) ?? -1); } catch { /* storage blocked: open once per session */ }
      if (last === g.daily.day || layer.sheets().some((s) => s.el.dataset.testid === 'gx-sheet-calendar')) return false;
      try { localStorage.setItem(AUTO_KEY, String(g.daily.day)); } catch { /* fine */ }
      void ui.open('calendar');
      return true;
    },
  };
  // Order 120: nothing turned the live-ops day over outside a claim, so daily.day stayed -1 (the calendar drew 28 checks, no Claim,
  // no quests). Saved only when a day or week turns; deferred once so the boot turnover reaches the app's emit -> ui.events toasts.
  function sync(): void {
    host.run((g, ctx, rng) => { const r = refresh(g, host.now(), ctx, rng); return r.events.length ? r : { ok: false, events: [] }; });
  }
  setTimeout(sync, 0);
  setInterval(sync, 60_000);
  // play can notify on every tap: coalesce to one refresh per 150 ms (badges and open sheets need no more)
  let pending = 0;
  host.subscribe(() => { if (!inAct && !pending) pending = window.setTimeout(() => { pending = 0; ui.refresh(); }, 150); });
  updateCluster();
  return ui;
}
