/**
 * Gems and boss drops (v0.2 slice-gear, design §4, §5b, §8). Gems come ONLY from bosses and elites (and boss trophies);
 * this file holds the one drop entry point for boss/elite kills: gems, forge shards, caches and first-kill rewards.
 */
import type { Rng } from './api';
import { guardianSlot } from './assets';
import * as D from './gear-data';
import type { GearEvent, GearState, GemType, MaterialId, Res } from './gear-data';
import { addCur, addGem, bump, itemById, kindOf, pay, pickWeighted } from './gear';
import { isStageBossFloor, stageFirstSkyhearts, stageOf } from './stages';

export type BossKind = 'warden' | 'keeper' | 'stageBoss' | 'elite';
/** What kind of boss a kill was: elites are reported by the engine; Guardians by floor. */
export function bossKind(floor: number, elite: boolean): BossKind {
  if (elite) return 'elite';
  if (isStageBossFloor(floor)) return 'stageBoss';
  return floor % 10 === 0 ? 'keeper' : 'warden';
}
/** Gem types and tier weights for a stage (the last row repeats). */
export const gemStage = (stage: number) => D.GEM_STAGE[Math.min(stage, D.GEM_STAGE.length) - 1];
/** The shard that drops in a stage. */
export const shardOf = (stage: number): MaterialId => D.SHARD_IDS.find((m) => stage >= D.MATERIALS[m].stages[0] && stage <= D.MATERIALS[m].stages[1])!;

function rollGem(stage: number, rng: Rng): [GemType, number] {
  const row = gemStage(stage);
  const type = row.types[pickWeighted(row.types.map((t) => D.GEM_TYPE_WEIGHT[t]), rng)];
  return [type, pickWeighted(row.tiers, rng) + 1];
}
function freshDrops(g: GearState): GearState['drops'] {
  if (g.drops.day !== g.daily.day) g.drops = { day: g.daily.day, caches: 0, gems: 0, mats: 0 };
  return g.drops;
}

/** A Guardian or elite died on `floor`: gems, shards, caches (Guardians only) and first kills, under the daily caps. */
export function bossDrops(g: GearState, kill: { floor: number; elite: boolean }, rng: Rng): GearEvent[] {
  const ev: GearEvent[] = [];
  const floor = Math.max(1, Math.floor(kill.floor) || 1);
  const kind = bossKind(floor, kill.elite);
  const stage = stageOf(floor);
  const d = freshDrops(g);
  // gems
  const gemTries = kind === 'stageBoss' ? [D.GEM_DROP.stageBoss, D.GEM_DROP.stageBossSecond] : [D.GEM_DROP[kind]];
  for (const p of gemTries) {
    if (rng() >= p || d.gems >= D.GEM_DROP.dailyCap) continue;
    const [type, tier] = rollGem(stage.n, rng);
    d.gems++;
    addGem(g, type, tier, 1, `drop:${kind}`, ev);
  }
  // forge shards of this stage only
  const shard = shardOf(stage.n);
  let n = 0;
  if (kind === 'stageBoss') n = D.MAT_DROP.stageBoss[0] + (rng() < D.MAT_DROP.stageBoss[1] ? 1 : 0);
  else n = rng() < (kind === 'elite' ? D.MAT_DROP.elite : D.MAT_DROP.guardian) ? 1 : 0;
  n = Math.min(n, D.MAT_DROP.dailyCap - d.mats);
  if (n > 0) { g.mats[shard] += n; d.mats += n; ev.push({ t: 'mat', mat: shard, n, src: `drop:${kind}` }); }
  // caches (Guardians)
  if (kind !== 'elite') {
    const p = kind === 'warden' ? D.CACHE_DROP.warden : D.CACHE_DROP.keeper;
    const roll = rng();
    const grade = kind !== 'warden' && rng() < D.CACHE_DROP.keeperGale ? 'gale' : 'drift';
    if (roll < p && d.caches < D.CACHE_DROP.dailyCap) { d.caches++; g.caches[grade]++; ev.push({ t: 'cache', grade, n: 1 }); }
    bump(g, `boss${guardianSlot(floor)}`, 1, ev);
  }
  // first kills (once ever)
  if (kind === 'stageBoss' && !g.stageFirsts.includes(stage.n)) {
    g.stageFirsts = [...g.stageFirsts, stage.n].sort((a, b) => a - b);
    const sh = stageFirstSkyhearts(stage.n);
    addCur(g, 'skyhearts', sh, ev);
    ev.push({ t: 'stageFirst', stage: stage.n, skyhearts: sh });
  }
  if (kind === 'stageBoss') bump(g, 'stagesCleared', stage.n, ev);
  if (kind === 'elite' && !g.eliteFirsts.includes(stage.n)) {
    g.eliteFirsts = [...g.eliteFirsts, stage.n].sort((a, b) => a - b);
    ev.push({ t: 'eliteFirst', stage: stage.n });
  }
  return ev;
}

/** Published gem drop odds for a stage: chance of at least one gem per kill kind, and type x tier shares. */
export function gemDropTable(stage: number): { chance: Record<BossKind, number>; cells: { gem: GemType; tier: number; p: number }[] } {
  const row = gemStage(stage);
  const tw = row.types.reduce((t, x) => t + D.GEM_TYPE_WEIGHT[x], 0);
  const sw = row.tiers.reduce((a, b) => a + b, 0);
  const cells = row.types.flatMap((gem) => row.tiers.map((w, i) => ({ gem, tier: i + 1, p: (D.GEM_TYPE_WEIGHT[gem] / tw) * (w / sw) })).filter((c) => c.p > 0));
  return { chance: { warden: D.GEM_DROP.warden, keeper: D.GEM_DROP.keeper, stageBoss: D.GEM_DROP.stageBoss, elite: D.GEM_DROP.elite }, cells };
}

// ---------- Crafting ----------
export function craftGem(g: GearState, type: GemType, tier: number): Res {
  if (!D.GEM_TYPES.includes(type) || !(tier >= 1 && tier < D.GEM_TIERS)) return { ok: false, events: [], error: 'Cannot craft that' };
  if (g.gems[type][tier - 1] < D.GEM_CRAFT_IN) return { ok: false, events: [], error: `Need ${D.GEM_CRAFT_IN}` };
  const ev: GearEvent[] = [];
  if (!pay(g, [['glimmer', D.gemCraftCost(tier)]], ev)) return { ok: false, events: [], error: 'Not enough Glimmer' };
  g.gems[type][tier - 1] -= D.GEM_CRAFT_IN;
  addGem(g, type, tier + 1, 1, 'craft', ev);
  bump(g, 'craft', 1, ev);
  return { ok: true, events: ev };
}

// ---------- Sockets (free to swap; type-restricted per slot kind; one of each type per item) ----------
export function socketGem(g: GearState, id: number, index: number, type: GemType, tier: number): Res {
  const it = itemById(g, id);
  if (!it || !(index >= 0 && index < it.sockets.length)) return { ok: false, events: [], error: 'No such socket' };
  if (!D.SOCKET_TYPES[kindOf(it)].includes(type)) return { ok: false, events: [], error: 'That gem does not fit this slot' };
  if (it.sockets.some((s, i) => i !== index && s?.[0] === type)) return { ok: false, events: [], error: 'One of each gem type per item' };
  if (!(tier >= 1 && tier <= D.GEM_TIERS) || g.gems[type][tier - 1] < 1) return { ok: false, events: [], error: 'No such gem' };
  const ev: GearEvent[] = [];
  const old = it.sockets[index];
  if (old) g.gems[old[0]][old[1] - 1]++;
  g.gems[type][tier - 1]--;
  it.sockets[index] = [type, tier];
  ev.push({ t: 'socket', id, index, gem: type, tier });
  return { ok: true, events: ev };
}
export function unsocketGem(g: GearState, id: number, index: number): Res {
  const it = itemById(g, id);
  const old = it?.sockets[index];
  if (!it || !old) return { ok: false, events: [], error: 'Empty socket' };
  g.gems[old[0]][old[1] - 1]++;
  it.sockets[index] = null;
  return { ok: true, events: [{ t: 'socket', id, index, gem: null, tier: 0 }] };
}
/** Rare+ items can open one extra socket for Skyhearts. */
export function openSocket(g: GearState, id: number): Res {
  const it = itemById(g, id);
  if (!it || it.rarity < 2 || it.extraSocket) return { ok: false, events: [], error: 'Cannot open a socket here' };
  const ev: GearEvent[] = [];
  if (!pay(g, [['skyhearts', D.EXTRA_SOCKET_SKYHEARTS]], ev)) return { ok: false, events: [], error: 'Not enough Skyhearts' };
  it.extraSocket = true;
  it.sockets.push(null);
  return { ok: true, events: ev };
}
/** A random gem type a slot accepts (for the UI's "best fit" hint and the sim). */
export const fitTypes = (kind: D.SlotKind): readonly GemType[] => D.SOCKET_TYPES[kind];


