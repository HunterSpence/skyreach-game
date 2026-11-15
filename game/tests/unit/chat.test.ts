/** Global chat client (src/app/chat-client.ts): merge, unread, poll cadence, backoff, throttling, 401 / no-chat hosts, hangs.
 *  `fetch` and the timers are fakes: nothing here touches a network or a real clock. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ChatClient, KEYBOARD_MIN_PX, POLL_MS, backoffMs, countUnread, hueOf, keyboardInset, keyboardLift, mergeMsgs, pollMode, prettyName, relTime,
} from '../../src/app/chat-client';
import type { ChatDeps, ChatMsg } from '../../src/app/chat-client';

const msg = (id: number, player = 'amy', text = `m${id}`, at = 1000 * id): ChatMsg => ({ id, at, player, text });
const flush = () => new Promise<void>((r) => setImmediate(r));

class Clock {
  t = 0;
  private n = 0;
  private q: { id: number; at: number; fn: () => void }[] = [];
  now = () => this.t;
  setTimer = (fn: () => void, ms: number): unknown => { const id = ++this.n; this.q.push({ id, at: this.t + ms, fn }); return id; };
  clearTimer = (h: unknown): void => { this.q = this.q.filter((x) => x.id !== h); };
  pending = (): number[] => this.q.map((x) => x.at - this.t).sort((a, b) => a - b);
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      const next = this.q.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.q = this.q.filter((x) => x !== next);
      this.t = next.at;
      next.fn();
      await flush();
    }
    this.t = end;
    await flush();
  }
}

type Init = Parameters<ChatDeps['fetch']>[1];
type Reply = { status: number; json(): Promise<unknown> };
const reply = (status: number, body: unknown): Reply => ({ status, json: async () => body });
const html200: Reply = { status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } };

function rig(opts: { seen?: number | null; script?: ((url: string, init?: Init) => Reply | Promise<Reply>)[] } = {}) {
  const clock = new Clock();
  const calls: { url: string; method: string; body?: string }[] = [];
  const script = [...(opts.script ?? [])];
  const seenLog: number[] = [];
  let changes = 0;
  const deps: ChatDeps = {
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    fetch: async (url, init) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body });
      const f = script.shift();
      return f ? f(url, init) : reply(200, { player: 'me', msgs: [] });
    },
  };
  const client = new ChatClient(deps, { seen: opts.seen === undefined ? null : opts.seen, onChange: () => { changes++; }, onSeen: (id) => seenLog.push(id) });
  return { clock, calls, client, seenLog, changes: () => changes, script, deps };
}
const ok = (msgs: ChatMsg[], player = 'me') => () => reply(200, { player, msgs });

test('mergeMsgs: union by id, ascending, malformed dropped, trimmed to the newest cap', () => {
  const cur = [msg(2), msg(3)];
  const out = mergeMsgs(cur, [msg(1), msg(3, 'x', 'dupe'), { id: 'z' }, null, { id: 4, at: 1, player: 'a' }, msg(5)]);
  assert.deepEqual(out.map((m) => m.id), [1, 2, 3, 5]);
  assert.equal(out[2].text, 'm3', 'the first copy of an id wins');
  const many = mergeMsgs([], Array.from({ length: 700 }, (_, i) => msg(i + 1)), 500);
  assert.equal(many.length, 500);
  assert.equal(many[0].id, 201);
});

test('countUnread: only others after the seen id; null seen = no baseline yet', () => {
  const ms = [msg(1, 'me'), msg(2, 'amy'), msg(3, 'me'), msg(4, 'amy')];
  assert.equal(countUnread(ms, 1, 'me'), 2);
  assert.equal(countUnread(ms, 4, 'me'), 0);
  assert.equal(countUnread(ms, null, 'me'), 0);
});

test('relTime, prettyName, hueOf, pollMode, backoffMs', () => {
  assert.equal(relTime(1000, 1000), 'now');
  assert.equal(relTime(0, 44_000), 'now');
  assert.equal(relTime(0, 60_000), '1 m');
  assert.equal(relTime(0, 5 * 60_000), '5 m');
  assert.equal(relTime(0, 3 * 3600_000), '3 h');
  assert.equal(relTime(0, 2 * 86_400_000), '2 d');
  assert.equal(relTime(5000, 1000), 'now', 'a clock a little behind the host never goes negative');
  assert.equal(prettyName('cousin-joe'), 'Cousin Joe');
  assert.equal(prettyName('hunter'), 'Hunter');
  assert.equal(hueOf('hunter'), hueOf('hunter'));
  assert.notEqual(hueOf('hunter'), hueOf('cousin-joe'));
  assert.ok(hueOf('x') >= 0 && hueOf('x') < 360);
  assert.equal(pollMode(true, true), 'fast');
  assert.equal(pollMode(false, true), 'slow');
  assert.equal(pollMode(true, false), 'off');
  assert.deepEqual([0, 1, 2, 3, 9].map((f) => backoffMs(3000, f)), [3000, 6000, 12_000, 24_000, 60_000]);
  assert.equal(backoffMs(20_000, 1), 40_000);
  assert.equal(backoffMs(20_000, 2), 60_000);
});

test('keyboardLift: lifts the input row just clear of the keyboard and settles back to 0', () => {
  assert.equal(keyboardLift(0, 800, 500), 306, 'row bottom 800, visible bottom 500: lift 300 + 6 margin');
  assert.equal(keyboardLift(306, 494, 500), 306, 'already clear: stable');
  assert.equal(keyboardLift(306, 494, 874), 0, 'keyboard gone (visible bottom back at 874): back to 0');
  assert.equal(keyboardLift(0, 700, 874), 0, 'no keyboard: no lift');
});

test('polls at once on wake, then every 3 s while the Chat tab is shown, asking only for newer ids', async () => {
  const r = rig({ seen: 0, script: [ok([msg(1), msg(2)]), ok([msg(3)])] });
  r.client.setView(true, true);
  await flush();
  assert.deepEqual(r.calls.map((c) => c.url), ['/__chat']);
  assert.deepEqual(r.client.state.msgs.map((m) => m.id), [1, 2]);
  assert.equal(r.client.state.status, 'ready');
  assert.deepEqual(r.clock.pending(), [POLL_MS.fast]);
  await r.clock.advance(POLL_MS.fast);
  assert.equal(r.calls[1].url, '/__chat?after=2');
  assert.deepEqual(r.client.state.msgs.map((m) => m.id), [1, 2, 3]);
  await r.clock.advance(3 * POLL_MS.fast);
  assert.equal(r.calls.length, 5);
});

test('another tab shown: every 20 s; page hidden: nothing; visible again: an immediate poll', async () => {
  const r = rig({ seen: 0 });
  r.client.setView(false, true);
  await flush();
  assert.equal(r.calls.length, 1);
  await r.clock.advance(POLL_MS.slow - 1);
  assert.equal(r.calls.length, 1);
  await r.clock.advance(1);
  assert.equal(r.calls.length, 2);
  r.client.setView(false, false); // page hidden
  assert.deepEqual(r.clock.pending(), [], 'no timer while the page is hidden');
  await r.clock.advance(120_000);
  assert.equal(r.calls.length, 2, 'no requests while hidden');
  r.client.setView(false, true); // visibilitychange -> visible
  await flush();
  assert.equal(r.calls.length, 3, 'resumes immediately');
  r.client.setView(true, true); // opening the tab speeds it up with an immediate poll
  await flush();
  assert.equal(r.calls.length, 4);
  assert.deepEqual(r.clock.pending(), [POLL_MS.fast]);
  r.client.setView(false, true); // leaving the tab: slower cadence, no extra request
  assert.equal(r.calls.length, 4);
  assert.deepEqual(r.clock.pending(), [POLL_MS.slow]);
});

test('unread: the first look is the baseline; later messages from others count while away; own do not; opening the tab clears it', async () => {
  const r = rig({ seen: null, script: [ok([msg(1, 'amy'), msg(2, 'amy')]), ok([msg(3, 'amy'), msg(4, 'me'), msg(5, 'amy')])] });
  r.client.setView(false, true);
  await flush();
  assert.equal(r.client.state.unread, 0, 'history on first launch is not "unread"');
  assert.deepEqual(r.seenLog, [2]);
  await r.clock.advance(POLL_MS.slow);
  assert.equal(r.client.state.unread, 2, 'ids 3 and 5; the player\'s own 4 is not counted');
  r.client.setView(true, true);
  assert.equal(r.client.state.unread, 0);
  assert.deepEqual(r.seenLog, [2, 5]);
});

test('unread: an empty room on the first look still counts the first message that arrives', async () => {
  const r = rig({ seen: null, script: [ok([]), ok([msg(1, 'amy')])] });
  r.client.setView(false, true);
  await flush();
  await r.clock.advance(POLL_MS.slow);
  assert.equal(r.client.state.unread, 1);
});

test('unread: a stored seen id from a past session counts what was missed', async () => {
  const r = rig({ seen: 1, script: [ok([msg(1, 'amy'), msg(2, 'amy'), msg(3, 'amy')])] });
  r.client.setView(false, true);
  await flush();
  assert.equal(r.client.state.unread, 2);
});

test('while the Chat tab is shown nothing is ever unread', async () => {
  const r = rig({ seen: 0, script: [ok([msg(1, 'amy')]), ok([msg(2, 'amy')])] });
  r.client.setView(true, true);
  await flush();
  await r.clock.advance(POLL_MS.fast);
  assert.equal(r.client.state.unread, 0);
  assert.equal(r.seenLog.at(-1), 2);
});

test('errors back off 6, 12, 24 ... s, say "offline", and a good poll resets the pace', async () => {
  const bad = () => reply(502, 'bad gateway');
  const boom = (): Reply => { throw new TypeError('Failed to fetch'); };
  const r = rig({ seen: 0, script: [bad, boom, bad, ok([msg(1)])] });
  r.client.setView(true, true);
  await flush();
  assert.equal(r.client.state.status, 'offline');
  assert.deepEqual(r.clock.pending(), [6000]);
  await r.clock.advance(6000);
  assert.deepEqual(r.clock.pending(), [12_000]);
  await r.clock.advance(12_000);
  assert.deepEqual(r.clock.pending(), [24_000]);
  await r.clock.advance(24_000);
  assert.equal(r.client.state.status, 'ready');
  assert.deepEqual(r.clock.pending(), [POLL_MS.fast], 'back to 3 s');
  assert.equal(r.client.state.msgs.length, 1, 'messages kept through the outage');
});

test('a hung request is aborted at 10 s and retried', async () => {
  const hang = (_u: string, init?: Init): Promise<Reply> => new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))));
  const r = rig({ seen: 0, script: [hang] });
  r.client.setView(true, true);
  await flush();
  assert.equal(r.client.state.status, 'loading');
  await r.clock.advance(10_000);
  assert.equal(r.client.state.status, 'offline');
  assert.deepEqual(r.clock.pending(), [6000]);
});

test('401 stops polling ("log in again"); opening the tab again tries once more', async () => {
  const r = rig({ seen: 0, script: [() => reply(401, 'login'), ok([msg(1)])] });
  r.client.setView(true, true);
  await flush();
  assert.equal(r.client.state.status, 'unauth');
  assert.deepEqual(r.clock.pending(), []);
  await r.clock.advance(120_000);
  assert.equal(r.calls.length, 1, 'no polling while logged out');
  r.client.setView(false, true);
  await flush();
  assert.equal(r.calls.length, 1, 'leaving the tab is not a wake');
  r.client.setView(true, true);
  await flush();
  assert.equal(r.calls.length, 2);
  assert.equal(r.client.state.status, 'ready');
});

test('a host without chat (404, or a 200 that is not our JSON) stops polling and says so', async () => {
  for (const first of [() => reply(404, 'nf'), () => html200, () => reply(200, { nope: true })]) {
    const r = rig({ seen: 0, script: [first] });
    r.client.setView(true, true);
    await flush();
    assert.equal(r.client.state.status, 'off');
    assert.deepEqual(r.clock.pending(), []);
  }
});

test('a throttled poll (429) waits at least retryAfter and does not say offline', async () => {
  const r = rig({ seen: 0, script: [() => reply(429, { retryAfter: 30 })] });
  r.client.setView(true, true);
  await flush();
  assert.equal(r.client.state.status, 'loading');
  assert.deepEqual(r.clock.pending(), [30_000]);
});

test('send: posts the trimmed text, shows it at once, and the next poll does not duplicate it', async () => {
  const mine = msg(7, 'me', 'hello');
  const r = rig({ seen: 0, script: [ok([msg(6, 'amy')]), () => reply(201, { msg: mine }), ok([mine, msg(8, 'amy')])] });
  r.client.setView(true, true);
  await flush();
  const res = await r.client.send('  hello  ');
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(JSON.parse(r.calls[1].body!), { text: 'hello' });
  assert.equal(r.calls[1].method, 'POST');
  assert.deepEqual(r.client.state.msgs.map((m) => m.id), [6, 7]);
  assert.equal(r.client.state.sending, false);
  await r.clock.advance(POLL_MS.fast);
  assert.deepEqual(r.client.state.msgs.map((m) => m.id), [6, 7, 8]);
});

test('send: empty text makes no request; a second send while one is in flight is refused', async () => {
  let release!: (r: Reply) => void;
  const r = rig({ seen: 0, script: [ok([]), () => new Promise<Reply>((res) => { release = res; })] });
  r.client.setView(true, true);
  await flush();
  assert.deepEqual(await r.client.send('   '), { ok: false, reason: 'empty' });
  assert.equal(r.calls.length, 1);
  const first = r.client.send('one');
  await flush();
  assert.deepEqual(await r.client.send('two'), { ok: false, reason: 'busy' });
  release(reply(201, { msg: msg(1, 'me', 'one') }));
  assert.deepEqual(await first, { ok: true });
});

test('send 429: "slow down" for retryAfter seconds, no request while slow, and the note clears itself', async () => {
  const r = rig({ seen: 0, script: [ok([]), () => reply(429, { retryAfter: 2 }), () => reply(201, { msg: msg(1, 'me', 'now') })] });
  r.client.setView(true, true);
  await flush();
  const before = r.changes();
  const res = await r.client.send('hi');
  assert.deepEqual(res, { ok: false, reason: 'slow', retryAfter: 2 });
  assert.equal(r.client.state.slowUntil, r.clock.now() + 2000);
  const n = r.calls.length;
  assert.deepEqual(await r.client.send('again'), { ok: false, reason: 'slow', retryAfter: 2 });
  assert.equal(r.calls.length, n, 'refused locally, no request');
  await r.clock.advance(2000);
  assert.equal(r.client.state.slowUntil, 0);
  assert.ok(r.changes() > before, 'the UI is told when the note should go');
  assert.deepEqual(await r.client.send('now'), { ok: true }, 'sends again once the wait is over');
});

test('send errors: 401, 400/413, offline map to distinct reasons; offline never loses the typed text (the UI keeps it)', async () => {
  const r = rig({ seen: 0, script: [ok([]), () => reply(413, 'too long'), () => { throw new TypeError('Failed to fetch'); }, () => reply(401, 'login')] });
  r.client.setView(true, true);
  await flush();
  assert.deepEqual(await r.client.send('a'), { ok: false, reason: 'invalid' });
  assert.deepEqual(await r.client.send('b'), { ok: false, reason: 'offline' });
  assert.equal(r.client.state.status, 'offline');
  assert.deepEqual(await r.client.send('c'), { ok: false, reason: 'unauth' });
  assert.equal(r.client.state.status, 'unauth');
});

test('keyboardInset: what the keyboard covers (the layout viewport keeps its size on iOS); small differences are browser chrome', () => {
  assert.equal(keyboardInset(874, 574, 0), 300);
  assert.equal(keyboardInset(874, 874, 0), 0);
  assert.equal(keyboardInset(874, 500, 40), 334, 'the page panned by the keyboard (offsetTop) still counts the rest');
  assert.equal(keyboardInset(681, 700, 0), 0, 'never negative');
  assert.ok(keyboardInset(874, 874 - 60, 0) < KEYBOARD_MIN_PX, 'a collapsing Safari toolbar is not a keyboard');
});

test('messages keep the host\'s displayName and clan tag; unknown shapes are tolerated', () => {
  const out = mergeMsgs([], [{ id: 1, at: 1, player: 'joe', text: 'hi', displayName: 'Cousin Joe', tag: 'SKY' }, { id: 2, at: 2, player: 'amy', text: 'yo' }, { id: 3, at: 3, player: 'x', text: 'z', displayName: 5, tag: 7 }]);
  assert.equal(out[0].displayName, 'Cousin Joe');
  assert.equal(out[0].tag, 'SKY');
  assert.equal(out[1].displayName, undefined);
  assert.equal(out[1].tag, null);
  assert.equal(out[2].displayName, undefined, 'a non-string name is dropped');
});

test('the clan channel polls /__chat?channel=clan (with after=), posts to it, and a 403 (not in that clan) stops it', async () => {
  const r = rig({ seen: 0, script: [ok([msg(5, 'amy')]), ok([msg(6, 'amy')]), () => reply(201, { msg: msg(7, 'me', 'hello clan') })] });
  const clan = new ChatClient({ ...r.deps }, { seen: 0, onChange: () => undefined, onSeen: () => undefined, channel: 'clan' });
  clan.setView(true, true);
  await flush();
  assert.equal(r.calls[0].url, '/__chat?channel=clan');
  await r.clock.advance(POLL_MS.fast);
  assert.equal(r.calls[1].url, '/__chat?channel=clan&after=5');
  assert.deepEqual(await clan.send('hello clan'), { ok: true });
  assert.equal(r.calls[2].url, '/__chat?channel=clan');
  assert.equal(r.calls[2].method, 'POST');
  const r2 = rig({ seen: 0, script: [() => reply(403, { error: 'no_clan' })] });
  const gone = new ChatClient(r2.deps, { seen: 0, onChange: () => undefined, onSeen: () => undefined, channel: 'clan' });
  gone.setView(true, true);
  await flush();
  assert.equal(gone.state.status, 'off');
  assert.deepEqual(r2.clock.pending(), [], 'no polling after leaving the clan');
});

test('dispose stops a client for good (a clan channel that no longer exists)', async () => {
  const r = rig({ seen: 0 });
  r.client.setView(true, true);
  await flush();
  r.client.dispose();
  await r.clock.advance(120_000);
  assert.equal(r.calls.length, 1);
  r.client.setView(true, true);
  await flush();
  assert.equal(r.calls.length, 1, 'and a later view change does not wake it');
});

test('mergeMsgs: a poll with nothing new returns the same array (no allocation, nothing to re-render)', () => {
  const cur = [msg(1), msg(2)];
  assert.equal(mergeMsgs(cur, []), cur);
  assert.notEqual(mergeMsgs(cur, [msg(3)]), cur);
});
