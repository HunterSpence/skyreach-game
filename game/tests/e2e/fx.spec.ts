/**
 * FX slice (graphics spec, upgrades 1-7): one screenshot per sky band at Auto and at High (artifacts/fx/<band>[-high].png, for
 * review), a Guardian layout check, a Battery Saver mount, and live setting changes. Any console or page error fails (fixture).
 * Boots /?test=1&rscale=2&gfx=<preset>: rscale pins the backing scale (Windows WebKit stops presenting after a resize);
 * gfx is the battle's test-only settings source (window.__skyFx), used until the UI slice's store is merged.
 */
import type { Page } from '@playwright/test';
import { expect, pace, S, test, TID, waitForHook } from './fixture';

/** Each band at its first floors and at a high in-band floor (where the art layers used to wrap and show a seam). */
const BANDS: [string, number, number][] = [['meadow', 3, 9], ['cloud', 12, 19], ['storm', 22, 29], ['aurora', 33, 39], ['orbit', 42, 49], ['star', 52, 59]];
type Fx = Record<string, unknown> & { fpsLimit: number; renderScale: number };
const fx = (p: Page): Promise<Fx> => p.evaluate(() => (window as unknown as { __skyFx: { state(): Fx } }).__skyFx.state());
const setFx = (p: Page, s: Record<string, unknown>) => p.evaluate((x) => (window as unknown as { __skyFx: { set(s: unknown): void } }).__skyFx.set(x), s);

async function boot(page: Page, preset: string): Promise<void> {
  await page.goto(`/?test=1&paused=1&rscale=2&gfx=${preset}`); // paused: taps drive the fight, so each band stays put
  await waitForHook(page);
  await expect.poll(() => S.renderer(page)).toBe('webgl');
}
/** Some taps so hits, crits, floaters and the crew are on screen, then let the band crossfade and weather settle. */
async function action(page: Page, settleMs: number): Promise<void> {
  const box = (await page.getByTestId(TID.tapArea).boundingBox())!;
  for (let i = 0; i < 10; i++) {
    await page.touchscreen.tap(box.x + box.width * (0.45 + 0.04 * (i % 5)), box.y + box.height * 0.45);
    await pace(110);
  }
  await pace(settleMs);
}

/** A full crew on screen: jump high (unlocks), grant gold, hire everyone through the real buy buttons. */
async function hireCrew(page: Page): Promise<void> {
  await S.setFloor(page, 52);
  await S.grant(page, 1e9);
  for (let pass = 0; pass < 2; pass++) for (const u of ['crew1', 'crew2', 'crew3', 'crew4', 'crew5']) {
    const b = page.getByTestId(TID.buy(u as never));
    if ((await b.count()) && (await b.isVisible()) && (await b.isEnabled())) await b.click();
  }
}

test.describe.configure({ timeout: 120_000 });

for (const preset of ['auto', 'high'] as const) {
  test(`every sky band renders its look at ${preset} @fx`, async ({ page }, info) => {
    // Auto also shoots the short and tall phones (composition of the art layers); High at 402x874 only.
    test.skip(preset === 'high' ? info.project.name !== 'iphone-402' : info.project.name === 'safari-402', 'review screenshots');
    const dir = info.project.name === 'iphone-402' ? 'artifacts/fx' : `artifacts/fx/${info.project.name}`;
    await boot(page, preset);
    await hireCrew(page);
    for (const [band, floor, hi] of BANDS) for (const f of preset === 'high' ? [floor] : [floor, hi]) {
      const tag = f === hi ? '-hi' : preset === 'high' ? '-high' : '';
      await S.setFloor(page, f);
      await pace(1600); // crossfade (1.2 s) + weather fade-in
      await action(page, 250);
      await page.getByTestId(TID.battle).screenshot({ path: `${dir}/${band}${tag}.png` });
      const st = await fx(page);
      expect(st.renderScale, 'pinned by rscale').toBe(2);
      expect(st.particles as number, 'particles never exceed the cap').toBeLessThanOrEqual(preset === 'high' ? 300 : 180);
      if (preset === 'high') expect({ bloom: st.bloom, lighting: st.lighting, rim: st.rim }).toEqual({ bloom: true, lighting: true, rim: true });
      else expect({ glow: st.glow, grade: st.grade, bloom: st.bloom, lighting: st.lighting }).toEqual({ glow: 'low', grade: true, bloom: false, lighting: false });
      expect(st.weather as number, `${band} has weather`).toBeGreaterThan(0);
    }
  });
}

test('art background layers never wrap vertically at floors 1-60, and Storm keeps a ledge under the crew @fx', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'the invariant is size-independent (unit-tested over 240-960 px views)');
  await boot(page, 'auto');
  type L = { y: number; h: number; tileY: number; scale: number; texH: number };
  type B = { band: string; set: string; art: boolean; H: number; ledge: boolean; far: L; mid: L };
  const bg = async () => (await fx(page)).bg as unknown as B[];
  for (let f = 1; f <= 60; f++) {
    await S.setFloor(page, f);
    await expect.poll(async () => (await bg()).some((s) => s.art), { message: `art layers loaded at floor ${f}`, timeout: 15_000 }).toBe(true);
    await pace(f % 10 === 0 ? 600 : 120); // band changes: check mid-crossfade too (the incoming stack is rising)
    for (const s of await bg()) {
      if (!s.art) continue;
      const inTex = (l: L) => l.tileY >= 0 && l.tileY + l.h / l.scale <= l.texH + 0.01;
      expect(inTex(s.far) && inTex(s.mid), `floor ${f} ${s.band}: far/mid show only rows inside their texture ${JSON.stringify(s)}`).toBe(true);
      expect(s.far.y <= 0.01 && s.far.y + s.far.h >= s.H - 0.01, `floor ${f} ${s.band}: far covers the view`).toBe(true);
      expect(s.mid.y + s.mid.h >= s.H - 0.01, `floor ${f} ${s.band}: mid reaches the bottom`).toBe(true);
      // the ledge follows the ART set a stack shows (an era / stage background can lay another band's art over a band), not the band
      if (s.set === 'storm') expect(s.ledge, `floor ${f}: Storm's near art is rods only: the stone ledge stays under the crew`).toBe(true);
    }
  }
});

test('the damage total never sits on the enemy HP bar or the HUD, and the enemy stays readable @fx', async ({ page }, info) => {
  test.skip(!['iphone-375', 'iphone-402', 'iphone-440'].includes(info.project.name), 'phone sizes');
  await boot(page, 'auto');
  const box = (await page.getByTestId(TID.tapArea).boundingBox())!;
  type Bx = { x0: number; y0: number; x1: number; y1: number };
  // floors: Storm Sentinel, Cloud Sentinel (was hover art), Cumulus Ram (Guardian), Galecaller (was a hovering Guardian). v0.2: every enemy stands on the ground line.
  const ART: Record<number, [string, string]> = { 22: ['sentinel-storm-1', 'ground'], 12: ['sentinel-cloud-1', 'ground'], 15: ['guardian-03', 'ground'], 25: ['guardian-05', 'ground'] };
  for (const floor of [22, 12, 15, 25]) {
    const [id, stance] = ART[floor];
    await S.setFloor(page, floor);
    await expect.poll(async () => (await S.assets(page)).loaded.includes(id), { message: `${id} art loaded`, timeout: 15_000 }).toBe(true);
    await S.setFloor(page, floor); // respawn with the art
    await pace(700); // spawn pop + crossfade settle
    await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.45);
    await pace(350);
    const r = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="battle"]')!.getBoundingClientRect();
      const t = Array.from(document.querySelectorAll('[data-testid="floater"][data-kind="damage"]')).find((e) => !(e as HTMLElement).hidden);
      const tb = t?.getBoundingClientRect();
      const hud = document.querySelector('[data-testid="floor-label"]')?.closest('.hud-top')?.getBoundingClientRect();
      const rel = (q: DOMRect) => ({ x0: q.left - b.left, y0: q.top - b.top, x1: q.right - b.left, y1: q.bottom - b.top });
      // v0.3 (the core always sends a group): a boss wears its name tag; the v0.2 guardian plate shows only without a group
      const p = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="enemy-tag"]')).find((e) => !e.hidden && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0) ?? null;
      const hudText = Array.from(document.querySelector('[data-testid="floor-label"]')?.closest('.hud-top')?.querySelectorAll('*') ?? [])
        .filter((n) => n.childElementCount === 0 && (n.textContent ?? '').trim() !== '').map((n) => rel(n.getBoundingClientRect()));
      return { total: tb ? rel(tb) : null, hudBottom: hud ? hud.bottom - b.top : 0, plate: p && !p.hidden ? rel(p.getBoundingClientRect()) : null, hudText };
    });
    await page.getByTestId(TID.battle).screenshot({ path: `artifacts/fx/${info.project.name}/layout-${floor}.png` });
    const L = (await fx(page)).layout as unknown as { H: number; stance: string; guardian: boolean; enemy: Bx; bar: Bx };
    const tag = `${info.project.name} floor ${floor} (${L.guardian ? 'Guardian' : 'Sentinel'}, ${L.stance})`;
    expect(r.total, `${tag}: the total is up`).not.toBeNull();
    expect(L.stance, `${tag}: the art's stance`).toBe(stance);
    const t = r.total!, bar = L.bar, en = L.enemy;
    const apart = (a: Bx, b: Bx) => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
    expect.soft(apart(t, bar), `${tag}: total ${JSON.stringify(t)} vs HP bar ${JSON.stringify(bar)}`).toBe(true);
    expect.soft(t.y0, `${tag}: total below the top HUD`).toBeGreaterThanOrEqual(r.hudBottom);
    if (L.guardian) { // the plate covers neither the total, the bar, the enemy's middle nor any HUD text
      expect.soft(r.plate, `${tag}: boss tag up`).not.toBeNull();
      const p = r.plate ?? { x0: -1e4, y0: -1e4, x1: -1e4, y1: -1e4 }, mid = { x0: en.x0 + (en.x1 - en.x0) * 0.25, y0: en.y0 + (en.y1 - en.y0) * 0.25, x1: en.x1 - (en.x1 - en.x0) * 0.25, y1: en.y1 - (en.y1 - en.y0) * 0.25 };
      for (const [name, o] of [['total', t], ['HP bar', bar], ['enemy middle', mid], ...r.hudText.map((h, i) => [`HUD text ${i}`, h] as [string, Bx])] as [string, Bx][])
        expect.soft(apart(p, o), `${tag}: plate ${JSON.stringify(p)} vs ${name} ${JSON.stringify(o)}`).toBe(true);
    }
    // 375x667: as tall as the crew; it was 26-43 px. A phone's minion group stands under the callout lane (QA D01/D26): >= 56 px there
    expect.soft(en.y1 - en.y0, `${tag}: enemy readable (${JSON.stringify(en)})`).toBeGreaterThanOrEqual(L.guardian ? Math.max(56, 0.22 * L.H) : 56);
  }
});

test('Guardian floor: the plate, the total and the banner never overlap; crits stay on screen @fx', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'review screenshots at 402x874 only');
  await boot(page, 'auto');
  await hireCrew(page);
  // Clear floor 14 tick by tick: the altitude banner and the Guardian plate arrive together (the worst case for overlap).
  await S.setFloor(page, 14);
  await pace(1600); // let the sky crossfade from the hiring floor finish, so the review shot shows the Cloud band
  // orders 109/127: the clear then waits on the break card until NEXT FLOOR, and the banner + plate arrive with that floor change
  // a maxed Climber fells a foe per tap, so the waves of floor 14 clear in a bounded handful of taps (idle damage took minutes)
  await S.grant(page, 1e12);
  await page.getByTestId(TID.buyMode('max')).click();
  await page.getByTestId(TID.buy('climber')).click();
  await expect.poll(async () => (await S.state(page)).climberLevel).toBeGreaterThan(50);
  const next = page.getByTestId('floor-next');
  for (let i = 0; i < 300 && (await S.view(page)).floor < 15 && !(await next.isVisible()); i++) {
    await page.getByTestId(TID.tapArea).tap({ timeout: 1500 }).catch(() => undefined);
    await S.step(page, 0.1);
  }
  if ((await S.view(page)).floor < 15) await next.tap();
  await expect.poll(async () => (await S.view(page)).floor).toBe(15);
  const box = (await page.getByTestId(TID.tapArea).boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.45); // the total appears
  await pace(350);
  await page.getByTestId(TID.battle).screenshot({ path: 'artifacts/fx/guardian.png' });
  const boxes = () => page.evaluate(() => {
    const vis = (el: Element | null) => !!el && !(el as HTMLElement).hidden && getComputedStyle(el).opacity !== '0' && el.getBoundingClientRect().width > 0;
    const r = (sel: string) => Array.from(document.querySelectorAll(sel)).filter(vis).map((e) => { const b = e.getBoundingClientRect(); return { sel, x0: b.left, y0: b.top, x1: b.right, y1: b.bottom }; });
    const hud = document.querySelector('[data-testid="floor-label"]')?.closest('.hud-top')?.getBoundingClientRect();
    return { plate: r('[data-testid="enemy-tag"]'), // v0.3: the boss's name tag (the v0.2 plate shows only without a group)
      total: r('[data-testid="floater"][data-kind="damage"]'), banner: r('[data-testid="floor-banner"]'), crit: r('[data-testid="floater"][data-kind="crit"]'), hudBottom: hud?.bottom ?? 0, w: innerWidth };
  });
  const b0 = await boxes();
  expect({ plate: b0.plate.length, banner: b0.banner.length, total: b0.total.length }, 'plate, banner and total all up').toEqual({ plate: 1, banner: 1, total: 1 });
  const all = [...b0.plate, ...b0.total, ...b0.banner];
  const inside = (b: { sel: string; x0: number; y0: number; x1: number; y1: number }, hudBottom: number, w: number) => {
    expect(b.y0, `${b.sel} starts below the top HUD`).toBeGreaterThanOrEqual(hudBottom);
    expect(b.x0, `${b.sel} inside the left edge`).toBeGreaterThanOrEqual(0);
    expect(b.x1, `${b.sel} inside the right edge`).toBeLessThanOrEqual(w);
  };
  // the plate may sit in the HUD's free strip under the timer (it is checked against the HUD's text in the test above)
  for (const b of all) inside(b, b.sel.includes('enemy-tag') ? 0 : b0.hudBottom, b0.w);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `${a.sel} vs ${b.sel}`).toBe(true);
  }
  // crit callouts (floaters may cross other text, but never leave the screen or climb into the HUD)
  for (let i = 0; i < 24; i++) {
    await page.touchscreen.tap(box.x + box.width * (0.3 + 0.03 * (i % 12)), box.y + box.height * 0.5);
    await pace(90);
    const b = await boxes();
    for (const c of b.crit) inside(c, b.hudBottom, b.w);
  }
});

test('Battery Saver mounts light: 1x, 30 fps, no glow, no weather, particles Low @fx', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one size is enough');
  await boot(page, 'battery');
  await S.setFloor(page, 22);
  await action(page, 1200);
  await page.getByTestId(TID.battle).screenshot({ path: 'artifacts/fx/battery.png' });
  const st = await fx(page);
  expect({ renderScale: st.renderScale, fps: st.fpsLimit, glow: st.glow, grade: st.grade, bloom: st.bloom, lighting: st.lighting, weather: st.weather, fxCap: st.fxCap })
    .toEqual({ renderScale: 1, fps: 30, glow: 'off', grade: false, bloom: false, lighting: false, weather: 0, fxCap: 80 });
  expect(await page.evaluate(() => window.__sky!.renderScale())).toBe(1);
});

test('settings apply live: numbers, shake, motion, flashing, weather @fx', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one size is enough');
  await boot(page, 'auto');
  await action(page, 200);
  await setFx(page, { damageNumbers: 'off', reduceMotion: true, reduceFlashing: true, preset: 'custom', custom: { resolution: 'auto', fps: 30, glow: 'off', lighting: false, particles: 'low', weather: false, parallax: false } });
  await expect.poll(async () => (await fx(page)).weather).toBe(0);
  const st = await fx(page);
  expect({ shake: st.shake, rm: st.reduceMotion, rf: st.reduceFlashing, glow: st.glow, fps: st.fpsLimit, cap: st.fxCap }).toEqual({ shake: 0, rm: true, rf: true, glow: 'off', fps: 30, cap: 80 });
  await action(page, 300);
  const total = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="floater"]')).filter((e) => !(e as HTMLElement).hidden && (e as HTMLElement).dataset.kind !== 'gold').length);
  expect(total, 'Damage numbers Off hides the total and crits').toBe(0);
  await setFx(page, {});
  await expect.poll(async () => (await fx(page)).weather).toBeGreaterThan(0);
});
