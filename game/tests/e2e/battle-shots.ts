/**
 * Choreography review shots (Hunter 2026-11-14: "make the enemies actually attack ... I dont see any moves"): mid-fight frames at
 * 1920x1080 and 430x932 in Chromium, floors 3 / 9 / 10 / 25, for a person to READ. Each enemy attack is caught in its three beats
 * (wind-up: glyph + glow + ring; move; impact: flash, knockback, red number), plus named specials (ally, pet, hero), a kill (launch +
 * coins), a heal and the floor-clear beat. It asserts the beats exist (glyph up during the wind-up, callouts shown, red numbers) and
 * saves artifacts/battle-shots/<size>/<floor>-<beat>.png.
 */
import { chromium, type Page } from '@playwright/test';
import { artifact, expect, pace, test } from './fixture';

const ALLIES = [
  { id: 'brann', name: 'Brann Ropewright', sprite: 'ally-brann', weapon: 'Grapnel Anchor', hp: 100, maxHp: 100, downUntil: 0, dps: 10 },
  { id: 'wren', name: 'Wren Skyarrow', sprite: 'ally-wren', weapon: 'Windrune Longbow', hp: 80, maxHp: 80, downUntil: 0, dps: 10 },
];
const PET = { id: 'stormhawk', name: 'Stormhawk', sprite: 'pet-stormhawk-1', tier: 2, level: 8, buff: '' };
const B = (p: Page) => ({
  view: (v: unknown) => p.evaluate((x) => (window as unknown as { __skyBattle: { setView(v: unknown): void } }).__skyBattle.setView(x), v),
  inject: (e: unknown[]) => p.evaluate((x) => (window as unknown as { __skyBattle: { inject(e: unknown[]): void } }).__skyBattle.inject(x), e),
  tap: (x: number, y: number) => p.evaluate(([a, b]) => (window as unknown as { __skyBattle: { tap(x: number, y: number): void } }).__skyBattle.tap(a, b), [x, y] as const),
  state: () => p.evaluate(() => (window as unknown as { __skyBattle: { state(): { layout: { foes: { hx: number; box: { y0: number; y1: number } }[]; W: number; H: number } } } }).__skyBattle.state()),
});
/** In-page latch, sampled every animation frame from arm() on: the most visible callouts at once, and whether a red damage number
 *  ("-123") showed. A floater lives under a second, and on a CPU-capped software-WebGL run one Node round-trip took 1.5-4 s (measured),
 *  so a Node-side poll missed it (1920x1080 f3 failed so). */
type Seen = { hurt: boolean; calls: number; callText: string[] };
const latch = {
  arm: (p: Page) => p.evaluate(() => {
    const w = window as unknown as { __seen: Seen; __seenRaf?: number };
    if (w.__seenRaf) cancelAnimationFrame(w.__seenRaf);
    w.__seen = { hurt: false, calls: 0, callText: [] };
    const vis = (e: Element) => !(e as HTMLElement).hidden && getComputedStyle(e).visibility !== 'hidden';
    const f = () => {
      if (Array.from(document.querySelectorAll('[data-kind="hurt"]')).some((e) => vis(e) && /^-\d/.test(e.textContent ?? ''))) w.__seen.hurt = true;
      const calls = Array.from(document.querySelectorAll('[data-testid="move-callout"]')).filter(vis);
      if (calls.length > w.__seen.calls) { w.__seen.calls = calls.length; w.__seen.callText = calls.map((e) => e.textContent ?? ''); }
      w.__seenRaf = requestAnimationFrame(f);
    };
    f();
  }),
  seen: (p: Page) => p.evaluate(() => (window as unknown as { __seen: Seen }).__seen),
};
/** The wave has slid in: every foe in its art and standing still (no foe moved 2 px between two samples). */
async function waveIn(p: Page, label: string): Promise<void> {
  let last: number[] = [];
  await expect.poll(async () => {
    const s = await p.evaluate(() => (window as unknown as { __skyBattle: { state(): { units: { kind: string; key: string; x: number }[] } } }).__skyBattle.state());
    const now = s.units.filter((u) => u.kind === 'enemy').map((u) => u.x);
    const ok = now.length > 0 && s.units.every((u) => u.key.startsWith('art:')) && now.length === last.length && now.every((x, i) => Math.abs(x - last[i]) <= 2);
    last = now;
    return ok;
  }, { message: `${label}: the wave stands in its art`, timeout: 20_000, intervals: [250] }).toBe(true);
}
const tele = (p: Page) => p.evaluate(() => (window as unknown as { __skyBattle: { state(): { telegraph: { t: number; dur: number } | null } } }).__skyBattle.state().telegraph);

test('choreography review shots at 1920x1080 and 430x932, floors 3/9/10/25 @battle @shots', async ({}, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one pass: it launches its own Chromium');
  test.setTimeout(240_000);
  const br = await chromium.launch();
  try {
    for (const [w, h] of [[1920, 1080], [430, 932]] as const) {
      const ctx = await br.newContext({ viewport: { width: w, height: h }, baseURL: info.project.use.baseURL, hasTouch: w < 800, isMobile: w < 800, deviceScaleFactor: w < 800 ? 3 : 1 });
      const page = await ctx.newPage(), b = B(page), dir = `${w}x${h}`;
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('/?test=1&paused=1&rscale=1&gfx=high');
      await page.waitForFunction(() => window.__sky !== undefined && (window as unknown as { __skyBattle?: unknown }).__skyBattle !== undefined);
      const shot = (n: string) => page.screenshot({ path: artifact(info, 'battle-shots', dir, `${n}.png`) });
      for (const floor of [3, 9, 10, 25]) {
        await page.evaluate((f) => window.__sky!.setFloor(f), floor);
        const enemies = floor === 10 ? [{ slot: 0, sprite: 'guardian-02', kind: 'keeper', name: 'Dawnspire Keeper', hp: 800, maxHp: 1000, focused: true, alive: true }]
          : floor === 25 ? [{ slot: 0, sprite: 'guardian-05', kind: 'warden', name: 'Galecaller', hp: 700, maxHp: 1000, focused: true, alive: true }, { slot: 1, sprite: 'minion-storm-2', kind: 'minion', name: 'Gale Imp', hp: 90, maxHp: 100, focused: false, alive: true }]
          : [0, 1, 2].map((slot) => ({ slot, sprite: `minion-${floor < 10 ? 'meadow' : 'cloud'}-${slot + 1}`, kind: slot === 1 && floor === 9 ? 'elite' : 'minion', name: ['Bramble Imp', 'Gilded Thornback', 'Thorn Sprite'][slot], hp: 90, maxHp: 100, focused: slot === 0, alive: true }));
        await b.view({ enemies, allies: ALLIES, pet: PET, boss: floor % 5 === 0 ? { name: enemies[0].name, title: '', phase: 1, shield: 0, signature: null, affinity: 'none' } : null });
        await waveIn(page, `${dir} f${floor}`);
        // an enemy attack in three beats
        await b.inject([{ t: 'enemyTelegraph', kind: floor === 9 ? 'slam' : floor === 25 ? 'volley' : 'strike', from: floor === 9 ? 1 : 0, ms: 800, targets: floor === 9 ? 'all' : floor === 25 ? ['climber', 'wren'] : ['climber'] }]);
        // the wind-up runs its 800 ms and then holds its finished pose until the strike lands
        await expect.poll(async () => { const t = await tele(page); return !!t && t.t >= t.dur; }, { message: `${dir} f${floor}: the wind-up is up and complete`, timeout: 10_000 }).toBe(true);
        await shot(`f${floor}-1-windup`);
        await latch.arm(page);
        await b.inject([{ t: 'enemyStrike', dmg: 1234, crewDmg: 456, hp: 80, maxHp: 100, from: floor === 9 ? 1 : 0, kind: floor === 9 ? 'slam' : floor === 25 ? 'volley' : 'strike', targets: floor === 9 ? 'all' : floor === 25 ? ['climber', 'wren'] : ['climber'], blocked: 'none' }]);
        await expect.poll(async () => (await latch.seen(page)).hurt, { message: `${dir} f${floor}: a red damage number on the crew`, timeout: 10_000 }).toBe(true);
        await shot(`f${floor}-2-move-impact`);
        // named specials: the 4th ally swing, the 3rd pet attack, the hero's 4th tap
        await latch.arm(page);
        await b.inject([{ t: 'allyAttack', ally: 'brann', dmg: 120, target: 0 }, { t: 'allyAttack', ally: 'wren', dmg: 90, target: enemies.length - 1 }]);
        await b.inject([{ t: 'allyAttack', ally: 'brann', dmg: 120, target: 0 }, { t: 'allyAttack', ally: 'wren', dmg: 90, target: enemies.length - 1 }, { t: 'petAttack', dmg: 40 }]);
        await b.inject([{ t: 'allyAttack', ally: 'brann', dmg: 120, target: 0 }, { t: 'allyAttack', ally: 'wren', dmg: 90, target: enemies.length - 1 }, { t: 'petAttack', dmg: 40 }]);
        await pace(500);
        await b.inject([{ t: 'allyAttack', ally: 'brann', dmg: 999, target: 0 }, { t: 'allyAttack', ally: 'wren', dmg: 888, target: enemies.length - 1 }, { t: 'petAttack', dmg: 77 }]);
        await expect.poll(async () => (await latch.seen(page)).calls, { message: `${dir} f${floor}: named moves called out (two at once)`, timeout: 10_000 }).toBeGreaterThanOrEqual(2);
        console.log(`${dir} f${floor} callouts: ${(await latch.seen(page)).callText.join(' | ')}`);
        await shot(`f${floor}-3-specials`);
        // a heal from Wren's side (INT-CORE's heal event) and a crit tap
        await b.inject([{ t: 'heal', src: 'ally', who: 'wren', targets: ['climber', 'brann'], amount: 345 }, { t: 'hit', src: 'tap', amount: 5000, crit: true }]);
        await pace(250);
        await shot(`f${floor}-4-heal-crit`);
        // a kill: the front foe launches and coins fly to the gold counter; the floor-clear beat (cheer, then the walk)
        await b.view({ enemies: enemies.map((e, i) => ({ ...e, alive: i !== 0 })) });
        await b.inject([{ t: 'kill', floor, guardian: false, slot: 0 }, { t: 'gold', amount: 1500, src: 'kill' }]);
        await pace(180);
        await shot(`f${floor}-5-kill`);
        await b.view({ enemies: enemies.map((e) => ({ ...e, alive: false })) });
        await b.inject([{ t: 'floorClear', floor }]);
        await pace(500);
        await shot(`f${floor}-6-floor-clear`);
        await pace(900);
      }
      expect(errors, `${dir}: no page errors`).toEqual([]);
      await ctx.close();
    }
  } finally { await br.close(); }
});
