---
title: Game-dev playbook — build an original web game fast (from Skyreach v0.1/v0.2)
domain: projects
tags: [game-dev, playbook, skyreach, phaser, pwa, orchestration, index]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/00-index
---

# Game-dev playbook (v1, 2026-11-14)

Hunter's order 89 (2026-11-14): learn how everything is done so the next game is designed faster and better.
v1 is written from the Skyreach record while v0.2 is still integrating. A final pass follows the v0.2 cutover.
Record: [[projects/skyreach-2026-11]].
Path shorthand used in every part:
- `WT` = `C:/Users/Hunter/games/idle-climber-wt` (worktrees, orchestration files, scratch).
- `REPO` = `C:/Users/Hunter/games/idle-climber` (main checkout of the private GitHub repo `skyreach`).
Times are CST from `git log --format=%ai` (-0600). The clock times in `WT/V02-PLAN.md` are the orchestrator's estimates and drift 8-12 h from file mtimes (see [[projects/game-dev-playbook/02-orchestration]]).

## Build-a-game-fast checklist (idea → live)
Hour 0 (before any slice):
1. **Taste brief.** Copy Hunter's standing taste list ([[projects/game-dev-playbook/09-speed-lessons]] §Taste) into the design doc as acceptance rows.
2. **Research in parallel with the design.** A medium web-research run, a mechanics-only teardown of the reference game, gameplay-video lanes (the `video-watch` skill) and an OSS code read. Each lane writes a top-N list.
3. **Design doc v0 + gates file.** Write the gates BEFORE any code: unit, sim, e2e, originality, perf, assets. Gates are never softened later.
4. **Scaffold kit on the base branch:**
   - frozen contracts: `core/api.ts` (state, view, events), `core/assets.ts` (manifest schema), `ui/testids.ts` with the ids future slices will need;
   - `playwright.config.ts` reading `PW_PORT`;
   - a test hook, `?perf=1`, planted-fault seams, the `vqa` harness;
   - `heavy.mjs`, `gpu.mjs` and `cpucap.py`.
5. **Staging host on day 1:** a Netcup Docker container behind Cloudflare and NPM, with deploy, rollback, backups and per-player cloud saves. No quick tunnel as the "real" link.
6. **Art pipeline smoke** (style picker, 3 samples, Hunter picks). Book GPU windows and generate at final sizes (DPR 3 plus the zoom).

Build:
7. **Core alone first** (pure TypeScript engine + balance file + sim). Then fan out into slices with disjoint owned files, in worktrees.
8. **Integration contract** before the parallel integrators. Merge order is fixed, and the orchestrator merges.
9. **After every merge:** build, unit, sim, e2e at 4 phone sizes + 2 desktop sizes, vqa sheets read by eye, the playtest bot.

Ship:
10. Red-team + blue-verify, then fixes.
11. Deploy to staging and smoke it there.
12. Cutover (data copy), the install note (iOS 26: Safari → ••• → Share → Add to Home Screen), a report Artifact.
13. The phone soak (`?perf=1`) is 🅗 Hunter's.

## Parts
- [[projects/game-dev-playbook/01-method]]: the phases that worked, real timings, and what each phase produced.
- [[projects/game-dev-playbook/02-orchestration]]: slices, contracts, merge order, merge gotchas, what made it slow.
- [[projects/game-dev-playbook/03-tooling]]: the heavy.mjs job gate, the gpu.mjs lock, cpucap, graceful GPU yield.
- [[projects/game-dev-playbook/04-art-audio]]: the local asset pipeline, licences, sprite sizing, music and SFX, the originality rule.
- [[projects/game-dev-playbook/05-qa]]: unit, sim and bot gates, Playwright sizes, vqa, the real-device gate.
- [[projects/game-dev-playbook/06-balance]]: the sim, gates, re-tune loops, economy patterns.
- [[projects/game-dev-playbook/07-hosting-liveops]]: tunnel → Netcup, deploy and rollback, PWA, cloud saves, migrations, cutover.
- [[projects/game-dev-playbook/08-systems-catalog]]: every system built, as a reusable module.
- [[projects/game-dev-playbook/09-speed-lessons]]: ranked "do X from hour 1" list, plus Hunter's taste.

## Still open (as of v1)
- Reusable code kit: extract heavy/gpu/cpucap, the serve host, deploy, vqa and the asset pipeline into a template repo after the v0.2 ship (V02-PLAN 89).
- Not yet verified on a real device: performance on Hunter's iPhone (G6b), the v0.2 cutover, and the final balance after the INT-CORE re-tune.

## Relations
- relates_to [[projects/skyreach-2026-11]]
- relates_to [[projects/game-lab-2026-10/00-index]]
- relates_to [[ai/test-validity-checklist]]
