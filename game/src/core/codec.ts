/** Save codec, rival code and number formatting. Pure JS (no crypto.subtle: LAN http is not a secure context). */
import { ABILITY_IDS, ATTACK_KINDS, BOON_IDS, CLASS_IDS, CREW_IDS, SUMMIT_IDS } from './api';
import type { AtlasNodeId, AttackKind, Foe, GameState, GuardTier, ImportResult, RivalCard } from './api';
import * as B from './balance';
import { encSeed, newCrewHp, newParty, newSky, newTally, PICK_OPTIONS, resume, syncLevels } from './engine';
import { ALLIES, CREW_TO_ALLY } from './allies-data';
import { V01_CREW_COST, decodeRoster, migrateFromV01, spentOn } from './roster-codec';
import { decodeGear } from './gear-codec';
import { guardian, newBossState } from './bosses';
import type { BossStep } from './bosses';
import { guardianSlot } from './assets';
import { decodeAttrs, trimAttrs } from './attributes'; // STATS (order 87)

const SAVE_PREFIX = 'SKY1';
const RIVAL_PREFIX = 'SKYR1';

export function fnv1a32(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function pack(prefix: string, body: unknown): string {
  const b64 = btoa(JSON.stringify(body));
  return `${prefix}:${b64}:${fnv1a32(b64)}`;
}

/** Parsed JSON of a `prefix:b64:hash` code, or an error string. Never throws. */
function unpack(prefix: string, code: unknown): { ok: true; body: unknown } | { ok: false; error: string } {
  if (typeof code !== 'string') return { ok: false, error: 'Not a code' };
  const parts = code.trim().split(':');
  if (parts.length !== 3 || parts[0] !== prefix) return { ok: false, error: `Code must start with ${prefix}:` };
  const [, b64, hash] = parts;
  if (fnv1a32(b64) !== hash.toLowerCase()) return { ok: false, error: 'Checksum mismatch (code damaged or cut off)' };
  try {
    return { ok: true, body: JSON.parse(atob(b64)) };
  } catch {
    return { ok: false, error: 'Code is not readable' };
  }
}

/** The roster's level mirror follows state.crew first (a direct write to crew must not export a stale copy). */
// BREAK (order 109): a save taken on the break card stores a 10 ms hold (JSON has no Infinity): the reload starts the next floor
export const exportSave = (s: GameState): string =>
  (syncLevels(s), pack(SAVE_PREFIX, s.enc.pause === Infinity ? { ...s, enc: { ...s.enc, pause: 0.01 } } : s));

/** The same uint32 seed for everyone on a UTC day (daily goals, a daily route, etc. without a server). `day` = 'YYYY-MM-DD' or epoch
 *  ms (read as its UTC date). Pure: the caller supplies the date. */
export function dailySeed(day: string | number): number {
  const d = typeof day === 'number' ? (Number.isFinite(day) ? new Date(day).toISOString().slice(0, 10) : '') : day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`dailySeed: not a UTC date: ${String(day)}`);
  return parseInt(fnv1a32(`skyreach-daily:${d}`), 16) >>> 0;
}

// ---------- Validation (trust boundary: pasted codes) ----------
class Invalid extends Error {}
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
function keysExactly(o: Record<string, unknown>, keys: readonly string[], where: string, optional: readonly string[] = []): void {
  for (const k of Object.keys(o)) if (!keys.includes(k) && !optional.includes(k)) throw new Invalid(`Unknown field ${where}.${k}`);
  for (const k of keys) if (!(k in o)) throw new Invalid(`Missing field ${where}.${k}`);
}
/** A finite number in [min (default 0), max (default LIMIT)]. Above max = beyond what the game can produce (the content horizon). */
function num(x: unknown, where: string, opt: { int?: boolean; min?: number; max?: number } = {}): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Invalid(`${where} is not a finite number`);
  if (x < (opt.min ?? 0)) throw new Invalid(`${where} is out of range`);
  const max = Math.min(opt.max ?? B.LIMIT, B.LIMIT);
  if (x > max) throw new Invalid(`${where} is too large (the game cannot produce more than ${formatNumber(max)})`);
  if (opt.int && !Number.isInteger(x)) throw new Invalid(`${where} must be a whole number`);
  return x;
}
/** Counters and times: whole counts / seconds up to 2^53. */
const COUNT = { int: true, max: B.COUNT_LIMIT } as const;
const TIME = { max: B.COUNT_LIMIT } as const;
function classId(x: unknown): GameState['climberClass'] {
  if (!CLASS_IDS.includes(x as GameState['climberClass'])) throw new Invalid(`Unknown class ${String(x)}`);
  return x as GameState['climberClass'];
}
// AUTOBUY (order 90)
function reserve(x: unknown): number {
  if (!B.AUTO_RESERVES.includes(x as never)) throw new Invalid('autoReserve is invalid');
  return x as number;
}
function bool(x: unknown, where: string): boolean {
  if (typeof x !== 'boolean') throw new Invalid(`${where} must be true or false`);
  return x;
}
function idList<T extends string>(x: unknown, ids: readonly T[], where: string): T[] {
  if (!Array.isArray(x)) throw new Invalid(`${where} must be a list`);
  for (const v of x) if (!ids.includes(v as T)) throw new Invalid(`Unknown id in ${where}: ${String(v)}`);
  if (new Set(x).size !== x.length) throw new Invalid(`Duplicate id in ${where}`);
  return [...(x as T[])];
}

/** The save body version this build writes. v1 = v0.1 (2026-11-13); v2 = v0.2 (combo, party, atlas, Guard); v3 = v0.3
 *  (INT-CORE 2026-11-14: roster, gear, horde, Guardian scripts, Sky Clock). */
export const SAVE_VERSION = 3;
const STATE_KEYS = [
  'v', 'floor', 'enemyIndex', 'enemyHp', 'enemyMaxHp', 'guardianTimeLeft', 'farming', 'farmClears', 'gold',
  'climberLevel', 'crew', 'buyMode', 'abilities', 'boons', 'boonOffer', 'bestFloor', 'climbBestFloor', 'sparks',
  'embers', 'embersPaidTo', 'summit', 'milestones', 'autoBuy', 'settings', 'stats', 'lastSeenMs',
  'climberClass', 'classPending', 'combo', 'party', 'atlas', 'guardTip', 'foes', 'enc', 'focus', 'roster', 'gear', 'sky',
] as const;
const STAT_KEYS = ['playSeconds', 'climbSeconds', 'climbs', 'taps', 'kills', 'guardianKills', 'guardianFails'] as const;
// ---------- Migrations: each step turns a vN body into a vN+1 body; pure, and it never touches a field it does not own ----------
/** v1 -> v2. Fills the v0.1 classes fields when absent (a save from before classes: class CLASS_IDS[0], no pick pending, no
 *  dragon), then the v0.2 fields: the Boons and a pending offer become the same number of unspent atlas picks (their effects clear:
 *  the player re-chooses them on the chart), full party HP, a fresh combo. Garbage stays garbage for toState to reject. */
function v1to2(b: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = { ...b, v: 2 };
  if (!('climberClass' in o)) o.climberClass = CLASS_IDS[0];
  if (!('classPending' in o)) o.classPending = false;
  if (!('dragon' in o)) o.dragon = { egg: false, hatchKills: 0, level: 0, breathIn: 0, charge: 0 };
  const known = (x: unknown): x is string[] => Array.isArray(x) && x.every((v) => BOON_IDS.includes(v as GameState['boons'][number]));
  const offer = o.boonOffer === null ? [] : o.boonOffer;
  let points = 0;
  if (known(o.boons) && known(offer)) { // unknown ids are left for the validator to name
    points = o.boons.length + (offer.length > 0 ? 1 : 0);
    o.boons = [];
    o.boonOffer = null;
  }
  const climbBest = typeof o.climbBestFloor === 'number' && Number.isFinite(o.climbBestFloor) ? o.climbBestFloor : 1;
  o.atlas = { path: [], points, paidTo: Math.max(0, B.GUARDIAN_EVERY * Math.floor((climbBest - 1) / B.GUARDIAN_EVERY)) };
  o.combo = { heat: 0, chain: 0, since: 0, sky: 1 };
  const f = typeof o.floor === 'number' && Number.isInteger(o.floor) && o.floor >= 1 && o.floor <= B.maxFloor() ? o.floor : 1;
  const m = B.attackPattern(f)[0];
  o.party = { ...newParty(), hp: B.K.partyHp, tele: B.teleOf(m, f), strikeIn: B.attackGap(m, f), crew: newCrewHp(B.K.crewHp) };
  o.guardTip = false;
  return o;
}
/** v2 -> v3 (INT-CORE). The five crew become the roster's original allies; the 2 strongest go active with their levels converted
 *  gold-for-gold onto the shared ally curve (roster-codec migrateFromV01); DECISION (orchestrator 2026-11-14): the 3 benched allies
 *  REFUND the gold their levels cost into s.gold and restart at Lv 1 (no post-update nerf). The dragon becomes Vesper. Gear starts
 *  fresh with the welcome gift pending; the floor's wave is rebuilt on load (toState -> engine.resume). */
function v2to3(b: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = { ...b, v: 3 };
  const crew = isObj(o.crew) ? o.crew : {};
  const old = Object.keys(CREW_TO_ALLY) as (keyof typeof CREW_TO_ALLY)[];
  const v1Crew = old.every((c) => typeof crew[c] === 'number' && Number.isInteger(crew[c]) && (crew[c] as number) >= 0) && Object.keys(crew).every((k) => (old as string[]).includes(k));
  const seed = Number.parseInt(fnv1a32(JSON.stringify([o.stats, o.lastSeenMs, o.bestFloor])), 16) >>> 0;
  if (v1Crew) {
    const r = migrateFromV01({ crew: crew as never, bestFloor: o.bestFloor as number, dragon: o.dragon as never, stats: o.stats as never });
    const levels = Object.fromEntries(CREW_IDS.map((a) => [a, 0])) as Record<string, number>;
    let refund = 0;
    old.forEach((c, i) => {
      const id = CREW_TO_ALLY[c];
      const a = r.allies[id];
      if (!a.owned) return;
      if (r.active.includes(id)) { levels[id] = a.level; return; }
      const lv = crew[c] as number;
      refund += spentOn(V01_CREW_COST[i], i === 0 ? 1 : 0, Math.max(i === 0 ? 1 : 0, lv));
      a.level = 1;
      levels[id] = 1;
    });
    for (const id of CREW_IDS) if (r.allies[id].owned) r.allies[id].level = levels[id];
    o.crew = levels;
    if (typeof o.gold === 'number' && Number.isFinite(o.gold)) o.gold = Math.min(B.horizon().gold, o.gold + refund);
    o.roster = r;
  } else if (!isObj(o.roster)) { // a body whose crew already uses ally ids (or garbage, which toState names)
    o.roster = migrateFromV01({ bestFloor: o.bestFloor as number, dragon: o.dragon as never, stats: o.stats as never });
  }
  delete o.dragon;
  if (!('gear' in o)) o.gear = decodeGear(undefined, seed).gear;
  const party = isObj(o.party) ? o.party : {};
  const keep = v1Crew ? Object.entries(party).filter(([k]) => k in newParty() && k !== 'crew') : Object.entries(party).filter(([k]) => k in newParty());
  o.party = { ...newParty(), ...(v1Crew ? { crew: newCrewHp(B.K.crewHp) } : {}), ...Object.fromEntries(keep) };
  if (!('foes' in o)) o.foes = [];
  if (!('enc' in o)) o.enc = { wave: 0, waves: 1, seed: encSeed(seed, typeof (o.stats as { climbs?: number })?.climbs === 'number' ? (o.stats as { climbs: number }).climbs : 0) };
  if (!('focus' in o)) o.focus = 0;
  if (!('sky' in o)) o.sky = newSky();
  return o;
}
const MIGRATIONS: Record<number, (b: Record<string, unknown>) => Record<string, unknown>> = { 1: v1to2, 2: v2to3 };
/** Runs every migration from the body's version up to SAVE_VERSION (a body from a newer build is left for toState to refuse). */
export function migrate(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  let b = raw;
  for (let i = 0; i < 16 && typeof b.v === 'number' && b.v < SAVE_VERSION && MIGRATIONS[b.v]; i++) b = MIGRATIONS[b.v](b);
  return b;
}
/** v0.2 (2026-11-14). Optional: a v0.1 save has none of combo / party / atlas. */
function toCombo(x: unknown): GameState['combo'] {
  if (!isObj(x)) throw new Invalid('combo is invalid');
  keysExactly(x, ['heat', 'chain', 'since', 'sky'], 'combo');
  return {
    heat: num(x.heat, 'combo.heat', { max: 1 }),
    chain: num(x.chain, 'combo.chain', COUNT),
    since: num(x.since, 'combo.since', TIME),
    sky: num(x.sky, 'combo.sky', { min: 1, max: B.maxComboMult() }),
  };
}
const PARTY_KEYS = ['hp', 'strikeIn', 'down', 'hold', 'holdDps', 'attack', 'pend', 'pendKind', 'landMs', 'guardAt', 'off', 'stagger', 'venom', 'venomDps', 'crew', 'tele', 'pendTier', 'hits',
  'from', 'rot', 'boss', 'step', 'recover', 'bossSky', 'armour', 'mirror', 'reflected', 'taps', 'pstep', 'pfrom'] as const;
const SKY_PHASES = ['', 'dawn', 'day', 'dusk', 'night'];
/** A Guardian script state (plain JSON); anything odd restarts the script (its moves are cosmetic order, never progress). */
function toBoss(x: unknown): GameState['party']['boss'] {
  if (x === null) return null;
  if (!isObj(x)) throw new Invalid('party.boss is invalid');
  const b = newBossState();
  if (typeof x.hp === 'number' && x.hp >= 0 && x.hp <= 1) b.hp = x.hp;
  if (typeof x.move === 'string' && x.move.length < 40) b.move = x.move;
  if (typeof x.last === 'string' && x.last.length < 40) b.last = x.last;
  if (Number.isInteger(x.hit) && (x.hit as number) >= 0 && (x.hit as number) < 8) b.hit = x.hit as number;
  if (Number.isInteger(x.count) && (x.count as number) >= 0 && (x.count as number) < 1e9) b.count = x.count as number;
  b.enraged = x.enraged === true;
  b.p2 = x.p2 === true;
  return b;
}
const STEP_KEYS = ['moveId', 'name', 'hit', 'hits', 'kind', 'guard', 'teleMs', 'recoverMs', 'targets', 'power', 'unblockable', 'vfx', 'palette', 'phase', 'signature'] as const;
const STEP_OPT = ['twist', 'feintMs', 'pulses', 'mechanic'] as const;
/** A cached Guardian step: its move must exist on this floor's Guardian; the name, VFX, palette and mechanic come from the move
 *  table (never the save); the numbers are bounded by what the script can produce. */
function toStep(x: unknown, floor: number, where: string): BossStep | null {
  if (x === null) return null;
  if (!isObj(x) || !B.isGuardianFloor(floor)) throw new Invalid(`${where} is invalid`);
  keysExactly(x, STEP_KEYS, where, STEP_OPT);
  const move = guardian(guardianSlot(floor)).moves.find((m) => m.id === x.moveId);
  if (!move) throw new Invalid(`${where}.moveId is not this Guardian's move`);
  if (!ATTACK_KINDS.includes(x.kind as AttackKind) || !Object.keys(B.K.guardTiers).includes(x.guard as string)) throw new Invalid(`${where} kind or tier is invalid`);
  if (!['climber', 'back', 'strongest', 'all'].includes(x.targets as string)) throw new Invalid(`${where}.targets is invalid`);
  if (x.twist !== undefined && !['jitter', 'double', 'feint'].includes(x.twist as string)) throw new Invalid(`${where}.twist is invalid`);
  const hits = num(x.hits, `${where}.hits`, { int: true, min: 1, max: move.hits.length });
  const st: BossStep = {
    moveId: move.id, name: move.name, hit: num(x.hit, `${where}.hit`, { int: true, max: hits - 1 }), hits,
    kind: x.kind as AttackKind, guard: x.guard as GuardTier, teleMs: num(x.teleMs, `${where}.teleMs`, { max: 6000 }),
    recoverMs: num(x.recoverMs, `${where}.recoverMs`, { max: 2000 }), targets: x.targets as BossStep['targets'],
    power: num(x.power, `${where}.power`, { max: 5 }), unblockable: bool(x.unblockable, `${where}.unblockable`), vfx: move.vfx, palette: move.palette,
    phase: num(x.phase, `${where}.phase`, { int: true, min: 1, max: 3 }) as 1 | 2 | 3, signature: bool(x.signature, `${where}.signature`),
  };
  if (x.twist !== undefined) st.twist = x.twist as BossStep['twist'];
  if (x.feintMs !== undefined) st.feintMs = num(x.feintMs, `${where}.feintMs`, { max: 6000 });
  if (x.pulses !== undefined) st.pulses = num(x.pulses, `${where}.pulses`, { int: true, min: 1, max: 8 });
  if (x.mechanic !== undefined) {
    if (!move.mechanic) throw new Invalid(`${where}.mechanic is not this move's`);
    st.mechanic = move.mechanic;
  }
  return st;
}
function toFoes(x: unknown): Foe[] {
  if (!Array.isArray(x) || x.length > 8) throw new Invalid('foes must be a list of at most 8');
  return x.map((f, i) => {
    if (!isObj(f)) throw new Invalid(`foes.${i} is invalid`);
    keysExactly(f, ['id', 'hp', 'max', 'elite', 'boss', 'variant'], `foes.${i}`);
    if (typeof f.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(f.id)) throw new Invalid(`foes.${i}.id is invalid`);
    if (!['', 'moonlit', 'shadow'].includes(f.variant as string)) throw new Invalid(`foes.${i}.variant is invalid`);
    const max = num(f.max, `foes.${i}.max`);
    return { id: f.id, hp: num(f.hp, `foes.${i}.hp`, { max }), max, elite: bool(f.elite, `foes.${i}.elite`), boss: bool(f.boss, `foes.${i}.boss`), variant: f.variant as Foe['variant'] };
  });
}
const TALLY_KEYS = ['gold', 'bounty', 'dmg', 'kills', 'crits', 'bestHit', 'start', 'combo'] as const;
function toTally(x: unknown): GameState['enc']['tally'] {
  if (!isObj(x)) throw new Invalid('enc.tally is invalid');
  keysExactly(x, TALLY_KEYS, 'enc.tally');
  const t = newTally(0);
  for (const k of TALLY_KEYS) t[k] = num(x[k], `enc.tally.${k}`);
  return t;
}
const isPickId = (x: unknown): x is keyof typeof PICK_OPTIONS => typeof x === 'string' && Object.hasOwn(PICK_OPTIONS, x);
function toPick(x: unknown): GameState['pick'] {
  if (x === undefined || x === null) return null;
  if (!isObj(x) || !isPickId(x.id) || !Array.isArray(x.options)) throw new Invalid('pick is invalid');
  keysExactly(x, ['id', 'options'], 'pick');
  const all = PICK_OPTIONS[x.id];
  const opts = x.options as unknown[];
  // PETS (order 106): a pick saved before an option was added (firstPet had 2) is a prefix of today's list: it reopens with all
  if (opts.length < 2 || opts.length > all.length || !opts.every((o, i) => all[i] === o)) throw new Invalid('pick.options is invalid');
  return { id: x.id, options: [...all] };
}
function toPicked(x: unknown): GameState['picked'] {
  if (x === undefined) return {};
  if (!isObj(x)) throw new Invalid('picked is invalid');
  const out: GameState['picked'] = {};
  for (const [k, v] of Object.entries(x)) {
    if (!isPickId(k) || typeof v !== 'string' || !PICK_OPTIONS[k].includes(v)) throw new Invalid(`picked.${k} is invalid`);
    out[k] = v;
  }
  return out;
}
function toSky(x: unknown): GameState['sky'] {
  if (!isObj(x)) throw new Invalid('sky is invalid');
  keysExactly(x, ['tz', 'tzSetAt', 'phase', 't', 'moon', 'nextInMs', 'at'], 'sky');
  if (typeof x.tz !== 'string' || x.tz.length > 64) throw new Invalid('sky.tz is invalid');
  if (!SKY_PHASES.includes(x.phase as string)) throw new Invalid('sky.phase is invalid');
  if (!['', 'new', 'waxing', 'full', 'waning'].includes(x.moon as string)) throw new Invalid('sky.moon is invalid');
  return {
    tz: x.tz, tzSetAt: num(x.tzSetAt, 'sky.tzSetAt', TIME), phase: x.phase as GameState['sky']['phase'], t: num(x.t, 'sky.t', { max: 1 }),
    moon: x.moon as GameState['sky']['moon'], nextInMs: num(x.nextInMs, 'sky.nextInMs', TIME), at: num(x.at, 'sky.at', TIME),
  };
}
function toParty(x: unknown, maxF: number, floor: number): GameState['party'] {
  if (!isObj(x)) throw new Invalid('party is invalid');
  keysExactly(x, PARTY_KEYS, 'party');
  const crew = x.crew;
  if (!isObj(crew)) throw new Invalid('party.crew is invalid');
  keysExactly(crew, CREW_IDS, 'party.crew');
  if (!SKY_PHASES.includes(x.bossSky as string)) throw new Invalid('party.bossSky is invalid');
  const longest = Math.max(...Object.values(B.K.attacks).map((a) => a.cd)) + Math.max(...Object.values(B.K.guardTiers).map((t) => t.tele[1])) + B.K.jitter + B.K.feintLead;
  const tiers = Object.keys(B.K.guardTiers);
  if (x.pendKind !== '' && !ATTACK_KINDS.includes(x.pendKind as AttackKind)) throw new Invalid('party.pendKind is invalid');
  if (x.pendTier !== '' && !tiers.includes(x.pendTier as string)) throw new Invalid('party.pendTier is invalid');
  const p: GameState['party'] = {
    hp: num(x.hp, 'party.hp', { max: B.maxPartyHp() * B.HORIZON_ROSTER }),
    strikeIn: num(x.strikeIn, 'party.strikeIn', { max: longest + 6 }), // + a Guardian's intro delay
    down: num(x.down, 'party.down', { max: B.K.downSeconds }),
    hold: num(x.hold, 'party.hold', { int: true, max: maxF }),
    holdDps: num(x.holdDps, 'party.holdDps'),
    attack: num(x.attack, 'party.attack', { int: true, max: 16 }),
    pend: num(x.pend, 'party.pend', { max: 1 }),
    pendKind: x.pendKind as AttackKind | '',
    landMs: num(x.landMs, 'party.landMs', { max: B.COUNT_LIMIT * 1000 + 1e6 }), // game ms (playSeconds x 1000)
    guardAt: num(x.guardAt, 'party.guardAt', { min: -1, max: B.COUNT_LIMIT * 1000 + 1e6 }),
    off: num(x.off, 'party.off', { max: B.K.offBalance }),
    stagger: num(x.stagger, 'party.stagger', { max: B.K.staggerSeconds }),
    venom: num(x.venom, 'party.venom', { max: B.K.venomSeconds }),
    venomDps: num(x.venomDps, 'party.venomDps'),
    crew: newCrewHp(0),
    tele: num(x.tele, 'party.tele', { max: longest + 4 }), // a Guardian's charge-up / bomb winds up to ~2 s
    pendTier: x.pendTier as GuardTier | '',
    hits: num(x.hits, 'party.hits', { int: true, max: 1 }),
    from: num(x.from, 'party.from', { int: true, max: 7 }),
    rot: num(x.rot, 'party.rot', COUNT),
    boss: toBoss(x.boss),
    step: null, // set below by toStep (checked against this floor's Guardian move table)
    recover: num(x.recover, 'party.recover', { max: 5 }),
    bossSky: x.bossSky as GameState['party']['bossSky'],
    armour: num(x.armour, 'party.armour', { int: true, max: 100 }),
    mirror: num(x.mirror, 'party.mirror', { max: 10 }),
    reflected: num(x.reflected, 'party.reflected', { max: 10 }),
    taps: num(x.taps, 'party.taps', COUNT),
    pstep: null,
    pfrom: num(x.pfrom, 'party.pfrom', { int: true, max: 7 }),
  };
  p.step = toStep(x.step, floor, 'party.step');
  p.pstep = toStep(x.pstep, floor, 'party.pstep');
  // Cross-field: a landing in its Guard window needs its move (a Guardian step, or a kind); a pasted pend with neither would throw in
  // resolveAttack on every tick (red-team 2026-11-14). The landing fizzles instead, as on a floor change.
  if (p.pend > 0 && !p.pstep && p.pendKind === '') {
    p.pend = 0;
    p.pendTier = '';
    p.guardAt = -1;
  }
  for (const c of CREW_IDS) {
    const m = crew[c];
    if (!isObj(m)) throw new Invalid(`party.crew.${c} is invalid`);
    keysExactly(m, ['hp', 'down', 'stun'], `party.crew.${c}`);
    p.crew[c] = { hp: num(m.hp, `party.crew.${c}.hp`, { max: B.K.crewHp * (B.maxPartyHp() / B.K.partyHp) * B.HORIZON_ROSTER }), down: num(m.down, `party.crew.${c}.down`, { max: Math.max(B.K.koSeconds, ...Object.values(B.K.attacks).map((a) => a.stun)) }), stun: bool(m.stun, `party.crew.${c}.stun`) };
  }
  return p;
}
/** The atlas; the path is the source of truth for Boon effects (a pending legacy offer becomes one more pick). */
function toAtlas(x: unknown, s: GameState, maxF: number): GameState['atlas'] {
  if (!isObj(x)) throw new Invalid('atlas is invalid');
  keysExactly(x, ['path', 'points', 'paidTo'], 'atlas');
  if (!Array.isArray(x.path) || x.path.length > B.ATLAS_MAX_PICKS() || !B.atlasPathValid(x.path as string[]))
    throw new Invalid('atlas.path is not a route on the chart');
  const path = [...(x.path as AtlasNodeId[])];
  const points = num(x.points, 'atlas.points', { int: true, max: Math.ceil(maxF / B.GUARDIAN_EVERY) + BOON_IDS.length + 1 }) + (s.boonOffer ? 1 : 0);
  s.boons = B.atlasBoons(path); // the path is the source of truth for Boon effects
  s.boonOffer = null;
  return { path, points, paidTo: num(x.paidTo, 'atlas.paidTo', { int: true, max: maxF }) };
}

/** A fresh, fully checked GameState built from untrusted JSON. Throws Invalid. */
function toState(x: unknown): GameState {
  if (!isObj(x)) throw new Invalid('Save body is not an object');
  if (x.v !== SAVE_VERSION) throw new Invalid(`Unsupported save version ${String(x.v)}`);
  keysExactly(x, STATE_KEYS, 'save', ['pick', 'picked', 'autoReserve', 'attrs']); // v0.3 picks (Hunter 85); AUTOBUY (order 90): autoReserve; STATS (order 87): attrs (each optional in the first v3 builds)
  const maxF = B.maxFloor();
  const H = B.horizon();
  const crew = x.crew;
  const abilities = x.abilities;
  const summit = x.summit;
  const settings = x.settings;
  const stats = x.stats;
  if (!isObj(crew) || !isObj(abilities) || !isObj(summit) || !isObj(settings) || !isObj(stats))
    throw new Invalid('Save is missing a section');
  keysExactly(crew, CREW_IDS, 'crew');
  keysExactly(abilities, ABILITY_IDS, 'abilities');
  keysExactly(summit, SUMMIT_IDS, 'summit');
  keysExactly(settings, ['music', 'sfx', 'muted'], 'settings');
  keysExactly(stats, STAT_KEYS, 'stats');
  if (x.buyMode !== 1 && x.buyMode !== 10 && x.buyMode !== 'max') throw new Invalid('buyMode is invalid');
  const floor = num(x.floor, 'floor', { int: true, min: 1, max: maxF });
  const enemyMaxHp = num(x.enemyMaxHp, 'enemyMaxHp');
  const s: GameState = {
    v: 3,
    floor,
    enemyIndex: num(x.enemyIndex, 'enemyIndex', { int: true, max: 7 }),
    enemyHp: num(x.enemyHp, 'enemyHp', { max: enemyMaxHp }),
    enemyMaxHp,
    guardianTimeLeft: num(x.guardianTimeLeft, 'guardianTimeLeft', TIME),
    farming: bool(x.farming, 'farming'),
    farmClears: num(x.farmClears, 'farmClears', COUNT),
    gold: num(x.gold, 'gold', { max: H.gold }),
    climberLevel: num(x.climberLevel, 'climberLevel', { int: true, max: H.levels.climber }),
    crew: Object.fromEntries(CREW_IDS.map((c) => [c, 0])) as GameState['crew'],
    buyMode: x.buyMode,
    abilities: { overdrive: { active: 0, cooldown: 0 }, goldRush: { active: 0, cooldown: 0 }, skyfall: { active: 0, cooldown: 0 } },
    boons: idList(x.boons, BOON_IDS, 'boons'),
    boonOffer: x.boonOffer === null ? null : idList(x.boonOffer, BOON_IDS, 'boonOffer'),
    bestFloor: num(x.bestFloor, 'bestFloor', { int: true, min: 1, max: maxF }),
    climbBestFloor: num(x.climbBestFloor, 'climbBestFloor', { int: true, min: 1, max: maxF }),
    sparks: num(x.sparks, 'sparks', { int: true, max: H.sparks }),
    embers: num(x.embers, 'embers', COUNT),
    embersPaidTo: num(x.embersPaidTo, 'embersPaidTo', { int: true, max: maxF }),
    summit: { basecamp: 0, longWatch: 0, steadyHands: 0 },
    milestones: [],
    autoBuy: bool(x.autoBuy, 'autoBuy'),
    // AUTOBUY (order 90): absent in a save from before it = 0
    autoReserve: 'autoReserve' in x ? reserve(x.autoReserve) : 0,
    settings: {
      music: num(settings.music, 'settings.music', { max: 1 }),
      sfx: num(settings.sfx, 'settings.sfx', { max: 1 }),
      muted: bool(settings.muted, 'settings.muted'),
    },
    stats: {
      playSeconds: num(stats.playSeconds, 'stats.playSeconds', TIME),
      climbSeconds: num(stats.climbSeconds, 'stats.climbSeconds', TIME),
      climbs: num(stats.climbs, 'stats.climbs', COUNT),
      taps: num(stats.taps, 'stats.taps', COUNT),
      kills: num(stats.kills, 'stats.kills', COUNT),
      guardianKills: num(stats.guardianKills, 'stats.guardianKills', COUNT),
      guardianFails: num(stats.guardianFails, 'stats.guardianFails', COUNT),
    },
    lastSeenMs: num(x.lastSeenMs, 'lastSeenMs', TIME),
    climberClass: classId(x.climberClass),
    classPending: bool(x.classPending, 'classPending'),
    combo: toCombo(x.combo),
    party: newParty(),
    atlas: { path: [], points: 0, paidTo: 0 },
    guardTip: bool(x.guardTip, 'guardTip'),
    foes: toFoes(x.foes),
    enc: { wave: 0, waves: 1, seed: 1, pause: 0, tally: newTally(0) },
    pick: null,
    picked: {},
    focus: num(x.focus, 'focus', { int: true, max: 7 }),
    roster: decodeRoster(x.roster).state, // never throws: repairs per field (roster-codec)
    gear: decodeGear(x.gear, 1).gear, // never throws: repairs per field (gear-codec)
    sky: toSky(x.sky),
    attrs: decodeAttrs(x.attrs), // STATS (order 87): never throws; repairs per field
  };
  if (!isObj(x.enc)) throw new Invalid('enc is invalid');
  keysExactly(x.enc, ['wave', 'waves', 'seed'], 'enc', ['pause', 'tally']);
  s.enc = {
    wave: num(x.enc.wave, 'enc.wave', { int: true, max: 16 }), waves: num(x.enc.waves, 'enc.waves', { int: true, min: 1, max: 16 }),
    seed: num(x.enc.seed, 'enc.seed', { int: true, max: 2 ** 32 - 1 }),
    pause: x.enc.pause === undefined ? 0 : num(x.enc.pause, 'enc.pause', { max: 5 }),
    tally: x.enc.tally === undefined ? newTally(s.stats.playSeconds * 1000) : toTally(x.enc.tally),
  };
  s.pick = toPick(x.pick);
  s.picked = toPicked(x.picked);
  for (const c of CREW_IDS) s.crew[c] = num(crew[c], `crew.${c}`, { int: true, max: H.levels[c] });
  for (const a of ABILITY_IDS) {
    const v = abilities[a];
    if (!isObj(v)) throw new Invalid(`abilities.${a} is invalid`);
    keysExactly(v, ['active', 'cooldown'], `abilities.${a}`);
    s.abilities[a] = { active: num(v.active, `abilities.${a}.active`, TIME), cooldown: num(v.cooldown, `abilities.${a}.cooldown`, TIME) };
  }
  for (const id of SUMMIT_IDS) s.summit[id] = num(summit[id], `summit.${id}`, { int: true, max: B.summitCosts(id).length });
  if (!Array.isArray(x.milestones)) throw new Invalid('milestones must be a list');
  const floors = B.K.milestones.map((m) => m.floor);
  for (const m of x.milestones) if (!floors.includes(m as number)) throw new Invalid(`Unknown milestone ${String(m)}`);
  s.milestones = [...(x.milestones as number[])];
  if (s.boonOffer && (s.boonOffer.length === 0 || s.boonOffer.length > 3)) throw new Invalid('boonOffer is invalid');
  s.atlas = toAtlas(x.atlas, s, maxF);
  const maxHp = B.K.partyHp * B.atlasMods(s.atlas.path).hp;
  const party = toParty(x.party, maxF, floor);
  s.party = { ...party, hp: Math.min(party.hp, maxHp * B.HORIZON_ROSTER) };
  for (const c of CREW_IDS) if (s.roster.allies[c].owned) s.roster.allies[c].level = s.crew[c]; // levels: state.crew is the source
  else s.crew[c] = 0;
  trimAttrs(s.attrs!, s.roster.hero.level); // STATS (order 87): never more spent than the hero level earned
  if (!ALLIES) throw new Invalid('roster table missing');
  resume(s); // rebuild a missing wave, re-schedule a Guardian's script, clamp HP to the live maximum
  return s;
}

export function importSave(code: string): ImportResult {
  try {
    const u = unpack(SAVE_PREFIX, code);
    if (!u.ok) return u;
    return { ok: true, state: toState(migrate(u.body)) };
  } catch (e) {
    return { ok: false, error: e instanceof Invalid ? e.message : 'Save code is invalid' };
  }
}

export const rivalCode = (s: GameState): string =>
  pack(RIVAL_PREFIX, { bestFloor: s.bestFloor, sparks: s.sparks, playSeconds: s.stats.playSeconds });

export function readRivalCode(code: string): RivalCard | null {
  try {
    const u = unpack(RIVAL_PREFIX, code);
    if (!u.ok || !isObj(u.body)) return null;
    keysExactly(u.body, ['bestFloor', 'sparks', 'playSeconds'], 'rival');
    return {
      bestFloor: num(u.body.bestFloor, 'bestFloor', { int: true, min: 1, max: B.maxFloor() }),
      sparks: num(u.body.sparks, 'sparks', { int: true, max: B.horizon().sparks }),
      playSeconds: num(u.body.playSeconds, 'playSeconds', TIME),
    };
  } catch {
    return null;
  }
}

// ---------- formatNumber ----------
function suffix(group: number): string {
  if (group < B.SUFFIXES.length) return B.SUFFIXES[group];
  const i = group - B.SUFFIXES.length;
  return String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26));
}
/** Truncate (never round up, so a shown price is never below the real one... for gold shown, never above). */
function trunc(x: number, decimals: number): string {
  const p = 10 ** decimals;
  return (Math.floor(x * p + 1e-9) / p).toFixed(decimals);
}
/** Under 1000: integer (1 decimal under 10). Then 3 significant digits + K, M, B, T, aa, ab ... */
export function formatNumber(x: number): string {
  if (!Number.isFinite(x)) return x > 0 ? '∞' : x < 0 ? '-∞' : '0';
  if (x < 0) return '-' + formatNumber(-x);
  if (x < 10) return String(Math.floor(x * 10 + 1e-9) / 10);
  if (x < 1000) return String(Math.floor(x));
  let group = Math.floor(Math.log10(x) / 3);
  let m = x / 1000 ** group;
  if (m >= 1000) {
    group++;
    m /= 1000;
  } else if (m < 1) {
    group--;
    m *= 1000;
  }
  const digits = m >= 100 ? 0 : m >= 10 ? 1 : 2;
  return trunc(m, digits) + suffix(group);
}
