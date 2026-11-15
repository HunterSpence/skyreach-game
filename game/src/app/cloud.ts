/** A. The host's per-player cloud save (contract: tools/serve/serve.mjs header). Anything but a 200 JSON naming a player is
 *  "cloud off" (vite dev/preview 404, no network, logged out), silently: no thrown errors, nothing in the error log. */
export interface CloudSave { code: string; playSeconds: number; savedAt: number }
export interface CloudInfo { player: string; save: CloudSave | null }
export type PutResult = { t: 'ok' } | { t: 'newer' } | { t: 'off'; status: number } | { t: 'retry' };

const URL_ = '/__save';

export async function cloudGet(): Promise<CloudInfo | null> {
  try {
    const r = await fetch(URL_, { cache: 'no-store', credentials: 'same-origin' });
    if (r.status !== 200) return null;
    const j = (await r.json()) as { player?: unknown; save?: Partial<CloudSave> | null };
    if (typeof j?.player !== 'string') return null;
    const s = j.save;
    const ok = !!s && typeof s.code === 'string' && Number.isFinite(s.playSeconds);
    return { player: j.player, save: ok ? { code: s.code!, playSeconds: s.playSeconds!, savedAt: Number(s.savedAt) || 0 } : null };
  } catch { return null; }
}

/** 409 = the cloud holds more progress (ask the player); 401 = logged out and any other 4xx = the host refuses this write (cloud
 *  off, the app says so); 429, 5xx, no network = try next time. */
export async function cloudPut(code: string, playSeconds: number, force: boolean, keepalive: boolean): Promise<PutResult> {
  try {
    const r = await fetch(URL_, {
      method: 'PUT', keepalive, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(force ? { code, playSeconds, force: true } : { code, playSeconds }),
    });
    if (r.status === 200) return { t: 'ok' };
    if (r.status === 409) return { t: 'newer' };
    return r.status >= 400 && r.status < 500 && r.status !== 429 ? { t: 'off', status: r.status } : { t: 'retry' };
  } catch { return { t: 'retry' }; }
}
