/**
 * Live-ops time, daily/weekly quests, the 28-day login calendar and the weekly trader (v0.2 slice-gear, design §7).
 * The time rule (§7.1): the host's time when online, else the device clock never below the high-water mark; resets happen
 * only when the local day key RISES, so moving the clock back (or flying west) changes nothing.
 */
import type { Rng } from './api';
import * as D from './gear-data';
import type { GearCtx, GearEvent, GearState, QuestState, Res } from './gear-data';
import { bump, grant, pay } from './gear';

const progressBandOf = (ctx: GearCtx): number => D.progressBand(ctx.bestFloor);

const DAY_MS = 86400000;
/** Local calendar day number (days since 1970-01-01 local). tz = minutes EAST of UTC at `now` (= -getTimezoneOffset()). */
export const dayNumber = (now: number, tz: number): number => Math.floor((now + tz * 60000) / DAY_MS);
/** Monday-based week index (day 4 = Monday 1970-01-05). */
export const weekOf = (day: number): number => Math.floor((day - 4) / 7);
export const localHour = (now: number, tz: number): number => Math.floor((((now + tz * 60000) % DAY_MS) + DAY_MS) % DAY_MS / 3600000);
/** Civil date of a day number (proleptic Gregorian; Hinnant's days -> civil). Pure: no Date. */
export function civilOf(day: number): { y: number; m: number; d: number } {
  const z = day + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}

/** The clock wave 2 passes: trusted now (epoch ms), tz (minutes east of UTC at that instant), host = it came from the host. */
export interface LiveClock { now: number; tz: number; host?: boolean }
/** device = Date.now(); hostNow = a host-derived now (host time at the fetch + performance.now() since), or null offline. */
export function trustedNow(device: number, hostNow: number | null, hw: number): { now: number; host: boolean } {
  if (hostNow !== null && Number.isFinite(hostNow)) return { now: hostNow, host: true };
  return { now: Math.max(device, hw), host: false };
}

// ---------- Seeded draws (own copy of the core's mulberry32: importing engine.ts here would cycle once wave 2 wires gear in) ----------
export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const mix = (seed: number, k: number): number => (seed ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;

/** The day's quests: DAILY_PLAN groups, a seeded draw from (save seed, day), so a reload never re-rolls. */
export function genDailies(seed: number, day: number, ctx: GearCtx): QuestState[] {
  const rng = seeded(mix(seed, day));
  const band = progressBandOf(ctx);
  const out: QuestState[] = [];
  for (const group of D.DAILY_PLAN) {
    const pool = Object.keys(D.QUESTS).filter((id) => {
      const q = D.QUESTS[id];
      return q.group === group && !out.some((o) => o.id === id) && (q.needs === 'dragon' ? !!ctx.dragon : q.needs === 'abilities' ? ctx.abilities !== false : true);
    });
    const id = pool[Math.floor(rng() * pool.length)];
    const t = D.QUESTS[id].targets[band];
    out.push({ id, target: t < 1 ? Math.max(5, Math.round(t * ctx.bestFloor)) : t, progress: 0, claimed: false });
  }
  return out;
}
export function genWeeklies(seed: number, week: number, ctx: GearCtx): QuestState[] {
  const rng = seeded(mix(seed ^ 0x5eed, week));
  const ids = Object.keys(D.WEEKLY);
  const out: QuestState[] = [];
  while (out.length < D.WEEKLY_COUNT) {
    const id = ids[Math.floor(rng() * ids.length)];
    if (!out.some((o) => o.id === id)) out.push({ id, target: D.WEEKLY[id].targets[progressBandOf(ctx)], progress: 0, claimed: false });
  }
  return out;
}
export const questText = (q: QuestState, kind: 'daily' | 'weekly'): string =>
  (kind === 'daily' ? D.QUESTS[q.id].text : D.WEEKLY[q.id].text).replace('{n}', q.target.toLocaleString('en-US'));

// ---------- Claims ----------
function rewardsOf(kind: 'daily' | 'weekly', q: QuestState, ctx: GearCtx): D.Reward[] {
  return kind === 'daily' ? D.dailyReward(progressBandOf(ctx), D.QUESTS[q.id].group) : [...D.WEEKLY_REWARD];
}
function claimOne(g: GearState, kind: 'daily' | 'weekly', index: number, ctx: GearCtx, rng: Rng, how: 'claim' | 'auto'): Res {
  const list = kind === 'daily' ? g.daily.quests : g.daily.weekly;
  const q = list[index];
  if (!q || q.claimed || q.progress < q.target) return { ok: false, events: [], error: q?.claimed ? 'Already claimed' : 'Not done yet' };
  q.claimed = true;
  const r = grant(g, rewardsOf(kind, q, ctx), ctx, rng, `quest:${kind}`);
  r.events.push({ t: 'quest', kind, index, what: how });
  if (kind === 'daily') bump(g, 'dailyDone', 1, r.events);
  return r;
}
export const claimQuest = (g: GearState, kind: 'daily' | 'weekly', index: number, ctx: GearCtx, rng: Rng): Res => claimOne(g, kind, index, ctx, rng, 'claim');
/** The chest for claiming every quest of the day (or week). */
export function claimBonus(g: GearState, kind: 'daily' | 'weekly', ctx: GearCtx, rng: Rng): Res {
  const list = kind === 'daily' ? g.daily.quests : g.daily.weekly;
  const taken = kind === 'daily' ? g.daily.bonus : g.daily.weeklyBonus;
  if (taken || !list.length || !list.every((q) => q.claimed)) return { ok: false, events: [], error: taken ? 'Already claimed' : 'Claim every quest first' };
  if (kind === 'daily') g.daily.bonus = true; else g.daily.weeklyBonus = true;
  const r = grant(g, kind === 'daily' ? D.DAILY_BONUS : D.WEEKLY_BONUS, ctx, rng, `bonus:${kind}`);
  r.events.push({ t: 'bonus', kind });
  return r;
}
/** Delivers whatever was finished but not claimed (nothing is lost at a reset). */
function autoClaim(g: GearState, kind: 'daily' | 'weekly', ctx: GearCtx, rng: Rng, ev: GearEvent[], gold: { m: number }): void {
  const list = kind === 'daily' ? g.daily.quests : g.daily.weekly;
  list.forEach((_, i) => { const r = claimOne(g, kind, i, ctx, rng, 'auto'); if (r.ok) { ev.push(...r.events); gold.m += r.gold ?? 0; } });
  const r = claimBonus(g, kind, ctx, rng);
  if (r.ok) { ev.push(...r.events); gold.m += r.gold ?? 0; }
}

// ---------- Refresh: the one place a day or week turns over ----------
/** Call on boot, on resume, every 60 s and before any claim. res.gold = minutes of income from auto-delivered rewards. */
export function refresh(g: GearState, clock: LiveClock, ctx: GearCtx, rng: Rng): Res {
  const ev: GearEvent[] = [];
  const gold = { m: 0 };
  if (!Number.isFinite(clock.now) || !Number.isFinite(clock.tz)) return { ok: false, events: [], error: 'Bad clock' };
  // Host time is the authority (it may pull a forged future high-water mark back); the device clock only moves it forward.
  g.clock.hw = clock.host ? clock.now : Math.max(g.clock.hw, clock.now);
  const day = dayNumber(clock.host ? clock.now : g.clock.hw, clock.tz);
  if (day > g.daily.day) {
    if (g.daily.day >= 0) autoClaim(g, 'daily', ctx, rng, ev, gold);
    g.daily.day = day;
    g.daily.quests = genDailies(g.seed, day, ctx);
    g.daily.bonus = false;
    g.daily.freePull = true;
    if (g.wallet.keys < D.DAILY_KEY_TOPUP) {
      ev.push({ t: 'cur', cur: 'keys', n: D.DAILY_KEY_TOPUP - g.wallet.keys });
      g.wallet.keys = D.DAILY_KEY_TOPUP;
    }
    ev.push({ t: 'reset', kind: 'daily', day });
  }
  const week = weekOf(g.daily.day);
  if (week > g.daily.week) {
    if (g.daily.week >= 0) autoClaim(g, 'weekly', ctx, rng, ev, gold);
    g.daily.week = week;
    g.daily.weekly = genWeeklies(g.seed, week, ctx);
    g.daily.weeklyBonus = false;
    ev.push({ t: 'reset', kind: 'weekly', day: g.daily.day });
  }
  return { ok: true, events: ev, gold: gold.m };
}

// ---------- Login calendar (cumulative: a missed day waits; only the streak breaks) ----------
export interface LoginView {
  today: number; canClaim: boolean; cycleDay: number; cycle: number; streak: number; monthFirst: boolean;
  days: { day: number; rewards: readonly D.Reward[]; state: 'claimed' | 'today' | 'later'; skyhearts: boolean }[];
}
export function loginView(g: GearState): LoginView {
  const today = g.daily.day;
  const canClaim = today >= 0 && g.login.lastDay < today;
  const n = g.login.claimed;
  // Order 120: a cell is checked only when it was claimed in this cycle. After today's claim keep showing today's cell; with no claim
  // yet and no day turned over (daily.day -1) that used to wrap to cell 28 and check all 28.
  const after = !canClaim && n > 0;
  const done = after ? ((n - 1) % D.LOGIN_DAYS) + 1 : n % D.LOGIN_DAYS; // claims made in the current cycle
  const shownIdx = after ? done - 1 : done;
  const streak = canClaim ? (g.login.lastDay === today - 1 ? g.login.streak + 1 : 1) : g.login.streak;
  return {
    today, canClaim, cycleDay: shownIdx + 1, cycle: Math.floor((n - (after ? 1 : 0)) / D.LOGIN_DAYS) + 1, streak,
    monthFirst: today >= 0 && civilOf(today).d === 1,
    days: D.LOGIN.map((rewards, i) => ({
      day: i + 1, rewards, skyhearts: D.SKYHEART_DAYS.includes(i + 1),
      state: i < done ? 'claimed' : canClaim && i === shownIdx ? 'today' : 'later',
    })),
  };
}
/** The tap on today's calendar cell. One claim per local day; refreshes first. */
export function claimLogin(g: GearState, clock: LiveClock, ctx: GearCtx, rng: Rng): Res {
  const pre = refresh(g, clock, ctx, rng);
  if (!pre.ok) return pre;
  const today = g.daily.day;
  if (g.login.lastDay >= today) return { ok: false, events: pre.events, gold: pre.gold, error: 'Come back tomorrow' };
  const streak = g.login.lastDay === today - 1 ? g.login.streak + 1 : 1;
  const monthFirst = civilOf(today).d === 1;
  const rewards = [...D.LOGIN[g.login.claimed % D.LOGIN_DAYS], ...(monthFirst ? D.MONTH_FIRST : [])];
  const r = grant(g, rewards, ctx, rng, 'login', D.streakMult(streak));
  g.login = { claimed: g.login.claimed + 1, lastDay: today, streak, bestStreak: Math.max(g.login.bestStreak, streak) };
  const ev = [...pre.events, ...r.events, { t: 'login', day: (g.login.claimed - 1) % D.LOGIN_DAYS + 1, streak, monthFirst } as GearEvent];
  bump(g, 'loginDays', 1, ev);
  bump(g, 'bestStreak', streak, ev);
  if (localHour(clock.host ? clock.now : g.clock.hw, clock.tz) < 4) bump(g, 'nightOwl', 1, ev);
  return { ok: true, events: ev, gold: (pre.gold ?? 0) + (r.gold ?? 0) };
}

// ---------- Weekly trader ----------
export function trade(g: GearState, id: string, ctx: GearCtx, rng: Rng): Res {
  const offer = D.TRADER.find((o) => o.id === id);
  if (!offer) return { ok: false, events: [], error: 'No such offer' };
  if (g.trader.week !== g.daily.week) g.trader = { week: g.daily.week, bought: {} };
  const n = g.trader.bought[id] ?? 0;
  if (n >= offer.cap) return { ok: false, events: [], error: 'Sold out this week' };
  const ev: GearEvent[] = [];
  if (!pay(g, offer.give, ev)) return { ok: false, events: [], error: 'Not enough' };
  g.trader.bought[id] = n + 1;
  const r = grant(g, [offer.get], ctx, rng, 'trader');
  return { ok: true, events: [...ev, ...r.events, { t: 'trade', id }] };
}
