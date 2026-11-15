/**
 * G8 assets, the browser-side half: coverage of the required ids, loading, and the fallback paths (@g8).
 * Licenses, size budget and ffprobe belong to tools/assets/check.mjs (slice D). The service worker is blocked here: page.route cannot
 * see requests a worker makes, and these specs must control what the manifest and the sprite files answer.
 *
 * G8.1 fails while slice D has shipped no manifest entries (the seed manifest is empty): that is the truth, not a flaky check.
 * G8.2/G8.3 do not depend on art existing: with an empty manifest the file loop is empty and the fallback specs bring their own manifest.
 */
import { ASSET_BASE, ASSET_MANIFEST, BAND_KEYS, EMPTY_MANIFEST, GUARDIAN_COUNT, type AssetManifest } from '../../src/core/assets';
import { ABILITY_IDS, BOON_IDS, SUMMIT_IDS } from '../../src/core/api';
import { CREW_TO_ALLY } from '../../src/core/allies-data';
import { expect, gotoGame, S, tapBattle, tapUntil, test, TID } from './fixture';

test.use({ serviceWorkers: 'block' });

const pad = (n: number) => String(n).padStart(2, '0');
/** The plan's §8 table, built from the frozen id types. */
const REQUIRED = {
  sprites: [
    // v0.3: CREW_IDS became the 12 roster allies, drawn from their ally-<id> art, the crew art they alias, or a painted fallback
    // (battle-v03 'never a blank'); the §8 table's crew art is the five originals' crew1..crew5
    'climber', ...Object.keys(CREW_TO_ALLY),
    ...BAND_KEYS.flatMap((b) => [`sentinel-${b}-1`, `sentinel-${b}-2`]),
    ...Array.from({ length: GUARDIAN_COUNT }, (_, i) => `guardian-${pad(i + 1)}`),
  ],
  backgrounds: [...BAND_KEYS],
  icons: [
    'app', 'gold', 'sparks', 'embers',
    ...ABILITY_IDS.map((a) => `ability-${a}`), ...BOON_IDS.map((b) => `boon-${b}`), ...SUMMIT_IDS.map((s) => `summit-${s}`),
  ],
  music: [...BAND_KEYS.map((b) => `music-${b}`), 'music-guardian', 'music-title'],
} as const;

const MIME: Record<string, string> = { webp: 'image/webp', png: 'image/png', m4a: 'audio/mp4' };

async function liveManifest(page: import('@playwright/test').Page): Promise<AssetManifest> {
  const r = await page.request.get(ASSET_MANIFEST);
  expect(r.status(), 'manifest.json is served').toBe(200);
  return (await r.json()) as AssetManifest;
}

test('G8.1 the manifest covers every required id @g8', async ({ page }) => {
  const mf = await liveManifest(page);
  const missing = (Object.keys(REQUIRED) as (keyof typeof REQUIRED)[]).flatMap((k) =>
    REQUIRED[k].filter((id) => !(id in (mf[k] as object))).map((id) => `${k}/${id}`));
  expect(missing, `${missing.length} required ids missing from the manifest`).toEqual([]);
});

test('G8.2 every manifest file fetches 200, non-empty, with the right type; no asset fails in the app @g8', async ({ page }) => {
  const mf = await liveManifest(page);
  const files = [
    ...Object.values(mf.sprites).map((s) => s.file),
    ...Object.values(mf.backgrounds).flatMap((b) => b.layers.map((l) => l.file)),
    ...Object.values(mf.icons).map((i) => i.file),
    ...Object.values(mf.music).map((m) => m.file),
  ];
  test.info().annotations.push({ type: 'files checked', description: String(files.length) });
  for (const f of files) {
    const r = await page.request.get(ASSET_BASE + f);
    expect(r.status(), f).toBe(200);
    expect((await r.body()).length, `${f} is non-empty`).toBeGreaterThan(0);
    const ext = f.split('.').pop()!;
    expect(MIME[ext], `${f}: a known extension`).toBeDefined();
    expect(r.headers()['content-type'], `${f}: content-type`).toContain(MIME[ext]);
  }

  await gotoGame(page);
  for (let band = 0; band < BAND_KEYS.length; band++) {
    await S.setFloor(page, Math.max(1, band * 10));
    await expect.poll(async () => (await S.view(page)).bandIndex).toBe(band);
    const sentinel = `sentinel-${BAND_KEYS[band]}-1` as const;
    if (mf.sprites[sentinel]) await expect.poll(async () => (await S.assets(page)).loaded, { timeout: 20_000, message: `${sentinel} loads` }).toContain(sentinel);
    expect((await S.assets(page)).failed, `no failed asset after band ${band}`).toEqual([]);
  }
});

test('G8.3 an empty manifest still boots, renders and plays @g8', async ({ page }) => {
  await page.route(/\/assets\/manifest\.json(\?.*)?$/, (r) => r.fulfill({ json: EMPTY_MANIFEST }));
  await gotoGame(page);
  await expect(page.getByTestId(TID.battle)).toBeVisible();
  await expect.poll(() => S.renderer(page)).toBe('webgl');
  const before = await S.state(page);
  await tapBattle(page);
  expect((await S.state(page)).stats.taps).toBe(before.stats.taps + 1);
  expect(await S.assets(page)).toEqual({ loaded: [], failed: [] });
});

test('G8.3 one sprite answering 404 is listed in failed, raises no page error, and taps still kill @g8', async ({ page, allow }) => {
  const id = 'sentinel-meadow-1';
  const manifest: AssetManifest = {
    ...EMPTY_MANIFEST,
    sprites: { [id]: { file: `${id}.webp`, w: 288, h: 288, anchor: [0.5, 0.5], scale: 0.5, flash: '#ffffff' } },
  };
  allow.push({ url: new RegExp(`${id}\\.webp`), text: /404|failed to load/i }); // the one deliberate error: that resource's load message
  await page.route(/\/assets\/manifest\.json(\?.*)?$/, (r) => r.fulfill({ json: manifest }));
  await page.route(new RegExp(`/assets/${id}\\.webp`), (r) => r.fulfill({ status: 404, body: '' }));
  await gotoGame(page);
  await expect.poll(async () => (await S.assets(page)).failed, { timeout: 20_000 }).toContain(id);
  await tapUntil(page, (s) => s.stats.kills > 0);
});
