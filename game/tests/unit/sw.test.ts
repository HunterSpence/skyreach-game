// public/sw.js navigation fallback: a 5xx from the host (Hunter saw "Bad Gateway" mid-deploy) serves the cached shell, never caches the 5xx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadSw(fetchImpl: () => Promise<Response>) {
  const store = new Map<string, Response>();
  const cache = {
    match: async (k: unknown) => store.get(String(k))?.clone(),
    put: async (k: unknown, r: Response) => { store.set(String(k), r); },
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = { addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f; }, location: { origin: 'https://x.test' } };
  vm.runInNewContext(readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8'), {
    self, caches: { open: async () => cache }, fetch: fetchImpl, Response, URL, Promise, setTimeout, Error,
  });
  const navigate = async () => {
    let out: Promise<Response> | undefined;
    handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://x.test/?floor=3', headers: new Headers() }, respondWith: (p: Promise<Response>) => { out = p; } });
    return out!;
  };
  return { store, navigate };
}

test('a 502 during a deploy serves the cached app shell and is never cached', async () => {
  let next = new Response('<html>shell</html>', { status: 200 });
  const sw = loadSw(async () => next);
  assert.equal(await (await sw.navigate()).text(), '<html>shell</html>');
  next = new Response('Bad Gateway', { status: 502 });
  const res = await sw.navigate();
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '<html>shell</html>');
  assert.equal(await sw.store.get('/')!.clone().text(), '<html>shell</html>', 'the 502 did not replace the cached shell');
});

test('a 5xx with nothing cached passes the host error page through (no browser error)', async () => {
  const sw = loadSw(async () => new Response('Bad Gateway', { status: 502 }));
  const res = await sw.navigate();
  assert.equal(res.status, 502);
  assert.equal(sw.store.size, 0);
});
