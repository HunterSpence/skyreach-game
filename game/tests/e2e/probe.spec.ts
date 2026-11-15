/**
 * @probe: platform capabilities of Playwright WebKit on this Windows PC, with NO app (page.setContent / a routed fake origin).
 * The G4b specs are designed on these answers (plan §6 "Probe first"). The decisions, as measured 2026-11-13 on WebKit
 * 2370 / Playwright 1.64.1, are recorded in the header comment of g4b.spec.ts. Findings print as JSON lines "PROBE <name> {...}".
 * Each test asserts only what a later spec relies on, so a platform change that breaks that reliance fails here first.
 */
import { expect, test } from '@playwright/test';

/** A multiple of 16 ms: the fake clock fires rAF on multiples of 16, so frame times line up with whole frames. */
const BASE = Math.floor(Date.UTC(2026, 10, 13, 12, 0, 0) / 16) * 16;
const say = (name: string, data: unknown) => console.log(`PROBE ${name} ${JSON.stringify(data)}`);

test.describe('probe', () => {
  test('@probe clock: page.clock install/pauseAt/runFor/fastForward/setSystemTime drive Date.now and rAF', async ({ page }) => {
    await page.clock.install({ time: BASE });
    await page.setContent(`<script>
      window.__raf = []; window.__ticks = 0;
      (function loop(t) { window.__raf.push([t, Date.now(), performance.now()]); requestAnimationFrame(loop); })(0);
      setInterval(() => { window.__ticks++; }, 100);
    </script>`);
    const rd = () => page.evaluate(() => ({ raf: (window as any).__raf as number[][], now: Date.now(), perf: performance.now(), ticks: (window as any).__ticks as number }));

    // 1. frames flow by themselves once the clock is installed (it keeps running in real time).
    await expect.poll(async () => (await rd()).raf.length).toBeGreaterThan(3);

    // 2. pauseAt freezes the clock at an exact instant.
    await page.clock.pauseAt(BASE + 60_000);
    const paused = await rd();
    expect(paused.now).toBe(BASE + 60_000);
    const frozen = await rd();
    expect(frozen.raf.length).toBe(paused.raf.length); // no frame while paused

    // 3. runFor(2000) steps through every frame: the 16 ms grid gives exactly 125 frames and lands on the instant.
    await page.clock.runFor(2000);
    const ran = await rd();
    const ranFrames = ran.raf.slice(paused.raf.length);
    const ranDeltas = ranFrames.map((f, i) => f[1] - (i ? ranFrames[i - 1][1] : paused.now));
    say('runFor', {
      dateNowDelta: ran.now - paused.now, frames: ranFrames.length, firstFrameAt: ranFrames[0][1] - paused.now,
      lastFrameAt: ranFrames[ranFrames.length - 1][1] - paused.now, maxFrameGap: Math.max(...ranDeltas), intervalTicks: ran.ticks - paused.ticks,
      rafArgIsPerfNow: ranFrames.every((f) => Math.abs(f[0] - f[2]) < 1e-6),
    });
    expect(ran.now - paused.now).toBe(2000);
    expect(ranFrames.length).toBeGreaterThan(100);
    expect(ran.ticks - paused.ticks).toBe(20);

    // 4. fastForward = lid closed for 2 h: Date.now and performance.now jump, due timers fire at most once, rAF delivers ONE large delta.
    const before = await rd();
    await page.clock.fastForward('02:00:00');
    const after = await rd();
    const ff = after.raf.slice(before.raf.length);
    say('fastForward', {
      dateNowDelta: after.now - before.now, perfDelta: after.perf - before.perf, frames: ff.length,
      rafTimestampDeltaMs: ff.length ? ff[0][1] - before.now : null, intervalTicks: after.ticks - before.ticks,
    });
    expect(after.now - before.now).toBe(7_200_000);
    expect(after.perf - before.perf).toBeGreaterThanOrEqual(7_200_000 - 1);
    expect(ff.length).toBeGreaterThanOrEqual(1);
    expect(ff.length).toBeLessThanOrEqual(2);
    expect(ff[0][1] - before.now).toBeGreaterThan(7_000_000);

    // 5. setSystemTime moves Date.now backward (the "backward clock" spec) without firing timers.
    await page.clock.setSystemTime(after.now - 86_400_000);
    const back = await rd();
    say('setSystemTime', { dateNowDelta: back.now - after.now, perfDelta: back.perf - after.perf });
    expect(back.now).toBeLessThan(after.now - 86_000_000);
  });

  test('@probe webgl: WebGL2 context, WEBGL_lose_context, lose then restore events', async ({ page }) => {
    await page.setContent('<canvas id="c" width="64" height="64"></canvas>');
    const r = await page.evaluate(async () => {
      const c = document.getElementById('c') as HTMLCanvasElement;
      const gl = c.getContext('webgl2') as WebGL2RenderingContext | null;
      const ext = gl?.getExtension('WEBGL_lose_context') ?? null;
      const out: Record<string, unknown> = {
        webgl2: !!gl, renderer: gl?.getParameter(gl.VERSION) ?? null, loseContextExt: !!ext,
        audioContext: typeof (window as any).AudioContext !== 'undefined' || typeof (window as any).webkitAudioContext !== 'undefined',
        maxTouchPoints: navigator.maxTouchPoints,
      };
      if (gl && ext) {
        const lost = new Promise<boolean>((res) => c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); res(true); }, { once: true }));
        ext.loseContext();
        out.lostEvent = await Promise.race([lost, new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
        out.isLostAfterLose = gl.isContextLost();
        // WebKit sets "restore allowed" only after the listener returns: restoreContext() in the same task is ignored. Yield one task.
        await new Promise<void>((r) => setTimeout(r, 0));
        const restored = new Promise<boolean>((res) => c.addEventListener('webglcontextrestored', () => res(true), { once: true }));
        ext.restoreContext();
        out.restoredEvent = await Promise.race([restored, new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
        out.isLostAfterRestore = gl.isContextLost();
      }
      return out;
    });
    say('webgl', r);
    expect(r.webgl2).toBe(true);
    expect(r.loseContextExt).toBe(true);
    expect(r.lostEvent).toBe(true);
    expect(r.restoredEvent).toBe(true);
    expect(r.isLostAfterRestore).toBe(false);
  });

  test('@probe sw: navigator.serviceWorker exists on localhost and a worker reaches activated', async ({ page }) => {
    // No server: a routed fake origin. http://localhost is a secure context, so service workers are allowed there.
    await page.route('http://localhost:4173/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/sw-probe.js') return route.fulfill({ contentType: 'text/javascript', body: 'self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));' });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>probe</title>' });
    });
    await page.goto('http://localhost:4173/');
    const r = await page.evaluate(async () => {
      const out: Record<string, unknown> = { present: 'serviceWorker' in navigator, secure: window.isSecureContext };
      if (!('serviceWorker' in navigator)) return out;
      try {
        const reg = await navigator.serviceWorker.register('/sw-probe.js');
        const w = reg.installing ?? reg.waiting ?? reg.active;
        out.stateAtRegister = w?.state;
        // `ready` resolves as soon as a worker is active, which may still be "activating": wait for the state itself.
        const active = await navigator.serviceWorker.ready.then((x) => x.active);
        out.readyResolvesWith = active?.state;
        out.readyState = await new Promise<string>((res) => {
          if (!active || active.state === 'activated') return res(active?.state ?? 'none');
          active.addEventListener('statechange', () => active.state === 'activated' && res('activated'));
          setTimeout(() => res('timeout:' + active.state), 8000);
        });
      } catch (e) { out.error = String(e); }
      return out;
    });
    say('serviceWorker', r);
    expect(r.present).toBe(true);
    expect(r.readyState).toBe('activated');
  });

  test('@probe input: touch tap reaches pointerdown, an overflow box scrolls (mouse.wheel is NOT supported), visibility events can be dispatched', async ({ page }) => {
    await page.setContent(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#b{width:200px;height:100px;overflow-y:auto}#t{width:200px;height:3000px}</style>
      <button id="btn" style="width:100px;height:60px">tap</button><div id="b"><div id="t"></div></div>
      <script>window.__log = []; btn.addEventListener('pointerdown', (e) => __log.push('pd:' + e.pointerType));
      document.addEventListener('visibilitychange', () => __log.push('vis:' + document.visibilityState));</script>`);
    await page.getByRole('button').tap();
    // Mobile WebKit rejects mouse.wheel ("not supported"), so list-scroll specs set scrollTop programmatically.
    const wheelError = await page.mouse.wheel(0, 300).then(() => null, (e: Error) => e.message);
    const scrolled = await page.evaluate(() => { const b = document.getElementById('b')!; b.scrollTop = 200; return b.scrollTop; });
    await page.evaluate(() => {
      for (const v of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
        Object.defineProperty(document, 'hidden', { value: v === 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
    const log = await page.evaluate(() => (window as any).__log as string[]);
    say('input', { log, wheelError, scrollTopAfterSet200: scrolled });
    expect(log).toContain('pd:touch');
    expect(scrolled).toBeGreaterThan(0);
    expect(log.filter((l) => l.startsWith('vis:'))).toEqual(['vis:hidden', 'vis:visible']);
  });
});
