# Skyreach night shift (2026-11-13 → morning). Hunter's order: game COMPLETELY done; the morning message is
"all done sir, here is the link for the test". Do everything myself on my own recommendations.

Branch flow: feature slices → `integrate` (worktree C:/Users/Hunter/games/idle-climber-wt/integrate) → main at the end.
Heavy jobs: `node C:/Users/Hunter/games/idle-climber-wt/heavy.mjs <job> -- <cmd>` (≤ 2). GPU: tools/gpu_guard.py (idle ≥ 10 min).

## Status
- [x] Core (A), battle (B1), UI (B2), e2e (C) merged to integrate; e2e 134/148 → fixes G4b.11, CSS perf, G4.3/G4.6 specs.
- [x] Playtest bot G9 merged (f3610c4): UI ≈ sim within 2.3%; Active 60 game-min in 4.6 min real, 0 errors.
- [x] Host: tools/serve/serve.mjs (passcode gate, hardened; secret in idle-climber-wt/serve-secret.json; vault masked).
- [x] Classes + dragon merged (integrate 8fea5f5). G6: antialiasGL off (76493f4) → ~24.5-26 ms on a quiet PC; JS/frame ~1 ms; a blank WebGL
      page = 16.5 ms floor; noise ±3 ms; GPU art run confounds it. Re-run G6 3x on a QUIET GPU at the end. Contract 0fea232 (core/gfx.ts, DEV_PARAMS).
- [~] 19:40 launched: slice-fx (flagship: G4e FX + feel.ts layout bugs + no backdrop blur), slice-ui (implementer: Settings sheet,
      gfx store, dev params/panel, toast/Overdrive/list-row/overlays fixes, pin rscale=2 in g7), red-team exploit pass (scratch/red).
- [x] 20:25 slice-ui MERGED (2c8f973): Settings sheet, gfx store, dev mode (skyreach.dev.* keys), dev panel, 4 layout fixes; 155 pass.
- [x] Host hardened + per-player cloud saves (f1db46e, e2bea59; tools/serve/serve.test.mjs 24/24). Watchdog task scripts e2bc357 (register at the end).
- [~] slice-core (implementer): engine NaN/hang/breathIn/basecamp fixes. slice-save (flagship): cloud client, two-tab, import undo, backups, clock hw.
- [ ] Art: picks applied (45); pass 2 prepped (class looks, dragons, regen guardian-08/09/12 + orbit far/mid) → run overnight.py again after pass 1, re-curate those ids.
- [x] 21:30 ALL slices merged in integrate (core 941cda7, fx 19a7a8a, save 8429707, art d3fc639). e2e 176 pass (only G8.1 pre-art), classes 32/32,
      faults 9/9 caught + control green, G8 9/9 with art, check.mjs OK 12.85 MB. Art passes 1-4 done + curated; GPU override REMOVED.
- [~] 21:40 bg seam fix (FX agent, slice-bgfix: art far/mid TileSprite wraps vertically at high altitude), blue-verify G5 + risky code,
      playtest matrix running. THEN: G6 3x quiet, merge bgfix, final e2e, main, host task, external test, report.
- [x] ~22:30 bg seam fix + small-screen layout merged; blue-verify SHIP-WITH-FIXES → all 4 fixes done (d976aaa); offline art precache + <img> loader
      (G4b.7 64/64). Playtest matrix 7/7 PASS (classes floor 66-69). Final full e2e rerun in progress.
- [x] DONE ~22:50: main 0b58a42 pushed + built; Skyreach task live (URL in skyreach-host/current-url.txt); external tests pass (local +
      Netcup, logged-out gated, login + cloud PUT 200, live WebKit play 0 page errors); keep-awake to 14:00; report
      https://claude.ai/artifact/2fk8pE1vUc99Lxh2aY69bD; /save done. G6 = proxy-only FAIL, recorded in gates doc.
- [x] (was) NEXT: G6 3x quiet → main ff (discard main's local .gitignore line first) → npm ci+build in main → register-task.ps1 →
      keep-awake to 14:00 → external unauth test via tunnel + Netcup → report Artifact → message Hunter.
- GPU override tools/.gpu_ok (removed 21:28) 19:20 on Hunter's 'run what you want' → REMOVE when the art+music run finishes.
- [ ] Art run (slice-d): about 70/134 at 18:19, then music. → curate (vision pre-pick), merge slice-d, check G8, look in-game per band.
- [ ] Class art (4 climber looks) + dragon stages (3), once the ids exist in assets.ts → queue pass 2 → curate.
- [ ] Polish slices after the classes merge:
      (a) battle FX: G4e glow/bloom/lighting/weather/hit-stop/band rise, flash-safe counters
      (b) UI: Settings sheet G4e, dev/test params (?speed ?floor ?class ?gold, a hidden dev panel), layout bugs:
          crit floaters overflow the right edge and overlap; the altitude banner covers the HP bar; list rows clipped; the
          Guardian plate overlaps the damage number; the Embers toast sits over the boss; the Overdrive label is clipped
- [ ] Exploit lane (red-team + playtest exploits) on the merged build; fix findings.
- [ ] Final: e2e full (4 projects) + test:faults + sim + playtest matrix (every class) + G7 frames → blue-verify + G5 review
      + check.mjs; update the scorecard; integrate → main; build; serve + cloudflared quick tunnel; morning report Artifact.
