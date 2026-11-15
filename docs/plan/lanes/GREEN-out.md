# GREEN lane: build and self-test Skyreach v0.1 (2026-11-13)

Thesis: the danger is tests and sim sharing the builders' blind spots. Build a headless core first, observe via state and events, keep pixels for a frozen few. V = verified this session; A = assumed.

## Ranked recommendations

**1. Spine first, then fan out. Not 3 slices on a frozen api.ts.**
Phase 0, one builder: `src/core` (state, commands, tick, events, Rng, Clock, codec, `__sky` hook), unit tests, `npm run sim`; G1-G3 green under node, no Phaser imports. Phase 1, parallel: Phaser scene; DOM shell; an independent test author writing e2e and the planted-fault harness from the gates and hook contract only. Phase 2: integrator runs all gates.
Why: the contract is running, tested code; independent tests do not share the builder's bugs (G4.10). Cost: a serial prefix (A: core is the smallest part). Evidence: design-doc:93-102 lacks a Climber base cost; a types-only freeze cannot freeze it and the sim cannot run (V). PC rule (max 2 browser jobs): `workers: 1` plus a lock file. Effort: core M, rest L in parallel.
Wrong if: UI keeps forcing core changes, or the cousin demo needs a greybox today (then one builder).

**2. Purity contract.** Core imports no Phaser or DOM. `Clock.now()` and `Rng` (sfc32 state lives in the save, so restore replays identically) are injected. `advance(s)` runs fixed 50 ms steps: sim, tests and live loop share one code path at any fps. Cosmetic randomness uses a second RNG, so visuals never perturb the sim. A typed event ring (kill, crit, floorClear, guardianFail, boon, reforge, offline) is the e2e oracle. Effort S.

**3. Numeric traps, fix before writing G2.** `floor(pow(x,1/3))` fails on 997 of the first 1000 perfect cubes in Node 24 (`pow(64,1/3)=3.9999999999999996`); `Math.cbrt` is exact on all 1000 (V). break_eternity `pow(1/3)`, `root(3)`, `cbrt()` miss 714/1000; Decimal cbrt plus integer correction still misses 363/1000 because `div(1e3)` is inexact (V). So levels, floors, Sparks are plain integers; Sparks = `Math.cbrt` plus `while((s+1)**3<=x)s++` below 2^53, Decimal only above (1e30 gives 1e9, V). G2 adds cube boundaries (k³·1e3 and one below). Effort S.

**4. DOM for all text, floating numbers included.** Phaser 4.2.1 `GameConfig` has no `resolution` key (phaser.d.ts) and Text forces resolution 1 (src/gameobjects/text/Text.js:248-251): blurry at DPR 3 unless each Text sets it (V). Use DOM (transform/opacity only, pooled, ≤ 6 live) for rolling total, crit callout, gold pops; canvas for art. Overlap tests become `getBoundingClientRect` maths. Canvas backing = css × min(dpr,2) under `Scale.FIT` (probe: 804×800 backing for 402×400 css, V). Effort S.

**5. Test the canvas by state, not pixels.** The scene publishes `renderModel()` (enemy pos, hp and timer fractions, flash, shake) from the state it draws. Pixels: one "not blank" check, at most 6 `toHaveScreenshot` shots of a frozen scene. `game.loop.sleep()` made two screenshots byte-identical while running ones differed (V probe). Also `animations:'disabled'`, fonts ready, seeded restore. Baselines are per-platform, so Windows-local only. Effort S.

**6. Pyramid on installed tools.** `node --import tsx --test` works (V: Node 24.22.1, tsx 4.23.15). Seeded property tests (2000 random command sequences; no NaN, gold ≥ 0, floor ≤ best) and metamorphic tests: advance(a)+advance(b) = advance(a+b); save→load→advance = advance; same seed, same event-log hash; offline in [0, cap]. Sim: 20 seeds per profile, p5-p95 inside the gate window; ±20% sensitivity on HP growth, cost growth, crew DPS. Parity: replay the bot in-browser; state hash must equal Node's. Effort M.

**7. E2E, with emulation limits stated.** Context = iPhone 17 descriptor (coreBundle.js:29933-29946: DPR 3, isMobile, hasTouch) with viewport 402×874. Probe here (V): DPR 3, pointer:coarse, WebGL2, `touchscreen.tap` reaches Phaser pointerdown. NOT emulated (V): `maxTouchPoints`=0 (use pointer events), safe-area env()=0px, `navigator.standalone` undefined, GPU string "Apple GPU" (not a real iPhone GPU). So: `--safe-top/--safe-bottom` CSS vars with `?safe=47,34` (A values); static iOS lint (viewport-fit=cover, `touch-action:manipulation`, `user-select:none`, manifest standalone).
Time exploits: `page.clock.install()` fakes Date and rAF (types.d.ts:20805); `fastForward('08:00:00')` is "laptop lid closed" and drives the real offline path; `setSystemTime(past)` gives backward clock. Assert: backward pays 0, 30 days pays exactly cap, double resume (pageshow + visibilitychange) pays once, timezones agree, throwing localStorage survives. `clock.runFor` stepping Phaser's rAF deterministically is UNVERIFIED.
Perf: rAF delta is display-bound (animated test scene 14.7 ms avg, V), so also export `update()` ms and jank (>50 ms) counts; stress in Chromium with 4× CPU throttle (A). Effort M.

**8. Feel metrics (bot over the event log; A thresholds; fail the build).**
- First kill ≤ 3 s and ≤ 10 taps (3 taps/s); first affordable buy ≤ 15 s.
- Dead-time (no kill, floor-clear, affordable-buy, ability-ready, boon) ≤ 10 s active to floor 25; ≤ 20 s idle, first 10 min. G3.1 implies 5-9 s per kill, so sub-rewards (gold pops, affordable pulse) are required.
- Floor time ≤ 4× median of ±3 neighbours; an affordable buy every ≤ 45 s.
- Numbers: pair overlap ≤ 10% of smaller box; zero overlap with HUD rects; total ≥ 18 px, crit ≥ 28 px; dwell ≥ 400 ms.
- Targets ≥ 44×44 CSS px, gap ≥ 8, centre `elementFromPoint` is itself, every tab at 375×667.
- pointerdown to hit event in one task; flash by next frame. Effort S-M.

**9. Real device, free.** No Trust prompt, no Mac inspector. Run `vite build && vite preview` through a `cloudflared` quick tunnel (installed, V) to get HTTPS on the phone; service workers need a secure context, so LAN http cannot test offline (PLAUSIBLE, not fetched). Ship a day-1 `/probe.html` and Menu "Copy debug report" (UA, DPR, rAF p95, `update()` ms, safe-area, standalone, last 50 events, errors) that Hunter pastes back. Answers research risk #1 (iPhone fps). Effort S.

**10. CI-lite on Linux, PRs only.** tsc, build, unit, sim, functional WebKit e2e (no screenshots), `workers:1`, cancel-in-progress, cached npm and browsers. About 7 min × $0.006 = $0.04 per run (A timing); $12 buys about 285 runs; 40 a month is about $1.7. Catches CRLF and case-sensitive imports Windows hides (A); a referee an agent cannot fudge.

## Reject "3 slices + frozen api.ts" unless it has
1. An executable reference core plus contract tests every slice passes from day 1 (units, event order, tick ownership, Decimal serialisation are semantics, not types).
2. An independent test author.
3. `__sky`, Clock, Rng inside the contract.
4. One owner for amendments (version constant asserted in e2e); zero `as any` / `@ts-ignore` at merge.
5. An integration owner; daily merges with smoke e2e.
6. A sim importing the same core.
7. A lock capping browser jobs at 2.
8. The Climber cost resolved.

## Minimum test kit
1. `npm run build` exits 0; grep `as any|@ts-ignore` = 0.
2. `node --import tsx --test`: cost, milestones, Sparks cube boundaries, codec, offline cap, week-idle no NaN.
3. Seeded property and metamorphic suite: invariants, replay, step-size independence.
4. `npm run sim`: 2 profiles × 20 seeds, G3 plus ±20% sensitivity; non-zero exit on FAIL.
5. Feel suite from the event log (sim and browser): first kill, dead-time, floor spikes.
6. Playwright WebKit iPhone context, 3 viewports, `workers:1`: G4.1-9 via `__sky` state and events.
7. `page.clock` pack: lid-closed, backward clock, double resume, throwing storage, timezones.
8. DOM audits: overflow, 44 px targets, number overlap, iOS CSS lint, a screenshot per tab.
9. Automated mutants (≥8 one-line patches on a temp copy): each check family goes red.
10. G6 frame stats; real-device probe via cloudflared; CI-lite repeats 1-4.

---
## Orchestrator re-check (2026-11-13)
- ✅ `Math.floor(Math.pow(n**3, 1/3))` is wrong on 997 of 1000 perfect cubes in Node 24; `Math.cbrt` is wrong on 0 of 1000. ⇒ Never use `pow(x, 1/3)`.
- ❌ **OVERRULED: "Phaser 4.2.1 forces Text resolution to 1".** `src/gameobjects/text/TextStyle.js:778` sets `this.resolution = value`
  with no clamp, and `skills/text-and-bitmaptext/SKILL.md:330-337` documents `resolution: 2` / `setResolution(window.devicePixelRatio)`.
  Canvas text can be crisp. DOM text for the UI panel still wins on testability; damage numbers may live on canvas
  (resolution = min(DPR, 2)) or in the DOM, whichever is the planner's call.
- ✅ `cloudflared` 2026.10.1 is installed at `C:/Program Files (x86)/cloudflared/`.
