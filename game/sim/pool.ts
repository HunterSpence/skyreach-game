/** The sim's worker_threads pool: runs deterministic jobs (sim/jobs.ts) across cores; results come back in job order. */
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Job, Result } from './jobs';

export const defaultWorkers = (): number => Math.max(1, Math.min(16, availableParallelism() - 4));

/** Rough relative cost, so the longest jobs start first and the tail stays short. */
function cost(j: Job): number {
  const per = { active: 1, idle: 0.55, casual: 0.05, failer: 1 }[j.profile];
  return j.hours * per * (j.cls === 'hopper' ? 5 : 1) * (j.week ? 0.25 : 1);
}

export function runPool(list: Job[], workers = defaultWorkers()): Promise<Result[]> {
  const out: Result[] = new Array(list.length);
  const order = list.map((j, i) => ({ ...j, id: i })).sort((a, b) => cost(b) - cost(a));
  let next = 0;
  let done = 0;
  return new Promise((resolve, reject) => {
    if (list.length === 0) return resolve(out);
    for (let w = 0; w < Math.min(workers, list.length); w++) {
      // Each worker holds one small game state at a time; the cap keeps a runaway job from eating the PC.
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 384 } });
      const feed = () => {
        if (next < order.length) worker.postMessage(order[next++]);
        else void worker.terminate();
      };
      worker.on('message', (r: Result) => {
        out[r.job.id] = r;
        if (++done === list.length) resolve(out);
        feed();
      });
      worker.on('error', reject);
      feed();
    }
  });
}
