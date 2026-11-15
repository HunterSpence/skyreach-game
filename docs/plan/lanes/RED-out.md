# RED lane: pre-mortem on design doc v0 + gates (red-team, claude-sonnet-5-5, 2026-11-13)

Orchestrator re-check (2026-11-13):
- ✅ **Sparks are tiny, then run away.** Run gold through floor 20 with the doc's numbers = 4,062 ⇒ Sparks = 1. Floor 30 → 2, floor 50 → 7, floor 100 → 106 (python, doc formulas).
- ✅ **The Idle profile deadlocks.** The doc gives no starting gold and no free unit, and crew costs gold that only kills give (design doc §Core loop, §Numbers).
- ❌ **OVERRULED: "`import Phaser from 'phaser'` fails".** `node_modules/phaser/dist/phaser.esm.js` ends with `__webpack_exports__default as default`, and the README shows `import Phaser from 'phaser'`.
- ➕ **Found while checking:** Phaser 4.2.1 ships `node_modules/phaser/skills/` (28 agent guides: v3-to-v4-migration, v4-new-features,
  filters-and-postfx, particles, scale-and-responsive, input…). The v4 changes are confirmed there: preFX/postFX → `filters.internal/external`;
  `setTintFill()` removed → `setTint(c).setTintMode(Phaser.TintModes.FILL)`.

## Findings (severity · scenario · cheapest fix)
1. **CRITICAL: the first 60 s lose side by side.**
   - Placeholder vector art and no art pass in v0.1. His pixel art is high quality.
   - Our Guardians are unnamed and have no MAIN/MINI tag.
   - No "+gold" floater and no floor-cleared banner in our feel targets.
   - Two of four tabs are empty at minute 1, and there is no sound.
   - **Fix:** pull a minimal art + SFX pass and per-kill/floor-clear feedback into v0.1, and add a scripted 60-s gate (first buy ≤ 10 s,
     feedback on every kill, every tab non-empty) reviewed against a rubric.
2. **CRITICAL: the balance gates are wrong.**
   - The Idle profile (0 taps) cannot start.
   - The doc's numbers reach floor 20 in about 46-63 s, not 8-15 min (RED sim, ASSUMED crew DPS = base·level·milestones).
   - The Active bot is superhuman.
   - **Fix:** a starting unit or gold; a **Casual** profile; pacing gates (first Guardian ≤ 90 s, ≤ 1 empty tab at 60 s).
3. **CRITICAL: the prestige math.**
   - Sparks = 1 at floor 20 (worth about 0.6 floor).
   - It compounds into a runaway: ×11 → ×324 → ×18.8k → ×2.2M over 5 runs, because Sparks multiply gold, which feeds the cube root.
   - G3.3 passes vacuously. Sparks are also the tree currency, and it is undefined whether spending them reduces the multiplier.
   - **Fix:** base Sparks on best floor (or gold ÷ current multiplier); gate the Nth-Reforge multiplier ratio in [1.5, 4]; add a content-horizon gate.
4. **HIGH: 7 spec holes.**
   - The holes: crew DPS(level), Climber base cost, Embers formula, ability unlock floors, Boon stacking, the "best value" definition,
     and the Guardian re-challenge rule.
   - **Fix:** freeze a `balance.ts` with every formula. The core is the only home; UI previews import it.
5. **HIGH: the platform promise is untested.**
   - No manifest or service-worker gate.
   - Playwright WebKit shows `env(safe-area-inset-top)` = 0, display-mode standalone = false, and innerHeight 681 rather than 874 (a real Safari tab is about 402×681).
   - The renderer type isn't asserted.
   - **Fix:** add 402×681; make safe-area insets CSS variables tests can override; add a manifest + SW gate; assert WebGL; test `WEBGL_lose_context`.
6. **HIGH: no haptics on iOS** (`navigator.vibrate` unsupported), **and no way to see iPhone errors** without a Mac.
   - **Fix:** a `?perf=1` overlay with p50/p95/p99 frame time and an error log with a copy button. Replace haptics with shake + audio.
7. **HIGH: the e2e exercises the test hook.** G4.4/G4.8 are forced by the hook, and the assertions are only "> 0".
   - **Fix:** `page.clock`, real timer expiry, `visibilitychange`/`pagehide` resume, exact values from the core, no `force:true`, a planted fault per family.
8. **HIGH: the perf gate is meaningless for iPhone** (a 25 ms average on desktop WebKit).
   - **Fix:** p95 ≤ 16.7 ms on the phone via the overlay; a 10-min soak; watch for Decimal GC hitches.
9. **MED: Embers can be farmed by failing Guardians on purpose.**
   - **Fix:** pay once per Guardian per run, proportional to the HP removed; add a "Failer" bot gate.
10. **MED: the screenshot and originality gates aren't checks.** Add a not-blank pixel check plus a vision or human review, and a side-by-side originality checklist Hunter signs.
11. **MED: Phaser 3 habits** (pipelines, BitmapMask, setTintFill, postFX).
    - **Fix:** point every builder at `node_modules/phaser/skills/v3-to-v4-migration`; grep gate for `postFX|preFX|BitmapMask|setTintFill|Pipeline`.
12. **MED: saves.** A Safari-tab save is separate from the Home Screen app's.
    - **Fix:** an "install first" prompt, `storage.persist()`, a two-key verify-then-flip write, save on `pagehide`.
    - A LAN http URL is not a secure context ⇒ use a pure-JS checksum, not `crypto.subtle`.
13. **MED: other traps.**
    - Audio needs a first-tap unlock, and the silent switch mutes Web Audio.
    - Cap DPR at 2 for particles.
    - Keep hot loops on plain numbers until ~1e300 (Decimal cost is PLAUSIBLE).
14. **MED: parallel drift.**
    - The stub must be the real core with trivial constants, built first.
    - Feel lives in one `feel.ts` with one owner, plus a single integrator pass.
    - At most 2 test jobs at once on this PC.
15. **LOW: the clock-forward offline exploit.** Accept it for 2 trusted players; clamp backward jumps to 0.

## Must change before building (RED's ranked list)
1. A frozen `balance.ts` (the 7 formulas); the core is the only formula home.
2. Fix Idle, add Casual, add the 60-s pacing gates.
3. Rework Sparks; gate the Nth-Reforge ratio and the content horizon.
4. A minimal art + SFX pass and per-kill feedback in v0.1; named Guardians with a tag.
5. Platform gates: manifest/SW, 402×681, safe-area variables, WebGL assert, context loss.
6. The `?perf=1` overlay + error log; a p95 device gate.
7. E2E with `page.clock`, real timers, exact values, a plant per family.
8. The real headless core first; the Phaser 4 migration guide pinned in prompts with a grep gate.
