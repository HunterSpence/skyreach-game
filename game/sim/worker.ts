/** Pool worker for sim/run.ts: runs one job per message and posts its Result. */
import { parentPort } from 'node:worker_threads';
import { runJob } from './jobs';
import type { Job } from './jobs';

parentPort!.on('message', (job: Job) => parentPort!.postMessage(runJob(job)));
