/** Profile, leaderboard, clans and score reporting against the Skyreach host (contract: tools/serve/serve.mjs header).
 *  Pure: `fetch` and the timers are injected (ChatDeps), so tests/unit/social.test.ts drives it with fakes. No DOM here.
 *  Every call returns `Out<T>`: data, or a reason the UI can show ('unauth' = log in again, 'off' = this host has no social
 *  features, 'offline', 'slow' = rate limited, 'rejected' = the host said no and `error` says why). Nothing here throws. */
import type { ChatDeps } from './chat-client';
import { cleanIdent, type Ident } from '../core/identity';
import { ALLY_IDS, allyTags } from '../core/allies-data';

export type { Ident };

// ---------- test ids (here, not in the ui files, so e2e specs can import them without pulling in CSS) ----------
export const RANKS_TID = {
  panel: 'ranks-panel', segPlayers: 'ranks-seg-players', segClans: 'ranks-seg-clans', segMine: 'ranks-seg-mine', refresh: 'ranks-refresh', note: 'ranks-note',
  champion: 'ranks-champion', row: 'ranks-row', me: 'ranks-me', list: 'ranks-list', invites: 'ranks-invites', inviteAccept: 'ranks-invite-accept', inviteDecline: 'ranks-invite-decline',
  metric: (m: string): string => `ranks-metric-${m}`, rival: 'ranks-rival', podiumToggle: 'ranks-podium-toggle', ribbon: 'ranks-ribbon', delta: 'ranks-delta', teamCard: 'team-card', podium: 'ranks-podium', podiumStep: (rank: number): string => `ranks-podium-${rank}`, updated: 'ranks-updated',
  nameShown: 'name-shown', nameEdit: 'name-edit', nameInput: 'name-input', nameSave: 'name-save', nameCancel: 'name-cancel', nameMsg: 'name-msg',
} as const;
export const CARD_TID = { card: 'player-card', name: 'player-card-name', info: 'player-card-info', challenge: 'player-card-challenge', close: 'player-card-close' } as const;
export const EMBLEM_TID = {
  edit: 'emblem-edit', designer: 'emblem-designer', preview: 'emblem-preview', random: 'emblem-random', save: 'emblem-save', cancel: 'emblem-cancel', upload: 'emblem-upload', file: 'emblem-file', msg: 'emblem-msg',
  shape: (id: string): string => `emblem-shape-${id}`, pattern: (id: string): string => `emblem-pattern-${id}`, symbol: (id: string): string => `emblem-symbol-${id}`, colour: (n: 1 | 2 | 3): string => `emblem-c${n}`,
} as const;
export const GIFT_TID = { send: 'gift-send', mail: 'gift-mail', claim: 'gift-claim' } as const;
export const CLAN_TID = {
  panel: 'clan-panel', head: 'clan-head', createName: 'clan-create-name', createTag: 'clan-create-tag', create: 'clan-create', msg: 'clan-msg', member: 'clan-member',
  inviteInput: 'clan-invite-input', invite: 'clan-invite', pending: 'clan-pending', leave: 'clan-leave', kick: 'clan-kick', promote: 'clan-promote',
  confirm: 'clan-confirm', confirmYes: 'clan-confirm-yes', confirmNo: 'clan-confirm-no', incoming: 'clan-incoming', accept: 'clan-accept', decline: 'clan-decline',
} as const;

// ---------- shapes ----------
export type Role = 'owner' | 'officer' | 'member';
/** ident: the player's portrait / title / name colour / season frame (null = none set); seasonFrames: the frames pvp.mjs awarded them. */
export interface Profile { player: string; displayName: string; tag: string | null; ident?: Ident | null; seasonFrames?: string[] }
export type Metric = 'bestFloor' | 'totalFloors' | 'reforges' | 'bossKills' | 'maxCombo' | 'trophyScore' | 'gearScore' | 'playSeconds' | 'duelRating';
/** The leaderboard metrics, in chip order. Field names match the host's /__score body. trophyScore and gearScore post 0 until those systems exist. */
export const METRICS: { id: Metric; label: string }[] = [
  { id: 'bestFloor', label: 'Best floor' }, { id: 'totalFloors', label: 'Total floors' }, { id: 'reforges', label: 'Reforges' }, { id: 'bossKills', label: 'Bosses' },
  { id: 'maxCombo', label: 'Max combo' }, { id: 'trophyScore', label: 'Trophies' }, { id: 'gearScore', label: 'Gear' }, { id: 'playSeconds', label: 'Play time' }, { id: 'duelRating', label: 'Duel rating' },
];
export const CLASS_LABEL: Record<string, string> = { breaker: 'Breaker', captain: 'Captain', seeker: 'Seeker', stormcaller: 'Stormcaller' };
export const classLabel = (id: string): string => CLASS_LABEL[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
/** ident: that player's identity cosmetics (slice-identity); rated: duelRating rows only, false = never duelled (no rank frame). */
export interface BoardRow { rank: number; displayName: string; tag: string | null; value: number; bestFloor: number; classId: string | null; team?: TeamSnapshot | null; updatedAt: number; ident?: Ident | null; rated?: boolean }
/** The entry directly above you on a board: a player ({displayName}) or, on the clan board, a clan ({name}). gap = their value minus yours. */
export interface Rival { displayName?: string; name?: string; tag: string | null; value: number; gap: number }
/** total: how many players are on this board (newer hosts; "Top N%"). */
export interface Board { metric: Metric; serverTime: number; me: (BoardRow & Partial<Record<Metric, number>> & { summitLevel: number }) | null; rival: Rival | null; rows: BoardRow[]; total?: number }
export interface ClanRow { rank: number; name: string; tag: string; emblem?: Emblem; members: number; bestFloor: number; totalFloors: number }
export interface ClanBoard { serverTime: number; me: ClanRow | null; rival: Rival | null; rows: ClanRow[] }
export interface ClanMember { displayName: string; role: Role; bestFloor: number; ident?: Ident | null }
export interface ClanInfo {
  id: number; name: string; tag: string; emblem: Emblem; owner: string; myRole: Role; createdAt: number; members: ClanMember[];
  invites: { displayName: string; by: string; at: number; expiresAt: number }[];
}
export interface Invite { clanId: number; name: string; tag: string; emblem?: Emblem; by: string; at: number; expiresAt: number }
/** rank: the best-floor place (frames the card); ident: the identity cosmetics. */
export interface PlayerInfo { displayName: string; tag: string | null; classId: string | null; bestFloor: number | null; own?: boolean; team?: TeamSnapshot | null; ident?: Ident | null; rank?: number | null }
export interface Gift { id: string; from: string; kind: 'gold' | 'key'; amount: number; at?: number }
export interface Mail { gifts: Gift[]; sentTo: string[]; sentToday: number; limit: number }
/** Everything besides bestFloor that the shell can report. Missing fields are simply not posted; the host keeps each metric's best. */
export interface ScoreExtra { team?: TeamSnapshot; classId?: string; summitLevel?: number; totalFloors?: number; reforges?: number; bossKills?: number; maxCombo?: number; trophyScore?: number; gearScore?: number; playSeconds?: number }

export type Fail = { ok: false; reason: 'unauth' | 'off' | 'offline' | 'slow' | 'rejected'; error?: string; retryAfter?: number };
export type Out<T> = { ok: true; data: T; /** 304: the host says the board has not changed since your ETag; `data` is the copy you already had. */ unchanged?: boolean } | Fail;

const TIMEOUT_MS = 10_000;

/** One request. Never throws. */
export async function call<T>(d: ChatDeps, method: 'GET' | 'POST', url: string, body?: unknown, keepalive = false, raw?: Blob, cond?: { ifNoneMatch?: string; etag?: string | null }): Promise<Out<T>> {
  const ac = new AbortController();
  const t = d.setTimer(() => ac.abort(), TIMEOUT_MS);
  try {
    const r = await d.fetch(url, {
      method, credentials: 'same-origin', ...(method === 'GET' ? { cache: 'no-store' as const } : {}), signal: ac.signal, ...(keepalive ? { keepalive } : {}),
      ...(raw ? { headers: { 'Content-Type': raw.type }, body: raw } : body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : cond?.ifNoneMatch ? { headers: { 'If-None-Match': cond.ifNoneMatch } } : {}),
    });
    if (r.status === 304) return { ok: true, data: undefined as T, unchanged: true };
    if (cond) cond.etag = r.headers?.get('etag') ?? null;
    if (r.status === 401) return { ok: false, reason: 'unauth' };
    if (r.status === 404 || r.status === 405 || r.status === 501) return { ok: false, reason: 'off' };
    const j = (await r.json().catch((e: unknown) => (e instanceof SyntaxError ? undefined : Promise.reject(e)))) as Record<string, unknown> | undefined;
    if (r.status === 429) return { ok: false, reason: 'slow', retryAfter: Math.min(Number(j?.retryAfter) || 5, 3600) };
    if (r.status >= 400 && r.status < 500) return { ok: false, reason: 'rejected', error: typeof j?.error === 'string' ? j.error : undefined };
    if (r.status < 200 || r.status > 299) return { ok: false, reason: 'offline' };
    if (!j || typeof j !== 'object') return { ok: false, reason: 'off' }; // a 200 that is not JSON: this host has no such endpoint
    return { ok: true, data: j as T };
  } catch { return { ok: false, reason: 'offline' }; } finally { d.clearTimer(t); }
}

// ---------- teams and archetypes ----------
/** The team behind a record: the Climber's class, the two active allies, the pet, the Atlas route and (optionally) the gear set. Ids match ^[a-z0-9-]{1,32}$. */
export interface TeamSnapshot { classId: string | null; allies: string[]; pet: string | null; route: string | null; setId?: string | null }
export const ID_RE = /^[a-z0-9-]{1,32}$/;
/** A snapshot the host would accept, with only what it keeps, or null. */
export function cleanTeam(t: unknown): TeamSnapshot | null {
  const x = t as Partial<TeamSnapshot> | null;
  const ok = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
  if (!x || typeof x !== 'object' || !Array.isArray(x.allies) || x.allies.length > 2 || !x.allies.every(ok)) return null;
  for (const k of ['classId', 'pet', 'route', 'setId'] as const) if (x[k] != null && !ok(x[k])) return null;
  return { classId: x.classId ?? null, allies: [...x.allies], pet: x.pet ?? null, route: x.route ?? null, setId: x.setId ?? null };
}
export type AllyTag = 'tank' | 'healer' | 'ranged' | 'melee' | 'mage' | 'beast';
/** Ally id -> role tags: the roster's own tags (core/allies-data allyTags; 'support' is not a banner role), plus the v0.2 crew ids
 *  that older leaderboard rows still carry (their v0.2 tags, so a past record keeps its banner). */
export const ALLY_TAGS: Record<string, readonly AllyTag[]> = {
  crew1: ['tank', 'melee'], crew2: ['healer'], crew3: ['mage', 'ranged'], crew4: ['melee'], crew5: ['ranged'],
  ...Object.fromEntries(ALLY_IDS.map((id) => [id, allyTags(id).filter((t): t is AllyTag => t !== 'support')])),
};
export type ArchetypeId = 'stormblade' | 'bulwark' | 'skyhunters' | 'warband' | 'arcane' | 'wildheart' | 'gilded' | 'mixed';
/** Our team archetypes: a name, the glyph on the banner (an emblem glyph id) and a colourway. */
export const ARCHETYPES: Record<ArchetypeId, { id: ArchetypeId; name: string; glyph: string }> = {
  stormblade: { id: 'stormblade', name: 'Stormblade', glyph: 'bolt' }, bulwark: { id: 'bulwark', name: 'Bulwark', glyph: 'tower' }, skyhunters: { id: 'skyhunters', name: 'Skyhunters', glyph: 'arrow' },
  warband: { id: 'warband', name: 'Warband', glyph: 'axe' }, arcane: { id: 'arcane', name: 'Arcane Circle', glyph: 'moon' }, wildheart: { id: 'wildheart', name: 'Wildheart', glyph: 'claws' },
  gilded: { id: 'gilded', name: 'Gilded Winds', glyph: 'crown' }, mixed: { id: 'mixed', name: 'Mixed', glyph: 'gem' },
};
/** The archetype of a team, from the allies' role tags, the pet and the Atlas route (first match wins):
 *  gold route = Gilded Winds; tap / crit route = Stormblade; tank + healer = Bulwark; two ranged = Skyhunters; two melee = Warband;
 *  mage-heavy (two mages, or a mage with a Stormcaller) = Arcane Circle; a pet with a beast ally, or a pet running (almost) alone = Wildheart; else Mixed. */
export function teamArchetype(team: TeamSnapshot | null | undefined, tags: Record<string, readonly AllyTag[]> = ALLY_TAGS): ArchetypeId {
  if (!team) return 'mixed';
  const route = (team.route ?? '').toLowerCase();
  const n = (t: AllyTag): number => team.allies.reduce((c, id) => c + (Object.hasOwn(tags, id) && tags[id].includes(t) ? 1 : 0), 0);
  if (route.includes('gold')) return 'gilded';
  if (route.includes('tap') || route.includes('crit')) return 'stormblade';
  if (n('tank') >= 1 && n('healer') >= 1) return 'bulwark';
  if (n('ranged') >= 2) return 'skyhunters';
  if (n('melee') >= 2) return 'warband';
  if (n('mage') >= 2 || (n('mage') >= 1 && team.classId === 'stormcaller')) return 'arcane';
  if (team.pet && (n('beast') >= 1 || team.allies.length <= 1)) return 'wildheart';
  return 'mixed';
}
/** 1 -> "1st", 2 -> "2nd", 3 -> "3rd", 4 -> "4th", 11 -> "11th", 21 -> "21st". */
export const ordinal = (n: number): string => { const t = n % 100, o = n % 10; return `${n}${t >= 11 && t <= 13 ? 'th' : o === 1 ? 'st' : o === 2 ? 'nd' : o === 3 ? 'rd' : 'th'}`; };
/** "dragon-sky" -> "Dragon Sky". */
export const prettyId = (id: string): string => id.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

// ---------- clan emblems ----------
export interface EmblemSpec { shape: string; pattern: string; symbol: string; c1: string; c2: string; c3: string }
/** What GET /__clan, invites and the clan board carry (and what the raid reads): a design spec, or an uploaded image's url. */
export type Emblem = { kind: 'design'; spec: EmblemSpec } | { kind: 'image'; url: string };
/** The allowed ids. tools/serve/serve.mjs has the same lists (tests/unit/social.test.ts reads that file and checks they match). */
export const EMBLEM = {
  shapes: ['shield', 'round', 'hex', 'diamond', 'banner', 'kite', 'octagon', 'crest'],
  patterns: ['solid', 'split', 'quartered', 'chevron', 'stars', 'waves', 'stripes', 'dots'],
  symbols: ['wings', 'dragon', 'sword', 'crown', 'flame', 'storm', 'gem', 'mountain', 'star', 'moon', 'sun', 'tower', 'axe', 'key', 'claws', 'eye', 'skull', 'tree', 'tide', 'hammer', 'arrow', 'bolt', 'feather', 'wolf'],
} as const;
export const EMBLEM_PALETTE = ['#e0733a', '#2ec4b6', '#4a7bff', '#9b6bff', '#f5c04a', '#6fcf5a', '#1b2347', '#f4f1e8'] as const;
export const isHex = (s: string): boolean => /^#[0-9a-f]{6}$/i.test(s);
/** The same default the host gives a clan that has no emblem (from the clan id). */
export const defaultEmblem = (id: number): EmblemSpec => ({ shape: EMBLEM.shapes[id % 8], pattern: EMBLEM.patterns[(id * 3) % 8], symbol: EMBLEM.symbols[(id * 5) % 24], c1: EMBLEM_PALETTE[id % 6], c2: EMBLEM_PALETTE[(id + 2) % 6], c3: EMBLEM_PALETTE[7] });
/** A random design (Randomise): colours from the palette, three different ones when it can. */
export function randomEmblem(rnd: () => number = Math.random): EmblemSpec {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length) % a.length];
  const c1 = pick(EMBLEM_PALETTE.slice(0, 6)), c2 = pick(EMBLEM_PALETTE.filter((c) => c !== c1 && c !== EMBLEM_PALETTE[7]));
  return { shape: pick(EMBLEM.shapes), pattern: pick(EMBLEM.patterns), symbol: pick(EMBLEM.symbols), c1, c2, c3: rnd() < 0.5 ? EMBLEM_PALETTE[7] : EMBLEM_PALETTE[6] };
}
/** A spec the host would accept (the same checks), or null. */
export function emblemSpecOk(sp: Partial<EmblemSpec> | null | undefined): sp is EmblemSpec {
  return !!sp && (EMBLEM.shapes as readonly string[]).includes(String(sp.shape)) && (EMBLEM.patterns as readonly string[]).includes(String(sp.pattern)) && (EMBLEM.symbols as readonly string[]).includes(String(sp.symbol)) && [sp.c1, sp.c2, sp.c3].every((c) => typeof c === 'string' && isHex(c));
}

// ---------- messages the UI shows ----------
const ERR: Record<string, string> = {
  taken: 'That name is taken.', rename_used: 'You already used your one name change.', short: 'Too short: use 2 to 16 characters.', long: 'Too long: use 2 to 16 characters.', chars: 'Use letters, numbers, spaces, - and _ only.',
  name_short: 'Clan name: 3 to 20 characters.', name_long: 'Clan name: 3 to 20 characters.', name_chars: 'Clan name: letters, numbers, spaces, - and _ only.',
  tag: 'Tag: 2 to 4 letters or numbers.', name_taken: 'That clan name is taken.', tag_taken: 'That tag is taken.', in_clan: 'Already in a clan.', no_clan: 'You are not in a clan.',
  not_allowed: 'Only the owner or an officer can do that.', no_player: 'No player has that name.', already_member: 'Already in your clan.', invited: 'Already invited.',
  full: 'That clan is full.', too_many_invites: 'Too many pending invites (20).', no_invite: 'That invite is gone.', no_member: 'Not a member of your clan.',
  self: 'Not on yourself.', already_officer: 'Already an officer.', officer_slots_full: 'No officer slots left. The clan perks set how many officers it can have.', too_many_clans: 'This host has reached its clan limit.',
  bad_emblem: 'That emblem is not valid.', bad_image: 'Use a PNG, JPEG or WebP picture.', bad_image_size: 'That picture is too big (512 px at most).', not_clanmate: 'Gifts go to clanmates.', already_gifted: 'You already sent them a gift today.',
  daily_limit: 'You have sent 5 gifts today.', mailbox_full: 'Their mailbox is full.',
};
/** A sentence for a failed call. */
export function failText(f: Fail): string {
  if (f.reason === 'unauth') return 'Log in again on the Skyreach link.';
  if (f.reason === 'off') return 'This works on the shared Skyreach link.';
  if (f.reason === 'offline') return 'Cannot reach the host. Try again.';
  if (f.reason === 'slow') return `Too many tries. Wait ${f.retryAfter ?? 5} s.`;
  return (f.error && ERR[f.error]) || 'The host said no.';
}
// The same rules as the host, so the editor can answer before a round trip. null = fine.
export function nameProblem(raw: string, min: number, max: number): string | null {
  const n = raw.replace(/\s+/g, ' ').trim();
  if (!/^[\p{L}\p{N} _-]*$/u.test(n) || (n && !/[\p{L}\p{N}]/u.test(n))) return 'chars';
  const len = [...n].length;
  return len < min ? 'short' : len > max ? 'long' : null;
}
export const profileProblem = (raw: string): string | null => nameProblem(raw, 2, 16);
export const clanNameProblem = (raw: string): string | null => { const e = nameProblem(raw, 3, 20); return e ? `name_${e}` : null; };
export const tagProblem = (raw: string): string | null => (/^[A-Z0-9]{2,4}$/.test(raw.trim().toUpperCase()) ? null : 'tag');
export const tagged = (tag: string | null | undefined, name: string): string => (tag ? `[${tag}] ${name}` : name);
/** "6 d", "5 h" until an invite lapses. */
export function timeLeft(expiresAt: number, now: number): string {
  const s = Math.max(0, (expiresAt - now) / 1000);
  return s >= 86_400 ? `${Math.floor(s / 86_400)} d` : s >= 3600 ? `${Math.floor(s / 3600)} h` : `${Math.max(1, Math.floor(s / 60))} m`;
}

const UNIT: Record<Metric | 'clans', [string, string]> = {
  bestFloor: ['floor', 'floors'], totalFloors: ['floor', 'floors'], reforges: ['reforge', 'reforges'], bossKills: ['boss', 'bosses'], maxCombo: ['combo', 'combo'], trophyScore: ['trophy point', 'trophy points'],
  gearScore: ['gear', 'gear'], playSeconds: ['', ''], duelRating: ['rating', 'rating'], clans: ['floor', 'floors'],
};
/** "Next: Joe +3 floors" for the HUD chip. gap 0 = tied on the value (they got there first). */
export function rivalText(r: Rival, metric: Metric | 'clans' = 'bestFloor'): string {
  const name = tagged(r.tag, r.displayName ?? r.name ?? '?');
  if (r.gap <= 0) return `Next: ${name} (tied)`;
  const [one, many] = UNIT[metric];
  return `Next: ${name} +${metric === 'playSeconds' ? formatMetric('playSeconds', r.gap) : `${r.gap.toLocaleString('en-US')} ${r.gap === 1 ? one : many}`}`;
}
/** "12 s ago" from a gap in ms (the host's clock for both ends, or the local one for a fetch). */
export function agoText(deltaMs: number): string {
  const s = Math.max(0, Math.round(deltaMs / 1000));
  return s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} m ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86_400)} d ago`;
}
/** A metric value for display: play time as "3 h 20 m", everything else as a number (K above 100,000). */
export function formatMetric(metric: Metric, v: number): string {
  if (metric === 'playSeconds') { const m = Math.floor(v / 60), h = Math.floor(m / 60); return h >= 100 ? `${h} h` : h ? `${h} h ${m % 60} m` : `${m} m`; }
  return v >= 100_000 ? `${Math.round(v / 1000)}K` : v.toLocaleString('en-US');
}

// ---------- the shared store: profile, clan, invites ----------
export interface SocialState { profile: Profile | null; clan: ClanInfo | null; invites: Invite[]; mail: Mail | null; status: 'loading' | 'ready' | 'unauth' | 'off' | 'offline' }
export const SOCIAL_POLL_MS = 30_000;

export class SocialStore {
  readonly state: SocialState = { profile: null, clan: null, invites: [], mail: null, status: 'loading' };
  /** clan tag -> emblem, learned from the clan board, your clan and your invites: chat shows it next to the tag. */
  readonly emblems = new Map<string, Emblem>();
  emblemsVersion = 0;
  private emblemsAt = -Infinity;
  private rivals = new Map<string, { at: number; v: Rival | null }>();
  private listeners = new Set<() => void>();
  private timer: unknown = null;
  private visible = false;
  private seenInvites = new Set<number>();
  private busy: Promise<void> | null = null;

  constructor(private readonly d: ChatDeps) {}

  on(cb: () => void): () => void { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  private emit(): void { for (const cb of this.listeners) cb(); }

  /** Invites the player has not looked at yet (the Chat tab badge counts these). */
  get unseenInvites(): number { return this.state.invites.filter((i) => !this.seenInvites.has(i.clanId)).length; }
  markInvitesSeen(): void { const before = this.unseenInvites; for (const i of this.state.invites) this.seenInvites.add(i.clanId); if (before) this.emit(); }

  /** Page visible: refresh now and every 30 s (invites arrive here). Hidden: stop. */
  setVisible(v: boolean): void {
    if (v === this.visible) return;
    this.visible = v;
    if (this.timer !== null) { this.d.clearTimer(this.timer); this.timer = null; }
    if (v) void this.refresh();
  }
  private schedule(): void {
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = null;
    if (this.visible && this.state.status !== 'unauth' && this.state.status !== 'off') this.timer = this.d.setTimer(() => { this.timer = null; void this.refresh(); }, SOCIAL_POLL_MS);
  }
  /** Profile + clan + incoming invites. One at a time. */
  refresh(): Promise<void> {
    this.busy ??= (async () => {
      const [p, c] = await Promise.all([call<Profile>(this.d, 'GET', '/__profile'), call<{ clan: ClanInfo | null; invites: Invite[] }>(this.d, 'GET', '/__clan')]);
      if (p.ok && typeof p.data.displayName === 'string') {
        this.state.profile = { player: String(p.data.player), displayName: p.data.displayName, tag: typeof p.data.tag === 'string' ? p.data.tag : null, ident: cleanIdent(p.data.ident),
          seasonFrames: Array.isArray(p.data.seasonFrames) ? p.data.seasonFrames.filter((x): x is string => typeof x === 'string') : [] };
      }
      if (c.ok) { this.state.clan = c.data.clan && Array.isArray(c.data.clan.members) ? c.data.clan : null; this.state.invites = Array.isArray(c.data.invites) ? c.data.invites : []; }
      if (c.ok) { this.learn(this.state.clan?.tag, this.state.clan?.emblem); for (const i of this.state.invites) this.learn(i.tag, i.emblem); }
      if (this.state.clan) { const m = await call<Mail>(this.d, 'GET', '/__mail'); if (m.ok && Array.isArray(m.data.gifts)) this.state.mail = m.data; } else if (c.ok) this.state.mail = null;
      const bad = [p, c].find((x): x is Fail => !x.ok);
      this.state.status = !bad ? 'ready' : bad.reason === 'unauth' || bad.reason === 'off' ? bad.reason : 'offline';
      this.busy = null;
      this.emit();
      this.schedule();
    })();
    return this.busy;
  }

  async rename(displayName: string): Promise<Out<string>> {
    const r = await call<{ displayName: string }>(this.d, 'POST', '/__profile', { displayName });
    if (!r.ok) return r;
    if (this.state.profile) this.state.profile = { ...this.state.profile, displayName: r.data.displayName };
    this.emit();
    return { ok: true, data: r.data.displayName };
  }
  /** Equip identity cosmetics (any of portraitId / titleId / nameColorId / seasonFrameId; null clears one). The host validates them again. */
  async setIdentity(patch: Partial<Ident>): Promise<Out<Ident | null>> {
    const r = await call<{ displayName: string; ident?: unknown }>(this.d, 'POST', '/__profile', patch);
    if (!r.ok) return r;
    const ident = cleanIdent(r.data.ident);
    if (this.state.profile) this.state.profile = { ...this.state.profile, ident };
    this.emit();
    return { ok: true, data: ident };
  }
  /** Run a clan action, then re-read the clan so every view agrees with the host. */
  private async act(url: string, body: unknown): Promise<Out<unknown>> {
    const r = await call<unknown>(this.d, 'POST', url, body);
    if (r.ok) await this.refresh();
    return r;
  }
  createClan(name: string, tag: string): Promise<Out<unknown>> { return this.act('/__clan', { name, tag: tag.trim().toUpperCase() }); }
  invite(displayName: string): Promise<Out<unknown>> { return this.act('/__clan/invite', { displayName }); }
  accept(clanId: number): Promise<Out<unknown>> { return this.act('/__clan/accept', { clanId }); }
  decline(clanId: number): Promise<Out<unknown>> { return this.act('/__clan/decline', { clanId }); }
  leave(): Promise<Out<unknown>> { return this.act('/__clan/leave', {}); }
  kick(displayName: string): Promise<Out<unknown>> { return this.act('/__clan/kick', { displayName }); }
  promote(displayName: string): Promise<Out<unknown>> { return this.act('/__clan/promote', { displayName }); }
  /** Owner / officer: set the emblem to a design (the host validates it again). */
  setEmblem(spec: EmblemSpec): Promise<Out<unknown>> { return this.act('/__clan/emblem', { spec }); }
  /** Owner / officer: upload a picture (already cropped and re-encoded by the caller: PNG or WebP, <= 200 KB). */
  async uploadEmblem(blob: Blob): Promise<Out<unknown>> {
    const r = await call<unknown>(this.d, 'POST', '/__clan/emblem', undefined, false, blob);
    if (r.ok) await this.refresh();
    return r;
  }
  /** The player card's data. */
  player(displayName: string): Promise<Out<PlayerInfo>> { return call<PlayerInfo>(this.d, 'GET', `/__player?name=${encodeURIComponent(displayName)}`); }

  // ---------- gifts ----------
  async sendGift(displayName: string): Promise<Out<unknown>> {
    const r = await call<unknown>(this.d, 'POST', '/__gift', { displayName });
    if (r.ok) await this.refreshMail();
    return r;
  }
  /** Take the gifts out of the mailbox (all, or one by id). The claim is final on the host: the caller credits what comes back. */
  async claimMail(id?: string): Promise<Out<{ claimed: Gift[] }>> {
    const r = await call<{ claimed: Gift[] }>(this.d, 'POST', '/__mail/claim', id ? { id } : {});
    if (r.ok) await this.refreshMail();
    return r;
  }
  private async refreshMail(): Promise<void> {
    const m = await call<Mail>(this.d, 'GET', '/__mail');
    if (m.ok && Array.isArray(m.data.gifts)) { this.state.mail = m.data; this.emit(); }
  }

  // ---------- emblems and rival ----------
  private learn(tag: string | undefined, e: Emblem | undefined): void {
    if (!tag || !e) return;
    const old = this.emblems.get(tag);
    if (!old || JSON.stringify(old) !== JSON.stringify(e)) { this.emblems.set(tag, e); this.emblemsVersion++; }
  }
  /** Learn every listed clan's emblem (one clan-board read, at most one a minute): chat calls this when it sees a tag it has no emblem for. */
  async ensureEmblems(): Promise<void> {
    if (this.d.now() - this.emblemsAt < 60_000) return;
    this.emblemsAt = this.d.now();
    const v = this.emblemsVersion;
    const b = await this.clanBoard(); // learns every row's emblem
    if (b.ok && this.emblemsVersion !== v) this.emit();
  }
  /** The player directly above you on `metric` (null at the top, or when you are not on that board). Cached for 20 s. */
  async rival(metric: Metric = 'bestFloor', maxAgeMs = 20_000): Promise<Rival | null> {
    const hit = this.rivals.get(metric);
    if (hit && this.d.now() - hit.at < maxAgeMs) return hit.v;
    const b = await this.board(metric);
    if (!b.ok) return hit?.v ?? null;
    return this.rivals.get(metric)?.v ?? null;
  }

  private etags = new Map<string, { tag: string; data: unknown }>();
  /** A board read with its ETag: when the host says nothing changed (304) you get your previous copy back, `unchanged: true`, and almost no bytes were sent. */
  private async cached<T>(key: string, url: string): Promise<Out<T>> {
    const prev = this.etags.get(key), cond: { ifNoneMatch?: string; etag?: string | null } = { ifNoneMatch: prev?.tag };
    const r = await call<T>(this.d, 'GET', url, undefined, false, undefined, cond);
    if (r.ok && r.unchanged) return prev ? { ok: true, data: prev.data as T, unchanged: true } : { ok: false, reason: 'offline' };
    if (r.ok && cond.etag) this.etags.set(key, { tag: cond.etag, data: r.data });
    return r;
  }
  async board(metric: Metric = 'bestFloor'): Promise<Out<Board>> {
    const r = await this.cached<Board>(`m:${metric}`, metric === 'bestFloor' ? '/__leaderboard' : `/__leaderboard?metric=${metric}`);
    if (r.ok && !Array.isArray(r.data.rows)) return { ok: false, reason: 'off' };
    if (r.ok) this.rivals.set(metric, { at: this.d.now(), v: r.data.rival ?? null });
    return r;
  }
  async clanBoard(): Promise<Out<ClanBoard>> {
    const r = await this.cached<ClanBoard>('clans', '/__leaderboard?view=clans');
    if (r.ok && !Array.isArray(r.data.rows)) return { ok: false, reason: 'off' };
    if (r.ok) for (const row of r.data.rows) this.learn(row.tag, row.emblem);
    return r;
  }
}

// ---------- score reporting ----------
export const REPORT_EVERY_MS = 30_000, REPORT_URGENT_MS = 10_000; // 10 s = the host's own limit of one post per 10 s
/** QA R3-8: the host times its 10 s gap by ARRIVAL, so a post sent exactly 10 s after a slower one lands inside it (429 + a console
 *  error). Every post, the page-hide flush and the first post after a reload included, keeps this much more. */
export const REPORT_GAP_MS = REPORT_URGENT_MS + 1_500;
/** Where the last post's time survives a reload (the host's gap is per player, not per page). */
export interface ScoreMemo { get(): number; set(t: number): void }
/** Posts the player's metrics to the host. Whatever is current is what gets posted, so a retry after an outage carries the newest numbers
 *  and an older score is never replayed over a newer one (the host also keeps each metric's max). When: at most every 30 s while anything
 *  changed; at once (inside the host's 10 s gap) on a new best floor or a Reforge; and from `flush` when the page hides (keepalive). */
export class ScoreReporter {
  private sentKey = '';
  private last = { bestFloor: -1, reforges: -1 };
  private at = -Infinity;
  private retryAt = 0;
  private dead = false;
  constructor(private readonly d: ChatDeps, private readonly best: () => number, private readonly extra: () => ScoreExtra = () => ({}),
    private readonly memo?: ScoreMemo) {
    this.at = memo?.get() ?? -Infinity;
  }

  tick(): Promise<void> {
    const body = this.body();
    if (!body || this.dead || JSON.stringify(body) === this.sentKey) return Promise.resolve();
    const now = this.d.now();
    const urgent = body.bestFloor > this.last.bestFloor || (body.reforges ?? 0) > this.last.reforges;
    if (now < this.retryAt || now - this.at < (urgent ? REPORT_GAP_MS : REPORT_EVERY_MS)) return Promise.resolve();
    return this.post(body, false);
  }
  flush(): Promise<void> {
    const body = this.body();
    // inside the host's gap the post could only be refused: the next tick (or the next page, via the memo) sends the newest numbers
    const now = this.d.now();
    return !body || this.dead || JSON.stringify(body) === this.sentKey || now < this.retryAt || now - this.at < REPORT_GAP_MS ? Promise.resolve() : this.post(body, true);
  }

  private body(): (ScoreExtra & { bestFloor: number }) | null {
    const b = Math.floor(this.best());
    if (!Number.isFinite(b) || b <= 0) return null;
    const x = this.extra(), out: Record<string, unknown> = { bestFloor: b };
    for (const [k, v] of Object.entries(x)) {
      if (k === 'team') { const t = cleanTeam(v); if (t) out.team = t; } // the team behind a new record rides along; the host keeps it only when a record rises
      else if (typeof v === 'string' ? k === 'classId' && /^[a-z]{1,16}$/.test(v) : Number.isFinite(v) && (v as number) >= 0) out[k] = typeof v === 'number' ? Math.floor(v) : v;
    }
    return out as unknown as ScoreExtra & { bestFloor: number };
  }
  private async post(body: ScoreExtra & { bestFloor: number }, keepalive: boolean): Promise<void> {
    const now = this.d.now();
    this.at = now;
    this.memo?.set(now);
    const r = await call<{ accepted?: boolean }>(this.d, 'POST', '/__score', body, keepalive);
    if (r.ok) { this.sentKey = JSON.stringify(body); this.last = { bestFloor: body.bestFloor, reforges: body.reforges ?? 0 }; this.retryAt = 0; } // accepted or ignored by the host: either way not re-sent
    else if (r.reason === 'unauth' || r.reason === 'off') this.dead = true;
    else this.retryAt = now + (r.reason === 'slow' ? (r.retryAfter ?? 10) * 1000 : REPORT_URGENT_MS); // offline or throttled: try again soon, with the then-current numbers
  }
}

/** For a HUD chip: the player directly above you on `metric` (default best floor), cached 20 s. Pair with rivalText(). */
export const rivalInfo = (metric: Metric = 'bestFloor'): Promise<Rival | null> => getSocial().rival(metric);

/** The browser's fetch, clock and timers, in the shape the clients take. */
export const realDeps = (): ChatDeps => ({ fetch: (u, i) => fetch(u, i), now: () => Date.now(), setTimer: (f, ms) => window.setTimeout(f, ms), clearTimer: (t) => window.clearTimeout(t as number) });

let reporting: ScoreReporter | null = null;
/** Start reporting the player's numbers to the host (idempotent). The shell can call this at boot, so reporting never waits for the Ranks
 *  screen to be code-split in; Ranks calls it too, and the second call does nothing. One check per second, no per-frame work. */
export function startScoreReporting(best: () => number, stats?: () => ScoreExtra): void {
  if (reporting) return;
  const KEY = 'sky.scoreAt'; // per-viewer convenience: an unreadable store only costs one early (refused, retried) post
  const memo: ScoreMemo = {
    get: () => { try { const t = Number(localStorage.getItem(KEY)); return Number.isFinite(t) && t > 0 ? t : -Infinity; } catch { return -Infinity; } },
    set: (t) => { try { localStorage.setItem(KEY, String(t)); } catch { /* private mode: the gap still holds within this page */ } },
  };
  const r = (reporting = new ScoreReporter(realDeps(), best, stats, memo));
  window.setInterval(() => { if (!document.hidden) void r.tick(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) void r.flush(); });
}

let shared: SocialStore | null = null;
/** The one store every panel shares. */
export const getSocial = (): SocialStore => (shared ??= new SocialStore(realDeps()));
