# Skyreach vs the reference game: scorecard

Bar (Hunter, 2026-11-13): "10x better than my cousin's: better functionality, testing, abilities. **Not cluttered.** It should
**look cool and good.**" Each row names what we ship and the check that proves it. A row is only ✅ when its check has passed.
Reference facts come from `docs/design/2026-11-13-reference-teardown.md` (mechanics only; nothing is copied).

## Where the reference is weak
| # | Reference (observed) | Skyreach | Proved by | Status |
|---|---|---|---|---|
| 1 | Hard wall at floor 70; prestige locked until floor 100; ~3 min of failing the same boss | Reforge before the first wall; every Guardian fail pays Embers; the coach names the best next buy; auto-retry | G3.1, G3.2 (≤ 180 s with no progress, all-time best), G3b.3, G4.4 | ✅ sim + e2e (2026-11-13) |
| 2 | Damage numbers pile up over the HUD | One rolling total per enemy in a fixed lane; ≤ 6 floaters; crit callout; ≥ 18 px numbers | G4b.11, G7 (overlap + rubric) | ✅ e2e |
| 3 | Many empty systems at floor 70 (4 minigames at Lv 1, empty gear, locked star map) | Fewer systems, each feeding the climb from minute 1; locked things stay hidden until close (one teaser row) | G7 "no empty tab at 60 s", clutter budget | ✅ e2e |
| 4 | Minigames pull you off the main screen | No side screens in v0.1; everything happens on the climb | design | ✅ by design |
| 5 | Chat offline and cloud save failing on screen | Offline-first; the private host adds a per-player cloud copy that fails silently and never blocks play; two-tab guard, import confirm + undo, Backups screen | G4.7, G4b.4, G4b.7, save-safety spec, tools/serve/serve.test.mjs | ✅ e2e + host self-test |
| 6 | Dense, small UI; long lists cut rows off | Clutter budget below; ≥ 44 px targets; lists scroll inside their panel | G4.9, G4b.11, clutter gate | ✅ e2e |
| 7 | Weak late upgrade returns (3.25M gold for +0.6%) | Best-value badge from real value maths; milestones ×2 every 25 levels; auto-buy perk | G3b.2 (≥ 1 affordable buy at every return) | sim ✅ |
| 8 | 3 abilities + 3 locked slots that look like abilities | 3 abilities with glow when ready, a conic cooldown ring and clear locked states, plus Boons (pick 1 of 3) that change each climb | G4.5, G7 rubric | ✅ e2e |
| 9 | No self-testing visible (v0.9 preview) | Unit tests, a 20-seed balance simulator, Safari-engine e2e at 4 iPhone sizes, planted-fault proof that the tests catch bugs, a perf overlay, real-iPhone soak | G2, G3/G3b, G4/G4b, G4.10, G6b | ✅ all but G6b (Hunter's phone soak) |

## Where the reference is strong (we must match or beat)
| # | Reference strength | Skyreach | Proved by | Status |
|---|---|---|---|---|
| 10 | Consistent, good pixel art | Hand-painted HD art (Hunter picked Style A): 6 heroes with idle/attack/hit poses, 12 Sentinels, 12 named Guardians, 6 sky bands with 3 parallax layers | G8 + Hunter's pick of the candidates | ✅ G8 + check.mjs (vision pre-pick; Hunter's own pick still welcome) |
| 11 | Floor-cleared banners, floating gold | An altitude banner ("+12 m · Floor 13"), gold floaters drifting to the bar, shatter + slow-mo on Guardian kills | G7 machine checks | ✅ e2e |
| 12 | Named bosses with a tag | 12 named Guardians; Keepers have two cores and break open between them | G7, G4.5 | ✅ e2e |
| 13 | Best-buy hint | Best-value badge + auto-buy perk | G3b.2 | sim ✅ |
| 14 | Save backup code | Two-key verified save + export/import code + rival head-to-head card | G4.7 | ✅ e2e |
| 15 | Music and SFX | 8 original ACE-Step tracks (title, 6 sky bands, Guardian) with seamless loops + procedural SFX | G8 + device check | ✅ G8; ears on the phone pending |

## Clutter budget: "not cluttered, looks cool" (binding on B1/B2; checked by the clutter gate)
- **One focus per screen.** The battle area shows only the floor/altitude label, the enemy HP bar, the Guardian timer (Guardians only), the 3 ability buttons, the damage total and ≤ 6 floaters. No chat, ticker, badges or icons stacked on the scene.
- **Bottom panel.** One stat line (gold · tap · crew DPS), one next-goal line, then the active tab. Four tabs only: Climb, Boons, Summit, Menu.
- **List rows** hold a portrait, name + level, ONE stat line and ONE buy button. Secondary numbers (milestones, % of team) live in a tap-to-expand detail, not in the row.
- **Type.** At most 2 text sizes per row; nothing under 13 px; numbers ≥ 18 px; one display face + one text face.
- **Progressive disclosure.** Locked features stay hidden until close. Exactly one teaser row in the Climb list. No grey "LOCKED" tiles.
- **Look.**
  - Painted art on top; UI as dark glass panels (subtle blur + 1 px light border) on an 8-pt spacing grid, with generous padding.
  - One accent colour per sky band that shifts as you climb.
  - Motion only where it means something: hit, kill, reward, unlock.
- **Measured** (gate G7b below): in the 60 s frame at 402×874, ≤ 30 visible text nodes outside the scrolling list and ≤ 12 visible
  interactive controls outside it; no visible text node under 13 px; no two visible text boxes overlapping.

## Added on the night of 2026-11-13 (Hunter: classes, a dragon, graphics settings, testing parameters)
| # | What | Proved by | Status |
|---|---|---|---|
| 16 | 4 classes picked at start (Breaker, Captain, Seeker, Stormcaller), each with its own hand-painted look | sim 178/178 gate lines; playtest bot: every class reaches floor 66-69 in an hour, 0 errors | ✅ |
| 17 | Vesper the dragon pet: egg → hatchling → drake → sky dragon, breathes on its own | g4d specs 32/32 (with classes) | ✅ |
| 18 | Graphics settings: Auto / High / Balanced / Battery Saver / Custom; glow + bloom, lighting, weather per sky band, hit-stop, flash-safe lightning, reduce motion / flashing, colour-blind cues, text size | settings + fx specs, unit tests pin the preset table | ✅ |
| 19 | Testing parameters on the phone: `?dev=1&speed=10&floor=30&gold=1e6`, a hidden dev panel (7 taps on the build label), a separate dev save | dev spec (real save untouched) | ✅ |
| 20 | Robustness: forged/extreme saves, NaN, hangs, clock jumps, two tabs | red-team pass → fixes + tests that fail without them | ✅ |
