---
title: Game-dev playbook 01 — method (phases, timings, outputs)
domain: projects
tags: [game-dev, playbook, skyreach, method, timeline]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/01-method
---

# 01 Method: the phases that worked

Shorthand (`WT`, `REPO`, CST times): [[projects/game-dev-playbook/00-index]]. Every timing comes from git (VERIFIED).

## v0.1: idea to live in about 9 h 20 min (2026-11-13, 13:25 → 22:43)
| Phase | When (CST) | Produced | Commit |
|---|---|---|---|
| Scaffold | 13:25 | README; a gitignore that excludes reference footage and secrets | a015a44 |
| Research (medium run) | 13:35 | the mobile stack, the iOS pipeline, store approval, the asset pipeline, a dated plan | 0ffb4e3 |
| Design doc v0, mechanics-only teardown, gates | 13:57 | `REPO/docs/design/2026-11-13-design-doc-v0.md`, `...-reference-teardown.md`, `REPO/docs/plan/2026-11-13-v0.1-gates.md` | dc98581 |
| Plan by lane round | 14:28 | BLUE plan, RED/GREEN/DEVICE lanes and frozen contracts (`api.ts`, `assets.ts`, `testids.ts`) in `REPO/docs/plan/2026-11-13-v0.1-build-plan.md` | 05c2c2d |
| Plan verified | 14:48 | blue-verify GO-WITH-FIXES applied (sub-tick elapse, heavy-job lock, G6b on the device) | 9513c93 |
| Art style picker | 14:44 | 3 style samples (painted, 3D chibi, cel); Hunter picked A, hand-painted HD | c97ff14 |
| Asset toolchain + pipeline | 14:50-15:08 | ComfyUI models verified, queue/post/music/check scripts, gpu_guard | 618f218..e0a1667 |
| Wave 1: core alone (slice A) | 15:33 → merged 16:07 | engine, balance.ts, codec, sim; G2/G3 pass on 20 seeds | ce3fc86 |
| Wave 2: B1 battle ∥ B2 shell ∥ C e2e ∥ D art | 16:38-17:09 | Phaser scene + feel + audio; PWA shell + UI + save; e2e written from the contracts only; planted faults | fb9ae72, 9b0420f, 936b3c7 |
| Classes + dragon, playtest bot | 18:25-19:01 | 4 classes balanced on 178 gate lines; real-UI bot (G9) | 8fea5f5, f3610c4 |
| Host | 18:30-19:48 | passcode server, quick-tunnel watchdog, per-player cloud saves | ca60e43, e2bc357, f1db46e |
| Polish slices (fx, ui, core, save) + art passes 1-4 | 19:38-21:27 | settings, graphics tiers, save safety, 45 picked assets, 8 music loops | 2c8f973..d3fc639 |
| Fix pass + ship | 21:38-22:43 | blue-verify fixes, background seam fix, offline art precache; main 0b58a42 | d976aaa, 0b58a42 |

## v0.2: a feature explosion (2026-11-14, 04:15 → still integrating at 08:25)
About 90 Hunter orders landed in one morning while he played the live build. Every order is logged verbatim in `WT/V02-PLAN.md`.
| Phase | When (CST) | Produced |
|---|---|---|
| Hotfix + contract stub | 04:15-04:21 | 7d0abdf (iOS 26 install tip); 9926b25 (the `mountChat` stub so panels and chat can build in parallel) |
| Research lanes during the build | 04:55-06:30 | L1-L3 teardown (`WT/scratch/research/lanes.md`); L5 OSS code read (`WT/scratch/oss/oss-out.md`); video lanes V1-V3 (`WT/scratch/videos/v*-out.md`) |
| Wave 1: about 16 slices | 04:27-07:31 | ground2, chat, panels2, sound, atlas, gear, bosses, raid, pvp, settings, roster, gearui, identity, vqa, art2 (GPU) |
| Pre-integration merges | 06:12 (7 slices, 0 conflicts) → 07:31 | `integrate` at ce6cb44 |
| `INT-CONTRACT.md` + 4 parallel integrators | 07:20 → | INT-SERVER merged 07:35 (fda5ee3); INT-CORE, INT-BATTLE and INT-UI were still running at 08:25 |
| Staging preview | (V02-PLAN 80) | https://skyreach.meetvantaweb.com showed the pre-integration build for Hunter's UI check |

## The phase sequence to reuse
1. **Design doc + reference teardown (mechanics only).** It lists the weaknesses to beat. `better-than-reference.md` turns each one into a scorecard row with the check that proves it.
2. **Research lanes**, mostly in parallel with the design:
   - web teardown with source tiers (PUBLISHED, DATAMINE, RUMOUR);
   - gameplay-video teardown (`video-watch`: contact sheets, motion bursts, OCR, ASR);
   - talks on game feel, which gave the hit-stop, flash and shake numbers;
   - an OSS code read (shallow clones, never run, findings cited by file:line).
   Each lane returns a ranked top-N, and the orchestrator forwards items to the owning slice.
3. **Slice plan with disjoint owned files** plus a FORBIDDEN list; frozen contract files ([[projects/game-dev-playbook/02-orchestration]]).
4. **A shared contract file** (types, events, ids, ownership, merge order) published before the builders branch.
5. **Parallel builders in worktrees** (`WT/<slice>`), each returning its perf numbers, test counts and merge steps.
6. **Integration branches** (`integrate`, then `int-*`) with a fixed merge order (v0.2: SERVER → CORE → BATTLE → UI).
7. **QA:** gates, vqa sheets read by eye, the playtest bot, then red-team + blue-verify ([[projects/game-dev-playbook/05-qa]]).
8. **Staging deploy, then cutover** ([[projects/game-dev-playbook/07-hosting-liveops]]).

## What each phase is worth (observed)
- **Core first, alone** (plan D1): no stub core to drift, and every later test runs on real semantics. Slice A: first commits 15:33, merged 16:07; wave 2 was merged by 17:09.
- **e2e written from the contracts only** (slice C) caught spec-vs-app mismatches at integration instead of after ship.
- **The mid-build lane round on the plan** (RED/GREEN/DEVICE) found the save-time rule, audio failing soft, the 402x681 Safari size and the cube-root trap before any code existed (plan §13).
- **Late research:** v0.2's teardown and video lanes ran DURING wave 1, so their findings had to be re-briefed to running slices. Next time, run them before the slice plan.
