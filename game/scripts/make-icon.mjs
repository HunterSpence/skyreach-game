// Renders Skyreach's original vector mark to public/icons/icon-{180,192,512}.png with Playwright (WebKit).
// Run: npm run icon. A real `icons.app` from the asset pipeline can replace the SVG later; the sizes stay the same.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit } from '@playwright/test';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../public/icons');
mkdirSync(out, { recursive: true });

// Full-bleed square (iOS rounds the corners itself): a dusk sky, a low sun, a slim spire piercing the clouds, a glowing crystal.
const stars = [[120, 150, 5], [300, 90, 4], [820, 130, 6], [930, 300, 4], [180, 380, 3], [700, 60, 3], [860, 470, 3], [90, 520, 4]]
  .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".8"/>`).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070d26"/><stop offset=".42" stop-color="#2b2670"/><stop offset=".76" stop-color="#e8627a"/><stop offset="1" stop-color="#ffc47a"/></linearGradient>
  <radialGradient id="sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3c4"/><stop offset=".5" stop-color="#ffc065"/><stop offset="1" stop-color="#ff8a5c" stop-opacity="0"/></radialGradient>
  <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#d9fbff" stop-opacity=".95"/><stop offset=".3" stop-color="#5ee0ff" stop-opacity=".5"/><stop offset="1" stop-color="#5ee0ff" stop-opacity="0"/></radialGradient>
  <linearGradient id="tower" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0a1130"/><stop offset=".6" stop-color="#1c2a68"/><stop offset="1" stop-color="#4960c0"/></linearGradient>
  <linearGradient id="gem" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#86ecff"/><stop offset="1" stop-color="#2aa6e0"/></linearGradient>
  <filter id="soft"><feGaussianBlur stdDeviation="14"/></filter>
</defs>
<rect width="1024" height="1024" fill="url(#sky)"/>
${stars}
<circle cx="512" cy="800" r="300" fill="url(#sun)"/>
<ellipse cx="250" cy="800" rx="260" ry="46" fill="#ffd9c4" opacity=".55" filter="url(#soft)"/>
<ellipse cx="800" cy="760" rx="240" ry="40" fill="#ffd9c4" opacity=".5" filter="url(#soft)"/>
<polygon points="440,1024 492,360 512,300 532,360 584,1024" fill="url(#tower)"/>
<polygon points="512,300 532,360 584,1024 540,1024 520,420" fill="#8fa4ff" opacity=".28"/>
<circle cx="512" cy="215" r="250" fill="url(#glow)"/>
<polygon points="512,90 584,215 512,340 440,215" fill="url(#gem)"/>
<polygon points="512,90 584,215 512,215" fill="#fff" opacity=".6"/>
<polygon points="512,215 584,215 512,340" fill="#2aa6e0" opacity=".55"/>
<ellipse cx="190" cy="930" rx="330" ry="110" fill="#fff" opacity=".93" filter="url(#soft)"/>
<ellipse cx="560" cy="990" rx="420" ry="120" fill="#fff" opacity=".96" filter="url(#soft)"/>
<ellipse cx="900" cy="920" rx="300" ry="100" fill="#fff" opacity=".92" filter="url(#soft)"/>
</svg>`;

const browser = await webkit.launch();
try {
  for (const size of [180, 192, 512]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0;background:#070d26}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: `${out}/icon-${size}.png` });
    await page.close();
    console.log(`wrote icon-${size}.png`);
  }
} finally {
  await browser.close();
}
