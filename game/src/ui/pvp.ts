/**
 * The Arena (Sky Duels): Players · Challenges · History · Trial, the challenge composer (mode + wager), the incoming toast, and the
 * duel launcher (battle/duel-scene.ts, code-split). Design: docs/design/2026-11-14-sky-duels.md.
 * Contract: `mountArena(opts)` builds the panel once; `show`/`hide` follow the Arena section; `challenge(name)` is what chat / Ranks'
 * onPlayer calls (it opens the composer even while the Arena is hidden). opts.onBadge(n) gets incoming challenges + unread results.
 */
import './pvp.css';
import { h, setText } from './dom';
import { engine } from '../core';
import { CLASS_TINT, type AssetManifest, type ClassSpriteId } from '../core/assets';
import { fetchManifest } from '../app/assets';
import {
  ArenaClient, GLORY, Ledger, PVP_TID, call, elo, stakeOptions, stakeText,
  type ChallengeView, type DuelStats, type DuelView, type HistoryEntry, type PlayerCard, type PvpDeps, type Settlement, type Stake, type StakeOption, type Stakes,
  type SyncView, type TrialGhost, type TrialView,
} from '../app/pvp-client';
import type { DuelEnd, DuelHandle } from '../battle/duel-scene';
import { getSocial } from '../app/social-client';
import { PVP_SEASON_TIERS, tierOfRating } from '../core/achievements';
import { lineupEl, namePlate, paintName, portraitEl, setFrame, setPvpRecord, titleEl, frameFor } from './identity';

export interface ArenaOpts {
  /** The host's /__pvp endpoints are reachable in this build (false on vite preview / dev: a clear note, no requests). */
  enabled: boolean;
  /** My duel snapshot (class, crew, abilities, power = tap damage x 5 + crew DPS, best floor). */
  me: () => DuelStats;
  /** What the save holds of each stakeable thing. */
  stakes: () => Stakes;
  /** Incoming challenges + unread duel results, whenever it changes. */
  onBadge(n: number): void;
  /** Apply a settlement to the save and persist it. Called once per settlement id; return false to have it retried later. */
  applySettlement(s: Settlement): boolean | void;
  /** The asset manifest (crew / class sprites for the duel scene); default: fetched. */
  manifest?: Promise<AssetManifest>;
  /** Number formatting (default: the engine's). */
  fmt?: (n: number) => string;
  /** Where the applied-settlement ids live (the app keeps them in the save); default: localStorage. */
  ledger?: { load(): string[]; save(ids: string[]): void };
  /** The player's sound settings, so duels respect mute and the SFX volume (GameState.settings). Default: SFX on. */
  audio?: () => { music: number; sfx: number; muted: boolean };
  /** Test seam. */
  deps?: Partial<PvpDeps>;
}
export interface ArenaHandle {
  el: HTMLElement;
  show(): void;
  hide(): void;
  /** Open the composer against this display name (from chat or Ranks). */
  challenge(displayName: string): void;
  /** Same as opts.onBadge, for a shell that wires badges after mounting. */
  onBadge(cb: (n: number) => void): void;
}

type Tab = 'players' | 'challenges' | 'history' | 'trial';
const TABS: { id: Tab; label: string }[] = [{ id: 'players', label: 'Players' }, { id: 'challenges', label: 'Challenges' }, { id: 'history', label: 'History' }, { id: 'trial', label: 'Trial' }];
const CLASS_NAME: Record<string, string> = { breaker: 'Breaker', captain: 'Captain', seeker: 'Seeker', stormcaller: 'Stormcaller' };
const LEDGER_KEY = 'skyreach.pvp.ledger';
const tint = (c: string | null) => (c ? CLASS_TINT[`climber-${c}` as ClassSpriteId] ?? '#9fb0d6' : '#9fb0d6');
const ERR: Record<string, string> = {
  unpaid: 'Settle your last wager first (it applies on its own in a moment).', stake_cap: 'That wager is more than one of you can cover.', stake_gone: 'One of you no longer holds that stake.',
  too_many: 'You have 5 challenges out already.', cooldown: 'They just declined. Try again in a minute.', slow: 'One moment…', exists: 'There is already a challenge between you two.',
  no_ghost_wagers: 'They only allow glory duels against their ghost.', online: 'They are online now: send a live challenge.', in_duel: 'One of you is already in a duel.',
  not_found: 'That climber has not entered the Arena yet.', no_snapshot: 'Your climber is still syncing. Try again in a moment.', offline: 'No connection to the host.', no_ghost: 'They have no ghost yet.',
};
const errText = (e: string) => ERR[e] ?? 'That did not work. Try again.';

/** An original class mark: wedge (Breaker), pennant (Captain), arrow (Seeker), bolt (Stormcaller). */
function classMark(classId: string | null, size = 28): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', String(size)); svg.setAttribute('height', String(size)); svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('pvp-mark');
  const c = tint(classId);
  const d = { breaker: 'M5 18 L12 4 L19 18 L12 14 Z', captain: 'M7 3 V21 M7 4 L19 8 L7 12', seeker: 'M4 20 L18 6 M12 6 H18 V12 M4 20 L8 19 L5 16 Z', stormcaller: 'M13 2 L6 13 H11 L9 22 L18 9 H13 Z' }[classId ?? ''] ?? 'M12 4 A8 8 0 1 0 12.01 4';
  svg.innerHTML = `<circle cx="12" cy="12" r="11" fill="${c}" fill-opacity="0.18" stroke="${c}" stroke-opacity="0.7"/><path d="${d}" fill="${classId === 'captain' ? 'none' : c}" stroke="${c}" stroke-width="${classId === 'captain' || classId === 'seeker' ? 2 : 1}" stroke-linejoin="round" stroke-linecap="round"/>`;
  return svg;
}
/** A small stake glyph (coin, key, sparkle, gem) in the stake's colour. */
function stakeGlyph(s: Stake): HTMLElement {
  const col = { glory: '#cfe0ff', gold: '#ffd166', keys: '#9fe6ff', glimmer: '#e0b6ff', gem: { ruby: '#ff5a7a', sapphire: '#5a8bff', topaz: '#ffb84a', emerald: '#3fe08f', amethyst: '#b07cff', diamond: '#e8f6ff' }[s.gem ?? 'ruby'] }[s.kind] as string;
  const path = { glory: 'M12 3 L14.6 9 L21 9.5 L16 13.6 L17.6 20 L12 16.4 L6.4 20 L8 13.6 L3 9.5 L9.4 9 Z', gold: 'M12 3 A9 9 0 1 0 12.01 3 M12 7 V17 M9 9.5 H14 M9.5 14.5 H15', keys: 'M8 12 A4 4 0 1 0 8.01 12 M12 12 H21 M18 12 V15 M21 12 V14', glimmer: 'M12 2 L13.5 10.5 L22 12 L13.5 13.5 L12 22 L10.5 13.5 L2 12 L10.5 10.5 Z', gem: 'M6 4 H18 L22 9 L12 21 L2 9 Z M2 9 H22 M9 4 L12 9 L15 4' }[s.kind];
  const el = h('span', { class: 'pvp-glyph', 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16"><path d="${path}" fill="${s.kind === 'gold' || s.kind === 'keys' ? 'none' : col}" fill-opacity="0.9" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  return el;
}
const ago = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} m ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`; };
const left = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s left` : s < 3600 ? `${Math.ceil(s / 60)} m left` : `${Math.ceil(s / 3600)} h left`; };

function storeLedger(): { load(): string[]; save(ids: string[]): void } {
  return {
    load: () => { try { const v = JSON.parse(localStorage.getItem(LEDGER_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } },
    save: (ids) => { try { localStorage.setItem(LEDGER_KEY, JSON.stringify(ids)); } catch {} },
  };
}

export function mountArena(opts: ArenaOpts): ArenaHandle {
  const fmt = opts.fmt ?? ((n: number) => engine.formatNumber(n));
  const deps: PvpDeps = {
    fetch: (u, i) => fetch(u, { ...i, credentials: 'same-origin' }) as ReturnType<PvpDeps['fetch']>,
    now: () => Date.now(), setTimer: (f, ms) => window.setTimeout(f, ms), clearTimer: (t) => window.clearTimeout(t as number),
    visible: () => document.visibilityState !== 'hidden', ...opts.deps,
  };
  const manifest = () => (opts.manifest ??= fetchManifest());
  const ledgerStore = opts.ledger ?? storeLedger();
  const ledger = new Ledger(ledgerStore.load());
  const badgeCbs: ((n: number) => void)[] = [opts.onBadge];
  let badge = -1, shown = false, tab: Tab = 'players', players: { players: PlayerCard[]; recent: PlayerCard[] } | null = null, trial: TrialView | null = null;
  let duel: DuelHandle | null = null, duelId = '', opening = false;
  const toasted = new Set<string>(), seenToast = new Set<string>();

  // ---------- the panel ----------
  const rating = h('div', { class: 'arena-rating', tid: PVP_TID.rating }, h('b', {}, '1000'), h('span', {}, '0W 0L 0D'));
  const note = h('p', { class: 'arena-note', role: 'status', hidden: true });
  const tabBtns = new Map<Tab, HTMLButtonElement>(), panes = new Map<Tab, HTMLElement>(), tabBadge = h('i', { class: 'arena-tab-badge', hidden: true });
  const nav = h('nav', { class: 'arena-tabs', role: 'tablist' }, ...TABS.map((t) => {
    const b = h('button', { class: 'arena-tab', role: 'tab', tid: PVP_TID.tab(t.id), 'aria-selected': 'false', onClick: () => setTab(t.id) }, t.label, t.id === 'challenges' ? tabBadge : null);
    tabBtns.set(t.id, b);
    return b;
  }));
  const body = h('div', { class: 'arena-body' }, ...TABS.map((t) => { const p = h('div', { class: 'arena-pane', 'data-pane': t.id, role: 'tabpanel', hidden: true }); panes.set(t.id, p); return p; }));
  const crest = h('span', { class: 'arena-crest', 'aria-hidden': 'true' });
  crest.innerHTML = '<svg viewBox="0 0 32 32" width="34" height="34"><path d="M6 26 L22 6 L26 6 L26 10 L10 26 Z M26 26 L10 6 L6 6 L6 10 L22 26 Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="16" r="4" fill="currentColor"/></svg>';
  const season = h('div', { class: 'arena-season', tid: 'arena-season' });
  const el = h('section', { class: 'arena', tid: PVP_TID.arena },
    h('header', { class: 'arena-head' }, h('div', { class: 'arena-title' }, crest, h('div', {}, h('h2', {}, 'Arena'), h('p', {}, 'Sky Duels'))), rating),
    season, note, nav, body);

  function setTab(t: Tab): void {
    tab = t;
    for (const [id, b] of tabBtns) b.setAttribute('aria-selected', String(id === t));
    for (const [id, p] of panes) p.hidden = id !== t;
    if (t === 'players') void loadPlayers();
    if (t === 'trial') void loadTrial();
    if (t === 'history' && client.view?.notices.length) void client.seen(client.view.notices.map((n) => n.duelId)).then(render);
    render();
  }

  // ---------- data ----------
  const client = new ArenaClient(deps, {
    stats: () => opts.me(), holds: () => opts.stakes(), ledger,
    apply: (s) => opts.applySettlement(s) !== false,
    saveLedger: (l) => ledgerStore.save(l.toJSON()),
    onSync: (v) => onSync(v),
    onStatus: () => render(),
  });
  if (new URLSearchParams(location.search).get('test') === '1') (window as unknown as { __skyPvp?: unknown }).__skyPvp = { client, ledger: () => ledger.toJSON(), duel: () => duel?.debug() ?? null };

  function onSync(v: SyncView): void {
    setBadge(v.incoming.length + v.notices.length);
    if (v.me.peak !== undefined) setPvpRecord({ peak: v.me.peak, bestStreak: v.me.bestStreak ?? 0, awards: v.me.awards ?? [] });
    for (const c of v.incoming) if (!seenToast.has(c.id + c.status)) { seenToast.add(c.id + c.status); toast(c); }
    if (!duel && !opening && v.duel) {
      if (v.duel.status === 'waiting' && !v.duel.joined) void join(v.duel.id);
      else if (v.duel.status === 'live' || v.duel.status === 'waiting') void resume(v.duel.id);
    }
    render();
  }
  function setBadge(n: number): void { if (n !== badge) { badge = n; for (const cb of badgeCbs) cb(n); } }
  async function loadPlayers(): Promise<void> {
    if (!opts.enabled) return;
    const r = await call<{ players: PlayerCard[]; recent: PlayerCard[] }>(deps, 'GET', '/__pvp/players');
    if (r.ok) { players = r.data; render(); }
  }
  async function loadTrial(): Promise<void> {
    if (!opts.enabled) return;
    const r = await call<TrialView>(deps, 'GET', '/__pvp/trial');
    if (r.ok) { trial = r.data; render(); }
  }

  // ---------- render ----------
  function render(): void {
    const v = client.view;
    if (v) { setText(rating.firstChild as HTMLElement, String(v.me.rating)); setText(rating.lastChild as HTMLElement, `${v.me.w}W ${v.me.l}L ${v.me.d}D${v.me.rank ? ` \u00b7 #${v.me.rank}` : ''}`); }
    renderSeason(v);
    const msg = !opts.enabled ? 'Sky Duels run on the online host: open the game from its link to duel.'
      : client.status === 'unauth' ? 'Log in on the host to duel.' : client.status === 'offline' ? 'No connection to the host. Retrying…' : client.status === 'off' ? 'This host has no Arena yet.'
      : v?.me.unpaid ? 'Your last wager is being settled. Wagers unlock once it is paid.' : '';
    setText(note, msg); note.hidden = !msg; note.classList.toggle('warn', !!v?.me.unpaid);
    tabBadge.hidden = !(v?.incoming.length); setText(tabBadge, String(v?.incoming.length ?? 0));
    tabBtns.get('history')!.classList.toggle('has-new', !!v?.notices.length);
    if (!shown) return;
    const pane = panes.get(tab)!;
    if (tab === 'players') renderPlayers(pane);
    else if (tab === 'challenges') renderChallenges(pane, v);
    else if (tab === 'history') renderHistory(pane, v);
    else renderTrial(pane);
  }
  const empty = (text: string) => h('p', { class: 'arena-empty' }, text);
  /** A climber's row: their team as a horizontal banner (lead portrait + crew), name in its colour, title, then rating; framed by their PvP rank. */
  const playerRow = (p: PlayerCard, i: number) => {
    const nm = h('b', { tid: PVP_TID.playerName }, p.name);
    paintName(nm, p.ident);
    const row = h('button', { class: 'arena-row', tid: PVP_TID.player, style: `--i:${i}`, 'data-rank': p.rank ? String(p.rank) : null, onClick: () => compose(p) },
      lineupEl({ ident: p.ident, classId: p.classId }, p.crew ?? [], 26), h('span', { class: 'arena-row-main' }, nm, titleEl(p.ident), h('small', {}, `${CLASS_NAME[p.classId ?? ''] ?? 'Climber'} · floor ${p.bestFloor}${p.streak && p.streak >= 3 ? ` · ${p.streak} wins in a row` : ''}`)),
      h('span', { class: `arena-dot ${p.online ? 'on' : ''}`, title: p.online ? 'online' : 'offline' }), h('span', { class: 'arena-row-num' }, String(p.rating)), h('span', { class: 'arena-go', 'aria-hidden': 'true' }, '›'));
    setFrame(row, frameFor({ rank: p.rank, seasonFrameId: p.ident?.seasonFrameId }));
    return row;
  };
  /** Pick one of three: the climbers nearest your rating (online first), with the power gap, a risk label and what the duel is worth. */
  let rivalPage = 0;
  function rivalCards(): HTMLElement | null {
    const all = players?.players ?? [];
    if (all.length < 1) return null;
    const mine = client.view?.me.rating ?? 1000, myPower = Math.max(1, opts.me().power || 1);
    const near = [...all].sort((a, b) => Number(b.online) - Number(a.online) || Math.abs(a.rating - mine) - Math.abs(b.rating - mine)).slice(0, 9);
    const pages = Math.max(1, Math.ceil(near.length / 3)), pick = near.slice((rivalPage % pages) * 3, (rivalPage % pages) * 3 + 3);
    const card = (p: PlayerCard): HTMLElement => {
      const e = 1 / (1 + 10 ** ((p.rating - mine) / 400)), risk = e > 0.6 ? 'Breeze' : e >= 0.4 ? 'Even' : e >= 0.2 ? 'Steep' : 'Sheer';
      const pw = Math.round(((p.power || 1) / myPower - 1) * 100), win = Math.round(elo(mine, p.rating, 1)) - mine, lose = mine - Math.round(elo(mine, p.rating, 0));
      const nm = h('b', { class: 'rv-name' }, p.name);
      paintName(nm, p.ident);
      const c = h('button', { class: 'rv-card', type: 'button', tid: 'arena-rival', 'data-risk': risk.toLowerCase(), onClick: () => compose(p) },
        portraitEl(p.ident?.portraitId, { classId: p.classId, size: 44, label: `${p.name}'s portrait` }), nm, titleEl(p.ident, 'rv-title') ?? h('span', { class: 'rv-title is-empty' }),
        h('span', { class: 'rv-line' }, h('span', { class: 'rv-rating' }, String(p.rating)), h('span', { class: `rv-pow ${pw > 0 ? 'up' : pw < 0 ? 'down' : ''}`, title: 'Their power vs yours' }, `${pw > 0 ? '\u25b2' : pw < 0 ? '\u25bc' : '='}${Math.abs(pw)}%`)),
        h('span', { class: 'rv-risk' }, risk), h('span', { class: 'rv-stake' }, `+${win} / \u2212${lose}`));
      setFrame(c, frameFor({ rank: p.rank, seasonFrameId: p.ident?.seasonFrameId }));
      return c;
    };
    return h('div', { class: 'rv' }, h('div', { class: 'rv-head' }, h('h3', { class: 'arena-sub' }, 'Pick a rival'),
      pages > 1 ? h('button', { class: 'pvp-btn quiet rv-refresh', type: 'button', tid: 'arena-rivals-refresh', onClick: () => { rivalPage++; render(); } }, '\u21bb Others') : null),
      h('div', { class: 'rv-cards' }, ...pick.map(card)));
  }
  /** Season N, your tier on the ladder (by current rating), progress to the next tier, and the time left. */
  function renderSeason(v: SyncView | null): void {
    const s = v?.me.season;
    season.hidden = !s;
    if (!s || !v) return;
    const r = v.me.rating, t = tierOfRating(r), i = PVP_SEASON_TIERS.findIndex((x) => x.id === t), next = PVP_SEASON_TIERS[i + 1];
    const left = Math.max(0, s.endsAt - v.now), d = Math.floor(left / 86_400_000), hh = Math.floor((left % 86_400_000) / 3_600_000), mm = Math.floor((left % 3_600_000) / 60_000);
    const pct = next ? Math.max(0, Math.min(1, (r - PVP_SEASON_TIERS[i].min) / (next.min - PVP_SEASON_TIERS[i].min))) : 1;
    const sig = `${s.n}|${t}|${Math.round(pct * 100)}|${d}|${hh}|${mm}`;
    if (season.dataset.sig === sig) return;
    season.dataset.sig = sig;
    const badge = h('span', { class: 'as-badge' }); setFrame(badge, t);
    season.replaceChildren(badge, h('span', { class: 'as-main' }, h('b', {}, `Season ${s.n} \u00b7 ${PVP_SEASON_TIERS[i].name}`),
      h('span', { class: 'as-bar', style: `--p:${pct.toFixed(3)}` }), h('small', {}, next ? `${next.min - r} to ${next.name}` : 'Top of the ladder')),
      h('span', { class: 'as-left' }, d ? `${d}d ${hh}h left` : `${hh}h ${String(mm).padStart(2, '0')}m left`));
  }
  function renderPlayers(pane: HTMLElement): void {
    const kids: Node[] = [];
    if (!players) kids.push(empty(opts.enabled ? 'Loading climbers…' : 'The Arena opens on the online host.'));
    else {
      const rv = rivalCards();
      if (rv) kids.push(rv);
      if (players.recent.length) kids.push(h('h3', { class: 'arena-sub' }, 'Recent opponents'), ...players.recent.slice(0, 5).map(playerRow));
      kids.push(h('h3', { class: 'arena-sub' }, 'Climbers'));
      kids.push(...(players.players.length ? players.players.map((p, i) => playerRow(p, i + 1)) : [empty('No one else has entered the Arena yet. Tap a name in chat to challenge them.')]));
    }
    pane.replaceChildren(...kids);
  }
  const stakeChip = (s: Stake) => h('span', { class: `pvp-stake k-${s.kind}` }, stakeGlyph(s), stakeText(s, fmt));
  const modeName = (m: string) => (m === 'true' ? 'True Power' : 'Fair Duel');
  function challengeCard(c: ChallengeView, i: number): HTMLElement {
    const now = client.view?.now ?? Date.now();
    const who = c.mine ? c.to : c.from;
    const sub = c.status === 'countered' ? (c.awaiting === 'me' ? `${c.counterBy} countered your wager` : 'You countered: waiting for them') : c.awaiting === 'me' ? 'challenges you' : 'waiting for an answer';
    const acts = c.awaiting === 'me'
      ? [h('button', { class: 'pvp-btn primary', tid: PVP_TID.accept, onClick: () => respond(c, 'accept') }, 'Accept'), h('button', { class: 'pvp-btn', tid: PVP_TID.counter, onClick: () => compose(c.vs, c) }, 'Counter'), h('button', { class: 'pvp-btn quiet', tid: PVP_TID.decline, onClick: () => respond(c, 'decline') }, 'Decline')]
      : [h('button', { class: 'pvp-btn quiet', tid: PVP_TID.cancel, onClick: () => respond(c, 'cancel') }, 'Cancel')];
    return h('div', { class: `arena-card ${c.awaiting === 'me' ? 'hot' : ''}`, tid: c.awaiting === 'me' ? PVP_TID.incoming : PVP_TID.outgoing, style: `--i:${i}` },
      h('div', { class: 'arena-card-top' }, classMark(c.vs.classId, 32), h('span', { class: 'arena-row-main' }, h('b', {}, who), h('small', {}, sub)), h('span', { class: 'arena-time' }, left(c.expiresAt - now))),
      h('div', { class: 'arena-card-mid' }, h('span', { class: 'pvp-pill' }, modeName(c.mode)), h('span', { class: 'pvp-pill' }, c.kind === 'live' ? 'Live' : 'Async'), stakeChip(c.stake)),
      h('div', { class: 'arena-card-acts' }, ...acts));
  }
  function renderChallenges(pane: HTMLElement, v: SyncView | null): void {
    if (!v) { pane.replaceChildren(empty(opts.enabled ? 'Loading…' : 'The Arena opens on the online host.')); return; }
    pane.replaceChildren(
      h('h3', { class: 'arena-sub' }, 'For you'), ...(v.incoming.length ? v.incoming.map(challengeCard) : [empty('No challenges waiting. Pick a climber in Players.')]),
      h('h3', { class: 'arena-sub' }, 'Sent'), ...(v.outgoing.length ? v.outgoing.map(challengeCard) : [empty('Nothing sent.')]));
  }
  const outcomeLine = (e: HistoryEntry) => {
    if (e.stake.kind === 'glory') return 'Glory';
    if (e.outcome === 'win') return `+${stakeText(e.stake, fmt)}`;
    if (e.outcome === 'loss') return `−${stakeText(e.stake, fmt)}`;
    return 'Refunded';
  };
  function renderHistory(pane: HTMLElement, v: SyncView | null): void {
    const sw = h('input', { type: 'checkbox', role: 'switch', tid: PVP_TID.ghostWagers, onChange: (e: Event) => client.setGhostWagers((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    sw.checked = client.ghostWagers ?? v?.me.ghostWagers ?? false;
    const rows = (v?.history ?? []).map((e, i) => h('div', { class: `arena-hist o-${e.outcome}`, tid: PVP_TID.history, style: `--i:${i}` },
      h('span', { class: 'arena-res' }, e.outcome === 'win' ? 'W' : e.outcome === 'loss' ? 'L' : e.outcome === 'draw' ? 'D' : '–'),
      h('span', { class: 'arena-row-main' }, h('b', {}, `${e.ghost ? 'Ghost of ' : ''}${e.vs}`), h('small', {}, `${modeName(e.mode)} · ${e.reason === 'ko' ? 'K.O.' : e.reason === 'time' ? 'on time' : e.reason} · ${ago((v?.now ?? Date.now()) - e.at)}`)),
      h('span', { class: 'arena-hist-stake' }, outcomeLine(e)), h('span', { class: `arena-delta ${e.ratingDelta >= 0 ? 'up' : 'down'}` }, e.ratingDelta ? `${e.ratingDelta > 0 ? '+' : '−'}${Math.abs(e.ratingDelta)}` : '±0')));
    pane.replaceChildren(...(rows.length ? rows : [empty('No duels yet. Your first one is a tap away.')]),
      h('label', { class: 'arena-setting' }, h('span', {}, h('b', {}, 'Ghost wagers'), h('small', {}, 'Let players wager against your ghost while you are away.')), sw));
  }
  function renderTrial(pane: HTMLElement): void {
    if (!trial) { pane.replaceChildren(empty(opts.enabled ? 'Loading today’s Trial…' : 'The Daily Sky Trial runs on the online host.')); return; }
    const t = trial.trial, played = trial.me.played;
    const kinds = [...new Set(t.sched.map((s) => s.kind))].map((k) => k.charAt(0).toUpperCase() + k.slice(1)).join(' · ');
    const top = trial.board[0];
    pane.replaceChildren(
      h('div', { class: 'arena-trial' }, classMark(t.warden.classId, 44),
        h('div', { class: 'arena-row-main' }, h('b', {}, `Daily Sky Trial · ${trial.day}`), h('small', {}, `The ${t.warden.name}: ${fmt(t.hp)} HP · ${kinds}`), h('small', {}, 'Everyone fights the same one today. Damage dealt in 60 s is your score; a K.O. adds a time bonus.'))),
      h('div', { class: 'arena-card-acts' },
        h('button', { class: 'pvp-btn primary', tid: PVP_TID.trialPlay, disabled: played, onClick: () => void playTrial(null) }, played ? `Played · ${fmt(trial.me.score ?? 0)}` : 'Play today’s Trial'),
        h('button', { class: 'pvp-btn', tid: PVP_TID.trialRace, disabled: !top, onClick: () => void playTrial(1) }, top ? `Race ${top.name}’s ghost` : 'No ghost yet')),
      h('h3', { class: 'arena-sub' }, 'Today’s board'),
      ...(trial.board.length ? trial.board.map((r, i) => h('div', { class: `arena-row static ${r.mine ? 'mine' : ''}`, tid: PVP_TID.trialRow, style: `--i:${i}` },
        h('span', { class: 'arena-rank' }, String(r.rank)), classMark(r.classId, 24), h('span', { class: 'arena-row-main' }, h('b', {}, r.name), h('small', {}, r.ko ? 'K.O.' : 'on time')), h('span', { class: 'arena-row-num' }, fmt(r.score))))
        : [empty('No runs yet today. Set the mark.')]));
  }

  // ---------- the composer (a sheet on <body>: it works from chat while the Arena is hidden) ----------
  let sheet: HTMLElement | null = null;
  function closeSheet(): void { if (!sheet) return; const s = sheet; sheet = null; s.classList.add('out'); window.setTimeout(() => s.remove(), 220); }
  function compose(p: PlayerCard, counter?: ChallengeView): void {
    closeSheet();
    const mine = opts.stakes(), v = client.view;
    const opt = stakeOptions(mine, p.cover, v?.me.escrow ?? []);
    const unpaid = !!v?.me.unpaid;
    let mode: 'fair' | 'true' = counter?.mode ?? 'fair', pick: StakeOption = opt.find((o) => counter && o.stake.kind === counter.stake.kind) ?? opt[0], amount = pick.stake.amount || 1;
    const myRating = v?.me.rating ?? 1000;
    const winGain = Math.round(elo(myRating, p.rating, 1)) - myRating, lossDrop = myRating - Math.round(elo(myRating, p.rating, 0));
    const status = h('p', { class: 'pvp-status', role: 'status' });
    const stakeLine = h('p', { class: 'pvp-stakeline' });
    const amountEl = h('b', { tid: PVP_TID.amount }, '1');
    const stepper = h('div', { class: 'pvp-stepper' },
      h('button', { class: 'pvp-step', 'aria-label': 'less', onClick: () => setAmount(amount - Math.max(1, Math.round(pick.max / 10))) }, '−'), amountEl,
      h('button', { class: 'pvp-step', 'aria-label': 'more', onClick: () => setAmount(amount + Math.max(1, Math.round(pick.max / 10))) }, '+'),
      h('button', { class: 'pvp-step max', onClick: () => setAmount(pick.max) }, 'Max'));
    const chips = h('div', { class: 'pvp-chips', role: 'radiogroup' }, ...opt.map((o) => {
      const b = h('button', { class: 'pvp-chip', role: 'radio', tid: PVP_TID.stake(o.stake.kind === 'gem' ? `gem-${o.stake.gem}-${o.stake.tier}` : o.stake.kind), disabled: unpaid && o.stake.kind !== 'glory', onClick: () => { pick = o; amount = Math.min(o.max, Math.max(1, amount)); sync(); } },
        stakeGlyph(o.stake), h('span', {}, o.label), o.max ? h('small', {}, `≤ ${fmt(o.max)}`) : null);
      (b as HTMLElement & { _o?: StakeOption })._o = o;
      return b;
    }));
    const modes = h('div', { class: 'pvp-seg', role: 'radiogroup' }, ...(['fair', 'true'] as const).map((m) => h('button', { class: 'pvp-seg-b', role: 'radio', tid: PVP_TID.mode(m), disabled: !!counter, onClick: () => { mode = m; sync(); } },
      h('b', {}, modeName(m)), h('small', {}, m === 'fair' ? 'Equal power. Taps, combo and guard timing decide it.' : 'Your real strength. The stronger side hits up to 4x harder.'))));
    const setAmount = (n: number) => { amount = Math.max(1, Math.min(pick.max, Math.round(n))); sync(); };
    const stake = (): Stake => (pick.stake.kind === 'glory' ? GLORY : { ...pick.stake, amount });
    const ghostOk = p.ghostWagers || stake().kind === 'glory';
    const send = h('button', { class: 'pvp-btn primary big', tid: PVP_TID.send }, counter ? 'Send counter' : p.online ? 'Send challenge' : 'Leave a challenge (24 h)');
    const ghostBtn = h('button', { class: 'pvp-btn big', tid: PVP_TID.ghost, hidden: !!counter || p.online || !p.hasGhost }, 'Fight their ghost now');
    function sync(): void {
      for (const b of Array.from(chips.children) as (HTMLElement & { _o?: StakeOption })[]) b.setAttribute('aria-checked', String(b._o === pick));
      for (const b of Array.from(modes.children)) b.setAttribute('aria-checked', String(b.getAttribute('data-testid') === PVP_TID.mode(mode)));
      stepper.hidden = pick.stake.kind === 'glory'; setText(amountEl, fmt(amount));
      const s = stake();
      setText(stakeLine, s.kind === 'glory' ? `Just for glory · rating +${winGain} / −${lossDrop}` : `Both put up ${stakeText(s, fmt)}. Win: +${stakeText(s, fmt)} · Lose: −${stakeText(s, fmt)} · rating +${winGain} / −${lossDrop}`);
      const gOk = p.ghostWagers || s.kind === 'glory';
      (ghostBtn as HTMLButtonElement).disabled = !gOk;
      ghostBtn.title = gOk ? '' : 'They only allow glory duels against their ghost';
    }
    async function go(kind: 'challenge' | 'ghost' | 'counter'): Promise<void> {
      (send as HTMLButtonElement).disabled = true; (ghostBtn as HTMLButtonElement).disabled = true;
      setText(status, 'Sending…'); status.className = 'pvp-status';
      const r = kind === 'counter'
        ? await call<{ challenge: ChallengeView }>(deps, 'POST', '/__pvp/respond', { id: counter!.id, action: 'counter', stake: stake(), holds: opts.stakes() })
        : await call<{ challenge?: ChallengeView; duel?: DuelView }>(deps, 'POST', kind === 'ghost' ? '/__pvp/ghost' : '/__pvp/challenge', { to: p.name, mode, stake: stake(), holds: opts.stakes(), async: !p.online });
      if (!r.ok) { setText(status, errText(r.error)); status.className = 'pvp-status err'; (send as HTMLButtonElement).disabled = false; sync(); return; }
      closeSheet();
      const d = (r.data as { duel?: DuelView }).duel;
      if (d) void launch(d); else { void client.poll(); if (shown) setTab('challenges'); }
    }
    send.addEventListener('click', () => void go(counter ? 'counter' : 'challenge'));
    ghostBtn.addEventListener('click', () => void go('ghost'));
    const myIdent = getSocial().state.profile?.ident ?? null;
    const meCard = h('div', { class: 'pvp-vs-side' }, namePlate({ name: v?.me.name ?? 'You', ident: myIdent, classId: opts.me().classId, frame: frameFor({ rank: v?.me.rank, seasonFrameId: myIdent?.seasonFrameId }), size: 'sm', sub: `${myRating}` }));
    const themCard = h('div', { class: 'pvp-vs-side' }, namePlate({ name: p.name, ident: p.ident, classId: p.classId, frame: frameFor({ rank: p.rank, seasonFrameId: p.ident?.seasonFrameId }), size: 'sm', right: true, nameTid: PVP_TID.playerName,
      sub: h('span', {}, h('span', { class: `arena-dot ${p.online ? 'on' : ''}` }), ` ${p.rating} · ${p.online ? 'online' : 'offline'}`) }));
    sheet = h('div', { class: 'pvp-sheet-wrap', onClick: (e: Event) => { if (e.target === sheet) closeSheet(); } },
      h('div', { class: 'pvp-sheet', tid: PVP_TID.composer, role: 'dialog', 'aria-label': `Challenge ${p.name}` },
        h('button', { class: 'pvp-x', 'aria-label': 'Close', tid: PVP_TID.close, onClick: closeSheet }, '×'),
        h('div', { class: 'pvp-vs' }, meCard, h('span', { class: 'pvp-vs-word' }, 'VS'), themCard),
        h('h4', {}, 'Mode'), modes,
        h('h4', {}, counter ? 'Your counter-wager' : 'Wager'), unpaid ? h('p', { class: 'pvp-status err' }, errText('unpaid')) : null, chips, stepper, stakeLine,
        !p.online && !counter ? h('p', { class: 'pvp-hint' }, p.hasGhost ? (ghostOk || p.ghostWagers ? 'They are away: fight their ghost now, or leave a challenge for when they are back.' : 'They are away. Their ghost takes glory duels only.') : 'They are away: leave a challenge for when they are back.') : null,
        status, h('div', { class: 'pvp-acts' }, ghostBtn, send)));
    document.body.append(sheet);
    sync();
    (sheet.querySelector('.pvp-chip[aria-checked="true"]') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  // ---------- responding, joining, launching ----------
  async function respond(c: ChallengeView, action: 'accept' | 'decline' | 'cancel'): Promise<void> {
    const r = await call<{ duel?: DuelView; ok?: boolean }>(deps, 'POST', '/__pvp/respond', { id: c.id, action, holds: opts.stakes() });
    hideToast(c.id);
    if (!r.ok) { flash(errText(r.error)); void client.poll(); return; }
    if (r.data.duel) void launch(r.data.duel);
    void client.poll();
  }
  async function join(id: string): Promise<void> {
    opening = true;
    const r = await call<{ duel: DuelView }>(deps, 'POST', `/__pvp/duel/${id}/join`, {});
    opening = false;
    if (r.ok) void launch(r.data.duel);
  }
  async function resume(id: string): Promise<void> {
    if (duelId === id) return;
    opening = true;
    const r = await call<{ duel: DuelView }>(deps, 'GET', `/__pvp/duel/${id}`);
    opening = false;
    if (r.ok && (r.data.duel.status === 'live' || r.data.duel.status === 'waiting')) void launch(r.data.duel);
  }
  async function launch(view: DuelView): Promise<void> {
    if (duel) return;
    duelId = view.id; opening = true;
    client.setDuel(true);
    const { openDuel } = await import('../battle/duel-scene');
    opening = false;
    duel = openDuel({ kind: view.kind, view, me: opts.me(), deps, manifest: manifest(), fmt, audio: opts.audio, rating: client.view?.me.rating, onEnd: (e) => onDuelEnd(e), onClose: () => { duel = null; duelId = ''; client.setDuel(false); void loadPlayers(); } });
  }
  function onDuelEnd(_e: DuelEnd): void { void client.poll(); } // settlements and history arrive with the next sync
  async function playTrial(raceRank: number | null): Promise<void> {
    if (duel || !trial) return;
    let ghost: TrialGhost | null = null;
    if (raceRank) { const r = await call<TrialGhost>(deps, 'GET', `/__pvp/trial/ghost?rank=${raceRank}`); if (r.ok) ghost = r.data; }
    client.setDuel(true);
    const { openDuel } = await import('../battle/duel-scene');
    const ranked = !trial.me.played && !raceRank;
    duel = openDuel({ kind: 'trial', trial: { info: trial.trial, ghost, ranked }, me: opts.me(), deps, manifest: manifest(), fmt, audio: opts.audio,
      onEnd: () => { void loadTrial(); }, onClose: () => { duel = null; client.setDuel(false); void loadTrial(); } });
  }

  // ---------- the incoming toast ----------
  let toastEl: HTMLElement | null = null, toastId = '', toastTimer = 0;
  function hideToast(id?: string): void {
    if (!toastEl || (id && id !== toastId)) return;
    const t = toastEl; toastEl = null; toastId = ''; window.clearTimeout(toastTimer);
    t.classList.add('out'); window.setTimeout(() => t.remove(), 240);
  }
  function toast(c: ChallengeView): void {
    if (toasted.has(c.id + c.status) || duel) return;
    toasted.add(c.id + c.status);
    hideToast();
    toastId = c.id;
    toastEl = h('div', { class: 'pvp-toast', tid: PVP_TID.toast, role: 'alert' },
      c.vs.ident?.portraitId ? portraitEl(c.vs.ident.portraitId, { size: 30, label: `${c.vs.name}'s portrait` }) : classMark(c.vs.classId, 30),
      h('div', { class: 'arena-row-main' }, h('b', {}, c.status === 'countered' ? `${c.from === c.vs.name ? c.from : c.to} countered` : `${c.from} challenges you`), h('small', {}, `${modeName(c.mode)} · `, stakeChip(c.stake))),
      h('button', { class: 'pvp-x small', 'aria-label': 'Dismiss', onClick: () => hideToast() }, '×'),
      h('div', { class: 'pvp-toast-acts' },
        h('button', { class: 'pvp-btn primary', tid: PVP_TID.toastAccept, onClick: () => void respond(c, 'accept') }, 'Accept'),
        h('button', { class: 'pvp-btn', tid: PVP_TID.toastView, onClick: () => { hideToast(); showChallenge(c); } }, 'View')));
    document.body.append(toastEl);
    toastTimer = window.setTimeout(() => hideToast(c.id), 12_000);
  }
  /** A challenge detail sheet (Accept / Counter / Decline) when the Arena is not on screen. */
  function showChallenge(c: ChallengeView): void {
    closeSheet();
    sheet = h('div', { class: 'pvp-sheet-wrap', onClick: (e: Event) => { if (e.target === sheet) closeSheet(); } },
      h('div', { class: 'pvp-sheet', role: 'dialog', 'aria-label': 'Challenge' }, h('button', { class: 'pvp-x', 'aria-label': 'Close', onClick: closeSheet }, '×'), challengeCard(c, 0)));
    for (const b of Array.from(sheet.querySelectorAll('button'))) if (b.closest('.arena-card-acts')) b.addEventListener('click', () => closeSheet());
    document.body.append(sheet);
  }
  let flashEl: HTMLElement | null = null;
  function flash(text: string): void {
    flashEl?.remove();
    flashEl = h('div', { class: 'pvp-toast slim', role: 'status' }, h('span', {}, text));
    document.body.append(flashEl);
    const f = flashEl; window.setTimeout(() => { f.classList.add('out'); window.setTimeout(() => f.remove(), 240); }, 3200);
  }

  // ---------- lifecycle ----------
  document.addEventListener('visibilitychange', () => client.onVisible(document.visibilityState !== 'hidden'));
  setTab('players');
  if (opts.enabled) client.start(); else { client.stop(); client.status = 'off'; render(); } // stopped: a tab resume (onVisible) must not poll a host the Arena is off for

  return {
    el,
    show() { shown = true; if (opts.enabled) client.setOpen(true); setTab(tab); },
    hide() { shown = false; client.setOpen(false); },
    challenge(displayName: string) {
      if (!opts.enabled) { flash('Sky Duels run on the online host.'); return; }
      void call<{ player: PlayerCard }>(deps, 'GET', `/__pvp/players?name=${encodeURIComponent(displayName)}`).then((r) => {
        if (r.ok) compose(r.data.player); else flash(r.status === 404 ? `${displayName} has not entered the Arena yet.` : errText(r.error));
      });
    },
    onBadge(cb) { badgeCbs.push(cb); if (badge >= 0) cb(badge); },
  };
}
