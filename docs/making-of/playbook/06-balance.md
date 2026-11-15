---
title: Game-dev playbook 06 — balance (sim, gates, re-tune loops, economy patterns)
domain: projects
tags: [game-dev, playbook, skyreach, balance, simulator, economy, idle]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/06-balance
---

# 06 Balance

Shorthand: [[projects/game-dev-playbook/00-index]]. Sources: the gates file, the plan (§3 and §14), the `game/sim/*` files, `WT/V02-PLAN.md` (AT, AB and GD gates; items 68 and 86), `WT/scratch/research/lanes.md`, `WT/scratch/oss/oss-out.md`.

## The sim (game/sim/)
- **Files:** `run.ts` (gates + report), `bot.ts` (player profiles), `pool.ts` + `worker.ts` (worker_threads pool, about 4 profiles × 20 seeds in parallel), `jobs.ts`, `gear-econ.ts` (a 30-day economy sim, active vs idle).
- **Profiles:**
  - Active: 5 taps/s, abilities when ready, a best-value buy every 1 s;
  - Idle: 0 taps, the same routine every 60 s;
  - Casual: sessions;
  - Failer: keeps auto-buy off.
  Every class runs, once classes exist.
- **Output:** each gate prints PASS/FAIL with its measured number per seed, and any FAIL exits non-zero.
- `--quick` for iteration; knob overrides; a forkable RNG for lookahead tests.
- **Prerequisites** (plan D3 and D4):
  - `core/balance.ts` is the ONLY home for numbers, formulas, names and text, so the sim tunes one file;
  - ONE time rule, `engine.elapse(s, seconds, rng)`, serves the live loop, resume, the test hook and the sim.
- The OSS read found none of five open-source idle games ships a gate or bot simulator. This is ahead of the field (oss-out.md, "Balance tooling").

## Gates that worked (each written before the build)
- **G3:**
  - first floor-20 in 8-15 simulated minutes (Active);
  - no stall > 3 min without a new best in the first hour;
  - the second climb reaches the old best in ≤ 50% of the first climb's time;
  - no NaN or overflow over 1 simulated idle week.
- **G3c-h (classes, boons, units, abilities, pet):**
  - classes within ±15% of each other;
  - every unit, boon and ability measurably matters;
  - 178/178 gate lines passed in v0.1 (8fea5f5).
- **AT1 (active play matters):**
  - Active reaches the same floor 2-3x faster than Idle in hour 1;
  - taps ≥ 40% of Active damage;
  - at par, crew-only LOSES a Guardian and Active wins.
  - Result (d0cc887): pace 2.24-2.80x, taps 62-66%, Active wins first try 97-100%.
- **AT2 (Hunter's death rule):** Idle-only at par dies, then settles at a holding floor with no death loop. Active re-reaches the knockback floor within 2 min.
- **AB1 (auto-buy attribution):**
  - levels = event levels; gold = Σ cost;
  - no other unit changes;
  - no affordable buy left unbought outside the save-for rule.
- **GD1 (Guard):** unit tests on every window boundary. A NON-blocking Active player still progresses at par; the skilled-vs-unskilled ratio is reported (1.00-1.04x at par, so maybe reward PERFECT more later).
- **G9.4 ruling (sim vs bot):** compare against the sim's 20-seed MEDIAN ±10% AND the [min, max] range, never against a single seed, which is noise.
- **A FAIL is reported, not softened:** G11.1, casual Seeker reached 8 floors vs 9 required, an integer-resolution issue (V02-PLAN 68).

## Re-tune loops
- **Convergence rule** (plan §3, risk 1): every knob lives in balance.ts, and the sim prints per-seed numbers. If the gates do not converge, stop and escalate with the data; never loosen a gate.
- **v0.2 INT-CORE re-tune**, after merging 6 systems:
  - pass 1 (f5b7909): script damage normalised, regen by foe worth, Guardian HP 2.2/1.5;
  - pass 2 (24f2722): damage normalised over a whole fight, phases 2-3; crew-alone survival counts Guardian KOs.
  - Every gate stays green. The final numbers are NOT yet verified.
- **Bot re-check:** `npm run playtest`, which also rotates the ally pair and Guards by the skilled rule (7648a5e).
- **Migration fairness:** a save migration that nerfs a returning player (the roster migration dipped power ×0.58) gets a REFUND, here the gold spent on benched allies, so there is no post-update nerf (V02-PLAN 64).

## Economy patterns that held
- **Cost** `base · 1.07^level`; damage ×2 every 25 levels (milestones); the best-value buy is highlighted; buy x1 / x10 / Max.
- **Prestige currency on a fractional exponent:** Sparks = `floor((runGold/1e3)^(1/3))`, using `Math.cbrt`. Trap: `Math.pow(64, 1/3)` floors to 3 (plan §1).
- **Every fail pays:** a Guardian fail drops one floor and pays Embers from the damage dealt. Prestige unlocks BEFORE the first wall.
- **Prices in "minutes of current income"** (V02-PLAN 86), so a sink scales with progress. Gold is THE main currency and feeds every system:
  - unit levels, pet training, an enchant fee, socket opening, cache levels;
  - an ally recruit/swap fee, the Atlas reroll, a gold summon banner (Common-Rare only);
  - clan donations, quests that spend gold, attribute respecs (the first is free).
- **Floor Bounty** on every floor clear (boss ×3, mini-boss ×2), shown in the FLOOR CLEARED tally. The bounty offsets kill gold, so the gates hold.
- **A scarce rare currency** (Skyhearts): set login days, the 1st of the month, big trophies, first stage-boss kills. Featured summons cost Skyhearts only.
- **Boss HP rhythm:** about 4x at x5 floors (mini-boss) and 8x at x0 floors (boss). This echoes the public datamines' 2/3/4/5/8 cycle (lanes.md L1). A 30 s Guardian timer; a stun pauses it.
- **Taps are not rewarded for raw speed:** counted taps are capped at 15/s with a burst of 3 (e95bac2, from the GCAP talk).
- **Plain JS doubles plus a computed content horizon** instead of a big-number library: HP growth of 1.17-1.4 per floor stays under 1e300, and guard tests make the bound explicit (plan D2). The codec rejects values beyond the horizon.
- **Offline:** a closed-form plan (deterministic and instant), capped at 8 h (upgradable to 24 h), paying 0.5x of idle DPS. Floors climbed while away are capped at the best floor.
- **Dark patterns refused:** no streak reset on daily rewards (a cumulative 28-day calendar plus lifetime milestones), the odds shown per item, pity that carries over, no real money ("Dark patterns we refuse" in `WT/scratch/research/teardown.html`).
