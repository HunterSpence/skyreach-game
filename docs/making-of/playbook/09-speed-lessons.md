---
title: Game-dev playbook 09 — speed lessons (next game, do X from hour 1) + Hunter's taste
domain: projects
tags: [game-dev, playbook, skyreach, lessons, speed, taste]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/09-speed-lessons
---

# 09 Speed lessons

Shorthand: [[projects/game-dev-playbook/00-index]]. Ranked by the time each one would have saved on Skyreach. Evidence is cited as V02-PLAN item numbers and commits.

## Next game: do X from hour 1 (ranked)
1. **Write Hunter's taste list into the design doc as gates before any code.** Most of v0.2's ~90 orders were taste gaps in v0.1: floating units, no enemy attacks, tiny desktop units, calm music, big banners (orders 1, 2, 6, 9, 36, 81).
2. **Ship a day-1 scaffold kit on the base branch:**
   - frozen contracts (`api.ts`, `assets.ts`, `testids.ts` with the future ids);
   - `PW_PORT` in `playwright.config.ts`; a test hook, `?perf=1`, planted-fault seams;
   - the vqa harness; `heavy.mjs`, `gpu.mjs` and `cpucap.py`.
   This removes the 3× PORT duplication, the guessed ids and the machine-wide 4173 queue (67, 69, 74, 51; a318097).
3. **Stand up the permanent staging host on day 1** (Docker + deploy/rollback + backups + per-player cloud saves + `/__time`). The quick tunnel cost a new-origin save migration and a whole cutover (07).
4. **Eye-check every build:**
   - read the vqa sheets AND live fight frames at one phone size and one desktop size after every merge;
   - never claim "done" on green tests alone (orders 7 and 88: 9 defects no check caught).
5. **Lay out phone AND desktop from hour 1:**
   - size units by battle height (crew 24-30%, enemies 26-32%, elites 36%, bosses 55-65%; ground at 76-80%);
   - desktop = a full-viewport fight with pop-up drawers (orders 32, 81).
6. **Run the art pipeline from hour 1 at final sizes** (DPR 3 × the zoom) and book GPU windows in the plan.
   - Never render a blank sprite (fallback chain: real art → older art → tinted initial).
   - Late art caused placeholders, the white ally (D3) and 160 px crew upscaled at Focus (61, 63, 88).
7. **Finish research before the slice plan:**
   - the teardown, video lanes (`video-watch`), game-feel talks and the OSS read go BEFORE the plan;
   - in v0.2 they landed mid-wave, and every finding had to be re-briefed to running slices (20, 34, 41, 48, 49, 62).
8. **Publish an integration contract** (state, view, events, engine API, ownership, merge order) before any parallel builders, and have the core owner push types within 30 min (75, 76).
9. **Gates before code, never softened**, with the sim + playtest bot + planted-fault control running from the first core commit. "Done" becomes machine-checkable, and a re-tune is a loop, not a guess (gates file; 68).
10. **Use a scope-intake rule for mid-build asks:**
    - log each order verbatim with a dated decision;
    - route it to the slice that owns its files, or open a NEW slice of new files;
    - batch the rest into the next wave instead of re-briefing running slices (the V02-PLAN pattern).
11. **Add a cross-module boot test** (the real server + every module, every endpoint) to any slice set that touches the server. It found the raid hpMax-1 bug and the missing `ratings()` export (77, 79).
12. **Stamp the log with real `date` output.** The orchestrator's clock drifted 8-12 h from file mtimes (02-orchestration).
13. **Treat your own tooling as code:** after a scripted edit, assert the replacement counts and run a real job (73).
14. **Keep a frozen fixture of the real previous save** from the first release and use a migration chain; refund any nerf a migration causes (45, 64; 00d6246).

## Hunter's taste (standing; copy into every new design doc)
- **QUALITY FIRST:** high graphics on nice iPhones and laptops. Optimise how things are drawn (pooling, atlases, culling), never by making things "crazy small" or cutting effects (`WT/PERF-BUDGET.md`).
- **Visible action is the highlight:**
  - enemies actually attack; distinct moves per boss;
  - telegraphs, animations and "cool movements";
  - groups of enemies, not one guy; labelled mini-bosses and bosses;
  - no DOM over the combatants; the battle takes ≥ 45% of the phone viewport (order 60).
- **Big units, especially on desktop:** "the models dont get larger theyre way too small on full screen" (81).
- **Juicy numbers:** hit-stop, flashes, a floor-clear tally with count-ups, crits that pop. Readable, never piled up.
- **Grounded units:** nothing floats unless it is clearly a flying creature (order 1).
- **Compact UI:** small banners so more rows fit (PA2: ≥ 5 upgrade rows at 402x874); no overlap anywhere; "not cluttered … look cool".
- **Audio:** adrenaline / modern hybrid adventure, not relaxed; measured ≥ 135 bpm; several music styles to pick from.
- **Active play matters:** idle-only should lose at par; the block is hard to master but fair.
- **Expected extras:**
  - a real title screen with a build/version line;
  - FPS as one number top-left, on by default;
  - a normal-game Settings menu (graphics, audio, accessibility);
  - leaderboards with podiums and portraits; clans, raids and PvP.
- **Money and platform:**
  - no paid Apple account: a Home Screen web app + laptop Chrome, cross-play by name;
  - free or cheap hosting on our boxes.
- **The bar:** "way better than my cousin's game". Original names, art and strings, always.

## What went right (keep)
- One plan file per version holding every order verbatim plus decisions: survived compactions and parallel relays.
- Core first, alone; e2e written from the contracts by an independent author.
- Machine gates (heavy/gpu/cpucap) let about 16 slices plus a GPU job share one PC below 95% CPU.
- Pure modules + host interfaces made 7 slices merge with 0 conflicts in one pass (06:12, V02-PLAN 58).
