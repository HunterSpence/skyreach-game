/**
 * @identity (slice-identity): portraits, titles, name colours and rank / season frames on every social surface, against a MOCKED host,
 * on the dev-only identity-lab.html (run: npx playwright test -c playwright.identity.config.ts). Checks: the frame per board place
 * (#1 Zenith, #2 Moonsilver, #3 Emberbronze, 4-10 Skysteel, else the kept season frame), the title under the name, the portrait in chat,
 * the Arena's framed rows + pick-a-rival cards + season strip, the duel's Crosswinds VS banners and framed HUD corners (never over the
 * fighters), the Titles & Portraits screen, and 0 overlaps / no horizontal overflow at 375-440 px and 1440x900. Screenshots go to
 * C:/Users/Hunter/games/idle-climber-wt/scratch/identity/shots/.
 */
import type { Page, Route, TestInfo } from '@playwright/test';
import { animDone, expect, settled, test } from './fixture';

const SHOTS = 'C:/Users/Hunter/games/idle-climber-wt/scratch/identity/shots';
const NOW = Date.now();
type Id = { portraitId: string | null; titleId: string | null; nameColorId: string | null; seasonFrameId: string | null };
const id = (portraitId: string | null, titleId: string | null, nameColorId: string | null = null, seasonFrameId: string | null = null): Id => ({ portraitId, titleId, nameColorId, seasonFrameId });
const ME: Id = id('boss-6', 'bane-6', 'ember', 's1-tempest');
const NAMES = ['Joe', 'Amy', 'Zed Prime', 'Maya', 'Ravi', 'Maximiliana Sky', 'Kit', 'Oona', 'Brannoc', 'Lumi', 'Tess', 'Gale Rider'];
const IDS: (Id | null)[] = [
  id('boss-12', 'bane-12', 'aurora'), id('pet-dragon-sky', 'tr-slayer-4', 'ember'), id(null, 'parry-adept'), id('ally-crew2', 'chainweaver'), null,
  id('boss-3', 'facet-scholar', 'sky'), null, id('class-captain', 'hot-hand'), null, id('ally-crew4', 'goldglint'), null, id(null, 'gale-duelist', null, 's1-gale'),
];
const CLASSES = ['seeker', 'captain', 'stormcaller', 'breaker'];
const rows = NAMES.map((n, i) => ({ rank: i + 1, displayName: n, tag: i % 3 === 0 ? 'SKY' : null, value: 300 - i * 13, bestFloor: 300 - i * 13, classId: CLASSES[i % 4], updatedAt: NOW - 9000,
  team: { classId: CLASSES[i % 4], allies: ['crew1', 'crew3', 'crew2', 'crew5'].slice(i % 2, (i % 2) + 2), pet: i % 3 ? 'dragon-hatchling' : null, route: i === 0 ? 'gold-run' : null }, ident: IDS[i] }));
const meRow = { rank: 18, displayName: 'Me', tag: 'SKY', value: 88, bestFloor: 88, classId: 'breaker', updatedAt: NOW - 5000, team: { classId: 'breaker', allies: ['crew1', 'crew2'], pet: 'dragon-sky', route: null }, ident: ME, summitLevel: 0 };
const pvpCard = (i: number, rating: number, rank: number | null, online = true) => ({ name: NAMES[i], classId: CLASSES[i % 4], rating, w: 5, l: 3, d: 0, bestFloor: 120, online, ghostWagers: true, hasGhost: true,
  cover: { gold: 9000, glimmer: 0, keys: 2, gems: {} }, power: 100 + i * 15, ident: IDS[i], rank, peak: rating, streak: i === 1 ? 4 : 0, crew: ['crew1', 'crew3'] });
const PVP_PLAYERS = [pvpCard(0, 1420, 1), pvpCard(1, 1310, 2), pvpCard(2, 1255, 4), pvpCard(3, 1190, 5, false), pvpCard(11, 1000, null)];
const sync = () => ({ now: Date.now(), me: { name: 'Me', rating: 1240, w: 9, l: 4, d: 1, unpaid: false, ghostWagers: false, escrow: [], hasSnapshot: true, rank: 3, peak: 1280, streak: 2, bestStreak: 4,
  awards: [{ season: 1, tier: 'tempest', place: 2, peak: 1280 }], season: { n: 2, startsAt: NOW - 9 * 86_400_000, endsAt: NOW + 5 * 86_400_000 + 3_600_000 * 7, peak: 1262, games: 14, tier: 'tempest' } },
  incoming: [], outgoing: [], duel: null, settlements: [], notices: [], history: [] });
const CHAT = [
  { id: 1, at: NOW - 600_000, player: 'joe', displayName: 'Joe', tag: 'SKY', text: 'Zenith again, catch me if you can', ident: IDS[0] },
  { id: 2, at: NOW - 400_000, player: 'amy', displayName: 'Amy', tag: null, text: 'Guardianbane looks good on me', ident: IDS[1] },
  { id: 3, at: NOW - 300_000, player: 'ravi', displayName: 'Ravi', tag: null, text: '<b>not bold</b>' },
  { id: 4, at: NOW - 200_000, player: 'me', displayName: 'Me', tag: 'SKY', text: 'Duel me in the Arena, best of three', ident: ME },
  { id: 5, at: NOW - 100_000, player: 'maximiliana', displayName: 'Maximiliana Sky', tag: 'SKY', text: 'A long message that wraps onto a second line so the layout is tested with more than one line of text', ident: IDS[5] },
];

interface Host { posts: { path: string; body: unknown }[]; profile: { displayName: string; tag: string; ident: Id } }
async function mockHost(page: Page): Promise<Host> {
  const host: Host = { posts: [], profile: { displayName: 'Me', tag: 'SKY', ident: { ...ME } } };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route((u) => /^\/__/.test(u.pathname), async (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, body = req.postData() ? JSON.parse(req.postData()!) : null;
    if (req.method() === 'POST') host.posts.push({ path, body });
    if (path === '/__profile') {
      if (req.method() === 'POST') { host.profile.ident = { ...host.profile.ident, ...body }; return json(route, { displayName: host.profile.displayName, ident: host.profile.ident }); }
      return json(route, { player: 'me', ...host.profile, seasonFrames: ['s1-tempest', 's1-gale'] });
    }
    if (path === '/__clan') return json(route, { clan: null, invites: [] });
    if (path === '/__mail') return json(route, { gifts: [], sentTo: [], sentToday: 0, limit: 5 });
    if (path === '/__chat') return json(route, req.method() === 'POST' ? { msg: { id: 9, at: Date.now(), player: 'me', displayName: 'Me', tag: 'SKY', text: body.text, ident: host.profile.ident } } : { player: 'me', msgs: url.searchParams.get('after') ? [] : CHAT.map((m) => (m.player === 'me' ? { ...m, ident: host.profile.ident } : m)) }, req.method() === 'POST' ? 201 : 200);
    if (path === '/__leaderboard') {
      if (url.searchParams.get('view') === 'clans') return json(route, { serverTime: Date.now(), me: null, rival: null, rows: [] });
      return json(route, { metric: url.searchParams.get('metric') ?? 'bestFloor', serverTime: Date.now(), total: 60, rival: { displayName: 'Tess', tag: null, value: 99, gap: 11 }, me: { ...meRow, ident: host.profile.ident }, rows });
    }
    if (path === '/__player') { const i = NAMES.indexOf(url.searchParams.get('name') ?? ''); return json(route, { displayName: NAMES[Math.max(0, i)], tag: null, classId: 'seeker', bestFloor: 200, summitLevel: 0, own: false, ident: IDS[Math.max(0, i)], rank: Math.max(0, i) + 1 }); }
    if (path === '/__score') return json(route, { accepted: true, bestFloor: 44 });
    if (path === '/__time') return json(route, { now: Date.now(), tz: 'UTC' });
    if (path === '/__pvp' || path === '/__pvp/sync') return json(route, sync());
    if (path === '/__pvp/players') return url.searchParams.get('name') ? json(route, { player: PVP_PLAYERS[0] }) : json(route, { players: PVP_PLAYERS, recent: [] });
    if (path === '/__pvp/trial') return json(route, { now: Date.now(), day: '2026-11-14', trial: { day: '2026-11-14', seed: 1, hp: 3000, auraDps: 6, warden: { name: 'Warden', classId: 'breaker', crew: ['crew1'], abilities: [], power: 100, bestFloor: 0 }, sched: [] }, me: { played: false, score: null }, board: [] });
    return json(route, { ok: true });
  });
  return host;
}

type Box = { x: number; y: number; width: number; height: number };
/** Pairwise overlaps between the given parts inside every `host` (portraits inside one lineup are meant to overlap; skipped), and any
 *  part that pokes into the host's frame ring (the outer `ring` px). Returns readable offenders. */
const overlapsIn = (page: Page, host: string, parts: string, ring = 2) => page.evaluate(({ host, parts, ring }) => {
  const out: string[] = [];
  for (const h of Array.from(document.querySelectorAll<HTMLElement>(host))) {
    const hb = h.getBoundingClientRect(), framed = !!h.dataset.frame && h.dataset.frame !== 'none';
    const els = Array.from(h.querySelectorAll<HTMLElement>(parts)).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; });
    const box = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
    for (let i = 0; i < els.length; i++) {
      const a = box(els[i]);
      if (framed && (a.l < hb.left + ring - 0.5 || a.t < hb.top + ring - 0.5 || a.r > hb.right - ring + 0.5 || a.b > hb.bottom - ring + 0.5)) out.push(`${els[i].className} under the frame ring of ${h.className}`);
      for (let j = i + 1; j < els.length; j++) {
        if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
        const sameLineup = els[i].parentElement === els[j].parentElement && /lu-team|idl/.test(els[i].parentElement?.className ?? '');
        if (sameLineup) continue;
        const b = box(els[j]);
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l), oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 1 && oy > 1) out.push(`${els[i].className} x ${els[j].className} (${Math.round(ox)}x${Math.round(oy)}) in ${h.className}`);
      }
    }
  }
  return out;
}, { host, parts, ring });
/** No horizontal overflow: the document, and every panel / sheet / overlay of ours fits the viewport. */
const noHScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1
  && Array.from(document.querySelectorAll<HTMLElement>('.ranks, .chat, .arena, .ids, .pc, .pvp-sheet, .duel-top, .dvs-team')).every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= window.innerWidth + 1; }));
const shot = async (page: Page, info: TestInfo, name: string) => { await settled(page); await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` }); };
const open = async (page: Page, view: string, extra = '') => { await page.goto(`/identity-lab.html?view=${view}${extra}`); };
const phoneW = (info: TestInfo) => (info.project.use.viewport?.width ?? 402) < 700;

test('@identity leaderboard: frames by place, titles under names, chosen portraits lead the lineup; compact rows and podium; 0 overlaps', async ({ page }, info) => {
  await mockHost(page);
  await open(page, 'ranks');
  const podium = page.getByTestId('ranks-podium');
  await expect(podium).toBeVisible();
  await expect(page.getByTestId('ranks-podium-1').locator('.pd-plate')).toHaveAttribute('data-frame', 'zenith');
  await expect(page.getByTestId('ranks-podium-2').locator('.pd-plate')).toHaveAttribute('data-frame', 'moonsilver');
  await expect(page.getByTestId('ranks-podium-3').locator('.pd-plate')).toHaveAttribute('data-frame', 'emberbronze');
  await expect(page.getByTestId('ranks-podium-1').locator('.pd-title')).toHaveText('Bane of the Last Light');
  await expect(page.getByTestId('ranks-podium-1').locator('.pd-title')).toHaveAttribute('data-tier', 'prism');
  await expect(page.getByTestId('ranks-podium-1').locator('.idp')).toHaveAttribute('data-portrait', 'boss-12');
  const list = page.getByTestId('ranks-row');
  await expect(list).toHaveCount(NAMES.length - 3);
  for (let i = 0; i < NAMES.length - 3; i++) {
    const r = list.nth(i), rank = i + 4;
    if (rank <= 10 || rank === 12) await expect(r).toHaveAttribute('data-frame', rank <= 10 ? 'skysteel' : 'gale');
    else expect(await r.getAttribute('data-frame'), `rank ${rank}: no frame`).toBeNull();
  }
  await expect(list.nth(0).locator('.lu-title')).toHaveText('Chainweaver');
  await expect(list.nth(0).locator('.lu-p').first()).toHaveCSS('background-image', /crew2/); // Maya leads with her chosen ally portrait
  await expect(list.nth(2).locator('.lu-name')).toHaveCSS('color', 'rgb(127, 212, 255)'); // the Sky name colour
  const me = page.getByTestId('ranks-me');
  await expect(me).toHaveAttribute('data-frame', 'tempest'); // rank 18: no rank frame, so the equipped season frame
  await expect(page.getByTestId('ranks-top-pct')).toHaveText('Top 30%');
  // compact (Hunter + the coordinator): rows <= 76 px on phones, the podium <= 34% of the panel
  const panelH = (await page.getByTestId('ranks-panel').boundingBox())!.height, podH = (await podium.boundingBox())!.height;
  expect(podH, `podium ${podH} px of a ${panelH} px panel`).toBeLessThanOrEqual(panelH * 0.34);
  if (phoneW(info)) for (const h of await list.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeLessThanOrEqual(76);
  const parts = '.lu-name, .lu-title, .lu-val, .lu-ribbon, .lu-ord, .lu-p, .idf-crest, .lu-delta';
  expect(await overlapsIn(page, '.rk-row.lineup', parts, 3)).toEqual([]);
  expect(await overlapsIn(page, '.pd-plate', '.pd-name, .pd-val, .pd-title, .pd-class, .idp, .rk-badge', 3)).toEqual([]);
  expect(await noHScroll(page)).toBe(true);
  await shot(page, info, 'leaderboard');
  // podium off: #1-#3 move into the list with their frames, and #1 carries the Zenith crest beside its ordinal
  await page.getByTestId('ranks-podium-toggle').click();
  await expect(list.first()).toHaveAttribute('data-frame', 'zenith');
  await expect(list.nth(1)).toHaveAttribute('data-frame', 'moonsilver');
  await expect(list.nth(2)).toHaveAttribute('data-frame', 'emberbronze');
  await expect(list.first().locator('.lu-rank .idf-crest')).toHaveCount(1);
  expect(await overlapsIn(page, '.rk-row.lineup', parts, 3)).toEqual([]);
  await shot(page, info, 'leaderboard-rows');
});

test('@identity chat: a portrait before every name, the title plaque, the name colour; text stays text; 0 overlaps', async ({ page }, info) => {
  await mockHost(page);
  await open(page, 'chat');
  const msgs = page.getByTestId('chat-msg');
  await expect(msgs).toHaveCount(CHAT.length);
  for (let i = 0; i < CHAT.length; i++) await expect(msgs.nth(i).locator('.chat-name .idp')).toHaveCount(1);
  await expect(msgs.nth(0).locator('.chat-title')).toHaveText('Bane of the Last Light');
  await expect(msgs.nth(1).locator('.chat-name .nm')).toHaveCSS('color', 'rgb(255, 155, 92)');
  await expect(msgs.nth(2).locator('.chat-title')).toHaveCount(0);
  await expect(msgs.nth(2).locator('.chat-text')).toHaveText('<b>not bold</b>');
  expect(await overlapsIn(page, '.chat-msg', '.chat-av, .nm, .chat-title, .chat-time, .emb-slot:not(:empty), .chat-text')).toEqual([]);
  expect(await noHScroll(page)).toBe(true);
  await shot(page, info, 'chat');
});

test('@identity Arena: framed rows with the team banner, pick-a-rival cards, the season strip, the composer plates', async ({ page }, info) => {
  await mockHost(page);
  await open(page, 'arena');
  const rowsA = page.getByTestId('arena-player');
  await expect(rowsA.first()).toBeVisible();
  const byName = (n: string) => rowsA.filter({ has: page.getByTestId('arena-player-name').getByText(n, { exact: true }) });
  await expect(byName('Joe')).toHaveAttribute('data-frame', 'zenith');
  await expect(byName('Amy')).toHaveAttribute('data-frame', 'moonsilver');
  await expect(byName('Zed Prime')).toHaveAttribute('data-frame', 'skysteel');
  await expect(byName('Gale Rider')).toHaveAttribute('data-frame', 'gale');
  await expect(byName('Joe').locator('.idt')).toHaveText('Bane of the Last Light');
  await expect(byName('Joe').locator('.idl .idp')).toHaveCount(3);
  const rivals = page.getByTestId('arena-rival');
  await expect(rivals).toHaveCount(3);
  for (const r of await rivals.all()) await expect(r.locator('.rv-risk')).toHaveText(/^(Breeze|Even|Steep|Sheer)$/);
  await expect(page.getByTestId('arena-season')).toContainText('Season 2');
  await expect(page.getByTestId('arena-season')).toContainText('Tempest');
  expect(await overlapsIn(page, '.arena-row', '.idl, .arena-row-main > b, .arena-row-main .idt, .arena-row-main small, .arena-dot, .arena-row-num, .arena-go', 3)).toEqual([]);
  expect(await overlapsIn(page, '.rv-card', '.idp, .rv-name, .rv-title, .rv-line, .rv-risk, .rv-stake', 3)).toEqual([]);
  expect(await noHScroll(page)).toBe(true);
  await shot(page, info, 'arena');
  const picked = await rivals.first().getAttribute('data-frame');
  await rivals.first().click();
  const comp = page.getByTestId('arena-composer');
  await expect(comp).toBeVisible();
  await expect(comp.locator('.idn')).toHaveCount(2);
  await expect(comp.locator('.idn').nth(1), 'the rival keeps its frame in the composer').toHaveAttribute('data-frame', picked ?? 'none');
  expect(await overlapsIn(page, '.pvp-vs .idn', '.idp, .idn-name, .idt, .idn-sub', 3)).toEqual([]);
  await shot(page, info, 'arena-composer');
});

test('@identity duel: Crosswinds VS banners framed at the screen edges, then framed HUD corners; nothing over the fighters', async ({ page }, info) => {
  await mockHost(page);
  await open(page, 'duel');
  const vs = page.getByTestId('duel-vs');
  await expect(vs).toBeVisible();
  await expect(page.getByTestId('duel-vs-them')).toHaveAttribute('data-frame', 'zenith');
  await expect(page.getByTestId('duel-vs-me')).toHaveAttribute('data-frame', 'moonsilver');
  await expect(page.getByTestId('duel-vs-them').locator('.idt')).toHaveText('Bane of the Last Light');
  await expect(page.getByTestId('duel-vs-pot')).toHaveText(/250 gold/i);
  const { width: W, height: H } = page.viewportSize()!;
  const wide = W >= 900, k = Math.min(1.7, Math.max(0.72, wide ? H / 640 : Math.min(H / 760, W / 420))), groundY = Math.round(Math.min(H - (wide ? 150 : 128), H * 0.8));
  const unitsTop = groundY - 175 * k; // the tallest fighter's head, with room for its name number pops
  await animDone(vs); // after the 320 ms slide and the 400 ms VS
  const them = (await page.getByTestId('duel-vs-them').boundingBox())!, mine = (await page.getByTestId('duel-vs-me').boundingBox())!;
  expect(them.y + them.height, 'their banner sits above the fighters').toBeLessThanOrEqual(unitsTop);
  expect(mine.y, 'my banner sits below the ground line').toBeGreaterThanOrEqual(groundY);
  expect(await overlapsIn(page, '.dvs-team', '.idl, .idn-name, .idt, .idn-sub', 3)).toEqual([]);
  await expect(page.locator('.dvs-team .idn .idp')).toHaveCount(0); // the lineup already leads with the portrait
  await shot(page, info, 'duel-vs');
  await expect(vs).toBeHidden({ timeout: 6000 }); // gone at FIGHT
  const hudMe = page.locator('.duel-side.me'), hudThem = page.locator('.duel-side.them');
  await expect(hudMe).toHaveAttribute('data-frame', 'moonsilver');
  await expect(hudThem).toHaveAttribute('data-frame', 'zenith');
  await expect(hudThem.locator('.duel-title')).toHaveText('Bane of the Last Light');
  for (const b of [await hudMe.boundingBox(), await hudThem.boundingBox()]) expect(b!.y + b!.height, 'HUD corners stay above the fighters').toBeLessThanOrEqual(unitsTop);
  await expect(hudThem.locator('.duel-name')).toContainText('Cousin Joe');
  expect(await noHScroll(page)).toBe(true);
  expect(await overlapsIn(page, '.duel-top', '.duel-side .idp, .duel-name, .duel-title, .duel-hp, .duel-hpn, .duel-timer', 3)).toEqual([]);
  await shot(page, info, 'duel-fight');
  const duelDbg = () => page.evaluate(() => (window as unknown as { __duel?: { debug(): { frameP95: number; frames: number } } }).__duel?.debug());
  await expect.poll(async () => (await duelDbg())?.frames ?? 0, { message: 'a sample of duel frames for the perf line', timeout: 20_000 }).toBeGreaterThanOrEqual(60);
  const dbg = await duelDbg();
  console.log(`[perf] ${info.project.name} duel JS p95 ${dbg?.frameP95.toFixed(2)} ms over ${dbg?.frames} frames (CPU-capped run)`);
});

test('@identity Titles & Portraits: locked items say how to earn them, equipping saves to the host and updates the chip', async ({ page }, info) => {
  const host = await mockHost(page);
  await open(page, 'identity');
  const screen = page.getByTestId('identity-screen');
  await expect(screen).toBeVisible();
  const items = screen.getByTestId('identity-item');
  await expect(items.first()).toBeVisible();
  const locked = screen.locator('.ids-item.is-locked').first();
  await expect(locked.locator('.ids-how')).toHaveText(/\S/);
  await shot(page, info, 'titles-portraits');
  await screen.locator('.ids-item[data-key="pet-dragon-sky"]').click();
  await expect.poll(() => host.posts.find((p) => p.path === '/__profile')?.body).toEqual({ portraitId: 'pet-dragon-sky' });
  await expect(screen.locator('.ids-item[data-key="pet-dragon-sky"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('identity-tab-titles').click();
  await expect(screen.locator('.ids-item[data-key="bane-1"]')).not.toHaveClass(/is-locked/);
  await expect(screen.locator('.ids-item[data-key="bane-12"]')).not.toHaveClass(/is-locked/);
  await expect(screen.locator('.ids-item[data-key="twelvefold"]')).toHaveClass(/is-locked/);
  await screen.locator('.ids-item[data-key="parry-adept"]').click();
  await expect.poll(() => host.posts.filter((p) => p.path === '/__profile').length).toBe(2);
  await expect(page.getByTestId('profile-chip').locator('.idt')).toHaveText('Parry Adept');
  expect(await overlapsIn(page, '.ids-item', '.idp, .ids-lab, .ids-how, .idt, .ids-sw, .ids-fsw')).toEqual([]);
  expect(await noHScroll(page)).toBe(true);
  await shot(page, info, 'titles-list');
  await page.getByTestId('identity-tab-frames').click();
  await expect(screen.locator('.ids-item[data-key="s1-tempest"]')).toHaveAttribute('aria-pressed', 'true');
  await shot(page, info, 'frames');
});

test('@identity player card: framed by the board place, portrait, title and name colour', async ({ page }, info) => {
  await mockHost(page);
  await open(page, 'card');
  const card = page.getByTestId('player-card');
  await expect(card).toBeVisible();
  await expect(card.locator('.pc-head')).toHaveAttribute('data-frame', 'zenith');
  await expect(card.locator('.pc-title')).toHaveText('Bane of the Last Light');
  await expect(card.getByTestId('player-card-name')).toHaveCSS('color', 'rgb(157, 255, 176)');
  expect(await overlapsIn(page, '.pc-head', '.idp, .pc-name, .pc-title, .pc-class', 3)).toEqual([]);
  await shot(page, info, 'card');
});
