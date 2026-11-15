/** Browser-platform glue: URL params, safe areas, standalone detection, silent-mode pref, error log, frame meter. */
import { BUILD } from './build-info';
import { CLASS_IDS, CLASS_TEST_PARAMS, DEV_PARAMS, DEV_SPEED_MAX, RENDER_SCALE_PARAM, TEST_PARAMS } from '../core/api';
import type { ClassId } from '../core/api';

const q = new URLSearchParams(location.search);
export const testMode = q.get(TEST_PARAMS.test) === '1';
export const bootPaused = testMode && q.get(TEST_PARAMS.paused) === '1';
export const perfOverlay = q.get(TEST_PARAMS.perf) === '1';
/** G4c test-mode note: under ?test=1 the class picker is skipped unless &picker=1; &class=<id> picks that class. */
export const pickerParam = q.get(CLASS_TEST_PARAMS.picker) === '1';
const cls = q.get(CLASS_TEST_PARAMS.class);
export const classParam: ClassId | null = CLASS_IDS.includes(cls as ClassId) ? (cls as ClassId) : null;
export const rendererParam: 'auto' | 'canvas' = q.get(TEST_PARAMS.renderer) === 'canvas' ? 'canvas' : 'auto';
const rscale = Number(q.get(RENDER_SCALE_PARAM));
/** `&rscale=<1..2>` pins the backing scale (see api.ts RENDER_SCALE_PARAM); otherwise it adapts up to 2. */
export const pinnedScale: number | null = rscale >= 1 && rscale <= 2 ? rscale : null;
export const DPR_CAP = pinnedScale ?? 2;
export const bootedAt = performance.now();

// ---------- Dev / test params (api.ts DEV_PARAMS): work on the real phone build, never on the real save ----------
/** The Menu's 7-tap switch persists here; the URL params below work without it. */
export const DEV_FLAG_KEY = 'skyreach.devflag';
const numParam = (k: string): number | null => {
  const raw = q.get(k);
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
};
export const devSpeedParam = numParam(DEV_PARAMS.speed);
export const devFloorParam = numParam(DEV_PARAMS.floor);
export const devGoldParam = numParam(DEV_PARAMS.gold);
export const devEmbersParam = numParam(DEV_PARAMS.embers);
const devFlag = ((): boolean => { try { return localStorage.getItem(DEV_FLAG_KEY) === '1'; } catch { return false; } })();
/** Dev mode: its own save slot (save.ts), the DEV button, and the boot-time grants. Any of speed/floor/gold/embers implies it. */
export const devMode = q.get(DEV_PARAMS.dev) === '1' || devFlag || [devSpeedParam, devFloorParam, devGoldParam, devEmbersParam].some((v) => v !== null);
export const clampSpeed = (n: number): number => (Number.isFinite(n) ? Math.min(DEV_SPEED_MAX, Math.max(1, n)) : 1);
/** Cloud save requests: never in dev mode; under ?test=1 only with &cloud=1 (specs route /__save themselves). */
export const cloudAllowed = !devMode && (!testMode || q.get('cloud') === '1');
/** Dev mode keeps its own save keys: the real progress is never read or written. */
export const SAVE_NS = devMode ? 'skyreach.dev.' : 'skyreach.';
/** The Chat and Ranks tabs talk to the host: on with the cloud save, or forced with &chat=1 (vite preview, specs). */
export const chatAllowed = cloudAllowed || q.get('chat') === '1';
/** Sky Duels / Sky Siege talk to /__pvp and /__raid: on with the cloud save, or forced with &pvp=1 / &raid=1 (specs mock the routes;
 *  &chat=1 alone must not start their polling against a preview server that has no such routes). */
export const pvpAllowed = testMode ? q.get('pvp') === '1' : cloudAllowed;
export const raidAllowed = testMode ? q.get('raid') === '1' : cloudAllowed;
/** GET /__time (the Skyclock, live-ops resets): with the cloud save; under ?test=1 only with &clock=1 (specs mock it). */
export const clockAllowed = testMode ? q.get('clock') === '1' : cloudAllowed;
export const BUILD_LABEL = `Skyreach ${BUILD.label}`; // version + channel + sha + date (build-info; was a fixed 'Skyreach v0.1')

/** `?safe=T,B` overrides the safe-area insets in CSS px (the Playwright WebKit build reports none). */
export function applySafeAreas(): void {
  const m = /^(\d{1,3}),(\d{1,3})$/.exec(q.get(TEST_PARAMS.safe) ?? '');
  if (!m) return;
  document.documentElement.style.setProperty('--safe-top', `${m[1]}px`);
  document.documentElement.style.setProperty('--safe-bottom', `${m[2]}px`);
}

/**
 * The tab bar must reach the physical bottom edge. iOS 26 can leave a strip under a viewport-sized layout: a Home Screen app
 * shows a blank strip the height of the home-indicator inset (WebKit 158055568), and a Safari tab stops fixed content above
 * its floating toolbar. The root background is the bar's colour (style.css), so the strip reads as the bar; this measures the
 * strip and publishes it as --gap-bottom, which the bar subtracts from its own home-indicator padding (never lifted twice).
 */
export function fitBottom(app: HTMLElement): void {
  const run = (): void => {
    const g = screenGap(app);
    const v = `${g}px`;
    if (document.documentElement.style.getPropertyValue('--gap-bottom') !== v) document.documentElement.style.setProperty('--gap-bottom', v);
  };
  run();
  addEventListener('resize', run);
  visualViewport?.addEventListener('resize', run);
  addEventListener('pageshow', run);
  addEventListener('orientationchange', () => setTimeout(run, 300));
}
/** CSS px between the app's bottom edge and the bottom of the screen (standalone) or of the window (a browser tab). */
function screenGap(app: HTMLElement): number {
  const bottom = app.getBoundingClientRect().bottom;
  const portrait = innerHeight >= innerWidth;
  const phys = isStandalone() ? (portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height)) : innerHeight;
  const gap = Math.round(phys - bottom);
  return gap > 0 && gap < 120 ? gap : 0; // a desktop window or a zoomed screen is not a strip
}
/** One line for the debug report: what the phone says about its viewport (the tab-bar fit is checked from this). */
export function viewportReport(app: HTMLElement | null): string {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const safe = `${cs.paddingTop}/${cs.paddingBottom}`;
  probe.remove();
  const r = app?.getBoundingClientRect();
  const body = document.body.getBoundingClientRect();
  return `screen ${screen.width}x${screen.height} · inner ${innerWidth}x${innerHeight} · visual ${Math.round(visualViewport?.height ?? 0)} · body ${Math.round(body.top)}..${Math.round(body.bottom)} · app ${Math.round(r?.top ?? 0)}..${Math.round(r?.bottom ?? 0)} · safe ${safe} · gap ${app ? screenGap(app) : 0}`;
}

export const isStandalone = (): boolean =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches;

// ---------- B2's own prefs (never part of GameState) ----------
const PREFS_KEY = 'skyreach.ui';
interface Prefs { silent: boolean; welcomedHome: boolean }
function readPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return { silent: p.silent === true, welcomedHome: p.welcomedHome === true };
  } catch { return { silent: false, welcomedHome: false }; }
}
export const prefs = {
  get: readPrefs,
  set(patch: Partial<Prefs>): void {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...patch })); } catch { /* quota: the pref just resets */ }
  },
};

/** "Play sound in silent mode": off respects the iPhone silent switch. The API is feature-detected. */
export function applySilentMode(on: boolean): void {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (s) s.type = on ? 'playback' : 'auto';
}

// ---------- Error log (last 20) ----------
const ERR_MAX = 20;
const errs: string[] = [];
export function noteError(msg: string): void {
  if (errs.length && errs[errs.length - 1].slice(9) === msg) return; // a repeating fault must not push the rest out of the 20
  errs.push(`${new Date().toTimeString().slice(0, 8)} ${msg}`);
  if (errs.length > ERR_MAX) errs.shift();
}
export const errorLog = (): readonly string[] => errs;
export function listenForErrors(): void {
  addEventListener('error', (e) => noteError(`${e.message || 'error'} (${(e.filename ?? '').split('/').pop()}:${e.lineno})`));
  addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    noteError(`unhandled rejection: ${r instanceof Error ? r.message : String(r)}`);
  });
}

// ---------- Frame meter: p50/p95/p99 over the last 300 frames ----------
const N = 300;
const frames = new Float32Array(N);
const updates = new Float32Array(N);
let nFrames = 0;
let nUpdates = 0;
export function pushFrame(ms: number): void {
  if (ms > 500) return; // a resume gap is not a slow frame
  frames[nFrames++ % N] = ms;
}
export function pushUpdate(ms: number): void { updates[nUpdates++ % N] = ms; }
const pct = (a: Float32Array, n: number, p: number): number => {
  const k = Math.min(n, N);
  if (!k) return 0;
  const s = Array.from(a.subarray(0, k)).sort((x, y) => x - y);
  return s[Math.min(k - 1, Math.floor(p * k))];
};
export function frameStats(): { p50: number; p95: number; p99: number; update: number; n: number } {
  const k = Math.min(nUpdates, N);
  let sum = 0;
  for (let i = 0; i < k; i++) sum += updates[i];
  return { p50: pct(frames, nFrames, 0.5), p95: pct(frames, nFrames, 0.95), p99: pct(frames, nFrames, 0.99), update: k ? sum / k : 0, n: Math.min(nFrames, N) };
}
