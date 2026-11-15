/** DOM art: an element shows the manifest image once it loads, else its CSS shape (data-ico) stays. */
import { ASSET_BASE } from '../core/assets';
import type { AssetManifest, IconAsset, IconId, SpriteAsset, SpriteId } from '../core/assets';

const loaded = new Set<string>();
const failed = new Set<string>();
let manifest: AssetManifest | null = null;
const waiting: [HTMLElement, string][] = [];

function apply(el: HTMLElement, id: string): void {
  const sprite = (manifest?.sprites as Record<string, SpriteAsset | undefined>)[id];
  const art: SpriteAsset | IconAsset | undefined = sprite ?? (manifest?.icons as Record<string, IconAsset | undefined>)[id];
  if (!art) return; // not in the manifest: never attempted, so in neither list
  const url = `${ASSET_BASE}${art.file}`;
  const token = el.dataset.artFor;
  void reachable(url).then((ok) => ok && load(el, id, url, sprite, token));
}

/** Offline, only art the service worker already holds is attempted (an uncached image would log a network error). */
async function reachable(url: string): Promise<boolean> {
  if (navigator.onLine || typeof caches === 'undefined') return true;
  return (await caches.match(url)) !== undefined;
}

function load(el: HTMLElement, id: string, url: string, sprite: SpriteAsset | undefined, token?: string): void {
  const img = new Image();
  img.onload = () => {
    loaded.add(id);
    failed.delete(id);
    if (token !== undefined && el.dataset.artFor !== token) return; // a newer artFirst() call owns this element
    el.style.backgroundImage = `url("${url}")`;
    // A sprite strip: show frame 0 only.
    if (sprite?.frames && sprite.frames.count > 1) {
      el.style.backgroundSize = `${sprite.frames.count * 100}% 100%`;
      el.style.backgroundPosition = '0 0';
    }
    el.classList.add('has-art');
  };
  img.onerror = () => { if (!loaded.has(id)) failed.add(id); };
  img.src = url;
}

/** Ask for the manifest art of `id` on `el` (a sprite id for portraits, an icon id for glyphs). */
export function art(el: HTMLElement, id: IconId | SpriteId): void {
  if (manifest) apply(el, id);
  else waiting.push([el, id]);
}

/** The first of `ids` the manifest has (e.g. a class's Climber, else the plain Climber); a later call replaces it. */
export function artFirst(el: HTMLElement, ids: readonly (IconId | SpriteId)[]): void {
  const token = String(++artSeq);
  el.dataset.artFor = token;
  const go = (): void => {
    if (el.dataset.artFor !== token) return;
    const id = ids.find((i) => (manifest?.sprites as Record<string, unknown>)[i] || (manifest?.icons as Record<string, unknown>)[i]);
    if (id) apply(el, id);
  };
  if (manifest) go(); else firstWaiting.push(go);
}
let artSeq = 0;
const firstWaiting: (() => void)[] = [];

export function setManifest(m: AssetManifest): void {
  manifest = m;
  for (const [el, id] of waiting.splice(0)) apply(el, id);
  for (const go of firstWaiting.splice(0)) go();
}

export const domAssets = (): { loaded: string[]; failed: string[] } => ({ loaded: [...loaded], failed: [...failed] });
