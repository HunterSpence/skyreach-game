---
title: Game-dev playbook 03 — tooling (heavy.mjs gate, gpu.mjs lock, cpucap, GPU yield)
domain: projects
tags: [game-dev, playbook, skyreach, tooling, heavy-mjs, gpu, cpucap, windows]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/03-tooling
---

# 03 Tooling: keeping 16+ agents from melting one PC

Shorthand: [[projects/game-dev-playbook/00-index]]. Files: `WT/heavy.mjs`, `WT/gpu.mjs`, `WT/cpucap.py`, `REPO/tools/gpu_guard.py`. Reuse them by copying, and change the hard-coded `WT` paths.
Machine rules behind them: at most 2 memory-heavy jobs (the 2026-10-07 incident) and the CPU kept below 95% (Hunter 11-14). See `~/.claude/rules/env-and-shell.md`.

## heavy.mjs: the job gate (VERIFIED by reading the code, 2026-11-14 08:21 version)
Usage: `node WT/heavy.mjs <job> -- <command…>`. Every browser run, Playwright run, `test:faults`, vqa and playtest run goes through it, and so does every GPU job (through gpu.mjs).
| Mechanism | Value | Prevents (incident) |
|---|---|---|
| Slots: lock dir `WT/.heavy.lock/`, one `<job>.<pid>` file each, dead pids reaped | `HEAVY_MAX` 4 (v0.1: 2; 11-14 14:20 log: 3; then 4 on "All GPU all CPU all RAM go ahead") | Too many browsers: the 2026-10-07 swamp |
| Slots while the GPU is busy | 3 including the GPU job; the 3rd job needs +1 GB of free RAM | ComfyUI keeps about 8 GB resident (V02-PLAN 63, 73) |
| RAM floor | `HEAVY_MIN_FREE_GB` 2.5 | Paging the PC to death |
| CPU gate | a slot is taken only when CPU < 85% busy (1 s sample, `HEAVY_BUSY_MAX`) | 100% CPU at 15:05 (V02-PLAN 50) |
| CPU hard cap | the child runs under `cpucap.py` at 20% (heavy) or 25% (GPU) of all CPUs (`HEAVY_CPU_PCT`) | Builds pinning the PC; Hunter's "keep everything below 95%" |
| Priority | BELOW_NORMAL, which every child inherits | Hunter's PC feeling slow. 36 processes were lowered by hand once; the live host was put back to Normal |
| FIFO tickets | `WT/.heavy.lock.queue/<t0>.<job>.<pid>`; older live waiters go first | identity starved 30+ min (V02-PLAN 73) |
| Unique port | `PW_PORT` = a free OS port per job | Every e2e run serialised machine-wide on vite preview's 4173 (V02-PLAN 51) |
| Env hygiene | strips `HEAVY_*` from the child env | The gpu→heavy nesting deadlock: a leaked `HEAVY_LOCK` left art2 at 0 raws for about 2 h (V02-PLAN 63) |
| `.manual` marker | `<job>.manual` holds a slot by hand until it is deleted | A run started outside the wrapper (the music ComfyUI job) |
| Give-up | `HEAVY_GIVEUP_MIN` 120 (GPU 480); exit 75 | Silent infinite waits |
| No shell | npx/npm run through node's `npm-cli.js` | Windows `.cmd` shims mangling quotes |

Playwright `workers` ≤ 3 per run (each job is CPU-capped anyway). Each repo's `playwright.config.ts` must read `const PORT = process.env.PW_PORT ?? '4173'` for `--port ${PORT} --strictPort`, `webServer.url` and `baseURL`.

## gpu.mjs: one GPU job machine-wide
- It is heavy.mjs with `HEAVY_LOCK=WT/.gpu.lock`, `HEAVY_MAX=1`, `HEAVY_KIND=gpu` and a 480-minute give-up.
- **GPU jobs take only the GPU lock.** The old pattern `gpu.mjs art -- node heavy.mjs …` deadlocked (V02-PLAN 63).
- Why one at a time: two ComfyUI runs overlap, and one run's `--stop` would cut the other. VRAM contention only slows ComfyUI.

## cpucap.py: a hard CPU cap with Windows job objects
- `python cpucap.py <pct> -- <cmd…>` runs a command in a job with `JOB_OBJECT_CPU_RATE_CONTROL` ENABLE|HARD_CAP and KILL_ON_JOB_CLOSE.
- `python cpucap.py <pct> --pids …` caps processes that are already running.
- Jobs nest on Windows 8+.
- Self-check: 8 processes at an 8% cap ran at 0.27 of uncapped, against 0.24 expected. Measured afterwards: 72.9% of 24 threads (V02-PLAN 50).
- The CPU hog that day was video-watch OCR: onnxruntime with 94 threads, then capped at 20% and 4 threads. watch.py now caps itself the same way (`~/.claude/skills/video-watch/SKILL.md`).

## gpu_guard: graceful GPU yield (REPO/tools/gpu_guard.py)
- **Rule:** a GPU job runs only while no game is running AND Hunter has been idle ≥ 10 min. `run_queue.py` calls `wait_clear()` before every job.
- **Graceful yield:** when Hunter returns, the watchdog sends an interrupt plus `/free` to ComfyUI, never a hard kill. The interrupted job is re-queued and not counted as a failure (35aa879, 0cd0960).
- **Incident behind it (2026-11-13 15:02):** the watchdog hard-killed ComfyUI as Enshrouded launched. The result was nvlddmkm event 153 three times and a game crash ([[projects/skyreach-2026-11]]).
- **Override `REPO/tools/.gpu_ok`:** it skips only the idle rule; the game check stays. Use it only on Hunter's explicit "my GPU is free". Delete it when the GPU work ends (created 05:21 CST on 11-14 because his input starved the music run to 8/80 jobs in 40 min; V02-PLAN 40).

## Other tools built along the way
- **video-watch** (`C:/Users/Hunter/clawrence/tools/video-watch/watch.py`, skill `video-watch`): yt-dlp + ffmpeg + numpy. It produces scene, timeline and motion-burst sheets, OCR, Parakeet ASR, loudness, onsets and tempo. 14 tests (clawrence a2a59e3a). Built on Hunter's order 42.
- **vqa** (`npm run vqa`, `game/scripts/vqa*.mjs`): see [[projects/game-dev-playbook/05-qa]].
- **Playtest bot** (`game/scripts/playtest.mjs`) and the worker-pool sim (`game/sim/pool.ts`): see [[projects/game-dev-playbook/06-balance]].
- **Deploy and backup:** `WT/deploy-netcup.sh` and `WT/pull-netcup-backup.sh`; see [[projects/game-dev-playbook/07-hosting-liveops]].

## Editing your own tooling (lesson, V02-PLAN 73)
The FIFO edit was a scripted multi-replace that applied only partly: `aheadOfMe` was called but never defined. For about 10 min every new heavy job died with a ReferenceError.
- After a multi-replace, assert each replacement's count.
- Then run a real job on an isolated lock dir. `node --check` is not proof.
