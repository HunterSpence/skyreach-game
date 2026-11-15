/**
 * Build identity shown on the title screen: version (package.json), short git sha and build date. vite.config.ts `define`s
 * __SKY_BUILD__; in dev-less contexts (tsx unit tests, a bare import) there is no define and BUILD falls back to a safe object.
 */
export interface BuildInfo { version: string; channel: 'alpha'; sha: string; date: string; label: string }

/** Injected by vite.config.ts `define` (build and dev server); absent under tsx / node:test, so BUILD checks typeof. (Not a sibling build-info.d.ts: TS ignores a .d.ts that shares a .ts file's name.) */
declare const __SKY_BUILD__: { version: string; sha: string; date: string };

const FALLBACK_VERSION = '0.2.0'; // keep equal to package.json "version" (the define wins whenever vite runs)

/** Pure and total: never throws, whatever it is given. */
export function makeBuild(raw?: { version?: unknown; sha?: unknown; date?: unknown } | null): BuildInfo {
  const s = (v: unknown, d: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : d);
  const version = s(raw?.version, FALLBACK_VERSION);
  const sha = s(raw?.sha, 'dev');
  const date = s(raw?.date, new Date().toISOString().slice(0, 10));
  return { version, channel: 'alpha', sha, date, label: `v${version} \u00b7 Alpha \u00b7 build ${sha} \u00b7 ${date}` };
}

export const BUILD: BuildInfo = makeBuild(typeof __SKY_BUILD__ === 'undefined' ? null : __SKY_BUILD__);
