/**
 * Pet reducers and maths (v0.2 slice-roster). Pure. Design: docs/design/2026-11-14-roster-pets-talents.md §2.
 * Attack model (Vesper's, generalised): the pet's charge collects the team's damage since its last attack; an attack deals
 * share x charge (x guardianMult on Guardians, x RosterMods.petPower), so the pet deals p / (1 + p) of all damage over time.
 */
import type { Patch, PetCombat, PetExtra } from './allies-data';
import { PETS, PET_IDS, PET_MAX_LEVEL, PET_SKILL, PET_SKILL_RANKS, PET_SKILL_UNLOCK, PET_XP, petSkillPoints, petTier, petXpToNext } from './pets-data';
import type { PetDef, PetId } from './pets-data';
import type { PetState, RosterEvent, RosterResult, RosterState } from './roster-codec';
import { cleanNick, fail, PET_NICK_MAX } from './roster-codec';

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const at30 = (level: number): number => (Math.min(Math.max(level, 1), PET_MAX_LEVEL) - 1) / (PET_MAX_LEVEL - 1);
/** Base attack share at a level (Vesper: her v0.1 breath curve on the mapped levels). */
export function baseShare(def: PetDef, level: number): number {
  const k = def.knots;
  if (!k) return lerp(def.share[0], def.share[1], at30(level));
  const L = Math.min(Math.max(level, 1), PET_MAX_LEVEL);
  for (let i = 1; i < k.length; i++) if (L <= k[i][0]) return lerp(k[i - 1][1], k[i][1], (L - k[i - 1][0]) / (k[i][0] - k[i - 1][0]));
  return k[k.length - 1][1];
}
/** Buff size at a level, before the Bond skill and talents. */
export const baseBuff = (def: PetDef, level: number): number => lerp(def.buff.from, def.buff.to, at30(level));
export const skillsOf = (p: PetState): { bond: number; fang: number; instinct: number; sig: number } =>
  ({ bond: p.skills[0], fang: p.skills[1], instinct: p.skills[2], sig: p.skills[3] });

/** The pet's buff value now: base x (1 + Bond) x the talent factor (1 + petBuff share) x keystone mul. */
export function buffValue(id: PetId, p: PetState, talent = 1): number {
  return baseBuff(PETS[id], p.level) * (1 + PET_SKILL.bond * p.skills[0]) * talent;
}
/** Its attack after skills and the talent multipliers (petEvery share already as a multiplier, petPower is applied by the engine). */
export function petCombat(id: PetId, p: PetState, petEvery = 1): PetCombat {
  const def = PETS[id];
  const s = skillsOf(p);
  const every = def.trigger === 'timer'
    ? Math.round(def.every * (1 - PET_SKILL.timer * s.sig) * petEvery * 100) / 100
    : Math.max(2, Math.round(def.every * petEvery) - PET_SKILL.taps * s.sig);
  const share = Math.round(baseShare(def, p.level) * (1 + PET_SKILL.fang * s.fang) * 10000) / 10000;
  const extra = def.extra ? def.extra(1 + PET_SKILL.instinct * s.instinct) : null;
  // A pet without an extra puts its Instinct into Guardian damage instead.
  const guardianMult = Math.round(def.guardianMult * (def.extra ? 1 : 1 + PET_SKILL.instinctGuardian * s.instinct) * 1000) / 1000;
  return { id, trigger: def.trigger, every, share, guardianMult, type: def.type, phase: def.phase, extra };
}
/** The buff as a patch on RosterMods (or a nightGuard extra for the owl). */
export function petBuffPatch(id: PetId, p: PetState, talent = 1): { add: Patch; extra: PetExtra | null } {
  const def = PETS[id];
  const v = buffValue(id, p, talent);
  if (def.buff.key === 'nightGuard') return { add: {}, extra: { t: 'nightGuard', ms: Math.round(v * 10) / 10 } };
  return { add: { [def.buff.key]: v }, extra: null };
}
/** Share of all damage a pet deals over time: p / (1 + p) (exact for any profile; test roster-pets). */
export const damageShare = (share: number, petPower = 1): number => (share * petPower) / (1 + share * petPower);

// ---------- Reducers ----------
export function setPet(r: RosterState, id: PetId): RosterResult {
  const p = r.pets[id];
  if (!p?.owned) return fail('Not found yet');
  if (p.hatch > 0) return fail('Still an egg');
  if (r.pet === id) return fail('Already with you');
  r.pet = id;
  r.run = { petIn: petCombat(id, p).every, charge: 0 };
  r.rev++;
  return { ok: true, events: [{ t: 'petActive', id }] };
}
// PETS (order 106): the player names a pet; free, any time, eggs too. A blank name (or the species name) goes back to the default.
/** The pet's shown name: the player's name for it, else the species name. */
export const petName = (r: RosterState, id: PetId): string => r.pets[id]?.nick ?? PETS[id].name;
export function renamePet(r: RosterState, id: PetId, nick: string): RosterResult {
  const p = r.pets[id];
  if (!p?.owned) return fail('Not found yet');
  const n = cleanNick(nick);
  if (n === null) return fail(`Names use up to ${PET_NICK_MAX} letters, digits, spaces, - or '`);
  if (n === '' || n === PETS[id].name) delete p.nick;
  else p.nick = n;
  return { ok: true, events: [] };
}
export function addPetXp(r: RosterState, id: PetId, amount: number, ev: RosterEvent[]): void {
  const p = r.pets[id];
  if (!p.owned || p.hatch > 0 || !(amount > 0) || p.level >= PET_MAX_LEVEL) return;
  p.xp += amount;
  while (p.level < PET_MAX_LEVEL && p.xp >= petXpToNext(p.level)) {
    p.xp -= petXpToNext(p.level);
    const tier = petTier(p.level);
    p.level++;
    ev.push({ t: 'petLevel', id, level: p.level });
    if (petTier(p.level) !== tier) ev.push({ t: 'petEvolve', id, tier: petTier(p.level) });
    r.rev++;
  }
  if (p.level >= PET_MAX_LEVEL) p.xp = 0;
}
export function feedPet(r: RosterState, id: PetId, n: number): RosterResult {
  const p = r.pets[id];
  if (!p?.owned || p.hatch > 0) return fail('Not hatched');
  if (p.level >= PET_MAX_LEVEL) return fail('Fully grown');
  const k = Math.floor(n);
  if (!(k >= 1) || k > r.treats) return fail('No treats');
  r.treats -= k;
  const ev: RosterEvent[] = [{ t: 'treats', n: -k }];
  addPetXp(r, id, k * PET_XP.treat, ev);
  return { ok: true, events: ev };
}
export function petSkill(r: RosterState, id: PetId, node: number): RosterResult {
  const p = r.pets[id];
  if (!p?.owned || p.hatch > 0) return fail('Not hatched');
  if (!Number.isInteger(node) || node < 0 || node > 3) return fail('Unknown skill');
  if (p.level < PET_SKILL_UNLOCK[node]) return fail(`Unlocks at level ${PET_SKILL_UNLOCK[node]}`);
  if (p.skills[node] >= PET_SKILL_RANKS) return fail('Maxed');
  if (p.skills.reduce((a, b) => a + b, 0) >= petSkillPoints(p.level)) return fail('No skill points');
  p.skills[node]++;
  r.rev++;
  return { ok: true, events: [{ t: 'talent', tree: id, node: String(node) }] };
}
/** A pet arrives: as an egg (hatch battles), or a duplicate turns into treats. The first hatched pet becomes active. */
export function grantPet(r: RosterState, id: PetId, src: string, ev: RosterEvent[], dupeTreats = 3): void {
  const p = r.pets[id];
  if (p.owned) { r.treats = Math.min(1e9, r.treats + dupeTreats); ev.push({ t: 'treats', n: dupeTreats }); return; }
  p.owned = true;
  p.hatch = PETS[id].hatch;
  p.level = 1;
  p.xp = 0;
  ev.push({ t: 'petUnlock', id, src, egg: true });
}
/** R2-UI D23: with no hatched pet, the egg that hatches first (eggBattle's order) is the pet to show; null = none. */
export function nextEgg(r: RosterState): PetId | null {
  if (r.pet && r.pets[r.pet]?.owned && r.pets[r.pet].hatch === 0) return null;
  let best: PetId | null = null;
  for (const id of PET_IDS) { const p = r.pets[id]; if (p.owned && p.hatch > 0 && (!best || p.hatch < r.pets[best].hatch)) best = id; }
  return best;
}
/** One battle (a kill or a Guardian fail): every egg counts down; a hatch with no active pet makes it active. */
export function eggBattle(r: RosterState, ev: RosterEvent[]): void {
  for (const id of PET_IDS) {
    const p = r.pets[id];
    if (!p.owned || p.hatch <= 0) continue;
    p.hatch--;
    if (p.hatch === 0) {
      ev.push({ t: 'petHatch', id });
      if (r.pet === null) { r.pet = id; r.run = { petIn: petCombat(id, p).every, charge: 0 }; ev.push({ t: 'petActive', id }); }
      r.rev++;
    }
  }
}
export { PETS, PET_IDS };
