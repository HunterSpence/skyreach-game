// Heavy-job lock for this PC (rule: at most 2 heavy browser/GPU jobs at once). Plan §9.0.
// usage: node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs <job> -- <command…>
import { closeSync, mkdirSync, openSync, readdirSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

const LOCK = 'C:/Users/Hunter/games/idle-climber-wt/.heavy.lock';
const MAX = Number(process.env.HEAVY_MAX ?? 2), RETRY_MS = 10_000, GIVE_UP_MS = 30 * 60_000;
const sep = process.argv.indexOf('--');
const job = (process.argv[2] ?? '').replace(/[^\w-]/g, '_');
const cmd = sep > 0 ? process.argv.slice(sep + 1) : [];
if (!job || job === '--' || !cmd.length) { console.error('usage: node heavy.mjs <job> -- <command…>'); process.exit(64); }

const mine = `${LOCK}/${job}.${process.pid}`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const release = () => { try { unlinkSync(mine); } catch {} };

mkdirSync(LOCK, { recursive: true });
const t0 = Date.now();
for (;;) {
  closeSync(openSync(mine, 'wx'));
  const live = readdirSync(LOCK).filter((f) => {
    const pid = Number(f.split('.').pop());
    if (pid === process.pid) return true;
    if (!alive(pid)) { try { unlinkSync(`${LOCK}/${f}`); } catch {} return false; }
    return true;
  });
  if (live.length <= MAX) break;
  release();
  if (Date.now() - t0 > GIVE_UP_MS) { console.error(`heavy: gave up after 30 min; holders: ${live.join(', ')}`); process.exit(75); }
  await new Promise((r) => setTimeout(r, RETRY_MS + Math.random() * 2000)); // jitter avoids lock-step retries
}

console.error(`heavy: ${job} holds a slot at ${new Date().toISOString().slice(11, 19)}`);
// No shell (it mangles quoting); npx/npm are run through node directly instead of their .cmd shims.
const npmBin = (name) => join(dirname(process.execPath), 'node_modules', 'npm', 'bin', `${name}-cli.js`);
const [exe, ...args] = ['npx', 'npm'].includes(cmd[0]) ? [process.execPath, npmBin(cmd[0]), ...cmd.slice(1)] : cmd;
const child = spawn(exe, args, { stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { child.kill(); release(); process.exit(130); });
child.on('exit', (code) => { release(); process.exit(code ?? 1); });
child.on('error', (e) => { console.error(e); release(); process.exit(1); });
