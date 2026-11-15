/**
 * v0.3 battle (INT-BATTLE, 2026-11-14): enemy groups, allies + pet, boss presentation, telegraphs per foe. Driven through the test
 * hook window.__skyBattle (battle/index.ts): a view patch lays the INT-CONTRACT fields (enemies, allies, pet, boss, sky) over the
 * app's view and inject() feeds events exactly as the app does, so these specs never wait on core balance.
 * GR1 here = the painted feet (lowest alpha > 24 row of the SHIPPED file's frame 0) of every unit within 3 CSS px of the ground line.
 * Screenshots: artifacts/battle-v03/<project>/ (and artifacts/battle-v03/desktop-1440/ from the 402 project).
 */
import type { Browser, Page, TestInfo } from '@playwright/test';
import { artifact, expect, pace, test, waitForHook } from './fixture';
import { ALLY_IDS } from '../../src/core/allies-data';
import './battle-shots'; // the choreography review shots run with this file (Chromium, iphone-402 project only)
import { PET_IDS } from '../../src/core/pets-data';

type Box = { x0: number; y0: number; x1: number; y1: number };
type Unit = { kind: string; id: string; key: string; src: string; fw: number; fh: number; x: number; y: number; oy: number; dh: number; rot: number; bottom: number; box: Box; slot?: number };
type FoeL = { slot: number; sprite: string; art: string; kind: string; alive: boolean; focused: boolean; back: boolean; hx: number; box: Box; bar: Box };
type Layout = { H: number; W: number; hudTop: number; clear: number; ground: number; group: boolean; n: number; party: boolean; enemy: Box; foes: FoeL[]; combatants: { kind: string; id: string; box: Box }[] };
type St = { layout: Layout; units: Unit[]; telegraph: { kind: string; slot: number } | null; atk: string | null; intro: boolean; introSkipped: number; parries: number; enraged: boolean; armour: number; updateCost: { p95: number; n: number }; dn: number[]; tags: (Box & { text: string })[]; seen: Record<string, number>; shots: { tx: number; ty: number }[] };
const TOL = 3;

test.describe.configure({ timeout: 180_000 });

const minion = (slot: number, n: number, name: string, focused = false) => ({ slot, sprite: `minion-meadow-${n}`, kind: 'minion', name, hp: 70 + slot * 5, maxHp: 100, focused, alive: true });
const ALLIES = [
  { id: 'brann', name: 'Brann Ropewright', sprite: 'ally-brann', weapon: 'Grapnel Anchor', hp: 100, maxHp: 100, downUntil: 0, dps: 10 },
  { id: 'wren', name: 'Wren Skyarrow', sprite: 'ally-wren', weapon: 'Windrune Longbow', hp: 80, maxHp: 80, downUntil: 0, dps: 10 },
];
const PET = { id: 'emberfox', name: 'Emberfox', sprite: 'pet-emberfox-1', tier: 2, level: 6, buff: '+5% crit' };
const GROUP3 = { enemies: [minion(0, 1, 'Bramble Imp', true), minion(1, 2, 'Moss Grub'), minion(2, 3, 'Thorn Sprite')], allies: ALLIES, pet: PET };
const GROUP4 = { enemies: [minion(0, 1, 'Bramble Imp', true), minion(1, 2, 'Moss Grub'), { ...minion(2, 3, 'Gilded Thornback'), sprite: 'elite-meadow', kind: 'elite' }, minion(3, 4, 'Thorn Sprite')], allies: ALLIES, pet: PET };
const KEEPER = { enemies: [{ slot: 0, sprite: 'guardian-02', kind: 'keeper', name: 'Dawnspire Keeper', hp: 900, maxHp: 1000, focused: true, alive: true }], allies: ALLIES, pet: PET,
  boss: { name: 'Dawnspire Keeper', title: 'Herald of the First Light', phase: 1, shield: 0, signature: null, affinity: 'sunborn' } };

async function boot(page: Page, q = ''): Promise<void> {
  await page.goto(`/?test=1&paused=1&rscale=2&gfx=high${q}`);
  await waitForHook(page);
  await page.waitForFunction(() => (window as unknown as { __skyBattle?: unknown }).__skyBattle !== undefined);
}
const setView = (p: Page, v: unknown) => p.evaluate((x) => (window as unknown as { __skyBattle: { setView(v: unknown): void } }).__skyBattle.setView(x), v);
const inject = (p: Page, e: unknown[]) => p.evaluate((x) => (window as unknown as { __skyBattle: { inject(e: unknown[]): void } }).__skyBattle.inject(x), e);
const st = (p: Page): Promise<St> => p.evaluate(() => (window as unknown as { __skyBattle: { state(): unknown } }).__skyBattle.state() as St);

/** The lowest opaque row (alpha > 24) of frame 0 of the shipped file, as a 0..1 fraction of the frame height. */
const alphaCache = new Map<string, number>();
async function alphaBottom(page: Page, u: Unit): Promise<number> {
  const k = `${u.src}|${u.fw}|${u.fh}`, hit = alphaCache.get(k);
  if (hit !== undefined) return hit;
  const v = await page.evaluate(async ({ src, fw, fh }) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = fw; c.height = fh;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0, fw, fh, 0, 0, fw, fh);
    const d = g.getImageData(0, 0, fw, fh).data;
    for (let y = fh - 1; y >= 0; y--) for (let x = 0; x < fw; x++) if (d[(y * fw + x) * 4 + 3] > 24) return (y + 1) / fh;
    return 0;
  }, { src: u.src, fw: u.fw, fh: u.fh });
  alphaCache.set(k, v);
  return v;
}
const feet = async (page: Page, u: Unit) => u.y + ((await alphaBottom(page, u)) - u.oy) * u.dh;

/** Every unit shows its art (a procedural fallback has no file to measure), the wanted counts are on screen, and GR1 holds for each. */
async function grounded(page: Page, label: string, want: { enemy: number; ally?: number; pet?: number }): Promise<St> {
  await expect.poll(async () => { const s = await st(page); return s.units.every((u) => u.key.startsWith('art:')) && s.units.filter((u) => u.kind === 'enemy').length === want.enemy; },
    { message: `${label}: ${want.enemy} foes on screen with art`, timeout: 20_000 }).toBe(true);
  const s = await st(page);
  if (want.ally !== undefined) expect(s.units.filter((u) => u.kind === 'ally').length, `${label}: allies on screen`).toBe(want.ally);
  if (want.pet !== undefined) expect(s.units.filter((u) => u.kind === 'pet').length, `${label}: the pet on screen`).toBe(want.pet);
  for (const u of s.units) {
    const f = await feet(page, u);
    expect.soft(Math.abs(f - s.layout.ground), `${label}: ${u.kind} ${u.id} (${u.key}) feet ${f.toFixed(1)} vs ground ${s.layout.ground.toFixed(1)}`).toBeLessThanOrEqual(TOL);
  }
  return s;
}
/** Samples the scene every animation frame for `ms`, running timed actions on the way: [ms after start, 'inject' | 'tap', payload]. */
type Frame = { ts: number; units: Unit[]; ground: number; telegraph: St['telegraph']; atk: string | null; dn: number[]; shots: { tx: number; ty: number }[] };
async function record(page: Page, ms: number, steps: [number, 'inject', unknown[]][]): Promise<Frame[]> {
  return page.evaluate(async ({ ms, steps }) => {
    const B = (window as unknown as { __skyBattle: { inject(e: unknown[]): void; state(): St } }).__skyBattle;
    const out: Frame[] = [];
    const t0 = performance.now();
    let i = 0;
    await new Promise<void>((done) => {
      const f = () => {
        const now = performance.now();
        while (i < steps.length && now - t0 >= steps[i][0]) B.inject(steps[i++][2]);
        const s = B.state();
        out.push({ ts: now - t0, units: s.units, ground: s.layout.ground, telegraph: s.telegraph, atk: s.atk, dn: s.dn, shots: s.shots });
        if (now - t0 < ms) requestAnimationFrame(f); else done();
      };
      requestAnimationFrame(f);
    });
    return out;
  }, { ms, steps });
}
async function feetAlways(page: Page, frames: Frame[], label: string): Promise<void> {
  let worst = 0, at = '';
  for (const fr of frames) for (const u of fr.units) {
    if (!u.key.startsWith('art:')) continue;
    const d = Math.abs((await feet(page, u)) - fr.ground);
    if (d > worst) { worst = d; at = `${u.kind} ${u.id} at ${fr.ts.toFixed(0)} ms`; }
  }
  expect.soft(worst, `${label}: GR1 over ${frames.length} frames (worst ${at})`).toBeLessThanOrEqual(TOL);
}
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: artifact(info, 'battle-v03', info.project.name, `${name}.png`) });

test('a group of 3 stands on the ground (GR1, GR2), each with a bar (no name tag on a plain minion, order 103), clear of the HUD @battle', async ({ page }, info) => {
  await boot(page);
  await setView(page, GROUP3);
  const s = await grounded(page, 'group of 3', { enemy: 3, ally: 2, pet: 1 });
  const L = s.layout;
  expect(L.group && L.n === 3 && L.party, 'the scene is in the v0.3 group + party look').toBe(true);
  // spaced in the right side, front first, each bar above its head and below the HUD, never into the HUD
  const xs = L.foes.map((f) => f.hx);
  expect(xs.every((x, i) => i === 0 || x > xs[i - 1]), `foes left to right by slot ${xs.join(',')}`).toBe(true);
  expect(Math.min(...L.foes.map((f) => f.box.x0)), 'the group stays right of the Climber').toBeGreaterThan(L.W * 0.4);
  for (const f of L.foes) {
    expect.soft(f.bar.y0, `slot ${f.slot}: bar below the HUD`).toBeGreaterThanOrEqual(L.clear - 1);
    expect.soft(f.bar.y1, `slot ${f.slot}: bar above its head`).toBeLessThanOrEqual(f.box.y0 + (f.box.y1 - f.box.y0) * 0.25);
    expect.soft((f.box.x0 + f.box.x1) / 2 + 0.46 * (f.box.x1 - f.box.x0), `slot ${f.slot}: painted right edge on screen (the widest art fills 92% of its box)`).toBeLessThanOrEqual(L.W + 2);
  }
  expect(L.foes.some((f) => f.back), 'from 3 foes the middle one stands a row back (staggered depth)').toBe(true);
  // name tags: Hunter order 103 ("stop the text overlapping"): plain minions share one name and carry no tag; elites and bosses do
  await expect.poll(async () => (await st(page)).tags.length, { message: 'no name tags on three plain minions (order 103)' }).toBe(0);
  for (const t of (await st(page)).tags) expect.soft(t.y0, `tag "${t.text}" below the HUD`).toBeGreaterThanOrEqual(L.clear - 2);
  // GR2: idle, no unit moves vertically by more than 1 px over 2 s
  const ys = new Map<string, number[]>();
  for (let i = 0; i < 10; i++) { (await st(page)).units.forEach((u) => { const k = `${u.kind}-${u.id}-${u.slot ?? ''}`; ys.set(k, [...(ys.get(k) ?? []), u.y]); }); await pace(200); }
  for (const [k, v] of ys) expect.soft(Math.max(...v) - Math.min(...v), `GR2 ${k}`).toBeLessThanOrEqual(1);
  // the test hook exposes every combatant's screen box (vqa reads them)
  expect(L.combatants.filter((c) => c.kind === 'enemy').length, 'combatant boxes: 3 foes').toBe(3);
  expect(L.combatants.some((c) => c.kind === 'pet') && L.combatants.filter((c) => c.kind === 'ally').length === 2, 'combatant boxes: allies and the pet').toBe(true);
  await shot(page, info, 'group-3');
  // four with an elite: still grounded, the elite's tag carries ELITE
  await setView(page, GROUP4);
  await inject(page, [{ t: 'waveSpawn', wave: 2, slots: [0, 1, 2, 3] }]);
  await grounded(page, 'group of 4', { enemy: 4 });
  await expect.poll(async () => (await st(page)).tags.some((t) => /ELITE/.test(t.text)), { message: 'the elite is labelled ELITE' }).toBe(true);
  await pace(700); // the wave slides in from the right
  await shot(page, info, 'group-4-elite');
});

test('tapping a foe of a group calls onEnemyTap(slot) through the real tap area; the focus outline follows the view @battle', async ({ page }) => {
  await boot(page);
  await setView(page, GROUP3);
  await grounded(page, 'group', { enemy: 3 });
  await pace(500);
  const L = (await st(page)).layout, f2 = L.foes[2];
  const r = await page.getByTestId('battle').boundingBox();
  expect(r, 'the battle element').not.toBeNull();
  const x = r!.x + (f2.box.x0 + f2.box.x1) / 2, y = r!.y + f2.box.y0 + (f2.box.y1 - f2.box.y0) * 0.6;
  await page.touchscreen.tap(x, y);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __skyBattle: { focusTaps(): number[] } }).__skyBattle.focusTaps()), { message: 'onEnemyTap(2)' }).toContain(2);
  // the app answers with engine.focus -> the view says slot 2 is focused: the outline moves there
  await setView(page, { enemies: GROUP3.enemies.map((e) => ({ ...e, focused: e.slot === 2 })) });
  await inject(page, [{ t: 'focus', slot: 2 }]);
  await expect.poll(async () => (await st(page)).layout.foes.find((f) => f.focused)?.slot, { message: 'focused slot' }).toBe(2);
  // a tap on empty sky asks for no focus change
  const before = (await page.evaluate(() => (window as unknown as { __skyBattle: { focusTaps(): number[] } }).__skyBattle.focusTaps())).length;
  await page.evaluate(() => (window as unknown as { __skyBattle: { tap(x: number, y: number): void } }).__skyBattle.tap(20, 30));
  expect((await page.evaluate(() => (window as unknown as { __skyBattle: { focusTaps(): number[] } }).__skyBattle.focusTaps())).length, 'no focus tap off the foes').toBe(before);
});

test('a boss intro plays (<= 1.5 s) and a tap skips it; signature caption, shield counter and the enrage aura play @battle', async ({ page }, info) => {
  await boot(page);
  await setView(page, KEEPER);
  await grounded(page, 'keeper', { enemy: 1 });
  const L = (await st(page)).layout;
  const tall = (L.ground - L.foes[0].box.y0 - (L.foes[0].box.y1 - L.foes[0].box.y0) * 0.04) / L.H;
  console.log(`${info.project.name}: the Keeper stands ${(tall * 100).toFixed(1)}% of the battle height`);
  expect.soft(tall, 'the Keeper stands tall (60-70% where the width allows; phones are width-bound)').toBeGreaterThanOrEqual(0.38);
  expect.soft(L.foes[0].box.y0, 'the Keeper never rises into the HUD').toBeGreaterThanOrEqual(L.hudTop - 2);
  // ONE label: the Keeper's own tag (BOSS + name); the v0.2 DOM Guardian plate stays hidden in the v0.3 view
  await expect.poll(async () => (await st(page)).tags.map((t) => t.text), { message: 'one BOSS tag' }).toEqual(['BOSSDawnspire Keeper']);
  await expect(page.getByTestId('guardian-plate')).toBeHidden();
  // the intro: it plays, a screenshot mid-way, then a tap skips it
  await inject(page, [{ t: 'bossIntro', slot: 0, name: 'Dawnspire Keeper', title: 'Herald of the First Light', teaser: 'Signature: Noonfall' }]);
  await expect.poll(async () => (await st(page)).intro, { message: 'intro up' }).toBe(true);
  await expect(page.locator('.bvx-intro.on')).toBeVisible();
  await pace(450);
  await shot(page, info, 'boss-intro');
  // the skip, timed apart from the slow screenshot: a fresh intro and a tap in the same task
  const skipped = await page.evaluate(() => {
    const b = (window as unknown as { __skyBattle: { inject(e: unknown[]): void; tap(x: number, y: number): void; state(): { intro: boolean; introSkipped: number } } }).__skyBattle;
    b.inject([{ t: 'bossIntro', slot: 0, name: 'Dawnspire Keeper', title: 'Herald of the First Light', teaser: 'Signature: Noonfall' }]);
    return new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(() => { const before = b.state().introSkipped; b.tap(200, 200); done(b.state().introSkipped - before); })));
  });
  expect(skipped, 'a tap during the intro skips it').toBe(1);
  await expect.poll(async () => (await st(page)).intro, { message: 'the intro is gone after the skip' }).toBe(false);
  await expect(page.locator('.bvx-intro.on')).toHaveCount(0);
  // a repeat meeting runs 0.6 s and ends by itself well inside 1.5 s
  const t0 = Date.now();
  await inject(page, [{ t: 'bossIntro', slot: 0, name: 'Dawnspire Keeper', title: 'Herald of the First Light', teaser: 'Signature: Noonfall' }]);
  await expect.poll(async () => (await st(page)).intro, { message: 'repeat intro ends', timeout: 3000, intervals: [50] }).toBe(false);
  expect(Date.now() - t0, 'intro length').toBeLessThanOrEqual(1500 + 400);
  await expect(page.locator('.bvx-intro.on')).toHaveCount(0);
  await expect.poll(() => page.locator('.bvx-intro').evaluate((e) => getComputedStyle(e).visibility), { message: 'the finished intro leaves the layout' }).toBe('hidden');
  // a signature move: its caption banner and its VFX land on the telegraph; then the shield and the enrage aura
  await inject(page, [
    { t: 'bossMove', move: 'noonfall', name: 'Noonfall', vfx: 'meteor', palette: '#ffb347,#ff6b3d,#fff6d0', signature: true },
    { t: 'enemyTelegraph', kind: 'slam', from: 0, ms: 900, targets: 'all', guard: 'normal' },
  ]);
  await expect(page.locator('.bvx-cap')).toContainText('Noonfall');
  await pace(350);
  await shot(page, info, 'boss-signature');
  await inject(page, [{ t: 'shield', armour: 12, broken: false }, { t: 'bossPhase', phase: 3 }]);
  await expect.poll(async () => { const s = await st(page); return [s.armour, s.enraged]; }, { message: 'shield up, enraged' }).toEqual([12, true]);
  await expect(page.locator('.bvx-ctr')).toContainText('12');
  await pace(600);
  await shot(page, info, 'boss-enrage-shield');
  await inject(page, [{ t: 'shield', armour: 0, broken: true }, { t: 'guardResult', result: 'perfect' }]);
  await expect.poll(async () => { const s = await st(page); return [s.armour, s.parries]; }, { message: 'shield broken, the parry counted' }).toEqual([0, 1]);
  // the CLEAR card
  await inject(page, [{ t: 'encounterClear', label: 'BOSS' }]);
  await expect(page.locator('.bvx-clear')).toContainText('CLEARED');
});

const KINDS: [string, string[] | 'all'][] = [['strike', ['climber']], ['volley', ['climber', 'wren']], ['slam', 'all'], ['venom', ['climber', 'brann']], ['stun', ['wren']], ['charge', ['climber']]];
test('every telegraph kind plays from the striking foe, the disc fills under its targets and GR1 holds throughout @battle', async ({ page }, info) => {
  await boot(page);
  await setView(page, GROUP3);
  await grounded(page, 'before the attacks', { enemy: 3, ally: 2 });
  for (const [n, [kind, targets]] of KINDS.entries()) {
    const from = n % 3;
    const fr = await record(page, 2400, [[0, 'inject', [{ t: 'enemyTelegraph', kind, from, ms: 800, targets }]], [900, 'inject', [{ t: 'enemyStrike', dmg: 20, hp: 80, maxHp: 100, from, kind, targets, blocked: 'none' }]]]);
    const tg = fr.filter((f) => f.telegraph?.kind === kind);
    expect.soft(tg.length, `${kind}: the wind-up shows`).toBeGreaterThanOrEqual(3);
    expect.soft(tg.every((f) => f.telegraph?.slot === from), `${kind}: from slot ${from}`).toBe(true);
    expect.soft(fr.some((f) => f.atk === kind), `${kind}: the attack plays`).toBe(true);
    await feetAlways(page, fr, kind);
    if (n === 2) await shot(page, info, 'telegraph-slam');
  }
  // the boss-vfx ground disc fills (its pooled images are live during a wind-up)
  await inject(page, [{ t: 'enemyTelegraph', kind: 'strike', from: 1, ms: 1200, targets: ['climber', 'brann'] }]);
  await expect.poll(() => page.evaluate(() => ((window as unknown as { __skyFx: { state(): { vfxLive: number } } }).__skyFx.state().vfxLive)), { message: 'telegraph discs live' }).toBeGreaterThan(0);
  await pace(600);
  await shot(page, info, 'telegraph-disc');
});

test('allies + pet: each ally swings at its own target, the pet attacks, a KO kneels and rises, the scene stays under 2 ms @battle', async ({ page }, info) => {
  await boot(page);
  await setView(page, GROUP4);
  await grounded(page, 'party', { enemy: 4, ally: 2, pet: 1 });
  const L = (await st(page)).layout;
  const fr = await record(page, 1400, [
    [0, 'inject', [{ t: 'allyAttack', ally: 'wren', dmg: 1234, target: 3 }, { t: 'allyAttack', ally: 'brann', dmg: 980, target: 0 }]],
    [200, 'inject', [{ t: 'petAttack', dmg: 400 }]],
  ]);
  const f3 = L.foes[3].box, f0 = L.foes[0].box;
  // Wren's arrow flies at slot 3 (the far-right foe), never at the front one
  const arrows = fr.flatMap((f) => f.shots).filter((q) => q.tx > f0.x1 + 4);
  expect.soft(arrows.some((q) => q.tx >= f3.x0 - 40 && q.tx <= f3.x1 + 40), `a shot lands on slot 3 (${JSON.stringify(f3)})`).toBe(true);
  const bx = fr.map((f) => f.units.find((u) => u.kind === 'ally' && u.id === 'brann')?.x ?? 0);
  expect.soft(Math.max(...bx) - bx[0], 'Brann (melee) dashes along the ground at his target').toBeGreaterThan(8);
  await feetAlways(page, fr, 'ally + pet attacks');
  // a KO: Wren kneels, then rises
  const ko = await record(page, 700, [[0, 'inject', [{ t: 'unitDown', unit: 'wren' }]]]);
  await expect.poll(async () => (await st(page)).dn[2], { message: 'Wren kneels' }).toBeGreaterThan(0.9);
  await feetAlways(page, ko, 'KO');
  await shot(page, info, 'allies-pet-ko');
  await inject(page, [{ t: 'unitUp', unit: 'wren' }]);
  await expect.poll(async () => (await st(page)).dn[2], { message: 'Wren is back up' }).toBeLessThan(0.05);
  // perf: a busy group fight (4 foes, strikes, swings) stays under the 2 ms p95 budget
  await record(page, 2500, [[0, 'inject', [{ t: 'enemyTelegraph', kind: 'volley', from: 2, ms: 600, targets: 'all' }]], [700, 'inject', [{ t: 'enemyStrike', dmg: 10, hp: 80, maxHp: 100, from: 2, kind: 'volley', targets: 'all', blocked: 'none' }, { t: 'allyAttack', ally: 'brann', dmg: 5, target: 1 }, { t: 'allyAttack', ally: 'wren', dmg: 5, target: 2 }, { t: 'petAttack', dmg: 4 }]], [1300, 'inject', [{ t: 'hit', src: 'tap', amount: 10, crit: true }]]]);
  const c = (await st(page)).updateCost;
  expect(c.n, 'frames measured').toBeGreaterThan(60);
  expect(c.p95, `scene JS p95 ${c.p95.toFixed(2)} ms`).toBeLessThanOrEqual(2);
  await shot(page, info, 'allies-pet-fight');
});

test('QA N9: no bright ADD overlay covers the lead foe through ally swings, specials, pet claws and taps (white-blob gauge) @battle', async ({ page }, info) => {
  await boot(page);
  await setView(page, GROUP3);
  await grounded(page, 'N9 party', { enemy: 3, ally: 2, pet: 1 });
  const res: { p: number; by: string }[] = await page.evaluate(async () => {
    type B = { inject(e: unknown[]): void; tap(x: number, y: number): void; overLead(): { peak: number; peakBy: string; box: { x0: number; y0: number; x1: number; y1: number } } };
    const b = (window as unknown as { __skyBattle: B }).__skyBattle, out: { p: number; by: string }[] = [], t0 = performance.now();
    let n = 0;
    await new Promise<void>((done) => {
      const f = () => {
        const t = performance.now() - t0;
        if (t > n * 120) { // a swing storm: Brann (melee, every 4th a special), Wren, the pet's claws and taps on the lead foe
          n++;
          b.inject([{ t: 'allyAttack', ally: 'brann', dmg: 50, target: 0 }, ...(n % 2 ? [{ t: 'allyAttack', ally: 'wren', dmg: 40, target: 0 }] : []), ...(n % 3 ? [] : [{ t: 'petAttack', dmg: 30 }])]);
          const bx = b.overLead().box; b.tap((bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2);
        }
        const o = b.overLead(); out.push({ p: o.peak, by: o.peakBy });
        if (t < 3000) requestAnimationFrame(f); else done();
      };
      requestAnimationFrame(f);
    });
    return out;
  });
  const peaks = res.map((r) => r.p), sorted = [...peaks].sort((a, b) => a - b), p90 = sorted[Math.floor(sorted.length * 0.9)];
  const worst = res.filter((r) => r.p >= p90).map((r) => r.by);
  expect(peaks.length, 'frames sampled').toBeGreaterThan(30);
  // the old near-white 300 px slash read ~0.17 on its own; a kill flash may spike for a few frames
  expect(p90, `p90 white peak over the lead foe (max ${sorted[sorted.length - 1]}; by ${[...new Set(worst)].slice(0, 4).join(', ')})`).toBeLessThanOrEqual(0.12);
  await shot(page, info, 'n9-swing-storm');
});

test('screens: a group fight, a boss fight and allies + pet at 1440x900 (desktop) @battle', async ({ browser }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one desktop pass is enough');
  const shotsDir = (n: string) => artifact(info, 'battle-v03', 'desktop-1440', `${n}.png`);
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1440, height: 900 }, baseURL: info.project.use.baseURL });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await setView(page, GROUP4);
  await grounded(page, 'desktop group', { enemy: 4, ally: 2, pet: 1 });
  await pace(600);
  await page.screenshot({ path: shotsDir('group-4') });
  await setView(page, KEEPER);
  await grounded(page, 'desktop keeper', { enemy: 1 });
  await inject(page, [{ t: 'bossMove', move: 'noonfall', name: 'Noonfall', vfx: 'meteor', palette: '#ffb347,#ff6b3d,#fff6d0', signature: true }, { t: 'enemyTelegraph', kind: 'slam', from: 0, ms: 900, targets: 'all' }, { t: 'bossPhase', phase: 3 }]);
  await pace(400);
  await page.screenshot({ path: shotsDir('boss') });
  expect(errors, 'no page errors on desktop').toEqual([]);
  await ctx.close();
});

test('never a blank: every ally and every pet id resolves to a drawable texture (art, its crew alias, or the painted fallback) @battle', async ({ page }) => {
  test.skip(info0(test.info().project.name), 'one size is enough');
  await boot(page);
  const bad: string[] = [];
  for (let i = 0; i < ALLY_IDS.length; i += 2) {
    const pair = [ALLY_IDS[i], ALLY_IDS[(i + 1) % ALLY_IDS.length]].map((id) => ({ id, name: id, sprite: `ally-${id}`, weapon: '', hp: 1, maxHp: 1, downUntil: 0, dps: 1 }));
    const pet = PET_IDS[(i / 2) % PET_IDS.length];
    await setView(page, { ...GROUP3, allies: pair, pet: { id: pet, name: pet, sprite: `pet-${pet}-1`, tier: 2, level: 10, buff: '' } });
    await expect.poll(async () => (await st(page)).units.filter((u) => u.kind === 'ally').map((u) => u.id).sort().join(','), { message: `allies ${pair.map((a) => a.id)} on screen` }).toBe(pair.map((a) => a.id).sort().join(','));
    await pace(300);
    for (const u of (await st(page)).units as (Unit & { texW: number })[]) if ((u.kind === 'ally' || u.kind === 'pet') && (u.texW <= 1 || /^__/.test(u.key))) bad.push(`${u.kind} ${u.id}: ${u.key} (${u.texW} px)`);
  }
  for (const pet of PET_IDS) {
    await setView(page, { pet: { id: pet, name: pet, sprite: `pet-${pet}-2`, tier: 3, level: 25, buff: '' } });
    await pace(150);
    const u = ((await st(page)).units as (Unit & { texW: number })[]).find((x) => x.kind === 'pet');
    if (!u || u.texW <= 1 || /^__/.test(u.key)) bad.push(`pet ${pet}: ${u ? `${u.key} (${u.texW} px)` : 'not on screen'}`);
  }
  expect(bad, 'blank allies / pets').toEqual([]);
});
const info0 = (name: string) => name !== 'iphone-402';
