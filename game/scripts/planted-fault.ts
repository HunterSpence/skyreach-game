/**
 * G4.10 / G4b.6: planted faults. For every FAULT_SEAMS entry, prove that the e2e family catches the bug, then prove it passes again.
 *   npm run test:faults [-- <seam-id> ...]        (no ids = every seam)
 * Run it under the heavy-job lock, which it does NOT take itself (a nested lock could deadlock against slice D's slot):
 *   node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs faults -- npm run test:faults
 *
 * Per seam: (1) find exactly one src/**.{ts,css} line holding `FAULT-SEAM:<id>`; (2) back the file up and replace that line with
 * `plant`; (3) `npm run build` must exit 0, and the planted diff is printed (the arm is proven applied); (4) run the family on
 * iphone-375 against the prebuilt preview: it must exit non-zero, show >= 1 `unexpected` test and no top-level `errors` (so it failed
 * on an assertion, not on a build or server problem); (5) restore in `finally` and verify the bytes are identical.
 * Then rebuild the restored tree and run every family once: all must pass (the positive control that makes each "caught" mean something).
 * Exit 1 on any seam that is not caught or not restored, or if the control fails.
 */
import { FAULT_SEAMS, type FaultSeamId } from '../src/core/api';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

const GAME = process.cwd();
if (!existsSync(join(GAME, 'src/core/api.ts'))) throw new Error(`run from the game/ directory (cwd: ${GAME})`);
const OUT = join(GAME, 'artifacts', 'faults');
mkdirSync(OUT, { recursive: true });

// ---------- helpers ----------
const npmCli = () => {
  const e = process.env.npm_execpath;
  return e && e.endsWith('npm-cli.js') ? e : join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
};
const PW_CLI = join(GAME, 'node_modules', '@playwright', 'test', 'cli.js');
const node = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, args, { cwd: GAME, env: { ...process.env, ...env }, encoding: 'utf8' });
const build = () => node([npmCli(), 'run', 'build']);
const family = (tag: string) => `${tag.replace('.', '\\.')}(?!\\d)`; // '@g4.1' must not match '@g4.10'
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const tail = (s: string, n = 12) => s.trim().split('\n').slice(-n).join('\n');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : /\.(ts|css)$/.test(d.name) ? [join(dir, d.name)] : []);

interface PwTest { status: 'expected' | 'unexpected' | 'flaky' | 'skipped'; results: { error?: { message?: string } }[] }
interface PwSpec { title: string; tests: PwTest[] }
interface PwSuite { specs?: PwSpec[]; suites?: PwSuite[] }
interface PwReport { errors?: unknown[]; suites: PwSuite[] }
const specsOf = (s: PwSuite[]): PwSpec[] => s.flatMap((x) => [...(x.specs ?? []), ...specsOf(x.suites ?? [])]);

/** One Playwright run on iphone-375 against the prebuilt preview; the JSON report is read from a file, never from stdout. */
function playwright(name: string, grep: string) {
  const file = join(OUT, `${name}.json`);
  const r = node([PW_CLI, 'test', '--project=iphone-375', '--grep', grep, '--reporter=json'], { SKY_PREBUILT: '1', PLAYWRIGHT_JSON_OUTPUT_FILE: file });
  let report: PwReport | null = null;
  try { report = JSON.parse(readFileSync(file, 'utf8')) as PwReport; } catch { /* no report: reported below */ }
  return { status: r.status, stderr: r.stderr, report, specs: report ? specsOf(report.suites) : [] };
}

// ---------- the seams ----------
interface Row { id: string; family: string; verdict: 'CAUGHT' | 'MISSED' | 'ERROR'; restored: boolean; note: string }
const rows: Row[] = [];
let planted: { file: string; bytes: Uint8Array } | null = null;
const restore = () => {
  if (!planted) return true;
  writeFileSync(planted.file, planted.bytes);
  const ok = sameBytes(readFileSync(planted.file), planted.bytes);
  if (ok) planted = null;
  return ok;
};
process.on('exit', () => { if (planted) { restore(); console.error('planted-fault: restored a planted file on exit'); } });
process.on('SIGINT', () => process.exit(130));

function checkSeam(id: FaultSeamId): Row {
  const { family: tag, plant } = FAULT_SEAMS[id];
  const row: Row = { id, family: tag, verdict: 'ERROR', restored: true, note: '' };
  const marker = new RegExp(`FAULT-SEAM:${id}(?![\\w-])`);
  const hits = walk(join(GAME, 'src')).flatMap((file) =>
    readFileSync(file, 'utf8').split('\n').flatMap((line, i) => (marker.test(line) ? [{ file, i }] : [])));
  if (hits.length !== 1) { row.note = `${hits.length} marker lines (need exactly 1)${hits.map((h) => ` ${h.file}:${h.i + 1}`).join('')}`; return row; }

  const { file, i } = hits[0];
  const bytes = readFileSync(file);
  writeFileSync(join(OUT, `${id}.bak`), bytes);
  const lines = bytes.toString('utf8').split('\n');
  const old = lines[i];
  const cr = old.endsWith('\r') ? '\r' : '';
  const indent = /^\s*/.exec(old)![0];
  try {
    planted = { file, bytes };
    lines[i] = (plant ? indent + plant : '') + cr;
    writeFileSync(file, lines.join('\n'));
    console.log(`\n[${id}] ${file}:${i + 1}\n  - ${old.trim()}\n  + ${plant || '(line removed)'}`);

    const b = build();
    if (b.status !== 0) { row.note = `build exited ${b.status} with the plant in place:\n${tail(b.stdout + b.stderr)}`; return row; }

    const pw = playwright(`caught-${id}`, family(tag));
    const bad = pw.specs.flatMap((s) => s.tests.filter((t) => t.status === 'unexpected').map((t) => ({ s, t })));
    const msg = bad[0]?.t.results.find((r) => r.error)?.error?.message?.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0] ?? '';
    if (!pw.report) row.note = `no JSON report (exit ${pw.status}): ${tail(pw.stderr)}`;
    else if (pw.report.errors?.length) row.note = `top-level errors (build or server, not an assertion): ${JSON.stringify(pw.report.errors).slice(0, 300)}`;
    else if (pw.specs.length === 0) row.note = `no spec matches ${tag}`;
    else if (pw.status === 0 || bad.length === 0) { row.verdict = 'MISSED'; row.note = `the plant went unnoticed (exit ${pw.status}, ${pw.specs.length} spec(s) passed)`; }
    else { row.verdict = 'CAUGHT'; row.note = `${bad.length} failing: ${bad[0].s.title.slice(0, 60)} -> ${msg.slice(0, 90)}`; }
  } finally {
    row.restored = restore();
    if (!row.restored) row.verdict = 'ERROR';
  }
  return row;
}

// ---------- run ----------
const wanted = process.argv.slice(2);
const ids = (Object.keys(FAULT_SEAMS) as FaultSeamId[]).filter((id) => !wanted.length || wanted.includes(id));
if (!ids.length) throw new Error(`no such seam: ${wanted.join(', ')}; known: ${Object.keys(FAULT_SEAMS).join(', ')}`);
for (const id of ids) rows.push(checkSeam(id));

// positive control: the restored tree, rebuilt, passes every family
console.log('\n[control] rebuilding the restored tree and running every family once');
let control = 'ok';
const b = build();
if (b.status !== 0) control = `build exited ${b.status}:\n${tail(b.stdout + b.stderr)}`;
else {
  const tags = [...new Set(ids.map((id) => FAULT_SEAMS[id].family))];
  const pw = playwright('control', tags.map(family).join('|'));
  const notes: string[] = [];
  if (!pw.report || pw.status !== 0) notes.push(`playwright exited ${pw.status}`);
  if (pw.report?.errors?.length) notes.push('top-level errors');
  for (const t of tags) {
    const mine = pw.specs.filter((s) => new RegExp(family(t)).test(s.title));
    if (!mine.length) notes.push(`${t}: no spec ran`);
    else if (mine.some((s) => s.tests.some((x) => x.status !== 'expected'))) notes.push(`${t}: fails or is skipped without a plant`);
  }
  if (notes.length) control = notes.join('; ');
}

console.log(`\n${'seam'.padEnd(14)}${'family'.padEnd(9)}${'verdict'.padEnd(8)}${'restored'.padEnd(10)}note`);
for (const r of rows) console.log(`${r.id.padEnd(14)}${r.family.padEnd(9)}${r.verdict.padEnd(8)}${String(r.restored).padEnd(10)}${r.note}`);
console.log(`control (restored tree, every family passes): ${control}`);
const failed = rows.filter((r) => r.verdict !== 'CAUGHT' || !r.restored).length + (control === 'ok' ? 0 : 1);
console.log(failed ? `\nFAIL: ${failed} problem(s)` : '\nPASS: every seam caught, every file restored, control green');
process.exit(failed ? 1 : 0);
