/**
 * Hero talent tree "Skyforged Paths" (v0.2 slice-roster): permanent, survives Reforge. The 199-node graph is GENERATED from the
 * compact BRANCHES table below (one row per branch), never hand-typed. Design: docs/design/2026-11-14-roster-pets-talents.md §3.
 * Shape per branch: a 12-node spine out of the hub (notables at spine 4 and 8, the Peak at 12), a left fork off spine 4 and a
 * right fork off spine 8 (9 nodes each, notable at 5), each fork ending in a keystone; bridge nodes link neighbouring spines at 6.
 */
import type { Patch, TalentProc } from './allies-data';

export type BranchId = 'blade' | 'bulwark' | 'gale' | 'beastbond' | 'warband' | 'fortune';
export const BRANCH_IDS: readonly BranchId[] = ['blade', 'bulwark', 'gale', 'beastbond', 'warband', 'fortune'];
export type NodeKind = 'hub' | 'small' | 'notable' | 'keystone';
export interface Effect { add?: Patch; mul?: Patch; proc?: TalentProc }
export interface TalentNode {
  id: string;
  i: number;
  branch: BranchId | 'hub' | 'bridge';
  kind: NodeKind;
  name: string;
  text: string;
  cost: number;
  eff: Effect;
  /** Map position in world units (hub at 0,0; about ±1200). */
  x: number;
  y: number;
  /** Keystone group 'ka' | 'kb' inside its branch (the two exclude each other). */
  key?: 'ka' | 'kb';
}
export interface TalentGraph {
  nodes: readonly TalentNode[];
  byId: ReadonlyMap<string, TalentNode>;
  adj: readonly (readonly number[])[];
  edges: readonly (readonly [number, number])[];
}

// ---------- Effect text (built from the numbers so a retune cannot leave text stale) ----------
const LABEL: Record<string, [string, 'pct' | 'pts' | 'x' | 's' | 'ms']> = {
  tap: ['tap damage', 'pct'], crew: ['ally damage', 'pct'], gold: ['gold', 'pct'], offlineGold: ['offline gold', 'pct'], hp: ['party HP', 'pct'],
  abilityPower: ['ability power', 'pct'], cooldown: ['ability cooldowns', 'pct'], petPower: ['pet attack', 'pct'], petEvery: ['pet attack interval', 'pct'],
  bossDamage: ['damage to bosses', 'pct'], strikeEvery: ['enemy strike interval', 'pct'], critChance: ['crit chance', 'pts'], critMult: ['crit damage', 'x'],
  comboTime: ['combo time', 's'], comboCap: ['combo cap', 'x'], regen: ['HP per kill', 'pts'], damageReduction: ['damage taken cut', 'pts'],
  guardianTime: ['Guardian timer', 's'], goldRushTime: ['Gold Rush', 's'], guardWindowMs: ['Guard window', 'ms'], allyHp: ['ally HP', 'pct'],
  duoBoost: ['duo bonuses', 'pct'], answer: ['answer strength', 'pts'], petBuff: ['pet buff', 'pct'],
};
const num = (x: number): string => String(Math.round(x * 1000) / 1000);
export function patchText(p: Patch, mul = false): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(p) as [string, number][]) {
    const [name, unit] = LABEL[k] ?? [k, 'pct'];
    if (mul) { out.push(v === 0 ? `${name} off` : `${name} x${num(v)}`); continue; }
    const sign = v < 0 ? '-' : '+';
    const a = Math.abs(v);
    const val = unit === 'pct' || unit === 'pts' ? `${num(a * 100)}${unit === 'pct' ? '%' : ' pts'}` : unit === 'x' ? `${num(a)}x` : unit === 's' ? `${num(a)} s` : `${num(a)} ms`;
    out.push(`${sign}${val} ${name}`);
  }
  return out.join(', ');
}
export const PROC_TEXT: Record<TalentProc['t'], (p: never) => string> = {
  doubleTap: (p: { share: number }) => `every tap strikes twice at ${Math.round(p.share * 100)}% each`,
  counter: (p: { mult: number }) => `a PERFECT Guard counters for ${p.mult}x tap damage`,
  comboFade: (p: { mult: number }) => `the combo fades ${p.mult}x as fast`,
  solo: (p: { dps: number; hp: number }) => `slot B closes; your slot A ally deals x${p.dps} and has x${p.hp} HP`,
  allyCombo: (p: { perStep: number; below: number; penalty: number }) =>
    `allies +${Math.round(p.perStep * 100)}% per combo step, -${Math.round(p.penalty * 100)}% while the combo is under x${p.below}`,
};
export function effectText(e: Effect): string {
  const parts: string[] = [];
  if (e.add) parts.push(patchText(e.add));
  if (e.mul) parts.push(patchText(e.mul, true));
  if (e.proc) parts.push((PROC_TEXT[e.proc.t] as (p: TalentProc) => string)(e.proc));
  const s = parts.filter(Boolean).join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- The compact table ----------
interface Named { name: string; eff: Effect }
interface BranchRow {
  id: BranchId; name: string; color: string; blurb: string;
  /** Small-node stat cycles for the spine, left fork, right fork. */
  spine: readonly Patch[]; left: readonly Patch[]; right: readonly Patch[];
  /** Notables: spine 4, spine 8, left 5, right 5, the Peak (spine 12). */
  notables: readonly [Named, Named, Named, Named, Named];
  /** Keystones: end of the left fork (ka), end of the right fork (kb). */
  keystones: readonly [Named, Named];
  /** Small-node names (cosmetic, cycles). */
  smallNames: readonly [string, string, string];
}
export const BRANCHES: readonly BranchRow[] = [
  {
    id: 'blade', name: 'Blade', color: '#ff6b6b', blurb: 'Taps, crits and boss damage',
    spine: [{ tap: 0.02 }], left: [{ critChance: 0.004 }, { critMult: 0.05 }], right: [{ bossDamage: 0.03 }, { tap: 0.02 }],
    notables: [
      { name: 'Honed Edge', eff: { add: { tap: 0.06 } } },
      { name: 'Rhythm of Steel', eff: { add: { comboCap: 0.1, tap: 0.03 } } },
      { name: 'Keen Instinct', eff: { add: { critChance: 0.015, critMult: 0.15 } } },
      { name: "Headsman's Draw", eff: { add: { bossDamage: 0.1 } } },
      { name: 'Skyforged Blade', eff: { add: { tap: 0.1, critMult: 0.2 } } },
    ],
    keystones: [
      { name: 'Glass Edge', eff: { mul: { tap: 1.3, hp: 0.8 } } },
      { name: 'Thousand Cuts', eff: { proc: { t: 'doubleTap', share: 0.6 }, add: { critMult: -1 } } },
    ],
    smallNames: ['Whetstone', 'Clean Strike', 'Edge Work'],
  },
  {
    id: 'bulwark', name: 'Bulwark', color: '#5fa8ff', blurb: 'HP, damage cut and the Guard',
    spine: [{ hp: 0.04 }], left: [{ damageReduction: 0.008 }], right: [{ guardWindowMs: 2 }, { regen: 0.002 }],
    notables: [
      { name: 'Deep Breath', eff: { add: { hp: 0.12 } } },
      { name: 'Second Wind', eff: { add: { regen: 0.008 } } },
      { name: 'Stone Skin', eff: { add: { damageReduction: 0.04 } } },
      { name: 'Steady Stance', eff: { add: { guardWindowMs: 8 } } },
      { name: 'Unbowed', eff: { add: { hp: 0.15, damageReduction: 0.03 } } },
    ],
    keystones: [
      { name: 'Iron Vow', eff: { mul: { hp: 1.5 }, add: { regen: 0.01, comboCap: -0.5 } } },
      { name: 'Riposte', eff: { proc: { t: 'counter', mult: 8 }, mul: { tap: 0.9 } } },
    ],
    smallNames: ['Brace', 'Thick Hide', 'Footing'],
  },
  {
    id: 'gale', name: 'Gale', color: '#4fe3c1', blurb: 'Combo, abilities and cooldowns',
    spine: [{ comboTime: 0.06 }], left: [{ abilityPower: 0.03 }, { cooldown: -0.01 }], right: [{ comboCap: 0.03 }],
    notables: [
      { name: 'Quickstep', eff: { add: { comboTime: 0.25 } } },
      { name: 'Crescendo', eff: { add: { comboCap: 0.15 } } },
      { name: 'Storm Battery', eff: { add: { abilityPower: 0.1 } } },
      { name: 'Quick Wits', eff: { add: { cooldown: -0.05, comboTime: 0.1 } } },
      { name: 'Eye of Calm', eff: { add: { comboTime: 0.25, abilityPower: 0.1 } } },
    ],
    keystones: [
      { name: 'Overcharge', eff: { mul: { abilityPower: 1.5, cooldown: 1.3 } } },
      { name: 'Eye of the Storm', eff: { add: { comboCap: 0.5 }, proc: { t: 'comboFade', mult: 2 } } },
    ],
    smallNames: ['Tempo', 'Flow', 'Updraft'],
  },
  {
    id: 'beastbond', name: 'Beastbond', color: '#ffb84d', blurb: 'Your pet',
    spine: [{ petPower: 0.03 }], left: [{ petBuff: 0.04 }], right: [{ petEvery: -0.015 }, { petPower: 0.02 }],
    notables: [
      { name: 'Fang and Claw', eff: { add: { petPower: 0.1 } } },
      { name: 'Wild Rhythm', eff: { add: { petEvery: -0.06, tap: 0.03 } } },
      { name: 'Kindred', eff: { add: { petBuff: 0.15 } } },
      { name: 'Quick Paws', eff: { add: { petEvery: -0.06 } } },
      { name: 'Heart of the Herd', eff: { add: { petPower: 0.15, petBuff: 0.15 } } },
    ],
    keystones: [
      { name: 'Pack Leader', eff: { mul: { petBuff: 1.6, crew: 0.85 } } },
      { name: 'Apex Bond', eff: { mul: { petPower: 1.8, petBuff: 0 } } },
    ],
    smallNames: ['Trust', 'Scent', 'Pawprint'],
  },
  {
    id: 'warband', name: 'Warband', color: '#c38bff', blurb: 'Your two allies',
    spine: [{ crew: 0.01 }], left: [{ allyHp: 0.04 }], right: [{ duoBoost: 0.05 }, { answer: 0.02 }],
    notables: [
      { name: 'Drill Sergeant', eff: { add: { crew: 0.03 } } },
      { name: 'Marching Drum', eff: { add: { crew: 0.02, comboTime: 0.1 } } },
      { name: 'Shieldmates', eff: { add: { allyHp: 0.15 } } },
      { name: 'Duo Drills', eff: { add: { duoBoost: 0.3, answer: 0.05 } } },
      { name: 'Banner of the Climb', eff: { add: { crew: 0.04, allyHp: 0.1 } } },
    ],
    keystones: [
      { name: 'Vanguard', eff: { proc: { t: 'solo', dps: 2.2, hp: 1.6 } } },
      { name: 'Shared Rhythm', eff: { proc: { t: 'allyCombo', perStep: 0.06, below: 1.5, penalty: 0.2 } } },
    ],
    smallNames: ['Drill', 'Formation', 'Rally'],
  },
  {
    id: 'fortune', name: 'Fortune', color: '#ffd84d', blurb: 'Gold, offline and timers',
    spine: [{ gold: 0.025 }], left: [{ offlineGold: 0.03 }], right: [{ guardianTime: 0.3 }, { goldRushTime: 0.5 }],
    notables: [
      { name: 'Prospector', eff: { add: { gold: 0.08 } } },
      { name: 'Gold Fever', eff: { add: { goldRushTime: 3, gold: 0.03 } } },
      { name: 'Patient Purse', eff: { add: { offlineGold: 0.1 } } },
      { name: 'Borrowed Time', eff: { add: { guardianTime: 2 } } },
      { name: 'Sunvault', eff: { add: { gold: 0.12 } } },
    ],
    keystones: [
      { name: 'Hearth Hoard', eff: { mul: { offlineGold: 1.5, tap: 0.9 } } },
      { name: 'Gilded Climb', eff: { mul: { gold: 1.5 }, add: { guardianTime: -4 } } },
    ],
    smallNames: ['Coin', 'Tally', 'Purse'],
  },
];
/** Bridges b -> b+1 (mod 6), hanging off both spines' node 6. */
export const BRIDGES: readonly Named[] = [
  { name: 'Shieldblade', eff: { add: { tap: 0.02, hp: 0.03 } } },
  { name: 'Guarded Flow', eff: { add: { damageReduction: 0.01, comboTime: 0.1 } } },
  { name: 'Storm Kin', eff: { add: { abilityPower: 0.03, petPower: 0.03 } } },
  { name: 'Pack and Banner', eff: { add: { petBuff: 0.04, crew: 0.015 } } },
  { name: 'Paid Blades', eff: { add: { crew: 0.015, gold: 0.02 } } },
  { name: 'Golden Edge', eff: { add: { gold: 0.02, tap: 0.02 } } },
];
export const SPINE = 12;
export const FORK = 9;
export const LEFT_AT = 3; // spine index (0-based) the left fork leaves from = "spine 4"
export const RIGHT_AT = 7;
export const BRIDGE_AT = 5;
export const NOTABLE_FORK_AT = 4;
export const COST = { small: 2, notable: 3, keystone: 5 } as const; // Hunter 117 'much more difficult to get skills' (was 1 / 1 / 2)
export const MAX_KEYSTONES = 3;
export const HUB_ID = 'hub';

// ---------- The generator ----------
const DEG = Math.PI / 180;
function build(): TalentGraph {
  const nodes: TalentNode[] = [];
  const edges: [number, number][] = [];
  const add = (n: Omit<TalentNode, 'i' | 'text'>): number => {
    const i = nodes.length;
    nodes.push({ ...n, i, text: effectText(n.eff) });
    return i;
  };
  const at = (r: number, a: number): { x: number; y: number } => ({ x: Math.round(r * Math.cos(a * DEG)), y: Math.round(r * Math.sin(a * DEG)) });
  const hub = add({ id: HUB_ID, branch: 'hub', kind: 'hub', name: 'Basecamp', cost: 0, eff: {}, x: 0, y: 0 });
  const spines: number[][] = [];
  BRANCHES.forEach((b, bi) => {
    const theta = -90 + 60 * bi;
    const spine: number[] = [];
    const rOf = (i: number): number => 130 + i * 62;
    const smallOf = (cyc: readonly Patch[], j: number, nameJ: number): Pick<TalentNode, 'kind' | 'name' | 'cost' | 'eff'> =>
      ({ kind: 'small', name: b.smallNames[nameJ % 3], cost: COST.small, eff: { add: cyc[j % cyc.length] } });
    for (let i = 0; i < SPINE; i++) {
      const notable = i === LEFT_AT ? b.notables[0] : i === RIGHT_AT ? b.notables[1] : i === SPINE - 1 ? b.notables[4] : null;
      const spec = notable ? { kind: 'notable' as const, name: notable.name, cost: COST.notable, eff: notable.eff } : smallOf(b.spine, i, 0);
      const id = add({ id: `${b.id}.s${i + 1}`, branch: b.id, ...spec, ...at(rOf(i), theta + i * 1.5) });
      edges.push([i === 0 ? hub : spine[i - 1], id]);
      spine.push(id);
    }
    spines.push(spine);
    const fork = (side: 'l' | 'r', from: number, cyc: readonly Patch[], notable: Named, key: Named, keyId: 'ka' | 'kb', nameJ: number): void => {
      const sign = side === 'l' ? -1 : 1;
      const base = rOf(from) + 34;
      let prev = spine[from];
      for (let j = 0; j < FORK; j++) {
        const spec = j === NOTABLE_FORK_AT ? { kind: 'notable' as const, name: notable.name, cost: COST.notable, eff: notable.eff } : smallOf(cyc, j, nameJ);
        const ang = theta + from * 1.5 + sign * (13 + j * 0.9);
        const id = add({ id: `${b.id}.${side}${j + 1}`, branch: b.id, ...spec, ...at(base + j * 56, ang) });
        edges.push([prev, id]);
        prev = id;
      }
      const ang = theta + from * 1.5 + sign * (13 + FORK * 0.9);
      const k = add({ id: `${b.id}.${keyId}`, branch: b.id, kind: 'keystone', name: key.name, cost: COST.keystone, eff: key.eff, key: keyId, ...at(base + FORK * 56 + 30, ang) });
      edges.push([prev, k]);
    };
    fork('l', LEFT_AT, b.left, b.notables[2], b.keystones[0], 'ka', 1);
    fork('r', RIGHT_AT, b.right, b.notables[3], b.keystones[1], 'kb', 2);
  });
  BRANCHES.forEach((b, bi) => {
    const nb = (bi + 1) % BRANCHES.length;
    const theta = -90 + 60 * bi + 30;
    const br = BRIDGES[bi];
    const id = add({ id: `bridge.${b.id}`, branch: 'bridge', kind: 'small', name: br.name, cost: COST.small, eff: br.eff, ...at(130 + BRIDGE_AT * 62 + 30, theta + BRIDGE_AT * 1.5) });
    edges.push([spines[bi][BRIDGE_AT], id], [id, spines[nb][BRIDGE_AT]]);
  });
  const adj: number[][] = nodes.map(() => []);
  for (const [a, b] of edges) { adj[a].push(b); adj[b].push(a); }
  return { nodes, byId: new Map(nodes.map((n) => [n.id, n])), adj, edges };
}
let graphCache: TalentGraph | null = null;
/** The generated graph (built once). */
export const talentGraph = (): TalentGraph => (graphCache ??= build());
export const branchOf = (id: BranchId): BranchRow => BRANCHES.find((b) => b.id === id)!;
/** The keystone that excludes this one, or null. */
export const siblingKeystone = (n: TalentNode): string | null =>
  n.kind === 'keystone' && n.key ? `${n.branch}.${n.key === 'ka' ? 'kb' : 'ka'}` : null;

// ---------- Hero level ----------
export const HERO_MAX_LEVEL = 100;
/** Account XP for level L -> L + 1. Lv 20 ≈ day 1, 50 ≈ day 7, 100 ≈ day 30 (assumptions in roster-talents.test.ts). */
export const heroXpToNext = (level: number): number => Math.round(90 * level ** 1.7); // Hunter 105 'leveling up ... way too fast' (was 24 * L^1.45)
export const HERO_XP = {
  kill: (floor: number): number => 1 + Math.floor(Math.max(1, floor) / 20),
  guardian: (floor: number): number => 10 + Math.floor(Math.max(1, floor) / 2),
  stageBossFirst: (stage: number): number => 150 * Math.max(1, stage),
  quest: 60,
  /** Offline XP per second = this share of a live kill rate (kills/s x kill XP), set by the integrator's offline result. */
  offlineShare: 0.1,
} as const;
/** Stage-boss first kills that pay a talent point (stages 1..11 = the named stages), and the trophy grant cap. */
export const STAGE_POINT_MAX = 11;
export const TROPHY_POINT_MAX = 10;
/** Respec: free once per FREE_RESPEC_DAYS (the first ever is free), else max(min, minutes x gold per minute). */
export const HERO_RESPEC = { days: 7, minutes: 30, min: 1000 } as const;

/** Recommended paths (UI toggles): target node ids in order; the planner walks the cheapest path to each. */
export const PRESETS = {
  striker: { name: 'Striker', text: 'Taps, crits and combo', targets: ['blade.s4', 'gale.s4', 'blade.l5', 'blade.s8', 'gale.s8', 'blade.ka', 'blade.s12', 'gale.r5', 'gale.s12', 'gale.kb'] },
  warden: { name: 'Warden', text: 'Survive and lead allies', targets: ['bulwark.s4', 'warband.s4', 'bulwark.l5', 'warband.l5', 'bulwark.s8', 'bulwark.kb', 'warband.s8', 'warband.s12', 'bulwark.s12', 'warband.r5'] },
  tamer: { name: 'Tamer', text: 'Pet power and gold', targets: ['beastbond.s4', 'fortune.s4', 'beastbond.l5', 'beastbond.s8', 'beastbond.ka', 'fortune.s8', 'beastbond.s12', 'fortune.s12', 'beastbond.r5', 'fortune.r5'] },
} as const;
export type PresetId = keyof typeof PRESETS;
export const PRESET_IDS: readonly PresetId[] = ['striker', 'warden', 'tamer'];
