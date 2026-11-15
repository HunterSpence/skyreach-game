/**
 * @ranks: the Ranks tab against a MOCKED host. Written against the tab id `tab-ranks` (slice-panels2) and the ids in app/social-client.ts
 * (RANKS_TID); it runs after integration, at all four sizes. Covers the Olympic podium (gold centre and tallest, silver left, bronze right,
 * by bounding box), class labels from the data, "Open spot" for empty steps, metric chips reordering the board, the ranked list from #4,
 * the Clans podium, the rename flow (too short, 409 taken, success), text-only rendering of host strings, the pinned own row, no overlaps
 * and no horizontal overflow, and that the best floor is posted. The fixture fails any console / page error.
 */
import type { Page, Route, TestInfo } from '@playwright/test';
import { artifact, countFetches, expect, fetches, gotoGame, holdAnimations, resumeAnimations, S, settled, test, openTab } from './fixture';
import { CARD_TID, METRICS, RANKS_TID } from '../../src/app/social-client';

test.use({ serviceWorkers: 'block' }); // the PROD service worker would bypass page.route

interface P { team?: { classId: string; allies: string[]; pet: string | null; route: string | null; setId?: string | null }; name: string; tag: string | null; cls: string; bestFloor: number; totalFloors: number; reforges: number; bossKills: number; maxCombo: number; playSeconds: number }
const PLAYERS: P[] = [
  { team: { classId: 'seeker', allies: ['crew2', 'crew4'], pet: 'dragon-sky', route: 'gold-run' }, name: 'Joe', tag: 'SKY', cls: 'seeker', bestFloor: 142, totalFloors: 900, reforges: 2, bossKills: 30, maxCombo: 55, playSeconds: 40_000 },
  { team: { classId: 'captain', allies: ['crew3', 'crew5'], pet: null, route: null }, name: 'Amy', tag: null, cls: 'captain', bestFloor: 98, totalFloors: 1500, reforges: 6, bossKills: 12, maxCombo: 90, playSeconds: 90_000 },
  { team: { classId: 'stormcaller', allies: ['crew1', 'crew4'], pet: null, route: null, setId: 'iron-set' }, name: 'Zed Prime', tag: 'ZED', cls: 'stormcaller', bestFloor: 77, totalFloors: 400, reforges: 1, bossKills: 44, maxCombo: 20, playSeconds: 12_000 },
  { team: { classId: 'breaker', allies: ['crew1', 'crew2'], pet: 'dragon-drake', route: 'wind-ridge' }, name: 'Maya', tag: 'STM', cls: 'breaker', bestFloor: 60, totalFloors: 800, reforges: 4, bossKills: 9, maxCombo: 70, playSeconds: 70_000 },
  { team: { classId: 'seeker', allies: ['crew4'], pet: 'dragon-hatchling', route: null }, name: 'Ravi', tag: null, cls: 'seeker', bestFloor: 51, totalFloors: 300, reforges: 0, bossKills: 5, maxCombo: 10, playSeconds: 5_000 },
  { team: { classId: 'breaker', allies: ['crew1', 'crew2'], pet: 'dragon-egg', route: 'tap-crit' }, name: 'Me', tag: null, cls: 'breaker', bestFloor: 44, totalFloors: 250, reforges: 0, bossKills: 3, maxCombo: 15, playSeconds: 8_000 },
];
const LABEL: Record<string, string> = { seeker: 'Seeker', captain: 'Captain', stormcaller: 'Stormcaller', breaker: 'Breaker' };

interface Host { players: P[]; clans: unknown[]; name: string; hits: Record<string, number>; renames: string[]; scores: Record<string, number>[]; taken: string[]; version: number; notModified: number; set(players: P[]): void }

async function mockHost(page: Page, over: Partial<Host> = {}): Promise<Host> {
  const host: Host = { players: PLAYERS, clans: [], name: 'Me', hits: {}, renames: [], scores: [], taken: ['amy'], version: 1, notModified: 0, set(players) { host.players = players; host.version++; }, ...over };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/\/__(chat|profile|clan|leaderboard|score|mail)(\?|\/|$)/, async (route) => {
    const req = route.request(), url = new URL(req.url()), name = url.pathname.slice(3).split('/')[0];
    host.hits[name] = (host.hits[name] ?? 0) + 1;
    if (name === 'chat') return json(route, 200, { player: 'me', msgs: [] });
    if (name === 'clan') return json(route, 200, { clan: null, invites: [] });
    if (name === 'mail') return json(route, 200, { serverTime: Date.now(), gifts: [], sentTo: [], sentToday: 0, limit: 5 });
    if (name === 'score') { host.scores.push(JSON.parse(req.postData() ?? '{}') as Record<string, number>); return json(route, 200, { accepted: true, bestFloor: 1 }); }
    if (name === 'profile') {
      if (req.method() === 'GET') return json(route, 200, { player: 'me', displayName: host.name, tag: null });
      const dn = (JSON.parse(req.postData() ?? '{}') as { displayName: string }).displayName;
      host.renames.push(dn);
      if (host.taken.includes(dn.toLowerCase())) return json(route, 409, { error: 'taken' });
      host.name = dn;
      return json(route, 200, { displayName: dn });
    }
    // leaderboard: with an ETag, like the host (the version moves when a test changes the data)
    const etag = `W/"${host.version}.${url.searchParams.get('view') ?? url.searchParams.get('metric') ?? 'bestFloor'}"`;
    // Playwright cannot fulfil a 304 ("redirect status"): an unchanged board is the same body under the same ETag (the client's 304 path
    // is unit-tested in social.test.ts); the count of conditional hits is what this spec measures
    const unchanged = req.headers()['if-none-match'] === etag;
    if (unchanged) host.notModified++;
    const jsonTag = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', headers: { etag }, body: JSON.stringify(body) });
    if (url.searchParams.get('view') === 'clans') return jsonTag(200, { serverTime: Date.now(), me: null, rival: null, rows: host.clans });
    const metric = (url.searchParams.get('metric') === 'duelRating' ? 'bestFloor' : url.searchParams.get('metric') ?? 'bestFloor') as keyof P;
    const sorted = host.players.filter((p) => (p[metric] as number) > 0).sort((a, b) => (b[metric] as number) - (a[metric] as number));
    const rows = sorted.map((p, i) => ({ rank: i + 1, displayName: p.name, tag: p.tag, value: p[metric], bestFloor: p.bestFloor, classId: p.cls, team: p.team ?? null, updatedAt: Date.now() - 12_000 }));
    const mine = rows.find((r) => r.displayName === 'Me');
    const above = mine ? rows[mine.rank - 2] : undefined;
    return jsonTag(200, { metric, serverTime: Date.now(), me: mine ? { ...mine, ...PLAYERS.find((p) => p.name === 'Me'), summitLevel: 0 } : null, rival: above && mine ? { displayName: above.displayName, tag: above.tag, value: above.value, gap: (above.value as number) - (mine.value as number) } : null, rows });
  });
  return host;
}

async function openRanks(page: Page): Promise<void> {
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'ranks');
  await expect(page.getByTestId(RANKS_TID.panel)).toBeVisible();
  await expect(page.getByTestId(RANKS_TID.podium)).toBeVisible();
}
const step = (page: Page, r: 1 | 2 | 3) => page.getByTestId(RANKS_TID.podiumStep(r));
async function boxes(page: Page) {
  const [g, s, b] = await Promise.all([1, 2, 3].map((r) => step(page, r as 1 | 2 | 3).boundingBox()));
  return { g: g!, s: s!, b: b! };
}
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
async function shot(page: Page, info: TestInfo, name: string): Promise<void> { await settled(page); await page.screenshot({ path: artifact(info, 'ranks', `${name}-${info.project.name}.png`) }); }
/** The podium entrance (data-play, PLAY_MS) is over and every row has landed. */
async function entranceOver(page: Page): Promise<void> {
  await expect(page.locator('.pd[data-play]')).toHaveCount(0, { timeout: 8000 });
  await settled(page);
}

test('@ranks the podium: gold in the centre and tallest, silver left, bronze right; names, values and classes from the data', async ({ page }, info) => {
  await mockHost(page);
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'ranks');
  await expect(step(page, 1)).toBeVisible();
  await holdAnimations(page, 450); // mid-entrance: blocks rising, plates not in yet (held there, so the frame is the same every run)
  await page.screenshot({ path: artifact(info, 'ranks', `podium-anim-${info.project.name}.png`) });
  await resumeAnimations(page);
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Joe', { timeout: 5000 });
  await entranceOver(page);
  const { g, s, b } = await boxes(page);
  expect(s.x + s.width / 2, 'silver is left of gold').toBeLessThan(g.x + g.width / 2);
  expect(g.x + g.width / 2, 'gold is left of bronze').toBeLessThan(b.x + b.width / 2);
  expect(Math.abs(g.x + g.width / 2 - 201), 'gold is centred (402 px wide viewport or the panel centre)').toBeLessThan(40);
  expect(g.height, 'gold is the tallest step').toBeGreaterThan(s.height);
  expect(s.height, 'silver is taller than bronze').toBeGreaterThan(b.height);
  for (const [r, who, tag, cls] of [[1, 'Joe', 'SKY', 'seeker'], [2, 'Amy', '', 'captain'], [3, 'Zed Prime', 'ZED', 'stormcaller']] as const) {
    const plate = step(page, r).locator('.pd-plate');
    await expect(plate).toContainText(who);
    await expect(plate).toContainText(LABEL[cls]);
    if (tag) await expect(plate).toContainText(`[${tag}]`);
    await expect(step(page, r).locator('.rk-badge')).toHaveAttribute('data-class', cls);
  }
  await expect(step(page, 1).locator('.pd-plate')).toContainText('142');
  await shot(page, info, 'podium-rest');
});

test('@ranks the list from #4 has a class badge and label on every row; the podium, the list and the page never overlap or overflow', async ({ page }, info) => {
  await mockHost(page);
  await openRanks(page);
  await entranceOver(page);
  const rows = page.getByTestId(RANKS_TID.row);
  await expect(rows).toHaveCount(PLAYERS.length - 3);
  for (let i = 0; i < PLAYERS.length - 3; i++) {
    const p = PLAYERS[i + 3];
    await expect(rows.nth(i)).toContainText(p.name);
    await expect(rows.nth(i)).toContainText(LABEL[p.cls]);
    await expect(rows.nth(i)).toHaveAttribute('data-class', p.cls);
  }
  const { g, s, b } = await boxes(page);
  expect(overlaps(g, s) || overlaps(g, b) || overlaps(s, b), 'podium steps overlap').toBe(false);
  const first = await rows.first().boundingBox();
  expect(first!.y, 'the list starts below the podium').toBeGreaterThanOrEqual(Math.max(g.y + g.height, s.y + s.height, b.y + b.height) - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(await page.locator('.rk-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await shot(page, info, 'list');
});

test('@ranks switching metrics reorders the board and the podium', async ({ page }) => {
  await mockHost(page);
  await openRanks(page);
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Joe');
  await page.getByTestId(RANKS_TID.metric('reforges')).click();
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Amy');
  await expect(step(page, 2).locator('.pd-plate')).toContainText('Maya');
  await page.getByTestId(RANKS_TID.metric('maxCombo')).click();
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Amy');
  await expect(step(page, 2).locator('.pd-plate')).toContainText('Maya');
  await page.getByTestId(RANKS_TID.metric('playSeconds')).click();
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Amy');
  await expect(step(page, 1).locator('.pd-plate')).toContainText('25 h'); // 90,000 s
  await page.getByTestId(RANKS_TID.metric('bossKills')).click();
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Zed Prime');
  expect(METRICS.map((m) => m.id)).toContain('duelRating');
  for (const m of METRICS) await expect(page.getByTestId(RANKS_TID.metric(m.id))).toBeVisible();
});

test('@ranks fewer than three players: the empty steps say "Open spot"; a metric nobody has is all open', async ({ page }) => {
  await mockHost(page, { players: PLAYERS.slice(0, 1) });
  await openRanks(page);
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Joe');
  await expect(step(page, 2)).toContainText('Open spot');
  await expect(step(page, 3)).toContainText('Open spot');
  await page.getByTestId(RANKS_TID.metric('trophyScore')).click();
  for (const r of [1, 2, 3] as const) await expect(step(page, r)).toContainText('Open spot');
  await expect(page.getByTestId(RANKS_TID.panel)).toContainText('Nobody is on the Trophies board yet');
});

test('@ranks the Clans view has the same podium with clan names, tags and member counts', async ({ page }, info) => {
  await mockHost(page, { clans: [
    { rank: 1, name: 'Zed Gang', tag: 'ZED', members: 5, bestFloor: 77, totalFloors: 300 },
    { rank: 2, name: 'Sky Climbers', tag: 'SKY', members: 3, bestFloor: 142, totalFloors: 250 },
    { rank: 3, name: 'Storm Chasers', tag: 'STM', members: 1, bestFloor: 60, totalFloors: 60 },
    { rank: 4, name: 'Late Comers', tag: 'LAT', members: 2, bestFloor: 10, totalFloors: 12 },
  ] });
  await openRanks(page);
  await page.getByTestId(RANKS_TID.segClans).click();
  await expect(step(page, 1).locator('.pd-plate')).toContainText('[ZED] Zed Gang');
  await expect(step(page, 1).locator('.pd-plate')).toContainText('5 members');
  await expect(step(page, 2).locator('.pd-plate')).toContainText('[SKY] Sky Climbers');
  await expect(step(page, 3).locator('.pd-plate')).toContainText('1 member');
  await expect(page.getByTestId(RANKS_TID.row)).toHaveCount(1);
  await expect(page.getByTestId(RANKS_TID.row).first()).toContainText('Late Comers');
  await expect(page.getByTestId(RANKS_TID.metric('maxCombo'))).toBeHidden(); // metrics are for players
  const { g, s, b } = await boxes(page);
  expect(s.x).toBeLessThan(g.x);
  expect(g.x).toBeLessThan(b.x);
  await entranceOver(page);
  await shot(page, info, 'clans');
});

test('@ranks the rename flow: too short, taken (409), then success; the shown name updates', async ({ page, allow }, info) => {
  allow.push({ url: /\/__profile/, text: /409/ }); // the mocked host answers 409 for a taken name on purpose; WebKit logs that response
  const host = await mockHost(page);
  await openRanks(page);
  await expect(page.getByTestId(RANKS_TID.nameShown)).toHaveText('Me');
  await page.getByTestId(RANKS_TID.nameEdit).click();
  await page.getByTestId(RANKS_TID.nameInput).fill('a');
  await page.getByTestId(RANKS_TID.nameSave).click();
  await expect(page.getByTestId(RANKS_TID.nameMsg)).toContainText('Too short');
  expect(host.renames, 'a too-short name never leaves the client').toEqual([]);
  await page.getByTestId(RANKS_TID.nameInput).fill('bad<name>');
  await page.getByTestId(RANKS_TID.nameSave).click();
  await expect(page.getByTestId(RANKS_TID.nameMsg)).toContainText('letters, numbers');
  await page.getByTestId(RANKS_TID.nameInput).fill('Amy');
  await page.getByTestId(RANKS_TID.nameSave).click();
  await expect(page.getByTestId(RANKS_TID.nameMsg)).toContainText('taken');
  await shot(page, info, 'rename-taken');
  await page.getByTestId(RANKS_TID.nameInput).fill('Sky Hunter');
  await page.getByTestId(RANKS_TID.nameSave).click();
  await expect(page.getByTestId(RANKS_TID.nameShown)).toHaveText('Sky Hunter');
  await expect(page.getByTestId(RANKS_TID.nameInput)).toBeHidden();
  expect(host.renames).toEqual(['Amy', 'Sky Hunter']);
});

test('@ranks host strings are shown as text: markup in a name or clan tag never becomes elements and never runs', async ({ page }) => {
  await mockHost(page, { players: [{ ...PLAYERS[0], name: '<img src=x onerror="window.__x=1">', tag: '<b>' }, ...PLAYERS.slice(1)] });
  await openRanks(page);
  await expect(step(page, 1).locator('.pd-plate')).toContainText('<img src=x onerror="window.__x=1">');
  expect(await page.locator('.ranks img, .ranks b').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
});

test('@ranks my row is pinned in view when I am outside the top list; "Updated Xs ago" shows', async ({ page }) => {
  const many: P[] = Array.from({ length: 30 }, (_, i) => ({ ...PLAYERS[1], name: `Climber${i}`, tag: null, bestFloor: 500 - i }));
  await mockHost(page, { players: [...many, PLAYERS[5]] });
  await openRanks(page);
  await expect(page.getByTestId(RANKS_TID.updated)).toContainText('Updated');
  const me = page.locator('[data-testid="ranks-row"][data-me="1"]');
  await expect(me).toBeVisible();
  const box = await me.boundingBox(), body = await page.locator('.rk-body').boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(body!.y + body!.height + 1);
  expect(box!.y).toBeGreaterThanOrEqual(body!.y);
});

test('@ranks the best floor is posted to the host', async ({ page }) => {
  const host = await mockHost(page);
  await openRanks(page);
  await S.setFloor(page, 25);
  await expect.poll(() => host.scores.at(-1)?.bestFloor, { timeout: 15_000 }).toBeGreaterThanOrEqual(25);
});

test('@ranks ranks off: a clear note and no request to the host', async ({ page }) => {
  const host = await mockHost(page);
  await countFetches(page, /\/__(chat|profile|clan|leaderboard|score|player|mail)(\?|\/|$)/); // the mock host's routes
  await gotoGame(page, { clock: true }); // no &chat=1 in test mode: enabled false
  await openTab(page, 'ranks');
  await expect(page.getByTestId(RANKS_TID.note)).toContainText('shared Skyreach link');
  await page.clock.fastForward(12_000); // past the live board's 5 s poll: each due timer fires once (runFor also runs ~750 game frames: ~50 s)
  expect(await fetches(page), 'fetches to the host').toBe(0);
  expect(host.hits).toEqual({});
});

test('@ranks tapping a podium plate or a list row opens the player card; Challenge is not on my own card', async ({ page }, info) => {
  await mockHost(page);
  await openRanks(page);
  await step(page, 1).locator('.pd-plate').click();
  const card = page.getByTestId(CARD_TID.card);
  await expect(card).toBeVisible();
  await expect(page.getByTestId(CARD_TID.name)).toHaveText('[SKY] Joe');
  await expect(card).toContainText('Seeker');
  await expect(page.getByTestId(CARD_TID.info)).toContainText('Best floor 142');
  await expect(page.getByTestId(CARD_TID.challenge)).toBeVisible();
  await shot(page, info, 'player-card');
  await page.getByTestId(CARD_TID.close).click();
  await expect(card).toBeHidden();
  await page.getByTestId(RANKS_TID.row).filter({ hasText: 'Ravi' }).click();
  await expect(page.getByTestId(CARD_TID.name)).toHaveText('Ravi');
  await page.keyboard.press('Escape');
  await page.locator('[data-testid="ranks-row"][data-me="1"]').click();
  await expect(page.getByTestId(CARD_TID.name)).toHaveText('Me');
  await expect(page.getByTestId(CARD_TID.challenge)).toHaveCount(0);
});

test('@ranks the rival line says who is directly above me and by how much', async ({ page }) => {
  await mockHost(page);
  await openRanks(page);
  await expect(page.getByTestId(RANKS_TID.rival)).toHaveText('Next: Ravi +7 floors'); // Me 44, Ravi 51
  await page.getByTestId(RANKS_TID.metric('reforges')).click(); // I have 0 reforges: not on that board, so no rival
  await expect(page.getByTestId(RANKS_TID.rival)).toHaveText('');
});

const ARCH: Record<string, string> = { Joe: 'Gilded Winds', Amy: 'Skyhunters', 'Zed Prime': 'Warband', Maya: 'Bulwark', Ravi: 'Wildheart', Me: 'Stormblade' };
const lineupRows = (page: Page) => page.locator('.rk-row.lineup[data-name]');

test('@ranks lineup rows: the team as portraits left to right, name and value in the middle, the big ordinal rank on the right', async ({ page }, info) => {
  await mockHost(page);
  await openRanks(page);
  const rows = lineupRows(page);
  await expect(rows).toHaveCount(PLAYERS.length - 3);
  for (const [i, ord] of ['4th', '5th', '6th'].entries()) {
    const row = rows.nth(i);
    await expect(row.locator('.lu-ord')).toHaveText(ord);
    expect(await row.locator('.lu-p').count(), 'climber, two ally slots, pet').toBe(4); // an empty ally slot is a silhouette
    const xs = await row.locator('.lu-p').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
    expect(xs, 'portraits are lined up left to right').toEqual([...xs].sort((a, b) => a - b));
    const [team, name, rank] = await Promise.all([row.locator('.lu-team').boundingBox(), row.locator('.lu-name').boundingBox(), row.locator('.lu-rank').boundingBox()]);
    expect(team!.x + team!.width, 'portraits sit left of the name').toBeLessThanOrEqual(name!.x + 2);
    expect(rank!.x, 'the rank is to the right of the name').toBeGreaterThanOrEqual(name!.x + name!.width - 2);
    const box = await row.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(70);
    expect(box!.height).toBeLessThanOrEqual(96);
  }
  await expect(rows.nth(0).locator('.lu-class')).toContainText('Breaker');
  // my own row is sticky at the board's foot (ranks.css .rk-row.lineup[data-me]): it rides over the others when the list is longer than the
  // board, by design; the rest never overlap
  const all = await rows.evaluateAll((els) => els.filter((e) => !(e as HTMLElement).dataset.me).map((e) => e.getBoundingClientRect()));
  for (let i = 1; i < all.length; i++) expect(all[i].top, 'rows do not overlap').toBeGreaterThanOrEqual(all[i - 1].bottom - 0.5);
  expect(await page.locator('.rk-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await shot(page, info, 'lineup');
});

test('@ranks banners differ per team archetype, each row has an archetype ribbon, tapping it shows the team', async ({ page }) => {
  await mockHost(page);
  await openRanks(page);
  await page.getByTestId(RANKS_TID.podiumToggle).click(); // podium collapsed: #1-#3 are rows too
  const rows = lineupRows(page);
  await expect(rows).toHaveCount(PLAYERS.length);
  const seen = new Map<string, string>();
  for (const [i, p] of PLAYERS.entries()) {
    const row = rows.nth(i);
    await expect(row).toHaveAttribute('data-name', p.name);
    await expect(row.getByTestId(RANKS_TID.ribbon)).toHaveText(ARCH[p.name]);
    seen.set(await row.getAttribute('data-arch') ?? '', await row.evaluate((e) => getComputedStyle(e).getPropertyValue('--b1').trim() + getComputedStyle(e).getPropertyValue('--b2').trim()));
  }
  expect(seen.size, 'six different archetypes').toBe(6);
  expect(new Set(seen.values()).size, 'six different colourways').toBe(6);
  await expect(rows.nth(0).locator('.lu-ord')).toHaveText('1st');
  await expect(rows.nth(0).locator('.lu-rank')).toHaveClass(/m-gold/);
  await expect(rows.nth(1).locator('.lu-rank')).toHaveClass(/m-silver/);
  await expect(rows.nth(2).locator('.lu-rank')).toHaveClass(/m-bronze/);
  await rows.nth(4).getByTestId(RANKS_TID.ribbon).click(); // Ravi
  const card = page.getByTestId(RANKS_TID.teamCard);
  await expect(card).toContainText('Wildheart');
  await expect(card).toContainText('Crew4');
  await expect(card).toContainText('Dragon Hatchling');
  await expect(page.getByTestId(CARD_TID.card)).toHaveCount(0); // the ribbon does not also open the player card
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
});

test('@ranks live: an unchanged board is answered 304 and redraws nothing; a rank swap slides the rows, flashes a chip and settles in the right order', async ({ page }) => {
  const host = await mockHost(page);
  await openRanks(page);
  await entranceOver(page);
  const text0 = await page.getByTestId(RANKS_TID.updated).innerText();
  await expect(page.getByTestId(RANKS_TID.updated), '"updated Xs ago" ticks live (once "just now" has passed)').not.toHaveText(text0, { timeout: 15_000 });
  // idle: 304s and zero DOM mutations in the board
  const before = host.notModified;
  const mutations = await page.evaluate(() => new Promise<number>((res) => { let n = 0; const mo = new MutationObserver((r) => { n += r.length; }); mo.observe(document.querySelector('.rk-boards')!, { subtree: true, childList: true, attributes: true, characterData: true }); setTimeout(() => { mo.disconnect(); res(n); }, 11_000); }));
  expect(host.notModified - before, 'two polls in 11 s, both 304').toBeGreaterThanOrEqual(2);
  expect(mutations, 'an unchanged board redraws nothing').toBe(0);
  // swap #4 (Maya 60) and #5 (Ravi 51): Ravi jumps to 70
  host.set(PLAYERS.map((p) => (p.name === 'Ravi' ? { ...p, bestFloor: 70 } : p)));
  await expect.poll(() => lineupRows(page).first().getAttribute('data-name'), { timeout: 9000 }).toBe('Ravi');
  await expect(page.getByTestId(RANKS_TID.delta).first()).toBeVisible();
  expect(await page.getByTestId(RANKS_TID.delta).allInnerTexts()).toEqual(expect.arrayContaining(['\u25b21', '\u25bc1']));
  await expect(page.locator('.rk-row.rk-up')).toHaveCount(1);
  await expect(page.locator('.rk-row.rk-down')).toHaveCount(1);
  // the slide has settled: the FLIP start offsets are cleared on the next frame, then the 0.55 s transform transition runs out
  await expect.poll(() => lineupRows(page).evaluateAll((els) => els.every((e) => !(e as HTMLElement).style.transform)), { message: 'the FLIP slide started' }).toBe(true);
  await settled(page);
  const order = await lineupRows(page).evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.rank}:${(e as HTMLElement).dataset.name}:${(e as HTMLElement).style.transform}`));
  expect(order.map((o) => o.split(':').slice(0, 2).join(':'))).toEqual(['4:Ravi', '5:Maya', '6:Me']);
  expect(order.every((o) => o.endsWith(':')), 'no row is left mid-slide').toBe(true);
  const ys = await lineupRows(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
});

test('@ranks a new #1 triggers the podium entrance again (confetti)', async ({ page }) => {
  const host = await mockHost(page);
  await openRanks(page);
  await entranceOver(page); // the first entrance is over
  await expect(page.locator('.pd-conf')).toHaveCount(0);
  host.set(PLAYERS.map((p) => (p.name === 'Amy' ? { ...p, bestFloor: 500 } : p)));
  await expect(step(page, 1).locator('.pd-plate')).toContainText('Amy', { timeout: 9000 });
  expect(await page.locator('.pd-conf').count()).toBeGreaterThan(5);
  await expect(page.locator('.pd[data-play]')).toHaveCount(1);
});

test('@ranks the podium can be hidden: rows start at #1; the choice is remembered', async ({ page }) => {
  await mockHost(page);
  await openRanks(page);
  await page.getByTestId(RANKS_TID.podiumToggle).click();
  await expect(page.getByTestId(RANKS_TID.podium)).toHaveCount(0);
  await expect(lineupRows(page)).toHaveCount(PLAYERS.length);
  await page.reload();
  await openTab(page, 'ranks');
  await expect(lineupRows(page).first().locator('.lu-ord')).toHaveText('1st');
});

// QA D25 (55dc90c): on a wide screen the drawer sheet is a phone-width left column (clamp(360px, 24vw, 460px)), so the party and the
// Guard stay in view; the board fills that column instead of the old centred 760 px sheet
test('@ranks desktop width (1440x900): the board fills the left-column sheet, the fight stays in view, nothing overlaps', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-402', 'one desktop run is enough');
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockHost(page);
  await openRanks(page);
  await entranceOver(page);
  const rows = lineupRows(page);
  const rects = await rows.evaluateAll((els) => els.filter((e) => !(e as HTMLElement).dataset.me).map((e) => e.getBoundingClientRect())); // my sticky row aside
  const sheet = (await page.getByTestId(RANKS_TID.panel).boundingBox())!;
  expect(sheet.x + sheet.width, 'the sheet is a left column: the fight stays in view').toBeLessThanOrEqual(1440 * 0.4);
  expect(rects[0].width, 'a row fills the column').toBeGreaterThanOrEqual(sheet.width * 0.8);
  for (const r of rects) expect(r.right, 'rows stay inside the sheet').toBeLessThanOrEqual(sheet.x + sheet.width + 0.5);
  for (let i = 1; i < rects.length; i++) expect(rects[i].top).toBeGreaterThanOrEqual(rects[i - 1].bottom - 0.5);
  const { g, s, b } = await boxes(page);
  expect(s.x < g.x && g.x < b.x).toBe(true);
  await shot(page, info, 'desktop');
});

