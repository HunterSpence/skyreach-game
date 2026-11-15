# Reference teardown: the cousin's beta (mechanics only)

Source: a 5:27 screen recording at 1206×2622 (iPhone 18 Pro class), 2026-11-13. I read 66 frames at 5-second intervals.
Rule: this file records **mechanics and weaknesses only**. None of the reference game's name, art, characters, monster names,
biome names, feature names or UI layout may be copied into ours. Its feature names appear here only so we can talk about them.

## What it is
A tap-plus-idle boss climber in the Tap Titans mould, in portrait. The top ~45% of the screen is the battle scene; the bottom
is a tabbed panel (Team, Power, Skills, a deep-floor mode, More). Version label "v0.9 preview". High-quality AI-style pixel art.

## Core loop (observed)
- **Floors with waves.** Each floor is a row of segments (mobs), and some floors end in a boss. Mini boss at x5 (e.g. floor
  65, 1.20M HP). Main boss every 10 floors: floor 50 = 603K HP, 60 = 1.71M, 70 = 4.87M. That is about 2.85x per 10 floors.
- **Boss timer** of 45 s (the mob timer looked like ~30 s). Fail ⇒ "Farmed: floor N-1 again · tap Fight when ready", the classic farm-below-the-wall loop.
- **Damage = TAP** (the main hero's per-tap damage, crit 8% for x5) **+ AUTO/s** (companions). "Taps while away: 2 a second" means some offline tapping.
- **Companions**: 3 hired (melee, archer, mage at floor 50); the next one unlocks at floor 80. Each levels up with a gold cost.
  Milestones double them: "x2 at Lv 125", "x2 + team +10% at Lv 25/50/75/100". A "BEST BUY" flag marks the best
  gold-per-DPS buy. Buy x1 / x10 / Max.
- **Active abilities**: 3 (damage, team buff, gold), plus 3 more slots locked until floors 75/125/175.
- **Biomes** change every ~10 floors (palette and background swap).

## Meta and prestige
- **Prestige ("Ascend")** unlocks only at **floor 100**. It pays a soul currency (a % bonus) plus one "soul gem" whose colour
  depends on the best floor (200+/500+/1000+ tiers).
- **Star map** of 13 permanent perks, each rank 0/5, spent with soul gems. Outer stars are open, inner ones need a lit neighbour.
- **Boss gems** (premium-feeling currency, from achievements and main bosses). Spent on gem perks such as "+10 s on every boss timer for 10 minutes".
- **Milestone chest** at floor 100.
- **Crafting**: four gathering minigames, all at Lv 1 / cap 10, feed materials to a forge.
  - **Fishing**: wait for a bite, rod upgrades, cook fish into 15-minute boosts.
  - **Woodcutting**: a timing bar.
  - **Mining**: tap glowing cracks.
  - **Hunting**: drag-release bow with wind; a headshot is "perfect" for x2 loot.
- **Forge**: crafts 4 gear slots (weapon, ring, amulet, charm) with a quality roll of 80-120% and 8 rarity tiers.
  Gear scales with best floor. Every slot was empty in the video.
- **More tab**:
  - daily rewards (login bonus + 3 quests/day) and achievements (44, paying boss gems)
  - leaderboard and stats
  - **global chat** with usernames and a block list
  - cloud save ("couldn't reach the cloud"), a move-to-new-phone code and a copy/paste backup save
  - a big-number suffix guide, sound and music toggles, and an auto-upgrade-while-away toggle (off)

## What it does well (we must match or beat these)
1. Strong, consistent art across biomes; boss names and a "MAIN BOSS / MINI BOSS / MOB" tag.
2. Satisfying "Floor cleared +gold" banners and floating gold.
3. A lot of systems, and a working save-code backup.
4. "BEST BUY" removes the most tedious idle-game maths.

## Weaknesses seen in the video (our targets)
1. **A hard wall before prestige.**
   - Minutes 2:40–5:20 are spent failing the floor-70 boss over and over (4.87M HP in 45 s; DPS about 39K/s + taps ≈ 2.2M per attempt).
   - The next upgrades cost 3.25M and 3.60M against about 73K gold per farmed floor.
   - Prestige needs floor 100, so the player cannot escape the wall. Nothing tells them what to do.
   - Pillar violated: *prestige must be available before the wall, and every run must pay* (research §7, pillars 1 and 3).
2. **Unreadable combat numbers.**
   - Damage numbers stack on top of each other ("3.72K 3.72K 13.8K CRIT…") and over the ability icons and labels.
   - The fight is mostly static sprites trading numbers.
3. **Feature sprawl with empty systems.**
   - Four minigames, a forge, 8 rarities, a star map, two gem currencies, a deep-floor mode and chat. At floor 70 they are all
     Lv 1 / 0 materials / 0 souls / empty slots.
   - The systems don't feed the core loop early, and nothing teaches them ("Light a connected star first").
4. **Minigames pull you out of the main game** (separate screens, "Waiting for a bite…").
5. **Online features that fail**: chat was offline at first, and cloud save said it couldn't reach the cloud.
6. **Dense, small UI.** Long scrolling lists cut rows off at the bottom; locked ability slots look like abilities.
7. **Weak upgrade returns late**: 3.25M gold for +22 tap damage (+0.6%).

## Implications for our design (fed into the design doc)
- Prestige unlocks early, at the first real wall (target: around floor 25-30 in the first run), and the next goal is always shown.
- A boss fail always pays something (meta shards) and suggests the best next buy. No silent farming loops.
- A balance simulator gates every tuning change: no stretch over N minutes without progress in the scripted 1h/1d/1w runs.
- Readable combat: merged and stacked damage numbers, numbers in a lane away from the HUD, big crit callouts, real hit
  reactions (knockback, flash, shake), and animated heroes.
- Fewer systems, each wired into the climb from the first minutes. No separate-screen minigames in v1.
- Offline-first: everything works with no network. A save backup code from day 1.
- No global chat (it's only for 2 players). Instead, an optional **rival code** to compare progress with each other.
