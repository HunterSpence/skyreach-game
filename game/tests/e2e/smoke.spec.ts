/** @smoke ship check (cousin demo, 2026-11-14): boot, ten seconds of live fighting with taps, every panel, the settings menu, the
 *  gear cluster and the roster, at 402x874 and 1920x1080, with zero page or console errors (the fixture fails on any). */
import { expect, gotoGame, openTab, pace, PANELS, S, tapBattle, test, TID } from './fixture';

for (const [w, hgt] of [[402, 874], [1920, 1080]] as const) {
  test(`@smoke ${w}x${hgt}: boot, fight 10 s, every panel, settings, gear, roster, 0 errors`, async ({ page }, info) => {
    test.skip(info.project.name !== 'iphone-402', 'one pass per size');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: w, height: hgt });
    await gotoGame(page, { paused: false, rscale: 2 });
    const f0 = (await S.state(page)).stats.kills;
    for (let i = 0; i < 20; i++) { await tapBattle(page); await pace(500); }
    expect((await S.state(page)).stats.kills, 'the fight moves').toBeGreaterThan(f0);
    for (const p of PANELS) await openTab(page, p);
    await page.getByTestId(TID.openSettings).click();
    await expect(page.getByTestId('sm-root')).toBeVisible();
    await page.getByTestId('sm-close').click();
    await expect(page.getByTestId('gx-hc-gems')).toBeVisible();
    await page.getByTestId('gx-hc-gems').click();
    await expect(page.getByTestId('gx-sheet-gems')).toBeVisible();
    await page.keyboard.press('Escape');
    await openTab(page, 'hero');
    await page.getByTestId(TID.rosterOpen('allies')).click();
    await expect(page.getByTestId('roster')).toBeVisible();
    await page.getByTestId('roster-close').click();
    await page.screenshot({ path: `test-results/smoke-${w}x${hgt}.png` });
  });
}
