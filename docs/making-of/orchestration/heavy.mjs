// Heavy-job lock for this PC (rule: at most 2 heavy browser/GPU jobs at once). Plan §9.0.
// usage: node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs <job> -- <command…>
import { closeSync, mkdirSync, openSync, readdirSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { constants as osc, cpus, freemem, setPriority } from 'node:os';
import { dirname, join } from 'node:path';

const LOCK = process.env.HEAVY_LOCK ?? 'C:/Users/Hunter/games/idle-climber-wt/.heavy.lock';
const KIND = process.env.HEAVY_KIND ?? 'heavy';
// 3 slots, but a slot is taken only while >= MIN_FREE_GB of RAM is free (the 2026-10-07 memory rule's intent; Hunter 11-14: 'do as much at one time').
const MIN_FREE_GB = Number(process.env.HEAVY_MIN_FREE_GB ?? 2.5);
const MAX = Number(process.env.HEAVY_MAX ?? 4), RETRY_MS = 10_000, GIVE_UP_MS = Number(process.env.HEAVY_GIVEUP_MIN ?? 120) * 60_000;
const sep = process.argv.indexOf('--');
const job = (process.argv[2] ?? '').replace(/[^\w-]/g, '_');
const cmd = sep > 0 ? process.argv.slice(sep + 1) : [];
if (!job || job === '--' || !cmd.length) { console.error('usage: node heavy.mjs <job> -- <command…>'); process.exit(64); }

const mine = `${LOCK}/${job}.${process.pid}`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const release = () => { try { unlinkSync(mine); } catch {} };

mkdirSync(LOCK, { recursive: true });
const CPU_PCT = Number(process.env.HEAVY_CPU_PCT ?? (KIND === 'gpu' ? 25 : 20)), BUSY_MAX = Number(process.env.HEAVY_BUSY_MAX ?? 85);
const busyPct = async () => {
  const snap = () => cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
  const a = snap(); await new Promise((r) => setTimeout(r, 1000)); const b = snap();
  return 100 * (1 - (b.idle - a.idle) / Math.max(1, b.all - a.all));
};
const t0 = Date.now();
const QUEUE = `${LOCK}.queue`; mkdirSync(QUEUE, { recursive: true });
const ticket = `${QUEUE}/${t0}.${job}.${process.pid}`;
closeSync(openSync(ticket, 'w'));
const dropTicket = () => { try { unlinkSync(ticket); } catch {} };
// FIFO: count live waiters with an older ticket; a dead waiter's ticket is removed on sight.
const aheadOfMe = () => readdirSync(QUEUE).filter((f) => { const pid = Number(f.split('.').pop()); if (pid !== process.pid && !alive(pid)) { try { unlinkSync(`${QUEUE}/${f}`); } catch {} return false; } return true; })
  .filter((f) => { const ts = Number(f.split('.')[0]); return ts < t0 || (ts === t0 && f < ticket.split('/').pop()); }).length;
for (;;) {
  closeSync(openSync(mine, 'wx'));
  const live = readdirSync(LOCK).filter((f) => {
    if (f.endsWith('.manual')) return true; // a hand-placed marker holds a slot until deleted
    const pid = Number(f.split('.').pop());
    if (pid === process.pid) return true;
    if (!alive(pid)) { try { unlinkSync(`${LOCK}/${f}`); } catch {} return false; }
    return true;
  });
  const gpuBusy = KIND === 'heavy' && (() => { try { return readdirSync('C:/Users/Hunter/games/idle-climber-wt/.gpu.lock').some((f) => f.endsWith('.manual') || alive(Number(f.split('.').pop()))); } catch { return false; } })();
  // GPU busy: the GPU job holds one of the MAX slots; each further job needs 1 GB more free RAM (ComfyUI keeps ~8 GB resident). Hunter 11-14: "do more stuff in parallel".
  const free = MAX - (live.length - 1);
  const floorGb = MIN_FREE_GB + (gpuBusy ? Math.max(0, live.length - 2) : 0); // GPU busy: +1 GB free RAM per extra concurrent job
  if (aheadOfMe() < free && (KIND !== 'heavy' || (freemem() / 2 ** 30 >= floorGb && (await busyPct()) < BUSY_MAX))) break;
  release();
  if (Date.now() - t0 > GIVE_UP_MS) { console.error(`${KIND}: gave up after ${GIVE_UP_MS / 60_000} min; holders: ${live.join(', ')}`); process.exit(75); }
  await new Promise((r) => setTimeout(r, RETRY_MS + Math.random() * 2000)); // jitter avoids lock-step retries
}

// Below-normal priority: Windows hands it to every child this spawns (CreateProcess inherits BELOW_NORMAL), so builds use only spare CPU and Hunter's PC stays responsive.
dropTicket();
try { setPriority(0, osc.priority.PRIORITY_BELOW_NORMAL); } catch {}
console.error(`${KIND}: ${job} holds a slot at ${new Date().toISOString().slice(11, 19)}`);
// No shell (it mangles quoting); npx/npm are run through node directly instead of their .cmd shims.
const npmBin = (name) => join(dirname(process.execPath), 'node_modules', 'npm', 'bin', `${name}-cli.js`);
const [exe, ...args] = ['npx', 'npm'].includes(cmd[0]) ? [process.execPath, npmBin(cmd[0]), ...cmd.slice(1)] : cmd;
// A free port per job, so parallel Playwright runs in different worktrees never fight over vite preview's 4173.
const port = await new Promise((r) => { const sv = createServer().listen(0, '127.0.0.1', () => { const p = sv.address().port; sv.close(() => r(p)); }); });
const child = spawn('python', ['-X', 'utf8', 'C:/Users/Hunter/games/idle-climber-wt/cpucap.py', String(CPU_PCT), '--', exe, ...args], { stdio: 'inherit', env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('HEAVY_'))), PW_PORT: process.env.PW_PORT ?? String(port) } });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { child.kill(); release(); dropTicket(); process.exit(130); });
child.on('exit', (code) => { release(); process.exit(code ?? 1); });
child.on('error', (e) => { console.error(e); release(); process.exit(1); });
