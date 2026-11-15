/** The Ranks tab: Players | Clans | My Clan. Players has a metric chip row (best floor, total floors, reforges, bosses, combo, trophies, gear,
 *  play time) and, for every metric, an Olympic podium: #1 on the tall gold block in the centre, #2 silver on the left, #3 bronze on the
 *  right, each with name, value, clan tag and class; the ranked list from #4 sits below it. The host is the source of truth: every board is
 *  read from it, and "updated Xs ago" comes from the fetch time.
 *  `enabled` = the host's social endpoints are reachable in this build; false shows a note and makes no requests. The panel also reports the
 *  player's numbers to the host (app/social-client.ts ScoreReporter). `stats` is optional: pass the class, reforges, bosses ... if the shell
 *  has them; what is missing is simply not posted. */
import './ranks.css';
import { ARCHETYPES, METRICS, RANKS_TID, agoText, classLabel, failText, formatMetric, getSocial, ordinal, prettyId, rivalText, startScoreReporting, tagged, teamArchetype } from '../app/social-client';
import type { Board, BoardRow, ClanBoard, Emblem, Fail, Metric, PlayerInfo, ScoreExtra, TeamSnapshot } from '../app/social-client';
import { buildClanPanel, classBadge, emblemEl, glyphSvg, laurelSvg, loadSprites, nameEditor, portrait, showPlayerCard, spriteCount } from './clan';
import { h, setShown, setText } from './dom';
import { IDENT_TID, crestSvg, frameFor, openIdentityScreen, paintName, portraitEl, setFrame, titleEl } from './identity';
import { portraitSprite } from '../core/identity';
import type { Ident } from '../core/identity';

export { RANKS_TID };
export { playerCard, showPlayerCard } from './clan'; // the card builder, for the PvP slice

export interface RanksHandle { el: HTMLElement; show(): void; hide(): void }
export interface RanksOpts {
  enabled: boolean;
  bestFloor: () => number;
  stats?: () => ScoreExtra;
  /** N7: this player's class, for their own rows while the host has none stored (the reporter does not send it yet). */
  myClass?: () => string | null;
  /** The player card's Challenge button (a leaderboard row or a podium plate opens the card). Optional: without it the card has no Challenge. */
  onPlayer?: (displayName: string) => void;
  /** Called with the gifts a Claim took out of the mailbox (My Clan): the shell credits them. */
  onGift?: (gifts: import('../app/social-client').Gift[]) => void;
}

type View = 'players' | 'clans' | 'mine';
const VIEWS: [View, string, string][] = [['players', 'Players', RANKS_TID.segPlayers], ['clans', 'Clans', RANKS_TID.segClans], ['mine', 'My Clan', RANKS_TID.segMine]];
const POLL_MS = 5000, POLL_MAX_MS = 60_000, AGO_EVERY_MS = 1000, PULL_PX = 70, PLAY_MS = 3400, CHIP_MS = 6000, PODIUM_KEY = 'skyreach.ranks.podium';
const DAY_KEY = 'skyreach.ranks.day', ENTER_ROWS = 12, COUNT_MS = 400;
const MEDAL_COLOUR = { 1: '#ffd166', 2: '#dfe6f5', 3: '#e6a06a' } as const;
const PODIUM_ORDER = [2, 1, 3] as const; // left, centre, right
const MEDAL = { 1: 'gold', 2: 'silver', 3: 'bronze' } as const;

/** One podium step; null = nobody there yet. */
interface Entry { rank: number; name: string; value: string; label: string; classId: string | null; emblem?: Emblem | null; seed: number; player: PlayerInfo | null; me: boolean; ident?: Ident | null; rated?: boolean }
const seedOf = (tag: string): number => [...tag].reduce((a, ch) => a + ch.charCodeAt(0), 0);

export function mountRanks(opts: RanksOpts): RanksHandle {
  if (!opts.enabled) {
    const note = h('p', { class: 'rk-off', tid: RANKS_TID.note }, 'The leaderboard works on the shared Skyreach link.');
    return { el: h('div', { class: 'ranks ranks-off', tid: RANKS_TID.panel }, note), show: () => undefined, hide: () => undefined };
  }
  const store = getSocial();
  startScoreReporting(opts.bestFloor, opts.stats);
  let view: View = 'players';
  let metric: Metric = 'bestFloor';
  let shown = false;
  const boards: Partial<Record<Metric, Board>> = {};
  let clans: ClanBoard | null = null;
  let err: Fail | null = null;
  let loading = false;
  let fetchedAt = 0; // local time of the last successful read: "updated Xs ago"
  let bannerErr = '';
  let pollTimer: number | undefined;
  let agoTimer: number | undefined;
  let backoff = 0; // consecutive failed polls: the next poll waits 5 s x 2^backoff, up to a minute
  let lastBoardSig = '';
  let podiumOn = (() => { try { return localStorage.getItem(PODIUM_KEY) !== '0'; } catch { return true; } })();

  const segs = VIEWS.map(([v, label, tid]) => h('button', { class: 'rk-seg', type: 'button', tid, 'aria-pressed': 'false', onClick: () => pick(v) }, label));
  const refreshBtn = h('button', { class: 'rk-refresh', type: 'button', 'aria-label': 'Refresh', title: 'Refresh', tid: RANKS_TID.refresh, onClick: () => void load() }, '↻');
  const top = h('div', { class: 'rk-top' }, h('div', { class: 'rk-segs', role: 'group', 'aria-label': 'Leaderboard view' }, ...segs), refreshBtn);
  const chips = METRICS.map((m) => h('button', { class: 'rk-mchip', type: 'button', tid: RANKS_TID.metric(m.id), 'aria-pressed': 'false', onClick: () => pickMetric(m.id) }, m.label));
  const chipRow = h('div', { class: 'rk-chips', role: 'group', 'aria-label': 'Metric' }, ...chips);
  const banner = h('div', { class: 'rk-banner', role: 'status', tid: RANKS_TID.invites });
  const stat = h('span', { class: 'rk-stat' });
  const rival = h('span', { class: 'rk-rival', tid: RANKS_TID.rival });
  const updated = h('span', { class: 'rk-updated', tid: RANKS_TID.updated });
  const delta = h('span', { class: 'rk-delta', tid: 'ranks-day-delta' });
  const topPct = h('span', { class: 'rk-toppct', tid: 'ranks-top-pct' });
  const idBtn = h('button', { class: 'rk-idbtn', type: 'button', tid: IDENT_TID.open, title: 'Titles & Portraits', 'aria-label': 'Titles and portraits', onClick: () => openIdentityScreen() }, '\u2726');
  const you = h('div', { class: 'rk-you' }, idBtn, nameEditor(store), h('span', { class: 'rk-stats' }, stat, delta, topPct, updated, rival));
  const pull = h('div', { class: 'rk-pull' }, 'Pull to refresh');
  const toggle = h('button', { class: 'rk-ptoggle', type: 'button', tid: RANKS_TID.podiumToggle, 'aria-pressed': 'true', onClick: () => { podiumOn = !podiumOn; try { localStorage.setItem(PODIUM_KEY, podiumOn ? '1' : '0'); } catch { /* private mode */ } render(); } });
  const podiumHost = h('div', { class: 'rk-podium-host' });
  const listHost = h('div', { class: 'rk-list-host' });
  const boardsEl = h('div', { class: 'rk-boards' }, toggle, podiumHost, listHost);
  const clanPanel = buildClanPanel(store, () => (boards[metric] ?? boards.bestFloor)?.rows.map((r) => r.displayName) ?? [], { onGift: opts.onGift });
  // Only the view switch is fixed; the metric chips stick to the top of the scrolling body, the rest scrolls away (a short phone panel needs the room).
  const body = h('div', { class: 'rk-body' }, pull, chipRow, banner, you, boardsEl, clanPanel.el);
  const el = h('div', { class: 'ranks', tid: RANKS_TID.panel }, top, body);

  loadSprites(() => render()); // the climber art for the class badges: the podium's signature includes the sprite count, so it is rebuilt (without replaying)

  function pick(v: View): void {
    view = v;
    render();
    if (v === 'players' ? !boards[metric] : v === 'clans' ? !clans : false) void load();
    else if (v !== 'mine' && Date.now() - fetchedAt > 10_000) void load(); // never show a board older than 10 s when you open it
  }
  function pickMetric(m: Metric): void {
    metric = m;
    render();
    void load();
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    render();
    const m = metric;
    const [a, b] = await Promise.all([store.board(m), store.clanBoard(), store.refresh()]);
    if (a.ok) boards[m] = a.data;
    if (b.ok) clans = b.data;
    err = a.ok ? (b.ok ? null : b) : a;
    if (a.ok || b.ok) fetchedAt = Date.now();
    loading = false;
    render();
  }

  // ---------- podium ----------
  const openCard = (info: PlayerInfo | null): void => { if (info) showPlayerCard(info, opts.onPlayer); };
  const stepEl = (rank: 1 | 2 | 3, e: Entry | undefined): HTMLElement => {
    let plate: HTMLElement;
    if (e) {
      const nm = h('div', { class: 'pd-name' }, e.name);
      paintName(nm, e.ident);
      plate = h('div', { class: 'pd-plate' },
        h('div', { class: 'pd-top' }, e.emblem !== undefined ? emblemEl(e.emblem, 28, e.seed) : portraitEl(e.ident?.portraitId, { classId: e.classId, size: 28, label: `${e.name}'s portrait` }),
          h('div', { class: 'pd-who' }, nm, h('div', { class: 'pd-val' }, e.value))),
        titleEl(e.ident, 'pd-title') ?? h('span', { class: 'pd-title is-empty' }),
        h('div', { class: 'pd-line' }, e.emblem !== undefined ? null : classBadge(e.classId), h('span', { class: 'pd-class' }, e.label)));
      if (e.emblem === undefined) setFrame(plate, frameFor({ rank, rated: e.rated, seasonFrameId: e.ident?.seasonFrameId }));
    } else plate = h('div', { class: 'pd-plate is-open' }, h('div', { class: 'pd-name' }, 'Open spot'));
    if (e?.player) { plate.classList.add('is-tap'); plate.setAttribute('role', 'button'); plate.tabIndex = 0; plate.addEventListener('click', () => openCard(e.player)); plate.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openCard(e.player); } }); }
    return h('div', { class: `pd-step pd-${MEDAL[rank]}`, tid: RANKS_TID.podiumStep(rank), 'data-rank': String(rank), 'data-open': e ? null : '1', 'data-me': e?.me ? '1' : null },
      h('i', { class: 'pd-cone', 'aria-hidden': 'true' }), plate, rank === 1 ? h('span', { class: 'pd-crown', 'aria-hidden': 'true' }, crestSvg(34)) : null, h('div', { class: 'pd-block' }, h('span', {}, String(rank))));
  };
  // The podium is rebuilt only when what it shows changes, and plays its entrance only on first view and when #1 changes.
  const cache = new Map<string, { sig: string; el: HTMLElement }>();
  const champ = new Map<string, string>();
  function podium(key: string, entries: Entry[]): HTMLElement {
    const sig = JSON.stringify([entries, spriteCount()]);
    const hit = cache.get(key);
    if (hit && hit.sig === sig) return hit.el;
    const who = entries[0]?.name ?? '';
    const play = champ.get(key) !== who && !!who;
    champ.set(key, who);
    const el = h('div', { class: 'pd', tid: RANKS_TID.podium, 'data-play': play ? '1' : null },
      ...PODIUM_ORDER.map((r) => stepEl(r, entries.find((e) => e.rank === r))),
      ...(play ? Array.from({ length: 16 }, (_, i) => confetti(i)) : []));
    cache.set(key, { sig, el });
    if (play) window.setTimeout(() => { el.removeAttribute('data-play'); for (const c of el.querySelectorAll('.pd-conf')) c.remove(); }, PLAY_MS);
    return el;
  }
  function confetti(i: number): HTMLElement {
    const a = (i / 16) * Math.PI * 2 + 0.3, d = 54 + (i % 4) * 16;
    const c = h('i', { class: 'pd-conf', 'aria-hidden': 'true' });
    c.style.cssText = `--dx:${Math.round(Math.cos(a) * d * 1.3)}px;--dy:${Math.round(Math.sin(a) * d * 0.8 - 22)}px;--r:${(i * 97) % 360}deg;--c:${(i * 47) % 360};--d:${(0.55 + (i % 5) * 0.08).toFixed(2)}s`;
    return c;
  }

  // ---------- rows ----------
  const teamTitle = (t: TeamSnapshot | null | undefined): string => (t ? [t.classId ? classLabel(t.classId) : null, ...t.allies.map(prettyId), t.pet ? prettyId(t.pet) : null].filter(Boolean).join(', ') : '');
  /** A wide strip: the team lined up as portraits (Climber, two allies, pet), name + emblem + value in the middle, the big rank on the right,
   *  on a banner that depends on the team archetype. Tap the strip for the player card, the ribbon for the team. */
  function playerRow(r: BoardRow, b: Board, me: boolean, tid: string = RANKS_TID.row, enter = -1): HTMLElement {
    const team = r.team ?? null, arch = ARCHETYPES[teamArchetype(team)], cls = team?.classId ?? r.classId ?? (me ? opts.myClass?.() ?? null : null);
    const slots: HTMLElement[] = [portrait(portraitSprite(r.ident?.portraitId, cls) ?? 'climber', cls ? classLabel(cls) : 'Climber')]; // N7: never a blank lead // the lead: their chosen portrait, else the class
    if (team) {
      for (let i = 0; i < 2; i++) { const id = team.allies[i] ?? null; slots.push(portrait(id, id ? prettyId(id) : 'no ally')); }
      slots.push(portrait(team.pet, team.pet ? prettyId(team.pet) : 'no pet'));
    }
    const medal = r.rank <= 3 ? (r.rank as 1 | 2 | 3) : 0;
    const ribbon = h('button', { class: 'lu-ribbon', type: 'button', tid: RANKS_TID.ribbon, 'aria-label': `${arch.name}: team details` }, arch.name);
    const nm = h('span', { class: 'lu-name' }, tagged(r.tag, r.displayName));
    paintName(nm, r.ident);
    const li = h('li', { class: `rk-row lineup bn-${arch.id}${enter >= 0 ? ' lu-enter' : ''}`, tid, role: 'button', tabindex: '0', 'data-rank': String(r.rank), 'data-name': r.displayName, 'data-arch': arch.id, 'data-class': r.classId, 'data-me': me ? '1' : null, 'data-top': r.rank <= 10 ? '1' : null, style: enter >= 0 ? `--i:${enter}` : null },
      h('span', { class: 'bn-glyph', 'aria-hidden': 'true' }, glyphSvg(arch.glyph, 'currentColor', 64)), h('span', { class: 'lu-flash', 'aria-hidden': 'true' }),
      h('span', { class: 'lu-team', 'data-count': String(slots.length) }, ...slots),
      h('span', { class: 'lu-mid' },
        nm, titleEl(r.ident, 'lu-title'),
        h('span', { class: 'lu-line' }, h('span', { class: 'lu-val' }, formatMetric(b.metric, r.value), r.classId ? h('span', { class: 'lu-class' }, ` \u00b7 ${classLabel(r.classId)}`) : null), ribbon)),
      h('span', { class: `lu-rank${medal ? ` m-${MEDAL[medal as 1 | 2 | 3]}` : ''}`, 'data-ord': ordinal(r.rank) },
        medal === 1 ? crestSvg(34) : medal ? laurelSvg(MEDAL_COLOUR[medal as 1 | 2 | 3], 22) : null, h('span', { class: 'lu-ord' }, ordinal(r.rank))));
    setFrame(li, frameFor({ rank: r.rank, rated: b.metric === 'duelRating' ? r.rated !== false : true, seasonFrameId: r.ident?.seasonFrameId }));
    const info: PlayerInfo = { displayName: r.displayName, tag: r.tag, classId: r.classId, bestFloor: r.bestFloor, own: me, team, ident: r.ident ?? null, rank: b.metric === 'bestFloor' ? r.rank : undefined };
    li.addEventListener('click', () => openCard(info));
    li.addEventListener('keydown', (ev) => { if (ev.target === li && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openCard(info); } });
    ribbon.addEventListener('click', (ev) => { ev.stopPropagation(); showTeam(r.displayName, arch.name, team); });
    return li;
  }
  function showTeam(name: string, archName: string, team: TeamSnapshot | null): void {
    const modal = h('div', { class: 'pc-modal' });
    const close = (): void => { modal.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
    const line = (k: string, v: string): HTMLElement => h('div', { class: 'tc-line' }, h('span', { class: 'tc-k' }, k), h('span', { class: 'tc-v' }, v));
    modal.append(h('div', { class: 'pc', role: 'dialog', 'aria-label': `${archName} team`, tid: RANKS_TID.teamCard },
      h('div', { class: 'pc-name' }, archName), h('div', { class: 'pc-class' }, `${name}'s team for this record`),
      team ? h('div', { class: 'tc-lines' }, line('Climber', team.classId ? classLabel(team.classId) : '-'), line('Allies', team.allies.length ? team.allies.map(prettyId).join(', ') : 'none'),
        line('Weapons', team.setId ? prettyId(team.setId) : '-'), line('Pet', team.pet ? prettyId(team.pet) : 'none'), line('Route', team.route ? prettyId(team.route) : '-'))
        : h('p', { class: 'pc-info' }, 'No team was recorded for this score.'),
      h('div', { class: 'pc-btns' }, h('button', { class: 'cl-btn ghost', type: 'button', onClick: close }, 'Close'))));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', onKey);
    document.body.append(modal);
  }
  function clanRow(r: ClanBoard['rows'][number], me: boolean, tid: string = RANKS_TID.row): HTMLElement {
    return h('li', { class: 'rk-row', tid, 'data-rank': String(r.rank), 'data-me': me ? '1' : null },
      h('span', { class: 'rk-rank' }, `#${r.rank}`), emblemEl(r.emblem, 22, seedOf(r.tag)), h('span', { class: 'rk-name' }, r.name),
      h('span', { class: 'rk-val' }, formatMetric('bestFloor', r.totalFloors)), h('span', { class: 'rk-chip' }, `${r.members} ${r.members === 1 ? 'member' : 'members'}`));
  }
  const ago = (): string => (fetchedAt ? `Updated ${agoText(Date.now() - fetchedAt)}` : '');

  // ---------- live updates: rows slide to their new places (FLIP: measure, move back with a transform, release), rank changes get a chip ----------
  interface Pos { top: number; rank: number }
  const snapshotRows = (): Map<string, Pos> => {
    const m = new Map<string, Pos>();
    for (const r of listHost.querySelectorAll<HTMLElement>('.rk-row[data-name]')) m.set(r.dataset.name!, { top: r.getBoundingClientRect().top, rank: Number(r.dataset.rank) });
    return m;
  };
  const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function flip(prev: Map<string, Pos>): void {
    if (!prev.size) return;
    const rows = [...listHost.querySelectorAll<HTMLElement>('.rk-row[data-name]')], tops = rows.map((r) => r.getBoundingClientRect().top); // all reads first, then all writes
    const moving: HTMLElement[] = [];
    rows.forEach((r, i) => {
      const was = prev.get(r.dataset.name!);
      if (!was) return;
      const dy = was.top - tops[i], dRank = was.rank - Number(r.dataset.rank);
      if (Math.abs(dy) > 1 && !still()) { r.style.transform = `translateY(${dy}px)`; moving.push(r); } // reduced motion: rows just jump
      if (dRank !== 0) {
        r.classList.add(dRank > 0 ? 'rk-up' : 'rk-down');
        const chip = h('span', { class: `lu-delta ${dRank > 0 ? 'up' : 'down'}`, tid: RANKS_TID.delta }, `${dRank > 0 ? '\u25b2' : '\u25bc'}${Math.abs(dRank)}`);
        r.append(chip); // in the row's top-right corner, clear of the ordinal
        window.setTimeout(() => { chip.remove(); r.classList.remove('rk-up', 'rk-down'); }, CHIP_MS);
      }
    });
    if (!moving.length) return;
    requestAnimationFrame(() => {
      for (const r of moving) { r.style.transition = 'transform 0.55s cubic-bezier(0.2, 0.8, 0.2, 1)'; r.style.transform = ''; }
      window.setTimeout(() => { for (const r of moving) r.style.transition = ''; }, 700);
    });
  }

  let lastBoardKey = '', lastBoardRef: unknown = null, lastRowsJson = '', lastBoardId = '';
  function renderBoards(): void {
    const data = view === 'players' ? boards[metric] : clans;
    const key = `${view}|${metric}|${podiumOn}|${spriteCount()}|${err?.reason ?? ''}|${data?.me?.rank ?? 0}`;
    if (key === lastBoardKey && data === lastBoardRef) return; // nothing new: no DOM work at all
    const rowsJson = data ? JSON.stringify(data.rows) : '';
    if (key === lastBoardKey && rowsJson === lastRowsJson) { lastBoardRef = data; return; } // a new copy with the same rows: still nothing to draw
    const boardId = `${view}|${metric}`, fresh = boardId !== lastBoardId && !still(), prev = boardId === lastBoardId ? snapshotRows() : new Map<string, Pos>();
    lastBoardKey = key; lastBoardRef = data; lastRowsJson = rowsJson; lastBoardId = boardId;
    let entries: Entry[] = [], list: HTMLElement | null = null, empty = '';
    if (view === 'players') {
      const b = boards[metric];
      if (!b) { podiumHost.replaceChildren(); listHost.replaceChildren(h('p', { class: 'rk-empty' }, err ? failText(err) : 'Loading\u2026')); return; }
      const myRank = b.me?.rank ?? 0;
      const clsOf = (r: BoardRow): string | null => r.classId ?? (r.rank === myRank ? opts.myClass?.() ?? null : null); // N7: my own row knows my class
      entries = b.rows.slice(0, 3).map((r) => ({ rank: r.rank, name: tagged(r.tag, r.displayName), value: formatMetric(b.metric, r.value), label: clsOf(r) ? classLabel(clsOf(r)!) : '', classId: clsOf(r), seed: 0,
        player: { displayName: r.displayName, tag: r.tag, classId: clsOf(r), bestFloor: r.bestFloor, own: r.rank === myRank, team: r.team ?? null, ident: r.ident ?? null }, me: r.rank === myRank, ident: r.ident ?? null, rated: b.metric === 'duelRating' ? r.rated !== false : true }));
      const rest = podiumOn ? b.rows.slice(3) : b.rows, pinned = b.me && !b.rows.some((r) => r.rank === b.me!.rank);
      list = h('div', {}, rest.length ? h('ul', { class: 'rk-list', tid: RANKS_TID.list }, ...rest.map((r, i) => playerRow(r, b, r.rank === myRank, RANKS_TID.row, fresh && i < ENTER_ROWS ? i : -1))) : null,
        pinned ? h('ul', { class: 'rk-list rk-pin' }, playerRow(b.me!, b, true, RANKS_TID.me)) : null);
      empty = b.rows.length ? '' : `Nobody is on the ${METRICS.find((m) => m.id === metric)!.label} board yet.`;
    } else {
      if (!clans) { podiumHost.replaceChildren(); listHost.replaceChildren(h('p', { class: 'rk-empty' }, err ? failText(err) : 'Loading\u2026')); return; }
      const myRank = clans.me?.rank ?? 0;
      entries = clans.rows.slice(0, 3).map((r) => ({ rank: r.rank, name: tagged(r.tag, r.name), value: `${formatMetric('bestFloor', r.totalFloors)} floors`, label: `${r.members} ${r.members === 1 ? 'member' : 'members'}`, classId: null, emblem: r.emblem ?? null, seed: seedOf(r.tag), player: null, me: r.rank === myRank }));
      const rest = podiumOn ? clans.rows.slice(3) : clans.rows, pinned = clans.me && !clans.rows.some((r) => r.rank === clans!.me!.rank);
      list = h('div', {}, rest.length ? h('ul', { class: 'rk-list', tid: RANKS_TID.list }, ...rest.map((r) => clanRow(r, r.rank === myRank))) : null,
        pinned ? h('ul', { class: 'rk-list rk-pin' }, clanRow(clans.me!, true, RANKS_TID.me)) : null);
      empty = clans.rows.length ? '' : 'No clans yet. Start one in My Clan.';
    }
    toggle.setAttribute('aria-pressed', String(podiumOn));
    setText(toggle, podiumOn ? 'Hide podium' : 'Show podium');
    setShown(toggle, !!(view === 'players' ? boards[metric]?.rows.length : clans?.rows.length));
    if (podiumOn) { const p = podium(view === 'clans' ? 'clans' : metric, entries); if (podiumHost.firstChild !== p) podiumHost.replaceChildren(p); } else podiumHost.replaceChildren();
    listHost.replaceChildren(...(empty ? [h('p', { class: 'rk-empty' }, empty)] : []), ...(err && err.reason !== 'rejected' ? [h('p', { class: 'rk-warn' }, failText(err))] : []), ...(list ? [list] : []));
    flip(prev);
  }

  function render(): void {
    VIEWS.forEach(([v], i) => segs[i].setAttribute('aria-pressed', String(v === view)));
    METRICS.forEach((m, i) => chips[i].setAttribute('aria-pressed', String(m.id === metric)));
    setShown(chipRow, view === 'players');
    refreshBtn.disabled = loading;
    el.dataset.loading = loading ? '1' : '';
    const b = boards[metric], me = b?.me;
    setText(stat, view === 'players' && me ? `#${me.rank} \u00b7 ${formatMetric(metric, me.value)}` : view === 'clans' && clans?.me ? `Your clan #${clans.me.rank}` : '');
    stat.title = view === 'players' && me && b ? `Your score reached the host ${agoText(b.serverTime - me.updatedAt)}` : '';
    setText(rival, view === 'players' && b?.rival ? rivalText(b.rival, metric) : view === 'clans' && clans?.rival ? rivalText(clans.rival, 'clans') : '');
    const pct = view === 'players' && me && b?.total && me.rank > 10 ? Math.max(1, Math.ceil((me.rank / b.total) * 100)) : 0;
    setText(topPct, pct && pct < 100 ? `Top ${pct}%` : '');
    dayDelta(view === 'players' && me ? me.rank : 0);
    setText(updated, ago());
    // invite banner: shown while you have an open invite and no clan
    const inv = store.state.invites[0];
    setShown(banner, !!inv && !store.state.clan);
    if (inv && !store.state.clan) {
      const more = store.state.invites.length - 1;
      banner.replaceChildren(
        emblemEl(inv.emblem, 26, inv.clanId),
        h('span', { class: 'rk-btext' }, bannerErr || `${tagged(inv.tag, inv.name)} invited you${more ? ` (+${more} more)` : ''}`),
        h('button', { class: 'rk-bbtn', type: 'button', tid: RANKS_TID.inviteAccept, onClick: () => void answer(store.accept(inv.clanId)) }, 'Accept'),
        h('button', { class: 'rk-bbtn ghost', type: 'button', tid: RANKS_TID.inviteDecline, onClick: () => void answer(store.decline(inv.clanId)) }, 'Decline'));
    }
    setShown(boardsEl, view !== 'mine');
    setShown(clanPanel.el, view === 'mine');
    if (view === 'mine') clanPanel.sync(); else renderBoards();
  }
  /** Your rank change since yesterday on this board (stored per metric: yesterday's last rank), counted up over 0.4 s. */
  let deltaShown = 0, deltaRaf = 0, deltaFor = '';
  function dayDelta(rank: number): void {
    if (!rank) { setText(delta, ''); return; }
    const day = Math.floor(Date.now() / 86_400_000), key = `${DAY_KEY}.${metric}`;
    let rec: { d: number; last: number; base: number } | null = null;
    try { rec = JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { rec = null; }
    if (!rec || typeof rec.d !== 'number') rec = { d: day, last: rank, base: rank };
    if (rec.d !== day) rec = { d: day, last: rank, base: rec.last }; // a new day: yesterday's last rank is the baseline
    rec.last = rank;
    try { localStorage.setItem(key, JSON.stringify(rec)); } catch { /* private mode: no delta */ }
    const d = rec.base - rank; // positive = climbed
    delta.dataset.dir = d > 0 ? 'up' : d < 0 ? 'down' : '';
    if (!d) { setText(delta, ''); deltaShown = 0; return; }
    if (deltaFor === `${metric}|${d}`) return;
    deltaFor = `${metric}|${d}`;
    const from = deltaFor.startsWith(metric) ? deltaShown : 0, t0 = performance.now();
    cancelAnimationFrame(deltaRaf);
    const step = (): void => {
      const k = still() ? 1 : Math.min(1, (performance.now() - t0) / COUNT_MS), v = Math.round(from + (d - from) * k);
      deltaShown = v;
      setText(delta, `${v > 0 ? '\u25b2' : '\u25bc'}${Math.abs(v)} today`);
      if (k < 1) deltaRaf = requestAnimationFrame(step);
    };
    step();
  }
  async function answer(p: Promise<{ ok: boolean } | Fail>): Promise<void> {
    const r = await p;
    bannerErr = r.ok ? '' : failText(r as Fail);
    if (!r.ok) window.setTimeout(() => { bannerErr = ''; render(); }, 4000);
    render();
    if (r.ok) void load();
  }

  // pull to refresh (the button does the same)
  let y0 = 0, pulling = false, dy = 0, raf = 0;
  const paintPull = (): void => { // one write per frame, transform and opacity only
    raf = 0;
    pull.style.transform = `translateY(${Math.min(dy, 120) / 2 - 24}px)`;
    pull.style.opacity = String(Math.min(1, dy / PULL_PX));
    setText(pull, dy > PULL_PX ? 'Release to refresh' : 'Pull to refresh');
  };
  body.addEventListener('touchstart', (e) => { pulling = body.scrollTop <= 0; y0 = e.touches[0].clientY; }, { passive: true });
  body.addEventListener('touchmove', (e) => {
    if (!pulling) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (!raf) raf = requestAnimationFrame(paintPull);
  }, { passive: true });
  body.addEventListener('touchend', (e) => {
    if (!pulling) return;
    pulling = false;
    if (e.changedTouches[0].clientY - y0 > PULL_PX) void load();
    pull.style.opacity = '0';
    pull.style.transform = 'translateY(-24px)';
  }, { passive: true });

  let clanSig = '';
  store.on(() => { // my clan changed (new emblem, name, members): the boards that show it are stale
    const c = store.state.clan, sig = JSON.stringify([c?.id, c?.name, c?.tag, c?.emblem, c?.members.length]), changed = sig !== clanSig;
    clanSig = sig;
    if (shown) { render(); if (changed && fetchedAt) void load(); }
  });
  // Live: while the panel is open and the page visible, the current board is re-read every 5 s (a 304 costs almost nothing); errors back off to a minute.
  async function poll(): Promise<void> {
    pollTimer = undefined;
    if (!shown || document.hidden || view === 'mine' || loading) return schedulePoll();
    const m = metric, v = view;
    const r = v === 'players' ? await store.board(m) : await store.clanBoard();
    if (!shown) return;
    if (r.ok) {
      backoff = 0; fetchedAt = Date.now(); err = null;
      if (!r.unchanged) { if (v === 'players') boards[m] = r.data as Board; else clans = r.data as ClanBoard; render(); } else setText(updated, ago());
    } else { backoff = Math.min(backoff + 1, 4); err = r; render(); }
    schedulePoll();
  }
  function schedulePoll(): void {
    window.clearTimeout(pollTimer);
    pollTimer = shown && !document.hidden ? window.setTimeout(() => void poll(), Math.min(POLL_MAX_MS, POLL_MS * 2 ** backoff)) : undefined;
  }
  document.addEventListener('visibilitychange', () => { store.setVisible(!document.hidden); if (document.hidden) window.clearTimeout(pollTimer); else if (shown) { backoff = 0; void poll(); } });
  store.setVisible(!document.hidden);
  render();
  return {
    el,
    show() {
      shown = true;
      store.markInvitesSeen();
      render();
      backoff = 0;
      void load().then(schedulePoll);
      window.clearInterval(agoTimer);
      agoTimer = window.setInterval(() => setText(updated, ago()), AGO_EVERY_MS); // "updated Xs ago" ticks live
    },
    hide() { shown = false; window.clearTimeout(pollTimer); window.clearInterval(agoTimer); },
  };
}
