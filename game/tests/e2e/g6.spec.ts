/** G6 performance smoke: WebKit at 402x874, 30 s of continuous tapping with particles, mean rAF delta under 25 ms. */
import { expect, gotoGame, pace, S, test, TID } from './fixture';

test.describe.configure({ timeout: 120_000 });

test('G6 30 s of continuous tapping keeps the average frame time under 25 ms @g6', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'G6 is defined at 402x874 only');
  await gotoGame(page, { paused: false });
  await expect.poll(() => S.renderer(page), { message: 'particles need the canvas' }).toBe('webgl');
  const box = (await page.getByTestId(TID.tapArea).boundingBox())!;
  await page.evaluate(() => {
    const w = window as unknown as { __g6: { d: number[]; on: boolean } };
    w.__g6 = { d: [], on: true };
    let last = 0;
    const f = (t: number) => {
      if (!w.__g6.on) return;
      if (last) w.__g6.d.push(t - last);
      last = t;
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });

  const taps0 = (await S.state(page)).stats.taps;
  // 12 taps/s: more than twice the sim's Active profile and faster than a person sustains. An unthrottled loop sends 150+/s, which
  // loads WebKit's main thread with Playwright's input IPC (a trivial mock page then averaged 23 ms) and so measures the harness.
  const gap = 1000 / 12;
  let seed = 20261113;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const t0 = Date.now();
  let sent = 0;
  while (Date.now() - t0 < 30_000) {
    const due = t0 + sent * gap;
    if (Date.now() < due) await pace(due - Date.now());
    await page.touchscreen.tap(box.x + box.width * (0.15 + 0.7 * rnd()), box.y + box.height * (0.25 + 0.5 * rnd()));
    sent++;
  }
  const d = await page.evaluate(() => {
    const g = (window as unknown as { __g6: { d: number[]; on: boolean } }).__g6;
    g.on = false;
    return g.d;
  });
  const sorted = [...d].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const stats = { frames: d.length, meanMs: mean, p50: q(0.5), p95: q(0.95), p99: q(0.99), maxMs: sorted[sorted.length - 1], tapsSent: sent };
  await info.attach('g6-frame-stats', { body: JSON.stringify(stats, null, 2), contentType: 'application/json' });
  console.log(`G6 ${JSON.stringify(stats)}`);

  expect(d.length, 'enough frames to mean something (>= 10 fps)').toBeGreaterThan(300);
  expect((await S.state(page)).stats.taps - taps0, 'the taps reached the game').toBeGreaterThan(sent * 0.5);
  expect(mean, `mean frame time ${mean.toFixed(2)} ms`).toBeLessThan(25);
});
