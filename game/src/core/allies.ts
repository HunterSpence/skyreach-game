/**
 * Roster hub (v0.2 slice-roster): ally reducers, unlocks, XP from fights, the summon/forge hooks, RosterMods (cached by rev),
 * the cross-system soft cap, the one action reducer the UI host calls, and the leaderboard team snapshot.
 * Pure. Design: docs/design/2026-11-14-roster-pets-talents.md §1, §4.
 */
import {
  ALLIES, ALLY_CAPSTONE, ALLY_CAPSTONE_NEEDS, ALLY_IDS, ALLY_RANK, ALLY_RANK_MAX, ALLY_RESPEC, ALLY_TREE, ALLY_TREE_STEPS, ALLY_XP, ATTACK_KINDS,
  MULT_KEYS, ADD_KEYS, ROSTER_CAPS, SUMMON_ALLIES, SUMMON_ODDS, allyXpToNext, duoOf, neutralRosterMods,
} from './allies-data';
import type { AllyCombat, AllyId, NumKey, OwnPatch, Patch, PatchKey, RosterMods, Slot } from './allies-data';
import { PETS, PET_IDS, PET_XP, SUMMON_PETS } from './pets-data';
import type { PetId } from './pets-data';
import { addPetXp, buffValue, eggBattle, feedPet, grantPet, petBuffPatch, petCombat, petSkill, renamePet, setPet } from './pets';
import { addHeroXp, allocHero, heroPatch, mergeProc, respecHero } from './talents';
import { HERO_XP, STAGE_POINT_MAX, TROPHY_POINT_MAX } from './talents-data';
import { allyDps, allySpent, allyTreeError, fail, ALLY_MAX_LEVEL, spentOn } from './roster-codec';
import type { RosterAction, RosterCtx, RosterEvent, RosterResult, RosterState } from './roster-codec';
import { ALLY_CURVE } from './allies-data';

export { allyDps } from './roster-codec';

// ---------- Climb levels (gold) ----------
/** Gold for n climb levels from `level` (the engine multiplies its class discount in). */
export const allyCost = (level: number, n = 1): number => spentOn(ALLY_CURVE.cost, level, level + n);
/** Buys climb levels for an owned ally (the engine passes its gold and deducts `cost`). n = 'max' buys what `gold` affords. */
export function buyAlly(r: RosterState, id: AllyId, gold: number, n: number | 'max', costMult = 1): { levels: number; cost: number; events: RosterEvent[] } {
  const a = r.allies[id];
  if (!a?.owned) return { levels: 0, cost: 0, events: [] };
  let k = n === 'max' ? 0 : Math.max(0, Math.floor(n));
  if (n === 'max') {
    const g = ALLY_CURVE.growth;
    const first = ALLY_CURVE.cost * costMult * g ** a.level;
    if (gold >= first) {
      k = Math.floor(Math.log((gold * (g - 1)) / first + 1) / Math.log(g));
      while (k > 0 && allyCost(a.level, k) * costMult > gold) k--;
      while (allyCost(a.level, k + 1) * costMult <= gold) k++;
    }
  }
  k = Math.min(k, ALLY_MAX_LEVEL - a.level);
  const cost = allyCost(a.level, k) * costMult;
  if (k <= 0 || !(gold >= cost)) return { levels: 0, cost: 0, events: [] };
  a.level += k;
  return { levels: k, cost, events: [{ t: 'allyLevel', id, levels: k, cost }] };
}
/** Reforge: every climb level resets; the first active ally restarts at Lv 1 (an idle player earns from t = 0, as crew1 did). */
export function reforgeRoster(r: RosterState): void {
  for (const id of ALLY_IDS) r.allies[id].level = 0;
  const first = r.active[0] ?? 'brann';
  r.allies[first].level = 1;
}

// ---------- Swaps ----------
export function swap(r: RosterState, slot: Slot, id: AllyId | null, ctx: Pick<RosterCtx, 'boss'>): RosterResult {
  if (ctx.boss) return fail('Not during a boss fight');
  if (slot !== 0 && slot !== 1) return fail('Unknown slot');
  if (id !== null && !r.allies[id]?.owned) return fail('Not recruited yet');
  if (id !== null && slot === 1 && ALLY_IDS.filter((a) => r.allies[a].owned).length < 2) return fail('Recruit a second ally first');
  const other = r.active[slot === 0 ? 1 : 0];
  if (r.active[slot] === id) return fail('Already there');
  const next: [AllyId | null, AllyId | null] = [...r.active];
  if (id !== null && other === id) next[slot === 0 ? 1 : 0] = r.active[slot]; // swapping the two slots
  next[slot] = id;
  if (next[0] === null && next[1] === null) return fail('Keep at least one ally');
  if (next[0] === null) { next[0] = next[1]; next[1] = null; }
  // A climb's first ally keeps earning from t = 0: an ally stepping in at Lv 0 with nothing else levelled gets Lv 1.
  r.active = next;
  for (const a of next) if (a && r.allies[a].level === 0 && next.every((b) => !b || r.allies[b].level === 0)) r.allies[a].level = 1;
  r.rev++;
  const ev: RosterEvent[] = [{ t: 'swap', slot: 0, id: next[0] }, { t: 'swap', slot: 1, id: next[1] }];
  return { ok: true, events: ev };
}

// ---------- Ally talents ----------
export const allyPoints = (rank: number): number => rank;
export function allyTalent(r: RosterState, id: AllyId, node: number): RosterResult {
  const a = r.allies[id];
  if (!a?.owned) return fail('Not recruited yet');
  if (!Number.isInteger(node) || node < 0 || node > ALLY_CAPSTONE) return fail('Unknown node');
  if (a.tal & (1 << node)) return fail('Already learned');
  if (allySpent(a.tal) >= allyPoints(a.rank)) return fail('No points: rank up this ally');
  if (node === ALLY_CAPSTONE && allySpent(a.tal) < ALLY_CAPSTONE_NEEDS) return fail(`Needs ${ALLY_CAPSTONE_NEEDS} points in this tree`);
  if (node !== ALLY_CAPSTONE && node % ALLY_TREE_STEPS > 0 && !(a.tal & (1 << (node - 1)))) return fail('Learn the node above first');
  const next = a.tal | (1 << node);
  if (allyTreeError(next, a.rank)) return fail('Not allowed');
  a.tal = next;
  r.rev++;
  return { ok: true, events: [{ t: 'talent', tree: id, node: String(node) }] };
}
export const allyRespecCost = (rank: number, ctx: Pick<RosterCtx, 'goldPerMin'>): number =>
  rank <= ALLY_RESPEC.freeRank ? 0 : Math.max(ALLY_RESPEC.min, Math.ceil(ALLY_RESPEC.minutes * Math.max(0, ctx.goldPerMin || 0)));
export function allyRespec(r: RosterState, id: AllyId, ctx: RosterCtx): RosterResult {
  const a = r.allies[id];
  if (!a?.owned || a.tal === 0) return fail('Nothing to reset');
  const gold = allyRespecCost(a.rank, ctx);
  if (!(ctx.gold >= gold)) return fail('Not enough gold');
  a.tal = 0;
  r.rev++;
  return { ok: true, events: [{ t: 'respec', tree: id, gold }], gold: gold || undefined };
}

// ---------- XP, unlocks and hooks ----------
export type XpEvent =
  | { t: 'kill'; floor: number; guardian?: boolean }
  | { t: 'fail' } // a Guardian fail: a battle for the eggs, no XP
  | { t: 'stageBoss'; stage: number } // a stage boss beaten (first time pays XP and a talent point)
  | { t: 'quest'; n?: number }
  | { t: 'offline'; kills: number; floor: number };
export function addAllyXp(r: RosterState, id: AllyId, amount: number, ev: RosterEvent[]): void {
  const a = r.allies[id];
  if (!a.owned || !(amount > 0) || a.rank >= ALLY_RANK_MAX) return;
  a.xp += amount;
  while (a.rank < ALLY_RANK_MAX && a.xp >= allyXpToNext(a.rank)) {
    a.xp -= allyXpToNext(a.rank);
    a.rank++;
    r.rev++;
    ev.push({ t: 'allyRank', id, rank: a.rank });
  }
  if (a.rank >= ALLY_RANK_MAX) a.xp = 0;
}
/** Applies a batch of fight happenings: hero XP, the active allies' and pet's XP, egg battles, stage-boss points. */
export function gainXp(r: RosterState, evs: readonly XpEvent[]): RosterEvent[] {
  const ev: RosterEvent[] = [];
  let hero = 0, unit = 0;
  for (const e of evs) {
    if (e.t === 'kill') {
      hero += e.guardian ? HERO_XP.guardian(e.floor) : HERO_XP.kill(e.floor);
      unit += e.guardian ? ALLY_XP.guardian : ALLY_XP.kill;
      eggBattle(r, ev);
    } else if (e.t === 'fail') eggBattle(r, ev);
    else if (e.t === 'quest') hero += HERO_XP.quest * Math.max(1, Math.floor(e.n ?? 1));
    else if (e.t === 'offline') {
      const k = Math.max(0, Math.floor(e.kills));
      hero += k * HERO_XP.kill(e.floor) * HERO_XP.offlineShare;
      unit += k * ALLY_XP.kill * HERO_XP.offlineShare;
    } else if (e.t === 'stageBoss' && Number.isInteger(e.stage) && e.stage >= 1 && !r.hero.stages.includes(e.stage)) {
      r.hero.stages.push(e.stage);
      r.hero.stages.sort((a, b) => a - b);
      hero += HERO_XP.stageBossFirst(e.stage);
      if (e.stage <= STAGE_POINT_MAX) ev.push({ t: 'heroPoint', src: 'stage', n: 1 });
    }
  }
  addHeroXp(r.hero, hero, ev);
  for (const a of activeAllies(r)) addAllyXp(r, a, unit, ev);
  if (r.pet) addPetXp(r, r.pet, unit * (PET_XP.kill / ALLY_XP.kill), ev);
  return ev;
}
export function grantTrophyPoint(r: RosterState): RosterEvent[] {
  if (r.hero.trophy >= TROPHY_POINT_MAX) return [];
  r.hero.trophy++;
  return [{ t: 'heroPoint', src: 'trophy', n: 1 }];
}
export function grantTreats(r: RosterState, n: number): RosterEvent[] {
  const k = Math.max(0, Math.floor(n));
  if (!k) return [];
  r.treats = Math.min(1e9, r.treats + k);
  return [{ t: 'treats', n: k }];
}
export function recruit(r: RosterState, id: AllyId, src: string, ev: RosterEvent[]): void {
  const a = r.allies[id];
  if (a.owned) return;
  a.owned = true;
  ev.push({ t: 'allyUnlock', id, src });
  if (r.active[1] === null && r.active[0] !== id) { r.active[1] = id; r.rev++; ev.push({ t: 'swap', slot: 1, id }); }
}
/** Progress-based unlocks (floors, stage bosses, trophies) for allies and pets. Call on newBest / stage boss / trophy. */
/** `skip`: ids whose own sources wait (an open or deferred pick: the engine recruits / grants those itself). */
export function checkUnlocks(r: RosterState, p: { bestFloor: number; trophies?: readonly string[]; firstGuardian?: boolean; skip?: readonly string[] }): RosterEvent[] {
  const ev: RosterEvent[] = [];
  const met = (s: (typeof ALLIES)[AllyId]['sources'][number]): boolean =>
    (s.t === 'floor' && p.bestFloor >= s.floor) || (s.t === 'stageBoss' && r.hero.stages.includes(s.stage)) ||
    (s.t === 'trophy' && !!p.trophies?.includes(s.id)) || s.t === 'start';
  for (const id of ALLY_IDS) {
    if (p.skip?.includes(id)) continue;
    const s = ALLIES[id].sources.find(met);
    if (s && !r.allies[id].owned) recruit(r, id, s.t, ev);
  }
  for (const id of PET_IDS) {
    if (r.pets[id].owned || p.skip?.includes(id)) continue;
    const s = PETS[id].sources.find((x) => (x.t === 'firstGuardian' && p.firstGuardian) || (x.t !== 'firstGuardian' && x.t !== 'den' && x.t !== 'summon' && met(x as never)));
    if (s) grantPet(r, id, s.t, ev);
  }
  return ev;
}
/** gacha.ts hook, once per pull at integration: rarity = the pull's gear rarity (3 Epic, 4 Legendary). */
export function rosterSummon(r: RosterState, rarity: number, rng: () => number): RosterEvent[] {
  const ev: RosterEvent[] = [];
  const pa = SUMMON_ODDS.ally[rarity] ?? 0, pp = SUMMON_ODDS.pet[rarity] ?? 0;
  const roll = rng();
  if (roll < pa) {
    const fresh = SUMMON_ALLIES.filter((a) => !r.allies[a].owned);
    if (fresh.length) recruit(r, fresh[Math.min(fresh.length - 1, Math.floor(rng() * fresh.length))], 'summon', ev);
    else {
      const id = SUMMON_ALLIES[Math.min(SUMMON_ALLIES.length - 1, Math.floor(rng() * SUMMON_ALLIES.length))];
      ev.push({ t: 'allyXp', id, n: ALLY_XP.dupe });
      addAllyXp(r, id, ALLY_XP.dupe, ev);
    }
  } else if (roll < pa + pp) {
    const fresh = SUMMON_PETS.filter((p) => !r.pets[p].owned);
    const pick = (fresh.length ? fresh : SUMMON_PETS)[Math.floor(rng() * (fresh.length || SUMMON_PETS.length)) % (fresh.length || SUMMON_PETS.length)];
    grantPet(r, pick, 'summon', ev);
  }
  return ev;
}
/** forge.ts hook: a crafted recipe that recruits an ally. */
export function forgeUnlock(r: RosterState, recipe: string): RosterEvent[] {
  const ev: RosterEvent[] = [];
  for (const id of ALLY_IDS) if (ALLIES[id].sources.some((s) => s.t === 'forge' && s.recipe === recipe)) recruit(r, id, 'forge', ev);
  return ev;
}
/** A Den egg (quests, calendar): a chosen pet or the first den pet not owned yet. */
export function grantEgg(r: RosterState, id?: PetId): RosterEvent[] {
  const ev: RosterEvent[] = [];
  const pick = id ?? PET_IDS.find((p) => !r.pets[p].owned && PETS[p].sources.some((s) => s.t === 'den'));
  if (pick) grantPet(r, pick, 'den', ev);
  else return grantTreats(r, 3);
  return ev;
}

/** A pet's buff value now, with the hero's petBuff talents (what its card shows). */
export function petBuffNow(r: RosterState, id: PetId): number {
  const hp = heroPatch(r.hero.talents);
  return buffValue(id, r.pets[id], (1 + (hp.add.petBuff ?? 0)) * (hp.mul.petBuff ?? 1));
}

// ---------- RosterMods ----------
export const activeAllies = (r: RosterState): AllyId[] => {
  const solo = heroPatch(r.hero.talents).procs.some((p) => p.t === 'solo');
  return (solo ? [r.active[0]] : r.active).filter((a): a is AllyId => a !== null && r.allies[a].owned);
};
/** An ally's own tree: own-patch and global patch from its allocated nodes (+ capstone). */
export function allyTreePatch(id: AllyId, tal: number): { own: OwnPatch; add: Patch } {
  const own: OwnPatch = {};
  const add: Patch = {};
  const put = <K extends string>(t: Partial<Record<K, number>>, p?: Partial<Record<K, number>>): void => {
    for (const [k, v] of Object.entries(p ?? {}) as [K, number][]) t[k] = (t[k] ?? 0) + v;
  };
  for (let b = 0; b < 3; b++) for (let s = 0; s < ALLY_TREE_STEPS; s++) {
    if (!(tal & (1 << (b * ALLY_TREE_STEPS + s)))) continue;
    put(own, ALLY_TREE[b][s].own);
    put(add, ALLY_TREE[b][s].add);
  }
  if (tal & (1 << ALLY_CAPSTONE)) { put(own, ALLIES[id].capstone.own); put(add, ALLIES[id].capstone.add); }
  return { own, add };
}
/** An ally's combat numbers in a slot (also for the UI's inactive cards: duo and solo apply only when they would). */
export function allyCombat(r: RosterState, id: AllyId, slot: Slot, ctx: { duoOwn?: OwnPatch; duoBoost?: number; allyHp?: number; solo?: { dps: number; hp: number } | null; phaseAdd?: number } = {}): AllyCombat {
  const def = ALLIES[id];
  const a = r.allies[id];
  const { own } = allyTreePatch(id, a.tal);
  const boost = 1 + (ctx.duoBoost ?? 0);
  const d = ctx.duoOwn ?? {};
  const rank = Math.max(0, a.rank - 1);
  const solo = ctx.solo ?? null;
  const sigPower = 1 + (own.sig ?? 0) + (d.sig ?? 0) * boost;
  const phase = def.phase ? { ...def.phase, mult: def.phase.mult + (ctx.phaseAdd ?? 0) } : ctx.phaseAdd ? { phase: 'night' as const, mult: 1 + ctx.phaseAdd } : null;
  return {
    id, slot,
    dpsMult: def.dps * (1 + ALLY_RANK.dps * rank) * (1 + (own.own ?? 0) + (d.own ?? 0) * boost) * (solo ? solo.dps : 1),
    hpMult: def.hp * (1 + ALLY_RANK.hp * rank) * (1 + (own.ownHp ?? 0) + (ctx.allyHp ?? 0)) * (solo ? solo.hp : 1),
    every: Math.round(def.every * (1 - (own.speed ?? 0)) * 100) / 100,
    type: def.type, target: def.target, sigPower,
    signature: def.signature.proc(sigPower),
    phase,
    boss: 1 + (own.ownBoss ?? 0),
  };
}
const clamp = (x: number, [lo, hi]: readonly [number, number]): number => Math.min(hi, Math.max(lo, x));
/** Every roster modifier. Shares on an axis add (talents + ally trees + pet buff + duo), keystone multipliers multiply, then the
 *  ROSTER_CAPS clamp. Pure; prefer rosterModsCached in anything that runs often. */
export function rosterMods(r: RosterState): RosterMods {
  const m = neutralRosterMods();
  const hp = heroPatch(r.hero.talents);
  const share: Patch = { ...hp.add };
  const addTo = (p: Patch, k = 1): void => { for (const [key, v] of Object.entries(p) as [PatchKey, number][]) share[key] = (share[key] ?? 0) + v * k; };
  const actives = activeAllies(r);
  for (const id of actives) addTo(allyTreePatch(id, r.allies[id].tal).add);
  // Duo
  const duo = actives.length === 2 ? duoOf(actives[0], actives[1]) : null;
  const boost = share.duoBoost ?? 0;
  if (duo) { addTo(duo.add ?? {}, 1 + boost); m.duo = { id: duo.id, name: duo.name, text: duo.text }; }
  // Pet buff
  if (r.pet && r.pets[r.pet]?.owned && r.pets[r.pet].hatch === 0) {
    const talent = (1 + (share.petBuff ?? 0)) * (hp.mul.petBuff ?? 1);
    const b = petBuffPatch(r.pet, r.pets[r.pet], talent);
    addTo(b.add);
    m.pet = petCombat(r.pet, r.pets[r.pet], clamp((1 + (share.petEvery ?? 0)) * (hp.mul.petEvery ?? 1), ROSTER_CAPS.petEvery));
    if (b.extra) m.pet = { ...m.pet, extra: b.extra };
  }
  for (const k of MULT_KEYS) m[k] = clamp((1 + (share[k] ?? 0)) * (hp.mul[k] ?? 1), ROSTER_CAPS[k]);
  for (const k of ADD_KEYS) m[k] = clamp((share[k] ?? 0) * (hp.mul[k] ?? 1), ROSTER_CAPS[k]);
  // Allies
  const solo = (hp.procs.find((p) => p.t === 'solo') as { dps: number; hp: number } | undefined) ?? null;
  m.allies = actives.map((id, i) => allyCombat(r, id, i as Slot, {
    duoOwn: duo?.own, duoBoost: boost, allyHp: share.allyHp ?? 0, solo,
    phaseAdd: duo?.phase ? duo.phase.mult * (1 + boost) : 0,
  }));
  // Answers: each active ally answers one kind; duos add; talents add to every answer the party has.
  for (const id of actives) m.answers[ALLIES[id].answer.kind] += ALLIES[id].answer.cut;
  for (const [k, v] of Object.entries(duo?.answers ?? {})) m.answers[k as keyof typeof m.answers] += (v ?? 0) * (1 + boost);
  for (const k of ATTACK_KINDS) if (m.answers[k] > 0) m.answers[k] = Math.min(ROSTER_CAPS.answer, m.answers[k] + (share.answer ?? 0));
  for (const p of hp.procs) if (p.t !== 'solo') mergeProc(m.procs, p);
  if (solo) m.procs.push({ t: 'solo', dps: solo.dps, hp: solo.hp });
  return m;
}
const modsCache = new WeakMap<RosterState, { rev: number; mods: RosterMods }>();
/** rosterMods recomputed only when r.rev moved (every reducer that changes a modifier bumps it). */
export function rosterModsCached(r: RosterState): RosterMods {
  const c = modsCache.get(r);
  if (c && c.rev === r.rev) return c.mods;
  const mods = rosterMods(r);
  modsCache.set(r, { rev: r.rev, mods });
  return mods;
}
/** Soft cap for a product of systems on one axis: M up to the knee S, then S x (M/S)^k. Continuous, monotonic, never above M. */
export const softCap = (M: number, S: number, k = 0.5): number => (M <= S ? M : S * (M / S) ** k);
/** Knees per axis for the gear x roster x atlas product (Sparks stay outside). Design §4.3. */
export const SOFT_KNEE = { tap: 12, crew: 3, gold: 4, survival: 6 } as const;

// ---------- One action reducer for the UI host ----------
export function rosterAct(r: RosterState, a: RosterAction, ctx: RosterCtx): RosterResult {
  switch (a.t) {
    case 'swap': return swap(r, a.slot, a.ally, ctx);
    case 'allyTalent': return allyTalent(r, a.ally, a.node);
    case 'allyRespec': return allyRespec(r, a.ally, ctx);
    case 'pet': return setPet(r, a.pet);
    case 'feed': return feedPet(r, a.pet, a.n);
    case 'petSkill': return petSkill(r, a.pet, a.node);
    case 'rename': return renamePet(r, a.pet, a.nick); // PETS (order 106)
    case 'hero': { const res = allocHero(r.hero, a.nodes); if (res.ok) r.rev++; return res; }
    case 'heroRespec': { const res = respecHero(r.hero, ctx); if (res.ok) r.rev++; return res; }
    default: return fail('Unknown action');
  }
}

// ---------- Leaderboard ----------
/** The team in use, posted with each new leaderboard best (slice-chat teamArchetype() reads the tags). '' = an empty slot. */
export function teamSnapshot(state: { climberClass: string; roster: RosterState }, extra: { route?: string; setId?: string } = {}):
  { classId: string; allies: [string, string]; pet: string; route?: string; setId?: string } {
  const r = state.roster;
  const act = activeAllies(r);
  return {
    classId: state.climberClass,
    allies: [act[0] ?? '', act[1] ?? ''],
    pet: r.pet && r.pets[r.pet]?.hatch === 0 ? r.pet : '',
    ...(extra.route ? { route: extra.route } : {}),
    ...(extra.setId ? { setId: extra.setId } : {}),
  };
}
export type { NumKey };
