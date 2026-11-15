/**
 * v0.2 Sky Atlas + battle status strip (G11.4, docs/plan/2026-11-14-v0.2-gates.md). WebKit, every project.
 * Saves are built in Node with the same core the app ships and written to the save slot before boot, so every state is exact.
 * Frames go to game/artifacts/atlas/<project>/ for review.
 */
import type { Page, TestInfo } from '@playwright/test';
import type { AtlasNodeId } from '../../src/core/api';
import { artifact, clone, engine, expect, expectClose, S, settled, test, type GameState } from './fixture';

const NS = 'skyreach.';
const QUERY = 'test=1&paused=1&class=breaker&atlas=1&rscale=2';

/** A Breaker with a strong crew on Guardian floor 5 (one tick of crew damage beats it). */
function strongAtGuardian5(): GameState {
  const s = engine.newGame();
  engine.pickClass(s, 'breaker');
  s.crew.brann = 90; // v0.3: crew1 is the roster's brann, the one active ally of a new game
  engine.setFloor(s, 5);
  return s;
}
/** A v0.1-shaped save: two Boons, a pending offer, none of the v0.2 fields. */
function v01Save(): string {
  const s = strongAtGuardian5() as Partial<GameState> & GameState;
  engine.setFloor(s, 12);
  s.boons = ['keenEye', 'goldVein'];
  s.boonOffer = ['tailwind', 'luckyFind', 'downpour'];
  const body = clone(s) as unknown as Record<string, unknown>;
  for (const k of ['combo', 'party', 'atlas', 'guardTip']) delete body[k];
  body.v = 1; // a v0.1 body
  const b64 = Buffer.from(JSON.stringify(body)).toString('base64');
  let h = 0x811c9dc5;
  for (let i = 0; i < b64.length; i++) h = Math.imul(h ^ b64.charCodeAt(i), 0x01000193) >>> 0;
  return `SKY1:${b64}:${h.toString(16).padStart(8, '0')}`;
}
async function bootWith(page: Page, code: string): Promise<void> {
  await page.addInitScript(([ns, c]) => {
    if (sessionStorage.getItem('atlas-seeded')) return; // a reload keeps what the game saved
    sessionStorage.setItem('atlas-seeded', '1');
    localStorage.clear();
    localStorage.setItem(`${ns}slot.a`, c);
    localStorage.setItem(`${ns}slot.ptr`, 'a');
  }, [NS, code] as const);
  await page.goto(`/?${QUERY}`);
  await page.waitForFunction(() => window.__sky?.atlasOpen !== undefined);
}
// animations: 'disabled' shows each entrance at its end state (a fade-in caught mid-way is not what a player sees)
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: artifact(info, 'atlas', info.project.name, `${name}.png`), animations: 'disabled' });

/** Visible text boxes inside `root` (or the whole page) that intersect another one: must be []. */
/** Visible strip lines (chips, the coach tip) that sit on an ability button: the text-box check cannot see icons. */
const stripOnAbility = (page: Page) =>
  page.evaluate(() => {
    const abs = [...document.querySelectorAll('.ab')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
    return [...document.querySelectorAll('.sk-strip > *')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && abs.some((a) => r.left < a.right && a.left < r.right && r.top < a.bottom && a.top < r.bottom);
    }).map((e) => e.className);
  });

const overlaps = (page: Page, root: string) =>
  page.evaluate((sel) => {
    const scope = document.querySelector(sel);
    if (!scope) return ['no scope'];
    const boxes: { r: DOMRect; t: string }[] = [];
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      if (!n.textContent?.trim() || el.closest('[hidden]') || el.closest('.sk-feel')) continue; // floaters live in the feel layer (G7b)
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      // any transparent ancestor hides the text (the boss overlay's idle CLEARED word sits under an opacity-0 parent)
      let faded = false;
      for (let a: Element | null = el; a && !faded; a = a.parentElement) faded = Number(getComputedStyle(a).opacity) === 0;
      if (faded) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      let r = range.getBoundingClientRect();
      // a range box is the font's whole content area; a block with a tight line-height (the HUD's FLOOR / 30 and BOSS / 1 stacks)
      // shows its glyphs inside its own line box, so clip vertically to it
      const eb = el.getBoundingClientRect();
      if (cs.display !== 'inline') r = new DOMRect(r.left, Math.max(r.top, eb.top), r.width, Math.min(r.bottom, eb.bottom) - Math.max(r.top, eb.top));
      const clip = el.closest('.sk-map')?.getBoundingClientRect(); // chart labels are clipped by the map window
      if (clip) r = new DOMRect(Math.max(r.left, clip.left), Math.max(r.top, clip.top), Math.min(r.right, clip.right) - Math.max(r.left, clip.left), Math.min(r.bottom, clip.bottom) - Math.max(r.top, clip.top));
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) continue;
      boxes.push({ r, t: n.textContent.trim().slice(0, 24) });
    }
    const out: string[] = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${boxes[i].t} x ${boxes[j].t}`);
    }
    return out;
  }, root);

test.describe('@atlas Sky Atlas', () => {
  test('opens on the earn event, previews exact numbers, picks, pans, and nothing overlaps', async ({ page }, info) => {
    await bootWith(page, engine.exportSave(strongAtGuardian5()));
    await expect(page.getByTestId('atlas')).toBeHidden();
    await expect(page.getByTestId('battle-strip')).toBeVisible();
    await shot(page, info, '01-battle-strip');

    // The earn event: the Guardian falls, a pick is earned, the atlas opens on its own.
    await page.evaluate(() => window.__sky!.step(1));
    const s1 = await S.state(page);
    expect(s1.atlas.points, 'one pick per Guardian beaten').toBe(1);
    await expect(page.getByTestId('atlas')).toBeVisible();
    await expect(page.getByTestId('atlas-points')).toContainText('1 pick');
    for (const r of ['tempest1', 'hearthguard1', 'wyrmfire1', 'gilded1'])
      await expect(page.getByTestId(`atlas-node-${r}`)).toHaveAttribute('data-state', 'reachable');
    await expect(page.getByTestId('atlas-node-tempest2')).toHaveAttribute('data-state', 'locked');
    expect(await overlaps(page, '[data-testid="atlas"]'), 'text boxes overlapping in the atlas').toEqual([]);
    await shot(page, info, '02-atlas-open');

    // Pan: a drag moves the chart.
    const map = page.getByTestId('atlas-map');
    const pan0 = await map.getAttribute('data-pan');
    const box = (await map.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3 + 120, { steps: 6 });
    await page.mouse.up();
    const fits = await page.evaluate(() => {
      const m = document.querySelector('[data-testid="atlas-map"]')!.getBoundingClientRect();
      const w = document.querySelector('.sk-world')!.getBoundingClientRect();
      return w.height <= m.height + 1 && w.width <= m.width + 1;
    });
    if (fits) { // a tall screen shows the whole chart: nothing to pan, and every island is in view
      expect(await map.getAttribute('data-pan'), 'a chart that fits stays put').toBe(pan0);
      const outside = await page.evaluate(() => {
        const m = document.querySelector('[data-testid="atlas-map"]')!.getBoundingClientRect();
        return [...document.querySelectorAll('.sk-isle')].filter((e) => { const r = e.getBoundingClientRect(); return r.top < m.top - 1 || r.bottom > m.bottom + 1; }).length;
      });
      expect(outside).toBe(0);
    } else expect(await map.getAttribute('data-pan'), 'the chart pans').not.toBe(pan0);
    await shot(page, info, '03-atlas-panned');

    // A reachable island: the preview card shows the core's exact numbers.
    const id: AtlasNodeId = 'hearthguard1';
    await page.getByTestId(`atlas-node-${id}`).locator('.sk-isle').click();
    const card = page.getByTestId('atlas-card');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Rally Cry');
    const before = await S.state(page);
    const v0 = await S.view(page);
    const node = v0.atlas.nodes.find((n) => n.id === id)!;
    const local = engine.view(before).atlas.nodes.find((n) => n.id === id)!;
    expectClose(node.preview, local.preview, 'preview vs the core in Node');
    expect(node.preview!.map((p) => p.label)).toEqual(expect.arrayContaining(['Crew DPS', 'Tap damage']));
    expect(await overlaps(page, '[data-testid="atlas-card"]'), 'text boxes overlapping in the card').toEqual([]);
    await shot(page, info, '04-atlas-preview');

    // Take it: the view moves exactly as the core says.
    await page.getByTestId('atlas-take').click();
    await expect.poll(async () => (await S.state(page)).atlas.path).toEqual([id]);
    const after = await S.state(page);
    const want = clone(before);
    engine.pickAtlas(want, id);
    const va = await S.view(page);
    const vw = engine.view(want);
    expectClose({ t: va.tapDamage, c: va.crewDps, hp: va.party.maxHp, b: va.boons.map((b) => b.id) }, { t: vw.tapDamage, c: vw.crewDps, hp: vw.party.maxHp, b: vw.boons.map((b) => b.id) }, 'view after the pick');
    for (const p of node.preview!) {
      const now = p.label === 'Crew DPS' ? va.crewDps : p.label === 'Tap damage' ? va.tapDamage : null;
      if (now !== null) expect(Math.abs(now - p.after) / Math.max(1, Math.abs(p.after)), `${p.label} after the pick`).toBeLessThanOrEqual(1e-9);
    }
    expect(after.atlas.points).toBe(0);
    await expect(page.getByTestId(`atlas-node-${id}`)).toHaveAttribute('data-state', 'taken');
    await shot(page, info, '05-atlas-picked');
    await expect(page.getByTestId('atlas')).toBeHidden({ timeout: 5000 }); // the last pick closes it
  });

  test('a v0.1 save migrates: its Boons become picks and the atlas opens with them', async ({ page }, info) => {
    await bootWith(page, v01Save());
    const s = await S.state(page);
    expect(s.boons, 'v0.1 Boon effects are cleared').toEqual([]);
    expect(s.boonOffer).toBeNull();
    expect(s.atlas.points, '2 Boons + 1 pending offer').toBe(3);
    expect(s.party.hp).toBe((await S.view(page)).party.maxHp);
    await expect(page.getByTestId('atlas')).toBeVisible();
    await expect(page.getByTestId('atlas-points')).toContainText('3 picks');
    await page.getByTestId('atlas-zoom').click();
    await settled(page); // the zoom eases for 350 ms (a CSS transition, not game time)
    expect(await overlaps(page, '[data-testid="atlas"]'), 'text boxes overlapping when zoomed out').toEqual([]);
    await shot(page, info, '06-migrated-zoomed-out');
    // Three picks in a row along Tempest; the third gives the set bonus.
    for (const id of ['tempest1', 'tempest2', 'tempest3'] as const) await page.evaluate((x) => window.__sky!.pickAtlas!(x), id);
    const v = await S.view(page);
    expect(v.atlas.routes.find((r) => r.id === 'tempest')!.bonus).toBe(true);
    await page.evaluate(() => window.__sky!.atlasOpen!(true));
    await expect(page.getByTestId('atlas-route-tempest')).toHaveClass(/bonus/);
    await shot(page, info, '07-route-set-bonus');
  });

  test('combo counter, enemy strikes, Downed and holding show in the strip', async ({ page }, info) => {
    await bootWith(page, engine.exportSave(strongAtGuardian5()));
    await page.evaluate(() => window.__sky!.atlasOpen!(false));
    await S.setFloor(page, 30); // Sentinels too tough to fall to 12 taps: no Guardian kill opens the atlas mid-test
    for (let i = 0; i < 12; i++) await page.getByTestId('tap-area').tap();
    await expect(page.getByTestId('combo')).toBeVisible();
    const st = await S.state(page);
    expect(st.combo.chain).toBe(12);
    await expect(page.getByTestId('combo')).toContainText(`x${engine.view(st).combo.mult.toFixed(1)}`);
    await shot(page, info, '08-combo');
    // A floor far too high: the strikes land and the party goes down. Floor 58 is a plain floor (60 is a Guardian, whose timer
    // drops a floor first); strikes are normalised to the party's HP (int-core f5b7909), so the down lands at ~47 s of sim time.
    await S.setFloor(page, 58);
    for (let i = 0; i < 160 && !(await S.state(page)).party.down; i++) await page.evaluate(() => window.__sky!.step(0.5));
    const down = await S.state(page);
    expect(down.party.down, 'the party went down').toBeGreaterThan(0);
    expect(down.floor, 'a down costs time, never floors (int-core 1d03a04, K.knockback 0)').toBe(58);
    await expect(page.getByTestId('party-downed')).toBeVisible();
    await shot(page, info, '09-downed');
    await page.evaluate(() => window.__sky!.step(3));
    await expect(page.getByTestId('party-downed')).toBeHidden();
    const held = await S.state(page);
    expect(held.party.hold, 'no tap since the down: holding').toBeGreaterThan(0);
    await expect(page.getByTestId('party-hold')).toBeVisible();
    expect(await overlaps(page, '.battle'), 'text boxes overlapping in the battle area').toEqual([]);
    expect(await stripOnAbility(page), 'a strip line sits on an ability').toEqual([]);
    await shot(page, info, '10-holding');
    await page.getByTestId('tap-area').tap();
    expect((await S.state(page)).party.hold, 'a tap releases the hold').toBe(0);
  });

  test('Guard: the button sits clear of the abilities, its ring tracks the wind-up, a perfect press shows PERFECT', async ({ page }, info) => {
    await bootWith(page, engine.exportSave(strongAtGuardian5()));
    await page.evaluate(() => window.__sky!.atlasOpen!(false));
    await S.setFloor(page, 30);
    const g = page.getByTestId('guard');
    await expect(g).toBeVisible();
    const box = (await g.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(56);
    const clash = await page.evaluate(() => {
      const gr = document.querySelector('[data-testid="guard"]')!.getBoundingClientRect();
      return [...document.querySelectorAll('.ab, .sk-strip-row > *')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && gr.left < r.right && r.left < gr.right && gr.top < r.bottom && r.top < gr.bottom;
      }).map((e) => e.className);
    });
    expect(clash, 'Guard overlaps an ability or the strip').toEqual([]);
    // into the wind-up: the ring shows
    const s0 = await S.state(page);
    await page.evaluate((x) => window.__sky!.step(x), Math.max(0, s0.party.strikeIn - s0.party.tele * 0.5));
    await expect(g).toHaveAttribute('data-tier', /easy|normal|hard|nope/);
    expect(await stripOnAbility(page), 'a strip line sits on an ability').toEqual([]);
    await shot(page, info, '11-guard-windup');
    const s1 = await S.state(page);
    const land = (s1.stats.playSeconds + s1.party.stagger + s1.party.strikeIn) * 1000;
    const kind = engine.view(s1).party.next;
    const armed = await page.evaluate((ms) => window.__sky!.guard!(ms), land);
    expect(armed).toEqual([{ t: 'guard', result: kind.unblockable ? 'whiff' : 'armed' }]);
    await page.evaluate((x) => window.__sky!.step(x), s1.party.strikeIn + 0.25);
    if (!kind.unblockable) {
      await expect(page.getByTestId('guard-pop')).toContainText('PERFECT');
      const ev = await S.events(page);
      expect(ev.filter((e) => e.t === 'enemyStrike').pop()).toMatchObject({ blocked: 'perfect', dmg: 0 });
    }
    expect(await overlaps(page, '.battle'), 'text boxes overlapping in the battle area').toEqual([]);
    await shot(page, info, '12-guard-perfect');
  });
});
