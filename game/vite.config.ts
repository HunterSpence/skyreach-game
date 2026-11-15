import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// `/assets/` belongs to the asset pipeline (slice D), so Vite's own bundle goes to `/app/`.
// Stamps the service worker's cache name with a hash of the built index.html (it names every hashed bundle file).
function stampServiceWorker(): Plugin {
  let out = '';
  return {
    name: 'skyreach-stamp-sw',
    apply: 'build',
    configResolved(c) { out = resolve(c.root, c.build.outDir); },
    closeBundle() {
      const sw = resolve(out, 'sw.js');
      const html = resolve(out, 'index.html');
      if (!existsSync(sw) || !existsSync(html)) return;
      const id = createHash('sha1').update(readFileSync(html)).digest('hex').slice(0, 10);
      writeFileSync(sw, readFileSync(sw, 'utf8').replaceAll('__BUILD_ID__', id));
    },
  };
}

// The title screen's build label (src/app/build-info.ts): package.json version, short sha (CI sets SKYREACH_BUILD_SHA), build date.
function buildInfo() {
  let sha = process.env.SKYREACH_BUILD_SHA || '';
  if (!sha) {
    try { sha = execSync('git rev-parse --short HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git checkout */ }
  }
  const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string;
  return { version, sha: sha || 'dev', date: new Date().toISOString().slice(0, 10) };
}

// Order 126: dist/version.json = the build's sha + date; a running tab polls it to learn a newer build is live (src/app/update.ts).
function writeVersion(b: { sha: string; date: string }): Plugin {
  let out = '';
  return {
    name: 'skyreach-version',
    apply: 'build',
    configResolved(c) { out = resolve(c.root, c.build.outDir); },
    closeBundle() { writeFileSync(resolve(out, 'version.json'), JSON.stringify({ sha: b.sha, date: b.date })); },
  };
}

const BUILD = buildInfo();
export default defineConfig({
  define: { __SKY_BUILD__: JSON.stringify(BUILD) },
  build: { assetsDir: 'app' },
  // INT-CORE: the dev server may read ../tools/serve/curve.mjs (the HP curve shared by the core and the host).
  server: { fs: { allow: ['..'] } },
  plugins: [stampServiceWorker(), writeVersion(BUILD)],
});
