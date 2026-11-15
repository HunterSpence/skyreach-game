/**
 * Sky Duels client core (design: docs/design/2026-11-14-sky-duels.md). Pure: no DOM, no Phaser, no Date.now(); every clock,
 * timer and fetch arrives through deps, so tests/unit/pvp*.test.ts drive it in Node.
 * - DuelCore: the one fight engine (live, ghost, Daily Sky Trial, ghost replays), a fixed 10 ms step, deterministic from its
 *   inputs. Its numbers mirror tools/serve/pvp.mjs DUEL (a unit test asserts they agree).
 * - LiveLink: a live duel's netcode (ordered seq posts every ~400 ms, retry the same seq, reconcile HP with the server).
 * - ArenaClient: the badge / Arena poll state machine, backoff, and settlements applied once per id (Ledger) then acked.
 */
import type { Ident } from '../core/identity';
import type { SeasonAward, SeasonTierId } from '../core/achievements';

// ---------- the duel rules (mirror of tools/serve/pvp.mjs) ----------
export const DUEL = {
  ms: 60_000, countdownMs: 3500, hp: 2200, crewDps: 5, tap: 1.4, comboMax: 2.5, comboTaps: 15, comboHoldMs: 1000, comboFadeMs: 500,
  tapsPerSec: 12, tapGapMs: 84, odMult: 1.5, odMs: 6000, odCdMs: 24_000, skyfall: 90, sfCdMs: 20_000,
  strikeBase: 46, strikeEveryMs: 2300, strikeJitterMs: 400, firstHitMs: 2400, doubleGapMs: 260, feintMs: 450, stallMs: 90,
  counter: 30, counterTaps: 3, offBalanceMs: 1200, stunMs: 1200, earlyMs: 450, goodTaken: 0.4, chargeGoodTaken: 0.7,
  reportGraceMs: 1500, graceMs: 10_000, joinMs: 30_000, bankS: 5, ghostAbandonMs: 30_000,
} as const;
export type AttackKind = 'strike' | 'volley' | 'slam' | 'venom' | 'stun' | 'charge';
export type Tier = 'easy' | 'normal' | 'hard';
export type Twist = 'jitter' | 'double' | 'double2' | 'feint' | null;
export type GuardTier = 'perfect' | 'good' | 'whiff' | 'none';
export const TIERS: Record<Tier, { tele: [number, number]; good: number; perfect: number; w: number }> = {
  easy: { tele: [950, 1100], good: 200, perfect: 90, w: 35 }, normal: { tele: [700, 850], good: 150, perfect: 70, w: 45 }, hard: { tele: [400, 550], good: 110, perfect: 55, w: 20 },
};
export const KIND_LABEL: Record<AttackKind, string> = { strike: 'Strike', volley: 'Volley', slam: 'Slam', venom: 'Venom', stun: 'Stun', charge: 'Charge' };
/** A strike one side throws (server-generated; tools/serve/pvp.mjs makeSchedule). Times are duel ms from the start bell. */
export interface Strike {
  n: number; kind: AttackKind; tier: Tier; teleAt: number; hitAt: number; good: number; perfect: number; dmg: number; dot: number; twist: Twist;
  fakeAt?: number; stallAt?: number;
}
export const EMOTES = [
  { id: 'gg', text: 'GG' }, { id: 'nice', text: 'Nice block!' }, { id: 'slow', text: 'Too slow' }, { id: 'wind', text: "Wind's mine" },
  { id: 'again', text: 'Again?' }, { id: 'oof', text: 'Oof' }, { id: 'bring', text: 'Bring it' }, { id: 'high', text: 'Sky-high!' },
] as const;
export type EmoteId = (typeof EMOTES)[number]['id'];
export const EMOTE_GAP_MS = 3000;
export const ELO_K = 32;
export const GEM_TYPES = ['ruby', 'sapphire', 'topaz', 'emerald', 'amethyst', 'diamond'] as const;
export type GemType = (typeof GEM_TYPES)[number];
export const STAKE_CAP = { pct: 0.1, keys: 3, gem: 5 } as const;
export const TRIAL = { hp: 3000, auraDps: 6, mult: 1.15, koBonusPerS: 50, keepDays: 7, top: 20, inputsMax: 8192 } as const;

export const elo = (ra: number, rb: number, score: number): number => ra + ELO_K * (score - 1 / (1 + 10 ** ((rb - ra) / 400)));
export const takenShare = (tier: GuardTier, kind: AttackKind): number => (tier === 'perfect' ? 0 : tier === 'good' ? (kind === 'charge' ? DUEL.chargeGoodTaken : DUEL.goodTaken) : 1);
export const strikeTaken = (s: Strike, tier: GuardTier): number => s.dmg * takenShare(tier, s.kind) + (tier === 'perfect' || tier === 'good' ? 0 : s.dot);

// ---------- contracts with the app ----------
/** The player's duel snapshot, posted on every sync (it drives their ghost and True Power). power = tap damage x 5 + crew DPS. */
export interface DuelStats { classId: string; power: number; crew: string[]; abilities: string[]; bestFloor: number; dragon?: string | null }
/** What the save holds of each stakeable thing. gems: type -> [tier 1 count, tier 2 count]. */
export interface Stakes { gold: number; keys: number; glimmer: number; gems: Partial<Record<GemType, [number, number]>> }
export type StakeKind = 'glory' | 'gold' | 'keys' | 'glimmer' | 'gem';
export interface Stake { kind: StakeKind; amount: number; gem?: GemType; tier?: 1 | 2 }
/** A settle record: delta > 0 credits the stake (a win), < 0 debits it (a loss, clamped at what the save holds), 0 = refund notice. */
export interface Settlement { id: string; duelId: string; outcome: 'win' | 'loss' | 'draw' | 'void'; stake: Stake; delta: number; opponent: string; at: number }
export const GLORY: Stake = { kind: 'glory', amount: 0 };

export interface Cover { gold: number; glimmer: number; keys: number; gems: Partial<Record<GemType, [number, number]>> }
/** Identity (slice-identity): ident = their portrait / title / name colour / season frame; rank = place among rated players (null before a
 *  first duel); peak = best rating ever; streak = current win streak. Older hosts omit them. */
export interface PlayerCard { name: string; classId: string | null; rating: number; w: number; l: number; d: number; bestFloor: number; online: boolean; ghostWagers: boolean; hasGhost: boolean; cover: Cover; power: number;
  ident?: Ident | null; rank?: number | null; peak?: number; streak?: number; crew?: string[] }
/** The current PvP season (4 weeks; the host closes it lazily). tier = the highest tier this season's peak reached (null before one). */
export interface SeasonView { n: number; startsAt: number; endsAt: number; peak: number; games: number; tier: SeasonTierId | null }
export interface ChallengeView {
  id: string; from: string; to: string; mine: boolean; mode: 'fair' | 'true'; stake: Stake; kind: 'live' | 'async'; status: 'pending' | 'countered';
  awaiting: 'me' | 'them'; at: number; expiresAt: number; counterBy: string | null; vs: PlayerCard;
}
export interface HistoryEntry { duelId: string; at: number; vs: string; kind: 'live' | 'ghost'; mode: 'fair' | 'true'; stake: Stake; outcome: 'win' | 'loss' | 'draw' | 'void'; reason: string; ratingDelta: number; ghost: boolean }
export interface SyncView {
  now: number;
  me: { name: string; rating: number; w: number; l: number; d: number; unpaid: boolean; ghostWagers: boolean; escrow: Stake[]; hasSnapshot: boolean;
    rank?: number | null; peak?: number; streak?: number; bestStreak?: number; awards?: SeasonAward[]; season?: SeasonView };
  incoming: ChallengeView[]; outgoing: ChallengeView[];
  duel: { id: string; status: 'waiting' | 'live'; kind: 'live' | 'ghost'; vs: string; joined: boolean; stake: Stake; mode: 'fair' | 'true' } | null;
  settlements: Settlement[]; notices: HistoryEntry[]; history: HistoryEntry[];
}
export interface SideView { name: string; classId: string; crew: string[]; abilities: string[]; dragon: string | null; hp: number; maxHp: number; applied: number; mult: number; ident?: Ident | null; rank?: number | null }
export interface DuelEventView { e: number; at: number; side: 'a' | 'b'; k: 'hit' | 'strike' | 'guard' | 'ability' | 'emote'; amount?: number; taps?: number; n?: number; tier?: GuardTier; id?: string }
export interface DuelView {
  id: string; kind: 'live' | 'ghost'; mode: 'fair' | 'true'; stake: Stake; status: 'waiting' | 'live' | 'done' | 'void'; startAt: number; endAt: number; joinBy: number; seed: number;
  me: SideView & { key: 'a' | 'b'; ackSeq: number; clipped: number }; them: SideView & { ghost: boolean; power: number };
  events: DuelEventView[]; cursor: number;
  result: { winner: 'me' | 'them' | null; reason: string; rating: { me: number; them: number }; hpPct: { me: number; them: number } } | null;
  sched?: { mine: Strike[]; theirs: Strike[] };
}
export interface TrialInfo { day: string; seed: number; hp: number; auraDps: number; warden: DuelStats & { name: string }; sched: Strike[] }
export interface TrialBoardRow { rank: number; name: string; classId: string; score: number; ko: boolean; mine: boolean }
export interface TrialView { now: number; day: string; trial: TrialInfo; me: { played: boolean; score: number | null }; board: TrialBoardRow[] }
export interface TrialGhost { name: string; classId: string; score: number; dealt: number; ko: boolean; inputs: string }

/** Test ids (e2e + the scratch harness). */
export const PVP_TID = {
  arena: 'arena', rating: 'arena-rating', unpaid: 'arena-unpaid', tab: (t: string) => `arena-tab-${t}`, player: 'arena-player', playerName: 'arena-player-name',
  composer: 'arena-composer', mode: (m: string) => `arena-mode-${m}`, stake: (k: string) => `arena-stake-${k}`, amount: 'arena-amount', send: 'arena-send', ghost: 'arena-ghost',
  incoming: 'arena-incoming', outgoing: 'arena-outgoing', accept: 'arena-accept', decline: 'arena-decline', counter: 'arena-counter', cancel: 'arena-cancel',
  toast: 'arena-toast', toastAccept: 'arena-toast-accept', toastView: 'arena-toast-view', history: 'arena-history-row', ghostWagers: 'arena-ghost-wagers',
  trialPlay: 'arena-trial-play', trialRace: 'arena-trial-race', trialRow: 'arena-trial-row', close: 'arena-close',
  duel: 'duel', stage: 'duel-stage', guard: 'duel-guard', od: 'duel-od', sf: 'duel-sf', emote: 'duel-emote', emoteMenu: 'duel-emote-menu', mute: 'duel-mute',
  hpMe: 'duel-hp-me', hpThem: 'duel-hp-them', timer: 'duel-timer', combo: 'duel-combo', callout: 'duel-callout', vs: 'duel-vs',
  result: 'duel-result', resultTitle: 'duel-result-title', resultStake: 'duel-result-stake', resultClose: 'duel-result-close', rematch: 'duel-rematch',
} as const;

// ---------- stakes ----------
export function coverOf(h: Stakes | null | undefined): Cover {
  if (!h) return { gold: 0, glimmer: 0, keys: 0, gems: {} };
  const gems: Cover['gems'] = {};
  for (const g of GEM_TYPES) gems[g] = [Math.min(STAKE_CAP.gem, h.gems[g]?.[0] ?? 0), Math.min(STAKE_CAP.gem, h.gems[g]?.[1] ?? 0)];
  return { gold: Math.floor(h.gold * STAKE_CAP.pct), glimmer: Math.floor(h.glimmer * STAKE_CAP.pct), keys: Math.min(STAKE_CAP.keys, h.keys), gems };
}
const sameStake = (a: Stake, b: Stake): boolean => a.kind === b.kind && (a.kind !== 'gem' || (a.gem === b.gem && a.tier === b.tier));
export interface StakeOption { stake: Stake; max: number; label: string }
/**
 * The stakes both players can cover, each with its max amount: min(my cover, their cover), less what I already promised (escrow).
 * Glory is always first. Never the scarce currency, gear or prestige currencies: they are simply not stake kinds.
 */
export function stakeOptions(mine: Stakes, theirs: Cover | null, escrow: readonly Stake[] = []): StakeOption[] {
  const out: StakeOption[] = [{ stake: GLORY, max: 0, label: 'Glory only' }];
  if (!theirs) return out;
  const me = coverOf(mine);
  const held = (s: Stake, have: number) => have - escrow.filter((e) => sameStake(e, s)).reduce((a, e) => a + e.amount, 0);
  const add = (s: Stake, cap: number, have: number) => { const max = Math.floor(Math.min(cap, held(s, have))); if (max >= 1) out.push({ stake: { ...s, amount: Math.min(max, Math.max(1, s.amount)) }, max, label: stakeName(s) }); };
  add({ kind: 'gold', amount: 1 }, Math.min(me.gold, theirs.gold), mine.gold);
  add({ kind: 'keys', amount: 1 }, Math.min(me.keys, theirs.keys), mine.keys);
  add({ kind: 'glimmer', amount: 1 }, Math.min(me.glimmer, theirs.glimmer), mine.glimmer);
  for (const g of GEM_TYPES) for (const tier of [1, 2] as const) add({ kind: 'gem', amount: 1, gem: g, tier }, Math.min(me.gems[g]?.[tier - 1] ?? 0, theirs.gems[g]?.[tier - 1] ?? 0), mine.gems[g]?.[tier - 1] ?? 0);
  return out;
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export function stakeName(s: Stake): string {
  switch (s.kind) {
    case 'glory': return 'Glory';
    case 'gold': return 'Gold';
    case 'keys': return 'Cache Keys';
    case 'glimmer': return 'Glimmer';
    case 'gem': return `${cap1(s.gem ?? 'gem')} T${s.tier ?? 1}`;
  }
}
export function stakeText(s: Stake, fmt: (n: number) => string = (n) => String(n)): string {
  if (s.kind === 'glory') return 'Glory only';
  if (s.kind === 'keys') return `${fmt(s.amount)} Cache Key${s.amount === 1 ? '' : 's'}`;
  if (s.kind === 'gem') return `${fmt(s.amount)} ${stakeName(s)} gem${s.amount === 1 ? '' : 's'}`;
  return `${fmt(s.amount)} ${stakeName(s)}`;
}
/** Applies a settlement to holdings (pure). A debit never takes a balance below 0. */
export function applyToWallet(w: Stakes, s: Settlement): Stakes {
  const st = s.stake, d = s.delta;
  if (st.kind === 'glory' || d === 0) return w;
  const next: Stakes = { ...w, gems: { ...w.gems } };
  if (st.kind === 'gold') next.gold = Math.max(0, w.gold + d);
  else if (st.kind === 'keys') next.keys = Math.max(0, w.keys + d);
  else if (st.kind === 'glimmer') next.glimmer = Math.max(0, w.glimmer + d);
  else if (st.kind === 'gem' && st.gem) {
    const cur = [...(w.gems[st.gem] ?? [0, 0])] as [number, number], i = (st.tier ?? 1) - 1;
    cur[i] = Math.max(0, cur[i] + d);
    next.gems[st.gem] = cur;
  }
  return next;
}
/** The applied-settlement ids (a ring). The app keeps one in the save; ArenaClient also keeps one so it never calls apply twice. */
export class Ledger {
  private ids: string[];
  constructor(ids: readonly string[] = [], private max = 200) { this.ids = ids.filter((x) => typeof x === 'string').slice(-max); }
  has(id: string): boolean { return this.ids.includes(id); }
  add(id: string): void { if (!this.has(id)) { this.ids.push(id); if (this.ids.length > this.max) this.ids.splice(0, this.ids.length - this.max); } }
  toJSON(): string[] { return [...this.ids]; }
}
/** Apply once: returns true when the save now reflects s (applied now, or already before). */
export function applyOnce(ledger: Ledger, s: Settlement, apply: (s: Settlement) => boolean): boolean {
  if (ledger.has(s.id)) return true;
  if (!apply(s)) return false;
  ledger.add(s.id);
  return true;
}

// ---------- seeded randomness (same as the host's) ----------
export function mulberry32(a: number): () => number {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- the fight engine ----------
export const STEP = 10;
export type InputType = 'tap' | 'guard' | 'od' | 'sf';
export interface DuelInput { t: number; type: InputType }
export interface SideInit { name: string; classId: string; crew: string[]; hp: number; mult: number; crewDps: number; tap: number; od: boolean; sf: boolean }
export type CoreEvent =
  | { k: 'tap'; side: 0 | 1; amount: number; combo: number }
  | { k: 'crew'; side: 0 | 1; amount: number }
  | { k: 'ability'; side: 0 | 1; id: 'overdrive' | 'skyfall'; amount: number }
  | { k: 'counter'; side: 0 | 1; amount: number }
  | { k: 'tele'; side: 0 | 1; s: Strike } // side = the attacker
  | { k: 'strike'; side: 0 | 1; s: Strike; tier: GuardTier; amount: number } // side = the attacker
  | { k: 'guard'; side: 0 | 1; tier: GuardTier | 'locked'; n: number } // side = the defender
  | { k: 'blocked'; side: 0 | 1; why: 'stun' | 'fast' }
  | { k: 'end'; winner: 0 | 1 | null; reason: 'ko' | 'time' };
interface Side {
  hp: number; maxHp: number; mult: number; crewDps: number; tap: number; od: boolean; sf: boolean;
  combo: number; lastTap: number; odLeft: number; odCd: number; sfCd: number; offBal: number; stun: number;
  dealt: number; taken: number; crewAcc: number; perfect: number; good: number; missed: number;
}
export interface CoreCfg {
  me: SideInit; them: SideInit;
  /** Strikes thrown at side 0 (by side 1) and at side 1 (by side 0). */
  atMe: Strike[]; atThem: Strike[];
  durationMs?: number;
  /** Live: side 1's damage and guards come from the server, so the core neither simulates nor resolves them. */
  remote?: boolean;
  /** Scripted inputs (ghost AI, a recorded replay), applied at their step. */
  themInputs?: DuelInput[]; meInputs?: DuelInput[];
}
const EV_CAP = 512;

export class DuelCore {
  t = 0;
  readonly sides: [Side, Side];
  readonly events: CoreEvent[] = [];
  /** Side 0's inputs as applied (the Trial records these). */
  readonly recorded: DuelInput[] = [];
  done = false; winner: 0 | 1 | null = null; reason: 'ko' | 'time' | '' = '';
  /** Per defender: the next unresolved strike, decided tiers, and what each resolved strike took (side 0's feed LiveLink). */
  private next: [number, number] = [0, 0]; private tele: [number, number] = [0, 0];
  private decided: [Map<number, GuardTier>, Map<number, GuardTier>] = [new Map(), new Map()];
  readonly takenBy: Map<number, number> = new Map();
  private queue: DuelInput[] = []; private qi = [0, 0];
  private readonly dur: number;
  constructor(private cfg: CoreCfg) {
    const mk = (s: SideInit): Side => ({ hp: s.hp, maxHp: s.hp, mult: s.mult, crewDps: s.crewDps, tap: s.tap, od: s.od, sf: s.sf, combo: 0, lastTap: -1e9, odLeft: 0, odCd: 0, sfCd: 0, offBal: 0, stun: 0, dealt: 0, taken: 0, crewAcc: 0, perfect: 0, good: 0, missed: 0 });
    this.sides = [mk(cfg.me), mk(cfg.them)];
    this.dur = cfg.durationMs ?? DUEL.ms;
  }
  get atMe(): Strike[] { return this.cfg.atMe; }
  get atThem(): Strike[] { return this.cfg.atThem; }
  comboMult(side: 0 | 1): number { return 1 + (DUEL.comboMax - 1) * Math.min(1, this.sides[side].combo / DUEL.comboTaps); }
  /** A local press for side 0 at duel time atMs (quantised to the step grid, never in the past). */
  press(type: InputType, atMs = this.t + STEP): void {
    if (this.done) return;
    const t = Math.max(this.t + STEP, Math.round(atMs / STEP) * STEP);
    this.queue.push({ t, type });
  }
  setHp(side: 0 | 1, hp: number): void { this.sides[side].hp = Math.max(0, Math.min(this.sides[side].maxHp, hp)); }
  /** Live: the server's result ends the core. */
  end(winner: 0 | 1 | null, reason: 'ko' | 'time'): void { if (!this.done) { this.done = true; this.winner = winner; this.reason = reason; this.emit({ k: 'end', winner, reason }); } }
  /** Runs fixed steps up to duel time toMs (a step costs microseconds, so a stalled tab catches up in one call). */
  advance(toMs: number): void {
    while (!this.done && this.t + STEP <= toMs) this.step();
  }
  private emit(e: CoreEvent): void { if (this.events.length < EV_CAP) this.events.push(e); }
  private step(): void {
    const t = (this.t += STEP);
    // 1. inputs due at this step: side 0's queue (or replay), then side 1's script
    const mine = this.cfg.meInputs;
    if (mine) while (this.qi[0] < mine.length && mine[this.qi[0]].t <= t) this.input(0, mine[this.qi[0]++].type);
    if (this.queue.length) {
      let i = 0;
      for (; i < this.queue.length && this.queue[i].t <= t; i++) { this.recorded.push({ t, type: this.queue[i].type }); this.input(0, this.queue[i].type); }
      if (i) this.queue.splice(0, i);
    }
    const theirs = this.cfg.themInputs;
    if (theirs) while (this.qi[1] < theirs.length && theirs[this.qi[1]].t <= t) this.input(1, theirs[this.qi[1]++].type);
    // 2. passive: crew damage, timers, combo fade
    for (const k of [0, 1] as const) {
      const s = this.sides[k];
      if (!(this.cfg.remote && k === 1) && s.crewDps > 0) {
        const dmg = s.crewDps * s.mult * (s.odLeft > 0 ? DUEL.odMult : 1) * STEP / 1000;
        this.deal(k, dmg);
        s.crewAcc += dmg;
        if (t % 1000 === 0) { this.emit({ k: 'crew', side: k, amount: s.crewAcc }); s.crewAcc = 0; }
      }
      if (s.odLeft > 0) s.odLeft -= STEP;
      if (s.odCd > 0) s.odCd -= STEP;
      if (s.sfCd > 0) s.sfCd -= STEP;
      if (s.offBal > 0) s.offBal -= STEP;
      if (s.stun > 0) s.stun -= STEP;
      if (s.combo > 0 && t - s.lastTap > DUEL.comboHoldMs) s.combo = Math.max(0, s.combo - DUEL.comboTaps * STEP / DUEL.comboFadeMs);
    }
    // 3. telegraphs and strike resolution, per defender
    for (const d of [0, 1] as const) {
      const sched = d === 0 ? this.cfg.atMe : this.cfg.atThem, atk: 0 | 1 = d === 0 ? 1 : 0;
      while (this.tele[d] < sched.length && sched[this.tele[d]].teleAt <= t) this.emit({ k: 'tele', side: atk, s: sched[this.tele[d]++] });
      if (this.cfg.remote && d === 1) continue; // their guards are theirs; the server applies those strikes
      while (this.next[d] < sched.length) {
        const s = sched[this.next[d]], tier = this.decided[d].get(s.n);
        if (tier ? t < s.hitAt : t < s.hitAt + s.good) break;
        this.resolve(d, s, tier ?? 'none');
        this.next[d]++;
      }
    }
    // 4. the end
    if (!this.cfg.remote) {
      const a0 = this.sides[0].hp <= 0, b0 = this.sides[1].hp <= 0;
      if (a0 || b0) this.end(a0 && b0 ? null : a0 ? 1 : 0, 'ko');
      else if (t >= this.dur) {
        const pa = this.sides[0].hp / this.sides[0].maxHp, pb = this.sides[1].hp / this.sides[1].maxHp;
        this.end(Math.abs(pa - pb) <= 0.005 ? null : pa > pb ? 0 : 1, 'time');
      }
    }
  }
  private deal(from: 0 | 1, dmg: number): void {
    const o = this.sides[from === 0 ? 1 : 0];
    this.sides[from].dealt += dmg;
    o.hp = Math.max(0, o.hp - dmg);
  }
  private resolve(d: 0 | 1, s: Strike, tier: GuardTier): void {
    const def = this.sides[d], amount = strikeTaken(s, tier);
    def.hp = Math.max(0, def.hp - amount);
    def.taken += amount;
    if (tier === 'none' || tier === 'whiff') { def.missed++; if (s.kind === 'stun') def.stun = DUEL.stunMs; }
    if (d === 0) this.takenBy.set(s.n, amount);
    this.emit({ k: 'strike', side: d === 0 ? 1 : 0, s, tier, amount });
  }
  private input(k: 0 | 1, type: InputType): void {
    const s = this.sides[k], t = this.t;
    if (type === 'tap') {
      if (s.tap <= 0) return;
      if (s.stun > 0) { this.emit({ k: 'blocked', side: k, why: 'stun' }); return; }
      if (t - s.lastTap < DUEL.tapGapMs) { this.emit({ k: 'blocked', side: k, why: 'fast' }); return; }
      s.lastTap = t;
      s.combo = Math.min(DUEL.comboTaps, s.combo + 1);
      const amount = s.tap * this.comboMult(k) * s.mult * (s.odLeft > 0 ? DUEL.odMult : 1) * (s.offBal > 0 ? 0.5 : 1);
      this.deal(k, amount);
      this.emit({ k: 'tap', side: k, amount, combo: this.comboMult(k) });
      return;
    }
    if (type === 'od') {
      if (!s.od || s.odCd > 0) return;
      s.odLeft = DUEL.odMs; s.odCd = DUEL.odCdMs;
      this.emit({ k: 'ability', side: k, id: 'overdrive', amount: 0 });
      return;
    }
    if (type === 'sf') {
      if (!s.sf || s.sfCd > 0) return;
      s.sfCd = DUEL.sfCdMs;
      const amount = DUEL.skyfall * s.mult;
      this.deal(k, amount);
      this.emit({ k: 'ability', side: k, id: 'skyfall', amount });
      return;
    }
    // guard: judged on this side's own clock against the telegraph it drew
    if (s.offBal > 0) { this.emit({ k: 'guard', side: k, tier: 'locked', n: -1 }); return; }
    const sched = k === 0 ? this.cfg.atMe : this.cfg.atThem;
    let hit: Strike | null = null;
    for (let i = this.next[k]; i < sched.length; i++) {
      const x = sched[i];
      if (x.hitAt - DUEL.earlyMs > t) break;
      if (!this.decided[k].has(x.n) && t <= x.hitAt + x.good) { hit = x; break; }
    }
    let tier: GuardTier = 'whiff';
    if (hit) {
      const dt = Math.abs(t - hit.hitAt);
      tier = dt <= hit.perfect ? 'perfect' : dt <= hit.good ? 'good' : 'whiff';
      this.decided[k].set(hit.n, tier);
    }
    if (tier === 'whiff') s.offBal = DUEL.offBalanceMs;
    if (tier === 'perfect') {
      s.perfect++;
      s.combo = Math.min(DUEL.comboTaps, s.combo + DUEL.counterTaps); s.lastTap = Math.max(s.lastTap, t - DUEL.comboHoldMs + 300);
      const amount = DUEL.counter * s.mult;
      this.deal(k, amount);
      this.emit({ k: 'counter', side: k, amount });
    } else if (tier === 'good') s.good++;
    this.emit({ k: 'guard', side: k, tier, n: hit ? hit.n : -1 });
  }
  /** Decided-but-unresolved and resolved guard tiers for side 0, for the server report. */
  decidedMine(): ReadonlyMap<number, GuardTier> { return this.decided[0]; }
  /** Side 0's strikes resolved so far (index into atMe). */
  resolvedMine(): number { return this.next[0]; }
}

/** Fair Duel and the Trial: everyone on the same numbers. True Power: the server-sent mult. */
export function sideInit(name: string, stats: Pick<DuelStats, 'classId' | 'crew' | 'abilities'>, mode: 'fair' | 'true', mult: number, hp = DUEL.hp): SideInit {
  const fair = mode === 'fair';
  return { name, classId: stats.classId, crew: stats.crew, hp, mult: fair ? 1 : mult, crewDps: DUEL.crewDps, tap: DUEL.tap, od: fair || stats.abilities.includes('overdrive'), sf: fair || stats.abilities.includes('skyfall') };
}

// ---------- the ghost AI: a skilled opponent, deterministic from the duel seed ----------
export const GHOST_SKILL = { perfect: 0.45, good: 0.35 } as const;
export function ghostInputs(seed: number, atGhost: readonly Strike[], abilities: { od: boolean; sf: boolean }, ms = DUEL.ms): DuelInput[] {
  const r = mulberry32(seed ^ 0x9e3779b9), q = (x: number) => Math.max(STEP, Math.round(x / STEP) * STEP), out: DuelInput[] = [];
  let t = 300, burst = 4000 + r() * 3000;
  while (t < ms) {
    out.push({ t: q(t), type: 'tap' });
    t += 140 + r() * 90;
    if (t > burst) { t += 500 + r() * 700; burst = t + 4000 + r() * 3000; }
  }
  for (const s of atGhost) {
    const x = r();
    if (x < GHOST_SKILL.perfect) out.push({ t: q(s.hitAt + (r() * 2 - 1) * s.perfect * 0.6), type: 'guard' });
    else if (x < GHOST_SKILL.perfect + GHOST_SKILL.good) out.push({ t: q(s.hitAt + (r() < 0.5 ? -1 : 1) * (s.perfect + 10 + r() * Math.max(0, s.good - s.perfect - 20))), type: 'guard' });
  }
  const every = (type: InputType, first: number, cd: number) => { for (let at = first; at < ms; at += cd + 500 + r() * 2500) out.push({ t: q(at), type }); };
  if (abilities.od) every('od', 2500 + r() * 3000, DUEL.odCdMs);
  if (abilities.sf) every('sf', 4000 + r() * 4000, DUEL.sfCdMs);
  return out.sort((a, b) => a.t - b.t);
}

// ---------- Trial run recording: decimal step deltas + a letter per input (t tap, g guard, o Overdrive, s Skyfall) ----------
const CODE: Record<InputType, string> = { tap: 't', guard: 'g', od: 'o', sf: 's' };
const TYPE: Record<string, InputType> = { t: 'tap', g: 'guard', o: 'od', s: 'sf' };
export function encodeInputs(inputs: readonly DuelInput[]): string {
  let prev = 0, out = '';
  for (const i of inputs) { const d = Math.max(0, Math.round((i.t - prev) / STEP)); out += (d ? String(d) : '') + CODE[i.type]; prev = i.t; }
  return out;
}
export function decodeInputs(s: string): DuelInput[] {
  const out: DuelInput[] = [];
  let t = 0, num = '';
  for (const c of s) {
    if (TYPE[c]) { t += (num ? Number(num) : 0) * STEP; out.push({ t, type: TYPE[c] }); num = ''; }
    else if (c >= '0' && c <= '9') num += c;
  }
  return out;
}
export const trialScore = (core: DuelCore): number => Math.round(core.sides[0].dealt + (core.winner === 0 && core.reason === 'ko' ? TRIAL.koBonusPerS * Math.max(0, DUEL.ms - core.t) / 1000 : 0));
export function trialCore(trial: TrialInfo, me: Pick<DuelStats, 'classId' | 'crew'>, meInputs?: DuelInput[]): DuelCore {
  return new DuelCore({
    me: { name: 'You', classId: me.classId, crew: me.crew, hp: DUEL.hp, mult: 1, crewDps: DUEL.crewDps, tap: DUEL.tap, od: true, sf: true },
    them: { name: trial.warden.name, classId: trial.warden.classId, crew: trial.warden.crew, hp: trial.hp, mult: 1, crewDps: trial.auraDps, tap: 0, od: false, sf: false },
    atMe: trial.sched, atThem: [], meInputs,
  });
}

// ---------- networking ----------
export type Out<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string; retryAfter?: number };
export interface PvpDeps {
  fetch(url: string, init: { method: string; headers?: Record<string, string>; body?: string; keepalive?: boolean }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
  visible(): boolean;
}
export async function call<T>(deps: Pick<PvpDeps, 'fetch'>, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Out<T>> {
  try {
    const r = await deps.fetch(path, { method, headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined, body: body === undefined ? undefined : JSON.stringify(body) });
    let j: unknown = null;
    try { j = await r.json(); } catch {}
    if (r.ok) return { ok: true, status: r.status, data: j as T };
    const e = (j ?? {}) as { error?: string; retryAfter?: number };
    return { ok: false, status: r.status, error: e.error ?? (r.status === 401 ? 'unauth' : `http_${r.status}`), retryAfter: e.retryAfter };
  } catch { return { ok: false, status: 0, error: 'offline' }; }
}

export const POLL = { badgeMs: 20_000, openMs: 3000, duelMs: 400, maxBackoffMs: 60_000 } as const;
export type ArenaStatus = 'off' | 'loading' | 'ready' | 'offline' | 'unauth';
export interface ArenaHooks {
  stats(): DuelStats; holds(): Stakes;
  /** Apply a settlement to the save and persist it; true = the save reflects it. Called at most once per id by this client. */
  apply(s: Settlement): boolean;
  onSync(v: SyncView): void;
  onStatus?(s: ArenaStatus): void;
  ledger: Ledger;
  saveLedger?(l: Ledger): void;
}
/** The Arena's poll loop: 20 s badge while visible, 3 s with the Arena open or a live challenge out, nothing while hidden or in a duel. */
export class ArenaClient {
  status: ArenaStatus = 'loading';
  view: SyncView | null = null;
  ghostWagers: boolean | null = null;
  private open = false; private inDuel = false; private fails = 0; private timer: unknown = null; private busy = false; private stopped = false;
  private acked = new Set<string>();
  constructor(private deps: PvpDeps, private hooks: ArenaHooks) {}
  start(): void { this.stopped = false; void this.poll(); }
  stop(): void { this.stopped = true; this.clear(); }
  setOpen(on: boolean): void { if (this.open === on) return; this.open = on; if (on) void this.poll(); else this.schedule(); }
  setDuel(on: boolean): void { this.inDuel = on; if (!on) void this.poll(); else this.clear(); }
  onVisible(on: boolean): void { if (on) void this.poll(); else this.clear(); }
  setGhostWagers(on: boolean): void { this.ghostWagers = on; void this.poll(); }
  /** The current delay, for tests and the perf report. */
  interval(): number {
    const fast = this.open || !!this.view?.outgoing.some((c) => c.kind === 'live') || this.view?.duel?.status === 'waiting';
    const base = fast ? POLL.openMs : POLL.badgeMs;
    return this.fails ? Math.min(POLL.maxBackoffMs, base * 2 ** this.fails) : base;
  }
  badge(): number { const v = this.view; return v ? v.incoming.length + v.notices.length : 0; }
  private clear(): void { if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null; } }
  private schedule(): void {
    this.clear();
    if (this.stopped || this.inDuel || !this.deps.visible() || this.status === 'unauth' || this.status === 'off') return;
    this.timer = this.deps.setTimer(() => { this.timer = null; void this.poll(); }, this.interval());
  }
  async poll(): Promise<void> {
    if (this.busy || this.stopped || !this.deps.visible()) return;
    this.busy = true; this.clear();
    try {
      const body: Record<string, unknown> = { stats: this.hooks.stats(), holds: this.hooks.holds() };
      if (this.ghostWagers !== null) body.ghostWagers = this.ghostWagers;
      const r = await call<SyncView>(this.deps, 'POST', '/__pvp/sync', body);
      if (!r.ok) {
        if (r.status === 401) this.setStatus('unauth');
        else if (r.status === 404 && r.error !== 'not_found') this.setStatus('off'); // the host has no Sky Duels module
        else { this.fails++; this.setStatus('offline'); }
        return;
      }
      this.fails = 0;
      this.view = r.data;
      this.setStatus('ready');
      await this.settle(r.data.settlements);
      this.hooks.onSync(r.data);
    } finally { this.busy = false; this.schedule(); }
  }
  private setStatus(s: ArenaStatus): void { if (this.status !== s) { this.status = s; this.hooks.onStatus?.(s); } }
  /** Each settlement reaches the save once (Ledger), then the host is told (ack). A failed ack is retried on the next sync. */
  async settle(list: readonly Settlement[]): Promise<void> {
    const ids: string[] = [];
    for (const s of list) {
      if (this.acked.has(s.id)) continue;
      if (applyOnce(this.hooks.ledger, s, (x) => this.hooks.apply(x))) ids.push(s.id);
    }
    if (!ids.length) return;
    this.hooks.saveLedger?.(this.hooks.ledger);
    const r = await call<{ ok: boolean; unpaid: boolean }>(this.deps, 'POST', '/__pvp/ack', { ids });
    if (r.ok) for (const id of ids) this.acked.add(id);
  }
  async seen(duelIds: string[]): Promise<void> {
    if (!duelIds.length) return;
    await call(this.deps, 'POST', '/__pvp/ack', { seen: duelIds });
    if (this.view) this.view = { ...this.view, notices: this.view.notices.filter((n) => !duelIds.includes(n.duelId)) };
  }
}

/** A live duel's netcode. One request in flight at a time; a failed post is re-sent with the SAME seq (the host ignores a seq it has). */
export interface LiveBatch { seq: number; dealt: number; taps: number; guards: { n: number; tier: GuardTier }[]; ability?: 'overdrive' | 'skyfall'; emote?: EmoteId; since: number }
export class LiveLink {
  view: DuelView;
  /** server clock - local clock, from the latest response (half the round trip added). */
  offset = 0;
  rtt = 0;
  private seq = 0; private inflight: LiveBatch | null = null; private lastPost = -1e9; private posting = false;
  private acc = { dealt: 0, taps: 0, guards: [] as { n: number; tier: GuardTier }[], ability: undefined as LiveBatch['ability'], emote: undefined as EmoteId | undefined };
  private reported = new Set<number>();
  private cursor = 0; private dealtSeen = 0;
  fails = 0;
  constructor(private deps: Pick<PvpDeps, 'fetch' | 'now'>, view: DuelView, private core: DuelCore) { this.view = view; this.cursor = view.cursor; }
  /** Server time now (duel clock = serverNow - startAt). */
  serverNow(): number { return this.deps.now() + this.offset; }
  duelMs(): number { return this.serverNow() - this.view.startAt; }
  ability(id: 'overdrive' | 'skyfall'): void { this.acc.ability = id; }
  /** A post is due (call pump() only then: it is async, so calling it every frame would allocate a promise per frame). */
  due(): boolean { return !this.posting && this.deps.now() - this.lastPost >= POLL.duelMs; }
  emote(id: EmoteId): void { this.acc.emote = id; }
  /** Collects this frame's dealt damage + guard decisions; posts when due. Returns the opponent events of a response, if one arrived. */
  async pump(): Promise<DuelEventView[] | null> {
    const s0 = this.core.sides[0];
    this.acc.dealt += s0.dealt - this.dealtSeen; this.dealtSeen = s0.dealt;
    for (const [n, tier] of this.core.decidedMine()) if (!this.reported.has(n)) { this.reported.add(n); this.acc.guards.push({ n, tier }); }
    const atMe = this.core.atMe;
    for (let i = 0; i < this.core.resolvedMine(); i++) if (!this.reported.has(atMe[i].n)) { this.reported.add(atMe[i].n); this.acc.guards.push({ n: atMe[i].n, tier: 'none' }); }
    if (this.posting || this.deps.now() - this.lastPost < POLL.duelMs) return null;
    if (!this.inflight) {
      this.inflight = { seq: ++this.seq, dealt: this.acc.dealt, taps: this.acc.taps, guards: this.acc.guards, ability: this.acc.ability, emote: this.acc.emote, since: this.cursor };
      this.acc = { dealt: 0, taps: 0, guards: [], ability: undefined, emote: undefined };
    } else this.inflight.since = this.cursor;
    this.posting = true; this.lastPost = this.deps.now();
    const t0 = this.deps.now();
    const r = await call<{ now: number; duel: DuelView }>(this.deps, 'POST', `/__pvp/duel/${this.view.id}/act`, this.inflight);
    this.posting = false;
    if (!r.ok) { this.fails++; return null; } // the same batch goes again next time
    this.fails = 0;
    const t1 = this.deps.now();
    this.rtt = t1 - t0; this.offset = r.data.now + this.rtt / 2 - t1;
    if (r.data.duel.me.ackSeq >= this.inflight.seq) this.inflight = null;
    return this.accept(r.data.duel);
  }
  /** Taps since the last post (for the opponent's view of my swings). */
  countTap(): void { this.acc.taps++; }
  /** Folds a server view in: HP = server HP less what the host has not seen yet. Returns the new opponent events. */
  accept(v: DuelView): DuelEventView[] {
    const ev = v.events.filter((e) => e.e > this.cursor);
    this.cursor = Math.max(this.cursor, v.cursor);
    this.view = { ...v, sched: v.sched ?? this.view.sched };
    const unacked = (this.inflight && this.inflight.seq > v.me.ackSeq ? this.inflight.dealt : 0) + this.acc.dealt + (this.core.sides[0].dealt - this.dealtSeen);
    this.core.setHp(1, v.them.hp - unacked);
    let pend = 0;
    for (const [n, taken] of this.core.takenBy) if (n >= v.me.applied) pend += taken;
    this.core.setHp(0, v.me.hp - pend);
    if (v.result && !this.core.done) this.core.end(v.result.winner === 'me' ? 0 : v.result.winner === 'them' ? 1 : null, v.result.reason === 'ko' ? 'ko' : 'time');
    return ev;
  }
}
