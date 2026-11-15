// Order 126: the live-update watcher (src/app/update.ts): a newer sha shows the banner once; reloads at a break or after 5+ min away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUpdater, UPDATE_AWAY_MS } from '../../src/app/update';

function rig(sha = 'aaa', live: string | null = 'aaa') {
  const log: string[] = [];
  const o = { live, brk: false, t: 1000 };
  const u = createUpdater({
    sha, fetchSha: async () => o.live, show: () => log.push('show'), atBreak: () => o.brk, reload: () => log.push('reload'), now: () => o.t,
  });
  return { u, o, log };
}

test('same sha: nothing; a newer sha: the banner once, no reload until a break', async () => {
  const { u, o, log } = rig();
  assert.equal(await u.check(), false);
  u.tick();
  assert.deepEqual(log, []);
  o.live = 'bbb';
  assert.equal(await u.check(), true);
  assert.equal(await u.check(), true);
  u.tick();
  assert.deepEqual(log, ['show'], 'shown once; fighting: no reload');
  o.brk = true;
  u.tick();
  assert.deepEqual(log, ['show', 'reload'], 'the floor-clear break reloads');
});

test('offline, 404 or a dev build: never a banner', async () => {
  const off = rig('aaa', null);
  assert.equal(await off.u.check(), false);
  const dev = rig('dev', 'bbb');
  assert.equal(await dev.u.check(), false);
  assert.deepEqual([...off.log, ...dev.log], []);
});

test('back after 5+ min hidden with an update live: reload at once; a short hide only shows the banner', async () => {
  const a = rig('aaa', 'bbb');
  a.u.hidden(); a.o.t += UPDATE_AWAY_MS - 1;
  await a.u.visible();
  assert.deepEqual(a.log, ['show']);
  const b = rig('aaa', 'bbb');
  b.u.hidden(); b.o.t += UPDATE_AWAY_MS;
  await b.u.visible();
  assert.deepEqual(b.log, ['show', 'reload']);
});
