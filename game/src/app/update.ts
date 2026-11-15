/**
 * Order 126 (Hunter 11-14: "for people currently playing how do they get the changes?"). An open tab or Home Screen app asks
 * /version.json (vite.config.ts writes it at build: the same sha as build-info) every 3 min and on focus. A newer sha shows the
 * update banner once; the page then reloads (the app saves first) when the player taps it, at the next floor-clear break, or when
 * it comes back after 5+ min hidden.
 */
export const UPDATE_POLL_MS = 180_000;
export const UPDATE_AWAY_MS = 300_000;

export interface UpdateDeps {
  /** The running build's sha (BUILD.sha); 'dev' never updates. */
  sha: string;
  /** The live build's sha, or null (offline, 404, not JSON). */
  fetchSha(): Promise<string | null>;
  /** Show the banner (called once). */
  show(): void;
  /** A floor-clear break is up and nothing modal is open: a safe moment to reload. */
  atBreak(): boolean;
  /** Save (flush), then reload the page. */
  reload(): void;
  now(): number;
}

export function createUpdater(d: UpdateDeps) {
  let ready = false;
  let hiddenAt = 0;
  async function check(): Promise<boolean> {
    if (ready || d.sha === 'dev') return ready;
    const sha = await d.fetchSha().catch(() => null);
    if (!ready && sha && sha !== d.sha) { ready = true; d.show(); }
    return ready;
  }
  return {
    check,
    ready: () => ready,
    /** Often (a few times a second) once ready: reload at a floor-clear break. */
    tick(): void { if (ready && d.atBreak()) d.reload(); },
    hidden(): void { hiddenAt = d.now(); },
    async visible(): Promise<void> {
      const away = hiddenAt > 0 && d.now() - hiddenAt >= UPDATE_AWAY_MS;
      hiddenAt = 0;
      if ((await check()) && away) d.reload();
    },
  };
}

/** GET /version.json past every cache (the service worker passes it through too). */
export async function fetchLiveSha(): Promise<string | null> {
  try {
    const r = await fetch('/version.json', { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) return null;
    const j = (await r.json()) as { sha?: unknown };
    return typeof j?.sha === 'string' && j.sha ? j.sha : null;
  } catch { return null; }
}
