// Skyreach service worker. Precaches the shell, network-first for the page and the asset manifest, cache-first for the rest.
const CACHE = 'skyreach-__BUILD_ID__';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-180.png', '/icons/icon-192.png', '/icons/icon-512.png'];
const NAV_TIMEOUT_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL);
    // The hashed bundle files are named in index.html; cache exactly those.
    const html = await (await c.match('/')).text();
    const bundle = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]).filter((u) => !SHELL.includes(u));
    await c.addAll(bundle);
    // Every file the art manifest names, so a Home Screen app plays offline with its art (2026-11-13: offline boots asked the
    // network for art that was never cached). One failed file is skipped; it never fails the install.
    try {
      const res = await fetch('/assets/manifest.json', { cache: 'no-store' });
      if (res.ok && !res.headers.has('x-skyreach-gate')) {
        const m = await res.clone().json();
        await c.put('/assets/manifest.json', res);
        const files = [
          ...Object.values(m.sprites || {}).map((x) => x.file),
          ...Object.values(m.backgrounds || {}).flatMap((b) => (b.layers || []).map((l) => l.file)),
          ...Object.values(m.icons || {}).map((x) => x.file),
          ...Object.values(m.music || {}).map((x) => x.file), // `music` = the default soundtrack style only; `musicStyles` is never precached
        ].filter((f) => typeof f === 'string' && /^[\w./-]+$/.test(f)).map((f) => `/assets/${f}`);
        await Promise.allSettled(files.map((u) => c.add(u)));
      }
    } catch { /* no manifest: the shell still installs; art loads online as before */ }
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('skyreach-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// The player picked a soundtrack style (audio.ts postMessage): keep its tracks for offline play. Other styles are cached only if played.
self.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.type !== 'cache-music' || !Array.isArray(d.urls)) return;
  const urls = d.urls.filter((u) => typeof u === 'string' && /^\/assets\/music\/[a-z]+\/music-[a-z]+\.m4a$/.test(u)).slice(0, 8);
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.allSettled(urls.map(async (u) => { if (!(await c.match(u))) await c.add(u); })); // a failed fetch just stays uncached
  })());
});

// Offline with nothing cached: an empty manifest is a valid answer (the app renders without art), a failed fetch is a console error.
const EMPTY_MANIFEST = '{"v":1,"sprites":{},"backgrounds":{},"icons":{},"music":{}}';

async function networkFirst(req, key) {
  const c = await caches.open(CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, no) => setTimeout(() => no(new Error('slow')), NAV_TIMEOUT_MS)),
    ]);
    if (res.status >= 500) throw res; // a proxy's "Bad Gateway" mid-deploy is an outage, not the page: fall back like offline
    if (res.ok && !res.headers.has('x-skyreach-gate')) c.put(key, res.clone()); // never cache the host's passcode page
    return res;
  } catch (err) {
    const hit = await c.match(key);
    if (hit) return hit;
    if (key !== '/') return new Response(EMPTY_MANIFEST, { headers: { 'content-type': 'application/json' } });
    if (err instanceof Response) return err; // nothing cached yet: the host's own error page beats a browser error
    throw err;
  }
}

async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  let res;
  try { res = await fetch(req); } catch { return new Response('', { status: 503, statusText: 'offline' }); } // a plain failed load, not a page error
  if (res.status === 200 && res.type === 'basic' && !res.headers.has('x-skyreach-gate')) c.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return; // media range requests go straight to the network
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/__') || url.pathname === '/version.json') return; // host endpoints and the live build id are always live
  if (req.mode === 'navigate') e.respondWith(networkFirst(req, '/')); // every ?query variant is the same page
  else if (url.pathname === '/assets/manifest.json') e.respondWith(networkFirst(req, req));
  else e.respondWith(cacheFirst(req));
});
