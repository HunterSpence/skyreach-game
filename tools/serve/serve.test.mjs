// Host self-test (red-team 2026-11-13 findings + cloud saves): node tools/serve/serve.test.mjs  -> PASS/FAIL lines, exit 1 on a FAIL.
// Runs serve.mjs on 127.0.0.1:4198 against a temp dist, a FAKE secret and a temp saves dir; never touches the real ones.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { appendFileSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
const T = mkdtempSync(join(tmpdir(), 'skyserve-'));
const PW = 'test-pass-1';
mkdirSync(join(T, 'dist', 'app'), { recursive: true });
writeFileSync(join(T, 'dist', 'index.html'), '<!doctype html><title>game</title>');
writeFileSync(join(T, 'dist', 'app', 'a.js'), 'x');
writeFileSync(join(T, 'dist', 'version.json'), '{"sha":"abc1234","date":"2026-11-14"}');
mkdirSync(join(T, 'dist', 'assets', 'backgrounds'), { recursive: true });
for (const k of ['tall', 'wide']) writeFileSync(join(T, 'dist', 'assets', 'backgrounds', `title-keyart-${k}.webp`), 'RIFF');
writeFileSync(join(T, 'secret.json'), JSON.stringify({ passcode: 'sky-reach-storm-cloud-42', cookieKey: 'ab'.repeat(32) }));
writeFileSync(join(T, 'raid-test.mjs'), `export async function handle(req, res, ctx) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.endsWith('/boom')) throw new Error('boom');
  const body = req.method === 'POST' ? await ctx.readJson() : null;
  if (req.method === 'POST' && !body) return;
  if (url.pathname.endsWith('/ctx')) return ctx.send(200, { floor: ctx.bestFloor(ctx.player), none: ctx.bestFloor('nobody-at-all'), members: ctx.clanMembers(ctx.clanId), unknown: ctx.clanMembers(99999) });
  ctx.send(200, { player: ctx.player, displayName: ctx.displayName, clanId: ctx.clanId, now: ctx.now(), body, path: url.pathname });
}
import { readFileSync } from 'node:fs';
export async function clanPerks(id) { let v = null; try { v = JSON.parse(readFileSync(${JSON.stringify(join(T, 'perks.json'))}, 'utf8'))[id] ?? null; } catch {} if (v === 'boom') throw new Error('perks boom'); return v; }`);
writeFileSync(join(T, 'pvp-test.mjs'), `export async function handle(req, res, ctx) { ctx.send(200, { who: ctx.player, role: ctx.clanRole(ctx.player), other: ctx.displayNameOf('cousin-joe'), unknownRole: ctx.clanRole('nobody-at-all'), ident: ctx.identityOf?.(ctx.player) ?? null, byName: ctx.playerByName?.('Cousin Joe') ?? null }); }
export async function ratings() { return { hunter: 1250, 'cousin-joe': 1100, nobody: 3000, zed: 'bad', 'scorer1': 99999 }; }
export async function seasonFrames(slug) { return slug === 'hunter' ? ['s1-tempest'] : []; }`);
const env = { ...process.env, SKYREACH_RENAMES_MAX: '1000', SKYREACH_SECRET_FILE: join(T, 'secret.json'), SKYREACH_SAVES_DIR: join(T, 'saves'), SKYREACH_RAID_MODULE: join(T, 'raid-test.mjs'), SKYREACH_PVP_MODULE: join(T, 'pvp-test.mjs') };

// ---- image fixtures: a REAL png (proper CRC and zlib data), and header-valid jpeg / webp (the host reads magic bytes and header sizes, it does not decode) ----
const pngChunk = (type, data) => { const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0); return Buffer.concat([len, t, data, crc]); };
const makePng = (w, h) => { const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x55)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(Buffer.concat(Array(h).fill(row)))), pngChunk('IEND', Buffer.alloc(0))]); };
const hex2 = (n) => n.toString(16).padStart(4, '0');
const makeJpeg = (w, h) => Buffer.from(`ffd8ffe000104a46494600010100000100010000ffc0000b08${hex2(h)}${hex2(w)}01011100ffd9`, 'hex');
const le = (n, bytes) => Buffer.from(Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 0xff));
const riff = (fourcc, payload) => Buffer.concat([Buffer.from('RIFF', 'latin1'), le(4 + 8 + payload.length, 4), Buffer.from('WEBP', 'latin1'), Buffer.from(fourcc, 'latin1'), le(payload.length, 4), payload]);
const makeWebpX = (w, h) => riff('VP8X', Buffer.concat([Buffer.alloc(4), le(w - 1, 3), le(h - 1, 3)]));
const makeWebpL = (w, h) => riff('VP8L', Buffer.concat([Buffer.from([0x2f]), le((w - 1) | ((h - 1) << 14), 4), Buffer.alloc(8)]));
const makeWebpLossy = (w, h) => riff('VP8 ', Buffer.concat([Buffer.alloc(3), Buffer.from([0x9d, 0x01, 0x2a]), le(w, 2), le(h, 2)]));
const EMB = (() => { const src = readFileSync(new URL('./serve.mjs', import.meta.url), 'utf8'); const grab = (k) => [...src.match(new RegExp(`${k}: \\[([^\\]]+)\\]`))[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]); return { shapes: grab('shapes'), symbols: grab('symbols') }; })();
let errs = '', outs = '';
const start = (extra = {}, port = 4198) => {
  const s = spawn(process.execPath, [new URL('./serve.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), '--port', String(port), '--dist', join(T, 'dist')], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  s.stderr.on('data', (d) => (errs += d));
  s.stdout.on('data', (d) => (outs += d));
  return s;
};
let srv = start();
const B = 'http://127.0.0.1:4198';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ready = async () => { for (let i = 0; i < 40; i++) { try { await fetch(B + '/'); return; } catch { await sleep(150); } } };
const rawGet = (path) => new Promise((r) => { const s = net.connect(4198, '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)); let d = ''; s.on('data', (c) => (d += c)); s.on('end', () => r(d.split('\r\n')[0])); s.on('error', () => r('ERR')); });
try {
  for (let i = 0; i < 40; i++) { try { await fetch(B + '/'); break; } catch { await new Promise((r) => setTimeout(r, 150)); } }
  ok((await rawGet('//')).includes('200'), 'GET // answers (login page), no crash');
  { const page = await (await fetch(B + '/')).text();
    ok(/autocomplete="current-password"/.test(page) && /autocomplete="new-password"/.test(page) && /Hunter Lee Productions/.test(page) && !/passcode/i.test(page), 'login page: log in + create account forms, no passcode text'); }
  const authPost = (path, body, hdr = {}) => fetch(B + path, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr }, body: JSON.stringify(body) });
  const ckOf = (r) => r.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const accountsMade = new Set();
  // register a name the first time, log in after that (the name -> username the old gate's way: 'Cousin Joe' -> cousin-joe)
  const login = async (name) => { const username = name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), r = await authPost(accountsMade.has(username) ? '/__login' : '/__register', { username, password: PW });
    if (r.status === 200) accountsMade.add(username);
    return { status: r.status, ck: ckOf(r) }; };
  const h = await login('Hunter'); ok(h.status === 200 && /^sky_player=hunter\.[0-9a-f]{64}$/.test(h.ck), 'register sets the player cookie (and nothing else)');
  const c = await login('Cousin Joe');
  const get = (p, ck) => fetch(B + p, { headers: { cookie: ck } });
  ok((await (await get('/', h.ck)).text()).includes('<title>game</title>'), 'authed GET / serves the game');
  ok((await fetch(B + '/')).headers.get('x-skyreach-gate') === '1', 'no cookie -> login page (marked)');
  // ---------- accounts ----------
  { const X = (n) => ({ 'cf-connecting-ip': `203.0.113.${n}` }); // failures from their own IPs: the loopback test client must not trip its own per-IP cap
    const reg = (username, password, n) => authPost('/__register', { username, password }, X(n)), lin = (username, password, n) => authPost('/__login', { username, password }, X(n));
    const taken = await reg('HUNTER', 'whatever-1', 201); ok(taken.status === 409 && (await taken.json()).error === 'taken', 'register: a taken name (any case) -> 409 taken');
    const short = await reg('ab', 'long-enough', 201), spaced = await reg('bad name', 'long-enough', 201);
    ok(short.status === 400 && (await short.json()).error === 'bad_username' && (await spaced.json()).error === 'bad_username', 'register: a 2-char or spaced name -> 400 bad_username');
    const p5 = await reg('fine-name', '12345', 201), p129 = await reg('fine-name', 'x'.repeat(129), 201);
    ok(p5.status === 400 && (await p5.json()).error === 'bad_password' && (await p129.json()).error === 'bad_password', 'register: a 5- or 129-char password -> 400 bad_password');
    ok((await fetch(B + '/__register', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' })).status === 403, 'register: cross-origin -> 403');
    const t0 = Date.now(), u1 = await lin('nobody-here', 'whatever-1', 202), t1 = Date.now(), u2 = await lin('hunter', 'wrong-pass', 202), t2 = Date.now();
    ok(u1.status === 401 && u2.status === 401 && (await u1.json()).error === 'bad_login' && (await u2.json()).error === 'bad_login', 'login: an unknown user and a wrong password -> the same 401 bad_login');
    ok(t1 - t0 >= 0.4 * (t2 - t1), `login: an unknown user still costs a hash (${t1 - t0} ms vs ${t2 - t1} ms)`);
    const in1 = await lin('  Hunter ', PW, 202); ok(in1.status === 200 && (await in1.json()).player === 'hunter' && /^sky_player=hunter\./.test(ckOf(in1)), 'login: the right password (any case, trimmed name) -> 200 {player} + cookie');
    ok(/HttpOnly; Secure; SameSite=Lax/.test(in1.headers.get('set-cookie')) && /Max-Age=31536000/.test(in1.headers.get('set-cookie')), 'login: the cookie is HttpOnly, Secure, SameSite=Lax, 1 year');
    await reg('locky', 'locky-pass', 203);
    for (let i = 0; i < 5; i++) await lin('locky', 'nope-nope', 204 + i); // 5 IPs: the lock is per name, not per IP
    const lk = await lin('locky', 'locky-pass', 210), lj = await lk.json();
    ok(lk.status === 429 && lj.error === 'locked' && lj.retryAfter >= 1 && lj.retryAfter <= 60, `lockout: 5 failed logins lock that name for 60 s, even with the right password (got ${lk.status} ${JSON.stringify(lj)})`);
    ok((await lin('hunter', PW, 210)).status === 200, 'lockout: other names still log in');
    writeFileSync(join(T, 'saves', 'oldie.json'), JSON.stringify({ code: 'SKY1legacy', playSeconds: 500, savedAt: 1 }));
    const old = await reg('Oldie', 'oldie-pass', 211), oc = ckOf(old);
    ok(old.status === 200 && (await (await get('/__save', oc)).json()).save?.code === 'SKY1legacy', 'legacy: the first register of a name that has a save but no account claims that save');
    ok(outs.includes('claimed legacy save oldie'), 'legacy: the claim is logged');
    ok((await reg('oldie', 'other-pass', 211)).status === 409, 'legacy: a second register of it -> 409 taken');
    const raw = readFileSync(join(T, 'accounts.json'), 'utf8'), aj = JSON.parse(raw);
    ok(!raw.includes(PW) && !raw.includes('oldie-pass') && !raw.includes('locky-pass') && /^[0-9a-f]{32}$/.test(aj.hunter.salt) && /^[0-9a-f]{128}$/.test(aj.hunter.hash) && aj.hunter.lastLogin >= aj.hunter.createdAt,
      'accounts.json: a random salt + scrypt hash per account, no plaintext password anywhere');
    const lo = await fetch(B + '/__logout', { method: 'POST', headers: { cookie: oc } });
    ok(lo.status === 200 && lo.headers.getSetCookie().some((x) => /^sky_player=;.*Max-Age=0/.test(x)), 'logout: 200 and the cookie is cleared');
    ok((await fetch(B + '/__logout', { method: 'POST', headers: { origin: 'https://evil.example' } })).status === 403, 'logout: cross-origin -> 403');
    const hm = (s) => createHmac('sha256', 'ab'.repeat(32)).update(s).digest('hex');
    const oldGate = `sky_player=hunter.${hm('player:hunter')}`, ghost = `sky_player=ghost.${hm(`player:ghost:${aj.hunter.createdAt}`)}`, swapped = `sky_player=cousin-joe.${h.ck.split('.')[1]}`;
    for (const [ck, what] of [[oldGate, 'a cookie minted by the old passcode gate'], [ghost, 'a signed cookie for a name with no account'], [swapped, "one player's signature on another's name"], [h.ck.replace(/.$/, (x) => (x === '0' ? '1' : '0')), 'a flipped signature']])
      ok((await get('/__save', ck)).status === 401 && (await get('/', ck)).headers.get('x-skyreach-gate') === '1', `forgery: ${what} -> 401 / login page`);
    ok((await fetch(B + '/assets/backgrounds/title-keyart-tall.webp')).status === 200 && (await fetch(B + '/assets/backgrounds/title-keyart-wide.webp')).status === 200, 'gate: the login page key art is served without a login');
    ok((await fetch(B + '/app/a.js')).headers.get('x-skyreach-gate') === '1' && (await fetch(B + '/index.html')).headers.get('x-skyreach-gate') === '1', 'gate: the game files stay behind the login');
    const routes = ['/__save', '/__chat', '/__profile', '/__score', '/__leaderboard', '/__player?name=Hunter', '/__gift', '/__mail', '/__mail/claim', '/__clan', '/__clan/invite', '/__clan/accept',
      '/__clan/decline', '/__clan/leave', '/__clan/kick', '/__clan/promote', '/__clan/emblem', '/__raid/ping', '/__pvp/duel'];
    let shut = 0; for (const r of routes) for (const ck of ['', oldGate]) shut += (await get(r, ck)).status === 401 ? 1 : 0;
    ok(shut === routes.length * 2, `gate: every /__ data route -> 401 without a valid account cookie (${shut}/${routes.length * 2})`); }
  ok((await get('/nope.js', h.ck)).status === 404, 'missing file with extension -> 404');
  ok((await (await get('/climb/route', h.ck)).text()).includes('game'), 'extensionless route -> SPA');
  ok((await rawGet('/..%c0%af')).includes('200') || (await rawGet('/..%c0%af')).includes('40'), 'malformed %c0%af answers');
  const bad = await fetch(B + '/%E0%A4%A', { headers: { cookie: h.ck } }); ok(bad.status === 400, `bad percent-encoding -> 400 (got ${bad.status})`);
  const put = (ck, body, extra = {}) => fetch(B + '/__save', { method: 'PUT', headers: { cookie: ck, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  ok((await (await get('/__save', h.ck)).json()).save === null, 'no save yet -> save null');
  ok((await put(h.ck, { code: 'SKY1abc', playSeconds: 100 })).status === 200, 'PUT save');
  { const g = await (await get('/__save', h.ck)).json(); ok(g.save.playSeconds === 100 && g.player === 'hunter', 'GET returns it + player'); }
  ok((await (await get('/__save', c.ck)).json()).save === null, 'other player has their own save');
  await new Promise((r) => setTimeout(r, 2100));
  const st = await put(h.ck, { code: 'SKY1old', playSeconds: 10 }); ok(st.status === 409, `stale writer -> 409 (got ${st.status})`);
  await new Promise((r) => setTimeout(r, 2100));
  ok((await put(h.ck, { code: 'SKY1old', playSeconds: 10, force: true })).status === 200, 'force overrides');
  ok((await put(h.ck, { code: 'x', playSeconds: 1 })).status === 429, 'rate limited within 2 s');
  ok((await fetch(B + '/__save', { method: 'PUT', headers: { cookie: h.ck, 'content-type': 'text/plain' }, body: '{}' })).status === 415, 'non-JSON -> 415');
  await new Promise((r) => setTimeout(r, 2100));
  ok((await put(h.ck, { code: 'SKY1', playSeconds: 5 }, { origin: 'https://evil.example' })).status === 403, 'cross-origin -> 403');
  const forged = h.ck.replace(/sky_player=hunter\.[0-9a-f]+/, 'sky_player=cousin-joe.' + 'a'.repeat(64));
  ok((await get('/__save', forged)).status === 401, 'forged player cookie -> 401');
  ok((await fetch(B + '/__save')).status === 401, 'unauthenticated save -> 401');
  // ---------- save safety at the v0.1 -> v0.2 cutover: the version ratchet and the permanent pre-v3 copy ----------
  { const vc = (v, n = 0) => `SKY1:${btoa(JSON.stringify({ v, n }))}:00000000`; // the host reads `v` out of the code itself; it does not check the hash
    const w = await login('Cutover'), dirOf = join(T, 'saves', 'cutover');
    const pre = () => { try { return JSON.parse(readFileSync(join(dirOf, 'pre-v3.json'), 'utf8')); } catch { return null; } };
    const stored = async () => (await (await get('/__save', w.ck)).json()).save;
    ok((await put(w.ck, { code: vc(1), playSeconds: 100 })).status === 200 && pre() === null, 'ratchet: a first v1 save -> 200, no pre-v3 copy yet');
    await sleep(2100);
    ok((await put(w.ck, { code: vc(3), playSeconds: 200 })).status === 200, 'ratchet: v1 -> v3 (the upgrade) -> 200');
    ok(pre()?.code === vc(1) && pre().playSeconds === 100, 'pre-v3.json holds the last v1 save');
    await sleep(2100);
    for (const force of [false, true]) {
      const r = await put(w.ck, { code: vc(1, 9), playSeconds: 99999, ...(force ? { force } : {}) });
      ok(r.status === 409 && (await r.json()).error === 'older_version', `ratchet: a v1 PUT over a v3 save -> 409 older_version (force ${force}, got ${r.status})`);
    }
    ok((await stored()).code === vc(3), 'ratchet: the v3 save is untouched');
    for (let i = 0; i < 35; i++) writeFileSync(join(dirOf, `${1_000_000_000_000 + i}.json`), '{}'); // more rolling copies than are kept
    ok((await put(w.ck, { code: vc(3, 1), playSeconds: 300 })).status === 200 && (await stored()).code === vc(3, 1), 'ratchet: the same version is still accepted');
    const nums = readdirSync(dirOf).filter((x) => /^\d+\.json$/.test(x));
    ok(nums.length === 30 && !nums.includes('1000000000000.json') && pre()?.code === vc(1), `pre-v3.json survives the rolling prune (kept ${nums.length} rolling copies)`);
    ok(readdirSync(dirOf).some((x) => x > '1000000000034.json' && /^\d+\.json$/.test(x)), 'the rolling backup still runs beside pre-v3.json'); }
  // ---------- login limiter: per real client IP (the proxy's header counts only from a local peer), and a global cap that only stops a flood ----------
  { // a wrong try is an unknown name (one hash each) or, for the floods, a name too short to exist (counted the same, no hash)
    const att = (base, ip, user = 'x', pw = 'wrong-pass', hdr = 'cf-connecting-ip') => fetch(base + '/__login', { method: 'POST', body: JSON.stringify({ username: user, password: pw }), headers: { 'content-type': 'application/json', ...(ip ? { [hdr]: ip } : {}) } });
    const good = (base, ip, hdr) => att(base, ip, 'hunter', PW, hdr);
    let r; for (let i = 0; i < 20; i++) r = await att(B, '203.0.113.7', `lim${i}`);
    const r21 = await att(B, '203.0.113.7', 'lim99');
    ok(r.status === 401 && r21.status === 429 && (await r21.json()).error === 'too_many', 'limiter: the 21st wrong try from one IP in an hour -> 429 too_many');
    ok((await good(B, '203.0.113.7')).status === 429, 'limiter: a right password from the locked IP is refused too');
    ok((await good(B, '203.0.113.8')).status === 200, 'limiter: one IP locked does not lock another');
    for (let i = 0; i < 25; i++) await Promise.all(Array.from({ length: 10 }, (_, j) => att(B, `198.51.100.${i * 10 + j}`)));
    ok((await good(B, '192.0.2.1')).status === 200, 'limiter: 250 wrong tries from 250 IPs (past the old global 200) do not lock out a login');
    for (let i = 0; i < 20; i++) await att(B, `${i}.1.1.1, 203.0.113.50`, 'x', 'wrong-pass', 'x-forwarded-for');
    ok((await att(B, '5.5.5.5, 203.0.113.50', 'x', 'wrong-pass', 'x-forwarded-for')).status === 429 && (await good(B, '5.5.5.5, 203.0.113.51', 'x-forwarded-for')).status === 200,
      'limiter: x-forwarded-for keys on the LAST hop (the one the proxy appended), not the client-written first');
    const regX = (base, ip) => fetch(base + '/__register', { method: 'POST', body: '{"username":"x"}', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip } });
    for (let i = 0; i < 20; i++) await regX(B, '203.0.113.60');
    ok((await regX(B, '203.0.113.60')).status === 429, 'limiter: /__register shares the per-IP cap');
    const side = async (port, e, f) => { const x = start({ SKYREACH_SAVES_DIR: join(T, `x${port}`, 'saves'), ...e }, port); // its own data dir: it must not rewrite the main server's profiles.json
      try { for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await sleep(150); } } await f(`http://127.0.0.1:${port}`); }
      finally { x.kill(); } };
    await side(4197, {}, async (base) => {
      for (let i = 0; i < 20; i++) await Promise.all(Array.from({ length: 100 }, (_, j) => att(base, `10.${i}.${j}.1`)));
      ok((await good(base, '192.0.2.99')).status === 429, 'limiter: 2000 wrong tries in an hour trip the global flood cap'); });
    await side(4196, { SKYREACH_TRUST_PROXY: '0' }, async (base) => {
      for (let i = 0; i < 20; i++) await att(base, `10.9.9.${i}`);
      ok((await att(base, '10.9.9.200')).status === 429, 'limiter: with the proxy header untrusted, rotating cf-connecting-ip does not evade the per-IP cap'); });
    await side(4189, { SKYREACH_LOCK_MS: '400' }, async (base) => {
      const post = (path, password, ip) => fetch(base + path, { method: 'POST', body: JSON.stringify({ username: 'locky', password }), headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip } });
      await post('/__register', 'locky-pass', '10.8.0.1'); for (let i = 0; i < 5; i++) await post('/__login', 'nope-nope', `10.8.1.${i}`);
      const locked = (await post('/__login', 'locky-pass', '10.8.2.1')).status; await sleep(500);
      ok(locked === 429 && (await post('/__login', 'locky-pass', '10.8.2.2')).status === 200, `lockout: it ends after LOCK_MS (got ${locked}, then a login)`); });
    await side(4188, { SKYREACH_RENAMES_MAX: '1' }, async (base) => { // the real default: one name change per account
      const r = await fetch(base + '/__register', { method: 'POST', body: JSON.stringify({ username: 'renamer', password: PW }), headers: { 'content-type': 'application/json' } }), ck = ckOf(r);
      const pr = async (displayName) => { const x = await fetch(base + '/__profile', { method: 'POST', body: JSON.stringify({ displayName }), headers: { cookie: ck, 'content-type': 'application/json' } }); return { status: x.status, j: await x.json() }; };
      const same = await pr('Renamer'), first = await pr('Sky Pilot'), second = await pr('Other Name'), again = await pr('Sky Pilot');
      ok(same.status === 200 && first.status === 200 && second.status === 409 && second.j.error === 'rename_used' && again.status === 200,
        `rename: the register name, then ONE change; a second -> 409 rename_used; re-saving the current name is fine (got ${same.status} ${first.status} ${second.status} ${again.status})`);
      ok(JSON.parse(readFileSync(join(T, 'x4188', 'profiles.json'), 'utf8')).renamer.renames === 1, 'rename: the count is kept in profiles.json'); }); }
  ok((await fetch(B + '/', { method: 'DELETE' })).status === 405, 'DELETE -> 405');
  ok((await fetch(B + '/manifest.webmanifest')).status !== 500, 'public file without cookie');
  { const v = await fetch(B + '/version.json'); // order 126: an open tab polls it, logged in or not, and never from a cache
    ok(v.status === 200 && (await v.json()).sha === 'abc1234' && v.headers.get('cache-control') === 'no-cache', `version.json: public and no-cache (got ${v.status} ${v.headers.get('cache-control')})`); }
  // ---------- global chat (gate CH1) ----------
  const chatGet = (ck, q = '') => fetch(B + '/__chat' + q, { headers: { cookie: ck } });
  const chatPost = (ck, body, extra = {}) => fetch(B + '/__chat', { method: 'POST', headers: { cookie: ck, 'content-type': 'application/json', ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  ok((await fetch(B + '/__chat')).status === 401, 'chat: logged out GET -> 401');
  ok((await fetch(B + '/__chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"hi"}' })).status === 401, 'chat: logged out POST -> 401');
  ok((await chatGet(forged)).status === 401, 'chat: forged player cookie -> 401');
  { const g = await (await chatGet(h.ck)).json(); ok(g.player === 'hunter' && Array.isArray(g.msgs) && g.msgs.length === 0, 'chat: empty room -> {player, msgs: []}'); }
  let all = 0; for (let i = 0; i < 250; i++) all += (await chatGet(h.ck, '?after=0')).status === 200 ? 1 : 0;
  ok(all === 250 && (await login('Hunter')).status === 200, 'chat: 250 polls in a row all 200, no limiter trips (login still works)');
  const m1 = await chatPost(h.ck, { text: '  hello sky  ', player: 'cousin-joe', name: 'cousin-joe', id: 99 });
  const m1b = await m1.json();
  ok(m1.status === 201 && m1b.msg.text === 'hello sky' && m1b.msg.id === 1 && typeof m1b.msg.at === 'number', 'chat: POST -> 201 {msg}, trimmed, id 1');
  ok(m1b.msg.player === 'hunter', 'chat: name comes from the signed cookie, never the body');
  const r429 = await chatPost(h.ck, { text: 'too fast' }); const r429b = await r429.json();
  ok(r429.status === 429 && r429b.retryAfter >= 1, `chat: second post inside 1.2 s -> 429 {retryAfter} (got ${r429.status} ${JSON.stringify(r429b)})`);
  ok((await chatPost(c.ck, { text: 'x'.repeat(281) })).status === 413, 'chat: 281 chars -> 413');
  const z = await login('Zed');
  ok((await chatPost(z.ck, { text: 'y'.repeat(5000) })).status === 413, 'chat: body over 4 KB -> 413');
  ok((await chatPost(c.ck, { text: 'x' }, { origin: 'https://evil.example' })).status === 403, 'chat: cross-origin POST -> 403');
  ok((await fetch(B + '/__chat', { method: 'POST', headers: { cookie: c.ck, 'content-type': 'text/plain' }, body: '{"text":"x"}' })).status === 415, 'chat: non-JSON POST -> 415');
  const amy = await login('Amy');
  const dirty = await (await chatPost(amy.ck, { text: '\u200B  Cafe\u0301 a\u200Bb\u202Ec\x00d\u2066e\uFEFFf\u200Fg\th \u202E' })).json();
  ok(dirty.msg?.text === 'Caf\u00e9 abcdefg h', `chat: control, zero-width and bidi characters stripped, NFC, trimmed (got ${JSON.stringify(dirty.msg?.text)})`);
  await sleep(1300); // past the 1.2 s gap for everyone above
  ok((await chatPost(amy.ck, { text: '\u200B \u202E\x07' })).status === 400, 'chat: empty after cleaning -> 400');
  await sleep(1300);
  ok((await chatPost(amy.ck, '{not json')).status === 400 && (await chatPost(z.ck, { text: 42 })).status === 400, 'chat: bad JSON / non-string text -> 400');
  const m2 = await (await chatPost(c.ck, { text: '<img src=x onerror=alert(1)> hi hunter' })).json();
  ok(m2.msg.player === 'cousin-joe' && m2.msg.id === 3 && m2.msg.text.startsWith('<img'), 'chat: second player posts; HTML is kept as plain text');
  { const g = await (await chatGet(h.ck)).json(), cg = await (await chatGet(c.ck)).json();
    ok(g.msgs.map((m) => m.id).join() === '1,2,3' && g.msgs[2].player === 'cousin-joe' && cg.player === 'cousin-joe' && cg.msgs.length === 3, 'chat: two players see each other, ids ascending');
    const n = await (await chatGet(h.ck, '?after=2')).json(), none = await (await chatGet(h.ck, '?after=3')).json();
    ok(n.msgs.length === 1 && n.msgs[0].id === 3 && none.msgs.length === 0, 'chat: ?after=<id> returns only newer messages'); }
  ok(srv.exitCode === null, 'chat: server alive after the abuse');

  // ---------- profiles, scores, clans: logged out ----------
  const api = async (ck, method, path, body, extra = {}) => { const r = await fetch(B + path, { method, headers: { ...(ck ? { cookie: ck } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, j }; };
  for (const [m, path, body] of [['GET', '/__profile'], ['POST', '/__profile', { displayName: 'Nope' }], ['POST', '/__score', { bestFloor: 1 }], ['GET', '/__leaderboard'], ['GET', '/__leaderboard?view=clans'],
    ['GET', '/__clan'], ['POST', '/__clan', { name: 'Nope', tag: 'NO' }], ['POST', '/__clan/invite', { displayName: 'x' }], ['POST', '/__clan/accept', { clanId: 1 }], ['POST', '/__clan/decline', { clanId: 1 }],
    ['POST', '/__clan/leave', {}], ['POST', '/__clan/kick', { displayName: 'x' }], ['POST', '/__clan/promote', { displayName: 'x' }], ['GET', '/__chat?channel=clan']])
    ok((await api(null, m, path, body)).status === 401, `social: logged out ${m} ${path} -> 401`);


  // ---------- time authority and the raid extension point ----------
  { const r = await fetch(B + '/__time'), j = await r.json();
    ok(r.status === 200 && Math.abs(j.now - Date.now()) < 5000 && j.tz === 'UTC' && /no-store/.test(r.headers.get('cache-control')), `time: GET /__time without login -> {now, tz: 'UTC'}, no-store (got ${r.status} ${JSON.stringify(j)})`);
    const d = Date.parse(r.headers.get('date')); ok(Math.abs(d - j.now) < 2000 && Math.abs(d - Date.now()) < 2000, 'time: the Date header is the current time'); }
  ok((await fetch(B + '/__time', { method: 'POST' })).status === 405, 'time: POST -> 405');
  { for (const path of ['/__chat', '/__leaderboard', '/__clan']) { const r = await fetch(B + path, { headers: { cookie: h.ck } }); ok(Math.abs(Date.parse(r.headers.get('date')) - Date.now()) < 2000, `time: ${path} carries an accurate Date header`); } }
  ok((await fetch(B + '/__raid/ping')).status === 401, 'raid: logged out -> 401');
  { const g = await api(h.ck, 'GET', '/__raid/ping?x=1'); ok(g.status === 200 && g.j.player === 'hunter' && g.j.displayName === 'Hunter' && g.j.clanId === null && Math.abs(g.j.now - Date.now()) < 5000 && g.j.path === '/__raid/ping', `raid: the module gets {player, displayName, clanId, now} (got ${JSON.stringify(g.j)})`); }
  { const g = await api(h.ck, 'POST', '/__raid/start', { boss: 'dragon' }); ok(g.status === 200 && g.j.body.boss === 'dragon', 'raid: readJson hands the module the JSON body'); }
  { const g = await api(h.ck, 'POST', '/__raid/start', { x: 'y'.repeat(5000) }); ok(g.status === 413, 'raid: readJson answers 413 for a big body'); }
  ok((await fetch(B + '/__raid/start', { method: 'POST', headers: { cookie: h.ck, 'content-type': 'text/plain' }, body: '{}' })).status === 415 && (await api(h.ck, 'POST', '/__raid/start', {}, { origin: 'https://evil.example' })).status === 403, 'raid: non-JSON writes -> 415 and cross-origin writes -> 403 before the module runs');
  ok((await api(h.ck, 'GET', '/__raid/boom')).status === 500 && srv.exitCode === null && (await api(h.ck, 'GET', '/__raid/ping')).status === 200, 'raid: a module that throws -> 500 and the host stays up');

  // ---------- profiles ----------
  const prof = (ck, displayName, extra) => api(ck, 'POST', '/__profile', { displayName }, extra);
  ok((await api(h.ck, 'GET', '/__profile')).j.displayName === 'Hunter' && (await api(c.ck, 'GET', '/__profile')).j.displayName === 'Cousin Joe', 'profile: a name starts as the login name, tidied');
  ok((await api(h.ck, 'GET', '/__profile')).j.player === 'hunter', 'profile: the login slug stays the identity');
  { const r = await prof(h.ck, '  Sky   Lord '); ok(r.status === 200 && r.j.displayName === 'Sky Lord', `profile: rename trims and collapses spaces (got ${JSON.stringify(r.j)})`); }
  ok((await api(h.ck, 'GET', '/__profile')).j.displayName === 'Sky Lord' && (await (await get('/__save', h.ck)).json()).player === 'hunter', 'profile: GET shows it; the save key is still the login name');
  for (const [name, code] of [['a', 'short'], ['   ', 'short'], ['x'.repeat(17), 'long'], ['bad<name>', 'chars'], ['\u{1F600}\u{1F600}', 'chars'], ['-_-', 'chars'], ['\u200B\u202E', 'short']]) {
    const r = await prof(c.ck, name); ok(r.status === 400 && r.j.error === code, `profile: ${JSON.stringify(name)} -> 400 ${code} (got ${r.status} ${JSON.stringify(r.j)})`); }
  { const r = await prof(c.ck, 'Jo\u200B\u202Ee_9-x'); ok(r.status === 200 && r.j.displayName === 'Joe_9-x', `profile: control and bidi characters stripped (got ${JSON.stringify(r.j)})`); }
  { const r = await prof(c.ck, 'Cousin Joe'); ok(r.status === 200, 'profile: back to the same name is fine'); }
  { const r = await prof(c.ck, 'sKy lOrD'); ok(r.status === 409 && r.j.error === 'taken', `profile: unique case-insensitively -> 409 (got ${r.status})`); }
  ok((await prof(h.ck, 'SKY LORD')).status === 200 && (await api(h.ck, 'GET', '/__profile')).j.displayName === 'SKY LORD', 'profile: changing only your own name case is allowed');
  { const r = await prof(c.ck, 'hunter'); ok(r.status === 200, 'profile: a name nobody holds any more is free'); await prof(c.ck, 'Cousin Joe'); }
  { const g = await (await chatGet(c.ck)).json(); ok(g.msgs[0].player === 'hunter' && g.msgs[0].displayName === 'SKY LORD' && g.msgs[2].displayName === 'Cousin Joe', 'profile: chat shows the CURRENT display name on old messages; player stays the login slug'); }
  ok((await prof(c.ck, 'x', { origin: 'https://evil.example' })).status === 403 && (await fetch(B + '/__profile', { method: 'POST', headers: { cookie: c.ck, 'content-type': 'text/plain' }, body: '{}' })).status === 415, 'profile: cross-origin -> 403, non-JSON -> 415');
  { const nm = await login('Namer'); let last; for (let i = 1; i <= 5; i++) last = await prof(nm.ck, `Namer${i}`);
    const six = await prof(nm.ck, 'Namer6'); ok(last.status === 200 && six.status === 429 && six.j.retryAfter >= 1, `profile: 6th change in an hour -> 429 (got ${six.status} ${JSON.stringify(six.j)})`);
    ok((await api(nm.ck, 'GET', '/__profile')).j.displayName === 'Namer5', 'profile: the refused change did not apply'); }

  // ---------- score: the 10 s gap (this instance runs the default) ----------
  const s1 = await login('Scorer1');
  const score = (ck, body) => api(ck, 'POST', '/__score', body);
  { const a = await score(s1.ck, { bestFloor: 10, playSeconds: 600, classId: 'breaker' }), b = await score(s1.ck, { bestFloor: 11, playSeconds: 601 });
    ok(a.status === 200 && a.j.accepted === true && b.status === 429 && b.j.retryAfter >= 1, `score: 1 post per 10 s -> 429 {retryAfter} (got ${a.status} ${b.status})`); }

  // restart #1 over a damaged file: a corrupt line, an out-of-order line and a torn last line are skipped, ids stay monotonic
  const chatFile = join(T, 'chat', 'chat.jsonl');
  const stop = () => new Promise((r) => { srv.once('exit', r); srv.kill(); });
  await stop();
  appendFileSync(chatFile, 'not json at all\n{"id":1,"at":1,"player":"x","text":"old id"}\n{"id":"7"}\n{"id":99,"at":1,"pla');
  srv = start({ SKYREACH_CHAT_GAP_MS: '0', SKYREACH_SCORE_GAP_MS: '0' }); await ready(); // gap 0 only so the per-minute cap below is reachable
  { const g = await (await chatGet(h.ck)).json();
    ok(g.msgs.map((m) => m.id).join() === '1,2,3' && g.msgs[0].text === 'hello sky', 'chat: messages survive a restart; corrupt lines skipped'); }
  const m4 = await (await chatPost(h.ck, { text: 'after restart' })).json();
  ok(m4.msg.id === 4, `chat: ids continue after a restart (got ${m4.msg?.id})`);
  const lines = readFileSync(chatFile, 'utf8').split('\n').filter(Boolean);
  ok(JSON.parse(lines[lines.length - 1]).text === 'after restart', 'chat: a torn last line does not swallow the next message');
  // per-player cap: 20 posts a minute
  const rl = await login('Rate'); let made = 0;
  for (let i = 0; i < 20; i++) made += (await chatPost(rl.ck, { text: `m${i}` })).status === 201 ? 1 : 0;
  const over = await chatPost(rl.ck, { text: 'm20' }), overB = await over.json();
  ok(made === 20 && over.status === 429 && overB.retryAfter >= 1 && overB.retryAfter <= 60, `chat: 21st post inside a minute -> 429 (made ${made}, got ${over.status} ${JSON.stringify(overB)})`);


  ok((await api(h.ck, 'GET', '/__profile')).j.displayName === 'SKY LORD', 'profile: display names survive a restart');
  { const g = await (await api(s1.ck, 'GET', '/__leaderboard')).j; ok(g.me?.bestFloor === 10 && g.me.classId === 'breaker', 'score: survives a restart'); }
  ok(srv.exitCode === null && !readdirSync(T).some((f) => f.includes('.corrupt-')), 'social: nothing corrupt so far');

  // ---------- scores and the players leaderboard (gap 0 now) ----------
  { const a = await score(s1.ck, { bestFloor: 8, playSeconds: 650 }); ok(a.status === 200 && a.j.accepted && a.j.bestFloor === 10, 'score: bestFloor never goes down'); }
  { const a = await score(s1.ck, { bestFloor: 12.9, playSeconds: 660, summitLevel: 99999999, reforges: 1e12, classId: 'BAD ID!' }), me = (await (await api(s1.ck, 'GET', '/__leaderboard')).j).me;
    ok(a.j.bestFloor === 12 && me.summitLevel === 10000 && me.reforges === 100000 && me.classId === 'breaker', `score: integers, clamped; a bad classId keeps the old one (got ${JSON.stringify(me)})`); }
  { const a = await score(s1.ck, { bestFloor: 5000, playSeconds: 661 }); ok(a.status === 200 && a.j.accepted === false && a.j.bestFloor === 12, 'score: a rise of more than 500 floors per minute of play is ignored'); }
  { const a = await score(s1.ck, { bestFloor: 12 + 83, playSeconds: 660 + 10 }), b = await score(s1.ck, { bestFloor: 12 + 83 + 85, playSeconds: 680 });
    ok(a.j.accepted === true && b.j.accepted === false, `score: the 500 per minute line is exact (10 s -> 83 floors ok; +85 in 10 s refused) (got ${a.j.accepted} ${b.j.accepted})`); }
  for (const body of [{ bestFloor: -1 }, { bestFloor: '9' }, { bestFloor: null }, {}, { bestFloor: 1, playSeconds: -5 }, { bestFloor: 1, playSeconds: 'x' }])
    ok((await score(s1.ck, body)).status === 400, `score: bad body ${JSON.stringify(body)} -> 400`);
  ok((await score(s1.ck, [1])).status === 400, 'score: non-object body -> 400');
  const huge = await login('Huge'); ok((await score(huge.ck, { bestFloor: 1e300, playSeconds: 5 })).j.bestFloor === 100000, 'score: the first post is clamped to the maximum');
  const wall = await login('Wall'); await score(wall.ck, { bestFloor: 5 });
  ok((await score(wall.ck, { bestFloor: 9999 })).j.accepted === false, 'score: without playSeconds the host clock is the limit');
  const s2 = await login('Scorer2'), s3 = await login('Scorer3');
  await score(s2.ck, { bestFloor: 20, playSeconds: 1200 }); await sleep(30); await score(s3.ck, { bestFloor: 20, playSeconds: 1200 });
  { const g = (await (await api(s3.ck, 'GET', '/__leaderboard')).j);
    ok(g.rows.map((r) => r.displayName).join() === 'Huge,Scorer1,Scorer2,Scorer3,Wall' && g.rows.map((r) => r.rank).join() === '1,2,3,4,5', `leaderboard: bestFloor desc, a tie goes to whoever got there first (got ${g.rows.map((r) => r.displayName)})`);
    ok(g.me.rank === 4 && g.me.displayName === 'Scorer3' && g.rows[1].classId === 'breaker' && typeof g.rows[0].updatedAt === 'number', 'leaderboard: me.rank, class and updatedAt'); }
  ok((await (await api(h.ck, 'GET', '/__leaderboard')).j).me === null, 'leaderboard: a player with no score has me: null');
  await prof(s1.ck, 'Zed Prime');
  ok((await (await api(h.ck, 'GET', '/__leaderboard')).j).rows.some((r) => r.displayName === 'Zed Prime'), 'leaderboard: shows the current display name');
  { let last; for (let i = 0; i < 55; i++) { const pl = await login(`P${String(i).padStart(2, '0')}`); last = i === 0 ? pl : last; await score(pl.ck, { bestFloor: 200 + i, playSeconds: 100 }); }
    const g = (await (await api(last.ck, 'GET', '/__leaderboard')).j);
    ok(g.rows.length === 50 && g.rows[0].displayName === 'Huge' && g.rows[1].displayName === 'P54' && g.me.rank === 56, `leaderboard: top 50 only, and me.rank is real beyond them (rows ${g.rows.length}, me ${g.me?.rank})`); }


  // ---------- metrics: monotonic per-metric max, clamps, boards, interleaved posts ----------
  const board = async (ck, metric) => (await api(ck, 'GET', `/__leaderboard?metric=${metric}`)).j;
  { const a = await score(s2.ck, { bestFloor: 20, playSeconds: 1300, maxCombo: 50, bossKills: 4, totalFloors: 80, trophyScore: 0 }), b = await score(s2.ck, { bestFloor: 20, playSeconds: 1301, maxCombo: 10, bossKills: 9, totalFloors: 70 });
    const me = (await board(s2.ck, 'bestFloor')).me;
    ok(a.j.accepted && b.j.accepted && me.maxCombo === 50 && me.bossKills === 9 && me.totalFloors === 80, `metrics: each metric only goes up; an older (lower) post never overwrites a newer one (got ${JSON.stringify([me.maxCombo, me.bossKills, me.totalFloors])})`); }
  { const a = await score(s2.ck, { bestFloor: 20, maxCombo: 1e12, gearScore: 1e15, playSeconds: 1e12 }), me = (await board(s2.ck, 'bestFloor')).me;
    ok(a.status === 200 && me.maxCombo === 1_000_000 && me.gearScore === 100_000_000 && me.playSeconds === 300_000_000, 'metrics: every metric is clamped to its maximum'); }
  ok((await score(s2.ck, { bestFloor: 20, maxCombo: -1 })).status === 400 && (await score(s2.ck, { bestFloor: 20, bossKills: 'many' })).status === 400, 'metrics: a negative or non-number metric -> 400');
  { const r = await board(s2.ck, 'maxCombo'); ok(r.metric === 'maxCombo' && r.rows.length === 1 && r.rows[0].value === 1_000_000 && r.rows[0].displayName === 'Scorer2' && r.rows[0].bestFloor === 20, 'leaderboard: ?metric= ranks by that metric (players at 0 are not on the board)'); }
  { const r = await board(s2.ck, 'trophyScore'); ok(r.rows.length === 0 && r.me === null && Array.isArray(r.rows), 'leaderboard: a metric nobody has posted is an empty board'); }
  ok((await api(s2.ck, 'GET', '/__leaderboard?metric=nope')).status === 400 && (await api(s2.ck, 'GET', '/__leaderboard?metric=__proto__')).status === 400, 'leaderboard: an unknown metric -> 400');
  { const r = await board(s2.ck, 'bestFloor'); ok(Math.abs(r.serverTime - Date.now()) < 5000 && r.rows.every((x) => x.updatedAt <= r.serverTime) && (await api(s2.ck, 'GET', '/__leaderboard?view=clans')).j.serverTime > 0, 'leaderboard: serverTime, and every row updatedAt is at or before it'); }
  { // two players post interleaved; after EVERY step the order and ranks are exact (trophyScore: only these two are on that board)
    const A = await login('Interleave A'), Bp = await login('Interleave B');
    const step = async (who, v, want, label) => { await score(who.ck, { bestFloor: 1, trophyScore: v }); await sleep(8); const g = await board(A.ck, 'trophyScore'); const got = g.rows.map((r) => `${r.rank}:${r.displayName}=${r.value}`).join(' ');
      ok(got === want && (g.me?.rank ?? 0) === (g.rows.findIndex((r) => r.displayName === 'Interleave A') + 1 || 0), `interleaved: ${label} -> ${want} (got ${got})`); };
    await step(A, 10, '1:Interleave A=10', 'A posts 10');
    await step(Bp, 20, '1:Interleave B=20 2:Interleave A=10', 'B posts 20');
    await step(A, 30, '1:Interleave A=30 2:Interleave B=20', 'A posts 30 and overtakes');
    await step(Bp, 30, '1:Interleave A=30 2:Interleave B=30', 'B ties at 30: A got there first');
    await step(A, 25, '1:Interleave A=30 2:Interleave B=30', 'A posts a stale 25: ignored');
    await step(Bp, 31, '1:Interleave B=31 2:Interleave A=30', 'B posts 31 and overtakes');
    await step(A, 31, '1:Interleave B=31 2:Interleave A=31', 'A ties at 31: B got there first');
    await step(A, 99, '1:Interleave A=99 2:Interleave B=31', 'A posts 99'); }

  // ---------- clans ----------
  const zed = z, clanOfMe = async (ck) => (await api(ck, 'GET', '/__clan')).j;
  const mk = (ck, name, tag) => api(ck, 'POST', '/__clan', { name, tag });
  for (const [name, tag, code] of [['ab', 'AB', 'name_short'], ['x'.repeat(21), 'AB', 'name_long'], ['Bad<>', 'AB', 'name_chars'], ['Fine Name', 'A', 'tag'], ['Fine Name', 'ABCDE', 'tag'], ['Fine Name', 'A-B', 'tag'], ['Fine Name', '', 'tag']]) {
    const r = await mk(c.ck, name, tag); ok(r.status === 400 && r.j.error === code, `clan: create ${JSON.stringify([name, tag])} -> 400 ${code} (got ${r.status} ${JSON.stringify(r.j)})`); }
  const created = await mk(c.ck, 'Sky Climbers', 'sky');
  ok(created.status === 201 && created.j.clan.tag === 'SKY' && created.j.clan.owner === 'Cousin Joe' && created.j.clan.myRole === 'owner' && created.j.clan.members.length === 1, `clan: create -> 201, tag uppercased, creator is owner (got ${created.status})`);
  const clanId = created.j.clan.id;
  ok((await api(c.ck, 'GET', '/__raid/ping')).j.clanId === clanId, 'raid: ctx.clanId is your clan id');
  { const r = await mk(h.ck, 'SKY CLIMBERS', 'XYZ'), t = await mk(h.ck, 'Other Name', 'Sky'); ok(r.status === 409 && r.j.error === 'name_taken' && t.status === 409 && t.j.error === 'tag_taken', 'clan: name and tag are unique case-insensitively'); }
  ok((await mk(c.ck, 'Second Clan', 'TWO')).j.error === 'in_clan', 'clan: a player is in at most one clan');
  ok((await api(h.ck, 'POST', '/__clan/invite', { displayName: 'cousin joe' })).j.error === 'no_clan', 'clan: invite without a clan -> 404 no_clan');
  { const a = await api(c.ck, 'POST', '/__clan/invite', { displayName: 'sky lord' }); ok(a.status === 201 && a.j.invite.displayName === 'SKY LORD' && a.j.invite.expiresAt > Date.now() + 6.9 * 86_400_000, 'clan: invite by display name (any case), expires in 7 days'); }
  ok((await api(c.ck, 'POST', '/__clan/invite', { displayName: 'sky lord' })).j.error === 'invited' && (await api(c.ck, 'POST', '/__clan/invite', { displayName: 'nobody here' })).j.error === 'no_player' && (await api(c.ck, 'POST', '/__clan/invite', { displayName: 'Cousin Joe' })).j.error === 'already_member', 'clan: duplicate / unknown / self invites refused');
  { const g = await clanOfMe(h.ck); ok(g.clan === null && g.invites.length === 1 && g.invites[0].clanId === clanId && g.invites[0].tag === 'SKY' && g.invites[0].by === 'Cousin Joe', 'clan: the invited player sees the incoming invite'); }
  { const g = await clanOfMe(c.ck); ok(g.clan.invites.length === 1 && g.clan.invites[0].displayName === 'SKY LORD', 'clan: the owner sees outgoing invites'); }
  ok((await api(h.ck, 'POST', '/__clan/accept', { clanId: 999 })).j.error === 'no_invite' && (await api(z.ck, 'POST', '/__clan/accept', { clanId })).j.error === 'no_invite', 'clan: accept needs a real invite for you');
  { const a = await api(h.ck, 'POST', '/__clan/accept', { clanId }); ok(a.status === 200 && a.j.clan.members.length === 2 && a.j.clan.myRole === 'member' && a.j.clan.invites.length === 0, 'clan: accept joins as a member (members do not see invites)'); }
  ok((await clanOfMe(h.ck)).invites.length === 0 && (await clanOfMe(c.ck)).clan.invites.length === 0, 'clan: accepting clears the invite');
  ok((await api(h.ck, 'POST', '/__clan/invite', { displayName: 'Zed' })).status === 403 && (await api(h.ck, 'POST', '/__clan/kick', { displayName: 'Cousin Joe' })).status === 403 && (await api(h.ck, 'POST', '/__clan/promote', { displayName: 'Cousin Joe' })).status === 403, 'clan: a plain member cannot invite, kick or promote');
  ok((await api(c.ck, 'POST', '/__clan/promote', { displayName: 'sky lord' })).status === 200 && (await clanOfMe(h.ck)).clan.myRole === 'officer', 'clan: the owner promotes a member to officer');
  ok((await api(c.ck, 'POST', '/__clan/promote', { displayName: 'sky lord' })).j.error === 'already_officer' && (await api(c.ck, 'POST', '/__clan/promote', { displayName: 'Cousin Joe' })).j.error === 'self' && (await api(c.ck, 'POST', '/__clan/promote', { displayName: 'Zed' })).j.error === 'no_member', 'clan: promote refuses an officer, yourself and a stranger');
  ok((await api(h.ck, 'POST', '/__clan/promote', { displayName: 'Amy' })).status === 403, 'clan: an officer cannot promote');
  ok((await api(h.ck, 'POST', '/__clan/invite', { displayName: 'Amy' })).status === 201, 'clan: an officer can invite');
  ok((await api(amy.ck, 'POST', '/__clan/decline', { clanId })).status === 200 && (await clanOfMe(amy.ck)).invites.length === 0 && (await api(amy.ck, 'POST', '/__clan/decline', { clanId })).j.error === 'no_invite', 'clan: decline removes the invite');
  await api(h.ck, 'POST', '/__clan/invite', { displayName: 'Amy' }); ok((await api(amy.ck, 'POST', '/__clan/accept', { clanId })).status === 200, 'clan: invite again after a decline, accept');
  ok((await api(z.ck, 'POST', '/__clan', { name: 'Zed Gang', tag: 'ZED' })).status === 201 && (await api(c.ck, 'POST', '/__clan/invite', { displayName: 'Zed' })).j.error === 'in_clan', 'clan: you cannot invite someone who is already in a clan');
  await api(z.ck, 'POST', '/__clan/leave', {}); ok((await api(c.ck, 'POST', '/__clan/invite', { displayName: 'Zed' })).status === 201, 'clan: the leaver can be invited again (a lone owner leaving disbands the clan)');
  { let n = 0; for (let i = 0; i < 20; i++) { const pl = await login(`Inv${i}`); n += (await api(c.ck, 'POST', '/__clan/invite', { displayName: `Inv${i}` })).status === 201 ? 1 : 0; }
    await login('Inv99'); const over = await api(c.ck, 'POST', '/__clan/invite', { displayName: 'Inv99' }); ok(n === 19 && over.status === 409 && over.j.error === 'too_many_invites', `clan: at most 20 pending invites (made ${n} more, then ${over.status} ${over.j?.error})`); }

  // ---------- clan chat privacy ----------
  const cchat = (ck, text) => api(ck, 'POST', '/__chat?channel=clan', { text });
  { const a = await cchat(c.ck, 'clan secret'), g = await api(amy.ck, 'GET', '/__chat?channel=clan'), gl = await api(z.ck, 'GET', '/__chat');
    ok(a.status === 201 && g.j.msgs.length === 1 && g.j.msgs[0].text === 'clan secret' && g.j.msgs[0].tag === 'SKY' && g.j.msgs[0].displayName === 'Cousin Joe', 'chat: a clan member reads and writes the clan channel');
    ok(!gl.j.msgs.some((m) => m.text === 'clan secret') && gl.j.msgs.every((m) => m.tag === 'SKY' || m.player !== 'cousin-joe'), 'chat: clan messages never show in the global channel; the author tag shows there'); }
  ok((await api(z.ck, 'GET', '/__chat?channel=clan')).status === 403 && (await cchat(z.ck, 'let me in')).status === 403 && (await api(rl.ck, 'GET', '/__chat?channel=clan&after=0')).j.error === 'no_clan', 'chat: a non-member cannot read or write a clan channel (403)');
  ok((await api(z.ck, 'GET', '/__chat?channel=nope')).status === 400, 'chat: unknown channel -> 400');
  { await sleep(5); const g = (await api(h.ck, 'GET', '/__chat?channel=clan')).j; ok(g.msgs.every((m) => m.text !== 'hello sky'), 'chat: the clan channel holds only clan messages'); }


  // ---------- clan emblems: designs and uploads ----------
  const putEmblem = (ck, spec) => api(ck, 'POST', '/__clan/emblem', { spec });
  const upload = (ck, buf, ct = 'image/png', extra = {}) => fetch(B + '/__clan/emblem', { method: 'POST', headers: { cookie: ck, 'content-type': ct, ...extra }, body: buf }).then(async (r) => { const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, j }; });
  const SPEC = { shape: 'hex', pattern: 'chevron', symbol: 'dragon', c1: '#AA3300', c2: '#00bb88', c3: '#FFFFFF' };
  { const g = (await clanOfMe(c.ck)).clan.emblem; ok(g.kind === 'design' && EMB.shapes.includes(g.spec.shape) && EMB.symbols.includes(g.spec.symbol) && /^#[0-9a-f]{6}$/.test(g.spec.c1), 'emblem: a clan with none gets a valid default design'); }
  { const r = await putEmblem(c.ck, { ...SPEC, extra: '<script>', shape2: 1 }); ok(r.status === 200 && r.j.emblem.kind === 'design' && r.j.emblem.spec.c1 === '#aa3300' && r.j.emblem.spec.c3 === '#ffffff' && !('extra' in r.j.emblem.spec), `emblem: a valid design is stored (colours lower-cased, unknown fields dropped) (got ${JSON.stringify(r.j)})`);
    ok(JSON.stringify((await clanOfMe(h.ck)).clan.emblem.spec) === JSON.stringify(r.j.emblem.spec), 'emblem: every member sees it in GET /__clan'); }
  for (const [label, spec] of [['unknown shape', { ...SPEC, shape: 'oval' }], ['unknown pattern', { ...SPEC, pattern: 'plaid' }], ['unknown symbol', { ...SPEC, symbol: '../../etc' }], ['short colour', { ...SPEC, c1: '#12' }], ['bad hex digit', { ...SPEC, c2: '#12345g' }], ['named colour', { ...SPEC, c3: 'red' }], ['css injection', { ...SPEC, c1: '#fff;background:url(x)' }],
    ['missing field', { shape: 'hex' }], ['null spec', null], ['array spec', []], ['string spec', 'x'], ['numeric shape', { ...SPEC, shape: 3 }]])
    ok((await putEmblem(c.ck, spec)).status === 400, `emblem: ${label} -> 400`);
  ok((await putEmblem(amy.ck, SPEC)).status === 403 && (await putEmblem(rl.ck, SPEC)).j.error === 'no_clan' && (await fetch(B + '/__clan/emblem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401, 'emblem: a plain member -> 403, no clan -> 404, logged out -> 401');
  ok((await putEmblem(h.ck, { ...SPEC, shape: 'crest' })).status === 200, 'emblem: an officer can set it');
  const good = [['png 256', makePng(256, 256), 'image/png', 'image/png'], ['jpeg 256', makeJpeg(256, 256), 'image/jpeg', 'image/jpeg'], ['webp VP8X 256', makeWebpX(256, 256), 'image/webp', 'image/webp'], ['webp VP8L 200x120', makeWebpL(200, 120), 'application/octet-stream', 'image/webp'], ['webp VP8 512', makeWebpLossy(512, 512), 'image/webp', 'image/webp'], ['png 1x1', makePng(1, 1), 'image/png', 'image/png']];
  let lastUrl = '', prevUrl = '';
  for (const [label, buf, ct, mime] of good) {
    const r = await upload(c.ck, buf, ct);
    ok(r.status === 200 && r.j.emblem.kind === 'image' && /^\/__clan\/emblem\/[0-9a-f]{24}\?v=\d+$/.test(r.j.emblem.url), `emblem: ${label} accepted (got ${r.status} ${JSON.stringify(r.j)})`);
    if (r.status !== 200) continue;
    prevUrl = lastUrl; lastUrl = r.j.emblem.url;
    const g = await fetch(B + lastUrl, { headers: { cookie: c.ck } }), body = Buffer.from(await g.arrayBuffer());
    ok(g.status === 200 && g.headers.get('content-type') === mime && g.headers.get('x-content-type-options') === 'nosniff' && g.headers.get('content-security-policy') === "default-src 'none'" && /immutable/.test(g.headers.get('cache-control')) && body.equals(buf), `emblem: ${label} is served back byte for byte with the exact type, nosniff, CSP and a long cache`);
  }
  ok((await fetch(B + prevUrl, { headers: { cookie: c.ck } })).status === 404 && (await fetch(B + lastUrl)).status === 401, 'emblem: a replaced image is gone; the image needs the login');
  { const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), html = Buffer.from('<!doctype html><script>alert(1)</script>');
    for (const [label, buf, ct, want] of [['SVG sent as image/png', svg, 'image/png', 415], ['SVG sent as image/svg+xml', svg, 'image/svg+xml', 415], ['HTML in a file called x.png', html, 'image/png', 415], ['HTML as octet-stream', html, 'application/octet-stream', 415], ['text/html content-type', makePng(8, 8), 'text/html', 415],
      ['GIF', Buffer.from('GIF89a' + 'x'.repeat(40)), 'image/png', 415], ['random bytes', Buffer.from(Array.from({ length: 200 }, (_, i) => (i * 37) & 0xff)), 'image/png', 415], ['PNG magic, nothing else', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png', 415],
      ['JPEG with no frame header', Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex'), 'image/jpeg', 415], ['RIFF that is not WebP', Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVEfmt ', 'latin1'), Buffer.alloc(20)]), 'image/webp', 415],
      ['PNG 513 px wide', makePng(513, 16), 'image/png', 413], ['JPEG 600 px', makeJpeg(600, 600), 'image/jpeg', 413], ['WebP 4000 px', makeWebpX(4000, 4000), 'image/webp', 413], ['oversize (201 KB)', Buffer.concat([makePng(8, 8), Buffer.alloc(204_801)]), 'image/png', 413], ['empty body', Buffer.alloc(0), 'image/png', 415]]) {
      const r = await upload(c.ck, buf, ct); ok(r.status === want, `emblem: ${label} -> ${want} (got ${r.status})`); } }
  ok((await upload(c.ck, makePng(8, 8), 'image/png', { origin: 'https://evil.example' })).status === 403 && (await upload(amy.ck, makePng(8, 8))).status === 403 && (await upload(rl.ck, makePng(8, 8))).status === 404, 'emblem: cross-origin -> 403, a plain member -> 403, no clan -> 404');
  ok((await fetch(B + lastUrl, { headers: { cookie: c.ck } })).status === 200, 'emblem: rejected uploads leave the current image alone');
  { const r = await putEmblem(c.ck, SPEC); ok(r.status === 200 && (await fetch(B + lastUrl, { headers: { cookie: c.ck } })).status === 404, 'emblem: switching back to a design deletes the image file'); }
  { const up = await upload(c.ck, makePng(64, 64)); lastUrl = up.j.emblem.url;
    const inv = await clanOfMe(amy.ck); ok(inv.clan.emblem.url === lastUrl, 'emblem: members see the image url in GET /__clan');
    ok(readdirSync(join(T, 'clan-emblems')).length === 1, 'emblem: exactly one file on disk for the clan (old ones deleted)'); }
  { const em = await login('Emb'); await mk(em.ck, 'Emblem Club', 'EMB'); let last, n = 0; for (let i = 0; i < 11; i++) { last = await putEmblem(em.ck, { ...SPEC, c1: `#00${String(i).padStart(2, '0')}00` }); n += last.status === 200 ? 1 : 0; }
    ok(n === 10 && last.status === 429 && last.j.retryAfter >= 1, `emblem: 10 changes a day, the 11th -> 429 (made ${n}, got ${last.status})`); }
  { const rows = (await api(c.ck, 'GET', '/__leaderboard?view=clans')).j.rows; ok(rows.every((r) => r.emblem && (r.emblem.kind === 'design' || r.emblem.kind === 'image')), 'emblem: every clan board row carries its emblem'); }

  // ---------- clan leaderboard ----------
  await score(c.ck, { bestFloor: 40, playSeconds: 3000 }); await score(h.ck, { bestFloor: 30, playSeconds: 3000 }); await score(amy.ck, { bestFloor: 10, playSeconds: 3000 });
  const tie = await login('Tie'); await score(tie.ck, { bestFloor: 80, playSeconds: 6000 });
  await mk(z.ck, 'Zed Gang', 'ZED'); await score(z.ck, { bestFloor: 100, playSeconds: 6000 }); await mk(tie.ck, 'Tie Clan', 'TIE');
  { const g = (await api(c.ck, 'GET', '/__leaderboard?view=clans')).j;
    ok(g.rows.map((r) => r.tag).join() === 'ZED,TIE,SKY,EMB' && g.rows.map((r) => r.rank).join() === '1,2,3,4', `clans view: totalFloors desc, then best floor (got ${g.rows.map((r) => r.tag)})`);
    ok(g.me.rank === 3 && g.me.name === 'Sky Climbers' && g.me.members === 3 && g.me.bestFloor === 40 && g.me.totalFloors === 80 && g.rows[0].totalFloors === 100, `clans view: members, max and sum, and me (got ${JSON.stringify(g.me)})`);
    ok((await api(rl.ck, 'GET', '/__leaderboard?view=clans')).j.me === null, 'clans view: me is null without a clan'); }
  { const g = (await api(c.ck, 'GET', '/__leaderboard')).j; ok(g.me.displayName === 'Cousin Joe' && g.me.tag === 'SKY', 'leaderboard: players show their clan tag'); }

  // ---------- pvp extension point, duelRating, player card ----------
  ok((await fetch(B + '/__pvp/duel')).status === 401, 'pvp: logged out -> 401');
  { const g = await api(h.ck, 'GET', '/__pvp/duel'); ok(g.status === 200 && g.j.who === 'hunter' && g.j.role === 'officer' && g.j.other === 'Cousin Joe' && g.j.unknownRole === null, `pvp: the module gets clanRole(slug) and displayNameOf(slug) (got ${JSON.stringify(g.j)})`); }
  { const r = await board(h.ck, 'duelRating'), names = r.rows.map((x) => `${x.displayName}=${x.value}`);
    ok(names[0] === 'Zed Prime=10000' && names[1] === 'SKY LORD=1250' && names[2] === 'Cousin Joe=1100', `duelRating: merged from pvp.mjs ratings(), clamped to 10000 (got ${names.slice(0, 4)})`);
    ok(r.rows.filter((x) => x.value === 1000).length > 5 && !r.rows.some((x) => x.displayName === 'Nobody') && r.me.rank === 2 && r.me.duelRating === 1250, 'duelRating: a scored player without a rating is 1000, an unknown player is ignored, me.rank');
    ok(r.rows[0].classId === 'breaker' && r.rows[0].bestFloor === 95, 'duelRating: rows keep class and best floor'); }
  ok((await api(rl.ck, 'GET', '/__leaderboard?metric=duelRating')).j.me === null, 'duelRating: a player with no score and no rating is not on the board');
  ok((await api(h.ck, 'POST', '/__score', { bestFloor: 31, duelRating: 5000 })).status === 200 && (await api(h.ck, 'GET', '/__leaderboard?metric=duelRating')).j.me.value === 1250, 'duelRating: it cannot be posted through /__score');
  ok((await fetch(B + '/__player?name=x')).status === 401, 'player: logged out -> 401');
  { const g = await api(h.ck, 'GET', '/__player?name=' + encodeURIComponent('cousin joe')); ok(g.status === 200 && g.j.displayName === 'Cousin Joe' && g.j.tag === 'SKY' && g.j.bestFloor === 40 && g.j.own === false, `player: card info by display name, any case (got ${JSON.stringify(g.j)})`); }
  { const g = await api(h.ck, 'GET', '/__player?name=zed%20prime'); ok(g.j.classId === 'breaker' && g.j.bestFloor === 95, 'player: class and best floor'); }
  ok((await api(h.ck, 'GET', '/__player?name=sky%20lord')).j.own === true && (await api(h.ck, 'GET', '/__player?name=nobody')).status === 404 && (await api(h.ck, 'GET', '/__player')).status === 404, 'player: own flag; unknown -> 404');

  // ---------- identity (slice-identity): portrait / title / name colour / season frame in the profile, shown wherever the name is ----------
  { const g = (await api(h.ck, 'GET', '/__profile')).j; ok(g.ident && ['portraitId', 'titleId', 'nameColorId', 'seasonFrameId'].every((k) => g.ident[k] === null) && JSON.stringify(g.seasonFrames) === '["s1-tempest"]', `identity: GET /__profile has an empty ident and the frames pvp.mjs awarded (got ${JSON.stringify(g)})`); }
  { const r = await api(h.ck, 'POST', '/__profile', { portraitId: 'boss-6', titleId: 'bane-6', nameColorId: 'ember' });
    ok(r.status === 200 && r.j.displayName === 'SKY LORD' && r.j.ident.portraitId === 'boss-6' && r.j.ident.titleId === 'bane-6' && r.j.ident.nameColorId === 'ember' && r.j.ident.seasonFrameId === null, `identity: an identity-only POST sets them, no rename (got ${JSON.stringify(r.j)})`); }
  for (const [body, code, err] of [[{ portraitId: 'Boss 6' }, 400, 'bad_portrait'], [{ titleId: '<b>' }, 400, 'bad_title'], [{ nameColorId: 7 }, 400, 'bad_color'], [{ seasonFrameId: 's1-TEMPEST' }, 400, 'bad_frame'],
    [{ seasonFrameId: 's2-gale' }, 403, 'frame_not_earned'], [{ portraitId: 'x'.repeat(41) }, 400, 'bad_portrait'], [{ titleId: 'ok-title', portraitId: 'bad portrait' }, 400, 'bad_portrait']]) {
    const r = await api(h.ck, 'POST', '/__profile', body); ok(r.status === code && r.j?.error === err, `identity: ${JSON.stringify(body)} -> ${code} ${err} (got ${r.status} ${JSON.stringify(r.j)})`); }
  ok((await api(h.ck, 'GET', '/__profile')).j.ident.titleId === 'bane-6', 'identity: a refused POST changes nothing (all fields or none)');
  ok((await api(c.ck, 'POST', '/__profile', { seasonFrameId: 's1-tempest' })).status === 403, 'identity: a season frame someone else earned -> 403');
  { const r = await api(h.ck, 'POST', '/__profile', { seasonFrameId: 's1-tempest', titleId: null }); ok(r.status === 200 && r.j.ident.seasonFrameId === 's1-tempest' && r.j.ident.titleId === null && r.j.ident.portraitId === 'boss-6', 'identity: an earned frame equips; null clears one field and keeps the rest'); }
  { const g = await (await chatGet(c.ck)).json(), mine = g.msgs.filter((m) => m.player === 'hunter'), theirs = g.msgs.filter((m) => m.player !== 'hunter');
    ok(mine.length > 0 && mine.every((m) => m.ident?.portraitId === 'boss-6' && m.ident.seasonFrameId === 's1-tempest') && theirs.length > 0 && theirs.every((m) => m.ident === undefined), 'identity: chat messages carry the CURRENT ident (old ones too); nothing set -> no field'); }
  { const b = await board(h.ck, 'bestFloor'); ok(Number.isInteger(b.total) && b.total >= b.rows.length && b.me.rank <= b.total, `leaderboard: total = everyone on the board (got ${b.total})`); }
  { const b = await board(h.ck, 'bestFloor'); ok(b.me?.ident?.nameColorId === 'ember' && b.rows.length > 0 && b.rows.every((x) => x.ident === null), `identity: board rows and me carry ident (got ${JSON.stringify(b.me?.ident)})`); }
  { const d = await board(c.ck, 'duelRating'); ok(d.rows.find((x) => x.displayName === 'SKY LORD')?.rated === true && d.rows.filter((x) => x.value === 1000).every((x) => x.rated === false) && d.rows.every((x) => typeof x.rated === 'boolean'), 'identity: duelRating rows say who has duelled (rated)'); }
  { const g = await api(c.ck, 'GET', '/__player?name=sky%20lord'); ok(g.j.ident?.titleId === null && g.j.ident.portraitId === 'boss-6' && Number.isInteger(g.j.rank) && g.j.rank >= 1, `identity: the player card has ident and the best-floor rank (got ${JSON.stringify(g.j)})`); }
  { const cl = await clanOfMe(c.ck), m = cl.clan.members.find((x) => x.displayName === 'SKY LORD'); ok(m?.ident?.portraitId === 'boss-6' && cl.clan.members.some((x) => x.ident === null), 'identity: clan members carry ident'); }
  { const g = await api(h.ck, 'GET', '/__pvp/duel'); ok(g.j.ident?.portraitId === 'boss-6' && g.j.byName === 'cousin-joe', `identity: ext modules get identityOf(slug) and playerByName(name) (got ${JSON.stringify(g.j)})`); }
  { const nm = await login('Identer'); let last; for (let i = 0; i < 30; i++) last = await api(nm.ck, 'POST', '/__profile', { portraitId: i % 2 ? 'class-seeker' : 'class-breaker' });
    const over = await api(nm.ck, 'POST', '/__profile', { portraitId: 'class-captain' });
    ok(last.status === 200 && over.status === 429 && over.j.retryAfter >= 1, `identity: 30 identity changes per 10 min, then 429 (got ${last.status} ${over.status})`);
    const r = await prof(nm.ck, 'Identer Two'); ok(r.status === 200 && (await api(nm.ck, 'GET', '/__profile')).j.ident.portraitId === 'class-seeker', 'identity: a rename keeps the identity');
    const both = await api(nm.ck, 'POST', '/__profile', { displayName: 'Identer Two', nameColorId: 'sky' }); ok(both.status === 200 && both.j.ident.nameColorId === 'sky', 'identity: a POST with the same name + an identity field applies the field'); }


  // ---------- rival: the entry directly above you ----------
  { const A2 = await login('Interleave A'), B2 = await login('Interleave B'), ra = await board(A2.ck, 'trophyScore'), rb = await board(B2.ck, 'trophyScore');
    ok(ra.rival === null && rb.rival.displayName === 'Interleave A' && rb.rival.value === 99 && rb.rival.gap === 99 - 31 && rb.rival.tag === null, `rival: rank 1 has none; rank 2's rival is rank 1 with the gap (got ${JSON.stringify(rb.rival)})`);
    ok((await board(rl.ck, 'trophyScore')).rival === null, 'rival: a player who is not on the board has none');
    const cb = (await api(c.ck, 'GET', '/__leaderboard?view=clans')).j, zb = (await api(z.ck, 'GET', '/__leaderboard?view=clans')).j;
    ok(cb.rival.tag === 'TIE' && cb.rival.gap === 0 && zb.rival === null, `rival: clans too (got ${JSON.stringify(cb.rival)})`);
  }


  // ---------- team snapshots and live-board ETags ----------
  { const TEAM = { classId: 'seeker', allies: ['crew2', 'crew4'], pet: 'dragon-sky', route: 'gold', setId: 'wind-set' }, TEAM2 = { classId: 'seeker', allies: ['crew1', 'crew3'], pet: null, route: 'tap-crit', setId: null };
    const tm = await login('Teamer');
    ok((await score(tm.ck, { bestFloor: 30, maxCombo: 20, team: { ...TEAM, junk: '<script>' } })).status === 200, 'team: a snapshot rides along with a new record');
    const row = async (metric) => (await board(tm.ck, metric)).me; // 'me' is the same row shape, and Teamer is far below the top 50 on best floor
    ok(JSON.stringify((await row('bestFloor')).team) === JSON.stringify(TEAM) && JSON.stringify((await row('maxCombo')).team) === JSON.stringify(TEAM), 'team: stored with every metric it set; unknown keys dropped');
    await score(tm.ck, { bestFloor: 30, maxCombo: 77, team: TEAM2 });
    ok(JSON.stringify((await row('maxCombo')).team) === JSON.stringify(TEAM2) && JSON.stringify((await row('bestFloor')).team) === JSON.stringify(TEAM), 'team: kept per metric: the team behind max combo is the one that set it, the best-floor team stays');
    await score(tm.ck, { bestFloor: 30, team: TEAM2 });
    ok(JSON.stringify((await row('bestFloor')).team) === JSON.stringify(TEAM), 'team: a post that does not raise a record does not change its team');
    ok(JSON.stringify((await api(h.ck, 'GET', '/__player?name=teamer')).j.team) === JSON.stringify(TEAM), 'team: the player card lookup carries it');
    ok((await board(s1.ck, 'bestFloor')).me.team === null, 'team: a player who never sent one has team: null');
    for (const [label, t] of [['3 allies', { ...TEAM, allies: ['a', 'b', 'c'] }], ['upper-case id', { ...TEAM, allies: ['Crew1'] }], ['slash in an id', { ...TEAM, pet: 'a/b' }], ['33-char id', { ...TEAM, route: 'x'.repeat(33) }], ['space in an id', { ...TEAM, setId: 'two words' }],
      ['allies not an array', { ...TEAM, allies: 'crew1' }], ['team is an array', []], ['team is a string', 'crew1'], ['pet is a number', { ...TEAM, pet: 5 }], ['no allies field', { classId: 'seeker' }], ['empty id', { ...TEAM, allies: [''] }]])
      ok((await score(tm.ck, { bestFloor: 31, team: t })).status === 400, `team: ${label} -> 400`);
    ok((await score(tm.ck, { bestFloor: 31, team: { ...TEAM, allies: [] } })).status === 200, 'team: no allies is fine (a solo run)'); }
  { const r1 = await fetch(B + '/__leaderboard', { headers: { cookie: h.ck } }), tag = r1.headers.get('etag'); await r1.arrayBuffer();
    ok(!!tag && r1.status === 200, `etag: a board carries an ETag (got ${tag})`);
    const r2 = await fetch(B + '/__leaderboard', { headers: { cookie: h.ck, 'if-none-match': tag } }), body2 = await r2.text();
    ok(r2.status === 304 && body2 === '' && r2.headers.get('etag') === tag && Math.abs(Date.parse(r2.headers.get('date')) - Date.now()) < 2000, 'etag: an unchanged board answers 304 with no body');
    ok((await fetch(B + '/__leaderboard?metric=maxCombo', { headers: { cookie: h.ck, 'if-none-match': tag } })).status === 200 && (await fetch(B + '/__leaderboard', { headers: { cookie: c.ck, 'if-none-match': tag } })).status === 200, 'etag: another metric or another player never matches');
    await score(s2.ck, { bestFloor: 20 });
    const r3 = await fetch(B + '/__leaderboard', { headers: { cookie: h.ck, 'if-none-match': tag } }); await r3.arrayBuffer();
    ok(r3.status === 200 && r3.headers.get('etag') !== tag, 'etag: any score change moves it');
    const cl = await fetch(B + '/__leaderboard?view=clans', { headers: { cookie: h.ck } }), ctag = cl.headers.get('etag'); await cl.arrayBuffer();
    ok((await fetch(B + '/__leaderboard?view=clans', { headers: { cookie: h.ck, 'if-none-match': ctag } })).status === 304, 'etag: the clan board too');
    ok((await fetch(B + '/__leaderboard?metric=nope', { headers: { cookie: h.ck, 'if-none-match': 'W/"1.nope.hunter"' } })).status === 400, 'etag: an unknown metric is still a 400'); }

  // ---------- daily gifts ----------
  const G = []; for (let i = 0; i < 8; i++) G.push(await login(`Gift${i}`));
  const gift = (ck, displayName) => api(ck, 'POST', '/__gift', { displayName }), mail = async (ck) => (await api(ck, 'GET', '/__mail')).j, claim = (ck, body = {}) => api(ck, 'POST', '/__mail/claim', body);
  for (const [m, path, body] of [['POST', '/__gift', { displayName: 'x' }], ['GET', '/__mail'], ['POST', '/__mail/claim', {}]]) ok((await api(null, m, path, body)).status === 401, `gifts: logged out ${m} ${path} -> 401`);
  await mk(G[0].ck, 'Gift Club', 'GFT');
  { const gc = (await clanOfMe(G[0].ck)).clan.id; for (let i = 1; i < 7; i++) { await api(G[0].ck, 'POST', '/__clan/invite', { displayName: `Gift${i}` }); await api(G[i].ck, 'POST', '/__clan/accept', { clanId: gc }); } }
  ok((await gift(G[7].ck, 'Gift0')).j.error === 'no_clan' && (await gift(G[0].ck, 'Gift0')).j.error === 'self' && (await gift(G[0].ck, 'nobody here')).j.error === 'no_player', 'gifts: you need a clan, not yourself, a real player');
  ok((await gift(G[0].ck, 'Gift7')).j.error === 'not_clanmate' && (await gift(G[0].ck, 'Zed')).j.error === 'not_clanmate', 'gifts: clanmates only');
  { let last; for (let i = 1; i <= 5; i++) { last = await gift(G[0].ck, `Gift${i}`); if (last.status !== 201 || last.j.sentToday !== i || last.j.limit !== 5) ok(false, `gifts: gift ${i} -> 201 sentToday ${i} (got ${last.status} ${JSON.stringify(last.j)})`); }
    ok(last.status === 201, 'gifts: five different clanmates in one day');
    ok((await gift(G[0].ck, 'Gift1')).j.error === 'already_gifted' && (await gift(G[0].ck, 'gift6')).j.error === 'daily_limit', 'gifts: 1 per person a day, 5 a day in all'); }
  { const m0 = await mail(G[0].ck), m1 = await mail(G[1].ck); ok(m0.sentToday === 5 && m0.limit === 5 && m0.sentTo.join() === 'Gift1,Gift2,Gift3,Gift4,Gift5' && m0.gifts.length === 0, 'gifts: the sender sees the count and who');
    const g = m1.gifts[0]; ok(m1.gifts.length === 1 && g.from === 'Gift0' && ((g.kind === 'gold' && g.amount >= 50 && g.amount <= 150) || (g.kind === 'key' && g.amount === 1)) && !('sender' in g) && m1.serverTime > 0, `gifts: minted by the host (small gold or a key), arrives in the mailbox (got ${JSON.stringify(g)})`); }
  { const r = await claim(G[1].ck); ok(r.status === 200 && r.j.claimed.length === 1 && r.j.claimed[0].from === 'Gift0' && (await mail(G[1].ck)).gifts.length === 0 && (await claim(G[1].ck)).j.claimed.length === 0, 'gifts: claim empties the mailbox and is final (a second claim gets nothing)'); }
  { const wrong = await claim(G[3].ck, { id: 'nope' }), m3 = await mail(G[3].ck), right = await claim(G[3].ck, { id: m3.gifts[0].id }); ok(wrong.j.claimed.length === 0 && m3.gifts.length === 1 && right.j.claimed.length === 1, 'gifts: claim one by id'); }
  ok((await mail(G[2].ck)).gifts.length === 1 && (await mail(G[7].ck)).gifts.length === 0, 'gifts: unclaimed gifts wait in the right mailbox');

  // restart #2 over a long file: compacted to the last 500 on start, ids still monotonic
  await stop();
  { const f = join(T, 'clans.json'), db = JSON.parse(readFileSync(f, 'utf8')), clan = db.clans.find((x) => x.tag === 'SKY');
    for (const i of clan.invites) if (i.player === 'zed') i.at = Date.now() - 8 * 86_400_000; // a stale invite
    writeFileSync(f, JSON.stringify(db));
    const f2 = join(T, 'gifts.json'), gd = JSON.parse(readFileSync(f2, 'utf8')); gd.sent.gift0.day -= 1; writeFileSync(f2, JSON.stringify(gd)); } // yesterday's gifts: the daily count resets
  appendFileSync(chatFile, Array.from({ length: 2100 }, (_, i) => JSON.stringify({ id: 1000 + i, at: 1, player: 'filler', text: `f${i}` })).join('\n') + '\n');
  srv = start({ SKYREACH_CHAT_GAP_MS: '0', SKYREACH_SCORE_GAP_MS: '0' }); await ready();
  { const lines2 = readFileSync(chatFile, 'utf8').split('\n').filter(Boolean); ok(lines2.length === 501 && lines2.some((l) => l.includes('clan secret')), `chat: file over 2,000 lines is compacted to the last 500 per channel (got ${lines2.length})`); }
  { const g = await (await chatGet(h.ck)).json(); ok(g.msgs.length === 100 && g.msgs[99].id === 3099 && g.msgs[0].id === 3000, 'chat: first page = last 100'); }
  ok((await (await chatPost(h.ck, { text: 'post compact' })).json()).msg.id === 3100, 'chat: ids continue after compaction');

  // clans after a restart: persisted; an invite older than 7 days is gone
  ok((await clanOfMe(z.ck)).invites.length === 0 && (await api(z.ck, 'POST', '/__clan/accept', { clanId })).j.error === 'no_invite', 'clan: an invite older than 7 days has expired');
  { const g = (await clanOfMe(c.ck)).clan; ok(g.members.length === 3 && g.tag === 'SKY', 'clan: clans survive a restart'); }
  { const g = (await api(h.ck, 'GET', '/__profile')).j; ok(g.ident.portraitId === 'boss-6' && g.ident.seasonFrameId === 's1-tempest' && g.displayName === 'SKY LORD', `identity: survives a restart (got ${JSON.stringify(g.ident)})`); }
  ok((await api(amy.ck, 'GET', '/__chat?channel=clan')).j.msgs.some((m) => m.text === 'clan secret'), 'chat: clan messages survive a restart and the compaction');

  ok((await mail(G[2].ck)).gifts.length === 1 && (await mail(G[0].ck)).sentToday === 0 && (await gift(G[0].ck, 'Gift1')).j.sentToday === 1, 'gifts: they survive a restart; a new UTC day resets the daily count');

  // kick, leave, owner transfer, disband
  ok((await api(h.ck, 'POST', '/__clan/kick', { displayName: 'Amy' })).status === 403, 'clan: an officer cannot kick');
  ok((await api(c.ck, 'POST', '/__clan/kick', { displayName: 'Zed' })).j.error === 'no_member' && (await api(c.ck, 'POST', '/__clan/kick', { displayName: 'Cousin Joe' })).j.error === 'self', 'clan: kick refuses a stranger and yourself');
  ok((await api(c.ck, 'POST', '/__clan/kick', { displayName: 'amy' })).status === 200 && (await clanOfMe(amy.ck)).clan === null, 'clan: the owner kicks a member');
  ok((await api(amy.ck, 'GET', '/__chat?channel=clan')).status === 403 && (await api(c.ck, 'GET', '/__leaderboard?view=clans')).j.me.members === 2, 'clan: a kicked member loses the clan channel and the count drops');
  { const a = await api(c.ck, 'POST', '/__clan/leave', {}); ok(a.status === 200 && a.j.newOwner === 'SKY LORD' && !a.j.disbanded, `clan: the owner leaves, the oldest member takes over (got ${JSON.stringify(a.j)})`); }
  { const g = await clanOfMe(h.ck); ok(g.clan.owner === 'SKY LORD' && g.clan.myRole === 'owner' && (await clanOfMe(c.ck)).clan === null, 'clan: ownership moved; the leaver has no clan'); }
  ok((await api(c.ck, 'POST', '/__clan/leave', {})).j.error === 'no_clan', 'clan: leaving without a clan -> 404');
  { const a = await api(h.ck, 'POST', '/__clan/leave', {}); ok(a.status === 200 && a.j.disbanded === true && (await clanOfMe(h.ck)).clan === null, 'clan: the last member leaving disbands it'); }
  ok(!(await (await api(c.ck, 'GET', '/__leaderboard?view=clans')).j).rows.some((r) => r.tag === 'SKY'), 'clan: a disbanded clan leaves the leaderboard');
  ok((await mk(c.ck, 'Sky Climbers', 'SKY')).status === 201 && (await api(c.ck, 'GET', '/__chat?channel=clan')).j.msgs.length === 0, 'clan: a disbanded clan name is free, and the new clan starts with an empty chat');
  { const r = await login('Maker'); let made = 0; for (let i = 0; i < 4; i++) made += (await mk(r.ck, `Maker ${i}`, `M${i}`)).status === 201 ? 1 : 0; ok(made === 1, 'clan: one clan per player (the create limit is 3 a day)'); }
  { const m3 = await login('Maker3'); let made = 0, last; for (let i = 0; i < 4; i++) { await api(m3.ck, 'POST', '/__clan/leave', {}); last = await mk(m3.ck, `Mk3 ${i}`, `K${i}`); made += last.status === 201 ? 1 : 0; }
    ok(made === 3 && last.status === 429 && last.j.retryAfter >= 1, `clan: 4th create in a day -> 429 (made ${made}, got ${last.status})`); }

  // ---------- raid.mjs clanPerks (member cap, officer slots) and the extra ctx helpers ----------
  { const o = await login('PerkOwner'), ms = [await login('PerkOne'), await login('PerkTwo'), await login('PerkThree'), await login('PerkFour')];
    const made = await mk(o.ck, 'Perk Club', 'PRK'), id = made.j.clan.id, perks = (v) => writeFileSync(join(T, 'perks.json'), JSON.stringify(v === undefined ? {} : { [id]: v }));
    const addOne = async (m, name) => { const i = await api(o.ck, 'POST', '/__clan/invite', { displayName: name }); return i.status === 201 ? api(m.ck, 'POST', '/__clan/accept', { clanId: id }) : i; };
    ok((await api(o.ck, 'POST', '/__score', { bestFloor: 42 })).status === 200, 'perks: a score for the ctx check');
    { const g = await api(o.ck, 'GET', '/__raid/ctx'), me = (await api(o.ck, 'GET', '/__profile')).j.displayName; ok(g.j.floor === 42 && g.j.none === 0 && g.j.unknown.length === 0 && g.j.members.length === 1 && g.j.members[0].player === 'perkowner' && g.j.members[0].displayName === me && g.j.members[0].role === 'owner', `raid ctx: bestFloor(slug) and clanMembers(clanId) (got ${JSON.stringify(g.j)})`); }
    perks({ memberCap: 2 });
    ok((await addOne(ms[0], 'PerkOne')).status === 200, 'perks: memberCap 2 lets the second member in');
    { const a = await api(o.ck, 'POST', '/__clan/invite', { displayName: 'PerkTwo' }); ok(a.status === 409 && a.j.error === 'full', `perks: memberCap 2 -> the third invite is refused 'full' (got ${a.status} ${a.j?.error})`); }
    perks({ memberCap: 3 }); ok((await api(o.ck, 'POST', '/__clan/invite', { displayName: 'PerkTwo' })).status === 201, 'perks: raising the cap to 3 allows the invite');
    perks({ memberCap: 2 }); { const a = await api(ms[1].ck, 'POST', '/__clan/accept', { clanId: id }); ok(a.status === 409 && a.j.error === 'full', `perks: the cap is checked again at accept (got ${a.status} ${a.j?.error})`); }
    perks({ memberCap: 3 }); ok((await api(ms[1].ck, 'POST', '/__clan/accept', { clanId: id })).status === 200, 'perks: and the same invite works once the cap allows it');
    perks({ memberCap: 0 }); ok((await api(o.ck, 'POST', '/__clan/invite', { displayName: 'PerkThree' })).j.error === 'full', 'perks: memberCap 0 is clamped to 1, so the clan is full');
    for (const [label, v] of [['a string', { memberCap: 'x' }], ['a float', { memberCap: 3.5 }], ['null', null], ['no clan entry', undefined], ['a module that throws', 'boom']]) {
      perks(v); const a = await api(o.ck, 'POST', '/__clan/invite', { displayName: 'PerkThree' }); ok(a.status === 201, `perks: ${label} -> the default cap (30), not a crash or a zero (got ${a.status} ${a.j?.error})`);
      await api(o.ck, 'POST', '/__clan/kick', { displayName: 'PerkThree' }); await api(ms[2].ck, 'POST', '/__clan/decline', { clanId: id }); }
    ok(/clanPerks\(\) failed: perks boom/.test(errs) && srv.exitCode === null, 'perks: a throwing clanPerks is logged and the host stays up');
    perks({ officerSlots: 1 });
    ok((await api(o.ck, 'POST', '/__clan/promote', { displayName: 'PerkOne' })).status === 200, 'perks: officerSlots 1 allows the first officer');
    { const a = await api(o.ck, 'POST', '/__clan/promote', { displayName: 'PerkTwo' }); ok(a.status === 409 && a.j.error === 'officer_slots_full', `perks: officerSlots 1 -> the second promote is refused (got ${a.status} ${a.j?.error})`); }
    ok((await api(o.ck, 'POST', '/__clan/promote', { displayName: 'PerkOne' })).j.error === 'already_officer', 'perks: already_officer still wins over officer_slots_full');
    perks({ officerSlots: 2 }); ok((await api(o.ck, 'POST', '/__clan/promote', { displayName: 'PerkTwo' })).status === 200, 'perks: raising officerSlots to 2 allows it');
    perks({ memberCap: 5 }); await addOne(ms[2], 'PerkThree');
    perks({ officerSlots: 0 }); ok((await api(o.ck, 'POST', '/__clan/promote', { displayName: 'PerkThree' })).j.error === 'officer_slots_full', 'perks: officerSlots 0 allows no officers');
    perks(undefined); ok((await api(o.ck, 'POST', '/__clan/promote', { displayName: 'PerkThree' })).status === 200, 'perks: no officerSlots -> no limit (the old behaviour)'); }

  // a corrupt clans.json is moved aside and the host starts empty; the clan and player caps (env seams: 2 clans, today's player count)
  await stop();
  writeFileSync(join(T, 'clans.json'), '{"clans": [ {"id": 1, "na');
  const known = Object.keys(JSON.parse(readFileSync(join(T, 'profiles.json'), 'utf8'))).length;
  srv = start({ SKYREACH_CHAT_GAP_MS: '0', SKYREACH_SCORE_GAP_MS: '0', SKYREACH_RAID_MODULE: join(T, 'missing-raid.mjs'), SKYREACH_PVP_MODULE: join(T, 'missing-pvp.mjs'), SKYREACH_CLANS_MAX: '2', SKYREACH_PLAYERS_MAX: String(known) }); await ready();
  ok((await api(c.ck, 'GET', '/__raid/ping')).status === 404 && (await api(c.ck, 'GET', '/__raid/ping')).j.error === 'no_raid', 'raid: no module -> 404 {error: no_raid}');
  ok((await api(c.ck, 'GET', '/__pvp/duel')).j.error === 'no_pvp' && (await api(c.ck, 'GET', '/__leaderboard?metric=duelRating')).j.rows.every((x) => x.value === 1000), 'pvp: no module -> 404 {error: no_pvp}, and every duelRating is the default 1000');
  ok((await clanOfMe(c.ck)).clan === null && readdirSync(T).some((f) => f.startsWith('clans.json.corrupt-')), 'clan: a corrupt clans.json is moved aside; the host starts without clans');
  ok((await mk(c.ck, 'Fresh Start', 'NEW')).status === 201 && (await chatGet(c.ck)).status === 200, 'clan: and clans work again');
  { const second = await mk(h.ck, 'Second One', 'TWO'), third = await mk(z.ck, 'Third One', 'THR'); ok(second.status === 201 && third.status === 409 && third.j.error === 'too_many_clans', `caps: at most CLANS_MAX clans (got ${second.status} ${third.status} ${third.j?.error})`); }
  { const r = await authPost('/__register', { username: 'brand-new', password: PW });
    ok(r.status === 403 && (await r.json()).error === 'full' && (await login('Hunter')).status === 200, `caps: a new player beyond PLAYERS_MAX is turned away (403), existing players still log in (got ${r.status})`); }

  // ---------- --host / SKYREACH_HOST, the real bind in the log, an atomic first-run secret ----------
  { const SERVE = new URL('./serve.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), dist = join(T, 'dist'), H = join(T, 'h1'), PORT2 = '4196';
    mkdirSync(H, { recursive: true });
    const henv = { ...env, SKYREACH_SAVES_DIR: join(H, 'saves'), SKYREACH_SECRET_FILE: join(H, 'secret.json') }; delete henv.SKYREACH_HOST;
    const boot = async (args, e = {}) => { const s = spawn(process.execPath, [SERVE, '--port', PORT2, '--dist', dist, ...args], { env: { ...henv, ...e }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
      for (const st of [s.stdout, s.stderr]) st.on('data', (d) => (out += d));
      for (let i = 0; i < 50 && s.exitCode === null && !/skyreach host on|listen failed/.test(out); i++) await sleep(100);
      return { s, out: () => out, stop: () => new Promise((r) => { if (s.exitCode !== null) return r(); s.once('exit', r); s.kill(); }) }; };
    const reach = async (host) => { try { return (await fetch(`http://${host}:${PORT2}/`)).status; } catch { return 0; } };
    { const b = await boot([]);
      ok(/skyreach host on http:\/\/127\.0\.0\.1:4196 /.test(b.out()) && await reach('127.0.0.1') === 200, `host: the default binds 127.0.0.1 and the log says so (got ${JSON.stringify(b.out().slice(0, 80))})`);
      const sec = JSON.parse(readFileSync(join(H, 'secret.json'), 'utf8'));
      ok(sec.passcode === undefined && /^[0-9a-f]{64}$/.test(sec.cookieKey) && readdirSync(H).every((f) => !f.endsWith('.tmp')), 'secret: a first run writes the secret file whole (temp + rename, no temp file left)');
      await b.stop(); }
    { const b = await boot(['--host', '127.0.0.2']);
      ok(/http:\/\/127\.0\.0\.2:4196 /.test(b.out()) && await reach('127.0.0.2') === 200 && await reach('127.0.0.1') === 0, '--host 127.0.0.2: the log shows the real bind, and only that address answers');
      await b.stop(); }
    { const b = await boot([], { SKYREACH_HOST: '127.0.0.3' }); ok(/http:\/\/127\.0\.0\.3:4196 /.test(b.out()) && await reach('127.0.0.3') === 200, 'SKYREACH_HOST sets the bind address'); await b.stop(); }
    { const b = await boot(['--host', '127.0.0.2'], { SKYREACH_HOST: '127.0.0.3' }); ok(/http:\/\/127\.0\.0\.2:4196 /.test(b.out()), 'the --host flag wins over SKYREACH_HOST'); await b.stop(); }
    { const b = await boot(['--host', '203.0.113.9']); for (let i = 0; i < 30 && b.s.exitCode === null; i++) await sleep(100);
      ok(b.s.exitCode === 1 && /listen failed/.test(b.out()), `host: an address this machine does not own -> a clear 'listen failed' and exit 1 (got exit ${b.s.exitCode})`); await b.stop(); } }
  ok(srv.exitCode === null, 'server still alive after all of it');
} finally { srv.kill(); console.log('stderr:', errs.trim().slice(0, 300) || '(none)'); }
