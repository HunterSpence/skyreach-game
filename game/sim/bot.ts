/** The sim's scripted players (gates file, "G3 measurement definitions"). Shared by sim/run.ts and search scripts. */
import type { AtlasRouteId, ClassId, GameEvent, GameState, Rng } from '../src/core/api';
import { ABILITY_IDS, ATLAS_ROUTE_IDS, CLASS_IDS, CREW_IDS, SUMMIT_IDS } from '../src/core/api';
import * as B from '../src/core/balance';
import * as E from '../src/core/engine';
import { welcome } from '../src/core/gear';
import { ATTR_PLANS, attrFree, planNext } from '../src/core/attributes'; // STATS (order 87)

// ---------- Profiles (gates file, "G3 measurement definitions") ----------
export interface Profile {
  taps: number; // per second
  abilities: boolean;
  buyUnits: boolean;
  every: number; // decision interval, seconds
  firstAt: number;
  challengeOnFail: boolean;
}
export const ACTIVE: Profile = { taps: 5, abilities: true, buyUnits: true, every: 1, firstAt: 1, challengeOnFail: false };
export const IDLE: Profile = { taps: 0, abilities: false, buyUnits: true, every: 60, firstAt: 60, challengeOnFail: false };
export const FAILER: Profile = { ...ACTIVE, buyUnits: false, challengeOnFail: true };
export const CASUAL: Profile = { taps: 2, abilities: true, buyUnits: true, every: 30, firstAt: 0, challengeOnFail: false };
const STALL_BEFORE_REFORGE = 60;

/** Per-run choices on top of the profile (G3c-G3g). */
export interface BotOpts {
  /** The class picked at the new game and at every Reforge (default CLASS_IDS[0]). */
  cls?: ClassId;
  /** G3c.4: called at the new game and at every Reforge; returns the class to pick. */
  chooser?: (b: Bot) => ClassId;
  /** G11.1: prefer this Sky Atlas route (then the profile's default order). */
  route?: AtlasRouteId;
  /** G10.3/G10.4: fork a crew-only copy at each first arrival on floors 5-20 of climb 1 (Active only; costs time). */
  parForks?: boolean;
  /** The skilled Guard (coordinator ruling 2026-11-14): on easy and normal attacks 15% PERFECT and 50% GOOD, half that on hard;
   *  never against an unblockable attack or a feint's fake glint. The default bot never Guards (the worst case). */
  skilled?: boolean;
}

/** v0.2 bot atlas policy (gates file): the reachable node of the first preferred route, else the leftmost reachable. */
export const ROUTE_ORDER: Record<'tapper' | 'idler', readonly AtlasRouteId[]> = {
  tapper: ['tempest', 'hearthguard', 'gilded', 'wyrmfire'],
  idler: ['hearthguard', 'wyrmfire', 'gilded', 'tempest'],
};

/** G10.3/G10.4: from a copy of state s (the par state at the first arrival on floor f), the crew alone (no taps, abilities or
 *  buys; full HP, a fresh enemy) fights floor f: true when it LOSES (a down or a Guardian timer fail) before clearing it. */
export function crewOnlyLoses(s: GameState, seed: number): boolean {
  const c = JSON.parse(JSON.stringify(s)) as GameState;
  for (const id of ABILITY_IDS) c.abilities[id].active = 0;
  c.autoBuy = false;
  c.combo = E.newCombo();
  const f = c.floor;
  E.setFloor(c, f);
  const r = forkableRng(seed * 7919 + f);
  for (let t = 0; t < 900; t += B.TICK) {
    for (const e of E.tick(c, B.TICK, r)) {
      if (e.t === 'partyDown' || e.t === 'guardianFail') return true;
      if (e.t === 'floorClear' && e.floor === f) return false;
    }
  }
  return false;
}

export interface Reforge { t: number; before: number; after: number; climbBest: number }
export interface Trace {
  firstBuy: number; firstKill: number; floor5: number; floor20: number;
  progress: number[]; // times of all-time bestFloor rises and Reforges
  reforges: Reforge[];
  climb1Reach: number[]; // climb 1: time each floor was first reached
  t2: number; // time from Reforge 1 until climb 2 first reaches B1
  embers: number; embers2h: number;
  maxFloorSeen: number; badNumber: string | null; hourly: number[];
  // G3c-G3g
  dmg: { tap: number; crew: number; skyfall: number; breath: number };
  /** Damage by source since the dragon reached its last stage (G3g.2). */
  dmgGrown: { tap: number; crew: number; skyfall: number; breath: number };
  hatchAt: number; grownAt: number; maxLevelAt: number;
  /** v0.2: every party down (time, floor), climb-1 Guardian losses by floor, crew-only par results (G10.3/G10.4), damage by
   *  source up to the second Reforge (G10.2), and the time each down was recovered from (G10.6; Infinity = not yet). */
  downs: { t: number; floor: number; back: number }[];
  gLoss: Record<number, number>;
  gWin: Record<number, boolean>;
  par: Record<number, boolean>;
  dmg2: { tap: number; crew: number; skyfall: number; breath: number } | null;
  comboSum: number; tapN: number;
  /** Highest level each crew member reached in any climb (G3e). */
  crewMax: Record<string, number>;
  classes: ClassId[]; // the class of each climb
  /** bestAt[f] = time the all-time best floor first reached f (G3c.2b, G3g.3). */
  bestAt: number[];
}

/** Every number in a state, as [path, value]. */
function* numbers(x: unknown, path = 's'): Generator<[string, number]> {
  if (typeof x === 'number') yield [path, x];
  else if (Array.isArray(x)) for (let i = 0; i < x.length; i++) yield* numbers(x[i], `${path}[${i}]`);
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) yield* numbers(v, `${path}.${k}`);
}
export function checkNumbers(s: GameState): string | null {
  for (const [p, v] of numbers(s)) if (!Number.isFinite(v) || Math.abs(v) > B.LIMIT) return `${p}=${v}`;
  return null;
}

export class Bot {
  s: GameState = E.newGame();
  r: Rng;
  t = 0;
  tr: Trace = {
    firstBuy: Infinity, firstKill: Infinity, floor5: Infinity, floor20: Infinity, progress: [], reforges: [],
    climb1Reach: [], t2: Infinity, embers: 0, embers2h: NaN, maxFloorSeen: 1, badNumber: null, hourly: [],
    dmg: { tap: 0, crew: 0, skyfall: 0, breath: 0 }, dmgGrown: { tap: 0, crew: 0, skyfall: 0, breath: 0 },
    hatchAt: Infinity, grownAt: Infinity, maxLevelAt: Infinity,
    crewMax: Object.fromEntries(CREW_IDS.map((c) => [c, 0])), classes: [], bestAt: [0, 0],
    downs: [], gLoss: {}, gWin: {}, par: {}, dmg2: null, comboSum: 0, tapN: 0,
  };
  lastClimbRise = 0;
  climbBest = 1;
  best = 1;
  fails = 0;
  spentEmbers = 0;
  tapsDone = 0;
  tapClock = 0; // seconds of tapping time (sessions only for Casual), as of the start of the current play() call
  liveTapClock = 0; // the same, as of the last step (a fork mid-play starts from here)
  nextDecision: number;
  /** Record damage by source (off for lookahead copies). */
  measure = true;
  guardR: Rng;
  guardedLand = -1;
  constructor(public p: Profile, seed: number, public o: BotOpts = {}) {
    this.r = forkableRng(seed);
    this.guardR = forkableRng(seed * 104729 + 17); // its own stream: Guard rolls never shift the game's
    this.nextDecision = p.firstAt;
    this.tr.climb1Reach[1] = 0;
    E.setClearHold(B.K.floorClearHoldMs); // the live loop's CLEARED beat (Hunter 84): real players wait it out on every floor
    // v0.3: every player opens the welcome gift on the first launch (an Epic weapon + a Rare armour, equipped; gear design §10).
    E.gearAct(this.s, (g, ctx, r) => welcome(g, ctx, r), forkableRng(seed * 31 + 5));
    this.pick();
  }
  /** The free class pick at a new game or after a Reforge. */
  pick(): void {
    if (!this.s.classPending) return;
    const c = this.o.chooser ? this.o.chooser(this) : (this.o.cls ?? CLASS_IDS[0]);
    E.pickClass(this.s, c);
    this.tr.classes.push(c);
  }
  /** A deep copy that plays on independently (same rng position); used by the G3c.4 hopper's lookahead. */
  fork(o: BotOpts): Bot {
    const b = Object.create(Bot.prototype) as Bot;
    Object.assign(b, this);
    b.s = JSON.parse(JSON.stringify(this.s)) as GameState;
    b.tr = JSON.parse(JSON.stringify(this.tr, (_k, v) => (v === Infinity ? 'Inf' : v)), (_k, v) => (v === 'Inf' ? Infinity : v)) as Trace;
    b.r = forkRng(this.r);
    b.o = o;
    b.measure = false;
    b.tapClock = this.liveTapClock;
    return b;
  }
  count(ev: readonly GameEvent[]): void {
    if (this.s.pick) E.pick(this.s, this.s.pick.id, this.s.pick.options[0]); // the default card (Wren, Vesper): the v0.2 unlock order
    if (!this.measure) return;
    const grown = this.t >= this.tr.grownAt;
    const climb1 = this.tr.reforges.length === 0;
    for (const e of ev) {
      if (e.t === 'partyDown') {
        this.tr.downs.push({ t: this.t, floor: e.fromFloor, back: Infinity });
        if (climb1 && B.isGuardianFloor(e.fromFloor)) this.tr.gLoss[e.fromFloor] = (this.tr.gLoss[e.fromFloor] ?? 0) + 1;
      } else if (e.t === 'guardianFail' && climb1) this.tr.gLoss[e.floor] = (this.tr.gLoss[e.floor] ?? 0) + 1;
      else if (e.t === 'guardianKill' && climb1 && !(e.floor in this.tr.gWin)) this.tr.gWin[e.floor] = !this.tr.gLoss[e.floor];
      let src: 'tap' | 'crew' | 'skyfall' | 'breath' | null = null;
      if (e.t === 'hit') src = e.src;
      else if (e.t === 'breath') src = 'breath';
      if (!src) continue;
      const amount = e.amount;
      this.tr.dmg[src] += amount;
      if (grown) this.tr.dmgGrown[src] += amount;
    }
  }
  observe(): void {
    const s = this.s;
    for (const d of this.tr.downs) if (d.back === Infinity && s.floor >= d.floor) d.back = this.t;
    if (this.o.parForks && this.tr.reforges.length === 0 && s.floor >= 5 && s.floor <= 20 && !(s.floor in this.tr.par))
      this.tr.par[s.floor] = crewOnlyLoses(s, s.floor);
    if (s.stats.kills > 0 && this.tr.firstKill === Infinity) this.tr.firstKill = this.t;
    if (s.climbBestFloor > this.climbBest) {
      this.climbBest = s.climbBestFloor;
      this.lastClimbRise = this.t;
      if (this.tr.reforges.length === 0) for (let f = 1; f <= this.climbBest; f++) this.tr.climb1Reach[f] ??= this.t;
      if (this.tr.reforges.length === 1 && this.tr.t2 === Infinity && this.climbBest >= this.tr.reforges[0].climbBest)
        this.tr.t2 = this.t - this.tr.reforges[0].t;
    }
    if (s.bestFloor > this.best) {
      for (let f = this.best + 1; f <= s.bestFloor; f++) this.tr.bestAt[f] = this.t;
      this.best = s.bestFloor;
      this.tr.progress.push(this.t);
      if (this.best >= 5 && this.tr.floor5 === Infinity) this.tr.floor5 = this.t;
      if (this.best >= 20 && this.tr.floor20 === Infinity) this.tr.floor20 = this.t;
    }
    if (s.floor > this.tr.maxFloorSeen) this.tr.maxFloorSeen = s.floor;
    // v0.3: the dragon is Vesper, a roster pet that grows by fight XP (pet level 20 = Sky Dragon, 30 = max).
    const v = s.roster.pets.vesper;
    const lv = v.owned && v.hatch === 0 ? v.level : 0;
    if (lv >= 1 && this.tr.hatchAt === Infinity) this.tr.hatchAt = this.t;
    if (lv >= 20 && this.tr.grownAt === Infinity) this.tr.grownAt = this.t;
    if (lv >= 30 && this.tr.maxLevelAt === Infinity) this.tr.maxLevelAt = this.t;
    if (this.p.challengeOnFail && s.stats.guardianFails > this.fails) E.challenge(s);
    this.fails = s.stats.guardianFails;
  }
  /** Embers: the cheapest affordable Summit rank or Vesper's growth, repeated while any is affordable. */
  spendEmbers(): void {
    const s = this.s;
    for (;;) {
      let cheapest: (typeof SUMMIT_IDS)[number] | 'dragon' | null = null;
      let cost = Infinity;
      for (const id of SUMMIT_IDS) {
        const c = B.summitCosts(id)[s.summit[id]];
        if (c !== undefined && c <= s.embers && c < cost) [cheapest, cost] = [id, c];
      }
      const d = E.vesperLevel(s);
      const dc = d >= 1 ? B.dragonCost(d) : null;
      if (dc !== null && dc <= s.embers && dc < cost) [cheapest, cost] = ['dragon', dc];
      if (!cheapest) break;
      if (cheapest === 'dragon') E.growDragon(s);
      else E.buySummit(s, cheapest);
      this.spentEmbers += cost;
    }
  }
  decide(): void {
    const s = this.s;
    this.pickNodes();
    this.spendEmbers();
    // STATS (order 87): free attribute points go to the class build (a no-tap profile: CON / LCK / SPI).
    if (s.attrs) for (let n = attrFree(s.attrs, s.roster.hero.level); n > 0; n--) E.allocAttr(s, planNext(s.attrs, ATTR_PLANS[this.p.taps > 0 ? s.climberClass : 'idle']), 1);
    if (!this.p.buyUnits) s.autoBuy = false; // "never buys units": the Failer keeps the auto-buy toggle off
    if (E.canReforge(s) && this.t - this.lastClimbRise >= STALL_BEFORE_REFORGE) {
      const before = s.sparks;
      const climbBest = s.climbBestFloor;
      E.reforge(s);
      for (const d of this.tr.downs) if (d.back === Infinity) d.back = -1; // a Reforge before the way back: exempt (G10.6)
      this.tr.reforges.push({ t: this.t, before, after: s.sparks, climbBest });
      if (this.tr.reforges.length === 2) this.tr.dmg2 = { ...this.tr.dmg };
      this.tr.progress.push(this.t);
      this.climbBest = s.climbBestFloor;
      this.lastClimbRise = this.t;
      this.pick();
    }
    if (this.p.buyUnits) {
      const e = E.buyBestWhileAffordable(s);
      if (e.length > 0 && this.tr.firstBuy === Infinity) this.tr.firstBuy = this.t;
    }
    for (const c of CREW_IDS) if (s.crew[c] > this.tr.crewMax[c]) this.tr.crewMax[c] = s.crew[c];
  }
  /** The skilled bot presses Guard for a landing due inside the next tick. */
  guardIfDue(dt: number): void {
    const p = this.s.party;
    if (p.down > 0 || p.pend > 0) return;
    const inS = p.stagger + p.strikeIn;
    if (inS > dt) return;
    const land = (this.s.stats.playSeconds + inS) * 1000;
    if (Math.abs(land - this.guardedLand) < 1) return;
    this.guardedLand = land;
    const m = E.nextMove(this.s);
    if (B.K.attacks[m.kind].unblockable) return;
    const k = m.guard === 'hard' ? 0.5 : 1;
    const w = B.K.guardTiers[m.guard];
    const roll = this.guardR();
    if (roll < 0.15 * k) E.guard(this.s, land);
    else if (roll < 0.65 * k) E.guard(this.s, land + ((w.perfect + w.good) / 2) * 1000);
  }
  /** Spend every atlas pick by the profile's route order (gates file, "Bot atlas policy"). */
  pickNodes(): void {
    const s = this.s;
    const base = ROUTE_ORDER[this.p.taps > 0 ? 'tapper' : 'idler'];
    const order = this.o.route ? [this.o.route, ...base.filter((r) => r !== this.o.route)] : base;
    while (s.atlas.points >= 1) {
      const reach = E.atlasReachable(s);
      if (!reach.length) break;
      const lane = (id: string) => ATLAS_ROUTE_IDS.findIndex((r) => id.startsWith(r));
      const pick = order.map((r) => reach.find((id) => id.startsWith(r))).find((x) => x) ??
        [...reach].sort((a, b) => lane(a) - lane(b))[0];
      E.pickAtlas(s, pick);
    }
  }
  /** Play `seconds` of live time at fixed dt. `until` stops early (checked after each step). */
  play(seconds: number, dt: number, onHour?: () => void, until?: () => boolean): void {
    const n = Math.round(seconds / dt);
    const start = this.t;
    if (this.t + 1e-9 >= this.nextDecision) {
      this.decide();
      this.nextDecision = this.t + this.p.every;
    }
    let i = 1;
    for (; i <= n; i++) {
      const tapClock = this.tapClock + i * dt;
      this.liveTapClock = tapClock;
      const due = Math.floor(tapClock * this.p.taps + 1e-9);
      while (this.tapsDone < due) {
        this.count(E.tap(this.s, this.r));
        this.tapsDone++;
        if (this.measure) {
          this.tr.comboSum += E.comboMultOf(this.s);
          this.tr.tapN++;
        }
      }
      if (this.o.skilled) this.guardIfDue(dt);
      this.count(E.tick(this.s, dt, this.r));
      this.t = start + i * dt;
      if (this.p.abilities) for (const id of ABILITY_IDS) if (E.abilityUnlocked(this.s, id) && this.s.abilities[id].cooldown <= 0) E.useAbility(this.s, id);
      this.observe();
      if (this.t + 1e-9 >= this.nextDecision) {
        this.decide();
        this.observe();
        this.nextDecision += this.p.every;
      }
      this.tr.embers = this.s.embers + this.spentEmbers;
      if (Number.isNaN(this.tr.embers2h) && this.t >= 7200 - 1e-9) this.tr.embers2h = this.tr.embers;
      if (onHour && Math.abs(this.t / 3600 - Math.round(this.t / 3600)) < dt / 7200 && this.t > 0) onHour();
      if (until?.()) break;
    }
    this.tapClock += Math.min(i, n) * dt;
  }
  /** Casual: offline gap up to `at`, then the session-open bookkeeping (gates file: buys on open). */
  resumeAt(at: number): void {
    E.elapse(this.s, at - this.t, this.r);
    this.t = at;
    this.lastClimbRise = this.t; // a stall is measured in session time
    this.nextDecision = this.t; // buys on open
  }
}

/** The engine's mulberry32 with its state exposed, so a lookahead fork continues the same stream. */
const rngState = new WeakMap<Rng, { a: number }>();
export function forkableRng(seed: number, a0 = seed >>> 0): Rng {
  const st = { a: a0 };
  const r: Rng = () => {
    st.a = (st.a + 0x6d2b79f5) >>> 0;
    let t = st.a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rngState.set(r, st);
  return r;
}
function forkRng(r: Rng): Rng {
  const st = rngState.get(r);
  if (!st) throw new Error('fork needs a forkableRng');
  return forkableRng(0, st.a);
}
// Self-check: the copy draws exactly what E.rng draws (the sim's numbers must not move).
for (const seed of [1, 7, 20]) {
  const a = E.rng(seed), b = forkableRng(seed);
  for (let i = 0; i < 50; i++) if (a() !== b()) throw new Error('forkableRng diverges from E.rng');
}
