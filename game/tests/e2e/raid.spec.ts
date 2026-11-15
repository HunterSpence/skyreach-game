/**
 * @raid Sky Siege (RD1, e2e half): /__raid/* and /__clan are mocked with page.route (a small stateful fake of tools/serve/raid.mjs;
 * the server's own rules are proven by tools/serve/raid.test.mjs). Two members' damage both show, the parts break in order,
 * mail is claimed once, and the fight's units stand on its ground line, with 0 page errors (the fixture).
 * MERGE: `openRaid` is where the shell mounts mountRaid (a Raid tab, or an entry inside Ranks); `raid=1` turns the panel on
 * under vite preview, as `chat=1` does for chat.
 */
import type { Page, Route } from '@playwright/test';
import { RAID_TID } from '../../src/app/raid-client';
import { expect, gotoGame, pace, test, openTab } from './fixture';

test.use({ serviceWorkers: 'block' }); // the prod SW takes /__* requests away from page.route: the attack POST hit the preview server (404) and no fight opened

const SEC = 6;
type Part = { id: 'plating' | 'frame' | 'heartstone'; name: string; max: number; hp: number };
function fakeHost(page: Page) {
  const t0 = Date.now();
  const m = {
    parts: [{ id: 'plating', name: 'Plating', max: 600, hp: 600 }, { id: 'frame', name: 'Frame', max: 4000, hp: 4000 }, { id: 'heartstone', name: 'Heartstone', max: 3000, hp: 3000 }] as Part[],
    me: 0, ben: 1200, attacking: false, feedSeq: 0, claims: 0, claimed: false, hits: 0, breaks: [] as string[],
  };
  const apply = (dmg: number) => { for (const p of m.parts) { if (p.hp <= 0) continue; const d = Math.min(p.hp, dmg); p.hp -= d; dmg -= d; if (p.hp <= 0) m.breaks.push(p.id); if (dmg <= 0) break; } };
  const rules = { attackSeconds: SEC, batchSeconds: 2, pollAttackMs: 1500, pollLobbyMs: 5000, tapsPerSecondMax: 20, comboMax: 1.5, comboStep: 0.01, comboWindowMs: 600, harmony: 1.15,
    classPart: { breaker: { plating: 1, frame: 1, heartstone: 1 }, captain: { plating: 1, frame: 1, heartstone: 1 }, seeker: { plating: 1, frame: 1, heartstone: 1 }, stormcaller: { plating: 1, frame: 1, heartstone: 1 } },
    partShare: { plating: 0.3, frame: 0.4, heartstone: 0.3 }, cacheShares: [0.005, 0.01, 0.02, 0.03, 0.045, 0.06, 0.08, 0.1, 0.125, 0.15, 0.18, 0.21, 0.25, 0.3, 0.35, 0.4], coinCap: 2000 };
  const weather = { id: 'stillair', name: 'Still Air', text: 'The crew deals x1.25 everywhere; taps x0.9.', tap: { plating: 1, frame: 1, heartstone: 1 }, crew: { plating: 1, frame: 1, heartstone: 1 } };
  const state = () => {
    const hp = m.parts.reduce((a, p) => a + p.hp, 0), cur = m.parts.find((p) => p.hp > 0)?.id ?? null;
    const items = m.attacking ? [0, 1].map(() => ({ seq: ++m.feedSeq, displayName: 'Ben', classId: 'captain', amount: 150, crit: false, part: cur, at: Date.now() })) : [];
    if (m.attacking) { m.ben += 300; apply(300); } // Ben attacks alongside
    return {
      serverTime: Date.now(), player: 'hunter', displayName: 'Hunter', clanId: 1, role: 'owner', canSound: false, rules, week: { index: 1, endsAt: t0 + 864e5 }, weather,
      horns: { held: 1, max: 2, refillAt: t0 + 864e5 }, tier: { next: 1, maxCleared: 0, max: 6 }, charges: { left: 3, cap: 3, refillAt: t0 + 36e5 },
      siege: { id: 's1', tier: 1, name: 'Cinder Colossus', weather: 'stillair', startedAt: t0, endsAt: t0 + 48 * 36e5, soundedBy: 'Hunter', hpMax: 10000, hp, parts: m.parts, current: cur,
        breaks: m.breaks.map((part) => ({ part, by: 'x', at: 0 })) },
      board: [{ displayName: 'Ben', classId: 'captain', damage: m.ben, attacks: 2, share: m.ben / 1e4 }, { displayName: 'Hunter', classId: 'breaker', damage: m.me, attacks: 1, share: m.me / 1e4, me: true }]
        .sort((a, b) => b.damage - a.damage),
      caches: { reached: 0, damage: m.me, track: rules.cacheShares.map((s, i) => ({ i, share: s, at: s * 1e4, items: [{ kind: 'gold', minutes: 5 }] })) },
      attackers: m.attacking ? [{ displayName: 'Ben', classId: 'captain', since: Date.now() }] : [], feed: { seq: m.feedSeq, items },
      mail: [{ id: 's0-rally', at: t0, kind: 'rally', title: 'Rally Bonus', items: [{ kind: 'gold', minutes: 30 }], claimedAt: m.claimed ? t0 : null }],
      coins: 0, keys: {}, badges: { topClimber: 0, skybreaker: 0 }, bestAttack: 0, shop: [], altitude: { level: 1, xp: 5, levelAt: 0, nextAt: 100, memberCap: 30, officerSlots: 2, today: 5, dailyCap: 50 },
      stars: null, last: null, myAttack: null,
    };
  };
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  return {
    m,
    async install() {
      await page.route('**/__clan', (r) => json(r, { clan: { tag: 'SKY', name: 'Skyward' }, invites: [] }));
      await page.route('**/__raid/**', async (r) => {
        const url = new URL(r.request().url()), body = r.request().postDataJSON?.() ?? {};
        switch (url.pathname) {
          case '/__raid/state': return json(r, state());
          case '/__raid/attack/start': m.attacking = true; return json(r, { attack: { id: 'a1', startedAt: Date.now(), endsAt: Date.now() + SEC * 1000, stats: body.stats }, ghost: null, state: state() }, 201);
          case '/__raid/attack/hit': case '/__raid/attack/end': {
            m.hits++;
            const dmg = (body.tap ?? 0) + (body.crew ?? 0);
            m.me += dmg; apply(dmg);
            if (url.pathname.endsWith('end')) { m.attacking = false; return json(r, { recap: { attackId: 'a1', damage: m.me, taps: 10, capped: false, broke: [...m.breaks], caches: 0, cleared: false, finalBlow: false, rank: 1, record: true, best: 0 }, state: state() }); }
            return json(r, { applied: dmg, capped: false, dup: false, harmony: true, siege: state().siege, last: null });
          }
          case '/__raid/claim': m.claims++; m.claimed = true; return json(r, { claimed: [{ id: 's0-rally', items: [{ kind: 'gold', minutes: 30 }] }], already: [], blocked: [], coins: 0 });
          default: return json(r, { error: 'not_found' }, 404);
        }
      });
    },
  };
}

/** v0.2 nav: Sky Siege is the Raid sub-tab of Social. */
async function openRaid(page: Page): Promise<void> {
  await openTab(page, 'raid');
  await expect(page.getByTestId(RAID_TID.panel)).toBeVisible();
}
async function strike(page: Page, n: number): Promise<void> {
  const v = page.viewportSize()!;
  for (let i = 0; i < n; i++) { await page.mouse.click(v.width * (0.55 + 0.3 * Math.random()), v.height * (0.5 + 0.2 * Math.random())); await pace(60); } // a player's tap rhythm, not a wait on the app
}

test('@raid two members fight together: both damages show, the parts break in order, mail claims once', async ({ page }) => {
  const host = fakeHost(page);
  await host.install();
  await gotoGame(page, { query: 'raid=1' });
  await openRaid(page);
  const panel = page.getByTestId(RAID_TID.panel);
  await expect(panel.getByTestId(RAID_TID.row)).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow').toBe(true);

  const canvases = await page.locator('canvas').count(); // the battle's own + the FPS sparkline (V02-PLAN 83: the FPS number is on by default)
  await page.getByTestId(RAID_TID.attack).click();
  await expect(page.getByTestId(RAID_TID.fight)).toBeVisible();
  // The fight lasts SEC wall seconds: check the clanmate while it runs (30 slow WebKit clicks first used to outlast it), then strike
  await expect(page.getByTestId('raid-ally').filter({ hasText: 'Ben' }), 'a clanmate attacking now appears in my fight').toBeVisible();
  await expect(page.getByTestId(RAID_TID.with)).toContainText('Ben');
  const lay = await page.evaluate(() => (window as unknown as { __skyRaid?: { handle: { layout(): { ground: number; feet: { y: number }[] } } | null } }).__skyRaid?.handle?.layout());
  expect(lay && lay.feet.length >= 4 && lay.feet.every((f) => Math.abs(f.y - lay.ground) <= 3), 'every climber stands on the ground line').toBe(true);
  await strike(page, 30);
  // order: Plating breaks before Frame
  await expect(page.getByTestId(RAID_TID.fightPart('plating'))).toHaveAttribute('data-broken', '1', { timeout: 15_000 });
  const frameBroken = await page.getByTestId(RAID_TID.fightPart('frame')).getAttribute('data-broken');
  expect(host.m.breaks[0]).toBe('plating');
  if (frameBroken) expect(host.m.breaks.indexOf('frame')).toBeGreaterThan(host.m.breaks.indexOf('plating'));

  await expect(page.getByTestId(RAID_TID.results)).toBeVisible({ timeout: (SEC + 10) * 1000 });
  expect(host.m.hits, 'batches went to the host during the fight').toBeGreaterThan(1);
  await page.getByTestId(RAID_TID.back).click();
  await expect(page.getByTestId(RAID_TID.fight)).toHaveCount(0);
  // game.destroy(true) removes the canvas on Phaser's next step (raid-scene.ts; a 500 ms fallback when the loop is stopped): wait for it
  await expect.poll(() => page.locator('canvas').count(), { message: 'the fight released its canvas' }).toBeLessThanOrEqual(canvases);

  const rows = panel.getByTestId(RAID_TID.row);
  await expect(rows.filter({ hasText: 'Ben' })).toBeVisible();
  await expect(rows.filter({ hasText: 'Hunter' }).locator('.rd-dmg'), 'my damage reached the board').not.toHaveText('0');
  await expect(panel.getByTestId(RAID_TID.part('plating'))).toHaveClass(/broken/);

  await panel.getByTestId(RAID_TID.claimAll).click();
  await expect(page.getByTestId(RAID_TID.toast)).toContainText('Claimed');
  await expect(panel.getByTestId(RAID_TID.claimAll)).toHaveCount(0);
  expect(host.m.claims).toBe(1);
});

test('@raid without a host the panel explains itself and makes no requests', async ({ page }) => {
  let calls = 0;
  await page.route('**/__raid/**', (r) => { calls++; return r.fulfill({ status: 404, body: '{}' }); });
  await gotoGame(page);
  await openRaid(page);
  await expect(page.getByTestId(RAID_TID.note)).toBeVisible();
  expect(calls).toBe(0);
});
