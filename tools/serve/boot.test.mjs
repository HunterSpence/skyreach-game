// Three-module boot test: node --test tools/serve/boot.test.mjs
// Starts the REAL serve.mjs (a child process, port 0, temp dirs, a fake secret) with the REAL raid.mjs and pvp.mjs beside it and drives one
// request per module through the HTTP server: login, chat, score, clan, Horn, pvp challenge. Then the cross-module contracts: raid's clanPerks
// export against serve's invite / promote enforcement, a settled duel through pvp's duel-ratings.json to the duelRating board, a graceful stop.
// Never touches the PC host's port, secret or saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVE = fileURLToPath(new URL('./serve.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATS = { classId: 'breaker', crew: ['crew1', 'crew2'], abilities: ['overdrive', 'skyfall'], power: 100, bestFloor: 40 };
const HOLDS = { gold: 10_000, keys: 10, glimmer: 5000, gems: { ruby: [8, 8], sapphire: [2, 0] } };

/** One host on a fresh temp dir. opts.ipc: spawn with an IPC channel (the graceful-stop seam); opts.env: extra env. */
async function boot(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'skyboot-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><title>boot</title>');
  writeFileSync(join(dir, 'secret.json'), JSON.stringify({ passcode: 'boot-test-pass-12', cookieKey: 'cd'.repeat(32) }));
  const env = { ...process.env, SKYREACH_SECRET_FILE: join(dir, 'secret.json'), SKYREACH_SAVES_DIR: join(dir, 'saves'), SKYREACH_HOST: '127.0.0.1', ...opts.env };
  for (const k of ['SKYREACH_RAID_MODULE', 'SKYREACH_PVP_MODULE', 'SKYREACH_RAID_DIR', 'SKYREACH_PVP_DIR']) delete env[k]; // the real modules, beside serve.mjs
  const child = spawn(process.execPath, [SERVE, '--port', '0', '--dist', join(dir, 'dist')], { env, stdio: ['ignore', 'pipe', 'pipe', ...(opts.ipc ? ['ipc'] : [])] });
  let out = '', err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const exited = new Promise((r) => child.on('exit', (code, sig) => r({ code, sig })));
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) { port = Number(/skyreach host on http:\/\/127\.0\.0\.1:(\d+)/.exec(out)?.[1] ?? 0); if (!port) await sleep(100); }
  assert.ok(port, `the host did not report a port (stdout ${out}, stderr ${err})`);
  const base = `http://127.0.0.1:${port}`;
  const made = new Set();
  const login = async (name) => { // register a name the first time, log in after that ('Perk Owner' -> perk-owner)
    const username = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const r = await fetch(base + (made.has(username) ? '/__login' : '/__register'), { method: 'POST', body: JSON.stringify({ username, password: 'boot-pass-1' }), headers: { 'content-type': 'application/json' } });
    assert.equal(r.status, 200, `login ${name}`);
    made.add(username);
    return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  };
  const api = async (ck, method, path, body) => {
    const r = await fetch(base + path, { method, headers: { cookie: ck, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  const stop = async () => { if (child.exitCode === null) { child.kill(); await exited; } };
  return { dir, base, child, exited, login, api, stop, log: () => ({ out, err }) };
}
const tmpFiles = (dir) => readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.tmp'));

test('boot: one request per module through the real HTTP server (login, chat, score, clan + Horn, pvp challenge), every one 200/201 as expected', async () => {
  const h = await boot();
  try {
    const ana = await h.login('Ana'), bob = await h.login('Bob');
    assert.equal((await h.api('', 'GET', '/__chat')).status, 401, 'logged out -> 401');
    assert.match((await h.api(ana, 'GET', '/')).t, /<title>boot<\/title>/, 'the game is served after login');

    const chat = await h.api(ana, 'POST', '/__chat', { text: 'hello from the boot test' });
    assert.equal(chat.status, 201); assert.equal(chat.j.msg.player, 'ana');
    assert.equal((await h.api(bob, 'GET', '/__chat')).j.msgs[0].text, 'hello from the boot test');

    for (const ck of [ana, bob]) { const s = await h.api(ck, 'POST', '/__score', { bestFloor: 40, classId: 'breaker' }); assert.equal(s.status, 200); assert.equal(s.j.accepted, true); }

    // clan -> raid.mjs: the Horn needs ctx.clanRole, the attack bound needs ctx.bestFloor(slug), the HP sum needs ctx.clanMembers(clanId)
    assert.equal((await h.api(ana, 'POST', '/__clan', { name: 'Boot Crew', tag: 'BOOT' })).status, 201);
    assert.equal((await h.api(ana, 'POST', '/__clan/invite', { displayName: 'Bob' })).status, 201);
    const clanId = (await h.api(bob, 'GET', '/__clan')).j.invites[0].clanId;
    assert.equal((await h.api(bob, 'POST', '/__clan/accept', { clanId })).status, 200);
    const stats = { bestFloor: 40, tapDamage: 500, crewDps: 200, critChance: 0.1, critMult: 3, classId: 'breaker' };
    const noHorn = await h.api(bob, 'POST', '/__raid/horn', { stats });
    assert.equal(noHorn.status, 403, 'a plain member cannot sound the Horn (ctx.clanRole reaches raid.mjs)');
    const horn = await h.api(ana, 'POST', '/__raid/horn', { stats });
    assert.equal(horn.status, 201, horn.t);
    assert.ok(horn.j.siege.hpMax > 1, `the Siege has HP: the owner counts as a clan member (ctx.clanMembers shape), got ${horn.j.siege.hpMax}`);
    const start = await h.api(ana, 'POST', '/__raid/attack/start', { stats: { ...stats, bestFloor: 99_999 } });
    assert.equal(start.status, 201, start.t);
    assert.equal(start.j.attack.stats.bestFloor, 40 + 25, 'the posted floor is held to the leaderboard value + 25 (ctx.bestFloor(slug) reaches raid.mjs)');
    assert.equal((await h.api(bob, 'GET', '/__raid/state')).j.role, 'member');

    // pvp.mjs: sync both snapshots, then a challenge resolved by display name (ctx.playerByName)
    for (const ck of [ana, bob]) assert.equal((await h.api(ck, 'POST', '/__pvp/sync', { stats: STATS, holds: HOLDS })).status, 200);
    const ch = await h.api(ana, 'POST', '/__pvp/challenge', { to: 'bob', mode: 'fair', stake: { kind: 'glory' } });
    assert.equal(ch.status, 201, ch.t);
    assert.equal((await h.api(bob, 'GET', '/__pvp')).j.incoming.length, 1, 'the target sees the incoming challenge');

    // identity (slice-identity's `ident` is the one profile schema): validated ids, shown in chat, on the board and on the player card
    const set = await h.api(ana, 'POST', '/__profile', { portraitId: 'boss-6', titleId: 'bane-6', nameColorId: 'ember' });
    assert.equal(set.status, 200, set.t); assert.deepEqual(set.j.ident, { portraitId: 'boss-6', titleId: 'bane-6', nameColorId: 'ember', seasonFrameId: null });
    for (const [body, err] of [[{ portraitId: 'Boss 6' }, 'bad_portrait'], [{ portraitId: 'x'.repeat(41) }, 'bad_portrait'], [{ portraitId: 7 }, 'bad_portrait'], [{ portraitId: '' }, 'bad_portrait'],
      [{ titleId: '<b>Admin</b>' }, 'bad_title'], [{ nameColorId: '#ff0000' }, 'bad_color']]) {
      const r = await h.api(ana, 'POST', '/__profile', body); assert.equal(r.status, 400, JSON.stringify(body)); assert.equal(r.j.error, err);
    }
    assert.deepEqual((await h.api(bob, 'GET', '/__profile')).j.ident, { portraitId: null, titleId: null, nameColorId: null, seasonFrameId: null }, 'nothing set: nulls, never the string "undefined"');
    assert.equal((await h.api(ana, 'GET', '/__profile')).j.ident.portraitId, 'boss-6', 'a refused POST changed nothing');
    assert.equal((await h.api(bob, 'GET', '/__chat')).j.msgs[0].ident.portraitId, 'boss-6', 'chat lines carry it');
    assert.equal((await h.api(bob, 'GET', '/__leaderboard')).j.rows.find((r) => r.displayName === 'Ana').ident.titleId, 'bane-6', 'leaderboard rows carry it');
    assert.equal((await h.api(bob, 'GET', '/__player?name=ana')).j.ident.nameColorId, 'ember', 'the player card carries it');
    assert.equal((await h.api(ana, 'POST', '/__profile', { portraitId: null })).j.ident.portraitId, null, 'null clears one field');
    assert.equal((await h.api(ana, 'GET', '/__profile')).j.ident.titleId, 'bane-6', 'and leaves the others alone');
  } finally { await h.stop(); }
  assert.deepEqual(tmpFiles(h.dir), [], 'no half-written temp file is left behind');
  for (const f of ['profiles.json', 'scores.json', 'clans.json']) JSON.parse(readFileSync(join(h.dir, f), 'utf8'));
  for (const f of readdirSync(join(h.dir, 'raid'))) JSON.parse(readFileSync(join(h.dir, 'raid', f), 'utf8'));
});

test('clanPerks: the real raid.mjs export drives serve.mjs\'s member cap and officer slots (30 / 2 at level 1, more with altitude)', async () => {
  const h = await boot();
  try {
    const owner = await h.login('Perk Owner');
    const made = await h.api(owner, 'POST', '/__clan', { name: 'Perk Crew', tag: 'PRK' });
    assert.equal(made.status, 201);
    const clanId = made.j.clan.id;
    const raidClan = join(h.dir, 'raid', `clan-${clanId}.json`);
    const altitude = (xp) => { // what a raid altitude level does to a clan: write the xp raid.mjs reads (level 2 at 100, level 3 at 300)
      mkdirSync(join(h.dir, 'raid'), { recursive: true });
      const c = existsSync(raidClan) ? JSON.parse(readFileSync(raidClan, 'utf8')) : { v: 1, id: clanId, hornWeek: -1, horns: 0, maxCleared: 0, nextSiege: 1, siege: null, last: null, power: {}, attacks: {}, done: {}, altitude: { xp: 0, day: -1, today: {}, seen: {} }, stars: { week: -1, charges: 0, parts: 0, clears: 0 } };
      c.altitude.xp = xp; writeFileSync(raidClan, JSON.stringify(c));
    };
    const members = [];
    for (let i = 1; i <= 29; i++) {
      const name = `Member${String(i).padStart(2, '0')}`, ck = await h.login(name);
      assert.equal((await h.api(owner, 'POST', '/__clan/invite', { displayName: name })).status, 201, `invite ${name}`);
      assert.equal((await h.api(ck, 'POST', '/__clan/accept', { clanId })).status, 200, `accept ${name}`);
      members.push({ name, ck });
    }
    const extra = await h.login('Extra One');
    const full = await h.api(owner, 'POST', '/__clan/invite', { displayName: 'Extra One' });
    assert.deepEqual([full.status, full.j.error], [409, 'full'], 'level 1: the 31st member is refused (memberCap 30)');
    altitude(100); // level 2: memberCap 35
    assert.equal((await h.api(owner, 'POST', '/__clan/invite', { displayName: 'Extra One' })).status, 201, 'level 2 raises the cap');
    assert.equal((await h.api(extra, 'POST', '/__clan/accept', { clanId })).status, 200);

    assert.equal((await h.api(owner, 'POST', '/__clan/promote', { displayName: members[0].name })).status, 200);
    assert.equal((await h.api(owner, 'POST', '/__clan/promote', { displayName: members[1].name })).status, 200);
    const slots = await h.api(owner, 'POST', '/__clan/promote', { displayName: members[2].name });
    assert.deepEqual([slots.status, slots.j.error], [409, 'officer_slots_full'], 'levels 1-2: two officers (officerSlots 2)');
    altitude(300); // level 3: officerSlots 3
    assert.equal((await h.api(owner, 'POST', '/__clan/promote', { displayName: members[2].name })).status, 200, 'level 3 allows a third officer');
  } finally { await h.stop(); }
});

test('duelRating end to end: a settled duel in pvp.mjs -> duel-ratings.json -> GET /__leaderboard?metric=duelRating', { timeout: 60_000 }, async () => {
  const h = await boot();
  try {
    const ann = await h.login('Ann'), ben = await h.login('Ben');
    for (const ck of [ann, ben]) { assert.equal((await h.api(ck, 'POST', '/__score', { bestFloor: 20 })).status, 200); assert.equal((await h.api(ck, 'POST', '/__pvp/sync', { stats: STATS, holds: HOLDS })).status, 200); }
    const board = async (ck) => (await h.api(ck, 'GET', '/__leaderboard?metric=duelRating')).j;
    assert.deepEqual((await board(ann)).rows.map((r) => r.value), [1000, 1000], 'before any duel: both at 1000');
    const ch = await h.api(ann, 'POST', '/__pvp/challenge', { to: 'Ben', mode: 'fair', stake: { kind: 'glory' } });
    assert.equal(ch.status, 201, ch.t);
    const acc = await h.api(ben, 'POST', '/__pvp/respond', { id: ch.j.challenge.id, action: 'accept', holds: HOLDS });
    assert.equal(acc.status, 200, acc.t);
    const id = acc.j.duel.id;
    assert.equal((await h.api(ann, 'POST', `/__pvp/duel/${id}/join`, {})).j.duel.status, 'live');
    // Ben never plays: Ann keeps posting, and 10 s of silence after the bell forfeits Ben (a real, rated result)
    let duel;
    for (let seq = 1; seq <= 24; seq++) {
      await sleep(1000);
      duel = (await h.api(ann, 'POST', `/__pvp/duel/${id}/act`, { seq, dealt: 0 })).j.duel;
      if (duel.status === 'done') break;
    }
    assert.equal(duel.status, 'done', 'the duel settled'); assert.equal(duel.result.winner, 'me');
    assert.equal(duel.result.reason, 'forfeit');
    const ratings = JSON.parse(readFileSync(join(h.dir, 'duel-ratings.json'), 'utf8'));
    assert.deepEqual([ratings.ann.rating, ratings.ben.rating], [1016, 984], 'pvp.mjs wrote the Elo result (K 32, equal ratings)');
    const b = await board(ann);
    assert.deepEqual(b.rows.map((r) => [r.displayName, r.value]), [['Ann', 1016], ['Ben', 984]], 'the board merges them (through pvp.mjs, whichever of ratings() / readRatings() it exports)');
    assert.equal(b.me.duelRating, 1016); assert.equal(b.me.rank, 1);
    assert.equal(b.rival, null); assert.equal((await board(ben)).rival.gap, 32, 'Ben sees Ann as his rival, 32 above');
  } finally { await h.stop(); }
});

test('graceful stop: a stop message flushes pvp.mjs\'s batched state, exits 0 and leaves no temp file', async () => {
  const h = await boot({ ipc: true });
  const ck = await h.login('Stopper');
  assert.equal((await h.api(ck, 'POST', '/__pvp/sync', { stats: STATS, holds: HOLDS })).status, 200); // pvp batches this: it would be written ~1 s later
  const t0 = Date.now();
  h.child.send('shutdown');
  const { code } = await h.exited;
  assert.equal(code, 0, `exit code (stderr ${h.log().err})`);
  assert.ok(Date.now() - t0 < 900, 'it did not simply wait for the one-second batch timer');
  assert.equal(JSON.parse(readFileSync(join(h.dir, 'pvp.json'), 'utf8')).players.stopper.stats.classId, 'breaker', 'the batched state reached the disk');
  assert.match(h.log().out, /message: stopping/);
  assert.deepEqual(tmpFiles(h.dir), []);
  await assert.rejects(fetch(h.base + '/__time'), 'the port is closed');
});

test('graceful stop: SIGTERM (what docker stop sends) does the same (Linux only: a Windows parent cannot deliver it)', { skip: process.platform === 'win32' }, async () => {
  const h = await boot();
  const ck = await h.login('Stopper');
  assert.equal((await h.api(ck, 'POST', '/__pvp/sync', { stats: STATS, holds: HOLDS })).status, 200);
  h.child.kill('SIGTERM');
  assert.equal((await h.exited).code, 0);
  assert.equal(JSON.parse(readFileSync(join(h.dir, 'pvp.json'), 'utf8')).players.stopper.stats.classId, 'breaker');
});

test('Linux defaults: with no env the data lives under ./data (never a C:\\ path), the secret is 0600 (Linux only; the Windows defaults are the live host\'s)', { skip: process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skyboot-'));
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'index.html'), 'x');
  const env = { ...process.env }; for (const k of Object.keys(env)) if (k.startsWith('SKYREACH_')) delete env[k];
  const child = spawn(process.execPath, [SERVE, '--port', '0', '--dist', join(dir, 'dist')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    for (let i = 0; i < 100 && !existsSync(join(dir, 'data', 'serve-secret.json')); i++) await sleep(100);
    assert.ok(existsSync(join(dir, 'data', 'saves')) && existsSync(join(dir, 'data', 'chat')), 'saves and chat dirs are under ./data');
    assert.equal(statSync(join(dir, 'data', 'serve-secret.json')).mode & 0o777, 0o600);
  } finally { child.kill(); }
});
