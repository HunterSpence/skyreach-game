/**
 * @chat (gate CH2): the global chat against a MOCKED host (page.route on /__chat and the social endpoints the panels also read).
 * Written against the Chat tab id `tab-chat` (added by slice-panels2) and the ids in app/chat-client.ts (CHAT_TID); it runs after integration.
 * Sending shows the message, another player's message appears within one poll, the unread badge counts, HTML is shown as text, chat off shows a
 * clear note and makes no requests, the battle-focus ticker shows the newest messages and sends once. The fixture fails any console / page error.
 */
import type { Page, Route } from '@playwright/test';
import { countFetches, expect, fetches, gotoGame, settled, test, openTab } from './fixture';
import { CHAT_TID, POLL_MS } from '../../src/app/chat-client';
import { CARD_TID } from '../../src/app/social-client';

// The PROD service worker would take over /__* requests after the first load and bypass page.route (Playwright docs).
test.use({ serviceWorkers: 'block' });

/** Battle Focus toggle (slice-panels2). ASSUMED id: adjust here if the shell names it differently. */
const FOCUS_TID = 'focus-toggle'; // the shell's Battle Focus toggle (TID.focusToggle; the pre-merge guess was battle-focus)

interface Msg { id: number; at: number; player: string; displayName: string; tag: string | null; text: string }
interface Host {
  msgs: Msg[];
  posts: string[];
  hits: Record<string, number>;
  /** 'ok' | 'unauth' | 'throttle' for /__chat. */
  mode: 'ok' | 'unauth' | 'throttle';
  add(player: string, displayName: string, text: string): Msg;
}

async function mockHost(page: Page): Promise<Host> {
  const host: Host = {
    msgs: [], posts: [], hits: {}, mode: 'ok',
    add(player, displayName, text) { const m = { id: host.msgs.length + 1, at: Date.now(), player, displayName, tag: null, text }; host.msgs.push(m); return m; },
  };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/\/__(chat|profile|clan|leaderboard|score|player|mail)(\?|\/|$)/, async (route) => {
    const req = route.request(), url = new URL(req.url()), name = url.pathname.slice(3).split('/')[0];
    host.hits[name] = (host.hits[name] ?? 0) + 1;
    if (name === 'profile') return json(route, 200, { player: 'me', displayName: 'Me', tag: null });
    if (name === 'player') { const who = url.searchParams.get('name') ?? ''; return json(route, 200, { displayName: who, tag: null, classId: 'seeker', bestFloor: 88, summitLevel: 0, own: who === 'Me' }); }
    if (name === 'mail') return json(route, 200, { serverTime: Date.now(), gifts: [], sentTo: [], sentToday: 0, limit: 5 });
    if (name === 'clan') return json(route, 200, { clan: null, invites: [] });
    if (name === 'leaderboard') return json(route, 200, { metric: 'bestFloor', serverTime: Date.now(), me: null, rows: [] });
    if (name === 'score') return json(route, 200, { accepted: true, bestFloor: 1 });
    if (host.mode === 'unauth') return route.fulfill({ status: 401, contentType: 'text/plain', body: 'login' });
    if (req.method() === 'POST') {
      if (host.mode === 'throttle') return json(route, 429, { retryAfter: 5 });
      const text = (JSON.parse(req.postData() ?? '{}') as { text: string }).text;
      host.posts.push(text);
      return json(route, 201, { msg: host.add('me', 'Me', text) });
    }
    const after = Number(url.searchParams.get('after') ?? 0);
    return json(route, 200, { player: 'me', msgs: after ? host.msgs.filter((m) => m.id > after) : host.msgs.slice(-100) });
  });
  return host;
}

async function openChat(page: Page): Promise<void> {
  await openTab(page, 'chat');
  await expect(page.getByTestId(CHAT_TID.panel)).toBeVisible();
}
const msgs = (page: Page) => page.getByTestId(CHAT_TID.msg);

test('@chat sending shows the message and posts exactly once; Enter sends too', async ({ page }) => {
  const host = await mockHost(page);
  await gotoGame(page, { query: 'chat=1' });
  await openChat(page);
  await expect(page.getByTestId(CHAT_TID.panel)).toContainText('Say hi to your fellow climbers');
  // order 93: a focused field under 16 px makes iOS zoom the page
  expect(await page.getByTestId(CHAT_TID.input).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  await page.getByTestId(CHAT_TID.input).fill('hello sky');
  await page.getByTestId(CHAT_TID.send).click();
  await expect(msgs(page).filter({ hasText: 'hello sky' })).toHaveCount(1);
  await expect(page.getByTestId(CHAT_TID.input)).toHaveValue('');
  await page.getByTestId(CHAT_TID.input).fill('second one');
  await page.getByTestId(CHAT_TID.input).press('Enter');
  await expect(msgs(page).filter({ hasText: 'second one' })).toHaveCount(1);
  expect(host.posts).toEqual(['hello sky', 'second one']);
  await expect(msgs(page).first()).toHaveAttribute('data-own', '1');
});

test('@chat another player\'s message appears within one poll (3 s)', async ({ page }) => {
  const host = await mockHost(page);
  await gotoGame(page, { query: 'chat=1' });
  await openChat(page);
  host.add('amy', 'Amy', 'hi from amy');
  await expect(msgs(page).filter({ hasText: 'hi from amy' })).toBeVisible({ timeout: 6000 });
  await expect(msgs(page).filter({ hasText: 'hi from amy' })).not.toHaveAttribute('data-own', '1');
});

test('@chat the unread badge counts messages that arrive while another tab is open, and clears when Chat opens', async ({ page }) => {
  const host = await mockHost(page);
  await gotoGame(page, { query: 'chat=1', clock: true });
  await expect.poll(() => host.hits.chat ?? 0).toBeGreaterThan(0); // the first look is the baseline
  host.add('amy', 'Amy', 'one');
  host.add('amy', 'Amy', 'two');
  // past the 20 s slow poll: a jump fires the due poll once (runFor stepped ~1300 game frames, over a minute on a loaded PC)
  await page.clock.fastForward(21_000);
  await expect(page.getByTestId('tab-chat')).toContainText('2');
  await expect(page.getByTestId('tab-badge-social'), 'v0.2 nav: the Social tab carries the sum while Chat is out of sight').toHaveText('2');
  await openChat(page);
  await expect(page.getByTestId('tab-chat')).not.toContainText('2');
  await expect(page.getByTestId('tab-badge-social')).toBeHidden();
});

test('@chat HTML in a message is shown as text and never runs', async ({ page }) => {
  const host = await mockHost(page);
  host.add('amy', 'Amy', '<img src=x onerror="window.__x=1"> and <b>bold</b>');
  await gotoGame(page, { query: 'chat=1' });
  await openChat(page);
  await expect(msgs(page)).toHaveCount(1);
  await expect(msgs(page).first()).toContainText('<img src=x onerror="window.__x=1"> and <b>bold</b>');
  expect(await page.locator(`[data-testid="${CHAT_TID.list}"] img, [data-testid="${CHAT_TID.list}"] b`).count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
});

test('@chat chat off: a clear note, and no request to the host at all', async ({ page }) => {
  const host = await mockHost(page);
  await countFetches(page, /\/__(chat|profile|clan|leaderboard|score|player|mail)(\?|\/|$)/); // the mock host's routes
  await gotoGame(page, { clock: true }); // test mode without &chat=1: the shell passes enabled:false
  await openChat(page);
  await expect(page.getByTestId(CHAT_TID.note)).toContainText('shared Skyreach link');
  await expect(page.getByTestId(CHAT_TID.input)).toHaveCount(0);
  // jump past every poll timer a live chat would arm: each due timer fires once (runFor would also run ~1300 game frames: 60 s+ on WebKit)
  await page.clock.fastForward(POLL_MS.slow + 1000);
  expect(await fetches(page), 'fetches to the host').toBe(0);
  expect(host.hits).toEqual({});
});

test('@chat logged out: "Log in again" and the input is disabled; throttled: "Slow down a little"', async ({ page, allow }) => {
  allow.push({ url: /\/__chat/, text: /401|429|Unauthorized|Too Many/i }); // the host's deliberate answers: the browser logs each as a resource error
  const host = await mockHost(page);
  host.mode = 'unauth';
  await gotoGame(page, { query: 'chat=1' });
  await openChat(page);
  await expect(page.getByTestId(CHAT_TID.note)).toContainText('Log in again on the Skyreach link');
  await expect(page.getByTestId(CHAT_TID.input)).toBeDisabled();
});

test('@chat a throttled send says "Slow down a little" and keeps the typed text', async ({ page, allow }) => {
  allow.push({ url: /\/__chat/, text: /429|Too Many/i }); // the deliberate 429: the browser logs it as a resource error
  const host = await mockHost(page);
  await gotoGame(page, { query: 'chat=1' });
  await openChat(page);
  host.mode = 'throttle';
  await page.getByTestId(CHAT_TID.input).fill('too fast');
  await page.getByTestId(CHAT_TID.send).click();
  await expect(page.getByTestId(CHAT_TID.note)).toContainText('Slow down a little');
  await expect(page.getByTestId(CHAT_TID.input)).toHaveValue('too fast');
});

test('@chat ticker: the newest messages in Battle Focus, tap to type, one send = one post', async ({ page }) => {
  const host = await mockHost(page);
  for (const [i, t] of ['first', 'second', 'third', 'fourth'].entries()) host.add(i % 2 ? 'amy' : 'joe', i % 2 ? 'Amy' : 'Joe', t);
  await countFetches(page, /\/__chat/);
  await gotoGame(page, { query: 'chat=1', clock: true });
  await page.getByTestId(FOCUS_TID).click();
  const lines = page.getByTestId(CHAT_TID.tickerLine);
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText('second');
  await expect(lines.nth(2)).toContainText('fourth');
  await settled(page); // the 0.28 s tk-in entrance starts at opacity 0: read the resting ages, not a frame of the fade-in
  expect(await lines.nth(2).evaluate((e) => Number(getComputedStyle(e).opacity))).toBeGreaterThan(await lines.nth(0).evaluate((e) => Number(getComputedStyle(e).opacity)));
  const box = await page.getByTestId(CHAT_TID.ticker).boundingBox();
  expect(box!.height).toBeLessThan(80); // about 64 px collapsed
  await expect(page.getByTestId(CHAT_TID.tickerInput)).toBeHidden();
  await lines.nth(2).click();
  await expect(page.getByTestId(CHAT_TID.tickerInput)).toBeVisible();
  await page.getByTestId(CHAT_TID.tickerInput).fill('from the ticker');
  await page.getByTestId(CHAT_TID.tickerSend).click();
  await expect(lines.nth(2)).toContainText('from the ticker');
  expect(host.posts).toEqual(['from the ticker']);
  // the ticker and the Chat tab share one poller: the same message list, no second GET stream
  const before = await fetches(page);
  await page.clock.runFor(POLL_MS.fast + 300); // one fast poll period, on the fake clock: one poller fires at most twice in it
  expect((await fetches(page)) - before, 'GETs + POSTs to /__chat in one fast poll period').toBeLessThanOrEqual(2);
});

test('@chat ticker: chat off renders nothing', async ({ page }) => {
  const host = await mockHost(page);
  await gotoGame(page);
  await page.getByTestId(FOCUS_TID).click();
  await expect(page.getByTestId(CHAT_TID.ticker)).toBeHidden();
  expect(host.hits).toEqual({});
});

test('@chat tapping a sender name opens the player card: name, class, best floor, Challenge and Close; none on my own messages', async ({ page }) => {
  const host = await mockHost(page);
  host.add('amy', 'Amy', 'hi there');
  await gotoGame(page, { query: 'chat=1' });
  await openChat(page);
  await page.getByTestId(CHAT_TID.input).fill('mine');
  await page.getByTestId(CHAT_TID.send).click();
  await expect(msgs(page).filter({ hasText: 'mine' })).toBeVisible();
  await msgs(page).filter({ hasText: 'hi there' }).getByTestId(CHAT_TID.name).click();
  const card = page.getByTestId(CARD_TID.card);
  await expect(card).toBeVisible();
  await expect(page.getByTestId(CARD_TID.name)).toHaveText('Amy');
  await expect(card).toContainText('Seeker'); // fetched from /__player
  await expect(page.getByTestId(CARD_TID.info)).toContainText('Best floor 88');
  await expect(page.getByTestId(CARD_TID.challenge)).toBeVisible();
  await page.getByTestId(CARD_TID.close).click();
  await expect(card).toBeHidden();
  await msgs(page).filter({ hasText: 'mine' }).getByTestId(CHAT_TID.name).click();
  await expect(card).toBeVisible();
  await expect(page.getByTestId(CARD_TID.challenge)).toHaveCount(0); // no Challenge on your own card
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
});

test('@chat ticker: tapping a name opens the card without expanding the strip', async ({ page }) => {
  const host = await mockHost(page);
  host.add('amy', 'Amy', 'ticker hello');
  await gotoGame(page, { query: 'chat=1' });
  await page.getByTestId(FOCUS_TID).click();
  await page.getByTestId(CHAT_TID.tickerLine).first().locator('.tk-name').click();
  await expect(page.getByTestId(CARD_TID.card)).toBeVisible();
  await expect(page.getByTestId(CHAT_TID.tickerInput)).toBeHidden();
  await page.getByTestId(CARD_TID.close).click();
});
