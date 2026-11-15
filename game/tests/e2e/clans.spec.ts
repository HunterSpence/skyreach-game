/**
 * @clans: clans against a MOCKED, stateful host (page.route): create, invite, accept, clan chat, kick, leave, and the clan tag in chat.
 * Written against the tab ids `tab-ranks` / `tab-chat` (slice-panels2) and the ids in app/social-client.ts + app/chat-client.ts; it runs after
 * integration. The fixture fails any console / page error.
 */
import type { Page, Route } from '@playwright/test';
import { expect, gotoGame, test, openTab } from './fixture';
import { CHAT_TID } from '../../src/app/chat-client';
import { CLAN_TID, EMBLEM, EMBLEM_TID, GIFT_TID, RANKS_TID, emblemSpecOk } from '../../src/app/social-client';

test.use({ serviceWorkers: 'block' }); // the PROD service worker would bypass page.route
// The repo has no @types/node (tests/e2e/node-shim.d.ts is a minimal shim): the runtime Buffer is only used to carry bytes to and from Playwright.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const Buffer: any;

interface Member { displayName: string; role: 'owner' | 'officer' | 'member'; bestFloor: number }
interface Clan { emblem?: unknown; id: number; name: string; tag: string; owner: string; myRole: Member['role']; createdAt: number; members: Member[]; invites: { displayName: string; by: string; at: number; expiresAt: number }[] }
interface Host {
  clan: Clan | null;
  incoming: { clanId: number; name: string; tag: string; by: string; at: number; expiresAt: number }[];
  clanMsgs: { id: number; at: number; player: string; displayName: string; tag: string | null; text: string }[];
  globalMsgs: Host['clanMsgs'];
  posts: { channel: string; text: string }[];
  actions: string[];
  emblemPosts: { type: string; spec?: unknown; size?: number; magic?: string }[];
  mail: { gifts: { id: string; from: string; kind: string; amount: number }[]; sentTo: string[]; sentToday: number; limit: number };
  nextMsg: number;
}

async function mockHost(page: Page, over: Partial<Host> = {}): Promise<Host> {
  const host: Host = { clan: null, incoming: [], clanMsgs: [], globalMsgs: [], posts: [], actions: [], emblemPosts: [], mail: { gifts: [], sentTo: [], sentToday: 0, limit: 5 }, nextMsg: 1, ...over };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const me = (): Member => ({ displayName: 'Me', role: 'owner', bestFloor: 44 });
  await page.route(/\/__(chat|profile|clan|leaderboard|score|mail|gift|player)(\?|\/|$)/, async (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.slice(3), name = path.split('/')[0];
    const isImage = /^image\//.test(req.headers()['content-type'] ?? '');
    const body = req.method() === 'POST' && !isImage ? (JSON.parse(req.postData() ?? '{}') as Record<string, string | number>) : {};
    if (name === 'score') return json(route, 200, { accepted: true, bestFloor: 1 });
    if (name === 'mail') {
      if (req.method() === 'GET') return json(route, 200, { serverTime: Date.now(), ...host.mail });
      const claimed = host.mail.gifts; host.mail.gifts = []; host.actions.push('claim');
      return json(route, 200, { claimed });
    }
    if (name === 'gift') { host.actions.push(`gift:${JSON.stringify(body)}`); host.mail.sentTo.push(String(body.displayName)); host.mail.sentToday++; return json(route, 201, { sentToday: host.mail.sentToday, limit: 5 }); }
    if (name === 'player') return json(route, 200, { displayName: String(url.searchParams.get('name')), tag: null, classId: null, bestFloor: 0, summitLevel: 0, own: false });
    if (name === 'leaderboard') return json(route, 200, { metric: 'bestFloor', serverTime: Date.now(), me: null, rows: [] });
    if (name === 'profile') return json(route, 200, { player: 'me', displayName: 'Me', tag: host.clan?.tag ?? null });
    if (name === 'chat') {
      const channel = url.searchParams.get('channel') ?? 'global';
      if (channel === 'clan' && !host.clan) return json(route, 403, { error: 'no_clan' });
      const pool = channel === 'clan' ? host.clanMsgs : host.globalMsgs;
      if (req.method() === 'POST') {
        host.posts.push({ channel, text: String(body.text) });
        const m = { id: host.nextMsg++, at: Date.now(), player: 'me', displayName: 'Me', tag: host.clan?.tag ?? null, text: String(body.text) };
        pool.push(m);
        return json(route, 201, { msg: m });
      }
      const after = Number(url.searchParams.get('after') ?? 0);
      return json(route, 200, { player: 'me', msgs: after ? pool.filter((m) => m.id > after) : pool });
    }
    // clan
    const act = path.split('/')[1] ?? '';
    if (act === 'emblem' && req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
    if (req.method() === 'GET') return json(route, 200, { clan: host.clan, invites: host.incoming });
    host.actions.push(`${act || 'create'}:${JSON.stringify(body)}`);
    if (act === '') {
      host.clan = { id: 1, name: String(body.name), tag: String(body.tag), emblem: { kind: 'design', spec: { shape: 'shield', pattern: 'split', symbol: 'wings', c1: '#e0733a', c2: '#2ec4b6', c3: '#f4f1e8' } }, owner: 'Me', myRole: 'owner', createdAt: Date.now(), members: [me()], invites: [] };
      return json(route, 201, { clan: host.clan });
    }
    if (act === 'accept') {
      const inv = host.incoming[0];
      host.clan = { id: inv.clanId, name: inv.name, tag: inv.tag, owner: 'Joe', myRole: 'member', createdAt: 1, members: [{ displayName: 'Joe', role: 'owner', bestFloor: 142 }, { displayName: 'Me', role: 'member', bestFloor: 44 }], invites: [] };
      host.incoming = [];
      return json(route, 200, { clan: host.clan });
    }
    if (act === 'decline') { host.incoming = []; return json(route, 200, { ok: true }); }
    if (!host.clan) return json(route, 404, { error: 'no_clan' });
    if (act === 'emblem') {
      if (isImage) { const buf = req.postDataBuffer() ?? Buffer.alloc(0); host.emblemPosts.push({ type: req.headers()['content-type'] ?? '', size: buf.length, magic: buf.subarray(0, 4).toString('latin1') }); host.clan.emblem = { kind: 'image', url: '/__clan/emblem/aaaaaaaaaaaaaaaaaaaaaaaa?v=1' }; }
      else { host.emblemPosts.push({ type: 'application/json', spec: body.spec }); host.clan.emblem = { kind: 'design', spec: body.spec }; }
      return json(route, 200, { emblem: host.clan.emblem });
    }
    if (act === 'invite') { host.clan.invites.push({ displayName: String(body.displayName), by: 'Me', at: Date.now(), expiresAt: Date.now() + 7 * 86_400_000 }); return json(route, 201, { invite: {} }); }
    if (act === 'kick') { host.clan.members = host.clan.members.filter((m) => m.displayName !== body.displayName); return json(route, 200, { ok: true }); }
    if (act === 'promote') { for (const m of host.clan.members) if (m.displayName === body.displayName) m.role = 'officer'; return json(route, 200, { ok: true }); }
    if (act === 'leave') { host.clan = null; return json(route, 200, { ok: true, disbanded: true }); }
    return json(route, 404, { error: 'nope' });
  });
  return host;
}

async function openMyClan(page: Page): Promise<void> {
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'ranks');
  await page.getByTestId(RANKS_TID.segMine).click();
  await expect(page.getByTestId(CLAN_TID.panel)).toBeVisible();
}

test('@clans create: validation answers before a round trip; then you own the clan and your tag shows next to your name', async ({ page }) => {
  const host = await mockHost(page);
  await openMyClan(page);
  await page.getByTestId(CLAN_TID.createName).fill('ab');
  await page.getByTestId(CLAN_TID.createTag).fill('x');
  await page.getByTestId(CLAN_TID.create).click();
  await expect(page.getByTestId(CLAN_TID.msg)).toContainText('3 to 20');
  expect(host.actions).toEqual([]);
  await page.getByTestId(CLAN_TID.createName).fill('Sky Climbers');
  await page.getByTestId(CLAN_TID.createTag).fill('sky');
  await page.getByTestId(CLAN_TID.create).click();
  await expect(page.getByTestId(CLAN_TID.head)).toContainText('[SKY] Sky Climbers');
  expect(host.actions).toEqual(['create:{"name":"Sky Climbers","tag":"SKY"}']);
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(1);
  await expect(page.getByTestId(CLAN_TID.member).first()).toContainText('Owner');
  await expect(page.getByTestId(RANKS_TID.nameShown)).toHaveText('[SKY] Me');
});

test('@clans invite by name: the pending invite is listed with its expiry', async ({ page }) => {
  const host = await mockHost(page, { clan: { id: 1, name: 'Sky Climbers', tag: 'SKY', owner: 'Me', myRole: 'owner', createdAt: 1, members: [{ displayName: 'Me', role: 'owner', bestFloor: 44 }], invites: [] } });
  await openMyClan(page);
  await page.getByTestId(CLAN_TID.inviteInput).fill('Amy');
  await page.getByTestId(CLAN_TID.invite).click();
  await expect(page.getByTestId(CLAN_TID.pending)).toContainText('Amy');
  await expect(page.getByTestId(CLAN_TID.pending)).toContainText('expires in 6 d');
  expect(host.actions).toEqual(['invite:{"displayName":"Amy"}']);
});

test('@clans an incoming invite shows a banner in Ranks; accept joins, and the Clan chat channel appears', async ({ page }) => {
  const host = await mockHost(page, { incoming: [{ clanId: 7, name: 'Storm Chasers', tag: 'STM', by: 'Joe', at: Date.now(), expiresAt: Date.now() + 6 * 86_400_000 }] });
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'ranks');
  await expect(page.getByTestId(RANKS_TID.invites)).toBeVisible();
  await expect(page.getByTestId(RANKS_TID.invites)).toContainText('[STM] Storm Chasers invited you');
  await page.getByTestId(RANKS_TID.inviteAccept).click();
  await expect(page.getByTestId(RANKS_TID.invites)).toBeHidden();
  await page.getByTestId(RANKS_TID.segMine).click();
  await expect(page.getByTestId(CLAN_TID.head)).toContainText('[STM] Storm Chasers');
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(2);
  expect(host.actions).toEqual(['accept:{"clanId":7}']);
  await openTab(page, 'chat');
  await expect(page.getByTestId(CHAT_TID.chanClan)).toBeVisible();
});

test('@clans a declined invite goes away', async ({ page }) => {
  const host = await mockHost(page, { incoming: [{ clanId: 7, name: 'Storm Chasers', tag: 'STM', by: 'Joe', at: Date.now(), expiresAt: Date.now() + 86_400_000 }] });
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'ranks');
  await page.getByTestId(RANKS_TID.inviteDecline).click();
  await expect(page.getByTestId(RANKS_TID.invites)).toBeHidden();
  expect(host.actions).toEqual(['decline:{"clanId":7}']);
});

test('@clans clan chat is a separate channel: it posts with channel=clan and never mixes with Global', async ({ page }) => {
  const host = await mockHost(page, { clan: { id: 1, name: 'Sky Climbers', tag: 'SKY', owner: 'Joe', myRole: 'member', createdAt: 1, members: [{ displayName: 'Joe', role: 'owner', bestFloor: 142 }, { displayName: 'Me', role: 'member', bestFloor: 44 }], invites: [] } });
  host.globalMsgs.push({ id: 1, at: Date.now(), player: 'amy', displayName: 'Amy', tag: null, text: 'global hello' });
  host.clanMsgs.push({ id: 2, at: Date.now(), player: 'joe', displayName: 'Joe', tag: 'SKY', text: 'clan secret' });
  host.nextMsg = 3;
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'chat');
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'global hello' })).toBeVisible();
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'clan secret' })).toHaveCount(0);
  await page.getByTestId(CHAT_TID.chanClan).click();
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'clan secret' })).toBeVisible();
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'global hello' })).toHaveCount(0);
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'clan secret' })).toContainText('[SKY] Joe'); // the tag next to the name
  await page.getByTestId(CHAT_TID.input).fill('for the clan');
  await page.getByTestId(CHAT_TID.send).click();
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'for the clan' })).toContainText('[SKY] Me');
  expect(host.posts).toEqual([{ channel: 'clan', text: 'for the clan' }]);
  await page.getByTestId(CHAT_TID.chanGlobal).click();
  await expect(page.getByTestId(CHAT_TID.msg).filter({ hasText: 'for the clan' })).toHaveCount(0);
});

test('@clans the Clan channel tab exists only while you are in a clan', async ({ page }) => {
  await mockHost(page);
  await gotoGame(page, { query: 'chat=1' });
  await openTab(page, 'chat');
  await expect(page.getByTestId(CHAT_TID.chanGlobal)).toBeVisible();
  await expect(page.getByTestId(CHAT_TID.chanClan)).toBeHidden();
});

test('@clans kick: only the owner, behind a confirm; cancel keeps the member, yes removes them', async ({ page }) => {
  const host = await mockHost(page, { clan: { id: 1, name: 'Sky Climbers', tag: 'SKY', owner: 'Me', myRole: 'owner', createdAt: 1, members: [{ displayName: 'Me', role: 'owner', bestFloor: 44 }, { displayName: 'Amy', role: 'member', bestFloor: 98 }], invites: [] } });
  await openMyClan(page);
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(2);
  await page.getByTestId(CLAN_TID.kick).click();
  await expect(page.getByTestId(CLAN_TID.confirm)).toContainText('Kick Amy from Sky Climbers?');
  await page.getByTestId(CLAN_TID.confirmNo).click();
  await expect(page.getByTestId(CLAN_TID.confirm)).toBeHidden();
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(2);
  expect(host.actions).toEqual([]);
  await page.getByTestId(CLAN_TID.kick).click();
  await page.getByTestId(CLAN_TID.confirmYes).click();
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(1);
  expect(host.actions).toEqual(['kick:{"displayName":"Amy"}']);
});

test('@clans a plain member sees no kick / promote / invite controls', async ({ page }) => {
  await mockHost(page, { clan: { id: 1, name: 'Sky Climbers', tag: 'SKY', owner: 'Joe', myRole: 'member', createdAt: 1, members: [{ displayName: 'Joe', role: 'owner', bestFloor: 142 }, { displayName: 'Me', role: 'member', bestFloor: 44 }], invites: [] } });
  await openMyClan(page);
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(2);
  await expect(page.getByTestId(CLAN_TID.kick)).toHaveCount(0);
  await expect(page.getByTestId(CLAN_TID.promote)).toHaveCount(0);
  await expect(page.getByTestId(CLAN_TID.invite)).toHaveCount(0);
  await expect(page.getByTestId(CLAN_TID.leave)).toBeVisible();
});

test('@clans promote an officer, then leave: both behind a confirm; an owner alone is told the clan will be disbanded', async ({ page }) => {
  const host = await mockHost(page, { clan: { id: 1, name: 'Sky Climbers', tag: 'SKY', owner: 'Me', myRole: 'owner', createdAt: 1, members: [{ displayName: 'Me', role: 'owner', bestFloor: 44 }, { displayName: 'Amy', role: 'member', bestFloor: 98 }], invites: [] } });
  await openMyClan(page);
  await page.getByTestId(CLAN_TID.promote).click();
  await page.getByTestId(CLAN_TID.confirmYes).click();
  await expect(page.getByTestId(CLAN_TID.member).filter({ hasText: 'Amy' })).toContainText('Officer');
  await page.getByTestId(CLAN_TID.kick).click();
  await page.getByTestId(CLAN_TID.confirmYes).click();
  await expect(page.getByTestId(CLAN_TID.member)).toHaveCount(1);
  await page.getByTestId(CLAN_TID.leave).click();
  await expect(page.getByTestId(CLAN_TID.confirm)).toContainText('disbanded');
  await page.getByTestId(CLAN_TID.confirmYes).click();
  await expect(page.getByTestId(CLAN_TID.createName)).toBeVisible(); // back to the create form
  expect(host.actions.at(-1)).toBe('leave:{}');
});

test('@clans clans off: no request to the host', async ({ page }) => {
  const host = await mockHost(page);
  await gotoGame(page);
  await openTab(page, 'ranks');
  await expect(page.getByTestId(RANKS_TID.note)).toContainText('shared Skyreach link');
  expect(host.actions).toEqual([]);
});

const OWNER_CLAN: Clan = { id: 1, name: 'Sky Climbers', tag: 'SKY', emblem: { kind: 'design', spec: { shape: 'shield', pattern: 'split', symbol: 'wings', c1: '#e0733a', c2: '#2ec4b6', c3: '#f4f1e8' } }, owner: 'Me', myRole: 'owner', createdAt: 1, members: [{ displayName: 'Me', role: 'owner', bestFloor: 44 }, { displayName: 'Amy', role: 'member', bestFloor: 98 }], invites: [] };

test('@clans emblem designer: pick shape, pattern, symbol and colours with a live preview; save posts a valid spec', async ({ page }) => {
  const host = await mockHost(page, { clan: structuredClone(OWNER_CLAN) });
  await openMyClan(page);
  await expect(page.getByTestId(CLAN_TID.head).locator('.emb svg')).toHaveCount(1);
  await page.getByTestId(EMBLEM_TID.edit).click();
  await expect(page.getByTestId(EMBLEM_TID.designer)).toBeVisible();
  expect(await page.locator(`[data-testid^="emblem-shape-"]`).count()).toBe(EMBLEM.shapes.length);
  expect(await page.locator(`[data-testid^="emblem-pattern-"]`).count()).toBe(EMBLEM.patterns.length);
  expect(await page.locator(`[data-testid^="emblem-symbol-"]`).count()).toBe(EMBLEM.symbols.length);
  const before = await page.getByTestId(EMBLEM_TID.preview).innerHTML();
  await page.getByTestId(EMBLEM_TID.shape('hex')).click();
  await page.getByTestId(EMBLEM_TID.pattern('stars')).click();
  await page.getByTestId(EMBLEM_TID.symbol('wolf')).click();
  await page.getByTestId(EMBLEM_TID.colour(1)).fill('#112233');
  await expect(page.getByTestId(EMBLEM_TID.shape('hex'))).toHaveAttribute('aria-pressed', 'true');
  expect(await page.getByTestId(EMBLEM_TID.preview).innerHTML(), 'the preview follows the choices').not.toBe(before);
  await page.getByTestId(EMBLEM_TID.save).click();
  await expect(page.getByTestId(EMBLEM_TID.designer)).toBeHidden();
  expect(host.emblemPosts).toHaveLength(1);
  expect(host.emblemPosts[0].spec).toEqual({ shape: 'hex', pattern: 'stars', symbol: 'wolf', c1: '#112233', c2: '#2ec4b6', c3: '#f4f1e8' });
});

test('@clans emblem designer: Randomise gives a valid design every time; Cancel posts nothing', async ({ page }) => {
  const host = await mockHost(page, { clan: structuredClone(OWNER_CLAN) });
  await openMyClan(page);
  await page.getByTestId(EMBLEM_TID.edit).click();
  const seen = new Set<string>();
  for (let i = 0; i < 6; i++) { await page.getByTestId(EMBLEM_TID.random).click(); seen.add(await page.getByTestId(EMBLEM_TID.preview).innerHTML()); }
  expect(seen.size).toBeGreaterThan(1);
  await page.getByTestId(EMBLEM_TID.save).click();
  await expect(page.getByTestId(EMBLEM_TID.designer)).toBeHidden();
  expect(emblemSpecOk(host.emblemPosts[0].spec as never)).toBe(true);
  await page.getByTestId(EMBLEM_TID.edit).click();
  await page.getByTestId(EMBLEM_TID.cancel).click();
  expect(host.emblemPosts).toHaveLength(1);
});

test('@clans emblem upload: the picture is cropped and re-encoded to a small PNG/WebP before it is sent, then shown as the clan emblem', async ({ page }) => {
  const host = await mockHost(page, { clan: structuredClone(OWNER_CLAN) });
  // WebKit gives Playwright no body for a Blob upload (postDataBuffer() is empty), so the bytes are also read in the page as they leave
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (u: RequestInfo | URL, init?: RequestInit) => {
      if (String(u).includes('/__clan/emblem') && init?.body instanceof Blob) {
        const b = new Uint8Array(await init.body.slice(0, 4).arrayBuffer());
        (window as unknown as { __emb: unknown }).__emb = { size: init.body.size, magic: String.fromCharCode(...b) };
      }
      return send(u, init);
    };
  });
  await openMyClan(page);
  await page.getByTestId(EMBLEM_TID.edit).click();
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId(EMBLEM_TID.file).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: tiny });
  await expect.poll(() => host.emblemPosts.length, { timeout: 8000 }).toBe(1);
  const sent = await page.evaluate(() => (window as unknown as { __emb?: { size: number; magic: string } }).__emb);
  const post = { ...host.emblemPosts[0], ...(host.emblemPosts[0].size ? {} : sent) };
  expect(post.size, 'the upload has a body').toBeGreaterThan(0);
  expect(['image/png', 'image/webp']).toContain(post.type);
  expect(post.size!).toBeLessThanOrEqual(200_000);
  expect(post.magic === 'RIFF' || post.magic === '\x89PNG').toBe(true); // re-encoded by the canvas, not the original bytes passed through
  await expect(page.getByTestId(CLAN_TID.head).locator('img.emb-img')).toHaveAttribute('src', /^\/__clan\/emblem\/[0-9a-f]{24}\?v=\d+$/);
});

test('@clans only the owner and officers see the emblem editor', async ({ page }) => {
  await mockHost(page, { clan: { ...structuredClone(OWNER_CLAN), myRole: 'member', owner: 'Amy', members: [{ displayName: 'Amy', role: 'owner', bestFloor: 98 }, { displayName: 'Me', role: 'member', bestFloor: 44 }] } });
  await openMyClan(page);
  await expect(page.getByTestId(CLAN_TID.head).locator('.emb')).toHaveCount(1);
  await expect(page.getByTestId(EMBLEM_TID.edit)).toHaveCount(0);
});

test('@clans an incoming invite shows the clan emblem', async ({ page }) => {
  await mockHost(page, { incoming: [{ clanId: 7, name: 'Storm Chasers', tag: 'STM', emblem: { kind: 'design', spec: OWNER_CLAN.emblem } as never, by: 'Joe', at: Date.now(), expiresAt: Date.now() + 86_400_000 } as never] });
  await openMyClan(page);
  await expect(page.getByTestId(CLAN_TID.incoming).locator('.emb svg')).toHaveCount(1);
});

test('@clans daily gifts: Gift posts once per clanmate, the mailbox shows what is waiting, Claim hands it over', async ({ page }) => {
  const host = await mockHost(page, { clan: structuredClone(OWNER_CLAN), mail: { gifts: [{ id: 'g1', from: 'Amy', kind: 'gold', amount: 120 }, { id: 'g2', from: 'Amy', kind: 'key', amount: 1 }], sentTo: [], sentToday: 0, limit: 5 } });
  await openMyClan(page);
  await expect(page.getByTestId(GIFT_TID.mail)).toContainText('2 gifts waiting');
  await page.getByTestId(CLAN_TID.member).filter({ hasText: 'Amy' }).getByTestId(GIFT_TID.send).click();
  expect(host.actions).toContain('gift:{"displayName":"Amy"}');
  await expect(page.getByTestId(CLAN_TID.member).filter({ hasText: 'Amy' }).getByTestId(GIFT_TID.send)).toBeDisabled(); // 1 per person a day
  await expect(page.getByTestId(CLAN_TID.member).filter({ hasText: 'Me' }).getByTestId(GIFT_TID.send)).toHaveCount(0); // not to yourself
  await page.getByTestId(GIFT_TID.claim).click();
  await expect(page.getByTestId(CLAN_TID.msg)).toContainText('Claimed 120 gold, 1 chest key');
  await expect(page.getByTestId(GIFT_TID.mail)).toHaveCount(0);
  expect(host.actions).toContain('claim');
});
