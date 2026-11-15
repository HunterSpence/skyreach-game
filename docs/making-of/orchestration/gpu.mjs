// GPU lock: ONE GPU job at a time machine-wide (ComfyUI music/art runs must never overlap; one run's --stop would cut the other).
// usage: node C:/Users/Hunter/games/idle-climber-wt/gpu.mjs <job> -- <command…>
// Take the GPU lock FIRST, then a heavy slot inside it:  node gpu.mjs art -- node heavy.mjs art -- python ...
// A run already in progress without this wrapper can hold the lock by hand: create .gpu.lock/<job>.manual, delete it when done.
import { spawn } from 'node:child_process';
const env = { ...process.env, HEAVY_LOCK: 'C:/Users/Hunter/games/idle-climber-wt/.gpu.lock', HEAVY_MAX: '1', HEAVY_KIND: 'gpu', HEAVY_GIVEUP_MIN: '480' };
const child = spawn(process.execPath, ['C:/Users/Hunter/games/idle-climber-wt/heavy.mjs', ...process.argv.slice(2)], { stdio: 'inherit', env });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 1));
