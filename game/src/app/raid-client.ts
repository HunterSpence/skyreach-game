/** Sky Siege client (contract: tools/serve/raid.mjs header; design: docs/design/2026-11-14-sky-siege.md).
 *  Pure: `fetch`, the clock and the RNG are injected, so tests/unit/raid.test.ts drives it with fakes. No DOM here.
 *  The rules (multipliers, caps, poll rates) come from the server's state; nothing here re-states them. */
import { formatNumber } from '../core/codec';
import { K } from '../core/balance';

// ---------- shapes (what GET /__raid/state answers) ----------
export type PartId = 'plating' | 'frame' | 'heartstone';
export const PART_IDS: readonly PartId[] = ['plating', 'frame', 'heartstone'];
/** The fight's input, wired from the game view at merge. */
export interface RaidStats { tapDamage: number; crewDps: number; critChance: number; critMult: number; classId: string; displayName: string; bestFloor: number }
/** Reward items. gold = minutes of the player's current gold income · embers · clanCoins (server wallet) · gearKey (pending until
 *  wave 2's gear system maps keys to chests; the server keeps the tally in `keys`) · badge (cosmetic). */
export type RewardItem =
  | { kind: 'gold'; minutes: number }
  | { kind: 'embers'; amount: number }
  | { kind: 'clanCoins'; amount: number }
  | { kind: 'gearKey'; rarity: 'common' | 'rare' | 'epic'; amount: number }
  | { kind: 'gem'; tier: number; amount: number }
  | { kind: 'skyhearts'; amount: number }
  | { kind: 'badge'; id: 'topClimber' | 'skybreaker' };
export interface Mail { id: string; at: number; kind: 'cache' | 'rally' | 'top' | 'sky' | 'shop' | 'star'; title: string; items: RewardItem[]; claimedAt: number | null }
export interface StarGoal { id: string; label: string; metric: 'charges' | 'parts' | 'clears'; at: number; value: number; done: boolean; items: RewardItem[] }
export interface PartView { id: PartId; name: string; max: number; hp: number }
export interface SiegeView {
  id: string; tier: number; name: string; weather: string; startedAt: number; endsAt: number; soundedBy: string;
  hpMax: number; hp: number; parts: PartView[]; current: PartId | null; breaks: { part: PartId; by: string; at: number }[];
}
export interface RaidRules {
  attackSeconds: number; batchSeconds: number; pollAttackMs: number; pollLobbyMs: number; tapsPerSecondMax: number;
  comboMax: number; comboStep: number; comboWindowMs: number; harmony: number;
  classPart: Record<string, Record<PartId, number>>; partShare: Record<PartId, number>; cacheShares: number[]; coinCap: number;
}
export interface Weather { id: string; name: string; text: string; tap: Record<PartId, number>; crew: Record<PartId, number> }
export interface BoardRow { displayName: string; classId: string | null; damage: number; attacks: number; share: number; me?: boolean }
export interface FeedItem { seq: number; displayName: string; classId: string | null; amount: number; crit: boolean; part: PartId | null; at: number }
export type GhostHit = [ms: number, amount: number, crit: 0 | 1];
export interface Ghost { displayName: string; classId: string | null; at: number; total: number; hits: GhostHit[] }
export interface ShopItem { id: string; name: string; text: string; price: number; limit: number; bought: number; items: RewardItem[] }
export interface Altitude { level: number; xp: number; levelAt: number; nextAt: number | null; memberCap: number; officerSlots: number; today: number; dailyCap: number }
export interface Recap { id: string; tier: number; name: string; weather: string; status: 'cleared' | 'expired'; endedAt: number; hpMax: number; board: BoardRow[]; topClimber: string | null; skybreaker: string | null }
export interface RaidState {
  serverTime: number; player: string; displayName: string; clanId: number | string | null;
  role: 'owner' | 'officer' | 'member' | null; canSound: boolean;
  rules: RaidRules; week: { index: number; endsAt: number }; weather: Weather;
  horns: { held: number; max: number; refillAt: number } | null;
  tier: { next: number; maxCleared: number; max: number } | null;
  charges: { left: number; cap: number; refillAt: number } | null;
  siege: SiegeView | null; board: BoardRow[];
  caches: { reached: number; damage: number; track: { i: number; share: number; at: number; items: RewardItem[] }[] } | null;
  attackers: { displayName: string; classId: string | null; since: number }[];
  feed: { seq: number; items: FeedItem[] };
  mail: Mail[]; coins: number; keys: Record<string, number>; badges: { topClimber: number; skybreaker: number }; bestAttack: number;
  shop: ShopItem[]; altitude: Altitude | null; stars: { week: number; goals: StarGoal[] } | null; last: Recap | null; myAttack: { id: string; endsAt: number } | null;
}
export interface AttackRecap { attackId: string; damage: number; taps: number; capped: boolean; broke: PartId[]; caches: number; cleared: boolean; finalBlow: boolean; rank: number; record: boolean; best: number }
export interface Batch { attackId: string; seq: number; taps: number; tap: number; crew: number; hits: GhostHit[] }
export interface HitAnswer { applied: number; capped: boolean; dup: boolean; harmony?: boolean; siege: SiegeView | null; last: Recap | null }

// ---------- network (never throws) ----------
export type Fail = { ok: false; reason: 'unauth' | 'off' | 'offline' | 'slow' | 'busy' | 'rejected'; error?: string; status?: number; body?: Record<string, unknown> };
export type Out<T> = { ok: true; data: T } | Fail;
export interface RaidDeps { fetch: (url: string, init?: RequestInit) => Promise<Response>; base?: string }

export function raidApi(d: RaidDeps) {
  const base = d.base ?? '/__raid';
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Out<T>> {
    let r: Response;
    try {
      r = await d.fetch(base + path, { method, credentials: 'same-origin', cache: 'no-store',
        ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    } catch { return { ok: false, reason: 'offline' }; }
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (r.ok && j) return { ok: true, data: j as T };
    if (r.status === 401) return { ok: false, reason: 'unauth', status: 401 };
    if (r.status === 404 && (!j || j.error === 'no_raid' || j.error === 'not_found')) return { ok: false, reason: 'off', status: 404 };
    if (r.status === 429) return { ok: false, reason: 'slow', status: 429 };
    if (r.status === 503 || r.status >= 500) return { ok: false, reason: 'busy', status: r.status, error: typeof j?.error === 'string' ? j.error : undefined };
    return { ok: false, reason: 'rejected', status: r.status, error: typeof j?.error === 'string' ? j.error : undefined, body: j ?? undefined };
  }
  return {
    state: (after = 0, attack?: string) => call<RaidState>('GET', `/state?after=${after}${attack ? `&attack=${encodeURIComponent(attack)}` : ''}`),
    horn: (stats: RaidStats) => call<{ siege: SiegeView; horns: number }>('POST', '/horn', { stats }),
    start: (stats: RaidStats) => call<{ attack: { id: string; startedAt: number; endsAt: number; stats: RaidStats }; ghost: Ghost | null; state: RaidState }>('POST', '/attack/start', { stats }),
    hit: (b: Batch) => call<HitAnswer>('POST', '/attack/hit', b),
    end: (b: Batch) => call<{ recap: AttackRecap; dup?: boolean; state: RaidState }>('POST', '/attack/end', b),
    claim: (ids?: string[]) => call<{ claimed: { id: string; items: RewardItem[] }[]; already: { id: string; items: RewardItem[] }[]; blocked: { id: string; reason: string }[]; coins: number }>('POST', '/claim', ids ? { ids } : {}),
    shop: (item: string) => call<{ mail: Mail; coins: number }>('POST', '/shop', { item }),
  };
}
export type RaidApi = ReturnType<typeof raidApi>;

// ---------- the 30 s fight (client-simulated from real stats; the server bounds and applies it) ----------
export interface TapResult { raw: number; eff: number; crit: boolean; combo: number; part: PartId | null }
const HIT_SAMPLE = 40;

export class AttackSim {
  readonly startMs: number;
  combo = 0;
  maxCombo = 0;
  taps = 0;
  totalEff = 0;
  private lastTap = -Infinity;
  private recent: number[] = []; // ring of the last `tapsPerSecondMax` tap times
  private ri = 0;
  private acc = { taps: 0, tap: 0, crew: 0 };
  private hits: GhostHit[] = [];
  private seen = 0; // hits offered to the sample this batch (reservoir)
  private seq = 0;
  /** Parts as the server last said, minus this client's damage the server has not answered yet. */
  private server: PartView[];
  private curEff = 0; // predicted effective damage since the last batch
  private sent = new Map<number, number>(); // seq -> predicted effective damage the server has not answered yet
  private sentSum = 0;
  constructor(readonly stats: RaidStats, readonly rules: RaidRules, readonly weather: Weather, parts: PartView[], startMs: number, readonly attackId = '', private rng: () => number = Math.random) {
    this.startMs = startMs;
    this.server = parts.map((p) => ({ ...p }));
  }
  get durationMs(): number { return this.rules.attackSeconds * 1000; }
  timeLeft(now: number): number { return Math.max(0, this.startMs + this.durationMs - now) / 1000; }
  over(now: number): boolean { return now >= this.startMs + this.durationMs; }
  /** The part the next hit lands on (predicted). */
  part(): PartId | null { // per tap: no allocation
    let d = this.pendingEff();
    for (const p of this.server) { if (p.hp > d) return p.id; d -= p.hp; }
    return null;
  }
  mult(kind: 'tap' | 'crew', part: PartId | null): number {
    if (!part) return 0;
    return (this.rules.classPart[this.stats.classId]?.[part] ?? 1) * (this.weather[kind]?.[part] ?? 1);
  }
  comboMult(): number { return Math.min(this.rules.comboMax, 1 + this.rules.comboStep * Math.max(0, this.combo - 1)); }
  /** One tap at `now` (ms). null when the fight is over or the tap is past the counted rate (20/s). */
  tap(now: number): TapResult | null {
    if (this.over(now) || now < this.startMs) return null;
    const cap = this.rules.tapsPerSecondMax;
    if (this.recent.length >= cap && now - this.recent[this.ri] < 1000) return null; // the oldest of the last 20 is < 1 s old
    if (this.recent.length < cap) this.recent.push(now); else this.recent[this.ri] = now;
    this.ri = (this.ri + 1) % cap;
    this.combo = now - this.lastTap <= this.rules.comboWindowMs ? this.combo + 1 : 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.lastTap = now;
    const crit = this.rng() < this.stats.critChance;
    const raw = this.stats.tapDamage * (crit ? this.stats.critMult : 1) * this.comboMult();
    const part = this.part(), eff = raw * this.mult('tap', part);
    this.acc.taps++; this.acc.tap += raw; this.taps++;
    this.note(eff);
    this.offer([Math.round(now - this.startMs), eff, crit ? 1 : 0]);
    return { raw, eff, crit, combo: this.combo, part };
  }
  /** Crew damage for `dt` seconds (clamped to the fight's end). Returns the predicted effective damage. */
  crew(dt: number, now: number): number {
    const end = this.startMs + this.durationMs;
    const sec = Math.max(0, Math.min(dt, (end - (now - dt * 1000)) / 1000));
    if (sec <= 0) return 0;
    const raw = this.stats.crewDps * sec, eff = raw * this.mult('crew', this.part());
    this.acc.crew += raw;
    this.note(eff);
    return eff;
  }
  private note(eff: number): void { this.totalEff += eff; this.curEff += eff; }
  private offer(h: GhostHit): void { // reservoir sample: an even spread over the batch, at most 40
    this.seen++;
    if (this.hits.length < HIT_SAMPLE) this.hits.push(h);
    else { const j = Math.floor(this.rng() * this.seen); if (j < HIT_SAMPLE) this.hits[j] = h; }
  }
  /** Nothing to send since the last batch (a hidden page: no frames, no taps). */
  idle(): boolean { return this.acc.taps === 0 && this.acc.tap === 0 && this.acc.crew === 0; }
  /** Everything since the last batch, as the next batch (seq + 1). */
  take(): Batch {
    const b: Batch = { attackId: this.attackId, seq: ++this.seq, taps: this.acc.taps, tap: this.acc.tap, crew: this.acc.crew, hits: this.hits.sort((x, y) => x[0] - y[0]) };
    this.sent.set(b.seq, this.curEff); this.sentSum += this.curEff;
    this.acc = { taps: 0, tap: 0, crew: 0 }; this.hits = []; this.seen = 0; this.curEff = 0;
    return b;
  }
  /** The server answered batch `seq` (answers come in order): its parts are the truth; later damage stays predicted. */
  ack(seq: number, parts: PartView[] | null): void {
    for (const [k, v] of this.sent) if (k <= seq) { this.sent.delete(k); this.sentSum -= v; }
    if (!this.sent.size) this.sentSum = 0; // no float drift once everything is answered
    if (parts) this.setServer(parts);
  }
  /** Server truth from a poll (other players' damage), keeping our unanswered damage predicted. */
  setServer(parts: PartView[]): void { this.server = parts.map((p) => ({ ...p })); }
  pendingEff(): number { return Math.max(0, this.curEff + this.sentSum); }
  parts(): PartView[] {
    let d = this.pendingEff();
    return this.server.map((p) => { const take = Math.min(p.hp, Math.max(0, d)); d -= take; return { ...p, hp: p.hp - take }; });
  }
}

// ---------- the Colossus strikes back (Hunter order 115): GIANT SLAM + two other moves, blocked with GUARD; 0 HP = down, no revive ----------
export type BossMoveId = 'slam' | 'sweep' | 'shards';
/** dmg = the share of the party's HP one open landing takes; good = the share a GOOD block still takes (PERFECT takes none). */
// QA round 2 (N11): open hits took a fresh party down in ~10 s; now ~0.16 HP left after a 30 s attack with no Guard (Guard extends it).
export const BOSS_MOVES: Record<BossMoveId, { name: string; teleMs: number; dmg: number; good: number; hits: number; gapMs: number }> = {
  slam: { name: 'GIANT SLAM', teleMs: 1400, dmg: 0.14, good: 0.06, hits: 1, gapMs: 0 },
  sweep: { name: 'TAIL SWEEP', teleMs: 800, dmg: 0.07, good: 0.35, hits: 1, gapMs: 0 },
  shards: { name: 'SHARD RAIN', teleMs: 900, dmg: 0.03, good: 0.35, hits: 3, gapMs: 380 },
};
/** One landing, in ms since the fight began. A multi-hit move's later landings wind up from the previous one; `first` starts a move. */
export interface BossStrike { move: BossMoveId; teleAt: number; hitAt: number; first: boolean }
/** The attack's strikes, deterministic from the seed (the attack id): a GIANT SLAM every other move, a sweep or shard rain between. */
export function bossPlan(seed: string, durationMs: number): BossStrike[] {
  let a = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out: BossStrike[] = [];
  for (let t = 3000, n = 0; ; n++) {
    const move: BossMoveId = n % 2 === 0 ? 'slam' : rnd() < 0.5 ? 'sweep' : 'shards', m = BOSS_MOVES[move];
    const end = t + m.teleMs + (m.hits - 1) * m.gapMs;
    if (end > durationMs - 600) break;
    for (let i = 0; i < m.hits; i++) out.push({ move, teleAt: i ? t + m.teleMs + (i - 1) * m.gapMs : t, hitAt: t + m.teleMs + i * m.gapMs, first: i === 0 });
    t = end + 1800 + rnd() * 1000;
  }
  return out;
}
export type GuardResult = 'perfect' | 'good' | 'whiff' | 'locked';
export type DefenseEvent = { k: 'land'; s: BossStrike; tier: 'perfect' | 'good' | 'none'; taken: number; hp: number } | { k: 'down' };
/** The player's party against the strikes: GUARD within the core's easy windows of a landing blocks it (one press, one landing);
 *  a press near nothing is a whiff and locks GUARD for K.offBalance s. An open landing waits out the late window, then hits. */
export class RaidDefense {
  hp = 1;
  down = false;
  private next = 0;
  private lockUntil = -Infinity;
  private blocked = new Map<BossStrike, 'perfect' | 'good'>();
  constructor(readonly strikes: BossStrike[], private win: { perfect: number; good: number } = K.guardTiers.easy) {}
  /** The landing winding up at t (ms since the start), not yet blocked or landed: what the telegraph draws. */
  current(t: number): BossStrike | null {
    for (let i = this.next; i < this.strikes.length; i++) { const s = this.strikes[i]; if (s.teleAt > t) return null; if (!this.blocked.has(s)) return s; }
    return null;
  }
  guard(t: number): { tier: GuardResult; s: BossStrike | null } | null {
    if (this.down) return null;
    if (t < this.lockUntil) return { tier: 'locked', s: null };
    const good = this.win.good * 1000, perfect = this.win.perfect * 1000;
    for (let i = this.next; i < this.strikes.length; i++) {
      const s = this.strikes[i], d = Math.abs(t - s.hitAt);
      if (s.hitAt - good > t) break;
      if (this.blocked.has(s) || d > good + 1e-6) continue;
      const tier = d <= perfect + 1e-6 ? 'perfect' : 'good';
      this.blocked.set(s, tier);
      return { tier, s };
    }
    this.lockUntil = t + K.offBalance * 1000;
    return { tier: 'whiff', s: null };
  }
  step(t: number): DefenseEvent[] {
    const out: DefenseEvent[] = [];
    while (!this.down && this.next < this.strikes.length) {
      const s = this.strikes[this.next], b = this.blocked.get(s);
      if (t < s.hitAt + (b ? 0 : this.win.good * 1000)) break; // a blocked landing resolves on time
      this.next++;
      const m = BOSS_MOVES[s.move], taken = b === 'perfect' ? 0 : b === 'good' ? m.dmg * m.good : m.dmg;
      this.hp = Math.max(0, this.hp - taken);
      out.push({ k: 'land', s, tier: b ?? 'none', taken, hp: this.hp });
      if (this.hp <= 1e-9) { this.hp = 0; this.down = true; out.push({ k: 'down' }); }
    }
    return out;
  }
}

/** Sends batches strictly in order; a failed batch is retried with the SAME seq (the server ignores a seq it has seen),
 *  so a lost response never double-counts and a lost request is never skipped. */
export class BatchSender {
  private q: Batch[] = [];
  private busy: Promise<void> | null = null;
  errors = 0;
  constructor(private send: (b: Batch) => Promise<Out<HitAnswer>>, private onAnswer: (a: HitAnswer, b: Batch) => void, private wait: (ms: number) => Promise<void>, private maxTries = 4) {}
  push(b: Batch): Promise<void> { this.q.push(b); return this.flush(); }
  get queued(): number { return this.q.length; }
  /** Drains the queue (one request at a time). */
  flush(): Promise<void> {
    this.busy ??= (async () => {
      while (this.q.length) {
        const b = this.q[0];
        let tries = 0;
        for (;;) {
          const r = await this.send(b);
          if (r.ok) { this.errors = 0; this.onAnswer(r.data, b); break; }
          if (r.reason === 'rejected') break; // settled / no_attack: retrying cannot help
          this.errors++;
          if (++tries >= this.maxTries) break;
          await this.wait(backoff(500, tries));
        }
        this.q.shift();
      }
      this.busy = null;
    })();
    return this.busy;
  }
}

// ---------- polling, badges, mail ----------
/** Exponential backoff: base x 2^errors, at most 60 s. */
export const backoff = (base: number, errors: number): number => Math.min(60_000, base * 2 ** Math.max(0, errors));
/** The next poll delay: 1.5 s during an attack (presence), the lobby's slower refresh while the screen is open, and a
 *  slow badge check otherwise. The caller never polls while the page is hidden. */
export function pollDelay(mode: 'attack' | 'lobby' | 'badge', rules: Pick<RaidRules, 'pollAttackMs'> | null, errors: number): number {
  const base = mode === 'attack' ? rules?.pollAttackMs ?? 1500 : mode === 'lobby' ? LOBBY_POLL_MS : BADGE_POLL_MS;
  return backoff(base, errors);
}
export const LOBBY_POLL_MS = 10_000, BADGE_POLL_MS = 60_000;

/** The tab badge: unclaimed mail + 1 if you can attack now + 1 if you can sound a Horn. */
export function badgeCount(s: RaidState | null): number {
  if (!s) return 0;
  return s.mail.filter((m) => !m.claimedAt).length + (s.siege && (s.charges?.left ?? 0) > 0 ? 1 : 0) + (s.canSound ? 1 : 0);
}

/** Mail ids already applied to this device's save (a lost claim response is applied once on retry, never twice). */
export class AppliedMail {
  private ids: string[];
  constructor(private store: { get(): string | null; set(v: string): void }, private max = 300) {
    let v: unknown = [];
    try { v = JSON.parse(store.get() ?? '[]'); } catch { v = []; }
    this.ids = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }
  has(id: string): boolean { return this.ids.includes(id); }
  /** The items to give the game from a claim answer (claimed + already), each mail at most once. */
  take(res: { claimed: { id: string; items: RewardItem[] }[]; already: { id: string; items: RewardItem[] }[] }): RewardItem[] {
    const out: RewardItem[] = [];
    for (const m of [...res.claimed, ...res.already]) {
      if (this.has(m.id)) continue;
      this.ids.push(m.id);
      out.push(...m.items);
    }
    if (this.ids.length > this.max) this.ids = this.ids.slice(-this.max);
    try { this.store.set(JSON.stringify(this.ids)); } catch { /* storage full or blocked: the server's claimedAt still holds */ }
    return out;
  }
}

/** Feed items not shown yet (seq > last). */
export class FeedCursor {
  after = 0;
  take(feed: { seq: number; items: FeedItem[] } | undefined): FeedItem[] {
    if (!feed) return [];
    if (feed.seq < this.after) this.after = 0; // the host restarted: its counter began again
    const out = feed.items.filter((x) => x.seq > this.after);
    this.after = Math.max(this.after, feed.seq);
    return out;
  }
}

/** Replays a ghost's hits on the fight's own clock. */
export class GhostPlayer {
  private i = 0;
  constructor(readonly ghost: Ghost) { ghost.hits.sort((a, b) => a[0] - b[0]); }
  due(elapsedMs: number): GhostHit[] {
    const h = this.ghost.hits, out: GhostHit[] = [];
    while (this.i < h.length && h[this.i][0] <= elapsedMs) out.push(h[this.i++]);
    return out;
  }
}

// ---------- view helpers ----------
export function cacheProgress(s: RaidState): { reached: number; total: number; next: { i: number; at: number; progress: number } | null } {
  const c = s.caches;
  if (!c) return { reached: 0, total: s.rules.cacheShares.length, next: null };
  const n = c.track[c.reached];
  const prev = c.reached > 0 ? c.track[c.reached - 1].at : 0;
  return { reached: c.reached, total: c.track.length, next: n ? { i: n.i, at: n.at, progress: Math.max(0, Math.min(1, (c.damage - prev) / Math.max(1e-9, n.at - prev))) } : null };
}
export const fmt = (n: number): string => formatNumber(Math.max(0, n));
/** Exact digits while they are readable (shared-progress bars: "4,606,461 / 4,700,000"); the short form past 1e12. */
export const exact = (n: number): string => (n < 1e12 ? Math.round(Math.max(0, n)).toLocaleString('en-US') : fmt(n));
/** Plates left on the Plating (the art has 5); the fight shows it in a circle, red at 3 or fewer. */
export const platesLeft = (hp: number, max: number): number => (max > 0 && hp > 0 ? Math.ceil((5 * hp) / max - 1e-9) : 0);
export const pct = (x: number): string => (x >= 0.1 ? `${Math.round(x * 100)}%` : `${(Math.round(x * 1000) / 10).toFixed(1)}%`);
export function rewardText(i: RewardItem): string {
  switch (i.kind) {
    case 'gold': return `${i.minutes} min of gold`;
    case 'embers': return `+${i.amount} Ember${i.amount === 1 ? '' : 's'}`;
    case 'clanCoins': return `+${i.amount} Clan Coins`;
    case 'gearKey': return `${i.amount > 1 ? `${i.amount} ` : ''}${i.rarity} gear cache${i.amount > 1 ? 's' : ''} + key${i.amount > 1 ? 's' : ''}`;
    case 'gem': return `${i.amount} tier-${i.tier} gem${i.amount === 1 ? '' : 's'}`;
    case 'skyhearts': return `+${i.amount} Skyheart${i.amount === 1 ? '' : 's'}`;
    case 'badge': return i.id === 'topClimber' ? 'Top Climber badge' : 'Skybreaker badge';
  }
}
export const CLASS_NAME: Record<string, string> = { breaker: 'Breaker', captain: 'Captain', seeker: 'Seeker', stormcaller: 'Stormcaller' };
/** The class that hits this part hardest (from the server's table), for the lobby's "who should go now" hint. */
export function bestClassFor(part: PartId | null, rules: RaidRules): string | null {
  if (!part) return null;
  let best: string | null = null, m = 0;
  for (const [c, t] of Object.entries(rules.classPart)) if (t[part] > m) { m = t[part]; best = c; }
  return best;
}

// ---------- test ids (here, not in ui/raid.ts, so e2e specs import them without pulling in CSS) ----------
export const RAID_TID = {
  panel: 'raid-panel', note: 'raid-note', emblem: 'raid-emblem', boss: 'raid-boss', part: (id: PartId): string => `raid-part-${id}`, weather: 'raid-weather',
  charges: 'raid-charges', attack: 'raid-attack', horn: 'raid-horn', watch: 'raid-watch', live: 'raid-live', board: 'raid-board', row: 'raid-row',
  track: 'raid-track', stars: 'raid-stars', mail: 'raid-mail', mailRow: 'raid-mail-row', claim: 'raid-claim', claimAll: 'raid-claim-all',
  altitude: 'raid-altitude', coins: 'raid-coins', buy: (id: string): string => `raid-buy-${id}`, last: 'raid-last', toast: 'raid-toast',
  fight: 'raid-fight', fightPart: (id: PartId): string => `raid-fight-part-${id}`, fightHp: 'raid-fight-hp', myDamage: 'raid-my-damage',
  harmony: 'raid-harmony', with: 'raid-with', results: 'raid-results', back: 'raid-back', leave: 'raid-leave', keepWatching: 'raid-keep-watching',
  guard: 'raid-guard', party: 'raid-party', chest: 'raid-chest', chestClaim: 'raid-chest-claim',
} as const;
