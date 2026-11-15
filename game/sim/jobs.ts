/** One sim run per job: pure and deterministic, so the pool (sim/run.ts + sim/worker.ts) can run them in any order. */
import type { AtlasRouteId, ClassId } from '../src/core/api';
import { CLASS_IDS, CREW_IDS } from '../src/core/api';
import * as B from '../src/core/balance';
import * as E from '../src/core/engine';
import { ACTIVE, Bot, CASUAL, checkNumbers, FAILER, IDLE } from './bot';
import type { BotOpts, Profile, Trace } from './bot';

export type ProfileName = 'active' | 'idle' | 'casual' | 'failer';
const PROFILES: Record<ProfileName, Profile> = { active: ACTIVE, idle: IDLE, casual: CASUAL, failer: FAILER };

export interface Job {
  id: number;
  profile: ProfileName;
  seed: number;
  /** A fixed class, or 'hopper' (G3c.4: re-picks by lookahead at every Reforge). */
  cls: ClassId | 'hopper';
  hours: number;
  /** G11.1: the preferred Sky Atlas route. */
  route?: AtlasRouteId;
  /** G10.10: the skilled Guard bot (info line: skilled vs non-blocking). */
  skilled?: boolean;
  /** false = the same profile without abilities (G3f). */
  abilities?: boolean;
  /** Knob overrides for this job only (e.g. the dragon disabled for G3g.3). */
  set?: Partial<typeof B.K>;
  /** G3b.5 content-horizon mode: dt = 1 s with hourly number checks. */
  week?: boolean;
}

export interface Result {
  job: Job;
  /** bestFloor at the end of each whole hour 1..hours (index h - 1). */
  marks: number[];
  tr: Trace;
  /** Highest level per crew member within the first 2 h, and whether it unlocked by then (G3e). */
  crew2h: Record<string, number>;
  unlocked2h: Record<string, boolean>;
  casual?: { minAffordable: number; dryPairs: number };
  /** Damage by source over the first hour (G3h). */
  dmg1h: Trace['dmg'];
  week?: { bad: number; badNumber: string | null; top: number; perDay: number };
  ms: number;
}

const DEFAULTS = JSON.parse(JSON.stringify(B.K, (_k, v) => (v === Infinity ? 'Inf' : v)), (_k, v) => (v === 'Inf' ? Infinity : v)) as typeof B.K;

const SESSION = 360;
const SESSION_EVERY = 8 * 3600;
/** Seconds of lookahead the hopper allows one candidate climb before it scores it as unfinished. */
const HOP_LOOKAHEAD = 3600;

export function runJob(job: Job): Result {
  const t0 = Date.now();
  if (job.set) B.tune(job.set);
  try {
    return { ...play(job), ms: Date.now() - t0 };
  } finally {
    if (job.set) B.tune(Object.fromEntries(Object.keys(job.set).map((k) => [k, DEFAULTS[k as keyof typeof B.K]])));
  }
}

function play(job: Job): Omit<Result, 'ms'> {
  const base = PROFILES[job.profile];
  const p: Profile = job.abilities === false ? { ...base, abilities: false } : base;
  const opts: BotOpts = { route: job.route, skilled: job.skilled, parForks: job.profile === 'active' && !job.route && !job.week && job.abilities !== false && !job.set && !job.skilled };
  if (job.cls === 'hopper') opts.chooser = (b) => hop(b, job.profile);
  else opts.cls = job.cls;
  const b = new Bot(p, job.seed, opts);
  const marks: number[] = [];
  const crew2h: Record<string, number> = {};
  let dmg1h: Trace['dmg'] = { tap: 0, crew: 0, skyfall: 0, breath: 0 };
  const unlocked2h: Record<string, boolean> = {};
  const snap2h = () => {
    for (const c of CREW_IDS) {
      crew2h[c] = b.tr.crewMax[c];
      unlocked2h[c] = E.unitUnlocked(b.s, c);
    }
  };

  if (job.week) {
    let bad = 0;
    const maxF = B.maxFloor();
    b.play(job.hours * 3600, 1, () => {
      const why = checkNumbers(b.s);
      if (why || b.s.floor >= maxF) {
        bad++;
        if (!b.tr.badNumber) b.tr.badNumber = why ?? `floor ${b.s.floor}`;
      }
    });
    return { job, marks, tr: b.tr, crew2h, unlocked2h, dmg1h, week: { bad, badNumber: b.tr.badNumber, top: b.tr.maxFloorSeen, perDay: b.s.bestFloor / (job.hours / 24) } };
  }

  if (job.profile === 'casual') {
    const c = casual(b, job.hours, marks);
    snap2h();
    return { job, marks, tr: b.tr, crew2h, unlocked2h, dmg1h, casual: c };
  }

  for (let h = 1; h <= job.hours; h++) {
    b.play(3600, B.TICK);
    marks.push(b.s.bestFloor);
    if (h === 1) dmg1h = { ...b.tr.dmg };
    if (h === 2) snap2h();
  }
  if (job.hours < 2) snap2h();
  return { job, marks, tr: b.tr, crew2h, unlocked2h, dmg1h };
}

/** Casual (gates file): 3 sessions/day of 6 min at 0 h, 8 h and 16 h; offline between them via engine.elapse. */
function casual(b: Bot, hours: number, marks: number[], until?: () => boolean): { minAffordable: number; dryPairs: number } {
  let dryPairs = 0;
  let prevProgress = true;
  let minAffordable = Infinity;
  const sessions = Math.ceil((hours * 3600) / SESSION_EVERY);
  // A lookahead copy (t > 0, its session already finished) resumes at the next session.
  for (let k = b.t > 0 ? Math.floor(b.t / SESSION_EVERY) + 1 : 0; k < sessions; k++) {
    const start = k * SESSION_EVERY;
    if (start > 0) {
      b.resumeAt(start);
      const affordable = (['climber', 'crew1', 'crew2', 'crew3', 'crew4', 'crew5'] as const).filter(
        (u) => E.unitUnlocked(b.s, u) && B.levelCost(E.unitCostBase(b.s, u), E.unitLevel(b.s, u)) <= b.s.gold,
      ).length;
      minAffordable = Math.min(minAffordable, affordable);
    }
    const before = b.tr.progress.length;
    b.play(SESSION, B.TICK, undefined, until);
    if (until?.()) break;
    const progressed = b.tr.progress.length > before;
    if (!progressed && !prevProgress) dryPairs++;
    prevProgress = progressed;
    // bestFloor only rises in sessions, so each hour mark up to the next session reads the value now
    const nextStart = (k + 1) * SESSION_EVERY;
    for (let h = marks.length + 1; h <= hours && h * 3600 <= nextStart; h++) marks.push(b.s.bestFloor);
  }
  return { minAffordable, dryPairs };
}

/** G3c.4 hopper: try every class on the coming climb (until its Reforge, or HOP_LOOKAHEAD s of live time) and pick the
 *  one with the most Sparks per second. Ties go to CLASS_IDS order. */
function hop(b: Bot, profile: ProfileName): ClassId {
  let best: ClassId = CLASS_IDS[0];
  let bestV = -Infinity;
  for (const c of CLASS_IDS) {
    const f = b.fork({ cls: c });
    E.pickClass(f.s, c);
    const t0 = f.t;
    const n0 = f.tr.reforges.length;
    const s0 = f.s.sparks;
    const done = () => f.tr.reforges.length > n0 || f.t - t0 >= HOP_LOOKAHEAD;
    if (profile === 'casual') {
      const end = Math.floor(f.t / SESSION_EVERY) * SESSION_EVERY + SESSION; // finish the session in progress first
      if (f.t < end) f.play(end - f.t, B.TICK, undefined, done);
      if (!done()) casual(f, Infinity, [], done);
    }
    else f.play(HOP_LOOKAHEAD, B.TICK, undefined, done);
    const gained = f.tr.reforges.length > n0 ? f.s.sparks - s0 : E.sparksFor(f.s);
    const v = gained / Math.max(1e-9, f.t - t0);
    if (v > bestV) [best, bestV] = [c, v];
  }
  return best;
}
