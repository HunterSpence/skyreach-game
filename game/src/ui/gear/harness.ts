/**
 * Test harness for the gear screens (?gearui=1): a sample GearState built only with the core's own reducers and a seeded
 * Rng (9 days of logins and climbing, boss drops, caches, summons, enchants, sockets), an in-memory GearUiHost, a stand-in
 * battle HUD with the live-ops cluster top-right and the Hero panel below. window.__gearui drives it from e2e.
 * Query: seed, now (epoch ms), tz (minutes east), state=rich|fresh|big, rm=1 (reduce motion), nav=0, screen=<GearScreen>, arg.
 */
import type { Rng } from '../../core/api';
import { ASSET_MANIFEST, ASSET_BASE } from '../../core/assets';
import * as D from '../../core/gear-data';
import type { GearCtx, GearEvent, GearState, Rarity } from '../../core/gear-data';
import { addItem, equip, equipBest, grant, newGearState, openCache, rollItem, welcome } from '../../core/gear';
import { claimLogin, refresh, seeded } from '../../core/daily';
import { feed, claimTrophy } from '../../core/achievements';
import { enchant } from '../../core/enchant';
import { craftGem, socketGem } from '../../core/gems';
import { refine } from '../../core/forge';
import { pull } from '../../core/gacha';
import { buildLiveOpsCluster, gearUi, type GearScreen, type GearUi, type GearUiHost } from './index';
import { gridStats } from './inventory';
import './gear.css';

const DAY = 86400000;
export const HARNESS_NOW = Date.UTC(2026, 10, 14, 15, 0, 0);

/** Nine days of play through the real reducers: the state every screen shows in the harness. */
export function sampleGear(seed: number, now: number, tz: number, kind: 'rich' | 'fresh' | 'big' = 'rich'): { g: GearState; ctx: GearCtx } {
  const g = newGearState(seed);
  const rng = seeded(seed * 7919 + 1);
  const ctx: GearCtx = { bestFloor: 1, dragon: true, abilities: true, gold: 2.5e7, goldPerMin: 1.2e5 };
  const clk = (t: number) => ({ now: t, tz, host: true });
  const f = (e: Parameters<typeof feed>[1]) => feed(g, e, ctx, rng);
  if (kind === 'fresh') {
    refresh(g, clk(now), ctx, rng);
    welcome(g, ctx, rng);
    return { g, ctx };
  }
  let floor = 0;
  for (let d = 9; d >= 1; d--) {
    const t = now - d * DAY;
    refresh(g, clk(t), ctx, rng);
    if (d === 9) welcome(g, ctx, rng);
    claimLogin(g, clk(t), ctx, rng);
    const top = Math.min(64, floor + 8);
    for (floor = floor + 1; floor <= top; floor++) {
      ctx.bestFloor = Math.max(ctx.bestFloor, floor);
      f({ t: 'floor', floor });
      f({ t: 'kill', n: 40 });
      if (floor % 10 === 7) f({ t: 'eliteKill', floor });
      if (floor % 5 === 0) f({ t: 'guardianKill', floor });
    }
    floor = top;
    for (let k = 0; k < 6; k++) f({ t: 'guardianKill', floor: d === 8 && k < 5 ? 10 : 20 + ((k * 13 + d * 7) % 40) });
    f({ t: 'tap', n: 1400 });
    f({ t: 'combo', chain: 30 + d * 3 });
    f({ t: 'play', seconds: 1500 });
  }
  refresh(g, clk(now), ctx, rng);
  ctx.bestFloor = 64;
  // today: some quests done, some under way
  f({ t: 'tap', n: 1300 }); f({ t: 'kill', n: 320 }); f({ t: 'combo', chain: 48 }); f({ t: 'play', seconds: 700 }); f({ t: 'ability' }); f({ t: 'ability' });
  // wallet for the screens to act on (rewards through the core's grant)
  grant(g, [{ t: 'cur', cur: 'skyglass', n: 2600 }, { t: 'cur', cur: 'glimmer', n: 26000 }, { t: 'cur', cur: 'starsilver', n: 260 }, { t: 'cur', cur: 'sigils', n: 6 },
    { t: 'cur', cur: 'skyhearts', n: 16 }, { t: 'cur', cur: 'keys', n: 6 }, { t: 'cache', grade: 'gale', n: 2 }, { t: 'cache', grade: 'zenith', n: 1 },
    { t: 'gem', gem: 'ruby', tier: 1, n: 5 }, { t: 'gem', gem: 'emerald', tier: 1, n: 3 }, { t: 'gem', gem: 'amethyst', tier: 2, n: 4 }, { t: 'gem', gem: 'topaz', tier: 1, n: 3 }], ctx, rng, 'harness');
  for (let k = 0; k < 2; k++) openCache(g, 'drift', ctx, rng);
  pull(g, 'standard', 10, ctx, rng);
  pull(g, 'featured', 10, ctx, rng);
  const rar: Rarity[] = [0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 4];
  for (let k = 0; k < 26; k++) addItem(g, rollItem({ rarity: rar[k % rar.length], ilvl: 30 + k * 1.3, set: 'roll', unique: 'roll' }, rng), 'harness', []);
  for (const kind of ['helm', 'boots', 'ring'] as const) addItem(g, rollItem({ rarity: 3, ilvl: 60, kind, set: 'tempest', unique: null }, rng), 'harness', []);
  addItem(g, rollItem({ rarity: 4, ilvl: 62, unique: 'stormecho' }, rng), 'harness', []);
  const cel = addItem(g, rollItem({ rarity: 5, ilvl: 64, base: 'skysunder', kind: 'weapon', set: 'tempest', unique: 'skysunder' }, rng), 'harness', []);
  if (cel) cel.locked = true;
  equipBest(g);
  if (cel) equip(g, 'weapon', cel.id);
  for (const it of g.items) it.fresh = false;
  // enchants and sockets on what is worn
  const worn = D.SLOT_IDS.map((s) => g.equipped[s]).filter((x): x is number => x !== null);
  worn.forEach((id, i) => { for (let k = 0; k < 2 + (i % 4) * 2; k++) enchant(g, id, rng); });
  craftGem(g, 'ruby', 1);
  if (cel) socketGem(g, cel.id, 0, 'ruby', 2);
  refine(g, 'meadowShard', Math.floor(g.mats.meadowShard / D.REFINE_IN));
  // a few trophies claimed, the rest wait
  for (const id of Object.keys(g.trophies).slice(0, 3)) claimTrophy(g, id, ctx, rng);
  for (const it of g.items.filter((i) => !D.SLOT_IDS.some((sl) => g.equipped[sl] === i.id)).slice(-6)) it.fresh = true;
  if (kind === 'big') {
    // perf fixture: 500 items (over the cap on purpose: the grid must stay smooth at any size)
    while (g.items.length < 500) { const it = rollItem({ rarity: (g.items.length % 5) as Rarity, ilvl: 40 + (g.items.length % 60), set: 'roll', unique: null }, rng); it.id = g.nextId++; g.items.push(it); }
  }
  return { g, ctx };
}

export interface GearHarness { ui: GearUi; host: GearUiHost; g: GearState; ctx: GearCtx; queue: number[]; sfx: string[]; events: GearEvent[]; gridStats: number[]; runs: number }

export async function mountGearHarness(): Promise<GearHarness> {
  const q = new URLSearchParams(location.search);
  const seed = Number(q.get('seed') ?? 7);
  const now0 = Number(q.get('now') ?? HARNESS_NOW);
  const tz = Number(q.get('tz') ?? 0);
  const kind = (q.get('state') ?? 'rich') as 'rich' | 'fresh' | 'big';
  const rm = q.get('rm') === '1';
  const { g, ctx } = sampleGear(seed, now0, tz, kind);
  // art: the real manifest when the assets are served (art2's icons appear as soon as they exist)
  let icons: Record<string, { file: string }> = {}, sprites: Record<string, { file: string; frames?: { count: number } }> = {};
  try {
    const m = await (await fetch(ASSET_MANIFEST)).json() as { icons?: typeof icons; sprites?: typeof sprites };
    icons = m.icons ?? {}; sprites = m.sprites ?? {};
  } catch { /* no assets: placeholders everywhere */ }
  const listeners = new Set<() => void>();
  const base = seeded(seed ^ 0x51ed);
  const H: GearHarness = { ui: null!, host: null!, g, ctx, queue: [], sfx: [], events: [], gridStats, runs: 0 };
  const rng: Rng = () => (H.queue.length ? H.queue.shift()! : base());
  const t0 = performance.now();
  const host: GearUiHost = {
    gear: () => g,
    ctx: () => ctx,
    now: () => ({ now: now0 + Math.floor(performance.now() - t0), tz, host: true }),
    run(fn) {
      const r = fn(g, ctx, rng);
      H.runs++;
      if (r.ok) {
        ctx.gold = Math.max(0, (ctx.gold ?? 0) + (r.gold ?? 0) * (ctx.goldPerMin ?? 0) - (r.goldCost ?? 0));
        H.events.push(...r.events);
        for (const l of listeners) l();
      }
      return r;
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    art(id) {
      const s = sprites[id];
      if (s) return { url: `${ASSET_BASE}${s.file}`, frames: s.frames?.count };
      const i = icons[id];
      return i ? { url: `${ASSET_BASE}${i.file}` } : null;
    },
    climber: () => ['climber-breaker', 'climber'],
    sfx(k) { H.sfx.push(k); },
    reducedMotion: () => rm,
  };
  H.host = host;
  // ---- the page: a stand-in battle HUD (cluster top-right) and the Hero tab ----
  const wide = innerWidth >= 900;
  if (wide) document.documentElement.dataset.layout = 'drawer';
  if (rm) document.documentElement.classList.add('reduce-motion');
  const style = document.createElement('style');
  style.textContent = HARNESS_CSS;
  document.head.append(style);
  const app = document.getElementById('app') ?? document.body.appendChild(document.createElement('div'));
  app.className = 'gxh-app';
  app.innerHTML = '<div class="gxh-battle"><div class="gxh-hud"><div class="gxh-floor"><small>FLOOR</small><b>64</b></div><div class="gxh-cluster" data-testid="hud-cluster"></div></div><div class="gxh-ground"></div></div><div class="gxh-panel"></div><nav class="gxh-nav"></nav>';
  const ui = gearUi(host);
  H.ui = ui;
  const { buttons, chip } = buildLiveOpsCluster(host);
  const cl = app.querySelector('.gxh-cluster')!;
  for (const b of buttons) { b.el.style.order = String(b.order); cl.append(b.el); }
  cl.append(chip);
  if (!wide) ui.mountHero(app.querySelector('.gxh-panel') as HTMLElement);
  const nav = app.querySelector('.gxh-nav') as HTMLElement;
  if (q.get('nav') === '0') nav.hidden = true;
  for (const s of ['hero', 'inventory', 'gems', 'forge', 'summon', 'quests', 'calendar', 'trophies', 'caches', 'trader', 'hub'] as GearScreen[]) {
    const b = document.createElement('button');
    b.textContent = s;
    b.dataset.testid = `gxh-nav-${s}`;
    b.addEventListener('click', () => void ui.open(s));
    nav.append(b);
  }
  Object.assign(window, { __gearui: H });
  const scr = q.get('screen') as GearScreen | null;
  if (scr) await ui.open(scr, q.get('arg') ?? undefined);
  document.documentElement.dataset.gearui = 'ready';
  return H;
}

const HARNESS_CSS = `
html, body { margin: 0; height: 100%; background: #060913; color: #f2f6ff; font: 400 14px/1.35 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
.gxh-app { position: fixed; inset: 0; display: grid; grid-template-rows: 40dvh 1fr auto; max-width: 560px; margin: 0 auto; overflow: hidden; }
html[data-layout='drawer'] .gxh-app { max-width: none; grid-template-rows: 1fr auto; }
.gxh-battle { position: relative; overflow: hidden; background: radial-gradient(120% 80% at 70% 0%, #ffd3a8 0%, #8fb6ff 35%, #3b5fb0 70%, #1a2756 100%); }
.gxh-ground { position: absolute; left: 0; right: 0; bottom: 0; height: 22%; background: linear-gradient(180deg, #4e7a3a, #2b4626); }
.gxh-hud { position: absolute; left: 0; right: 0; top: calc(env(safe-area-inset-top, 0px) + 6px); display: flex; align-items: center; gap: 8px; padding: 0 8px 0 12px; }
.gxh-floor { display: flex; flex-direction: column; line-height: 1; text-shadow: 0 2px 8px rgba(0,0,0,.5); }
.gxh-floor small { font: 700 12px system-ui; letter-spacing: .08em; opacity: .85; }
.gxh-floor b { font: 800 22px ui-rounded, system-ui; }
.gxh-cluster { margin-left: auto; display: flex; align-items: center; gap: 4px; }
.gxh-panel { position: relative; overflow-y: auto; background: linear-gradient(180deg, #121a36, #070b17); border-top: 1px solid rgba(255,255,255,.14); }
html[data-layout='drawer'] .gxh-panel { display: none; }
[hidden] { display: none !important; }
.gxh-nav { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px)); background: #060913; border-top: 1px solid rgba(255,255,255,.1); }
.gxh-nav button { min-height: 36px; padding: 0 10px; border-radius: 10px; background: rgba(255,255,255,.08); font-size: 13px; }
`;
