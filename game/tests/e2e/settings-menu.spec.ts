/**
 * The v0.2 Settings screen (src/ui/settings-menu.ts). Opens through the test-only `?settings=1` (maybeOpenFromUrl) until the
 * gear button is wired; runs on the 4 iPhone projects and laptop Chrome (chrome-1366, chrome-1920).
 * Reads state only through hooks: window.__sky.gfx() (the resolved graphics, app test hook) and window.__skySettings.snapshot()
 * (every settings store; set by the menu under ?test=1). SKY_SHOTS=1 also writes a PNG per category to SKY_SHOTS_DIR.
 */
import type { Page, TestInfo } from '@playwright/test';
import { expect, settled, test } from './fixture';

// Pre-merge the screen runs in a harness on its own port (SKY_SETTINGS_BASE); after merge the app's preview (PW_PORT) serves it.
if (process.env.SKY_SETTINGS_BASE) test.use({ baseURL: process.env.SKY_SETTINGS_BASE });
test.use({ serviceWorkers: 'block' }); // page.route must see /__profile (the prod SW would send it to the preview: a 404)

const CATS = ['graphics', 'audio', 'gameplay', 'controls', 'access', 'account', 'data', 'about'] as const;
const tid = (p: Page, id: string) => p.getByTestId(id);

async function openSettings(page: Page, extra = ''): Promise<void> {
  await page.goto(`/?test=1&settings=1${extra}`);
  await expect(tid(page, 'sm-root')).toBeVisible();
  await page.waitForFunction(() => !!(window as unknown as { __skySettings?: unknown }).__skySettings);
}
const snapshot = (page: Page): Promise<unknown> =>
  page.evaluate(() => (window as unknown as { __skySettings: { snapshot(): unknown } }).__skySettings.snapshot());
const gfx = (page: Page): Promise<Record<string, unknown>> =>
  page.evaluate(() => (window as unknown as { __sky: { gfx(): Record<string, unknown> } }).__sky.gfx());
async function goCat(page: Page, c: string): Promise<void> {
  await tid(page, `sm-nav-${c}`).click();
  await expect(tid(page, `sm-page-${c}`)).toBeVisible();
}

/** Overlaps between the screen's visible pieces (same region only: header, nav strip, page), text clipped inside its box,
 *  and anything sticking out of the viewport sideways. */
function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const W = innerWidth;
    if (document.documentElement.scrollWidth > W + 1) out.push(`document scrolls sideways: ${document.documentElement.scrollWidth} > ${W}`);
    const root = document.querySelector('[data-testid="sm-root"]')!;
    const sel = '.sm-lab, .sm-hint, .sm-note, .sm-seg-b, .sm-tg, .sm-range, .sm-val, .sm-btn, .sm-key, .sm-style, .sm-tab, .sm-x, .sm-peek, h1, .sm-page-h, h3, .sm-input, .sm-code, .sm-rar, .sm-hpbar, dt, dd, li, .sm-link';
    const atoms = [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => {
      if (e.hidden || e.closest('[hidden]')) return false;
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    });
    const name = (e: HTMLElement) => `${e.className || e.tagName}[${e.dataset.testid ?? (e.textContent ?? '').trim().slice(0, 18)}]`;
    const region = (e: HTMLElement) => e.closest('.sm-head, .sm-nav, .sm-pane, .sm-dlg');
    for (let i = 0; i < atoms.length; i++) {
      const a = atoms[i], ra = a.getBoundingClientRect(), reg = region(a);
      if (reg && !reg.classList.contains('sm-nav')) {
        const rr = reg.getBoundingClientRect();
        if (ra.left < rr.left - 1 || ra.right > rr.right + 1) out.push(`${name(a)} outside its region (${Math.round(ra.left)}..${Math.round(ra.right)} vs ${Math.round(rr.left)}..${Math.round(rr.right)})`);
      }
      if (ra.right > W + 1 && !(reg && reg.classList.contains('sm-nav'))) out.push(`${name(a)} past the viewport edge`);
      if (a.matches('.sm-lab, .sm-hint, .sm-seg-b, .sm-btn, .sm-key, .sm-tab, .sm-val') && a.scrollWidth > a.clientWidth + 1) out.push(`${name(a)} text clipped (${a.scrollWidth} > ${a.clientWidth})`);
      for (let j = i + 1; j < atoms.length; j++) {
        const b = atoms[j];
        if (region(b) !== reg || a.contains(b) || b.contains(a)) continue;
        const rb = b.getBoundingClientRect();
        if (ra.left < rb.right - 1 && rb.left < ra.right - 1 && ra.top < rb.bottom - 1 && rb.top < ra.bottom - 1) out.push(`${name(a)} overlaps ${name(b)}`);
      }
    }
    // empty gaps: a label block must hug its text (a flex-basis leaking into a column made 150 px holes, 2026-11-14)
    for (const t of root.querySelectorAll<HTMLElement>('.sm-txt')) {
      if (t.closest('[hidden]')) continue;
      const kids = [...t.children].filter((k) => !(k as HTMLElement).hidden) as HTMLElement[];
      const need = kids.reduce((h, k) => h + k.getBoundingClientRect().height, 0) + 12;
      if (t.getBoundingClientRect().height > need) out.push(`label block ${t.textContent?.slice(0, 24)} is ${Math.round(t.getBoundingClientRect().height)} px for ${Math.round(need)} px of text`);
    }
    return out;
  });
}

async function shot(page: Page, info: TestInfo, cat: string): Promise<void> {
  if (process.env.SKY_SHOTS !== '1') return;
  const dir = process.env.SKY_SHOTS_DIR ?? info.outputDir;
  const size = page.viewportSize();
  await page.screenshot({ path: `${dir}/${info.project.name}-${size?.width}x${size?.height}-${cat}.png` });
}

test.describe('settings menu', () => {
  test('every category renders with 0 overlaps, no clipped text and no sideways scroll', async ({ page }, info) => {
    if (process.env.SKY_SHOTS === '1' && info.project.name === 'chrome-1366') await page.setViewportSize({ width: 1440, height: 900 });
    await openSettings(page);
    for (const c of CATS) {
      await goCat(page, c);
      if (c === 'about') await expect(tid(page, 'sm-licences')).toContainText('Apache-2.0');
      await settled(page); // the page-in animation settles
      expect(await layoutProblems(page), `layout of ${c}`).toEqual([]);
      await shot(page, info, c);
    }
    // the same at the biggest text and interface size
    await goCat(page, 'access');
    await tid(page, 'sm-opt-textSize-xl').click();
    await tid(page, 'sm-uiScale').focus();
    await page.keyboard.press('End');
    for (const c of CATS) {
      await goCat(page, c);
      await settled(page);
      expect(await layoutProblems(page), `layout of ${c} at XL text, 125% interface`).toEqual([]);
    }
    await shot(page, info, 'access-xl');
  });

  test('every control persists across a reload', async ({ page }) => {
    await openSettings(page);
    const changed: string[] = [];
    for (const c of CATS) {
      await goCat(page, c);
      const controls = await tid(page, `sm-page-${c}`).locator('[data-sm-kind]').all();
      for (const ctl of controls) {
        const kind = await ctl.getAttribute('data-sm-kind');
        const id = (await ctl.getAttribute('data-testid')) ?? '?';
        const before = JSON.stringify(await snapshot(page));
        if (kind === 'seg') {
          const opt = ctl.locator('button[aria-pressed="false"]:not(:disabled)').first();
          if (!(await opt.count())) continue;
          await opt.click();
        } else if (kind === 'toggle') {
          if (await ctl.isDisabled()) continue;
          await ctl.click();
        } else if (kind === 'range') {
          if (await ctl.isDisabled()) continue;
          await ctl.focus();
          const v = await ctl.inputValue();
          await page.keyboard.press(v === (await ctl.getAttribute('min')) ? 'End' : 'Home');
        }
        expect(JSON.stringify(await snapshot(page)), `${id} changed a stored setting`).not.toBe(before);
        changed.push(id);
      }
    }
    expect(changed.length, 'controls exercised').toBeGreaterThanOrEqual(35);
    const want = await snapshot(page);
    await page.reload();
    await expect(tid(page, 'sm-root')).toBeVisible();
    expect(await snapshot(page), 'every store reads back the same after a reload').toEqual(want);
  });

  test('graphics changes reach the resolved settings live (and the document classes)', async ({ page }) => {
    await openSettings(page);
    await tid(page, 'sm-opt-preset-battery').click();
    expect(await gfx(page)).toMatchObject({ preset: 'battery', frameCap: 30, fps: 30, resolution: 1, glow: 'off', particles: 'low', shadows: false, grading: false });
    await tid(page, 'sm-opt-preset-ultra').click();
    expect(await gfx(page)).toMatchObject({ preset: 'ultra', resolution: 3, glow: 'high', lighting: true, particles: 'ultra', richFx: true, shadows: true });
    await tid(page, 'sm-shadows').click();
    expect(await gfx(page)).toMatchObject({ preset: 'custom', shadows: false, particles: 'ultra' });
    await expect(tid(page, 'sm-opt-preset-custom')).toHaveAttribute('aria-pressed', 'true');
    await tid(page, 'sm-opt-particles-off').click();
    await tid(page, 'sm-opt-damageNumbers-crits').click();
    await tid(page, 'sm-opt-shake-0').click();
    expect(await gfx(page)).toMatchObject({ particles: 'off', damageNumbers: 'crits', shake: 0 });
    await tid(page, 'sm-perfOverlay').click();
    expect((await gfx(page)).perfOverlay).toBe(true);
    // 120 fps only with a measured >90 Hz display (headless runs at 60)
    const hz = await page.evaluate(() => new Promise<number>((res) => { let n = 0; const t0 = performance.now(); const f = () => (++n < 30 ? requestAnimationFrame(f) : res((n * 1000) / (performance.now() - t0))); requestAnimationFrame(f); }));
    if (hz < 85) await expect(tid(page, 'sm-opt-fps-120')).toBeDisabled();

    await goCat(page, 'access');
    await tid(page, 'sm-hideBgMotion').click();
    await tid(page, 'sm-opt-textSize-xl').click();
    await tid(page, 'sm-highContrast').click();
    await tid(page, 'sm-colorBlind').click();
    expect(await gfx(page)).toMatchObject({ parallax: false, textSize: 'xl', highContrast: true, colorBlind: true });
    const root = await page.evaluate(() => ({ ts: document.documentElement.style.getPropertyValue('--ts'), cls: document.documentElement.className }));
    expect(root.ts).toBe('1.3');
    expect(root.cls).toContain('hc');
    expect(root.cls).toContain('cb');

    // vibration: honest where the API is missing (iPhone Safari / WebKit)
    await goCat(page, 'gameplay');
    const canVibrate = await page.evaluate(() => typeof navigator.vibrate === 'function');
    if (!canVibrate) {
      await expect(tid(page, 'sm-vibrate')).toBeDisabled();
      await expect(tid(page, 'sm-hint-vibrate')).toContainText('Not supported on iPhone web');
    }
    // Peek: hold to see the game, release to come back
    const peek = tid(page, 'sm-peek');
    await peek.hover();
    await page.mouse.down();
    await expect(tid(page, 'sm-root')).toHaveClass(/peeking/);
    await page.mouse.up();
    await expect(tid(page, 'sm-root')).not.toHaveClass(/peeking/);
  });

  test('keyboard: arrows switch categories, Tab stays inside, Esc closes; keys rebind, move on conflict, persist', async ({ page }) => {
    await openSettings(page);
    await expect(tid(page, 'sm-nav-graphics')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(tid(page, 'sm-nav-audio')).toBeFocused();
    await expect(tid(page, 'sm-nav-audio')).toHaveAttribute('aria-selected', 'true');
    await expect(tid(page, 'sm-page-audio')).toBeVisible();
    await page.keyboard.press('End');
    await expect(tid(page, 'sm-page-about')).toBeVisible();
    await page.keyboard.press('Home');
    await expect(tid(page, 'sm-page-graphics')).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="sm-pane"]')), 'Tab moves into the page').toBe(true);
    await page.keyboard.press('Shift+Tab');
    await expect(tid(page, 'sm-nav-graphics')).toBeFocused();
    for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Tab'); // past the header: wraps, never leaves the screen
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="sm-root"]')), 'focus stays inside').toBe(true);
    // a keyboard-only preset change
    await tid(page, 'sm-opt-preset-high').focus();
    await page.keyboard.press('Enter');
    expect((await gfx(page)).preset).toBe('high');

    await goCat(page, 'controls');
    await tid(page, 'sm-key-guard-0').click();
    await expect(tid(page, 'sm-key-guard-0')).toContainText('Press a key');
    await page.keyboard.press('KeyG');
    await expect(tid(page, 'sm-key-guard-0')).toHaveText('G');
    await tid(page, 'sm-key-focus-0').click();
    await page.keyboard.press('KeyG');
    await expect(tid(page, 'sm-key-focus-0')).toHaveText('G');
    await expect(tid(page, 'sm-toast')).toContainText('moved from Guard');
    await expect(tid(page, 'sm-key-guard-0')).toHaveText('C'); // G left Guard: C (its second default) moves up
    await tid(page, 'sm-key-tap-1').click();
    await page.keyboard.press('Backspace');
    await expect(tid(page, 'sm-key-tap-1')).toHaveText('—');
    await tid(page, 'sm-key-menu-0').click();
    await page.keyboard.press('Escape'); // cancels the capture, never closes the screen
    await expect(tid(page, 'sm-key-menu-0')).toHaveText('Esc');
    await expect(tid(page, 'sm-root')).toBeVisible();

    await page.reload();
    await expect(tid(page, 'sm-root')).toBeVisible();
    await goCat(page, 'controls');
    await expect(tid(page, 'sm-key-focus-0')).toHaveText('G');
    await expect(tid(page, 'sm-key-tap-1')).toHaveText('—');
    await page.keyboard.press('Escape');
    await expect(tid(page, 'sm-root')).toBeHidden();
  });

  test('Auto measures this device and picks a sane tier (Re-detect)', async ({ page }) => {
    await openSettings(page);
    await tid(page, 'sm-redetect').click();
    await expect(tid(page, 'sm-auto-line')).toContainText('Detected:', { timeout: 15_000 });
    const s = (await snapshot(page)) as { auto: { tier: string; dprCap: number; benchMs: number } };
    const dpr = await page.evaluate(() => devicePixelRatio);
    expect(['ultra', 'high', 'balanced', 'battery']).toContain(s.auto.tier);
    expect(s.auto.dprCap).toBeLessThanOrEqual(Math.max(1, dpr));
    expect(s.auto.benchMs, 'the bench ran (-1 = never ran; WebKit clamps performance.now to 1 ms, so a fast GPU can read 0)').toBeGreaterThanOrEqual(0);
    expect((await gfx(page)).tier).toBe(s.auto.tier);
  });

  test('perf: the open screen adds no long tasks and keeps frames smooth (Chromium; PERF-BUDGET.md)', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Windows WebKit composites slowly regardless (KB gotcha); the phone soak binds there');
    await openSettings(page);
    const r = await page.evaluate(() => new Promise<{ p95: number; longTasks: number; syncMs: number }>((res) => {
      const S = (window as unknown as { __skySettings: { open(c?: string): void } }).__skySettings;
      const t0 = performance.now();
      for (let i = 0; i < 10; i++) S.open(i % 2 ? 'graphics' : 'audio'); // a full re-sync of every control each time
      const syncMs = (performance.now() - t0) / 10;
      let long = 0; // observed only after the measuring loop above (that loop is the test's own work)
      const po = new PerformanceObserver((l) => { long += l.getEntries().length; });
      try { po.observe({ type: 'longtask', buffered: false }); } catch { /* no longtask API */ }
      const d: number[] = [];
      let last = 0;
      const f = (t: number) => {
        if (last) d.push(t - last);
        last = t;
        if (d.length < 180) requestAnimationFrame(f);
        else { po.disconnect(); d.sort((a, b) => a - b); res({ p95: d[Math.floor(d.length * 0.95)], longTasks: long, syncMs }); }
      };
      requestAnimationFrame(f);
    }));
    console.log(`settings perf: frame p95 ${r.p95.toFixed(1)} ms, long tasks ${r.longTasks}, open+sync ${r.syncMs.toFixed(2)} ms`);
    expect(r.longTasks).toBe(0);
    expect(r.p95).toBeLessThan(25);
    expect(r.syncMs).toBeLessThan(8);
  });

  test('data and account: export, a bad import is refused, reset progress needs two confirmations', async ({ page }) => {
    // the account rows talk to the host's /__profile (one name change per account): a host that answers, as the live site does
    await page.route('**/__profile', (r) => r.fulfill({ json: { displayName: r.request().method() === 'POST' ? (r.request().postDataJSON() as { displayName: string }).displayName : 'Hunter' } }));
    await openSettings(page);
    await goCat(page, 'data');
    await tid(page, 'sm-export').click();
    await expect(tid(page, 'sm-code')).not.toHaveValue('');
    await tid(page, 'sm-code').fill('nonsense');
    await tid(page, 'sm-import').click();
    await expect(tid(page, 'sm-confirm')).toBeHidden();
    await tid(page, 'sm-resetProgress').click();
    await tid(page, 'sm-confirm-yes').click();
    await expect(tid(page, 'sm-confirm-yes')).toBeDisabled();
    await tid(page, 'sm-confirm-word').fill('reset');
    await expect(tid(page, 'sm-confirm-yes')).toBeEnabled();
    await tid(page, 'sm-confirm-no').click();
    await expect(tid(page, 'sm-confirm')).toBeHidden();
    await goCat(page, 'account');
    await tid(page, 'sm-name').fill('Brann');
    await tid(page, 'sm-name-save').click();
    await expect(tid(page, 'sm-name-msg')).toHaveText('Saved.');
    await expect(tid(page, 'sm-device')).toContainText('Build');
  });
});
