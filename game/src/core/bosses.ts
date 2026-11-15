/**
 * SIGNATURE MOVESETS for the 12 Guardians (v0.2 slice-bosses; Hunter: "make the bosses have cool ability, custom abilities to
 * what they are ... you have to skillfully block, different moves per boss"). Pure data + a deterministic schedule generator.
 * Spec, the per-Guardian table and the merge steps: docs/design/2026-11-14-bosses.md.
 *
 * Contract mirrored from slice-atlas (api.ts at merge): AttackKind, GuardTier, AttackTwist and the tier windows below.
 * A STEP is one landing: the atlas scheduler consumes `nextMove(state, rng)` one step at a time (wind-up `teleMs`, then the
 * landing; a 'double' lands twice TWIST_MS.double apart; `recoverMs` later the next wind-up starts, 0 inside a combo).
 */
import type { SkyPhase } from './skyclock';

export type AttackKind = 'strike' | 'volley' | 'slam' | 'venom' | 'stun' | 'charge';
export type GuardTier = 'easy' | 'normal' | 'hard';
export type AttackTwist = 'jitter' | 'double' | 'feint';
export type Rng = () => number;
/** Who a hit lands on (atlas attackTargets: back = the rearmost standing crew member, strongest = the top-DPS one). */
export type Targets = 'climber' | 'back' | 'strongest' | 'all';
export type VfxId =
  | 'beam' | 'prism' | 'ground-ring' | 'meteor' | 'venom-pool' | 'chain' | 'shield' | 'enrage' | 'intro'
  | 'gust' | 'shards' | 'thorns' | 'pulse' | 'mirror' | 'dash';
/** [main, accent, core] as 0xRRGGBB. */
export type Palette = readonly [number, number, number];
/** Noise budget (video lane V1): an attack's IMPACT flash lasts <= 400 ms after its landing (boss-vfx.ts reads these). Lingering
 *  states (a venom pool, a raised shield or mirror, the enrage aura) are status visuals at low alpha, timed by the engine. */
export const VFX_IMPACT_MS: Readonly<Record<VfxId, number>> = {
  beam: 300, prism: 320, 'ground-ring': 380, meteor: 340, 'venom-pool': 300, chain: 260, shield: 360, enrage: 400, intro: 400,
  gust: 300, shards: 280, thorns: 360, pulse: 320, mirror: 300, dash: 300,
};

/** Guard tiers in ms (coordinator ruling 2026-11-14). Easy's wind-up has no hard ceiling (charge-ups run 1.6-1.8 s). */
export const TIERS: Readonly<Record<GuardTier, { tele: readonly [number, number]; perfect: number; good: number }>> = {
  easy: { tele: [900, 2000], perfect: 90, good: 200 },
  normal: { tele: [600, 800], perfect: 70, good: 150 },
  hard: { tele: [400, 550], perfect: 55, good: 110 },
};
/** GOOD is never narrower than this anywhere. */
export const GOOD_MIN_MS = 110;
/** Twists: jitter +-ms (the ring shows the real number), the double's gap, the feint's fake glint lead before the landing. */
export const TWIST_MS = { jitter: 120, double: 250, feintLead: 300 } as const;
/** Recovery after a move's last landing, by phase; wind-up speed by phase (Wardens speed up at 50%, everyone at 25%). */
export const RECOVER_MS = [700, 600, 500] as const;
export const SPEED = { warden: [1, 0.9, 0.85], keeper: [1, 1, 0.85] } as const;
/** Each cycle of the 12 designs (floor 65+) pulls wind-ups this far toward their tier's floor. */
export const CYCLE_TIGHTEN = 0.75;

/** Extra rules beyond the primitives: each stays readable and answerable with a Guard or taps. */
export type Mechanic =
  /** A shield rises with the wind-up: the Guardian takes `take`x damage until its `armour` counter (shown on a circled number,
   *  red at <= 3) hits 0. Each TAP chips 1; a PERFECT Guard on any attack while it is up shatters all of it at once. */
  | { t: 'shield'; take: number; armour: number }
  /** A charge-up: land `taps` taps during the wind-up to cancel it (and stagger); if not, it lands and can still be Guarded. */
  | { t: 'interrupt'; taps: number }
  /** A delayed bomb: `pulses` evenly spaced pulses, the last is the landing; Guarding an earlier pulse is a whiff. */
  | { t: 'bomb'; pulses: number }
  /** Mirror facets: unless this landing is Guarded (GOOD or better), taps are reflected for `ms`, each for `reflect` x a strike,
   *  capped at `cap` strikes in total. */
  | { t: 'mirror'; ms: number; reflect: number; cap: number };

export interface Hit {
  kind: AttackKind;
  guard: GuardTier;
  /** Wind-up ms at phase 1, cycle 0 (inside the tier's range; a bomb's is the whole wind-up = pulses x the period). */
  tele: number;
  /** Hard hits carry exactly one twist; easy and normal hits none. */
  twist?: AttackTwist;
  targets?: Targets;
  /** Damage weight x the kind's base (a combo splits it; a double halves it per landing in atlas). Default 1. */
  power?: number;
}
export interface BossMove {
  id: string;
  name: string;
  flavour: string;
  /** How to answer it (the doc table and the coach line). */
  block: string;
  hits: readonly Hit[];
  mechanic?: Mechanic;
  vfx: VfxId;
  palette: Palette;
}
export type Affinity = 'sunborn' | 'moonborn' | 'twilight' | 'none';
export interface GuardianDef {
  slot: number;
  name: string;
  title: string;
  tier: 'warden' | 'keeper';
  affinity: Affinity;
  moves: readonly BossMove[];
  opener: string;
  rotation: readonly string[];
  /** Keepers: the move phase 2 (50%) adds; Wardens speed up instead (null). */
  phase2: string | null;
  /** The 25% ENRAGE signature. */
  enrage: string;
  /** The move weakened in the opposing Sky Clock phase (twist removed, hard -> normal). */
  weakens: string;
  /** The own-phase-only signature (Sky Clock); never hard. */
  phaseMove?: BossMove;
  /** Mainline "eclipse lock": much easier in these phases (damage taken `take` instead of the +35%). Never a gate. */
  lock?: { phases: readonly SkyPhase[]; take: number };
}

const P = (main: number, accent: number, core: number): Palette => [main, accent, core];
const DEF = 'Guard as the ring closes.';

export const GUARDIANS: readonly GuardianDef[] = [
  {
    slot: 0, name: 'Mossback Warden', title: 'Gardener of the Low Wall', tier: 'warden', affinity: 'sunborn',
    opener: 'bramble-knuckle', rotation: ['bramble-knuckle', 'pollen-burst'], phase2: null, enrage: 'thornwake', weakens: 'thornwake',
    moves: [
      { id: 'bramble-knuckle', name: 'Bramble Knuckle', flavour: 'Two moss-wrapped fists, left then right, through a burst of vines.', block: 'Two even beats: Guard each fist as its ring closes.', vfx: 'thorns', palette: P(0x6fdc7a, 0xff9ad5, 0xfff1a8),
        hits: [{ kind: 'strike', guard: 'normal', tele: 760, power: 0.6 }, { kind: 'strike', guard: 'normal', tele: 700, power: 0.6 }] },
      { id: 'pollen-burst', name: 'Pollen Burst', flavour: 'The flower crown puffs a cloud of stinging pollen over the crew.', block: 'Slow and wide: Guard on the ring; a PERFECT stops the sting entirely.', vfx: 'venom-pool', palette: P(0xffe066, 0xff9ad5, 0xfffbe0),
        hits: [{ kind: 'venom', guard: 'easy', tele: 1000 }] },
      { id: 'thornwake', name: 'Thornwake', flavour: 'Thorns race along the ledge toward the crew.', block: 'Fast, and the wind-up wobbles: trust the ring, not the rhythm.', vfx: 'thorns', palette: P(0x4fc25a, 0xd8ff7a, 0xffffff),
        hits: [{ kind: 'slam', guard: 'hard', tele: 520, twist: 'jitter', power: 1.3 }] },
    ],
    phaseMove: { id: 'sunbloom', name: 'Sunbloom', flavour: 'In sunlight the crown opens and fires a spray of hard seeds.', block: 'Guard on the ring; the seeds hit the back row.', vfx: 'shards', palette: P(0xffd36b, 0x6fdc7a, 0xffffff),
      hits: [{ kind: 'volley', guard: 'normal', tele: 700, power: 0.9 }] },
  },
  {
    slot: 1, name: 'Dawnspire Keeper', title: 'Herald of the First Light', tier: 'keeper', affinity: 'sunborn',
    opener: 'sunrise-lance', rotation: ['sunrise-lance', 'halo-disc'], phase2: 'aegis-of-morning', enrage: 'noonfall', weakens: 'noonfall',
    moves: [
      { id: 'sunrise-lance', name: 'Sunrise Lance', flavour: 'A lance of morning light from the halo.', block: DEF, vfx: 'beam', palette: P(0xffd36b, 0xff9f43, 0xfffbe8),
        hits: [{ kind: 'strike', guard: 'normal', tele: 740 }] },
      { id: 'halo-disc', name: 'Halo Disc', flavour: 'It hurls its halo at the back row, and the halo comes back.', block: 'Out and back: two Guards, the return a little quicker.', vfx: 'shards', palette: P(0xffc94d, 0xfff1b0, 0xffffff),
        hits: [{ kind: 'volley', guard: 'normal', tele: 700, power: 0.55 }, { kind: 'volley', guard: 'normal', tele: 650, power: 0.55 }] },
      { id: 'aegis-of-morning', name: 'Aegis of Morning', flavour: 'A sun-shield rises around the Keeper and it slams through it.', block: 'A PERFECT Guard shatters the shield at once; otherwise tap its armour counter down from 20.', vfx: 'shield', palette: P(0xffe08a, 0xffb347, 0xffffff),
        hits: [{ kind: 'slam', guard: 'normal', tele: 720 }], mechanic: { t: 'shield', take: 0.25, armour: 20 } },
      { id: 'noonfall', name: 'Noonfall', flavour: 'The halo flares, a lie, then the noon sun drops on the crew.', block: 'Ignore the first flare: the real landing is at least 0.3 s later, where the ring closes.', vfx: 'meteor', palette: P(0xffb347, 0xff6b3d, 0xfff6d0),
        hits: [{ kind: 'slam', guard: 'hard', tele: 500, twist: 'feint', power: 1.3 }] },
    ],
    phaseMove: { id: 'zenith-choir', name: 'Zenith Choir', flavour: 'At high sun the halo rings three times: two chimes and a crash.', block: 'Three Guards on a steady beat.', vfx: 'beam', palette: P(0xfff1a0, 0xffc94d, 0xffffff),
      hits: [{ kind: 'strike', guard: 'normal', tele: 680, power: 0.4 }, { kind: 'strike', guard: 'normal', tele: 650, power: 0.4 }, { kind: 'slam', guard: 'normal', tele: 700, power: 0.6 }] },
  },
  {
    slot: 2, name: 'Cumulus Ram', title: 'Thunderhead of the Cloud Sea', tier: 'warden', affinity: 'none',
    opener: 'hoofquake', rotation: ['hoofquake', 'stampede'], phase2: null, enrage: 'squall-horns', weakens: 'squall-horns',
    moves: [
      { id: 'hoofquake', name: 'Hoofquake', flavour: 'It rears and stamps; a ripple runs along the ledge.', block: DEF, vfx: 'ground-ring', palette: P(0xf4f8ff, 0x9fd4ff, 0xffe9a8),
        hits: [{ kind: 'slam', guard: 'normal', tele: 760 }] },
      { id: 'stampede', name: 'Stampede', flavour: 'A head-butt, then the full charge with a red storm trailing behind.', block: 'Guard the butt; never Guard the red tail (it cannot be blocked, and a whiff leaves you Off-balance).', vfx: 'dash', palette: P(0xe8f2ff, 0xff5a5a, 0xffffff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 700, power: 0.5 }, { kind: 'charge', guard: 'normal', tele: 760 }] },
      { id: 'squall-horns', name: 'Squall Horns', flavour: 'Two gusts blast from the horns, a quarter-second apart.', block: 'Guard, then Guard again almost at once: the second gust is 0.25 s behind.', vfx: 'gust', palette: P(0xbfe6ff, 0xffffff, 0x7fc4ff),
        hits: [{ kind: 'volley', guard: 'hard', tele: 480, twist: 'double', power: 1.2 }] },
    ],
  },
  {
    slot: 3, name: 'Nimbus Colossus', title: 'The Twin-Cored Storm', tier: 'keeper', affinity: 'none',
    opener: 'plate-drop', rotation: ['plate-drop', 'hailshard-volley'], phase2: 'twin-core-surge', enrage: 'cloudburst', weakens: 'cloudburst',
    moves: [
      { id: 'plate-drop', name: 'Plate Drop', flavour: 'A crystal plate slides off its back and falls on the crew.', block: DEF, vfx: 'meteor', palette: P(0xb8c6d9, 0x7d8cff, 0xe8f0ff),
        hits: [{ kind: 'slam', guard: 'normal', tele: 760 }] },
      { id: 'hailshard-volley', name: 'Hailshard Volley', flavour: 'Hail of crystal shards arcs into the back row.', block: DEF, vfx: 'shards', palette: P(0xd8e6ff, 0x8fa8ff, 0xffffff),
        hits: [{ kind: 'volley', guard: 'normal', tele: 700 }] },
      { id: 'twin-core-surge', name: 'Twin-Core Surge', flavour: 'Core one zaps the Climber, core two jolts the strongest crew member.', block: 'Two Guards: a zap, then the stun a beat later.', vfx: 'chain', palette: P(0x8fa0ff, 0xcfe0ff, 0xffffff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 700, power: 0.6 }, { kind: 'stun', guard: 'normal', tele: 650 }] },
      { id: 'cloudburst', name: 'Cloudburst', flavour: 'Rain, rain, then the whole storm comes down at once.', block: 'Two steady Guards, then a fast third whose wind-up wobbles: watch the ring.', vfx: 'meteor', palette: P(0x9fb0d9, 0x6f7dff, 0xf0f6ff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 680, power: 0.45 }, { kind: 'strike', guard: 'normal', tele: 640, power: 0.45 }, { kind: 'slam', guard: 'hard', tele: 500, twist: 'jitter', power: 0.9 }] },
    ],
  },
  {
    slot: 4, name: 'Galecaller', title: 'Voice of the High Winds', tier: 'warden', affinity: 'sunborn',
    opener: 'quill-storm', rotation: ['quill-storm', 'downdraft'], phase2: null, enrage: 'talon-dive', weakens: 'talon-dive',
    moves: [
      { id: 'quill-storm', name: 'Quill Storm', flavour: 'Glass quills rain on the back row.', block: DEF, vfx: 'shards', palette: P(0x8fe8ff, 0xffffff, 0x5aa9ff),
        hits: [{ kind: 'volley', guard: 'normal', tele: 720 }] },
      { id: 'downdraft', name: 'Downdraft', flavour: 'A crushing column of wind pins the strongest crew member.', block: 'Guard on the ring or your best fighter is stunned.', vfx: 'gust', palette: P(0xcff6ff, 0x7fd0ff, 0xffffff),
        hits: [{ kind: 'stun', guard: 'normal', tele: 680 }] },
      { id: 'talon-dive', name: 'Twin Talon Dive', flavour: 'Two talon dives, back to back.', block: 'Guard twice, 0.25 s apart.', vfx: 'dash', palette: P(0x5aa9ff, 0xbff0ff, 0xffffff),
        hits: [{ kind: 'strike', guard: 'hard', tele: 470, twist: 'double', power: 1.2 }] },
    ],
    phaseMove: { id: 'thermal-spiral', name: 'Thermal Spiral', flavour: 'By day it rides a sun-warmed thermal up, then crashes down.', block: DEF, vfx: 'gust', palette: P(0xffe9a8, 0x8fe8ff, 0xffffff),
      hits: [{ kind: 'slam', guard: 'normal', tele: 700 }] },
  },
  {
    slot: 5, name: 'Thunder Bastion', title: 'The Fortress That Hums', tier: 'keeper', affinity: 'moonborn',
    opener: 'rod-lash', rotation: ['rod-lash', 'rampart-quake'], phase2: 'overload-crown', enrage: 'storm-siege', weakens: 'storm-siege',
    moves: [
      { id: 'rod-lash', name: 'Rod Lash', flavour: 'A crown rod snaps a bolt at the Climber.', block: DEF, vfx: 'chain', palette: P(0x9a86ff, 0x5fd0ff, 0xfff27a),
        hits: [{ kind: 'strike', guard: 'normal', tele: 720 }] },
      { id: 'rampart-quake', name: 'Rampart Quake', flavour: 'The fortress drops its weight; a shockwave rolls along the ledge.', block: DEF, vfx: 'ground-ring', palette: P(0x7d6cff, 0xb8a8ff, 0xffffff),
        hits: [{ kind: 'slam', guard: 'normal', tele: 760 }] },
      { id: 'overload-crown', name: 'Overload Crown', flavour: 'Every rod charges at once and the air starts to hum.', block: 'Tap 9 times before it peaks to ground the rods; if you cannot, Guard the blast (easy timing).', vfx: 'pulse', palette: P(0xfff27a, 0x9a86ff, 0xffffff),
        hits: [{ kind: 'slam', guard: 'easy', tele: 1600, power: 1.6 }], mechanic: { t: 'interrupt', taps: 9 } },
      { id: 'storm-siege', name: 'Storm Siege', flavour: 'Lightning leaps rod to rod and locks down your best fighter.', block: 'Fast and the wind-up wobbles: Guard on the ring, not on the sound.', vfx: 'chain', palette: P(0xb8a8ff, 0xfff27a, 0xffffff),
        hits: [{ kind: 'stun', guard: 'hard', tele: 500, twist: 'jitter' }] },
    ],
    phaseMove: { id: 'moonstorm-barrage', name: 'Moonstorm Barrage', flavour: 'At night the rods drink moonlight and fire two silver bolts.', block: 'Two Guards on a steady beat.', vfx: 'chain', palette: P(0xd8e0ff, 0x9a86ff, 0xffffff),
      hits: [{ kind: 'volley', guard: 'normal', tele: 700, power: 0.6 }, { kind: 'volley', guard: 'normal', tele: 650, power: 0.6 }] },
  },
  {
    slot: 6, name: 'Aurora Wyrm', title: 'Coil of the Northern Veil', tier: 'warden', affinity: 'moonborn',
    opener: 'ribbon-lash', rotation: ['ribbon-lash', 'frostglass-breath'], phase2: null, enrage: 'aurora-coil', weakens: 'aurora-coil',
    lock: { phases: ['day'], take: 1.6 },
    moves: [
      { id: 'ribbon-lash', name: 'Ribbon Lash', flavour: 'Two whips of green and pink light.', block: 'Two Guards, the second a touch quicker.', vfx: 'beam', palette: P(0x5dffb0, 0xff7ad9, 0xe8fff4),
        hits: [{ kind: 'strike', guard: 'normal', tele: 700, power: 0.6 }, { kind: 'strike', guard: 'normal', tele: 650, power: 0.6 }] },
      { id: 'frostglass-breath', name: 'Frostglass Breath', flavour: 'A breath of aurora frost that keeps biting.', block: 'Guard on the ring; a PERFECT leaves no frost behind.', vfx: 'venom-pool', palette: P(0x7fffd0, 0xb08cff, 0xffffff),
        hits: [{ kind: 'venom', guard: 'normal', tele: 720 }] },
      { id: 'aurora-coil', name: 'Aurora Coil', flavour: 'It shimmers as if to strike, then the whole coil crashes down.', block: 'The shimmer is a feint: wait for the ring, at least 0.3 s later.', vfx: 'ground-ring', palette: P(0x5dffb0, 0xff7ad9, 0xffffff),
        hits: [{ kind: 'slam', guard: 'hard', tele: 520, twist: 'feint', power: 1.3 }] },
    ],
    phaseMove: { id: 'curtain-veil', name: 'Curtain Veil', flavour: 'Under the night sky an aurora curtain falls over your best fighter.', block: DEF, vfx: 'prism', palette: P(0x5dffb0, 0xb08cff, 0xffffff),
      hits: [{ kind: 'stun', guard: 'normal', tele: 700 }] },
  },
  {
    slot: 7, name: 'Prism Sovereign', title: 'Crown of a Thousand Colours', tier: 'keeper', affinity: 'sunborn',
    opener: 'jewel-beam', rotation: ['jewel-beam', 'refraction'], phase2: 'facet-mirror', enrage: 'crown-of-spectra', weakens: 'refraction',
    moves: [
      { id: 'jewel-beam', name: 'Jewel Beam', flavour: 'One jewel fires a clean rainbow beam.', block: DEF, vfx: 'beam', palette: P(0xff6b6b, 0x6bd5ff, 0xfff06b),
        hits: [{ kind: 'strike', guard: 'normal', tele: 720 }] },
      { id: 'refraction', name: 'Refraction', flavour: 'One beam enters the crown and two leave it.', block: 'A double-hit: Guard, then Guard again 0.25 s later.', vfx: 'prism', palette: P(0x6bd5ff, 0xff6bd5, 0xffffff),
        hits: [{ kind: 'volley', guard: 'hard', tele: 500, twist: 'double', power: 1.1 }] },
      { id: 'facet-mirror', name: 'Facet Mirror', flavour: 'Mirrored facets unfold in front of the crown.', block: 'Guard it (GOOD or better) to shatter the facets; miss it and stop tapping for 3 s, or your taps bounce back.', vfx: 'mirror', palette: P(0xd8f4ff, 0xff9ad5, 0xffffff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 740 }], mechanic: { t: 'mirror', ms: 3000, reflect: 0.08, cap: 1 } },
      { id: 'crown-of-spectra', name: 'Crown of Spectra', flavour: 'Every jewel lights in turn: two flashes, then the full spectrum.', block: 'Two steady Guards, then a fast third that wobbles: watch the ring.', vfx: 'prism', palette: P(0xff6b6b, 0x6bff9a, 0x6b9aff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 660, power: 0.4 }, { kind: 'strike', guard: 'normal', tele: 620, power: 0.4 }, { kind: 'slam', guard: 'hard', tele: 480, twist: 'jitter', power: 0.9 }] },
    ],
    phaseMove: { id: 'noon-spectrum', name: 'Noon Spectrum', flavour: 'In full sun every facet fires at once in a ring of colour.', block: DEF, vfx: 'prism', palette: P(0xfff06b, 0xff6b6b, 0xffffff),
      hits: [{ kind: 'slam', guard: 'normal', tele: 700 }] },
  },
  {
    slot: 8, name: 'Orrery Sentinel', title: 'Keeper of the Turning Rings', tier: 'warden', affinity: 'twilight',
    opener: 'ring-sweep', rotation: ['ring-sweep', 'grand-conjunction'], phase2: null, enrage: 'armillary-cadence', weakens: 'armillary-cadence',
    moves: [
      { id: 'ring-sweep', name: 'Ring Sweep', flavour: 'The outer ring drops and rolls along the ledge into the back row.', block: DEF, vfx: 'ground-ring', palette: P(0x6bb8ff, 0xd9a54a, 0xeaf6ff),
        hits: [{ kind: 'volley', guard: 'normal', tele: 720 }] },
      { id: 'grand-conjunction', name: 'Grand Conjunction', flavour: 'Three rings align; each alignment fires down through the planet core.', block: 'Three Guards on an even beat.', vfx: 'meteor', palette: P(0x8fd0ff, 0xffc86b, 0xffffff),
        hits: [{ kind: 'volley', guard: 'normal', tele: 650, power: 0.45 }, { kind: 'volley', guard: 'normal', tele: 650, power: 0.45 }, { kind: 'slam', guard: 'normal', tele: 700, power: 0.8 }] },
      { id: 'armillary-cadence', name: 'Armillary Cadence', flavour: 'Brass bands tick past: tick, tick, and a late tock.', block: 'Two even Guards, then a quick one whose wind-up wobbles.', vfx: 'beam', palette: P(0xd9a54a, 0x6bb8ff, 0xfff3d0),
        hits: [{ kind: 'strike', guard: 'normal', tele: 700, power: 0.4 }, { kind: 'strike', guard: 'normal', tele: 650, power: 0.4 }, { kind: 'strike', guard: 'hard', tele: 480, twist: 'jitter', power: 0.7 }] },
    ],
    phaseMove: { id: 'twilight-transit', name: 'Twilight Transit', flavour: 'At dawn and dusk a shadow crosses the core and leaves a cold trail.', block: DEF, vfx: 'venom-pool', palette: P(0x5a6bd9, 0xffb86b, 0xeaf0ff),
      hits: [{ kind: 'venom', guard: 'normal', tele: 700 }] },
  },
  {
    slot: 9, name: 'Eclipse Engine', title: 'The Light Devourer', tier: 'keeper', affinity: 'moonborn',
    opener: 'corona-lash', rotation: ['corona-lash', 'umbra-seed'], phase2: 'penumbra-sweep', enrage: 'totality', weakens: 'totality',
    lock: { phases: ['day'], take: 1.6 },
    moves: [
      { id: 'corona-lash', name: 'Corona Lash', flavour: 'A whip of white fire from the blazing rim.', block: DEF, vfx: 'beam', palette: P(0xffb84d, 0xffffff, 0xfff0d0),
        hits: [{ kind: 'strike', guard: 'normal', tele: 720 }] },
      { id: 'umbra-seed', name: 'Umbra Seed', flavour: 'A dark seed drops in front of the crew and pulses three times.', block: 'Guard exactly on the THIRD pulse; the first two are only a count.', vfx: 'pulse', palette: P(0x4a3a8a, 0xffb84d, 0xd8c8ff),
        hits: [{ kind: 'venom', guard: 'normal', tele: 1950 }], mechanic: { t: 'bomb', pulses: 3 } },
      { id: 'penumbra-sweep', name: 'Penumbra Sweep', flavour: 'Two rings of shadow sweep the ledge, one right behind the other.', block: 'Guard twice, 0.25 s apart.', vfx: 'ground-ring', palette: P(0x3a2a6a, 0xffb84d, 0xffffff),
        hits: [{ kind: 'slam', guard: 'hard', tele: 480, twist: 'double', power: 1.1 }] },
      { id: 'totality', name: 'Totality', flavour: 'The rim flares, the light goes out on your best fighter, then the Engine charges.', block: 'Ignore the first flare and Guard the stun where the ring closes; then do NOT Guard the red charge.', vfx: 'dash', palette: P(0x2a1f4a, 0xff5a5a, 0xffb84d),
        hits: [{ kind: 'stun', guard: 'hard', tele: 520, twist: 'feint' }, { kind: 'charge', guard: 'normal', tele: 780, power: 1.3 }] },
    ],
    phaseMove: { id: 'diamond-ring', name: 'Diamond Ring', flavour: 'At night one point of the rim blazes like a diamond and fires.', block: DEF, vfx: 'beam', palette: P(0xffffff, 0xffb84d, 0xffffff),
      hits: [{ kind: 'strike', guard: 'normal', tele: 680 }] },
  },
  {
    slot: 10, name: 'Comet Titan', title: 'The Burning Mane', tier: 'warden', affinity: 'moonborn',
    opener: 'mane-whip', rotation: ['mane-whip', 'starstone-fist'], phase2: null, enrage: 'perihelion', weakens: 'perihelion',
    moves: [
      { id: 'mane-whip', name: 'Mane Whip', flavour: 'It tosses its comet mane and sparks rain on the back row.', block: DEF, vfx: 'shards', palette: P(0xffb36b, 0x7fd8ff, 0xffffff),
        hits: [{ kind: 'volley', guard: 'normal', tele: 700 }] },
      { id: 'starstone-fist', name: 'Starstone Fist', flavour: 'A punch, then a fist driven into the ledge.', block: 'Two Guards: the punch, then the ground blast.', vfx: 'ground-ring', palette: P(0xffc88a, 0x7fd8ff, 0xffffff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 720, power: 0.55 }, { kind: 'slam', guard: 'normal', tele: 700, power: 0.75 }] },
      { id: 'perihelion', name: 'Perihelion', flavour: 'Its mane flares bright, a bluff, and the real comet lands a beat later.', block: 'The flare is a feint: Guard where the ring closes, at least 0.3 s after it.', vfx: 'meteor', palette: P(0xff8a3d, 0x7fd8ff, 0xfff6e0),
        hits: [{ kind: 'slam', guard: 'hard', tele: 500, twist: 'feint', power: 1.3 }] },
    ],
    phaseMove: { id: 'tailstorm', name: 'Tailstorm', flavour: 'At night its tail sheds a storm of ice and fire.', block: 'Two Guards: the shards, then the burning trail.', vfx: 'meteor', palette: P(0x7fd8ff, 0xffb36b, 0xffffff),
      hits: [{ kind: 'volley', guard: 'normal', tele: 680, power: 0.6 }, { kind: 'venom', guard: 'normal', tele: 700, power: 0.6 }] },
  },
  {
    slot: 11, name: 'The Last Light', title: 'Guardian of the Summit', tier: 'keeper', affinity: 'twilight',
    opener: 'spire-toll', rotation: ['spire-toll', 'lancet-beams'], phase2: 'hymn-of-spires', enrage: 'rose-window-nova', weakens: 'rose-window-nova',
    moves: [
      { id: 'spire-toll', name: 'Spire Toll', flavour: 'The spires toll twice; each toll drops a pillar of light.', block: 'Two Guards, one per toll.', vfx: 'beam', palette: P(0xfff6d6, 0xffd36b, 0xbfe3ff),
        hits: [{ kind: 'strike', guard: 'normal', tele: 700, power: 0.55 }, { kind: 'strike', guard: 'normal', tele: 650, power: 0.55 }] },
      { id: 'lancet-beams', name: 'Lancet Beams', flavour: 'Starlight through the lancet windows splits into two beams.', block: 'A double-hit: Guard, then Guard again 0.25 s later.', vfx: 'prism', palette: P(0xfff6d6, 0xbfe3ff, 0xffffff),
        hits: [{ kind: 'volley', guard: 'hard', tele: 500, twist: 'double', power: 1.1 }] },
      { id: 'hymn-of-spires', name: 'Hymn of Spires', flavour: 'The spires sing up a blast of light.', block: 'Tap 12 times to silence the hymn; if you cannot, Guard the blast (easy timing).', vfx: 'pulse', palette: P(0xffe9a8, 0xbfe3ff, 0xffffff),
        hits: [{ kind: 'slam', guard: 'easy', tele: 1800, power: 1.6 }], mechanic: { t: 'interrupt', taps: 12 } },
      { id: 'rose-window-nova', name: 'Rose-Window Nova', flavour: 'The rose window in its chest flares, then the real nova bursts along the ground.', block: 'The first flare is a feint: Guard where the ring closes, at least 0.3 s later.', vfx: 'ground-ring', palette: P(0xffd36b, 0xff8ab8, 0xffffff),
        hits: [{ kind: 'slam', guard: 'hard', tele: 520, twist: 'feint', power: 1.4 }] },
    ],
    phaseMove: { id: 'vesper-halo', name: 'Vesper Halo', flavour: 'At dawn and dusk a halo of last light settles on your best fighter, then strikes.', block: 'Two Guards: the halo, then the strike.', vfx: 'prism', palette: P(0xffd9a8, 0xbfa8ff, 0xffffff),
      hits: [{ kind: 'stun', guard: 'normal', tele: 700 }, { kind: 'strike', guard: 'normal', tele: 650, power: 0.7 }] },
  },
];
if (GUARDIANS.length !== 12) throw new Error('GUARDIANS must hold all 12 designs');

// STATUS (order 124): what an UNGUARDED landing of a Guardian move leaves on the party (core/status.ts has the numbers). Fire, sun
// and comet moves burn; stinging pollen and thorns are acid; frost, hail, cold gusts and pinning stuns freeze; shadow weakens.
// A move not listed falls back to its hit kind (STATUS_OF_KIND); a Charge's red tail never afflicts (it cannot be Guarded).
export type StatusKind = 'burn' | 'acid' | 'frozen' | 'weaken';
export const MOVE_STATUS: Readonly<Record<string, StatusKind>> = {
  'pollen-burst': 'acid', thornwake: 'acid', // Mossback Warden
  'sunrise-lance': 'burn', noonfall: 'burn', 'zenith-choir': 'burn', // Dawnspire Keeper
  'squall-horns': 'frozen', // Cumulus Ram
  'hailshard-volley': 'frozen', 'twin-core-surge': 'frozen', // Nimbus Colossus
  downdraft: 'frozen', // Galecaller
  'storm-siege': 'frozen', // Thunder Bastion
  'frostglass-breath': 'frozen', 'aurora-coil': 'frozen', 'curtain-veil': 'frozen', // Aurora Wyrm
  'noon-spectrum': 'burn', // Prism Sovereign
  'twilight-transit': 'frozen', // Orrery Sentinel
  'corona-lash': 'burn', 'umbra-seed': 'weaken', 'penumbra-sweep': 'weaken', totality: 'weaken', // Eclipse Engine
  'mane-whip': 'burn', perihelion: 'burn', tailstorm: 'burn', // Comet Titan
  'rose-window-nova': 'burn', 'vesper-halo': 'weaken', // The Last Light
};
/** Unlisted Guardian moves and every elite's hits: venom eats armour (acid), a stun pins (frozen), an elite's slam staggers (weaken). */
export const STATUS_OF_KIND: Readonly<Partial<Record<AttackKind, StatusKind>>> = { venom: 'acid', stun: 'frozen' };
export const ELITE_STATUS_OF_KIND: Readonly<Partial<Record<AttackKind, StatusKind>>> = { venom: 'acid', stun: 'frozen', slam: 'weaken' };

/** Optional "eclipse-locked" trials: Guardian remixes that can ONLY be beaten in one Sky Clock phase (immune otherwise); the card
 *  says so. Never on the climb path. Wave 2's stage map lists them. */
export const ECLIPSE_TRIALS: readonly { id: string; slot: number; name: string; phases: readonly SkyPhase[]; from: number }[] = [
  { id: 'moonveil-colossus', slot: 3, name: 'Moonveil Colossus', phases: ['night'], from: 25 },
  { id: 'sunforged-bastion', slot: 5, name: 'Sunforged Bastion', phases: ['day'], from: 35 },
];

export const guardian = (slot: number): GuardianDef => GUARDIANS[((Math.floor(slot) % 12) + 12) % 12];
export const moveOf = (g: GuardianDef, id: string): BossMove => {
  const m = g.moves.find((x) => x.id === id) ?? (g.phaseMove?.id === id ? g.phaseMove : undefined);
  if (!m) throw new Error(`${g.name}: no move ${id}`);
  return m;
};
export const isHardMove = (m: BossMove): boolean => m.hits.some((h) => h.guard === 'hard');
export const defaultTargets = (k: AttackKind): Targets =>
  k === 'slam' ? 'all' : k === 'volley' ? 'back' : k === 'stun' ? 'strongest' : 'climber';
/** 1 above 50% HP, 2 at 50% and below, 3 (ENRAGE) at 25% and below. */
export const phaseOf = (hp: number): 1 | 2 | 3 => (hp <= 0.25 ? 3 : hp <= 0.5 ? 2 : 1);

// ---------- Intro card ----------
export interface IntroCard { badge: 'MINI-BOSS' | 'BOSS'; name: string; title: string; teaser: string; ms: number; repeatMs: number; skippable: true; palette: Palette }
/** Teardown + video lane V1: long intros are hated. Keeper 1.2 s, Warden 0.9 s, any repeat meeting 0.6 s; a tap skips. */
export function introOf(slot: number): IntroCard {
  const g = guardian(slot), sig = moveOf(g, g.enrage);
  return {
    badge: g.tier === 'keeper' ? 'BOSS' : 'MINI-BOSS', name: g.name, title: g.title, teaser: `Signature: ${sig.name}`,
    ms: g.tier === 'keeper' ? 1200 : 900, repeatMs: 600, skippable: true, palette: sig.palette,
  };
}

// ---------- Sky Clock affinity (skyclock.ts re-exports bossAffinityMods) ----------
export type Relation = 'own' | 'opposing' | 'neutral';
export function relationOf(a: Affinity, phase: SkyPhase): Relation {
  if (a === 'none') return 'neutral';
  const twi = phase === 'dawn' || phase === 'dusk';
  if (a === 'twilight') return twi ? 'own' : 'opposing';
  if (twi) return 'neutral';
  return (a === 'sunborn') === (phase === 'day') ? 'own' : 'opposing';
}
export const AFFINITY = { opposingTake: 1.35 } as const;
export interface AffinityMods {
  affinity: Affinity;
  relation: Relation;
  /** Damage the Guardian takes x (>= 1 always: the Sky Clock helps, never gates the climb). */
  damageTaken: number;
  /** The `weakens` move loses its twist and drops hard -> normal. */
  weakened: string | null;
  /** The own-phase signature joins the rotation. */
  phaseMove: string | null;
  /** The card's hint, e.g. "Weak at Night 🌙". */
  hint: string;
}
const WEAK_HINT: Record<Affinity, string> = {
  sunborn: 'Weak at Night 🌙', moonborn: 'Weak by Day ☀', twilight: 'Strong at Dawn & Dusk, weak otherwise', none: '',
};
export function bossAffinityMods(slot: number, phase: SkyPhase): AffinityMods {
  const g = guardian(slot), rel = relationOf(g.affinity, phase);
  const locked = !!g.lock && g.lock.phases.includes(phase);
  const take = locked ? g.lock!.take : rel === 'opposing' ? AFFINITY.opposingTake : 1;
  const hint = g.lock ? `${WEAK_HINT[g.affinity]} · much easier ${g.lock.phases.includes('day') ? 'by Day ☀' : 'at Night 🌙'}` : WEAK_HINT[g.affinity];
  return {
    affinity: g.affinity, relation: rel, damageTaken: take,
    weakened: rel === 'opposing' || locked ? g.weakens : null,
    phaseMove: rel === 'own' && g.phaseMove ? g.phaseMove.id : null,
    hint,
  };
}
/** An Eclipse Trial: open (beatable, +35% damage taken) only in its phases; otherwise immune. */
export function trialMods(id: string, phase: SkyPhase): { open: boolean; damageTaken: number; hint: string } {
  const t = ECLIPSE_TRIALS.find((x) => x.id === id);
  if (!t) throw new Error(`no trial ${id}`);
  const open = t.phases.includes(phase);
  return { open, damageTaken: open ? AFFINITY.opposingTake : 0, hint: `Only ${t.phases.includes('night') ? 'at Night 🌙' : 'by Day ☀'} (optional)` };
}

// ---------- The schedule generator ----------
export interface BossStep {
  moveId: string; name: string; hit: number; hits: number;
  kind: AttackKind; guard: GuardTier; twist?: AttackTwist;
  /** Wind-up start -> landing, jitter included (the ring shows exactly this). */
  teleMs: number;
  /** Feint only: wind-up start -> the fake glint (>= TWIST_MS.feintLead before the landing). */
  feintMs?: number;
  /** Bomb only: pulse count (pulse k lands at teleMs * k / pulses; the last is the landing). */
  pulses?: number;
  /** Landing (the double's second landing) -> next wind-up start. 0 inside a combo. */
  recoverMs: number;
  targets: Targets; power: number;
  /** Only a Charge's red tail. */
  unblockable: boolean;
  mechanic?: Mechanic;
  vfx: VfxId; palette: Palette;
  phase: 1 | 2 | 3;
  /** The ENRAGE signature (and the phase-2 entry) get the big banner. */
  signature: boolean;
}
/** Plain JSON (save-safe). The engine writes `hp` (0..1) before each call. */
export interface BossState { hp: number; move: string; hit: number; count: number; last: string; enraged: boolean; p2: boolean }
export const newBossState = (): BossState => ({ hp: 1, move: '', hit: 0, count: 0, last: '', enraged: false, p2: false });

export interface BossScript {
  def: GuardianDef;
  floor: number;
  cycle: number;
  affinity: AffinityMods | null;
  /** The next landing; advances `s`. Deterministic for a given rng sequence. */
  nextMove(s: BossState, rng: Rng): BossStep;
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
/** Hard -> normal, no twist (the opposing-phase weakening). */
export const weakenHit = (h: Hit): Hit => (h.guard === 'hard' ? { kind: h.kind, guard: 'normal', tele: clamp(h.tele + 150, 600, 800), targets: h.targets, power: h.power } : h);

/** The schedule for the Guardian of `floor` (slot = guardianSlot(floor)); `sky` = the Sky Clock phase at challenge time. */
export function bossScript(slot: number, floor: number, sky?: SkyPhase): BossScript {
  const def = guardian(slot);
  const cycle = Math.floor((Math.max(1, Math.floor(Math.max(1, floor) / 5)) - 1) / 12);
  const aff = sky ? bossAffinityMods(slot, sky) : null;
  const speed = SPEED[def.tier];
  const pool = (ph: number): string[] => {
    const p = [...def.rotation];
    if (ph >= 2 && def.phase2) p.push(def.phase2);
    if (ph >= 3) p.push(def.enrage);
    if (aff?.phaseMove) p.push(aff.phaseMove);
    return p;
  };
  const hitsOf = (m: BossMove): readonly Hit[] => (aff?.weakened === m.id ? m.hits.map(weakenHit) : m.hits);

  function teleFor(h: Hit, ph: 1 | 2 | 3, pulses: number): number {
    const [lo, hi] = TIERS[h.guard].tele, n = Math.max(1, pulses);
    let t = h.tele * speed[ph - 1];
    t = lo * n + (t - lo * n) * CYCLE_TIGHTEN ** cycle;
    return Math.round(clamp(t, lo * n, hi * n));
  }

  return {
    def, floor, cycle, affinity: aff,
    nextMove(s: BossState, rng: Rng): BossStep {
      const ph = phaseOf(s.hp);
      let signature = false;
      const cur = s.move ? moveOf(def, s.move) : null;
      if (!cur || s.hit >= hitsOf(cur).length) {
        let id: string;
        if (s.count === 0) id = def.opener;
        else if (ph === 3 && !s.enraged) { id = def.enrage; signature = true; }
        else if (ph >= 2 && def.phase2 && !s.p2) { id = def.phase2; signature = true; }
        else {
          const p = pool(ph);
          const c = p.length > 1 ? p.filter((x) => x !== s.last) : p;
          id = c[Math.min(c.length - 1, Math.floor(rng() * c.length))];
        }
        if (id === def.enrage && ph === 3) s.enraged = true;
        if (id === def.phase2) s.p2 = true;
        s.move = id; s.hit = 0; s.count++;
      }
      const m = moveOf(def, s.move), hits = hitsOf(m), h = hits[s.hit];
      const pulses = m.mechanic?.t === 'bomb' ? m.mechanic.pulses : 0;
      let tele = teleFor(h, ph, pulses);
      if (h.twist === 'jitter') tele = Math.round(tele + (rng() * 2 - 1) * TWIST_MS.jitter);
      const last = s.hit === hits.length - 1;
      const step: BossStep = {
        moveId: m.id, name: m.name, hit: s.hit, hits: hits.length, kind: h.kind, guard: h.guard, teleMs: tele,
        recoverMs: last ? RECOVER_MS[ph - 1] : 0, targets: h.targets ?? defaultTargets(h.kind), power: h.power ?? 1,
        unblockable: h.kind === 'charge', vfx: m.vfx, palette: m.palette, phase: ph, signature: signature || (m.id === def.enrage && s.hit === 0),
        ...(h.twist ? { twist: h.twist } : {}),
        ...(h.twist === 'feint' ? { feintMs: tele - TWIST_MS.feintLead } : {}),
        ...(pulses ? { pulses } : {}),
        ...(m.mechanic ? { mechanic: m.mechanic } : {}),
      };
      s.hit++;
      if (last) s.last = m.id;
      return step;
    },
  };
}

/** What a mechanic does once its landing resolves. `guard` = the Guard result on that landing; `taps` = taps landed during
 *  the wind-up. Bombs need nothing extra: the normal window sits on the last pulse, so an early pulse Guard is a whiff. */
export interface MechOutcome { cancel: boolean; stagger: boolean; armour: number; mirrorMs: number }
export function resolveMechanic(m: Mechanic | undefined, guard: 'perfect' | 'good' | 'none', taps: number): MechOutcome {
  const o: MechOutcome = { cancel: false, stagger: false, armour: 0, mirrorMs: 0 };
  if (!m) return o;
  if (m.t === 'interrupt' && taps >= m.taps) { o.cancel = true; o.stagger = true; }
  if (m.t === 'shield') o.armour = guard === 'perfect' ? 0 : Math.max(0, m.armour - taps);
  if (m.t === 'mirror') o.mirrorMs = guard === 'none' ? m.ms : 0;
  return o;
}
/** A raised shield's armour after a tap or a PERFECT Guard (any attack). 0 = shattered. */
export const shieldAfter = (armour: number, e: 'tap' | 'perfect'): number => (e === 'perfect' ? 0 : Math.max(0, armour - 1));
/** The HP bar's phase ticks (top-centre, video lane V1). */
export const PHASE_TICKS = [0.5, 0.25] as const;
