/**
 * Roster state (v0.2 slice-roster): the optional `roster` field of the save body, versioned. decodeRoster never throws and repairs
 * per field; migrateFromV01 builds a roster from a v0.1 save (crew1-5 levels → the five original allies, the dragon → Vesper).
 * Design: docs/design/2026-11-14-roster-pets-talents.md §6.
 */
import { ALLIES, ALLY_CAPSTONE, ALLY_CAPSTONE_NEEDS, ALLY_CURVE, ALLY_IDS, ALLY_RANK_MAX, ALLY_TREE_SIZE, ALLY_TREE_STEPS, CREW_TO_ALLY, allyXpToNext } from './allies-data';
import type { AllyId, Slot } from './allies-data';
import { DRAGON_TO_PET_LEVEL, PETS, PET_IDS, PET_MAX_LEVEL, PET_SKILL_RANKS, PET_SKILL_UNLOCK, petSkillPoints, petXpToNext } from './pets-data';
import type { PetId } from './pets-data';
import { HERO_MAX_LEVEL, HUB_ID, STAGE_POINT_MAX, TROPHY_POINT_MAX, heroXpToNext } from './talents-data';
import { heroPoints, heroSpent, levelForXp, talentNotes } from './talents';
import { allyDps } from './balance';

// ---------- State ----------
export interface AllyState {
  owned: boolean;
  /** Climb level (gold; reset by Reforge). */
  level: number;
  /** Permanent rank 1..ALLY_RANK_MAX and XP toward the next. */
  rank: number;
  xp: number;
  /** Ally talent tree: bit i = node i allocated (ALLY_TREE_SIZE bits). */
  tal: number;
}
export interface PetState {
  owned: boolean;
  /** Battles left until the egg hatches (0 = hatched). */
  hatch: number;
  level: number;
  xp: number;
  /** Skill ranks [Bond, Fang, Instinct, Signature], 0..PET_SKILL_RANKS. */
  skills: [number, number, number, number];
  /** PETS (order 106): the player's name for it; absent = the species name (old saves have none). */
  nick?: string;
}
// PETS (order 106): a pet name is 1-16 letters, digits, spaces, - or ' (trimmed, inner spaces collapsed).
export const PET_NICK_MAX = 16;
/** The cleaned name, '' for a blank one (= back to the species name), or null when it is not allowed. */
export function cleanNick(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  const n = x.trim().replace(/\s+/g, ' ');
  return n === '' || (n.length <= PET_NICK_MAX && /^[A-Za-z0-9 '-]+$/.test(n)) ? n : null;
}
export interface HeroState {
  level: number;
  xp: number;
  /** Allocated node ids (the hub always). Points are derived from level + bonuses, never stored. */
  talents: string[];
  /** Stage numbers whose boss was beaten once (each pays a point, stages 1..STAGE_POINT_MAX). */
  stages: number[];
  /** Talent points granted by trophies (<= TROPHY_POINT_MAX). */
  trophy: number;
  /** Day number of the last free respec (-HERO_RESPEC.days at start = the first is free). */
  respecDay: number;
  respecs: number;
}
export interface RosterState {
  v: 1;
  /** Bumped by every change that can move RosterMods (the cache key). Climb levels do not bump it. */
  rev: number;
  allies: Record<AllyId, AllyState>;
  active: [AllyId | null, AllyId | null];
  pets: Record<PetId, PetState>;
  pet: PetId | null;
  /** The active pet's attack clock (seconds or taps to the next attack) and its charge (team damage since its last attack). */
  run: { petIn: number; charge: number };
  treats: number;
  hero: HeroState;
}

// ---------- Context, actions, events (shared by every reducer and the UI host) ----------
export type SkyPhase = 'dawn' | 'day' | 'dusk' | 'night';
export interface RosterCtx {
  bestFloor: number;
  /** A boss fight is running (Guardian timer live): swaps are refused. */
  boss: boolean;
  /** Day number (server UTC days) for the free respec. */
  day: number;
  gold: number;
  goldPerMin: number;
  phase?: SkyPhase;
}
export type RosterAction =
  | { t: 'swap'; slot: Slot; ally: AllyId | null }
  | { t: 'allyTalent'; ally: AllyId; node: number }
  | { t: 'allyRespec'; ally: AllyId }
  | { t: 'pet'; pet: PetId }
  | { t: 'feed'; pet: PetId; n: number }
  | { t: 'petSkill'; pet: PetId; node: number }
  | { t: 'rename'; pet: PetId; nick: string } // PETS (order 106)
  | { t: 'hero'; nodes: string[] }
  | { t: 'heroRespec' };
export type RosterEvent =
  | { t: 'allyUnlock'; id: AllyId; src: string }
  | { t: 'allyRank'; id: AllyId; rank: number }
  | { t: 'allyXp'; id: AllyId; n: number }
  | { t: 'swap'; slot: Slot; id: AllyId | null }
  | { t: 'allyLevel'; id: AllyId; levels: number; cost: number }
  | { t: 'petUnlock'; id: PetId; src: string; egg: boolean }
  | { t: 'petHatch'; id: PetId }
  | { t: 'petLevel'; id: PetId; level: number }
  | { t: 'petEvolve'; id: PetId; tier: number }
  | { t: 'petActive'; id: PetId }
  | { t: 'treats'; n: number }
  | { t: 'heroLevel'; level: number; points: number }
  | { t: 'talent'; tree: 'hero' | AllyId | PetId; node: string }
  | { t: 'respec'; tree: 'hero' | AllyId; gold: number }
  | { t: 'heroPoint'; src: 'stage' | 'trophy'; n: number };
export interface RosterResult {
  ok: boolean;
  events: RosterEvent[];
  error?: string;
  /** Gold the host must take from the player (a paid respec), > 0. */
  gold?: number;
}
export const fail = (error: string): RosterResult => ({ ok: false, events: [], error });

// ---------- New ----------
export const newAlly = (): AllyState => ({ owned: false, level: 0, rank: 1, xp: 0, tal: 0 });
export const newPet = (): PetState => ({ owned: false, hatch: 0, level: 1, xp: 0, skills: [0, 0, 0, 0] });
export const HERO_RESPEC_START = -7;
export function newRoster(): RosterState {
  const allies = {} as Record<AllyId, AllyState>;
  for (const a of ALLY_IDS) allies[a] = newAlly();
  allies.brann = { ...newAlly(), owned: true, level: 1 };
  const pets = {} as Record<PetId, PetState>;
  for (const p of PET_IDS) pets[p] = newPet();
  return {
    v: 1, rev: 0, allies, active: ['brann', null], pets, pet: null, run: { petIn: 0, charge: 0 }, treats: 0,
    hero: { level: 1, xp: 0, talents: [HUB_ID], stages: [], trophy: 0, respecDay: HERO_RESPEC_START, respecs: 0 },
  };
}

// ---------- Bounds ----------
/** Highest climb level any ally can reach: its next level would cost more than 1e300 gold (the engine's LIMIT). */
export const ALLY_MAX_LEVEL = Math.floor(Math.log(1e300 / ALLY_CURVE.cost) / Math.log(ALLY_CURVE.growth)) + 1;
export const TREATS_MAX = 1e9;
export const CHARGE_MAX = 1e300;

// ---------- Ally tree validity (pure; allies.ts uses it too) ----------
export const allySpent = (tal: number): number => {
  let n = 0;
  for (let i = 0; i < ALLY_TREE_SIZE; i++) if (tal & (1 << i)) n++;
  return n;
};
/** Why this tree mask is not reachable at this rank, or null. */
export function allyTreeError(tal: number, rank: number): string | null {
  if (!Number.isInteger(tal) || tal < 0 || tal >= 1 << ALLY_TREE_SIZE) return 'bad mask';
  if (allySpent(tal) > rank) return 'more nodes than points';
  for (let b = 0; b < 3; b++) for (let s = 1; s < ALLY_TREE_STEPS; s++) {
    const i = b * ALLY_TREE_STEPS + s;
    if (tal & (1 << i) && !(tal & (1 << (i - 1)))) return 'a node without the one above it';
  }
  if (tal & (1 << ALLY_CAPSTONE) && allySpent(tal & ~(1 << ALLY_CAPSTONE)) < ALLY_CAPSTONE_NEEDS) return 'capstone too early';
  return null;
}
/** Why these pet skill ranks are not reachable at this level, or null. */
export function petSkillError(skills: readonly number[], level: number): string | null {
  if (skills.length !== 4 || skills.some((s) => !Number.isInteger(s) || s < 0 || s > PET_SKILL_RANKS)) return 'bad ranks';
  if (skills.some((s, i) => s > 0 && level < PET_SKILL_UNLOCK[i])) return 'locked skill';
  if (skills.reduce((a, b) => a + b, 0) > petSkillPoints(level)) return 'more ranks than points';
  return null;
}

// ---------- Decode (never throws) ----------
export interface RosterDecode { state: RosterState; notes: string[]; future?: boolean }
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const intIn = (x: unknown, lo: number, hi: number): number | null =>
  typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi ? x : null;
const numIn = (x: unknown, lo: number, hi: number): number | null =>
  typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : null;

/** Decodes a stored roster. `undefined` → null state is the caller's cue to run migrateFromV01 (needs the game state). */
export function decodeRoster(x: unknown): RosterDecode {
  const notes: string[] = [];
  const s = newRoster();
  if (!isObj(x)) return { state: s, notes: ['roster: not an object; fresh roster'] };
  if (typeof x.v === 'number' && x.v > 1) return { state: s, notes: [`roster: future version ${x.v}; fresh roster (keep the stored copy)`], future: true };
  if (x.v !== 1) notes.push('roster: missing version; read as v1');
  const note = (n: string): void => { notes.push(`roster: ${n}`); };
  s.rev = intIn(x.rev, 0, Number.MAX_SAFE_INTEGER) ?? (note('rev reset'), 0);

  const allies = isObj(x.allies) ? x.allies : (note('allies missing'), {});
  for (const id of ALLY_IDS) {
    const a = allies[id];
    if (a === undefined) continue;
    if (!isObj(a)) { note(`ally ${id} dropped`); continue; }
    const st = s.allies[id];
    st.owned = id === 'brann' || a.owned === true; // Brann starts with every player
    st.level = intIn(a.level, 0, ALLY_MAX_LEVEL) ?? (note(`ally ${id} level reset`), st.level);
    st.rank = intIn(a.rank, 1, ALLY_RANK_MAX) ?? (note(`ally ${id} rank reset`), 1);
    st.xp = numIn(a.xp, 0, allyXpToNext(st.rank)) ?? (note(`ally ${id} xp reset`), 0);
    if (st.rank === ALLY_RANK_MAX) st.xp = 0;
    const tal = typeof a.tal === 'number' ? a.tal : 0;
    st.tal = allyTreeError(tal, st.rank) === null ? tal : (note(`ally ${id} talents reset`), 0);
    if (!st.owned) { if (st.level || st.tal) note(`ally ${id} not owned: cleared`); Object.assign(st, { level: 0, tal: 0 }); }
  }
  for (const k of Object.keys(allies)) if (!ALLY_IDS.includes(k as AllyId)) note(`unknown ally ${k} dropped`);

  const act = Array.isArray(x.active) ? x.active : (note('active missing'), []);
  const picked: AllyId[] = [];
  for (const id of act.slice(0, 2)) {
    if (typeof id === 'string' && ALLY_IDS.includes(id as AllyId) && s.allies[id as AllyId].owned && !picked.includes(id as AllyId)) picked.push(id as AllyId);
    else if (id !== null) note(`active ${String(id)} dropped`);
  }
  if (picked.length === 0) {
    const first = ALLY_IDS.find((a) => s.allies[a].owned);
    if (first) { picked.push(first); note('no active ally: first owned set'); }
  }
  s.active = [picked[0] ?? null, picked[1] ?? null];

  const pets = isObj(x.pets) ? x.pets : (note('pets missing'), {});
  for (const id of PET_IDS) {
    const p = pets[id];
    if (p === undefined) continue;
    if (!isObj(p)) { note(`pet ${id} dropped`); continue; }
    const st = s.pets[id];
    st.owned = p.owned === true;
    st.hatch = intIn(p.hatch, 0, PETS[id].hatch) ?? (note(`pet ${id} hatch reset`), 0);
    st.level = intIn(p.level, 1, PET_MAX_LEVEL) ?? (note(`pet ${id} level reset`), 1);
    st.xp = numIn(p.xp, 0, petXpToNext(st.level)) ?? (note(`pet ${id} xp reset`), 0);
    if (st.level === PET_MAX_LEVEL) st.xp = 0;
    const sk = Array.isArray(p.skills) ? p.skills : [];
    st.skills = petSkillError(sk as number[], st.level) === null ? [sk[0], sk[1], sk[2], sk[3]] as PetState['skills'] : (note(`pet ${id} skills reset`), [0, 0, 0, 0]);
    if (!st.owned) Object.assign(st, newPet());
    else if (p.nick !== undefined) { // PETS (order 106): no nick = the species name
      const n = cleanNick(p.nick);
      if (!n) note(`pet ${id} nick reset`);
      else if (n !== PETS[id].name) st.nick = n;
    }
  }
  const pet = x.pet;
  s.pet = typeof pet === 'string' && PET_IDS.includes(pet as PetId) && s.pets[pet as PetId].owned && s.pets[pet as PetId].hatch === 0 ? (pet as PetId) : null;
  if (pet != null && s.pet === null) note('active pet dropped');
  const run = isObj(x.run) ? x.run : {};
  s.run.petIn = numIn(run.petIn, 0, 1e3) ?? 0;
  s.run.charge = numIn(run.charge, 0, CHARGE_MAX) ?? 0;
  s.treats = intIn(x.treats, 0, TREATS_MAX) ?? (x.treats === undefined ? 0 : (note('treats reset'), 0));

  const h = isObj(x.hero) ? x.hero : (note('hero missing'), {});
  s.hero.level = intIn(h.level, 1, HERO_MAX_LEVEL) ?? (note('hero level reset'), 1);
  s.hero.xp = numIn(h.xp, 0, heroXpToNext(s.hero.level)) ?? (note('hero xp reset'), 0);
  if (s.hero.level === HERO_MAX_LEVEL) s.hero.xp = 0;
  s.hero.stages = Array.isArray(h.stages) ? [...new Set(h.stages.filter((n): n is number => intIn(n, 1, 1e6) !== null))].sort((a, b) => a - b) : [];
  s.hero.trophy = intIn(h.trophy, 0, TROPHY_POINT_MAX) ?? 0;
  s.hero.respecDay = intIn(h.respecDay, -1e6, 1e7) ?? HERO_RESPEC_START;
  s.hero.respecs = intIn(h.respecs, 0, 1e9) ?? 0;
  const tal = Array.isArray(h.talents) ? h.talents.filter((t): t is string => typeof t === 'string') : [];
  const set = [...new Set([HUB_ID, ...tal])];
  const tn = talentNotes(set);
  if (tn.length || heroSpent(set) > heroPoints(s.hero)) { note(`hero talents reset (${tn[0] ?? 'over budget'})`); s.hero.talents = [HUB_ID]; }
  else s.hero.talents = set;
  return { state: s, notes };
}
/** The notes a decode of this state would produce (empty = valid). */
export const validateRoster = (r: RosterState): string[] => decodeRoster(JSON.parse(JSON.stringify(r))).notes;

// ---------- v0.1 migration ----------
/** v0.1 crew base costs (balance.ts K.crewCost at v0.1; roster-codec test cross-checks them). Their levels cost base x 1.07^L. */
export const V01_CREW_COST: readonly number[] = [10, 120, 1500, 2e4, 3e5];
export const V01_CREW_UNLOCK: readonly number[] = [1, 5, 12, 20, 30];
export interface V01Like {
  crew?: Partial<Record<keyof typeof CREW_TO_ALLY, number>>;
  bestFloor?: number;
  dragon?: { egg?: boolean; hatchKills?: number; level?: number; breathIn?: number; charge?: number };
  stats?: { kills?: number; guardianKills?: number };
}
/** XP a v0.1 player brings into the hero level (lifetime stats; documented in the design §6). */
export const V01_HERO_XP = { kill: 2, guardian: 15 } as const;
/** Gold spent on L levels of a unit with this base cost, from level `from`. */
export const spentOn = (base: number, from: number, to: number): number =>
  to <= from ? 0 : (base * ALLY_CURVE.growth ** from * (ALLY_CURVE.growth ** (to - from) - 1)) / (ALLY_CURVE.growth - 1);
/** Most ally climb levels `gold` buys starting at `level` on the shared curve. */
export function allyLevelsFor(level: number, gold: number): number {
  const g = ALLY_CURVE.growth;
  const first = ALLY_CURVE.cost * g ** level;
  if (!(gold >= first)) return 0;
  let n = Math.floor(Math.log((gold * (g - 1)) / first + 1) / Math.log(g));
  while (n > 0 && spentOn(ALLY_CURVE.cost, level, level + n) > gold * (1 + 1e-12)) n--;
  while (spentOn(ALLY_CURVE.cost, level, level + n + 1) <= gold) n++;
  return n;
}
/** DPS of an ally at a climb level on the shared curve: balance.ts owns the formula (the engine and the roster share it). */
export { allyDps };
/** Hero level for a total amount of XP. */
export { levelForXp };

/** Builds the roster for a v0.1 save (one with no `roster` field). Never throws. */
export function migrateFromV01(g: V01Like): RosterState {
  const r = newRoster();
  const best = Math.max(1, Math.floor(Number(g.bestFloor) || 1));
  const crew = g.crew ?? {};
  (Object.keys(CREW_TO_ALLY) as (keyof typeof CREW_TO_ALLY)[]).forEach((c, i) => {
    const id = CREW_TO_ALLY[c];
    const lv = Math.max(0, Math.min(ALLY_MAX_LEVEL, Math.floor(Number(crew[c]) || 0)));
    const a = r.allies[id];
    a.owned = a.owned || lv > 0 || best >= V01_CREW_UNLOCK[i];
    if (!a.owned) return;
    const from = i === 0 ? 1 : 0; // crew1 starts at Lv 1 for free, like Brann
    const gold = spentOn(V01_CREW_COST[i], from, Math.max(from, lv));
    a.level = Math.min(ALLY_MAX_LEVEL, from + allyLevelsFor(from, gold));
  });
  // The two strongest become active (role DPS on the shared curve).
  const owned = ALLY_IDS.filter((a) => r.allies[a].owned);
  const power = (a: AllyId): number => allyDps(r.allies[a].level) * ALLIES[a].dps;
  const top = [...owned].sort((a, b) => power(b) - power(a) || ALLY_IDS.indexOf(a) - ALLY_IDS.indexOf(b));
  r.active = [top[0] ?? 'brann', top[1] ?? null];
  // Hero level from lifetime stats; stage bosses already passed count as first kills (they pay their talent points).
  const kills = Math.max(0, Number(g.stats?.kills) || 0);
  const gk = Math.max(0, Number(g.stats?.guardianKills) || 0);
  const lv = levelForXp(Math.min(1e15, kills * V01_HERO_XP.kill + gk * V01_HERO_XP.guardian));
  r.hero.level = lv.level;
  r.hero.xp = lv.xp;
  r.hero.stages = STAGE_LAST_V01.map((last, i) => (best > last ? i + 1 : 0)).filter((n) => n > 0 && n <= STAGE_POINT_MAX);
  // The dragon → Vesper.
  const d = g.dragon ?? {};
  const dl = Math.max(0, Math.min(DRAGON_TO_PET_LEVEL.length, Math.floor(Number(d.level) || 0)));
  const v = r.pets.vesper;
  if (d.egg === true) {
    v.owned = true;
    v.hatch = Math.max(1, PETS.vesper.hatch - Math.max(0, Math.floor(Number(d.hatchKills) || 0)));
  } else if (dl >= 1) {
    v.owned = true;
    v.hatch = 0;
    v.level = DRAGON_TO_PET_LEVEL[dl - 1];
    r.pet = 'vesper';
    r.run.petIn = Math.max(0, Math.min(PETS.vesper.every, Number(d.breathIn) || 0));
    r.run.charge = Math.max(0, Math.min(CHARGE_MAX, Number(d.charge) || 0));
  }
  r.rev = 1;
  return r;
}
/** The last floor of stages 1..11 (= slice-gear stages.ts STAGES[].last; the integrator may swap in stageOf). */
export const STAGE_LAST_V01: readonly number[] = [10, 20, 30, 40, 50, 60, 80, 100, 130, 160, 200];
