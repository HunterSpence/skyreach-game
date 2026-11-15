/**
 * Battle composition on big and wide screens (Hunter 2026-11-14: "the models dont get larger theyre way too small on full screen").
 * Units are sized by the battle's HEIGHT: crew painted height >= 22% of the battle height, the enemy >= 24%, GR1 grounded (painted
 * feet within 3 px of the ground line), and every unit's painted box inside the canvas. Runs at the 4 phone projects, and (from the
 * iphone-402 project, once) in Chromium at 1366x768, 1920x1080 and 2560x1440. Both views: the v0.2 core's (crew + one enemy) and the
 * v0.3 contract's (a group + allies + pet, laid over through window.__skyBattle). Screenshots: artifacts/battle-desktop/<size>/.
 */
import { chromium, type Page, type TestInfo } from '@playwright/test';
import { artifact, expect, pace, test } from './fixture';

type Box = { x0: number; y0: number; x1: number; y1: number };
type Unit = { kind: string; id: string; key: string; src: string; fw: number; fh: number; x: number; y: number; ox?: number; oy: number; dh: number; box: Box };
type St = { layout: { H: number; W: number; ground: number; k: number; n: number }; units: Unit[] };
const TOL = 3;
const ALLIES = [
  { id: 'brann', name: 'Brann Ropewright', sprite: 'ally-brann', weapon: 'Grapnel Anchor', hp: 100, maxHp: 100, downUntil: 0, dps: 10 },
  { id: 'wren', name: 'Wren Skyarrow', sprite: 'ally-wren', weapon: 'Windrune Longbow', hp: 80, maxHp: 80, downUntil: 0, dps: 10 },
];
const GROUP = {
  enemies: [0, 1, 2].map((slot) => ({ slot, sprite: `minion-cloud-${slot + 1}`, kind: 'minion', name: ['Mist Wisp', 'Cloud Ram', 'Fog Lurker'][slot], hp: 80, maxHp: 100, focused: slot === 0, alive: true })),
  allies: ALLIES, pet: { id: 'emberfox', name: 'Emberfox', sprite: 'pet-emberfox-1', tier: 2, level: 4, buff: '' },
};

/** Painted extents of frame 0 of the shipped file (alpha > 24), as fractions of the frame. */
const cache = new Map<string, { t: number; b: number; l: number; r: number }>();
async function painted(page: Page, u: Unit): Promise<{ t: number; b: number; l: number; r: number }> {
  const key = `${u.src}|${u.fw}|${u.fh}`, hit = cache.get(key);
  if (hit) return hit;
  const v = await page.evaluate(async ({ src, fw, fh }) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = fw; c.height = fh;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0, fw, fh, 0, 0, fw, fh);
    const d = g.getImageData(0, 0, fw, fh).data;
    let t = fh, b = 0, l = fw, r = 0;
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) if (d[(y * fw + x) * 4 + 3] > 24) { if (y < t) t = y; if (y + 1 > b) b = y + 1; if (x < l) l = x; if (x + 1 > r) r = x + 1; }
    return { t: t / fh, b: b / fh, l: l / fw, r: r / fw };
  }, { src: u.src, fw: u.fw, fh: u.fh });
  cache.set(key, v);
  return v;
}
const state = (p: Page): Promise<St> => p.evaluate(() => (window as unknown as { __skyFx: { state(): St } }).__skyFx.state());

/** Checks one screen: sizes by height, GR1, nothing outside the canvas. Returns the measured sizes for the report. */
async function check(page: Page, label: string): Promise<{ crew: number; enemy: number; k: number }> {
  // the whole wave is drawn in its art and has stopped sliding: a group's foes slide in one after another (~0.5 s each, then the columns
  // re-flow as each joins), so a fixed wait measured the last foe mid-slide, past the right edge and under GUARD
  let last: number[] = [];
  await expect.poll(async () => {
    const s = await state(page), foes = s.units.filter((u) => u.kind === 'enemy'), now = foes.map((u) => u.x);
    // still = no foe moved 2 px since the last sample (the columns ease the last pixel in slowly)
    const ok = s.units.length > 1 && s.units.every((u) => u.key.startsWith('art:')) && foes.length >= Math.max(1, s.layout.n) && now.length === last.length && now.every((x, i) => Math.abs(x - last[i]) <= 2);
    last = now;
    return ok;
  }, { message: `${label}: the wave's art stands still on screen`, timeout: 20_000, intervals: [250] }).toBe(true);
  const s = await state(page), H = s.layout.H, W = s.layout.W;
  let crew = 0, enemy = 0;
  for (const u of s.units) {
    const p = await painted(page, u), dw = u.box.x1 - u.box.x0;
    const top = u.box.y0 + p.t * u.dh, bottom = u.box.y0 + p.b * u.dh, left = u.box.x0 + p.l * dw, right = u.box.x0 + p.r * dw, h = bottom - top;
    expect.soft(Math.abs(bottom - s.layout.ground), `${label}: GR1 ${u.kind} ${u.id} feet ${bottom.toFixed(1)} vs ground ${s.layout.ground.toFixed(1)}`).toBeLessThanOrEqual(TOL);
    expect.soft(left >= -2 && right <= W + 2 && top >= -2, `${label}: ${u.kind} ${u.id} painted box inside the canvas (${left.toFixed(0)}..${right.toFixed(0)}, top ${top.toFixed(0)}, W ${W})`).toBe(true);
    if (u.kind === 'crew' && u.id.startsWith('climber')) crew = h;
    if (u.kind === 'enemy') enemy = Math.max(enemy, h);
  }
  expect.soft(crew / H, `${label}: the Climber is ${(100 * crew / H).toFixed(1)}% of the battle height (${crew.toFixed(0)} / ${H} px)`).toBeGreaterThanOrEqual(0.22);
  // order 81: enemy >= 24% where the stage has the height. A phone's group stands under the callout lane (QA D01/D26, d19945d: tags,
  // bars and numbers start below it), so its minions get ~95 px of room: >= 15% there
  const floor = W < 800 ? 0.15 : 0.24;
  expect.soft(enemy / H, `${label}: the enemy is ${(100 * enemy / H).toFixed(1)}% of the battle height (${enemy.toFixed(0)} / ${H} px)`).toBeGreaterThanOrEqual(floor);
  return { crew: crew / H, enemy: enemy / H, k: s.layout.k };
}
/** `gfx`: a fixed preset (a &gfx= preset replaces the app settings). The desktop pass runs 'battery': the composition checked here is
 *  in CSS px and the same under every preset, while 'high' (bloom, lighting, grading, 60 fps) on software WebGL under heavy.mjs's CPU cap
 *  measured 1.5-4 s per page.evaluate and 9-18 s per 1920x1080 screenshot, so the three sizes ran past the test's budget. */
async function boot(page: Page, floor = 12, gfx: 'high' | 'battery' = 'high'): Promise<void> {
  await page.goto(`/?test=1&paused=1&rscale=1&gfx=${gfx}`);
  await page.waitForFunction(() => window.__sky !== undefined && (window as unknown as { __skyFx?: unknown }).__skyFx !== undefined);
  // composition, not motion: Reduce motion stands each foe in its column at once (the slide-in + re-flow ran for many seconds on a
  // CPU-capped run, so a fixed wait or a short poll measured a foe mid-slide past the right edge, under GUARD)
  await page.evaluate(() => (window as unknown as { __skyFx: { set(s: object): void } }).__skyFx.set({ reduceMotion: true }));
  await page.evaluate((f) => window.__sky!.setFloor(f), floor);
}
async function both(page: Page, info: TestInfo, dir: string): Promise<string[]> {
  const out: string[] = [];
  const a = await check(page, `${dir} v0.2 view`);
  out.push(`${dir} v0.2: climber ${(a.crew * 100).toFixed(1)}%, enemy ${(a.enemy * 100).toFixed(1)}%, k ${a.k.toFixed(2)}`);
  await page.screenshot({ path: artifact(info, 'battle-desktop', dir, 'v02-view.png') });
  await page.evaluate((v) => (window as unknown as { __skyBattle: { setView(v: unknown): void } }).__skyBattle.setView(v), GROUP);
  const b = await check(page, `${dir} v0.3 group`);
  out.push(`${dir} v0.3: climber ${(b.crew * 100).toFixed(1)}%, enemy ${(b.enemy * 100).toFixed(1)}%, k ${b.k.toFixed(2)}`);
  // mid-fight: a telegraph, ally swings, a tap
  await page.evaluate(() => (window as unknown as { __skyBattle: { inject(e: unknown[]): void } }).__skyBattle.inject([
    { t: 'enemyTelegraph', kind: 'volley', from: 1, ms: 900, targets: 'all' }, { t: 'allyAttack', ally: 'wren', dmg: 120, target: 2 }, { t: 'allyAttack', ally: 'brann', dmg: 300, target: 0 }, { t: 'hit', src: 'tap', amount: 999, crit: true }]));
  await pace(450);
  await page.screenshot({ path: artifact(info, 'battle-desktop', dir, 'v03-midfight.png') });
  return out;
}

test('phones: units sized by the battle height, grounded, inside the canvas @battle @desktop', async ({ page }, info) => {
  await boot(page);
  const r = await both(page, info, info.project.name);
  console.log(r.join('\n'));
});

test('desktop Chromium 1366x768, 1920x1080, 2560x1440: big units in a centred stage @battle @desktop', async ({}, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one desktop pass (it launches its own Chromium)');
  test.setTimeout(180_000); // three full boots (each waits up to 20 s for art, twice), one test's budget each
  const b = await chromium.launch();
  const lines: string[] = [];
  try {
    for (const [w, h] of [[1366, 768], [1920, 1080], [2560, 1440]] as const) {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, baseURL: info.project.use.baseURL });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await boot(page, 12, 'battery');
      lines.push(...(await both(page, info, `chrome-${w}x${h}`)));
      expect(errors, `chrome ${w}x${h}: no page errors`).toEqual([]);
      await ctx.close();
    }
  } finally { await b.close(); }
  console.log(lines.join('\n'));
});
