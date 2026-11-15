---
title: Game-dev playbook 02 — orchestration (slices, contracts, merges, slowness fixes)
domain: projects
tags: [game-dev, playbook, skyreach, orchestration, worktrees, merge]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/02-orchestration
---

# 02 Orchestration

Shorthand: [[projects/game-dev-playbook/00-index]]. Sources: `REPO/docs/plan/2026-11-13-v0.1-build-plan.md` §1-2 and §9, `WT/V02-PLAN.md`, `WT/INT-CONTRACT.md`, git history.

## Slice sizing and ownership
- **One slice = one feature family that mostly writes NEW files.** Good v0.2 examples: gear (pure core modules, 147 tests), bosses, raid, pvp, roster, identity.
- Every slice brief carries:
  - **OWNED** paths (nobody else writes them);
  - a **FORBIDDEN** list (everyone else's rows plus the frozen files);
  - its gates;
  - "report perf numbers + merge steps".
- **Frozen files:** `core/api.ts`, `core/assets.ts`, `ui/testids.ts`, `docs/**`. A slice that finds a contract flaw stops and proposes a diff. Only the orchestrator edits a frozen file, and logs it in the plan's change log.
- No new npm dependency in a slice (npm min-release-age = 3 days). Never `--no-verify`.
- **Agent pick:** `implementer` for well-shaped slices (ground2, chat, sound); `flagship` for design-heavy ones (atlas, gear, bosses, roster, pvp, identity, raid, vqa) and for every integrator.
- **Pure core modules + a host interface** (`GearUiHost`, `RosterMods`) let UI slices build behind a harness page (`ui/gear/harness.ts`, `ui/roster/lab.html`) before the core wiring exists.

## Contract-first types
- v0.1: the `MountBattle` seam meant B2 ran without a canvas through `import.meta.glob`. The orchestrator swapped in a static import at integration (plan D6).
- v0.2: `WT/INT-CONTRACT.md` set the GameState additions (save v3), the GameView additions, the new events and engine APIs, ownership and the merge order. INT-CORE published WIP types within about 30 min (b2e64fe). The others type-checked against a local shim (`battle/v02-types.ts`) until then.
- Additive deviations are fine. A BREAKING rename (CrewId → AllyId) must be relayed at once to every consumer (V02-PLAN 76).

## Integration order
- v0.1: A → main, then branch B1/B2/C from main; merge B2, B1, then C.
- v0.2: slices → `integrate` (pre-integration) → four `int-*` branches → merged in the order SERVER → CORE → BATTLE → UI → `main`.
- **Server first:** it is the smallest and the others read its ctx.
- **UI last:** it mounts everything.

## Merge gotchas (VERIFIED in the record)
- **`const PORT` duplicated 3 times** in `playwright.config.ts` (V02-PLAN 67, 69, 74). Every slice added the same PW_PORT line at different offsets, and git's clean auto-merge kept both copies, which would have broken every e2e run. After each merge, check `grep -c "const PORT"` = 1 (`WT/scratch/pwport-note.txt`).
  - Root fix: an edit every slice needs lands ONCE on the base branch before branching. Never ask N slices to make the same edit.
- **Guessed ids:** e2e guessed `battle-focus` where the shell used `focus-toggle` (a318097). Put future ids in the frozen `testids.ts` up front.
- **CSS left in a harness:** `gear.css` was imported only by the harness, so every gear sheet was unstyled in the app (625a554).
- **Ctx shape drift:** raid.mjs expected `bestFloor` as a function and clan members as objects, so every real raid Horn would have had hpMax 1. Found only by INT-SERVER's boot test running the real serve, raid and pvp together (V02-PLAN 79).
- **A never-exported function:** serve.mjs called `mod.ratings()`, which pvp.mjs never exported, so the duel board showed 1000 for everyone (V02-PLAN 77). A boot test that hits every endpoint catches this class.
- **Two slices writing the same schema:** the profile titles in int-core and identity's `ident` collided. Pick ONE owner at once (V02-PLAN 78).
- **Global CSS class collisions** (`.dot`, `.ghost`) between new components: namespace classes per component (V02-PLAN 56).

## Messaging running agents
- The orchestrator relays decisions and contract changes to running slices (V02-PLAN 76, 77, 79): "merge integrate now", "take integrate's tools/serve", research findings for each owner. Mechanism: PLAUSIBLE that this used SendMessage; the record does not name the tool.
- Keep each relay short and file-anchored (path:line, commit). Log it in the plan so a compaction does not lose it.

## What made it slow, and the fix
| Slowdown (evidence) | Fix for next time |
|---|---|
| Machine queueing: 10 slices waited on one browser slot behind a long music GPU job (V02-PLAN 46, 14:20 note); the 4173 port serialised every e2e run machine-wide (51) | Size `heavy.mjs` slots to RAM and CPU from the start; give each job a unique `PW_PORT` from day 1 ([[projects/game-dev-playbook/03-tooling]]) |
| A one-slot gate while the GPU worked; the gpu→heavy nesting deadlock left art2 with 0 raws for about 2 h (63) | GPU jobs take only the GPU lock; browser slots drop to 2 while the GPU is busy; reserve GPU windows in the plan |
| FIFO starvation: identity waited 30+ min while panels2 re-grabbed slots (73) | Ticket queue (FIFO) |
| Late art: placeholders shipped, and a blank WHITE ally appeared (88 D3; 715a5d7) | Run the art pipeline from hour 1 at final sizes; never render a blank (fallback chain: real art → older art → tinted initial) |
| Late eye-checks: overlap, stacked name tags, skating sprites and tiny desktop units were found by Hunter or by the orchestrator at the end (7, 81, 88) | vqa sheets plus a human-style read after EVERY merge ([[projects/game-dev-playbook/05-qa]]) |
| Scope mid-build: about 90 orders, with new slices opened during wave 1 (8, 16, 17, 24, 37, 40, 47, 59) | An intake rule: an order goes to the slice that owns its files, or to a NEW slice of new files; no re-brief of a running slice unless it owns those files. Log every order verbatim with a dated decision |
| Desktop added late: crew about 80 px at 1920x1080 (81) | Phone + desktop sizes in the gates from hour 1; units sized by battle height |
| Orchestrator clock drift: V02-PLAN says "13:35" for `.gpu_ok`, whose mtime is 05:21 CST; "19:05" for `INT-CONTRACT.md`, whose mtime is 07:20 | Stamp log lines with real `date` output, never an estimate |
| A scripted multi-replace shipped half-applied: `aheadOfMe` was undefined, and every new heavy job died for about 10 min (73) | Assert each replacement's count, then RUN the tool on a real job, not just `node --check` |

## Resume after compaction
One plan file per version (`WT/NIGHT-PLAN.md`, `WT/V02-PLAN.md`) holds the status checkboxes, every order verbatim, the decisions and the merge state. It is the resume point. Keep it outside the repo, in the worktree root.
