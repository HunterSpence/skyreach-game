/** Social client (src/app/social-client.ts): call() outcomes, host error texts, local name rules, the shared store and the score reporter.
 *  `fetch` and the timers are fakes: nothing here touches a network or a real clock. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALLY_TAGS, ARCHETYPES, EMBLEM, EMBLEM_PALETTE, METRICS, REPORT_GAP_MS, ScoreReporter, SocialStore, agoText, call, classLabel, cleanTeam, ordinal, prettyId, teamArchetype, clanNameProblem, defaultEmblem, emblemSpecOk, failText, formatMetric, nameProblem, profileProblem, randomEmblem, rivalText, tagProblem, tagged, timeLeft } from '../../src/app/social-client';
import type { ClanInfo, Fail, Invite } from '../../src/app/social-client';
import type { ChatDeps } from '../../src/app/chat-client';

const flush = () => new Promise<void>((r) => setImmediate(r));
type Reply = { status: number; json(): Promise<unknown>; headers?: { get(n: string): string | null } };
const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Reply => ({ status, json: async () => body, headers: { get: (n) => headers[n.toLowerCase()] ?? null } });
const html: Reply = { status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } };

function rig(handler: (url: string, init?: Parameters<ChatDeps['fetch']>[1]) => Reply | Promise<Reply>) {
  let now = 0;
  const timers: { id: number; at: number; fn: () => void }[] = [];
  let n = 0;
  const calls: { url: string; method: string; body?: unknown; keepalive?: boolean; type?: string; inm?: string }[] = [];
  const d: ChatDeps = {
    now: () => now,
    setTimer: (fn, ms) => { timers.push({ id: ++n, at: now + ms, fn }); return n; },
    clearTimer: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1); },
    fetch: async (url, init) => { calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body, keepalive: init?.keepalive, type: init?.headers?.['Content-Type'], inm: init?.headers?.['If-None-Match'] }); return handler(url, init); },
  };
  return { d, calls, timers, advance: async (ms: number) => { now += ms; for (const t of timers.filter((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); await flush(); } } };
}

test('call: ok, unauth, off, throttled, rejected with the host code, offline, and a non-JSON 200', async () => {
  const cases: [Reply | (() => never), (r: unknown) => void][] = [
    [reply(200, { a: 1 }), (r) => assert.deepEqual(r, { ok: true, data: { a: 1 } })],
    [reply(401, 'login'), (r) => assert.equal((r as Fail).reason, 'unauth')],
    [reply(404, 'nf'), (r) => assert.equal((r as Fail).reason, 'off')],
    [html, (r) => assert.equal((r as Fail).reason, 'off')],
    [reply(429, { retryAfter: 7 }), (r) => assert.deepEqual(r, { ok: false, reason: 'slow', retryAfter: 7 })],
    [reply(409, { error: 'taken' }), (r) => assert.deepEqual(r, { ok: false, reason: 'rejected', error: 'taken' })],
    [reply(413, 'too large'), (r) => assert.deepEqual(r, { ok: false, reason: 'rejected', error: undefined })],
    [reply(502, 'bad gateway'), (r) => assert.equal((r as Fail).reason, 'offline')],
    [() => { throw new TypeError('Failed to fetch'); }, (r) => assert.equal((r as Fail).reason, 'offline')],
  ];
  for (const [rep, check] of cases) {
    const r = rig(() => (typeof rep === 'function' ? rep() : rep));
    check(await call(r.d, 'GET', '/__x'));
  }
});

test('call: a hung request is aborted after 10 s', async () => {
  const r = rig((_u, init) => new Promise<Reply>((_, no) => init?.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError')))));
  const p = call(r.d, 'GET', '/__x');
  await flush();
  await r.advance(10_000);
  assert.equal(((await p) as Fail).reason, 'offline');
});

test('failText: every host error code has a sentence; reasons too', () => {
  for (const e of ['taken', 'short', 'long', 'chars', 'name_short', 'name_long', 'name_chars', 'tag', 'name_taken', 'tag_taken', 'in_clan', 'no_clan', 'not_allowed', 'no_player', 'already_member', 'invited', 'full', 'too_many_invites', 'no_invite', 'no_member', 'self', 'already_officer', 'officer_slots_full'])
    assert.notEqual(failText({ ok: false, reason: 'rejected', error: e }), 'The host said no.', e);
  assert.equal(failText({ ok: false, reason: 'rejected', error: 'mystery' }), 'The host said no.');
  assert.match(failText({ ok: false, reason: 'slow', retryAfter: 9 }), /9 s/);
  assert.match(failText({ ok: false, reason: 'unauth' }), /Log in again/);
});

test('local name rules match the host: letters, digits, space, - and _; 2-16 (clan 3-20); tag 2-4 A-Z0-9', () => {
  assert.equal(profileProblem('Sky Lord'), null);
  assert.equal(profileProblem('a'), 'short');
  assert.equal(profileProblem('x'.repeat(17)), 'long');
  assert.equal(profileProblem('bad<name>'), 'chars');
  assert.equal(profileProblem('-_-'), 'chars');
  assert.equal(profileProblem('   '), 'short');
  assert.equal(profileProblem('Ольга'), null, 'letters of any script');
  assert.equal(profileProblem('\u{1F600}\u{1F600}'), 'chars');
  assert.equal(clanNameProblem('ab'), 'name_short');
  assert.equal(clanNameProblem('Sky Climbers'), null);
  assert.equal(clanNameProblem('x'.repeat(21)), 'name_long');
  assert.equal(nameProblem('  a   b  ', 2, 16), null, 'spaces collapse before counting');
  assert.equal(tagProblem('sky'), null);
  assert.equal(tagProblem('A'), 'tag');
  assert.equal(tagProblem('ABCDE'), 'tag');
  assert.equal(tagProblem('A-B'), 'tag');
  assert.equal(tagged('SKY', 'Hunter'), '[SKY] Hunter');
  assert.equal(tagged(null, 'Hunter'), 'Hunter');
  assert.equal(timeLeft(7 * 86_400_000, 0), '7 d');
  assert.equal(timeLeft(5 * 3600_000, 0), '5 h');
  assert.equal(timeLeft(10 * 60_000, 0), '10 m');
});

const clan = (over: Partial<ClanInfo> = {}): ClanInfo => ({ id: 1, name: 'Sky Climbers', tag: 'SKY', owner: 'Hunter', myRole: 'owner', createdAt: 1, members: [{ displayName: 'Hunter', role: 'owner', bestFloor: 12 }], invites: [], ...over });
const inv = (clanId: number): Invite => ({ clanId, name: `Clan ${clanId}`, tag: `C${clanId}`, by: 'Joe', at: 1, expiresAt: 9e9 });

test('store: refresh reads profile + clan + invites; polls every 30 s only while the page is visible', async () => {
  const r = rig((url) => (url === '/__profile' ? reply(200, { player: 'hunter', displayName: 'Hunter', tag: null }) : reply(200, { clan: null, invites: [inv(5)] })));
  const s = new SocialStore(r.d);
  let changes = 0; s.on(() => { changes++; });
  s.setVisible(true);
  await flush(); await flush();
  assert.equal(s.state.status, 'ready');
  assert.equal(s.state.profile?.displayName, 'Hunter');
  assert.equal(s.state.invites.length, 1);
  assert.ok(changes >= 1);
  const n = r.calls.length;
  await r.advance(30_000);
  assert.equal(r.calls.length, n + 2, 'profile + clan again');
  s.setVisible(false);
  await r.advance(120_000);
  assert.equal(r.calls.length, n + 2, 'nothing while hidden');
});

test('store: unseen invites drive the badge and clear when looked at', async () => {
  const r = rig((url) => (url === '/__profile' ? reply(200, { player: 'a', displayName: 'A', tag: null }) : reply(200, { clan: null, invites: [inv(1), inv(2)] })));
  const s = new SocialStore(r.d);
  await s.refresh();
  assert.equal(s.unseenInvites, 2);
  s.markInvitesSeen();
  assert.equal(s.unseenInvites, 0);
});

test('store: 401 or a host without social stops the polling; a failed refresh keeps the last data', async () => {
  const r = rig(() => reply(401, 'login'));
  const s = new SocialStore(r.d);
  s.setVisible(true);
  await flush(); await flush();
  assert.equal(s.state.status, 'unauth');
  assert.equal(r.timers.length, 0, 'no poll timer after a 401');
  let up = true;
  const r2 = rig((url) => { if (!up) throw new TypeError('x'); return url === '/__profile' ? reply(200, { player: 'a', displayName: 'Ann', tag: 'SKY' }) : reply(200, { clan: clan(), invites: [] }); });
  const s2 = new SocialStore(r2.d);
  await s2.refresh();
  up = false;
  await s2.refresh();
  assert.equal(s2.state.status, 'offline');
  assert.equal(s2.state.profile?.displayName, 'Ann');
  assert.equal(s2.state.clan?.tag, 'SKY');
});

test('store: rename updates the profile; the host\'s refusal is returned untouched', async () => {
  const r = rig((url, init) => {
    if (url === '/__profile' && init?.method === 'POST') { const name = JSON.parse(init.body!).displayName; return name === 'Taken' ? reply(409, { error: 'taken' }) : reply(200, { displayName: name }); }
    return url === '/__profile' ? reply(200, { player: 'a', displayName: 'Ann', tag: null }) : reply(200, { clan: null, invites: [] });
  });
  const s = new SocialStore(r.d);
  await s.refresh();
  const bad = await s.rename('Taken');
  assert.deepEqual(bad, { ok: false, reason: 'rejected', error: 'taken' });
  assert.equal(s.state.profile?.displayName, 'Ann');
  const good = await s.rename('Annie');
  assert.deepEqual(good, { ok: true, data: 'Annie' });
  assert.equal(s.state.profile?.displayName, 'Annie');
});

test('store: a clan action posts, then re-reads the clan so every view agrees', async () => {
  let mine: ClanInfo | null = null;
  const r = rig((url, init) => {
    if (url === '/__clan' && init?.method === 'POST') { mine = clan(); return reply(201, { clan: mine }); }
    if (url === '/__clan') return reply(200, { clan: mine, invites: [] });
    return reply(200, { player: 'hunter', displayName: 'Hunter', tag: mine ? 'SKY' : null });
  });
  const s = new SocialStore(r.d);
  await s.refresh();
  assert.equal(s.state.clan, null);
  const res = await s.createClan('Sky Climbers', ' sky ');
  assert.equal(res.ok, true);
  assert.deepEqual(r.calls.find((c) => c.method === 'POST')?.body, { name: 'Sky Climbers', tag: 'SKY' }, 'the tag is upper-cased and trimmed');
  assert.equal(s.state.clan?.tag, 'SKY');
  assert.equal(s.state.profile?.tag, 'SKY');
});

test('store: leaderboards come back as given; a body without rows is "no such host"', async () => {
  const r = rig((url) => (url.includes('clans') ? reply(200, { me: null, rows: [{ rank: 1, name: 'A', tag: 'AA', members: 1, bestFloor: 3, totalFloors: 3 }] }) : reply(200, { nope: 1 })));
  const s = new SocialStore(r.d);
  const c = await s.clanBoard();
  assert.equal(c.ok && c.data.rows[0].tag, 'AA');
  assert.equal(r.calls[0].url, '/__leaderboard?view=clans');
  assert.equal(((await s.board()) as Fail).reason, 'off');
  await s.board('maxCombo');
  assert.equal(r.calls[2].url, '/__leaderboard?metric=maxCombo');
});

test('score reporter: posts when something changed, at most every 30 s; a new best floor or a Reforge goes at once (inside the host\'s 10 s gap)', async () => {
  let best = 0, combo = 0, reforges = 0;
  const r = rig(() => reply(200, { accepted: true }));
  const rep = new ScoreReporter(r.d, () => best, () => ({ classId: 'breaker', maxCombo: combo, reforges }));
  await rep.tick();
  assert.equal(r.calls.length, 0, 'nothing to report at floor 0');
  best = 12;
  await rep.tick();
  assert.equal(r.calls.length, 1);
  assert.deepEqual(r.calls[0].body, { bestFloor: 12, classId: 'breaker', maxCombo: 0, reforges: 0 });
  await rep.tick();
  assert.equal(r.calls.length, 1, 'unchanged');
  combo = 40;
  await r.advance(29_000); await rep.tick();
  assert.equal(r.calls.length, 1, 'a slow metric waits for the 30 s mark');
  await r.advance(1_000); await rep.tick();
  assert.equal(r.calls.length, 2);
  best = 13;
  await r.advance(5_000); await rep.tick();
  assert.equal(r.calls.length, 2, 'a new best floor still respects the host\'s 10 s gap');
  await r.advance(5_000); await rep.tick();
  assert.equal(r.calls.length, 2, 'QA R3-8: exactly 10 s can land inside the host\'s gap (it times arrivals): 1.5 s of slack');
  await r.advance(1_500); await rep.tick();
  assert.equal(r.calls.length, 3, 'then goes at once, not at 30 s');
  reforges = 1;
  await r.advance(REPORT_GAP_MS); await rep.tick();
  assert.equal(r.calls.length, 4, 'a Reforge goes at once too');
  assert.equal(r.calls[3].body && (r.calls[3].body as { reforges: number }).reforges, 1);
});

test('score reporter: flush (page hide) posts at once with keepalive, and not when nothing changed', async () => {
  let best = 14;
  const r = rig(() => reply(200, { accepted: true }));
  const rep = new ScoreReporter(r.d, () => best);
  await rep.tick();
  await rep.flush();
  assert.equal(r.calls.length, 1, 'already sent');
  best = 15;
  await rep.flush();
  assert.equal(r.calls.length, 1, 'QA R3-8: inside the host\'s gap a flush could only be refused (429): it waits');
  await r.advance(REPORT_GAP_MS);
  await rep.flush();
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].keepalive, true);
  assert.equal(r.calls[1].url, '/__score');
});

test('QA R3-8 score reporter: the last post time survives a reload (memo), so a new page never posts inside the host\'s gap', async () => {
  const r = rig(() => reply(200, { accepted: true }));
  let saved = r.d.now() - 4_000; // the previous page posted 4 s ago (its page-hide flush)
  const memo = { get: () => saved, set: (t: number) => { saved = t; } };
  const rep = new ScoreReporter(r.d, () => 3, () => ({}), memo);
  await rep.tick();
  assert.equal(r.calls.length, 0);
  await r.advance(REPORT_GAP_MS - 4_000); await rep.tick();
  assert.equal(r.calls.length, 1);
  assert.equal(saved, r.d.now());
});

test('score reporter: a score posted while offline is retried, and the retry carries the NEWEST numbers (an older score is never replayed)', async () => {
  let best = 20, up = false;
  const r = rig(() => { if (!up) throw new TypeError('Failed to fetch'); return reply(200, { accepted: true }); });
  const rep = new ScoreReporter(r.d, () => best);
  await rep.tick();
  assert.equal(r.calls.length, 1, 'tried and failed');
  best = 25; // the player climbs on while the host is unreachable
  await r.advance(5_000); await rep.tick();
  assert.equal(r.calls.length, 1, 'backs off for 10 s instead of hammering');
  up = true;
  await r.advance(REPORT_GAP_MS - 5_000); await rep.tick(); // QA R3-8: a retry keeps the same gap with slack
  assert.equal(r.calls.length, 2);
  assert.equal((r.calls[1].body as { bestFloor: number }).bestFloor, 25, 'the stale 20 is gone; 25 is what the host gets');
  await r.advance(60_000); await rep.tick();
  assert.equal(r.calls.length, 2, 'and once delivered it is not re-sent');
});

test('score reporter: a throttled post (429) waits retryAfter; 401 or a host without scores stops it for good', async () => {
  let n = 0;
  const r = rig(() => (n++ === 0 ? reply(429, { retryAfter: 25 }) : reply(200, { accepted: true })));
  const rep = new ScoreReporter(r.d, () => 5);
  await rep.tick();
  await r.advance(20_000); await rep.tick();
  assert.equal(r.calls.length, 1, 'inside retryAfter');
  await r.advance(6_000); await rep.tick();
  assert.equal(r.calls.length, 2);
  const r2 = rig(() => reply(401, 'login'));
  const dead = new ScoreReporter(r2.d, () => 5);
  await dead.tick(); await r2.advance(120_000); await dead.tick(); await dead.flush();
  assert.equal(r2.calls.length, 1, 'no more posts after a 401');
});

test('score reporter: only well-formed fields are posted (clamping is the host\'s job, junk never leaves the client)', async () => {
  const r = rig(() => reply(200, { accepted: true }));
  const rep = new ScoreReporter(r.d, () => 7.9, () => ({ classId: 'NOT OK!', maxCombo: -3, bossKills: Number.NaN, reforges: 2.7, gearScore: 0 }));
  await rep.tick();
  assert.deepEqual(r.calls[0].body, { bestFloor: 7, reforges: 2, gearScore: 0 });
});

test('leaderboard formatting: ago text, metric values, class labels, the 9 metrics in a stable order', () => {
  assert.equal(agoText(2000), 'just now');
  assert.equal(agoText(12_000), '12 s ago');
  assert.equal(agoText(5 * 60_000), '5 m ago');
  assert.equal(agoText(3 * 3600_000), '3 h ago');
  assert.equal(formatMetric('bestFloor', 1234), '1,234');
  assert.equal(formatMetric('totalFloors', 250_000), '250K');
  assert.equal(formatMetric('playSeconds', 45 * 60), '45 m');
  assert.equal(formatMetric('playSeconds', 3 * 3600 + 20 * 60), '3 h 20 m');
  assert.equal(classLabel('stormcaller'), 'Stormcaller');
  assert.equal(classLabel('weird'), 'Weird');
  assert.deepEqual(METRICS.map((m) => m.id), ['bestFloor', 'totalFloors', 'reforges', 'bossKills', 'maxCombo', 'trophyScore', 'gearScore', 'playSeconds', 'duelRating']);
});

test('emblem ids: the client lists match the host\'s lists exactly (one source of truth, checked against serve.mjs)', () => {
  const src = readFileSync(new URL('../../../tools/serve/serve.mjs', import.meta.url), 'utf8');
  const grab = (k: string): string[] => {
    const line = src.split('\n').find((l) => l.trim().startsWith(`${k}: [`)) ?? '';
    return [...line.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  };
  assert.deepEqual(grab('shapes'), [...EMBLEM.shapes]);
  assert.deepEqual(grab('patterns'), [...EMBLEM.patterns]);
  assert.deepEqual(grab('symbols'), [...EMBLEM.symbols]);
  assert.equal(EMBLEM.shapes.length, 8);
  assert.equal(EMBLEM.patterns.length, 8);
  assert.equal(EMBLEM.symbols.length, 24);
  const pal = (src.match(/EMBLEM_PALETTE = \[([^\]]+)\]/)?.[1] ?? '').match(/#[0-9a-f]{6}/g);
  assert.deepEqual(pal, [...EMBLEM_PALETTE]);
});

test('emblem specs: the default and Randomise are always valid; a bad spec is refused locally like the host does', () => {
  for (let id = 0; id < 60; id++) assert.ok(emblemSpecOk(defaultEmblem(id)), `default ${id}`);
  assert.notDeepEqual(defaultEmblem(1), defaultEmblem(2));
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) { const e = randomEmblem(rnd); assert.ok(emblemSpecOk(e)); assert.notEqual(e.c1, e.c2); seen.add(e.symbol); }
  assert.ok(seen.size > 10, 'Randomise really varies');
  const ok = defaultEmblem(3);
  for (const bad of [{ ...ok, shape: 'oval' }, { ...ok, pattern: '' }, { ...ok, symbol: 'x' }, { ...ok, c1: '#12' }, { ...ok, c2: '#12345g' }, { ...ok, c3: 'red' }, { ...ok, c1: '#fff;x' }, null, undefined, { shape: 'hex' }])
    assert.equal(emblemSpecOk(bad as never), false, JSON.stringify(bad));
  assert.equal(emblemSpecOk({ ...ok, c1: '#AABBCC' }), true, 'upper-case hex is fine (the host lower-cases it)');
});

test('rivalText: "Next: <name> +3 floors" per metric, singular, tied, clans', () => {
  assert.equal(rivalText({ displayName: 'Joe', tag: null, value: 50, gap: 3 }), 'Next: Joe +3 floors');
  assert.equal(rivalText({ displayName: 'Joe', tag: 'SKY', value: 50, gap: 1 }), 'Next: [SKY] Joe +1 floor');
  assert.equal(rivalText({ displayName: 'Joe', tag: null, value: 50, gap: 2 }, 'reforges'), 'Next: Joe +2 reforges');
  assert.equal(rivalText({ displayName: 'Joe', tag: null, value: 50, gap: 5 }, 'bossKills'), 'Next: Joe +5 bosses');
  assert.equal(rivalText({ displayName: 'Joe', tag: null, value: 9000, gap: 3700 }, 'playSeconds'), 'Next: Joe +1 h 1 m');
  assert.equal(rivalText({ displayName: 'Joe', tag: null, value: 50, gap: 0 }), 'Next: Joe (tied)');
  assert.equal(rivalText({ name: 'Zed Gang', tag: 'ZED', value: 300, gap: 1200 }, 'clans'), 'Next: [ZED] Zed Gang +1,200 floors');
});

test('store.rival: read from the board, cached for 20 s, null at the top; a failed read keeps the last answer', async () => {
  let n = 0, fail = false;
  const r = rig((url) => { n++; if (fail) throw new TypeError('x'); return reply(200, { metric: 'bestFloor', serverTime: 1, me: null, rows: [], rival: url.includes('maxCombo') ? null : { displayName: 'Joe', tag: null, value: 60, gap: 3 } }); });
  const s = new SocialStore(r.d);
  assert.deepEqual(await s.rival(), { displayName: 'Joe', tag: null, value: 60, gap: 3 });
  await s.rival(); await s.rival();
  assert.equal(n, 1, 'cached');
  assert.equal(await s.rival('maxCombo'), null);
  await r.advance(21_000);
  fail = true;
  assert.equal((await s.rival())?.displayName, 'Joe', 'a failed read keeps the last answer');
  assert.ok(n >= 3);
});

test('store: player card lookup, gifts (send re-reads the mailbox) and claim', async () => {
  let mail = { gifts: [{ id: 'g1', from: 'Joe', kind: 'gold', amount: 80 }], sentTo: [] as string[], sentToday: 0, limit: 5 };
  const r = rig((url, init) => {
    if (url.startsWith('/__player')) return reply(200, { displayName: 'Joe', tag: 'SKY', classId: 'seeker', bestFloor: 42, summitLevel: 1, own: false });
    if (url === '/__gift') { mail = { ...mail, sentTo: ['Amy'], sentToday: 1 }; return reply(201, { sentToday: 1, limit: 5 }); }
    if (url === '/__mail/claim') { const c = mail.gifts; mail = { ...mail, gifts: [] }; return reply(200, { claimed: c }); }
    if (url === '/__mail') return reply(200, mail);
    return reply(404, 'x');
  });
  const s = new SocialStore(r.d);
  const p = await s.player('Joe Smith');
  assert.equal(r.calls[0].url, '/__player?name=Joe%20Smith');
  assert.ok(p.ok && p.data.classId === 'seeker' && p.data.bestFloor === 42);
  assert.equal((await s.sendGift('Amy')).ok, true);
  assert.deepEqual(r.calls[1].body, { displayName: 'Amy' });
  assert.deepEqual(s.state.mail?.sentTo, ['Amy']);
  const c = await s.claimMail();
  assert.ok(c.ok && c.data.claimed[0].amount === 80);
  assert.equal(s.state.mail?.gifts.length, 0, 'the mailbox is re-read after the claim');
});

test('store: setEmblem posts the spec; uploadEmblem posts the raw picture with its own content-type; both re-read the clan', async () => {
  const r = rig((url) => (url === '/__clan' || url === '/__profile' || url === '/__mail' ? reply(200, url === '/__clan' ? { clan: null, invites: [] } : url === '/__profile' ? { player: 'a', displayName: 'A', tag: null } : { gifts: [], sentTo: [], sentToday: 0, limit: 5 }) : reply(200, { emblem: {} })));
  const s = new SocialStore(r.d);
  const spec = defaultEmblem(4);
  assert.equal((await s.setEmblem(spec)).ok, true);
  assert.deepEqual(r.calls[0].body, { spec });
  const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
  assert.equal((await s.uploadEmblem(blob)).ok, true);
  const up = r.calls.find((c) => c.method === 'POST' && c.type === 'image/png');
  assert.ok(up && up.url === '/__clan/emblem' && up.body instanceof Blob, 'raw body, content-type image/png');
  assert.ok(r.calls.filter((c) => c.url === '/__clan' && c.method === 'GET').length >= 2, 'the clan is re-read after each');
});

test('store: emblems are learned from the clan board and your clan; chat asks for the list at most once a minute', async () => {
  let n = 0;
  const r = rig(() => { n++; return reply(200, { serverTime: 1, me: null, rival: null, rows: [{ rank: 1, name: 'Sky', tag: 'SKY', members: 1, bestFloor: 1, totalFloors: 1, emblem: { kind: 'design', spec: defaultEmblem(1) } }] }); });
  const s = new SocialStore(r.d);
  let changed = 0; s.on(() => { changed++; });
  await s.ensureEmblems();
  assert.equal(s.emblems.get('SKY')?.kind, 'design');
  assert.equal(changed, 1);
  await s.ensureEmblems(); await s.ensureEmblems();
  assert.equal(n, 1, 'at most one read a minute');
  await r.advance(61_000);
  await s.ensureEmblems();
  assert.equal(n, 2);
  assert.equal(changed, 1, 'nothing changed, nobody is told');
});

test('teamArchetype: each archetype from role tags, pet and route; the first match wins; unknown allies and no team are Mixed', () => {
  const T = (allies: string[], over: Partial<{ classId: string | null; pet: string | null; route: string | null }> = {}) => ({ classId: 'seeker', allies, pet: null, route: null, ...over });
  assert.equal(teamArchetype(T(['crew1', 'crew2'])), 'bulwark', 'tank + healer');
  assert.equal(teamArchetype(T(['crew3', 'crew5'])), 'skyhunters', 'two ranged');
  assert.equal(teamArchetype(T(['crew1', 'crew4'])), 'warband', 'two melee');
  assert.equal(teamArchetype(T(['crew3', 'crew2'], { classId: 'stormcaller' })), 'arcane', 'a mage with a Stormcaller');
  assert.equal(teamArchetype(T(['crew3', 'crew2'], { classId: 'breaker' })), 'mixed', 'one mage alone is not mage-heavy');
  assert.equal(teamArchetype(T(['crew4'], { pet: 'dragon-sky' })), 'wildheart', 'a pet running with one ally');
  assert.equal(teamArchetype(T([], { pet: 'dragon-egg' })), 'wildheart', 'a pet running alone');
  assert.equal(teamArchetype(T(['crew1', 'crew2'], { pet: 'dragon-sky' })), 'bulwark', 'a full team with a pet keeps its role archetype');
  assert.equal(teamArchetype(T(['crew1', 'crew4'], { route: 'gold-run' })), 'gilded', 'a gold route beats the roles');
  assert.equal(teamArchetype(T(['crew1', 'crew2'], { route: 'tap-crit' })), 'stormblade', 'a tap / crit route beats the roles');
  assert.equal(teamArchetype(T(['crew1', 'crew2'], { route: 'Crit' })), 'stormblade', 'case-insensitive');
  assert.equal(teamArchetype(T(['mystery', 'unknown'])), 'mixed');
  assert.equal(teamArchetype(T([])), 'mixed');
  assert.equal(teamArchetype(null), 'mixed');
  assert.equal(teamArchetype(undefined), 'mixed');
  assert.equal(teamArchetype(T(['hero-a', 'hero-b']), { 'hero-a': ['ranged'], 'hero-b': ['ranged'] }), 'skyhunters', 'the roster data can replace the table');
  assert.deepEqual(Object.keys(ARCHETYPES).sort(), ['arcane', 'bulwark', 'gilded', 'mixed', 'skyhunters', 'stormblade', 'warband', 'wildheart']);
  for (const a of Object.values(ARCHETYPES)) assert.ok(a.name && a.glyph, a.id);
  for (const tags of Object.values(ALLY_TAGS)) assert.ok(tags.length > 0);
});

test('cleanTeam, ordinal, prettyId', () => {
  const t = { classId: 'seeker', allies: ['crew2', 'crew4'], pet: 'dragon-sky', route: 'gold', setId: 'wind-set' };
  assert.deepEqual(cleanTeam({ ...t, junk: 1 }), t);
  assert.deepEqual(cleanTeam({ allies: [] }), { classId: null, allies: [], pet: null, route: null, setId: null });
  for (const bad of [{ ...t, allies: ['a', 'b', 'c'] }, { ...t, allies: ['Crew1'] }, { ...t, pet: 'a/b' }, { ...t, route: 'x'.repeat(33) }, { ...t, allies: 'crew1' }, [], 'x', null, { classId: 'seeker' }, { ...t, pet: 5 }])
    assert.equal(cleanTeam(bad), null, JSON.stringify(bad));
  assert.deepEqual([1, 2, 3, 4, 10, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal), ['1st', '2nd', '3rd', '4th', '10th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th', '112th']);
  assert.equal(prettyId('dragon-sky'), 'Dragon Sky');
  assert.equal(prettyId('crew2'), 'Crew2');
});

test('score reporter sends the team with a post (well-formed only)', async () => {
  const r = rig(() => reply(200, { accepted: true }));
  const rep = new ScoreReporter(r.d, () => 9, () => ({ classId: 'seeker', team: { classId: 'seeker', allies: ['crew1'], pet: null, route: 'gold' } }));
  await rep.tick();
  assert.deepEqual((r.calls[0].body as { team: unknown }).team, { classId: 'seeker', allies: ['crew1'], pet: null, route: 'gold', setId: null });
  const r2 = rig(() => reply(200, { accepted: true }));
  const bad = new ScoreReporter(r2.d, () => 9, () => ({ team: { classId: 'seeker', allies: ['Not Valid'], pet: null, route: null } }));
  await bad.tick();
  assert.equal('team' in (r2.calls[0].body as object), false, 'a malformed team never leaves the client');
});

test('store boards use the ETag: the second read sends If-None-Match, a 304 hands back the previous copy and says unchanged', async () => {
  let version = 1;
  const r = rig((_url, init) => {
    const inm = init?.headers?.['If-None-Match'];
    if (inm === `"v${version}"`) return reply(304, '');
    return reply(200, { metric: 'bestFloor', serverTime: 1, me: null, rival: null, rows: [{ rank: 1, displayName: `P${version}`, tag: null, value: 5, bestFloor: 5, classId: null, updatedAt: 1 }] }, { etag: `"v${version}"` });
  });
  const s = new SocialStore(r.d);
  const a = await s.board();
  assert.ok(a.ok && !a.unchanged && a.data.rows[0].displayName === 'P1');
  assert.equal(r.calls[0].inm, undefined);
  const b = await s.board();
  assert.equal(r.calls[1].inm, '"v1"');
  assert.ok(b.ok && b.unchanged && b.data === (a.ok ? a.data : null), 'the same copy, no new data');
  version = 2;
  const c = await s.board();
  assert.ok(c.ok && !c.unchanged && c.data.rows[0].displayName === 'P2', 'a changed board comes back in full');
  assert.equal((await s.clanBoard()).ok, true);
  assert.equal(r.calls.at(-1)?.inm, undefined, 'each board has its own ETag');
});
