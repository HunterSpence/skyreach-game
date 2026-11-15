/** The asset manifest: network-first with a 2 s timeout, falling back to the empty manifest (never an error). */
import { ASSET_MANIFEST, EMPTY_MANIFEST } from '../core/assets';
import type { AssetManifest } from '../core/assets';

const TIMEOUT_MS = 2000;

const isManifest = (m: unknown): m is AssetManifest => {
  const x = m as Partial<AssetManifest> | null;
  return !!x && x.v === 1 && typeof x.sprites === 'object' && typeof x.backgrounds === 'object' && typeof x.icons === 'object' && typeof x.music === 'object';
};

export function fetchManifest(): Promise<AssetManifest> {
  const timeout = new Promise<AssetManifest>((ok) => setTimeout(() => ok(EMPTY_MANIFEST), TIMEOUT_MS));
  const load = fetch(ASSET_MANIFEST, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : EMPTY_MANIFEST))
    .then((m) => (isManifest(m) ? m : EMPTY_MANIFEST))
    .catch(() => EMPTY_MANIFEST);
  return Promise.race([load, timeout]);
}
