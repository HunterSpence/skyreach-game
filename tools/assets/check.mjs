// Asset gate (G8 licenses + budget): manifest <-> files <-> license log, size budget, dimension table, deny list, ffprobe per .m4a.
//   node tools/assets/check.mjs [--partial] [--root <repo>]      exit 1 on any miss; --partial skips the coverage check.
// No dependencies. Image sizes are read from the file headers (PNG IHDR, WebP VP8/VP8L/VP8X), not trusted from the manifest.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const partial = args.includes('--partial');
const root = args.includes('--root') ? args[args.indexOf('--root') + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ASSETS = join(root, 'game', 'public', 'assets');
const errors = [];
const fail = (m) => errors.push(m);
const readJson = (p, what) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { fail(`${what}: ${e.message}`); return null; } };

const BANDS = ['meadow', 'cloud', 'storm', 'aurora', 'orbit', 'star'];
const UNITS = { climber: 192, crew1: 160, crew2: 160, crew3: 160, crew4: 160, crew5: 160 };
const sprites = {
  ...UNITS,
  ...Object.fromEntries(BANDS.flatMap((b) => [1, 2].map((n) => [`sentinel-${b}-${n}`, 288]))),
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`guardian-${String(i + 1).padStart(2, '0')}`, 448])),
  // pass 2 (2026-11-13): class looks (unit size) and the dragon's stages (assets.ts CLASS_SPRITES / DRAGON_SPRITES)
  ...Object.fromEntries(['breaker', 'captain', 'seeker', 'stormcaller'].map((c) => [`climber-${c}`, 192])),
  ...Object.fromEntries(['egg', 'hatchling', 'drake', 'sky'].map((d) => [`dragon-${d}`, 288])),
};
const LAYERS = [['far', 1024, 1024, 0.1], ['mid', 1024, 1024, 0.4], ['near', 1024, 512, 1.0]];
const ICONS = ['app', 'gold', 'sparks', 'embers', ...['overdrive', 'goldRush', 'skyfall'].map((a) => `ability-${a}`),
  ...['keenEye', 'twinStrike', 'rallyCry', 'goldVein', 'stillAir', 'stormCharge', 'tailwind', 'heavyHand', 'brightCore', 'downpour', 'quickHands', 'luckyFind'].map((b) => `boon-${b}`),
  ...['basecamp', 'longWatch', 'steadyHands'].map((s) => `summit-${s}`)];
// wave-2 art (docs/assets/art-direction-v2.md): queue_build_v2.py writes the extra sprite ids (with frame px) and icon ids here
const V2_BG = {}; // wave-2 background sets -> their layer names (stage sets: far/mid/near; era skies and the Forge: far only)
const ICON_PX = {}; // per-icon px override (default 96, app 512)
const v2File = join(root, 'tools', 'assets', 'ids-v2.json');
if (existsSync(v2File)) { const v2 = JSON.parse(readFileSync(v2File, 'utf8')); Object.assign(sprites, v2.sprites); ICONS.push(...Object.keys(v2.icons)); Object.assign(ICON_PX, v2.icons); Object.assign(V2_BG, v2.backgrounds ?? {}); }
const MUSIC = [...BANDS.map((b) => `music-${b}`), 'music-guardian', 'music-title'];
const MB = 1_000_000;
const DENY = /MMAudio|TangoFlux|FLUX|RMBG|bria|YuE|UltraSharp/i; // research §6 deny list, widened 2026-11-13 (blue-verify: FLUX.1-dev, RMBG, 4x-UltraSharp) (a hit means a non-commercial model leaked in)

function imageSize(file) {
  const b = readFileSync(file);
  if (b.subarray(1, 4).toString() === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') {
    const t = b.subarray(12, 16).toString();
    if (t === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (t === 'VP8L') return [1 + (b.readUInt32LE(21) & 0x3fff), 1 + ((b.readUInt32LE(21) >> 14) & 0x3fff)];
    if (t === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  return null;
}
const size = (rel) => statSync(join(ASSETS, rel)).size;

const manifest = readJson(join(ASSETS, 'manifest.json'), 'manifest.json');
const log = readJson(join(root, 'docs', 'assets', 'license-log.json'), 'license-log.json') ?? [];
const files = new Set(); // every file the manifest references
const checkFile = (rel, w, h, label, wMul = 1) => {
  files.add(rel);
  if (!existsSync(join(ASSETS, rel))) return fail(`${label}: file missing ${rel}`);
  const d = imageSize(join(ASSETS, rel));
  if (!d) return fail(`${label}: ${rel} is not a PNG/WebP`);
  if (d[0] !== w * wMul || d[1] !== h) fail(`${label}: ${rel} is ${d[0]}x${d[1]}, expected ${w * wMul}x${h}`);
};

if (manifest) {
  if (manifest.v !== 1) fail(`manifest.v is ${manifest.v}, expected 1`);
  for (const [id, s] of Object.entries(manifest.sprites ?? {})) {
    const px = sprites[id];
    if (!px) { fail(`sprites.${id}: unknown id`); continue; }
    if (s.w !== px || s.h !== px) fail(`sprites.${id}: w/h ${s.w}x${s.h}, expected ${px}x${px}`);
    const unit = id in UNITS || id.startsWith('climber-') || id.startsWith('ally-'), n = s.frames?.count ?? 1;
    checkFile(s.file, px, px, `sprites.${id}`, n);
    // stance (optional field, required for the full set): ground = feet anchor from the alpha, hover = centre
    const [ax, ay] = s.anchor ?? [];
    if (s.stance !== undefined && s.stance !== 'ground' && s.stance !== 'hover') fail(`sprites.${id}: stance ${s.stance}`);
    if (!partial && s.stance === undefined) fail(`sprites.${id}: stance missing`);
    if (unit && s.stance === 'hover') fail(`sprites.${id}: units stand on the ground`);
    const okAnchor = s.stance === 'ground' ? ax === 0.5 && ay > 0.5 && ay <= 1
      : s.stance === 'hover' ? ax === 0.5 && ay === 0.5
      : ax === 0.5 && ay === (unit ? 0.95 : 0.5); // no stance: the pre-2026-11-13 fixed anchors
    if (!okAnchor) fail(`sprites.${id}: anchor ${JSON.stringify(s.anchor)} does not fit stance ${s.stance}`);
    if (s.scale !== 0.5) fail(`sprites.${id}: scale ${s.scale}, expected 0.5`);
    if (!/^#[0-9a-f]{6}$/i.test(s.flash ?? '')) fail(`sprites.${id}: flash ${s.flash} is not #rrggbb`);
    if (s.frames) {
      if (!unit) fail(`sprites.${id}: only units carry frames`);
      for (const [a, f] of Object.entries(s.frames.anims)) {
        if (!['idle', 'attack', 'hit'].includes(a) || !(f.from >= 0 && f.from <= f.to && f.to < n) || !(f.fps > 0) || typeof f.loop !== 'boolean') fail(`sprites.${id}.anims.${a} invalid`);
      }
    }
  }
  for (const [band, bg] of Object.entries(manifest.backgrounds ?? {})) {
    if (band === 'title-keyart') { // title screen key art (2 crops, no layers): fixed files and sizes
      const T = { 'backgrounds/title-keyart-wide.webp': [2560, 1440], 'backgrounds/title-keyart-tall.webp': [1290, 2796] };
      for (const l of bg.layers) T[l.file] ? checkFile(l.file, ...T[l.file], `backgrounds.${band}`) : fail(`backgrounds.${band}: unexpected file ${l.file}`);
      continue;
    }
    if (!BANDS.includes(band) && !(band in V2_BG)) { fail(`backgrounds.${band}: unknown band`); continue; }
    const want = (V2_BG[band] ?? LAYERS.map((x) => x[0])).length;
    if (!partial && bg.layers.length !== want) fail(`backgrounds.${band}: ${bg.layers.length} layers, expected ${want}`);
    bg.layers.forEach((l, i) => {
      const [name, w, h, par] = LAYERS.find((x) => l.file === `backgrounds/${band}-${x[0]}.webp`) ?? [];
      if (!name) return fail(`backgrounds.${band}.layers[${i}]: unexpected file ${l.file}`);
      if (LAYERS.findIndex((x) => x[0] === name) < i) fail(`backgrounds.${band}: layers not far -> near`);
      if (l.w !== w || l.h !== h || l.parallax !== par) fail(`backgrounds.${band}.${name}: ${l.w}x${l.h} parallax ${l.parallax}, expected ${w}x${h} ${par}`);
      checkFile(l.file, w, h, `backgrounds.${band}.${name}`);
      // groundY (optional, NEAR layer only): the walkable top surface as a 0..1 fraction of the layer height
      if (l.groundY !== undefined && (name !== 'near' || !(l.groundY > 0 && l.groundY < 1))) fail(`backgrounds.${band}.${name}: groundY ${l.groundY} must be 0..1 on the near layer only`);
      if (!partial && name === 'near' && l.groundY === undefined) fail(`backgrounds.${band}.near: groundY missing`);
    });
  }
  for (const [id, ic] of Object.entries(manifest.icons ?? {})) {
    if (!ICONS.includes(id)) { fail(`icons.${id}: unknown id`); continue; }
    const px = id === 'app' ? 512 : ICON_PX[id] ?? 96;
    if (ic.w !== px || ic.h !== px) fail(`icons.${id}: ${ic.w}x${ic.h}, expected ${px}x${px}`);
    checkFile(ic.file, px, px, `icons.${id}`);
  }
  // `music` = the default soundtrack style; `musicStyles` = hybrid | synth | metal | classic (v0.2). Every entry is checked the same way.
  const STYLES = ['hybrid', 'synth', 'metal', 'classic'];
  const musicBlocks = [['music', manifest.music ?? {}], ...Object.entries(manifest.musicStyles ?? {}).map(([s, b]) => [`musicStyles.${s}`, b])];
  for (const s of Object.keys(manifest.musicStyles ?? {})) if (!STYLES.includes(s)) fail(`musicStyles.${s}: unknown style`);
  for (const [bname, block] of musicBlocks) for (const [id, m] of Object.entries(block)) {
    const label = `${bname}.${id}`;
    if (!MUSIC.includes(id)) { fail(`${label}: unknown id`); continue; }
    files.add(m.file);
    if (!m.file.endsWith('.m4a') || !existsSync(join(ASSETS, m.file))) { fail(`${label}: ${m.file} missing or not .m4a`); continue; }
    const p = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name:format=duration', '-of', 'json', join(ASSETS, m.file)], { encoding: 'utf8' });
    if (p.status !== 0) { fail(`${label}: ffprobe failed ${p.stderr || p.error}`); continue; }
    const j = JSON.parse(p.stdout), dur = Number(j.format.duration);
    if (j.streams[0]?.codec_name !== 'aac') fail(`${label}: codec ${j.streams[0]?.codec_name}, expected aac`);
    if (!(0 <= m.loopStart && m.loopStart < m.loopEnd && m.loopEnd <= dur)) fail(`${label}: need 0 <= loopStart ${m.loopStart} < loopEnd ${m.loopEnd} <= duration ${dur}`);
    if (!(m.gain > 0 && m.gain <= 1)) fail(`${label}: gain ${m.gain}`);
    if (size(m.file) > 1.3 * MB) fail(`${label}: ${m.file} is ${(size(m.file) / MB).toFixed(2)} MB, over the 1.3 MB per-track cap`);
  }
  if (!partial) {
    const need = (have, all, kind) => all.filter((i) => !(i in have)).forEach((i) => fail(`coverage: ${kind} ${i} missing`));
    need(manifest.sprites ?? {}, Object.keys(sprites), 'sprite');
    need(manifest.backgrounds ?? {}, [...BANDS, ...Object.keys(V2_BG)], 'background');
    need(manifest.icons ?? {}, ICONS, 'icon');
    for (const [bname, block] of musicBlocks) need(block, MUSIC, bname);
    for (const s of STYLES) if (!(manifest.musicStyles ?? {})[s]) fail(`coverage: musicStyles.${s} missing`);
  }
}

// every shipped file is in the manifest (the 180/192 px app-icon PNGs are for the PWA manifest and apple-touch-icon) and in the license log
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const onDisk = existsSync(ASSETS) ? walk(ASSETS).map((f) => relative(ASSETS, f).replaceAll('\\', '/')).filter((f) => f !== 'manifest.json') : [];
const logged = new Map(log.map((r) => [r.file, r]));
for (const f of onDisk) {
  if (!files.has(f) && !/^icons\/app-(180|192)\.png$/.test(f)) fail(`orphan: ${f} is not in the manifest`);
  const r = logged.get(f);
  if (!r) { fail(`license log: no entry for ${f}`); continue; }
  for (const k of ['model', 'modelLicense', 'toolchain', 'prompt', 'seed', 'date']) if (r[k] === undefined || r[k] === '') fail(`license log: ${f} lacks ${k}`);
  if (r.commercialOk !== true) fail(`license log: ${f} commercialOk is not true`);
}
for (const f of logged.keys()) if (!onDisk.includes(f)) fail(`license log: entry for missing file ${f}`);
const hit = JSON.stringify(log).match(DENY);
if (hit) fail(`license log mentions a deny-listed model: ${hit[0]}`);

// size budget (plan section 8)
const sum = (re) => onDisk.filter((f) => re.test(f)).reduce((n, f) => n + size(f), 0);
const budget = (label, bytes, max) => { if (bytes > max) fail(`budget: ${label} ${(bytes / MB).toFixed(2)} MB > ${max / MB} MB`); };
budget('total', onDisk.reduce((n, f) => n + size(f), 0), 60 * MB); // 25 MB art + the four soundtrack styles
BANDS.forEach((b) => budget(`band ${b} (3 layers + 2 sentinels)`, sum(new RegExp(`^(backgrounds/${b}-|sprites/sentinel-${b}-)`)), 1.5 * MB));
budget('units', sum(/^sprites\/(climber|crew\d)\.webp$/), 1 * MB);
budget('guardians', sum(/^sprites\/guardian-/), 1.8 * MB);
budget('icons', sum(/^icons\//), 1.0 * MB); // wave-2 icons at 128-192 px (Hunter: keep graphics crisp)
budget('music', sum(/^music\//), 45 * MB); // 4 styles x 8 tracks, each <= 1.3 MB

if (errors.length) {
  console.error(errors.map((e) => `FAIL ${e}`).join('\n'));
  console.error(`check: ${errors.length} problem(s)${partial ? ' (partial)' : ''}`);
  process.exit(1);
}
console.log(`check OK${partial ? ' (partial)' : ''}: ${onDisk.length} files, ${(onDisk.reduce((n, f) => n + size(f), 0) / MB).toFixed(2)} MB; sprites ${Object.keys(manifest.sprites).length}, backgrounds ${Object.keys(manifest.backgrounds).length}, icons ${Object.keys(manifest.icons).length}, music ${Object.keys(manifest.music).length}`);
