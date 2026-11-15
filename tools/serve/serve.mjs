// Cloud-save contract: GET /__save -> 200 {player, save: {code, playSeconds, savedAt} | null}; PUT /__save {code, playSeconds,
// force?} -> 200 {savedAt} | 409 {playSeconds, savedAt} (cloud is newer) | 401 (no login) | 429 (< 2 s since the last write).
// Chat contract: GET /__chat[?channel=global|clan][&after=<id>] -> 200 {player, msgs:[{id, at, player, displayName, tag, text}]} (last 100, or
// only ids > after) | 401 | 403 {error:'no_clan'} (clan channel, not a member); POST /__chat[?channel=] {text} -> 201 {msg} | 400 | 401 | 413
// (> 280 chars or > 4 KB body) | 429 {retryAfter} (>= 1.2 s apart, <= 20/min). The sender is the signed sky_player cookie, never the body.
// Messages: append-only JSONL in a `chat` dir beside SAVES_DIR; clan messages carry {clan} and only that clan's members can read them.
// Social (all 401 when logged out; errors are {error: <code>}; files profiles.json / scores.json / clans.json beside SAVES_DIR):
//   GET /__profile -> {player, displayName, tag, ident, seasonFrames}; POST /__profile {displayName} 2-16 of letters/digits/space/-/_, unique (409 taken), 5 changes/h,
//     and ONE change per account (409 rename_used after it; profiles.json `renames`).
//   Identity (slice-identity): ident = {portraitId, titleId, nameColorId, seasonFrameId} (each a string id or null). POST /__profile may carry any
//     of those four (with or without displayName; null clears one): ids must match IDENT_RE (else 400 bad_<field>); the client attests portrait /
//     title / colour unlocks, but a seasonFrameId must be one pvp.mjs awarded (seasonFrames(slug); else 403 frame_not_earned). 30 changes / 10 min.
//     -> {displayName, ident}. Chat messages, board rows (+me), clan members and /__player carry `ident` (resolved at read time; omitted or null
//     when nothing is set); duelRating rows also carry `rated` (has duelled); /__player also carries `rank` (best-floor place or null).
//   POST /__score {bestFloor, totalFloors?, reforges?, bossKills?, maxCombo?, trophyScore?, gearScore?, playSeconds?, summitLevel?, classId?, team?} -> {accepted, bestFloor};
//     team = {classId, allies: [id, id], pet, route, setId?} (ids ^[a-z0-9-]{1,32}$): the team behind a new record, stored with that metric and shown on its row.
//   GET /__leaderboard[?metric=<any of those>|duelRating|?view=clans] -> {serverTime, me, rival, rows, total (players boards: everyone on it)} with an ETag; If-None-Match on an unchanged board -> 304 (top 50; rows carry value, bestFloor, classId, updatedAt).
//   GET /__clan -> {clan|null, invites}; POST /__clan {name, tag} | /__clan/invite|kick|promote {displayName} | /__clan/accept|decline {clanId} | /__clan/leave.
// Time: GET /__time (no login) -> {now: <server epoch ms>, tz: 'UTC'}, no-store: the one clock the game trusts when online. Every response carries an
// exact Date header (set per response, not Node's once-a-second cache).
// Extension points: any path under /__raid is delegated to `raid.mjs` and any under /__pvp to `pvp.mjs`, each beside this file (override with
// SKYREACH_RAID_MODULE / SKYREACH_PVP_MODULE), loaded on first use with `await import()`, only if the file exists. Login required, like all of /__.
//   export async function handle(req, res, ctx)   // ctx = { player, displayName, clanId, clanRole, displayNameOf, bestFloor, clanMembers, readJson, send, now, playerByName, identityOf }
//     identityOf(slug): that player's ident object or null · playerByName(name): the slug behind a display name or null
//     player: the signed login slug (identity; never from the body) · displayName: its current display name · clanId: your clan id or null
//     clanRole(slug): that player's role in their clan ('owner' | 'officer' | 'member') or null · displayNameOf(slug): that player's display name
//     bestFloor(slug): that player's best floor (0 if none) · clanMembers(clanId): [{player, displayName, role}] (empty for an unknown clan)
//     readJson(maxBytes = 2048): the parsed JSON object body, or null after it has answered 400 / 413 (just `return` then)
//     send(code, obj): a JSON response (no-store, Date header)   · now(): the server clock in epoch ms
//   raid.mjs may also `export async function clanPerks(clanId)` -> {memberCap?, officerSlots?}: integers, read on invite / accept / promote. memberCap replaces the 30-member
//   limit (1..100); officerSlots caps officers (0..100; promote past it -> 409 officer_slots_full). No export or a throw = the defaults.
//   pvp.mjs may also `export async function ratings()` -> {slug: number}: GET /__leaderboard?metric=duelRating merges it (players without one are 1000).
//   pvp.mjs may also `export async function seasonFrames(slug)` -> ['s<season>-<tier>', ...]: the season frames that player may equip.
//   Non-GET requests have already passed the same JSON-only + same-origin check as /__save. No module = 404 {error:'no_raid' | 'no_pvp'}; a module
//   that fails to load = 503, one that throws = 500 (the host stays up either way).
// Emblems: every clan has `emblem` ({kind:'design', spec:{shape,pattern,symbol,c1,c2,c3}} | {kind:'image', url}) in GET /__clan, invites and the clan board.
//   POST /__clan/emblem (owner/officer, 10 a day): JSON {spec}, or a PNG/JPEG/WebP body (by magic bytes, <= 200 KB, <= 512 px); GET /__clan/emblem/<id>.
// Gifts: POST /__gift {displayName} (a clanmate; 1 per person and 5 a day, UTC day); GET /__mail -> {gifts, sentToday, limit, sentTo}; POST /__mail/claim {id?}.
// Rival: GET /__leaderboard carries `rival` = the entry directly above you ({displayName | name, tag, value, gap}) or null.
// Player card: GET /__player?name=<display name> -> {displayName, tag, classId, bestFloor, summitLevel, own, ident, rank} | 404 {error:'no_player'}.
// Accounts (no login needed for these three; JSON-only + same-origin like /__save; errors are {error}):
//   POST /__register {username, password} -> 200 {player} + sky_player cookie | 400 bad_username (3-20 of a-z 0-9 _ -, stored lower-case) |
//     400 bad_password (6-128 chars) | 409 taken | 403 full | 429 {error:'too_many', retryAfter}. The first register of a name that has a
//     save but no account claims that save (logged). POST /__login {username, password} -> 200 {player} + cookie | 401 bad_login (unknown
//     user or wrong password, same timing) | 429 {error:'too_many'|'locked', retryAfter} (per IP: 20 failures/h; per name: 5 failures -> 60 s).
//   POST /__logout -> 200 {ok:true}, clears the cookie. accounts.json beside SAVES_DIR: {name: {salt, hash (scrypt), createdAt, lastLogin}}.
// Skyreach private host: serves game/dist behind username + password accounts, for a reverse proxy / tunnel (Hunter + his cousin).
// Flags: --port (4175), --dist (game/dist), --host / env SKYREACH_HOST (127.0.0.1; the startup log line prints the address it really bound).
// usage: node tools/serve/serve.mjs [--port 4175] [--dist game/dist]
// The cookie secret lives OUTSIDE the repo (SECRET_FILE; an old `passcode` field in it is ignored). Cloud saves (one per player name) live
// in SAVES_DIR, so progress survives a new tunnel hostname (a new origin = empty localStorage) and Safari storage eviction.
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { loginPage } from './login-page.mjs';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg('--port', 4175));
const HOST = arg('--host', process.env.SKYREACH_HOST || '127.0.0.1'); // loopback by default; the cloudflared tunnel dials it locally
// temp + rename: a crash mid-write never leaves a half file (every state file, the secret and the emblem images go through here)
function writeAtomic(file, data, mode) { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, data, mode ? { mode } : undefined); renameSync(tmp, file); }
const ROOT = resolve(arg('--dist', 'game/dist'));
// The PC defaults are Windows paths; anywhere else the data lives under ./data unless the env says otherwise (the container sets both).
const WIN = process.platform === 'win32';
const SECRET_FILE = process.env.SKYREACH_SECRET_FILE || (WIN ? 'C:/Users/Hunter/games/idle-climber-wt/serve-secret.json' : resolve('data/serve-secret.json'));
const SAVES_DIR = process.env.SKYREACH_SAVES_DIR || (WIN ? 'C:/Users/Hunter/games/skyreach-host/saves' : resolve('data/saves'));
process.env.SKYREACH_SAVES_DIR = SAVES_DIR; // raid.mjs and pvp.mjs derive their own dirs from this env: they must agree with the host, whichever default won
const SAVE_MAX_BYTES = 300_000, BACKUP_EVERY_MS = 10 * 60_000, BACKUPS_KEPT = 30, STALE_SLACK_S = 60;
const PRE_UPGRADE_FILE = 'pre-v3.json', UPGRADE_VERSION = 3; // saves/<name>/pre-v3.json: the last save from before the v0.1 -> v0.2 format, kept for good
const CHAT_DIR = resolve(SAVES_DIR, '..', 'chat'), CHAT_FILE = join(CHAT_DIR, 'chat.jsonl');
const CHAT_MAX_CHARS = 280, CHAT_MAX_BYTES = 4096, CHAT_KEEP = 500, CHAT_COMPACT_OVER = 2000, CHAT_FIRST_PAGE = 100;
const CHAT_GAP_MS = Number(process.env.SKYREACH_CHAT_GAP_MS ?? 1200), CHAT_PER_MIN = 20; // the env is a test seam (serve.test.mjs)

if (!existsSync(SECRET_FILE)) {
  mkdirSync(dirname(SECRET_FILE), { recursive: true });
  writeAtomic(SECRET_FILE, JSON.stringify({ cookieKey: randomBytes(32).toString('hex') }, null, 2), 0o600);
}
const { cookieKey } = JSON.parse(readFileSync(SECRET_FILE, 'utf8'));
if (typeof cookieKey !== 'string' || cookieKey.length < 32) throw new Error(`no cookieKey in ${SECRET_FILE}`);
const mac = (s) => createHmac('sha256', cookieKey).update(s).digest('hex');
mkdirSync(SAVES_DIR, { recursive: true });
mkdirSync(CHAT_DIR, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.m4a': 'audio/mp4', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
// Safari fetches these for Add to Home Screen without our cookie; they reveal nothing about the game.
// The login page's key art is public too (the same painting the title screen shows).
const PUBLIC = new Set(['/manifest.webmanifest', '/icons/icon-180.png', '/icons/icon-192.png', '/icons/icon-512.png', '/favicon.ico',
  '/assets/backgrounds/title-keyart-tall.webp', '/assets/backgrounds/title-keyart-wide.webp', '/version.json']); // version.json: the live build id (order 126)

// Attempts are counted when they ARRIVE (before evaluation), so parallel requests can't race past the limit; a success
// removes its own entry. Per-IP cap 20/h, keyed on the real client IP (clientIp), plus a global cap that only stops a flood: a
// low one would let anyone with the URL lock every new login out for an hour. Existing 1-year cookies never touch this.
const LOGIN_PER_IP = 20, LOGIN_GLOBAL = 2000, LOGIN_KEYS_MAX = 10_000;
const attempts = new Map(); // ip -> [timestamps]
let globalAttempts = [];
const recent = (arr) => arr.filter((t) => Date.now() - t < 3600_000);
const limited = (ip) => recent(attempts.get(ip) || []).length >= LOGIN_PER_IP || recent(globalAttempts).length >= LOGIN_GLOBAL;
// cf-connecting-ip / x-forwarded-for are client-writable, so they count ONLY when the request came from the local reverse proxy:
// loopback (the PC's cloudflared tunnel) or a private network address (NPM on the docker network; the container publishes no port, so
// nothing else can reach it). Any other peer is keyed by its socket address. SKYREACH_TRUST_PROXY=0 trusts no header (test seam).
// shortcut: with --host 0.0.0.0 on a LAN a LAN peer is "private" too, so it could forge a key; the global cap still bounds it.
const PROXY_PEER = /^(?:::ffff:)?(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|^(?:::1$|f[cd][0-9a-f]{2}:)/i;
function clientIp(req) {
  const peer = req.socket.remoteAddress || '?';
  if (process.env.SKYREACH_TRUST_PROXY === '0' || !PROXY_PEER.test(peer)) return peer;
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(); // the last hop is the one our proxy appended
  const ip = String(req.headers['cf-connecting-ip'] || xff).trim();
  return /^[0-9a-f:.]{2,45}$/i.test(ip) ? ip.toLowerCase() : peer;
}

const cookie = (req, name) => (new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(req.headers.cookie || '') || [])[1];
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
// Player identity = the account name, signed with the account's createdAt so a hand-edited cookie can't point at another save, and a cookie
// minted before the account existed (the old passcode gate) or for a deleted-and-recreated account is dead.
const USER_RE = /^[a-z0-9_-]{3,20}$/;
const cookieFor = (u) => `${u}.${mac(`player:${u}:${accounts.get(u).createdAt}`)}`;
const player = (req) => {
  const m = /^([a-z0-9_-]{1,20})\.([0-9a-f]{64})$/.exec(cookie(req, 'sky_player') || '');
  return m && accounts.has(m[1]) && eq(m[0], cookieFor(m[1])) ? m[1] : null;
};

const send = (res, code, body, type = 'text/html; charset=utf-8', extra = {}) => {
  if (res.headersSent) return res.end();
  res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Date: new Date().toUTCString(), ...extra });
  res.end(body);
};
const gate = (res) => send(res, 200, loginPage(), undefined, { 'Cache-Control': 'no-store', 'X-Skyreach-Gate': '1' }); // the service worker never caches a gated page
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json', { 'Cache-Control': 'no-store' });

// keep: on overflow reject but drain the rest instead of destroying the socket, so the caller can still answer 413.
const readBody = (req, max, keep = false) => new Promise((ok, no) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > max) { no(new Error('too large')); if (!keep) req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
  req.on('error', no);
});

// ---------- cloud saves ----------
const saveFile = (p) => join(SAVES_DIR, `${p}.json`);
const lastWrite = new Map(); // player -> ms (1 PUT per 2 s)
const readSave = (p) => { try { return JSON.parse(readFileSync(saveFile(p), 'utf8')); } catch { return null; } };
// The body version (`v`) inside a `SKY1:<base64 json>:<hash>` code, read from the code itself (never a client-sent field); null = unreadable.
function saveVersion(code) {
  const parts = typeof code === 'string' ? code.trim().split(':') : [];
  if (parts.length !== 3 || parts[0] !== 'SKY1') return null;
  try { const v = JSON.parse(atob(parts[1])).v; return Number.isInteger(v) && v >= 0 ? v : null; } catch { return null; }
}
const backupsOf = (dir) => readdirSync(dir).filter((x) => /^\d+\.json$/.test(x)).sort(); // the rolling copies only: never pre-v3.json
function writeSave(p, rec) {
  const f = saveFile(p), tmp = `${f}.${process.pid}.tmp`;
  const prev = readSave(p);
  if (prev) { // a rolling history, so a bad write can always be undone by hand
    const dir = join(SAVES_DIR, p); mkdirSync(dir, { recursive: true });
    const old = backupsOf(dir);
    if (!old.length || Date.now() - Number(old[old.length - 1].split('.')[0]) > BACKUP_EVERY_MS) writeAtomic(join(dir, `${Date.now()}.json`), JSON.stringify(prev));
    for (const x of backupsOf(dir).slice(0, -BACKUPS_KEPT)) unlinkSync(join(dir, x));
    // the first write across the v0.1 -> v0.2 format keeps the old save for good (30 rolling copies would be gone in ~5 h)
    const was = saveVersion(prev.code), now = saveVersion(rec.code), keep = join(dir, PRE_UPGRADE_FILE);
    if (was !== null && was < UPGRADE_VERSION && now !== null && now >= UPGRADE_VERSION && !existsSync(keep)) writeAtomic(keep, JSON.stringify(prev));
  }
  writeFileSync(tmp, JSON.stringify(rec));
  renameSync(tmp, f); // atomic replace: a crash mid-write never leaves half a save
}
// JSON-only + same-origin: a cross-site page can't send this without a CORS preflight we never answer. True = already answered.
function refuseWrite(req, res) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(res, 415, 'json only', 'text/plain'), true;
  const origin = req.headers.origin;
  if (origin && origin !== `https://${req.headers.host}` && origin !== `http://${req.headers.host}`) return send(res, 403, 'cross-origin', 'text/plain'), true;
  return false;
}
async function handleSave(req, res, p) {
  if (req.method === 'GET') return json(res, 200, { player: p, save: readSave(p) }); // save: {code, playSeconds, savedAt} | null
  if (req.method !== 'PUT') return send(res, 405, 'method not allowed', 'text/plain');
  if (refuseWrite(req, res)) return;
  if (Date.now() - (lastWrite.get(p) || 0) < 2000) return send(res, 429, 'slow down', 'text/plain');
  let b;
  try { b = JSON.parse(await readBody(req, SAVE_MAX_BYTES)); } catch { return send(res, 400, 'bad body', 'text/plain'); }
  const code = typeof b?.code === 'string' ? b.code : '', ps = Number(b?.playSeconds);
  if (!code || code.length > SAVE_MAX_BYTES || !/^[\x21-\x7e]+$/.test(code) || !Number.isFinite(ps) || ps < 0) return send(res, 400, 'bad save', 'text/plain');
  const cur = readSave(p);
  // Version ratchet (even with force): a stale page (an old service worker) must never replace a newer-format save with a fresh older-format game.
  // An unreadable version on either side keeps the old behaviour.
  const have = cur ? saveVersion(cur.code) : null, got = saveVersion(code);
  if (have !== null && got !== null && got < have) return json(res, 409, { error: 'older_version' });
  // A tab or device that is behind must not clobber newer progress unless the player chose it (force).
  if (cur && !b.force && cur.playSeconds > ps + STALE_SLACK_S) return json(res, 409, { playSeconds: cur.playSeconds, savedAt: cur.savedAt });
  lastWrite.set(p, Date.now());
  const rec = { code, playSeconds: ps, savedAt: Date.now() };
  writeSave(p, rec);
  json(res, 200, { savedAt: rec.savedAt });
}

// ---------- shared helpers for the social features ----------
const DATA_DIR = resolve(SAVES_DIR, '..'); // profiles / scores / clans live beside the saves dir (a player slug can't collide with them)
const PROFILES_FILE = join(DATA_DIR, 'profiles.json'), SCORES_FILE = join(DATA_DIR, 'scores.json'), CLANS_FILE = join(DATA_DIR, 'clans.json');
// Extension modules beside this file (loaded on first use, only if the file exists); the env values are test seams.
const EXT_FILE = { raid: process.env.SKYREACH_RAID_MODULE || fileURLToPath(new URL('./raid.mjs', import.meta.url)), pvp: process.env.SKYREACH_PVP_MODULE || fileURLToPath(new URL('./pvp.mjs', import.meta.url)) };
const SCORE_GAP_MS = Number(process.env.SKYREACH_SCORE_GAP_MS ?? 10_000); // test seam, like the chat gap
const INVITE_TTL_MS = 7 * 86_400_000, CLAN_MEMBERS_MAX = 30, INVITES_PENDING_MAX = 20, TOP_N = 50;
// Bounded memory: at most this many players (logins) and clans; per-channel chat is already capped (CHAT_KEEP). The env values are test seams.
const PLAYERS_MAX = Number(process.env.SKYREACH_PLAYERS_MAX ?? 500), CLANS_MAX = Number(process.env.SKYREACH_CLANS_MAX ?? 100);
const STAT_MAX = 10_000, FLOORS_PER_MIN = 500;
// The leaderboard metrics, each clamped to a sane maximum. A stored metric only ever goes UP (monotonic max): an older post can never overwrite a newer one.
const METRICS = { bestFloor: 100_000, totalFloors: 10_000_000, reforges: 100_000, bossKills: 10_000_000, maxCombo: 1_000_000, trophyScore: 100_000_000, gearScore: 100_000_000, playSeconds: 300_000_000 };

// A corrupt file is moved aside (never overwritten) and the feature starts empty: one bad byte must not take the host down.
function loadJson(file) {
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch { return {}; }
  try { const j = JSON.parse(raw); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch {}
  try { renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
  console.error(new Date().toISOString(), 'unreadable', file, '(moved aside)');
  return {};
}
const saveJson = (file, obj) => writeAtomic(file, JSON.stringify(obj));
// Sliding window: >= gapMs between hits, <= max per windowMs. Returns ms to wait (0 = allowed, and the hit is recorded).
function throttle(map, key, gapMs, max, windowMs) {
  const now = Date.now(), ts = (map.get(key) || []).filter((t) => now - t < windowMs);
  const wait = Math.max(ts.length ? ts[ts.length - 1] + gapMs - now : 0, ts.length >= max ? ts[0] + windowMs - now : 0);
  map.set(key, wait > 0 ? ts : [...ts, now]);
  return Math.max(0, wait);
}
const tooMany = (res, waitMs) => json(res, 429, { retryAfter: Math.max(1, Math.ceil(waitMs / 1000)) });
const fail = (res, code, error) => json(res, code, { error });
// JSON object body or null (already answered 400 / 413).
async function readJson(req, res, max = 2048) {
  try { const b = JSON.parse(await readBody(req, max, true)); if (b && typeof b === 'object' && !Array.isArray(b)) return b; }
  catch (e) { if (e?.message === 'too large') return send(res, 413, 'too large', 'text/plain', { Connection: 'close' }), null; }
  return fail(res, 400, 'bad body'), null;
}
// Control, zero-width and bidi-override characters go (tab/newline become spaces); then NFC, then trim.
const cleanChat = (s) => s.replace(/[\t\n\r]/g, ' ').replace(/[\p{Cc}\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '').normalize('NFC').trim();
const cleanName = (s) => cleanChat(s).replace(/ {2,}/g, ' ');
const lc = (s) => s.toLowerCase();
// null when fine, else 'chars' | 'short' | 'long' (letters, digits, space, - and _; at least one letter or digit)
const nameError = (n, min, max) => {
  if (!/^[\p{L}\p{N} _-]*$/u.test(n) || (n && !/[\p{L}\p{N}]/u.test(n))) return 'chars';
  const len = [...n].length;
  return len < min ? 'short' : len > max ? 'long' : null;
};
const toInt = (v, max) => Math.min(max, Math.max(0, Math.floor(v)));
// The team that achieved a record: {classId, allies: [id, id], pet, route, setId?}. Every id must match ^[a-z0-9-]{1,32}$ (the client supplies them; nothing else is stored).
// undefined = none sent, null = invalid, else the cleaned snapshot.
const ID_RE = /^[a-z0-9-]{1,32}$/;
function cleanTeam(t) {
  if (t === undefined) return undefined;
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  const ok = (v) => typeof v === 'string' && ID_RE.test(v);
  if (!Array.isArray(t.allies) || t.allies.length > 2 || !t.allies.every(ok)) return null;
  for (const k of ['classId', 'pet', 'route', 'setId']) if (t[k] != null && !ok(t[k])) return null;
  return { classId: t.classId ?? null, allies: [...t.allies], pet: t.pet ?? null, route: t.route ?? null, setId: t.setId ?? null };
}

// Identity cosmetics kept in the profile. A value is an id string or null; anything else in profiles.json is dropped on load.
const IDENT_RE = { portraitId: /^[a-z][a-z0-9-]{1,39}$/, titleId: /^[a-z][a-z0-9-]{1,39}$/, nameColorId: /^[a-z][a-z0-9-]{1,23}$/, seasonFrameId: /^s\d{1,4}-[a-z]{2,12}$/ };
const IDENT_KEYS = Object.keys(IDENT_RE);
const IDENT_BAD = { portraitId: 'bad_portrait', titleId: 'bad_title', nameColorId: 'bad_color', seasonFrameId: 'bad_frame' };
const IDENT_GAP_N = 30, IDENT_WINDOW_MS = 600_000;
const cleanIdentOf = (v) => Object.fromEntries(IDENT_KEYS.map((k) => [k, typeof v?.[k] === 'string' && IDENT_RE[k].test(v[k]) ? v[k] : null]));

// ---------- profiles (display names), scores, clans ----------
const profiles = new Map(Object.entries(loadJson(PROFILES_FILE)).filter(([, v]) => typeof v?.displayName === 'string').map(([k, v]) => [k, { displayName: v.displayName, ...cleanIdentOf(v), ...(Number.isInteger(v.renames) ? { renames: v.renames } : {}) }])); // slug -> {displayName, ...ident, renames?}
const RENAMES_MAX = Number(process.env.SKYREACH_RENAMES_MAX ?? 1); // name changes per account after the one it registered with (Hunter 2026-11-14); the env is a test seam
// slug -> {...the METRICS values, summitLevel, classId, reached: {metric: ms it last rose}, teams: {metric: the team that set that record}, updatedAt}
const scores = new Map(Object.entries(loadJson(SCORES_FILE)).filter(([, v]) => Number.isFinite(v?.bestFloor)).map(([k, v]) => [k, { ...Object.fromEntries(Object.keys(METRICS).map((m) => [m, Number.isFinite(v[m]) ? v[m] : 0])),
  summitLevel: Number.isFinite(v.summitLevel) ? v.summitLevel : 0, classId: typeof v.classId === 'string' ? v.classId : null, reached: v.reached && typeof v.reached === 'object' ? v.reached : { bestFloor: v.reachedAt ?? v.updatedAt ?? 0 }, updatedAt: Number(v.updatedAt) || 0,
  teams: Object.fromEntries(Object.entries(v.teams && typeof v.teams === 'object' ? v.teams : {}).map(([m, t]) => [m, cleanTeam(t)]).filter(([m, t]) => Object.hasOwn(METRICS, m) && t)) }]));
const defaultName = (slug) => slug.replace(/-+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()).trim().slice(0, 16) || slug;
const displayOf = (p) => profiles.get(p)?.displayName ?? defaultName(p);
/** The identity cosmetics shown beside a name, or null when none is set (keeps chat pages and boards lean). */
const identOf = (p) => { const v = profiles.get(p); return v && IDENT_KEYS.some((k) => v[k]) ? Object.fromEntries(IDENT_KEYS.map((k) => [k, v[k] ?? null])) : null; };
const byName = new Map(); // lower-cased display name -> slug, kept in step with `profiles`: name checks and lookups are O(1)
for (const [k, v] of profiles) if (!byName.has(lc(v.displayName))) byName.set(lc(v.displayName), k);
function setProfile(slug, displayName) { // the one place a display name changes
  const old = profiles.get(slug)?.displayName;
  if (old !== undefined && byName.get(lc(old)) === slug) byName.delete(lc(old));
  profiles.set(slug, { ...profiles.get(slug), displayName }); // a rename keeps the identity cosmetics
  byName.set(lc(displayName), slug);
}
const nameTaken = (name, except) => { const k = byName.get(lc(name)); return k !== undefined && k !== except; };
const playerByName = (name) => { const n = lc(cleanName(String(name ?? ''))); return n ? byName.get(n) ?? null : null; };
function ensureProfile(p) { // first sight of a login name: its display name starts as the login name, made unique
  if (profiles.has(p)) return;
  let name = defaultName(p), n = 1;
  while (nameTaken(name, p)) name = `${defaultName(p).slice(0, 13)} ${++n}`;
  setProfile(p, name);
  bumpBoards();
  try { saveJson(PROFILES_FILE, Object.fromEntries(profiles)); } catch (e) { console.error(new Date().toISOString(), 'profiles write failed:', e?.message); }
}

// clans: {next, list: [{id, name, tag, createdAt, members: [{player, role: owner|officer|member, joinedAt}], invites: [{player, by, at}]}]}
// ---------- clan emblems: a small design spec, or an uploaded image (file-type safety, not moderation) ----------
const EMBLEM_DIR = join(DATA_DIR, 'clan-emblems');
mkdirSync(EMBLEM_DIR, { recursive: true });
const EMBLEM_MAX_BYTES = 204_800, EMBLEM_MAX_PX = 512, EMBLEM_POSTS_PER_DAY = 10;
// The allowed ids; game/src/app/social-client.ts EMBLEM lists the same ones (tests/unit/social.test.ts checks they match).
const EMBLEM = {
  shapes: ['shield', 'round', 'hex', 'diamond', 'banner', 'kite', 'octagon', 'crest'],
  patterns: ['solid', 'split', 'quartered', 'chevron', 'stars', 'waves', 'stripes', 'dots'],
  symbols: ['wings', 'dragon', 'sword', 'crown', 'flame', 'storm', 'gem', 'mountain', 'star', 'moon', 'sun', 'tower', 'axe', 'key', 'claws', 'eye', 'skull', 'tree', 'tide', 'hammer', 'arrow', 'bolt', 'feather', 'wolf'],
};
const EMBLEM_PALETTE = ['#e0733a', '#2ec4b6', '#4a7bff', '#9b6bff', '#f5c04a', '#6fcf5a', '#1b2347', '#f4f1e8'];
const IMG = { png: { mime: 'image/png', ext: 'png' }, jpeg: { mime: 'image/jpeg', ext: 'jpg' }, webp: { mime: 'image/webp', ext: 'webp' } };
// A spec with every field valid, or null: shape / pattern / symbol must be allowed ids, c1-c3 must be #rrggbb (stored lower-case).
function cleanEmblemSpec(sp) {
  if (!sp || typeof sp !== 'object' || Array.isArray(sp)) return null;
  const out = {};
  for (const [k, list] of [['shape', EMBLEM.shapes], ['pattern', EMBLEM.patterns], ['symbol', EMBLEM.symbols]]) { if (typeof sp[k] !== 'string' || !list.includes(sp[k])) return null; out[k] = sp[k]; }
  for (const k of ['c1', 'c2', 'c3']) { const v = typeof sp[k] === 'string' ? sp[k].toLowerCase() : ''; if (!/^#[0-9a-f]{6}$/.test(v)) return null; out[k] = v; }
  return out;
}
const defaultEmblemSpec = (id) => ({ shape: EMBLEM.shapes[id % 8], pattern: EMBLEM.patterns[(id * 3) % 8], symbol: EMBLEM.symbols[(id * 5) % 24], c1: EMBLEM_PALETTE[id % 6], c2: EMBLEM_PALETTE[(id + 2) % 6], c3: EMBLEM_PALETTE[7] });
// File type by MAGIC BYTES only (never the extension or content-type), with the pixel size read from the header. null = not an accepted image.
function sniffImage(b) {
  if (b.length >= 33 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.toString('latin1', 12, 16) === 'IHDR') return { type: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length >= 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    for (let i = 2; i + 9 < b.length;) { // walk the marker segments to the first start-of-frame
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const k = b.toString('latin1', 12, 16);
    if (k === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (k === 'VP8L' && b[20] === 0x2f) { const v = b.readUInt32LE(21); return { type: 'webp', w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 }; }
    if (k === 'VP8X') return { type: 'webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  }
  return null;
}
const readBuf = (req, max) => new Promise((ok, no) => { // like readBody but binary; over `max` it rejects and drains instead of destroying the socket
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > max) no(new Error('too large')); else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
  req.on('error', no);
});
function validEmblem(e) { // from clans.json: re-validated on load, so a hand-edited file can never inject anything
  if (e?.kind === 'design') { const spec = cleanEmblemSpec(e.spec); return spec ? { kind: 'design', spec } : null; }
  if (e?.kind === 'image' && /^[0-9a-f]{24}$/.test(String(e.id)) && Object.hasOwn(IMG, e.type) && existsSync(join(EMBLEM_DIR, `${e.id}.${IMG[e.type].ext}`))) return { kind: 'image', id: e.id, type: e.type, v: Number(e.v) || 0 };
  return null;
}
// The shape every client and the raid module read: { kind: 'design', spec } | { kind: 'image', url } (never null: a clan with none gets a default design).
const emblemView = (c) => (c.emblem?.kind === 'image' ? { kind: 'image', url: `/__clan/emblem/${c.emblem.id}?v=${c.emblem.v}` } : { kind: 'design', spec: c.emblem?.spec ?? defaultEmblemSpec(c.id) });

function loadClans() {
  const raw = loadJson(CLANS_FILE), db = { next: Number.isInteger(raw.next) ? raw.next : 1, list: [] }, inClan = new Set();
  for (const c of Array.isArray(raw.clans) ? raw.clans : []) {
    try {
      if (!Number.isInteger(c.id) || typeof c.name !== 'string' || typeof c.tag !== 'string') continue;
      const members = (Array.isArray(c.members) ? c.members : []).filter((m) => typeof m?.player === 'string' && !inClan.has(m.player))
        .map((m) => ({ player: m.player, role: m.role === 'owner' || m.role === 'officer' ? m.role : 'member', joinedAt: Number(m.joinedAt) || 0 }));
      if (!members.length) continue;
      members.forEach((m) => inClan.add(m.player));
      if (members.filter((m) => m.role === 'owner').length !== 1) { members.forEach((m) => { if (m.role === 'owner') m.role = 'officer'; }); [...members].sort((a, b) => a.joinedAt - b.joinedAt)[0].role = 'owner'; }
      const invites = (Array.isArray(c.invites) ? c.invites : []).filter((i) => typeof i?.player === 'string' && typeof i?.by === 'string' && Number.isFinite(i?.at));
      db.list.push({ id: c.id, name: c.name, tag: c.tag, createdAt: Number(c.createdAt) || 0, members, invites, emblem: validEmblem(c.emblem) });
      db.next = Math.max(db.next, c.id + 1);
    } catch {}
  }
  return db;
}
let clanDb = loadClans();
const saveClans = () => saveJson(CLANS_FILE, { next: clanDb.next, clans: clanDb.list });
let memberIndex = new Map(); // player -> clan, rebuilt after every clan change: clanOf is O(1) (it runs once per chat message sent to a client)
let emblemIndex = new Map(); // image id -> type, for serving
const reindexClans = () => { memberIndex = new Map(clanDb.list.flatMap((c) => c.members.map((m) => [m.player, c]))); emblemIndex = new Map(clanDb.list.filter((c) => c.emblem?.kind === 'image').map((c) => [c.emblem.id, c.emblem.type])); };
reindexClans();
const clanOf = (p) => memberIndex.get(p) ?? null;
// Sorted leaderboards are built once and reused until a score, name or clan changes: GET /__leaderboard is O(1) per request.
const boardCache = new Map(); // 'clans' | metric -> {all, idx, rows}
let boardVersion = 1; // any change to a score, name or clan: the ETag of every board moves with it
const bumpBoards = () => { boardCache.clear(); boardVersion++; };
const roleOf = (c, p) => c.members.find((m) => m.player === p)?.role;
const tagOf = (p) => clanOf(p)?.tag ?? null;
const liveInvite = (i) => Date.now() - i.at < INVITE_TTL_MS;
const rankedMembers = (c) => [...c.members].sort((a, b) => ['owner', 'officer', 'member'].indexOf(a.role) - ['owner', 'officer', 'member'].indexOf(b.role) || a.joinedAt - b.joinedAt);
const floorOf = (p) => scores.get(p)?.bestFloor ?? 0;
const clanView = (c, p) => {
  const mgr = roleOf(c, p) !== 'member';
  return { id: c.id, name: c.name, tag: c.tag, emblem: emblemView(c), owner: displayOf(c.members.find((m) => m.role === 'owner').player), myRole: roleOf(c, p), createdAt: c.createdAt,
    members: rankedMembers(c).map((m) => ({ displayName: displayOf(m.player), role: m.role, bestFloor: floorOf(m.player), ident: identOf(m.player) })),
    invites: mgr ? c.invites.filter(liveInvite).map((i) => ({ displayName: displayOf(i.player), by: displayOf(i.by), at: i.at, expiresAt: i.at + INVITE_TTL_MS })) : [] };
};
const incomingInvites = (p) => clanDb.list.flatMap((c) => c.invites.filter((i) => i.player === p && liveInvite(i))
  .map((i) => ({ clanId: c.id, name: c.name, tag: c.tag, emblem: emblemView(c), by: displayOf(i.by), at: i.at, expiresAt: i.at + INVITE_TTL_MS })));
// Run a clan mutation; if the file write fails the in-memory change is rolled back, so memory and disk never disagree.
function commitClans(res, snap) {
  for (const c of clanDb.list) c.invites = c.invites.filter(liveInvite); // expired invites go whenever anything is written
  try { saveClans(); reindexClans(); bumpBoards(); return true; } catch (e) { clanDb = snap; reindexClans(); console.error(new Date().toISOString(), 'clans write failed:', e?.message); fail(res, 503, 'store'); return false; }
}
const joinedClan = (p) => { for (const c of clanDb.list) c.invites = c.invites.filter((i) => i.player !== p); }; // a player in a clan has no open invites

// ---------- chat: a global channel plus one private channel per clan ----------
const chatG = []; // global: the last CHAT_KEEP messages, oldest first, ids strictly increasing
const chatC = new Map(); // clan id -> that clan's last CHAT_KEEP messages (stored in the same JSONL, tagged {clan})
let chatNext = 1; // one id counter for every channel, so `after` works in each
const chatPool = (clanId) => (clanId ? chatC.get(clanId) ?? chatC.set(clanId, []).get(clanId) : chatG);
const chatTail = (a) => { if (a.length > CHAT_KEEP) a.splice(0, a.length - CHAT_KEEP); };
const since = (pool, after) => { let i = pool.length; while (i > 0 && pool[i - 1].id > after) i--; return pool.slice(i); }; // ids ascend: O(new messages), not O(500)
let chatLines = 0; // lines in the file; the file is rewritten to the served tails when it has doubled past the start-up limit
function compactChat() {
  const tmp = `${CHAT_FILE}.${process.pid}.tmp`, keep = [...chatG, ...[...chatC.values()].flat()].sort((a, b) => a.id - b.id);
  writeFileSync(tmp, keep.map((m) => JSON.stringify(m) + '\n').join(''));
  renameSync(tmp, CHAT_FILE);
  chatLines = keep.length;
}
(function loadChat() {
  try {
    const raw = existsSync(CHAT_FILE) ? readFileSync(CHAT_FILE, 'utf8') : '';
    const lines = raw.split('\n').filter(Boolean);
    for (const l of lines) {
      try { // a corrupt, torn or out-of-order line is skipped, never fatal
        const m = JSON.parse(l);
        if (Number.isInteger(m?.id) && m.id >= chatNext && typeof m.player === 'string' && typeof m.text === 'string' && Number.isFinite(m.at)) {
          chatNext = m.id + 1;
          const msg = { id: m.id, at: m.at, player: m.player, text: m.text };
          if (Number.isInteger(m.clan)) { if (!clanDb.list.some((c) => c.id === m.clan)) continue; msg.clan = m.clan; } // a disbanded clan's chat is gone
          chatPool(msg.clan).push(msg);
        }
      } catch {}
    }
    chatTail(chatG); for (const a of chatC.values()) chatTail(a);
    chatLines = lines.length;
    if (lines.length > CHAT_COMPACT_OVER) compactChat(); // keep the file small: rewrite only the tails we serve
    else if (raw && !raw.endsWith('\n')) appendFileSync(CHAT_FILE, '\n'); // a torn last line must not swallow the next message
  } catch (e) { console.error(new Date().toISOString(), 'chat load failed:', e?.message); }
})();

const chatPosts = new Map(); // player -> timestamps of POSTs in the last minute
// The author's CURRENT display name and clan tag are resolved at read time, so a rename shows on old messages too.
const chatView = (m) => { const id = identOf(m.player); return { id: m.id, at: m.at, player: m.player, displayName: displayOf(m.player), tag: tagOf(m.player), text: m.text, ...(id ? { ident: id } : {}) }; };
async function handleChat(req, res, p, url) {
  ensureProfile(p);
  const ch = url.searchParams.get('channel') ?? 'global';
  if (ch !== 'global' && ch !== 'clan') return fail(res, 400, 'channel');
  const clan = ch === 'clan' ? clanOf(p) : null;
  if (ch === 'clan' && !clan) return fail(res, 403, 'no_clan'); // a clan channel is for that clan's members only
  if (req.method === 'GET') {
    const a = url.searchParams.get('after'), pool = clan ? chatC.get(clan.id) ?? [] : chatG;
    return json(res, 200, { player: p, msgs: (a !== null && /^\d{1,15}$/.test(a) ? since(pool, Number(a)) : pool.slice(-CHAT_FIRST_PAGE)).map(chatView) });
  }
  if (req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (refuseWrite(req, res)) return;
  const wait = throttle(chatPosts, p, CHAT_GAP_MS, CHAT_PER_MIN, 60_000); // counted on arrival, so parallel posts can't race past
  if (wait) return tooMany(res, wait);
  const b = await readJson(req, res, CHAT_MAX_BYTES);
  if (!b) return;
  if (typeof b.text !== 'string') return fail(res, 400, 'bad message');
  const text = cleanChat(b.text);
  if (!text) return fail(res, 400, 'empty');
  if (text.length > CHAT_MAX_CHARS) return fail(res, 413, 'too_long');
  const msg = { id: chatNext, at: Date.now(), player: p, text, ...(clan ? { clan: clan.id } : {}) };
  try { appendFileSync(CHAT_FILE, JSON.stringify(msg) + '\n'); }
  catch (e) { console.error(new Date().toISOString(), 'chat write failed:', e?.message); return fail(res, 503, 'store'); }
  chatNext++;
  const pool = chatPool(clan?.id); pool.push(msg); chatTail(pool);
  if (++chatLines > CHAT_COMPACT_OVER * 2) { try { compactChat(); } catch (e) { chatLines = 0; console.error(new Date().toISOString(), 'chat compact failed:', e?.message); } }
  json(res, 201, { msg: chatView(msg) });
}

// ---------- profile, score, leaderboard ----------
const renames = new Map(), scorePosts = new Map(), clanCreates = new Map(), inviteHits = new Map(), identPosts = new Map();
/** The season frames pvp.mjs awarded this player (none without the module). */
async function framesOwned(p) {
  if (!existsSync(EXT_FILE.pvp)) return [];
  try { const mod = await import(pathToFileURL(EXT_FILE.pvp).href); const f = typeof mod.seasonFrames === 'function' ? await mod.seasonFrames(p) : []; return Array.isArray(f) ? f.filter((x) => typeof x === 'string') : []; }
  catch (e) { console.error(new Date().toISOString(), 'pvp seasonFrames() failed:', e?.message); return []; }
}
/** POST /__profile identity fields: null = nothing sent, else {patch} or {error, code}. */
async function identPatch(b, p) {
  const keys = IDENT_KEYS.filter((k) => Object.hasOwn(b, k));
  if (!keys.length) return null;
  const patch = {};
  for (const k of keys) {
    if (b[k] !== null && (typeof b[k] !== 'string' || !IDENT_RE[k].test(b[k]))) return { code: 400, error: IDENT_BAD[k] };
    patch[k] = b[k];
  }
  if (patch.seasonFrameId && !(await framesOwned(p)).includes(patch.seasonFrameId)) return { code: 403, error: 'frame_not_earned' };
  return { patch };
}
async function handleProfile(req, res, p) {
  ensureProfile(p);
  if (req.method === 'GET') return json(res, 200, { player: p, displayName: displayOf(p), tag: tagOf(p), ident: identOf(p) ?? cleanIdentOf(null), seasonFrames: await framesOwned(p) });
  if (req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (refuseWrite(req, res)) return;
  const b = await readJson(req, res);
  if (!b) return;
  const ip = await identPatch(b, p);
  if (ip?.error) return fail(res, ip.code, ip.error);
  if (ip && typeof b.displayName !== 'string') { // identity only: no rename, its own limit
    const wait = throttle(identPosts, p, 0, IDENT_GAP_N, IDENT_WINDOW_MS);
    if (wait) return tooMany(res, wait);
    const prev = profiles.get(p);
    profiles.set(p, { ...prev, ...ip.patch });
    try { saveJson(PROFILES_FILE, Object.fromEntries(profiles)); }
    catch (e) { profiles.set(p, prev); console.error(new Date().toISOString(), 'profiles write failed:', e?.message); return fail(res, 503, 'store'); }
    bumpBoards();
    return json(res, 200, { displayName: displayOf(p), ident: identOf(p) ?? cleanIdentOf(null) });
  }
  const name = cleanName(typeof b.displayName === 'string' ? b.displayName : ''), err = nameError(name, 2, 16);
  if (err) return fail(res, 400, err);
  if (name === displayOf(p) && !ip) return json(res, 200, { displayName: name });
  if (nameTaken(name, p)) return fail(res, 409, 'taken'); // case-insensitive, across every player
  if (name !== displayOf(p) && (profiles.get(p)?.renames ?? 0) >= RENAMES_MAX) return fail(res, 409, 'rename_used');
  const wait = name === displayOf(p) ? 0 : throttle(renames, p, 0, 5, 3600_000);
  if (wait) return tooMany(res, wait);
  const prev = profiles.get(p);
  setProfile(p, name);
  if (name !== prev?.displayName) profiles.set(p, { ...profiles.get(p), renames: (prev?.renames ?? 0) + 1 });
  if (ip) profiles.set(p, { ...profiles.get(p), ...ip.patch });
  try { saveJson(PROFILES_FILE, Object.fromEntries(profiles)); }
  catch (e) { setProfile(p, prev.displayName); profiles.set(p, prev); console.error(new Date().toISOString(), 'profiles write failed:', e?.message); return fail(res, 503, 'store'); }
  bumpBoards();
  json(res, 200, { displayName: name, ...(ip ? { ident: identOf(p) ?? cleanIdentOf(null) } : {}) });
}

// Every metric only goes up (monotonic max, clamped). bestFloor also may not rise by more than FLOORS_PER_MIN per minute of play: such a post is
// ignored whole (200 {accepted:false}). With playSeconds the minutes are the client's claimed play time since the last post; without it, the host's clock.
async function handleScore(req, res, p) {
  if (req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (refuseWrite(req, res)) return;
  const wait = throttle(scorePosts, p, SCORE_GAP_MS, Infinity, Math.max(SCORE_GAP_MS, 1));
  if (wait) return tooMany(res, wait);
  const b = await readJson(req, res);
  if (!b) return;
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const posted = {};
  for (const [k, max] of Object.entries(METRICS)) {
    if (b[k] === undefined && k !== 'bestFloor') continue;
    if (!num(b[k]) || b[k] < 0) return fail(res, 400, 'bad score');
    posted[k] = toInt(b[k], max);
  }
  const team = cleanTeam(b.team);
  if (team === null) return fail(res, 400, 'bad_team');
  ensureProfile(p);
  const cur = scores.get(p), now = Date.now(), zero = Object.fromEntries(Object.keys(METRICS).map((m) => [m, 0]));
  if (cur) {
    const dps = posted.playSeconds === undefined ? (now - cur.updatedAt) / 1000 : Math.max(0, posted.playSeconds - cur.playSeconds);
    if (posted.bestFloor - cur.bestFloor > (FLOORS_PER_MIN * dps) / 60) return json(res, 200, { accepted: false, bestFloor: cur.bestFloor });
  }
  const base = cur ?? { ...zero, summitLevel: 0, classId: null, reached: {}, teams: {}, updatedAt: now };
  const rec = { ...base, reached: { ...base.reached }, teams: { ...base.teams }, updatedAt: now,
    summitLevel: num(b.summitLevel) ? Math.max(base.summitLevel, toInt(b.summitLevel, STAT_MAX)) : base.summitLevel,
    classId: typeof b.classId === 'string' && /^[a-z]{1,16}$/.test(b.classId) ? b.classId : base.classId };
  for (const k of Object.keys(METRICS)) if ((posted[k] ?? 0) > base[k]) { rec[k] = posted[k]; rec.reached[k] = now; if (team) rec.teams[k] = team; } // a tie goes to whoever got there first; the team that set the record is kept with it
  scores.set(p, rec);
  bumpBoards();
  try { saveJson(SCORES_FILE, Object.fromEntries(scores)); }
  catch (e) { if (cur) scores.set(p, cur); else scores.delete(p); bumpBoards(); console.error(new Date().toISOString(), 'scores write failed:', e?.message); return fail(res, 503, 'store'); }
  json(res, 200, { accepted: true, bestFloor: rec.bestFloor });
}

// Players (?metric=bestFloor|totalFloors|reforges|bossKills|maxCombo|trophyScore|gearScore|playSeconds): value desc, then whoever reached it first;
// players at 0 are not on that board. Clans (?view=clans): totalFloors (sum of members' best floors) desc, then best floor (max), then the oldest clan.
// Every answer carries serverTime, so a client can say "updated Xs ago" from the host's clock, not its own.
async function handleLeaderboard(req, res, p, url) {
  if (req.method !== 'GET') return send(res, 405, 'method not allowed', 'text/plain');
  ensureProfile(p);
  const serverTime = Date.now(), clansView = url.searchParams.get('view') === 'clans', metricKey = clansView ? 'clans' : url.searchParams.get('metric') ?? 'bestFloor';
  if (!clansView && !Object.hasOwn(METRICS, metricKey) && metricKey !== 'duelRating') return fail(res, 400, 'metric');
  // Live boards are polled every few seconds: an ETag per (change counter, board, player) lets an unchanged board answer 304 with no body.
  const etag = `W/"${boardVersion}.${metricKey}.${p}${metricKey === 'duelRating' ? `.${Math.floor(serverTime / 5000)}` : ''}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-store', Date: new Date().toUTCString() }); return res.end(); }
  const json = (r, code, obj) => send(r, code, JSON.stringify(obj), 'application/json', { 'Cache-Control': 'no-store', ETag: etag });
  if (clansView) {
    let b = boardCache.get('clans');
    if (!b) {
      const all = clanDb.list.map((c) => { const f = c.members.map((m) => floorOf(m.player)); return { c, members: c.members.length, bestFloor: Math.max(0, ...f), totalFloors: f.reduce((a, x) => a + x, 0) }; })
        .sort((a, x) => x.totalFloors - a.totalFloors || x.bestFloor - a.bestFloor || a.c.createdAt - x.c.createdAt || a.c.id - x.c.id)
        .map((r, i) => ({ rank: i + 1, name: r.c.name, tag: r.c.tag, emblem: emblemView(r.c), members: r.members, bestFloor: r.bestFloor, totalFloors: r.totalFloors, id: r.c.id }));
      boardCache.set('clans', b = { all, idx: new Map(all.map((r, i) => [r.id, i])), rows: all.slice(0, TOP_N).map(({ id, ...r }) => r) });
    }
    const mine = clanOf(p), i = mine ? b.idx.get(mine.id) : undefined;
    const above = i > 0 ? b.all[i - 1] : null;
    return json(res, 200, { serverTime, me: i === undefined ? null : (({ id, ...r }) => r)(b.all[i]), rival: above ? { name: above.name, tag: above.tag, value: above.totalFloors, gap: above.totalFloors - b.all[i].totalFloors } : null, rows: b.rows });
  }
  const metric = metricKey;
  let b = boardCache.get(metric);
  if (b && metric === 'duelRating' && Date.now() - b.at > 5000) b = undefined; // ratings live in pvp.mjs's own file: re-read every 5 s at most
  if (!b) {
    const all = metric === 'duelRating' ? await duelBoard()
      : [...scores].filter(([, s]) => s[metric] > 0).map(([slug, s]) => ({ slug, value: s[metric], bestFloor: s.bestFloor, classId: s.classId, updatedAt: s.updatedAt, reached: s.reached[metric] ?? 0, team: s.teams[metric] ?? s.teams.bestFloor ?? null }))
        .sort((a, x) => x.value - a.value || a.reached - x.reached || (a.slug < x.slug ? -1 : 1));
    const row = (e, i) => ({ rank: i + 1, displayName: displayOf(e.slug), tag: tagOf(e.slug), value: e.value, bestFloor: e.bestFloor, classId: e.classId, team: e.team ?? null, updatedAt: e.updatedAt, ident: identOf(e.slug), ...(e.rated !== undefined ? { rated: e.rated } : {}) });
    boardCache.set(metric, b = { at: Date.now(), all, row, idx: new Map(all.map((e, i) => [e.slug, i])), rows: all.slice(0, TOP_N).map(row) });
  }
  const i = b.idx.get(p), mine = scores.get(p), above = i > 0 ? b.all[i - 1] : null;
  json(res, 200, { metric, serverTime, total: b.all.length, rival: above ? { displayName: displayOf(above.slug), tag: tagOf(above.slug), value: above.value, gap: above.value - b.all[i].value } : null, me: i === undefined ? null : { ...b.row(b.all[i], i), ...(mine ? Object.fromEntries(Object.keys(METRICS).map((m) => [m, mine[m]])) : {}), summitLevel: mine?.summitLevel ?? 0, ...(metric === 'duelRating' ? { duelRating: b.all[i].value } : {}) }, rows: b.rows });
}

// Duel ratings (the pvp module's file, read through its exported `ratings()`: {slug: number}). Every player with a score is on this board at 1000 until they duel.
async function duelRatings() {
  if (!existsSync(EXT_FILE.pvp)) return {};
  try { const mod = await import(pathToFileURL(EXT_FILE.pvp).href); const r = typeof mod.ratings === 'function' ? await mod.ratings() : typeof mod.readRatings === 'function' ? Object.fromEntries(Object.entries(mod.readRatings()).map(([k, v]) => [k, v?.rating])) : {}; return r && typeof r === 'object' ? r : {}; } // readRatings(): {slug: {rating, ...}} from duel-ratings.json (the fallback while pvp.mjs has no ratings())
  catch (e) { console.error(new Date().toISOString(), 'pvp ratings() failed:', e?.message); return {}; }
}
async function duelBoard() {
  const rt = await duelRatings(), slugs = new Set([...scores.keys(), ...Object.keys(rt).filter((k) => profiles.has(k))]);
  return [...slugs].map((slug) => { const s = scores.get(slug), v = Number(rt[slug]); return { slug, value: Number.isFinite(v) ? Math.min(10_000, Math.max(0, Math.round(v))) : 1000, rated: Number.isFinite(v), bestFloor: s?.bestFloor ?? 0, classId: s?.classId ?? null, updatedAt: s?.updatedAt ?? 0, team: s?.teams.bestFloor ?? null }; })
    .sort((a, x) => x.value - a.value || Number(x.rated) - Number(a.rated) || (a.slug < x.slug ? -1 : 1));
}

/** A player's place on the best-floor board (the cached board, built on demand), or null when not on it. */
function floorRank(slug) {
  const s = scores.get(slug);
  if (!s || !(s.bestFloor > 0)) return null;
  let n = 1;
  for (const [k, o] of scores) if (k !== slug && (o.bestFloor > s.bestFloor || (o.bestFloor === s.bestFloor && ((o.reached.bestFloor ?? 0) < (s.reached.bestFloor ?? 0) || ((o.reached.bestFloor ?? 0) === (s.reached.bestFloor ?? 0) && k < slug))))) n++;
  return n;
}
// GET /__player?name=<display name>: what the player card shows. Any logged-in player may look up any other.
function handlePlayer(req, res, p, url) {
  if (req.method !== 'GET') return send(res, 405, 'method not allowed', 'text/plain');
  ensureProfile(p);
  const t = playerByName(url.searchParams.get('name'));
  if (!t) return fail(res, 404, 'no_player');
  const s = scores.get(t);
  json(res, 200, { displayName: displayOf(t), tag: tagOf(t), classId: s?.classId ?? null, bestFloor: s?.bestFloor ?? 0, summitLevel: s?.summitLevel ?? 0, team: s?.teams.bestFloor ?? null, own: t === p, ident: identOf(t), rank: floorRank(t) });
}

// ---------- extension points: /__raid* -> raid.mjs, /__pvp* -> pvp.mjs (see the header) ----------
async function handleExt(name, req, res, p) {
  const file = EXT_FILE[name];
  if (!existsSync(file)) return fail(res, 404, `no_${name}`);
  if (req.method !== 'GET' && req.method !== 'HEAD' && refuseWrite(req, res)) return;
  ensureProfile(p);
  let mod;
  try { mod = await import(pathToFileURL(file).href); if (typeof mod.handle !== 'function') throw new Error('no handle() export'); }
  catch (e) { console.error(new Date().toISOString(), `${name} module failed to load:`, e?.message); return fail(res, 503, `${name}_unavailable`); }
  const ctx = { player: p, displayName: displayOf(p), clanId: clanOf(p)?.id ?? null, clanRole: (slug) => { const c = clanOf(slug); return c ? roleOf(c, slug) : null; }, displayNameOf: displayOf,
    bestFloor: floorOf, clanMembers: (id) => clanDb.list.find((c) => c.id === id)?.members.map((m) => ({ player: m.player, displayName: displayOf(m.player), role: m.role })) ?? [],
    readJson: (max) => readJson(req, res, max), send: (code, obj) => json(res, code, obj), now: () => Date.now(), playerByName, identityOf: identOf };
  try { await mod.handle(req, res, ctx); }
  catch (e) { console.error(new Date().toISOString(), `${name} handler threw:`, e?.message); if (!res.headersSent) fail(res, 500, `${name}_error`); }
}

// ---------- emblem endpoints ----------
const emblemHits = new Map();
const dropEmblemFile = (e) => { if (e?.kind === 'image') try { unlinkSync(join(EMBLEM_DIR, `${e.id}.${IMG[e.type].ext}`)); } catch {} };
function serveEmblem(res, id) {
  const type = emblemIndex.get(id);
  if (!type) return send(res, 404, 'not found', 'text/plain', { 'Cache-Control': 'no-store' });
  let buf;
  try { buf = readFileSync(join(EMBLEM_DIR, `${id}.${IMG[type].ext}`)); } catch { return send(res, 404, 'not found', 'text/plain', { 'Cache-Control': 'no-store' }); }
  // exact content-type, no sniffing, no active content; the id is random and the URL carries ?v=, so it caches for a year
  send(res, 200, buf, IMG[type].mime, { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'private, max-age=31536000, immutable' });
}
// POST /__clan/emblem: JSON {spec} sets a design; a PNG / JPEG / WebP body (content-type image/* or application/octet-stream) sets an uploaded image.
async function postEmblem(req, res, p, mine) {
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase(), asJson = ct === 'application/json';
  if (!asJson && !['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'].includes(ct)) return send(res, 415, 'json or image only', 'text/plain');
  const origin = req.headers.origin; // same-origin only; a cross-site page cannot send these content-types without a preflight we never answer
  if (origin && origin !== `https://${req.headers.host}` && origin !== `http://${req.headers.host}`) return send(res, 403, 'cross-origin', 'text/plain');
  if (!mine) return fail(res, 404, 'no_clan');
  if (roleOf(mine, p) === 'member') return fail(res, 403, 'not_allowed');
  let next, file = null;
  if (asJson) {
    const b = await readJson(req, res);
    if (!b) return;
    const spec = cleanEmblemSpec(b.spec);
    if (!spec) return fail(res, 400, 'bad_emblem');
    next = { kind: 'design', spec };
  } else {
    let buf;
    try { buf = await readBuf(req, EMBLEM_MAX_BYTES); } catch { return send(res, 413, 'too large', 'text/plain', { Connection: 'close' }); }
    const info = sniffImage(buf);
    if (!info) return fail(res, 415, 'bad_image'); // SVG, HTML, anything that is not PNG / JPEG / WebP by its own bytes
    if (!(info.w >= 1 && info.h >= 1 && info.w <= EMBLEM_MAX_PX && info.h <= EMBLEM_MAX_PX)) return fail(res, 413, 'bad_image_size');
    const id = randomBytes(12).toString('hex');
    file = join(EMBLEM_DIR, `${id}.${IMG[info.type].ext}`);
    next = { kind: 'image', id, type: info.type, v: Date.now() };
    const wait = throttle(emblemHits, p, 0, EMBLEM_POSTS_PER_DAY, 86_400_000);
    if (wait) return tooMany(res, wait);
    try { writeAtomic(file, buf); } catch (e) { console.error(new Date().toISOString(), 'emblem write failed:', e?.message); return fail(res, 503, 'store'); }
  }
  if (asJson) { const wait = throttle(emblemHits, p, 0, EMBLEM_POSTS_PER_DAY, 86_400_000); if (wait) return tooMany(res, wait); }
  const s = structuredClone(clanDb), old = mine.emblem;
  mine.emblem = next;
  if (!commitClans(res, s)) { if (file) try { unlinkSync(file); } catch {} return; }
  dropEmblemFile(old);
  json(res, 200, { emblem: emblemView(mine) });
}

// ---------- gifts: a free daily gift to each clanmate (max 5 a day), minted by the host, claimed from the mailbox ----------
const GIFTS_FILE = join(DATA_DIR, 'gifts.json'), GIFTS_PER_DAY = 5, MAILBOX_MAX = 50;
const giftDb = (() => { const r = loadJson(GIFTS_FILE); return { mail: r.mail && typeof r.mail === 'object' ? r.mail : {}, sent: r.sent && typeof r.sent === 'object' ? r.sent : {} }; })();
const giftDay = () => Math.floor(Date.now() / 86_400_000); // UTC day: the host's clock decides
const sentToday = (p) => { const r = giftDb.sent[p]; return r && r.day === giftDay() && Array.isArray(r.to) ? r.to : []; };
const saveGifts = () => saveJson(GIFTS_FILE, giftDb);
async function handleGift(req, res, p) {
  if (req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (refuseWrite(req, res)) return;
  const b = await readJson(req, res);
  if (!b) return;
  ensureProfile(p);
  const mine = clanOf(p), t = playerByName(b.displayName);
  if (!mine) return fail(res, 403, 'no_clan');
  if (!t) return fail(res, 404, 'no_player');
  if (t === p) return fail(res, 400, 'self');
  if (clanOf(t) !== mine) return fail(res, 403, 'not_clanmate'); // clanmates only (there is no friend list yet)
  const to = sentToday(p);
  if (to.includes(t)) return fail(res, 409, 'already_gifted');
  if (to.length >= GIFTS_PER_DAY) return fail(res, 409, 'daily_limit');
  const box = giftDb.mail[t] ?? [];
  if (box.length >= MAILBOX_MAX) return fail(res, 409, 'mailbox_full');
  const kind = randomInt(4) === 0 ? 'key' : 'gold', gift = { id: randomBytes(6).toString('hex'), from: p, kind, amount: kind === 'key' ? 1 : randomInt(50, 151), at: Date.now() };
  const prevBox = giftDb.mail[t], prevSent = giftDb.sent[p];
  giftDb.mail[t] = [...box, gift]; giftDb.sent[p] = { day: giftDay(), to: [...to, t] };
  try { saveGifts(); } catch (e) { giftDb.mail[t] = prevBox; giftDb.sent[p] = prevSent; console.error(new Date().toISOString(), 'gifts write failed:', e?.message); return fail(res, 503, 'store'); }
  json(res, 201, { sentToday: to.length + 1, limit: GIFTS_PER_DAY });
}
async function handleMail(req, res, p, url) {
  ensureProfile(p);
  if (url.pathname === '/__mail' && req.method === 'GET') {
    const to = sentToday(p);
    return json(res, 200, { serverTime: Date.now(), gifts: (giftDb.mail[p] ?? []).map((g) => ({ id: g.id, from: displayOf(g.from), kind: g.kind, amount: g.amount, at: g.at })), sentToday: to.length, limit: GIFTS_PER_DAY, sentTo: to.map(displayOf) });
  }
  if (url.pathname !== '/__mail/claim' || req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (refuseWrite(req, res)) return;
  const b = await readJson(req, res);
  if (!b) return;
  const box = giftDb.mail[p] ?? [], take = typeof b.id === 'string' ? box.filter((g) => g.id === b.id) : box; // one gift by id, or all of them
  if (!take.length) return json(res, 200, { claimed: [] });
  const prev = giftDb.mail[p];
  giftDb.mail[p] = box.filter((g) => !take.includes(g));
  try { saveGifts(); } catch (e) { giftDb.mail[p] = prev; console.error(new Date().toISOString(), 'gifts write failed:', e?.message); return fail(res, 503, 'store'); }
  json(res, 200, { claimed: take.map((g) => ({ id: g.id, from: displayOf(g.from), kind: g.kind, amount: g.amount })) }); // the claim is final: the shell credits these
}

// raid.mjs may export clanPerks(clanId) -> {memberCap?, officerSlots?} (integers; memberCap replaces CLAN_MEMBERS_MAX, officerSlots caps officers).
// Read on invite / accept / promote only. No module, no export, a throw or a bad value = the defaults (30 members, no officer limit).
const CLAN_MEMBERS_CEIL = 100; // shortcut: hard ceiling so a bad perk can't grow a clan (and its chat) without bound; raise it with the clan tiers
async function perksOf(clan) {
  const out = { memberCap: CLAN_MEMBERS_MAX, officerSlots: Infinity };
  if (!existsSync(EXT_FILE.raid)) return out;
  try {
    const mod = await import(pathToFileURL(EXT_FILE.raid).href), r = typeof mod.clanPerks === 'function' ? await mod.clanPerks(clan.id) : null;
    if (Number.isInteger(r?.memberCap)) out.memberCap = Math.min(CLAN_MEMBERS_CEIL, Math.max(1, r.memberCap));
    if (Number.isInteger(r?.officerSlots)) out.officerSlots = Math.min(CLAN_MEMBERS_CEIL, Math.max(0, r.officerSlots));
  } catch (e) { console.error(new Date().toISOString(), 'raid clanPerks() failed:', e?.message); }
  return out;
}

// ---------- clans ----------
async function handleClan(req, res, p, url) {
  ensureProfile(p);
  const sub = url.pathname.slice('/__clan'.length), mine = clanOf(p);
  if (sub === '' && req.method === 'GET') return json(res, 200, { clan: mine ? clanView(mine, p) : null, invites: incomingInvites(p) });
  const img = /^\/emblem\/([0-9a-f]{24})$/.exec(sub);
  if (img && req.method === 'GET') return serveEmblem(res, img[1]);
  if (req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (sub === '/emblem') return postEmblem(req, res, p, mine);
  if (refuseWrite(req, res)) return;
  const b = await readJson(req, res);
  if (!b) return;
  const now = Date.now(), snap = () => structuredClone(clanDb);
  const perkClan = sub === '/accept' ? clanDb.list.find((x) => x.id === Number(b.clanId)) : sub === '/invite' || sub === '/promote' ? mine : null;
  const perks = perkClan ? await perksOf(perkClan) : null; // the only await below this line: the checks and the write that follow are one synchronous step
  if (sub === '') { // create
    if (mine) return fail(res, 409, 'in_clan');
    const name = cleanName(String(b.name ?? '')), tag = cleanChat(String(b.tag ?? '')).toUpperCase(), ne = nameError(name, 3, 20);
    if (ne) return fail(res, 400, `name_${ne}`);
    if (!/^[A-Z0-9]{2,4}$/.test(tag)) return fail(res, 400, 'tag');
    if (clanDb.list.some((c) => lc(c.name) === lc(name))) return fail(res, 409, 'name_taken');
    if (clanDb.list.some((c) => c.tag === tag)) return fail(res, 409, 'tag_taken');
    if (clanDb.list.length >= CLANS_MAX) return fail(res, 409, 'too_many_clans');
    const wait = throttle(clanCreates, p, 0, 3, 86_400_000);
    if (wait) return tooMany(res, wait);
    const s = snap(), c = { id: clanDb.next++, name, tag, createdAt: now, members: [{ player: p, role: 'owner', joinedAt: now }], invites: [], emblem: null };
    clanDb.list.push(c); joinedClan(p);
    return commitClans(res, s) ? json(res, 201, { clan: clanView(c, p) }) : undefined;
  }
  if (sub === '/accept' || sub === '/decline') {
    const c = clanDb.list.find((x) => x.id === Number(b.clanId)), inv = c?.invites.find((i) => i.player === p && liveInvite(i));
    if (!inv) return fail(res, 404, 'no_invite');
    const s = snap();
    if (sub === '/decline') { c.invites = c.invites.filter((i) => i !== inv); return commitClans(res, s) ? json(res, 200, { ok: true }) : undefined; }
    if (mine) return fail(res, 409, 'in_clan');
    if (c.members.length >= perks.memberCap) return fail(res, 409, 'full');
    c.members.push({ player: p, role: 'member', joinedAt: now }); joinedClan(p);
    return commitClans(res, s) ? json(res, 200, { clan: clanView(c, p) }) : undefined;
  }
  if (!mine) return fail(res, 404, 'no_clan');
  const role = roleOf(mine, p);
  if (sub === '/leave') {
    const s = snap(), id = mine.id, out = { ok: true };
    mine.members = mine.members.filter((m) => m.player !== p);
    if (!mine.members.length) { clanDb.list = clanDb.list.filter((c) => c !== mine); out.disbanded = true; } // alone: the clan ends with its last member
    else if (role === 'owner') { const next = [...mine.members].sort((a, b) => a.joinedAt - b.joinedAt)[0]; next.role = 'owner'; out.newOwner = displayOf(next.player); } // the oldest member takes over
    if (!commitClans(res, s)) return;
    if (out.disbanded) { chatC.delete(id); dropEmblemFile(mine.emblem); }
    return json(res, 200, out);
  }
  if (sub === '/invite') {
    if (role === 'member') return fail(res, 403, 'not_allowed');
    const t = playerByName(b.displayName);
    if (!t) return fail(res, 404, 'no_player');
    if (clanOf(t)) return fail(res, 409, clanOf(t) === mine ? 'already_member' : 'in_clan');
    if (mine.members.length >= perks.memberCap) return fail(res, 409, 'full');
    const open = mine.invites.filter(liveInvite);
    if (open.some((i) => i.player === t)) return fail(res, 409, 'invited');
    if (open.length >= INVITES_PENDING_MAX) return fail(res, 409, 'too_many_invites');
    const wait = throttle(inviteHits, p, 0, 30, 3600_000);
    if (wait) return tooMany(res, wait);
    const s = snap();
    mine.invites = [...open, { player: t, by: p, at: now }];
    return commitClans(res, s) ? json(res, 201, { invite: { displayName: displayOf(t), expiresAt: now + INVITE_TTL_MS } }) : undefined;
  }
  if (sub === '/kick' || sub === '/promote') {
    if (role !== 'owner') return fail(res, 403, 'not_allowed');
    const t = playerByName(b.displayName), m = mine.members.find((x) => x.player === t);
    if (!m) return fail(res, 404, 'no_member');
    if (t === p) return fail(res, 400, 'self');
    if (sub === '/promote' && m.role === 'officer') return fail(res, 409, 'already_officer');
    if (sub === '/promote' && mine.members.filter((x) => x.role === 'officer').length >= perks.officerSlots) return fail(res, 409, 'officer_slots_full');
    const s = snap();
    if (sub === '/kick') mine.members = mine.members.filter((x) => x !== m); else m.role = 'officer';
    return commitClans(res, s) ? json(res, 200, { ok: true }) : undefined;
  }
  send(res, 404, 'not found', 'text/plain');
}

// ---------- accounts: username + scrypt password hash ----------
const ACCOUNTS_FILE = join(DATA_DIR, 'accounts.json');
const HEX = /^[0-9a-f]+$/;
const accounts = new Map(Object.entries(loadJson(ACCOUNTS_FILE)).filter(([k, v]) => USER_RE.test(k) && HEX.test(v?.salt) && HEX.test(v?.hash) && Number.isFinite(v?.createdAt)));
const saveAccounts = () => writeAtomic(ACCOUNTS_FILE, JSON.stringify(Object.fromEntries(accounts)), 0o600);
const hashPw = (pw, salt) => new Promise((ok, no) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? no(e) : ok(k.toString('hex')))));
const DUMMY = { salt: randomBytes(16).toString('hex'), hash: '0'.repeat(128) }; // an unknown name still costs one hash: same timing as a wrong password
const LOCK_FAILS = 5, LOCK_MS = Number(process.env.SKYREACH_LOCK_MS ?? 60_000); // the env is a test seam
const locks = new Map(); // name -> {n failures, at last failure, until locked}
function failLogin(u) {
  const now = Date.now(), f = locks.get(u), n = f && now - f.at < 15 * 60_000 ? f.n + 1 : 1;
  if (locks.size > LOGIN_KEYS_MAX) for (const [k, v] of locks) if (now - v.at > 15 * 60_000 && v.until < now) locks.delete(k); // bounded under a name-spraying flood
  locks.set(u, n >= LOCK_FAILS ? { n: 0, at: now, until: now + LOCK_MS } : { n, at: now, until: 0 });
}
const COOKIE_OPTS = 'Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax';
async function handleAuth(req, res, kind, ip) {
  if (req.method !== 'POST') return send(res, 405, 'method not allowed', 'text/plain');
  if (kind === 'logout') { // no body needed; a cross-site page may not sign anyone out
    const o = req.headers.origin;
    if (o && o !== `https://${req.headers.host}` && o !== `http://${req.headers.host}`) return send(res, 403, 'cross-origin', 'text/plain');
    res.setHeader('Set-Cookie', ['sky_player=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax', 'sky_pass=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax']);
    return json(res, 200, { ok: true });
  }
  if (refuseWrite(req, res)) return;
  if (limited(ip)) { const old = recent(attempts.get(ip) || [])[0] ?? Date.now(); return tooManyAuth(res, 'too_many', old + 3600_000 - Date.now()); }
  // counted on arrival (parallel tries can't race past the cap); only a success removes its own stamp
  const stamp = Date.now();
  if (attempts.size > LOGIN_KEYS_MAX) for (const [k, v] of attempts) if (!recent(v).length) attempts.delete(k); // a rotating-IP flood must not grow this forever
  attempts.set(ip, [...recent(attempts.get(ip) || []), stamp]);
  globalAttempts = [...recent(globalAttempts), stamp];
  const b = await readJson(req, res, 1024);
  if (!b) return;
  if ((b.username !== undefined && typeof b.username !== 'string') || (b.password !== undefined && typeof b.password !== 'string')) return fail(res, 400, 'bad body');
  const u = (b.username ?? '').trim().toLowerCase(), pw = b.password ?? '', okU = USER_RE.test(u), okP = pw.length >= 6 && pw.length <= 128;
  const now = Date.now();
  if (kind === 'register') {
    if (!okU) return fail(res, 400, 'bad_username');
    if (!okP) return fail(res, 400, 'bad_password');
    if (accounts.has(u)) return fail(res, 409, 'taken');
    if (!profiles.has(u) && profiles.size >= PLAYERS_MAX) return fail(res, 403, 'full');
    const salt = randomBytes(16).toString('hex'), hash = await hashPw(pw, salt);
    if (accounts.has(u)) return fail(res, 409, 'taken'); // a parallel register won while this one hashed
    accounts.set(u, { salt, hash, createdAt: now, lastLogin: now });
    try { saveAccounts(); } catch (e) { accounts.delete(u); console.error(new Date().toISOString(), 'accounts write failed:', e?.message); return fail(res, 503, 'store'); }
    if (existsSync(saveFile(u))) console.log(new Date().toISOString(), `claimed legacy save ${u}`);
  } else {
    if (!okU || !okP) return fail(res, 401, 'bad_login'); // no such account can exist (the rules are public): no hash needed
    const lock = locks.get(u);
    if (lock?.until > now) return tooManyAuth(res, 'locked', lock.until - now);
    const a = accounts.get(u) ?? DUMMY;
    if (!eq(await hashPw(pw, a.salt), a.hash) || a === DUMMY) { failLogin(u); return fail(res, 401, 'bad_login'); }
    locks.delete(u);
    a.lastLogin = now;
    try { saveAccounts(); } catch (e) { console.error(new Date().toISOString(), 'accounts write failed:', e?.message); } // lastLogin is a nicety: the login still counts
  }
  attempts.set(ip, (attempts.get(ip) || []).filter((t) => t !== stamp));
  globalAttempts = globalAttempts.filter((t) => t !== stamp);
  ensureProfile(u);
  res.setHeader('Set-Cookie', `sky_player=${cookieFor(u)}; ${COOKIE_OPTS}`);
  json(res, 200, { player: u });
}
const tooManyAuth = (res, error, ms) => json(res, 429, { error, retryAfter: Math.max(1, Math.ceil(ms / 1000)) });

async function handle(req, res) {
  const ip = clientIp(req);
  const raw = req.url || '/';
  const url = new URL(raw.startsWith('/') ? raw.replace(/^\/+/, '/') : '/', 'http://x'); // '//' is a scheme-relative URL to new URL()
  const auth = /^\/__(register|login|logout)$/.exec(url.pathname);
  if (auth) return handleAuth(req, res, auth[1], ip);
  if (url.pathname === '/__time') { // no login: it reveals nothing but the clock
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
    return json(res, 200, { now: Date.now(), tz: 'UTC' });
  }
  if (url.pathname === '/__save') {
    const p = player(req);
    return p ? handleSave(req, res, p) : send(res, 401, 'login', 'text/plain', { 'Cache-Control': 'no-store' });
  }
  const extMatch = /^\/__(raid|pvp)(?:\/.*)?$/.exec(url.pathname);
  const route = { '/__chat': handleChat, '/__profile': handleProfile, '/__score': handleScore, '/__leaderboard': handleLeaderboard, '/__player': handlePlayer, '/__gift': handleGift }[url.pathname]
    ?? (/^\/__mail(?:\/claim)?$/.test(url.pathname) ? handleMail : /^\/__clan(?:\/(?:invite|accept|decline|leave|kick|promote|emblem(?:\/[0-9a-f]{24})?))?$/.test(url.pathname) ? handleClan : extMatch ? (rq, rs, pl) => handleExt(extMatch[1], rq, rs, pl) : null);
  if (route) { // the social endpoints: every one needs the same login as /__save
    const p = player(req);
    return p ? route(req, res, p, url) : send(res, 401, 'login', 'text/plain', { 'Cache-Control': 'no-store' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
  if (!PUBLIC.has(url.pathname) && !player(req)) return gate(res);

  // static file, no traversal outside ROOT
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'bad path', 'text/plain'); }
  if (p.includes('\0')) return send(res, 400, 'bad path', 'text/plain');
  if (p.endsWith('/')) p += 'index.html';
  const file = normalize(join(ROOT, p));
  if (!(file === ROOT || file.startsWith(ROOT + sep))) return send(res, 403, 'forbidden', 'text/plain');
  let target = file;
  if (!existsSync(target) || statSync(target).isDirectory()) {
    if (extname(p)) return send(res, 404, 'not found', 'text/plain', { 'Cache-Control': 'no-store' }); // a missing file is not the app
    target = join(ROOT, 'index.html'); // SPA fallback for extensionless routes only
  }
  const ext = extname(target).toLowerCase();
  const immutable = target.includes(`${sep}app${sep}`); // vite hashed bundles
  const noCache = ext === '.html' || target.endsWith('sw.js') || target.endsWith('manifest.json') || target.endsWith('version.json');
  send(res, 200, req.method === 'HEAD' ? '' : readFileSync(target), MIME[ext] || 'application/octet-stream',
    { 'Cache-Control': noCache ? 'no-cache' : immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600' });
}

const server = createServer((req, res) => {
  // One malformed request must never take the host down for both players.
  handle(req, res).catch((e) => { console.error(new Date().toISOString(), 'request failed:', e?.message); try { send(res, 400, 'bad request', 'text/plain'); } catch {} });
}).on('clientError', (_e, sock) => { try { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch {} })
  .on('error', (e) => { console.error(new Date().toISOString(), 'listen failed:', e?.message); process.exit(1); })
  .listen(PORT, HOST, function () { const a = this.address(); console.log(`skyreach host on http://${a.family === 'IPv6' ? `[${a.address}]` : a.address}:${a.port} serving ${ROOT}`); });

// Graceful stop. `docker stop` sends SIGTERM and a node PID 1 ignores it unless handled. Stop accepting, let in-flight requests finish (every state
// write here is synchronous or inside a request), flush pvp.mjs's batched state (its `flush()` export), exit 0. SHUTDOWN_MS caps the wait for a stuck connection.
const SHUTDOWN_MS = Number(process.env.SKYREACH_SHUTDOWN_MS ?? 8000);
let stopping = false;
async function flushExt() {
  for (const f of Object.values(EXT_FILE)) {
    try { if (existsSync(f)) await (await import(pathToFileURL(f).href)).flush?.(); }
    catch (e) { console.error(new Date().toISOString(), 'flush failed:', e?.message); }
  }
}
async function shutdown(why) {
  if (stopping) return;
  stopping = true;
  console.log(new Date().toISOString(), `${why}: stopping`);
  setTimeout(async () => { console.error(new Date().toISOString(), 'shutdown timed out'); await flushExt(); process.exit(1); }, SHUTDOWN_MS).unref();
  const closed = new Promise((r) => server.close(r)), idle = setInterval(() => server.closeIdleConnections(), 100); // keep-alive sockets go as their request ends
  await closed;
  clearInterval(idle);
  await flushExt();
  process.exit(0);
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => shutdown(sig));
process.on('message', (m) => { if (m === 'shutdown') shutdown('message'); }); // test seam: a Windows parent cannot deliver SIGTERM (only exists with an IPC channel)
