/**
 * @pvp Sky Duels against a MOCKED host (page.route on /__pvp* plus the chat/social endpoints the panels read). It runs after
 * integration; it compiles now. Flow: tap a name in global chat -> player card -> Challenge -> composer (mode + wager) -> sent;
 * the host says they accepted -> auto-join -> live duel: taps post damage, a telegraphed strike is guarded, the host calls the
 * K.O. -> the result card reveals the wager -> the win settlement reaches the save exactly once (ledger + ack + gold).
 * ASSUMED at merge (one place each, below): the Arena tab id, and the query flag that enables the Arena on vite preview.
 */
import type { Page, Route } from '@playwright/test';
import { S, expect, gotoGame, test, openTab } from './fixture';
import { PVP_TID } from '../../src/app/pvp-client';

test.use({ serviceWorkers: 'block' }); // the prod SW would take /__* requests away from page.route

/** ASSUMED: the shell's Arena tab (slice-panels2 / nav restructure) and the flag that enables the Arena + chat on preview. */
const ENABLE = 'chat=1&pvp=1';
/** slice-chat's ids (src/app/chat-client.ts CHAT_TID.name, src/app/social-client.ts CARD_TID.challenge). */
const CHAT_NAME = 'chat-name', CARD_CHALLENGE = 'player-card-challenge';

interface Host {
  posts: { path: string; body: Record<string, unknown> }[];
  phase: 'idle' | 'accepted' | 'live' | 'done';
  them: number; seq: number; startAt: number; settleRepeats: number; acked: string[];
}
const STRIKE = { n: 0, kind: 'strike', tier: 'easy', teleAt: 400, hitAt: 1500, good: 200, perfect: 90, dmg: 46, dot: 0, twist: null };
const COUSIN = { name: 'Cousin Joe', classId: 'breaker', rating: 1000, w: 0, l: 0, d: 0, bestFloor: 40, online: true, ghostWagers: false, hasGhost: true, power: 100,
  cover: { gold: 1000, glimmer: 0, keys: 1, gems: {} } };

async function mockHost(page: Page): Promise<Host> {
  const host: Host = { posts: [], phase: 'idle', them: 2200, seq: 0, startAt: 0, settleRepeats: 0, acked: [] };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const side = (name: string, hp: number) => ({ name, classId: 'breaker', crew: ['crew1'], abilities: ['overdrive', 'skyfall'], dragon: null, hp, maxHp: 2200, applied: 0, mult: 1 });
  const duel = (status: string) => ({
    id: 'd1', kind: 'live', mode: 'fair', stake: { kind: 'gold', amount: 50 }, status, startAt: host.startAt, endAt: host.startAt + 60_000, joinBy: Date.now() + 30_000, seed: 7,
    me: { ...side('Me', 2200), key: 'a', ackSeq: host.seq, clipped: 0 }, them: { ...side('Cousin Joe', host.them), ghost: false, power: 100 },
    events: host.seq ? [{ e: host.seq, at: Date.now(), side: 'b', k: 'hit', amount: 6, taps: 2 }] : [], cursor: host.seq,
    result: status === 'done' ? { winner: 'me', reason: 'ko', rating: { me: 16, them: -16 }, hpPct: { me: 90, them: 0 } } : null,
    sched: { mine: [], theirs: [STRIKE] },
  });
  await page.route(/\/__(chat|profile|clan|leaderboard|score|time)(\?|\/|$)/, (route) => {
    const name = new URL(route.request().url()).pathname.slice(3).split('/')[0];
    if (name === 'chat') return json(route, 200, { player: 'me', msgs: [{ id: 1, at: Date.now(), player: 'cousin', displayName: 'Cousin Joe', tag: null, text: 'race you up' }] });
    if (name === 'profile') return json(route, 200, { player: 'me', displayName: 'Me', tag: null });
    if (name === 'clan') return json(route, 200, { clan: null, invites: [] });
    if (name === 'leaderboard') return json(route, 200, { metric: 'bestFloor', serverTime: Date.now(), me: null, rows: [] });
    if (name === 'time') return json(route, 200, { now: Date.now(), tz: 'UTC' });
    return json(route, 200, { accepted: true, bestFloor: 1 });
  });
  await page.route(/\/__pvp(\?|\/|$)/, (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const body = (req.postData() ? JSON.parse(req.postData()!) : {}) as Record<string, unknown>;
    if (req.method() === 'POST') host.posts.push({ path, body });
    if (path === '/__pvp/sync' || path === '/__pvp') {
      const settle = host.phase === 'done' && !host.acked.includes('d1:W') ? [{ id: 'd1:W', duelId: 'd1', outcome: 'win', stake: { kind: 'gold', amount: 50 }, delta: 50, opponent: 'Cousin Joe', at: Date.now() }] : [];
      if (settle.length) host.settleRepeats++;
      return json(route, 200, { now: Date.now(), me: { name: 'Me', rating: 1000, w: 0, l: 0, d: 0, unpaid: false, ghostWagers: false, escrow: [], hasSnapshot: true },
        incoming: [], outgoing: [], duel: host.phase === 'accepted' ? { id: 'd1', status: 'waiting', kind: 'live', vs: 'Cousin Joe', joined: false, stake: { kind: 'gold', amount: 50 }, mode: 'fair' } : null,
        settlements: settle, notices: [], history: [] });
    }
    if (path === '/__pvp/players') return json(route, 200, url.searchParams.get('name') ? { player: COUSIN } : { players: [COUSIN], recent: [] });
    if (path === '/__pvp/challenge') { host.phase = 'accepted'; return json(route, 201, { now: Date.now(), challenge: { id: 'c1', from: 'Me', to: 'Cousin Joe', mine: true, mode: body.mode, stake: body.stake, kind: 'live', status: 'pending', awaiting: 'them', at: Date.now(), expiresAt: Date.now() + 600_000, counterBy: null, vs: COUSIN } }); }
    if (path === '/__pvp/duel/d1/join') { host.phase = 'live'; host.startAt = Date.now() + 3500; return json(route, 200, { now: Date.now(), duel: duel('live') }); }
    if (path === '/__pvp/duel/d1/act') {
      const seq = Number(body.seq);
      if (seq > host.seq) { host.seq = seq; host.them = Math.max(0, host.them - Number(body.dealt) * 40); }
      if (host.them <= 0) host.phase = 'done';
      return json(route, 200, { now: Date.now(), duel: duel(host.phase === 'done' ? 'done' : 'live') });
    }
    if (path === '/__pvp/duel/d1') return json(route, 200, { now: Date.now(), duel: duel(host.phase === 'done' ? 'done' : 'live') });
    if (path === '/__pvp/ack') { for (const id of (body.ids as string[]) ?? []) host.acked.push(id); return json(route, 200, { ok: true, unpaid: false }); }
    if (path === '/__pvp/trial') return json(route, 404, { error: 'not_found' });
    return json(route, 404, { error: 'not_found' });
  });
  return host;
}
type PvpHook = { duel(): { phase: string; t: number; guards: string[]; hp: number[] } | null; ledger(): string[] };
/** The hook's methods run in the page (a returned object loses its functions on the way out). */
const pvpDebug = (page: Page) => ({
  duel: () => page.evaluate(() => (window as unknown as { __skyPvp: PvpHook }).__skyPvp.duel()),
  ledger: () => page.evaluate(() => (window as unknown as { __skyPvp: PvpHook }).__skyPvp.ledger()),
});

test('@pvp challenge from a chat name -> accept -> live duel: taps, a guarded strike, the K.O., the wager on the win screen, the settlement once', async ({ page }) => {
  test.setTimeout(90_000);
  const host = await mockHost(page);
  await gotoGame(page, { query: ENABLE });
  await S.grant(page, 10_000); // 10% of the poorer side's gold is the cap: give the fresh save something to wager
  const gold0 = (await S.state(page)).gold;
  // global chat: tap a name -> player card -> Challenge
  await openTab(page, 'chat');
  await page.getByTestId(CHAT_NAME).filter({ hasText: 'Cousin Joe' }).first().click();
  await page.getByTestId(CARD_CHALLENGE).click();
  const composer = page.getByTestId(PVP_TID.composer);
  await expect(composer).toBeVisible();
  await expect(composer).toContainText('Cousin Joe');
  await expect(composer.getByTestId(PVP_TID.mode('fair'))).toHaveAttribute('aria-checked', 'true');
  await composer.getByTestId(PVP_TID.stake('gold')).click();
  await expect(composer).toContainText('Win: +');
  await composer.getByTestId(PVP_TID.send).click();
  await expect(composer).toBeHidden();
  const sent = host.posts.find((p) => p.path === '/__pvp/challenge')!;
  expect(sent.body).toMatchObject({ to: 'Cousin Joe', mode: 'fair', stake: { kind: 'gold' } });
  // they accepted: the next sync auto-joins and the duel opens with the wager shown
  const duel = page.getByTestId(PVP_TID.duel);
  await expect(duel).toBeVisible({ timeout: 25_000 });
  await expect(duel).toContainText('Gold');
  expect(host.posts.some((p) => p.path === '/__pvp/duel/d1/join')).toBe(true);
  // fight
  await page.waitForFunction(() => ((window as unknown as { __skyPvp: { duel(): { phase: string } | null } }).__skyPvp.duel()?.phase === 'fight'), undefined, { timeout: 10_000 });
  // the telegraphed strike (easy, PERFECT +-90 ms, GOOD +-200 ms) is guarded on time
  // Pressed in the page the moment the duel clock is due: a Playwright click after a round trip landed 300+ ms late on a loaded
  // WebKit (a whiff). The core's t trails the press clock by at most a frame, so the press lands in [hitAt-150, hitAt-150+frame].
  await page.waitForFunction(([at, sel]) => {
    if (((window as unknown as { __skyPvp: { duel(): { t: number } | null } }).__skyPvp.duel()?.t ?? 0) < at) return false;
    document.querySelector(sel)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    return true;
  }, [STRIKE.hitAt - 150, `[data-testid="${PVP_TID.guard}"]`] as const, { polling: 10 });
  await expect.poll(async () => (await pvpDebug(page).duel())?.guards ?? [], { timeout: 5000 }).toContainEqual(expect.stringMatching(/perfect|good/));
  await expect.poll(() => host.posts.some((p) => JSON.stringify(p.body.guards ?? []).includes('"n":0'))).toBe(true);
  // then taps post dealt damage (after the guard: six slow taps on a loaded WebKit used to run past the 1.5 s strike)
  const stage = page.getByTestId(PVP_TID.stage);
  // a click retries while anything covers the stage: once the K.O. lands the result card does, so each tap is a bounded try
  const tap = () => stage.click({ position: { x: 300, y: 300 }, timeout: 2000 }).catch(() => undefined);
  for (let i = 0; i < 6; i++) await tap();
  await expect.poll(() => host.posts.filter((p) => p.path.endsWith('/act') && Number(p.body.dealt) > 0).length).toBeGreaterThan(0);
  // keep tapping until the host calls the K.O.
  for (let i = 0; i < 40 && host.phase !== 'done'; i++) await tap();
  const result = page.getByTestId(PVP_TID.result);
  await expect(result).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId(PVP_TID.resultTitle)).toHaveText('VICTORY');
  await expect(page.getByTestId(PVP_TID.resultStake)).toContainText('+50 Gold');
  await page.getByTestId(PVP_TID.resultClose).click();
  await expect(duel).toBeHidden();
  // the settlement: applied once even though the host repeats it until the ack lands
  await expect.poll(() => host.acked, { timeout: 30_000 }).toContain('d1:W');
  expect(host.acked.filter((x) => x === 'd1:W')).toHaveLength(1);
  expect((await pvpDebug(page).ledger()).filter((x: string) => x === 'd1:W')).toHaveLength(1);
  expect((await S.state(page)).gold - gold0).toBe(50);
});

test('@pvp the Arena: players, the composer with only eligible stakes, no horizontal overflow', async ({ page }) => {
  await mockHost(page);
  await gotoGame(page, { query: ENABLE });
  await openTab(page, 'arena');
  await expect(page.getByTestId(PVP_TID.arena)).toBeVisible();
  await page.getByTestId(PVP_TID.player).first().click();
  const composer = page.getByTestId(PVP_TID.composer);
  await expect(composer).toBeVisible();
  await expect(composer.getByTestId(PVP_TID.stake('glory'))).toBeVisible();
  await expect(composer.getByTestId(PVP_TID.stake('glimmer'))).toHaveCount(0); // the cousin covers no glimmer
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  const box = await composer.boundingBox(), vp = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
  await page.getByTestId(PVP_TID.close).click();
  await expect(composer).toBeHidden();
});
