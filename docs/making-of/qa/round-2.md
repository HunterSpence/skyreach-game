# Skyreach v0.2 QA round 2 (release-v02 f6bccaa), 2026-11-14

Tester: flagship (Opus 5.5). Build: `release/game/dist` (version.json sha f6bccaa), served read-only by the release `tools/serve/serve.mjs` on 127.0.0.1:4401 with scratch saves/secret under `scratch/qa2/data/`. Headless Chromium (Playwright from release/game/node_modules): phone 402x874 touch DSF 2, desktop 1920x1080 mouse + keys. Driver: `scratch/qa2/driver.mjs` (persistent browsers) + `c.mjs`. Screenshots: `scratch/qa2/shots/`.

Caveats: headless SwiftShader (FPS 20-60), no audio output (music checks = network + storage evidence). Dev params (?floor=N) reset the account to a fresh dev state and turn cloud/PvP off, so boss/floor samples ran on that dev state. All flows: 0 page errors, 0 console errors.

## Notes as found (phone, account qa2phone, new player)
- Boot: register -> title -> TAP TO CLIMB -> class picker. CAMP card (z 40) is drawn ON TOP of the class picker (scrim z 5 inside overlays z 20): it covers the "Choose your climber" heading and the top half of Breaker/Captain; FIGHT is pressable before a class is chosen. shots/p1-phone-02-class-picker.png -> N1.
- Camp after class: calm, FIGHT + Upgrades/Hero/Atlas; the ENEMIES 1/1 · WAVE 1/3 banner already shows while the camp has no foes (p1-phone-03). FIGHT starts floor 1 (p1-phone-04). D04 FIXED.
- Fight HUD: green heart + "HP" + 98/100 bar, red enemy bars, ENEMIES n/N + WAVE w/W with pips, buff bar (Solar, Second Wind) under HP (p1-phone-04/05). D02 + D03 FIXED.
- Floor clear: opaque card, NEXT FLOOR + "Auto-continue in 47s", no ghost text (p1-phone-06). D09 FIXED. BEST COMBO shows the running hit count as a multiplier ("x25.0", then "x307.0" on floor 5 while the combo pill says x3.0) -> N2.
- Floor 5 mini-boss down: the break card (z 40) covers the partner pick (Wren/Corin) and then the 3-pet pick (Vesper / Sky Whale Calf / Moon Owl): headings "Choose your first pet... arrives as an egg" and the top of each option hidden (p1-phone-12, -14) -> N3. Picks still work by tapping the visible half. 3-pet choice PASS. D11 FIXED (not mid-fight).
- Pets: rename Sky Whale Calf -> "Bubbles" works (Save button); the roster header, Allies pet row and Stats > Pet show "Bubbles · Egg · hatches after N battles" (p1-phone-21..25). D23 FIXED. HUD pet chip aria-label still "Sky Whale Calf" (minor). Den: locked Vesper / Storm Hawk are DARK SILHOUETTES + padlock, not full colour (p1-phone-21) -> N5. Header name truncated "Sky Whal..." (p1-phone-21).
- Stats: + Strength spends a point (5 -> 4), Reset enables (p1-phone-24).
- Allies: portraits on slots, cards, pet row; locked Lumen = full colour + padlock + "Unlock: Reach floor 12" (p1-phone-26) PASS.

## (a) Round-1 rows re-tested: 20 FIXED, 6 STILL BROKEN, 8 NOT RE-TESTED

| id | verdict | evidence (shots/) |
|---|---|---|
| D01 | FIXED: the move callout has its own lane above BOSS + name (see N13 for the phone name/HP clip) | d1-desk-20, d1-desk-26, p1-phone-47 |
| D02 | FIXED: green heart + "HP" + cur/max; every foe bar red | p1-phone-04, d1-desk-04 |
| D03 | FIXED: ENEMIES n/N + WAVE w/W + pips; BOSS / MINI-BOSS 1/1 | p1-phone-05, p1-phone-12, d1-desk-32 |
| D04 | FIXED for a returning player (calm camp, FIGHT / Enter); new player: see N1 | p1-phone-03, d1-desk-06 |
| D05 | STILL BROKEN (partial): the 2nd foe's right half sits under the GUARD ring on a phone | p1-phone-05 |
| D06 | FIXED (PLAUSIBLE): ring clear of the Atlas star and Overdrive "i" | p1-phone-05, p1-phone-47 |
| D07 | FIXED: party HP sits top-left under the floor label | p1-phone-04 |
| D08 | FIXED (PLAUSIBLE): combo pill now beside HP, no overlap seen | p1-phone-05 |
| D09 | FIXED: opaque break card, no ghost text | p1-phone-06 |
| D10 | NOT RE-TESTED (no floor-5 toast captured) | |
| D11 | FIXED: picks only at the break (but see N3) | p1-phone-12 |
| D12 | STILL BROKEN: Dawnspire Keeper / Nimbus Colossus about the hero's height | d1-desk-20, d1-desk-26 |
| D13 | FIXED: no F3 on the phone | p1-phone-47 |
| D14 | STILL BROKEN (partial): "5.2" / "161" printed on enemy HP bars | p1-phone-05, p1-phone-47 |
| D15 | FIXED: cog glyph; Skyhearts = crystal + word | p1-phone-04, d1-desk-04 |
| D16 | STILL BROKEN (balance, by design): The Climber 3.00K at Lv 0 with no hint | p1-phone-05 |
| D17 | STILL BROKEN: new recruit price 436 -> 1.92K -> 633 in 5 floors | p1-phone-03, -05, -12 |
| D18-D20, D22 | NOT RE-TESTED | |
| D21 | FIXED: Day 1 of 28, no checks; after Claim only day 1 has a check | p1-phone-28, p1-phone-29 |
| D23 | FIXED: Stats > Pet "Bubbles · Egg · hatches after 14 battles"; pick copy says egg (but see N12) | p1-phone-25 |
| D24 | FIXED: no Reforge card on Summit before floor 15 | p1-phone-47 |
| D25 | STILL BROKEN: desktop drawer ~760 px centred; the crew is fully hidden behind it | d1-desk-38 |
| D26 | FIXED: desktop callout lane | d1-desk-20 |
| D27 | FIXED: the Trial renders, timer runs, HP moves, result card, 0 errors (but see N10) | d1-desk-42, d1-desk-45 |
| D28 | FIXED: picking Metal stores style "metal" and fetches /assets/music/metal/music-title.m4a | d1-desk-08 (network log) |
| D29 | FIXED: Previews enabled; Preview Synth fetches synth/music-title.m4a and shows "playing"; Master 1 -> 0.65 stored | d1-desk-09 |
| D30, D32, D33 | NOT RE-TESTED (focus mode, desktop break + drawer) | |
| D31 | FIXED: heals labelled "+1 HP · Bubbles"; Second Wind in the buff bar (but see N13) | p1-phone-47 |
| D34 | FIXED: "Holding the line · tap to fight on" fits | p1-phone-28 |

## (b) NEW defects

| id | sev | screen | steps | what is wrong | screenshot | likely file |
|---|---|---|---|---|---|---|
| N1 | HIGH | Boot, new player | register -> TAP TO CLIMB | The CAMP card (z 40) is drawn over the class picker (overlays z 20). It hides "Choose your climber" and the top of Breaker/Captain. Clicking FIGHT before choosing starts the fight behind the picker (desktop). Enter is correctly blocked. | p1-phone-02, d1-desk-01, d1-desk-02 | ui/floor-clear.ts showCamp / floor-clear.css z-index; app/app.ts:851 setCamp before the class pick |
| N2 | LOW | Floor clear | clear floors 1 and 5 | BEST COMBO shows the running hit count as a multiplier ("x25.0", "x307.0") while the combo pill says x3.0. Idle clears show BEST HIT 0, CRITS 0, x0.0 next to 1.91K damage. | p1-phone-06, p1-phone-12, p1-phone-34 | ui/floor-clear.ts stats |
| N3 | HIGH | Floor 5 break | beat the floor-5 mini-boss | The MINI-BOSS DOWN break card covers the partner pick (Wren/Corin) and then the 3-pet pick. The headings ("Choose your first pet… arrives as an egg") and the top half of every option are hidden. Same stacking bug as N1. | p1-phone-12, p1-phone-14 | ui/floor-clear.css (.sf-break z 40) vs ui/pick.ts overlay |
| N4 | LOW | Hero > Pets | open Pets | The pet name is cut to "Sky Whal…" next to the pencil and Epic badge. | p1-phone-21 | ui/roster pets header |
| N5 | MEDIUM | Hero > Pets > Den | open Pets | Locked pets (Vesper, Storm Hawk) are dark silhouettes + padlock, not full colour (Hunter 129; fcb5d1f missed the den). | p1-phone-21 | ui/roster pets den |
| N6 | LOW | HUD pet chip | rename the pet | The chip label still reads "Sky Whale Calf (egg…)", not the nickname. | (DOM: pet-chip aria-label) | ui/hud.ts pet chip |
| N7 | LOW | Ranks podium, chat | Social | The player's avatar is a generic green silhouette, not the class art or portrait (#23, #119). | p1-phone-34, p1-phone-35 | ui/ranks.ts, ui/chat.ts |
| N8 | MEDIUM | Battle, both sizes | any floor with 2 allies | Allies stand at nearly the Climber's x and are drawn behind him, so they are mostly or fully hidden (Brann vanished on desktop floor 1). | d1-desk-04, d1-desk-26, d1-desk-30, d1-desk-32 | battle/scene.ts crew slot x |
| N9 | MEDIUM | Battle | any fight | A large white translucent puff/blob still covers the lead foe (cat, snail, hedgehog, boss). | d1-desk-04, d1-desk-20, d1-desk-30, d1-desk-32 | battle hit VFX (feel.ts / boss-vfx.ts) |
| N10 | MEDIUM | Arena > Trial (1920x1080) | Play today's Trial | The stage repeats the background with a hard vertical seam at x≈1215. The units are tiny (~100 px on 1080), and the opponent's crew is not mirrored. | d1-desk-42 | battle/duel-scene.ts |
| N11 | MEDIUM | Raid | sound the Horn, attack from 2 accounts | Your party is tiny at the far left and cut off by the bottom panel (desktop). It is not visible at all on the phone. A horizontal seam line runs across the sky at y≈375. Both parties were DOWN about 5 s into the 30 s attack, so Giant Slam was never seen. 25 Enter presses dealt 5 damage on desktop (Enter may not tap in raids; PLAUSIBLE). | d1-desk-49, d1-desk-51, p1-phone-45 | battle/raid-scene.ts |
| N12 | MEDIUM | Climb > Summit | after picking Sky Whale Calf (named Bubbles) | The Summit pet card shows the VESPER dragon portrait with "Bubbles · Calf · Lv 1 · Breath 3% · fully grown" and a greyed "Grown" button. The pet is a Lv 1 whale egg. | p1-phone-47 | ui/panels.ts summit dragon card |
| N13 | HIGH | Battle, phone boss (floor 10) | fight the Guardian | The heal floater "+1 HP · Bubbles" collides with the "-2.1" hurt number ("-2+1 HP"). The boss plate is cut to "Dawnspi…", its HP number "2.09K" is clipped at the right screen edge, and "161" sits on the boss bar (Hunter #103 overlap). | p1-phone-47 | battle/feel.ts lanes, boss plate layout |
| N14 | LOW | Camp | boot | The ENEMIES 1/1 · WAVE 1/3 banner shows at a camp with no foes. A leftover "0.3" damage number floats over the desktop camp. | p1-phone-03, d1-desk-06 | ui/hud.ts, battle/feel.ts |
| N15 | LOW | Break + pick | pick card open over the break | The break's AFK countdown ("Auto-continue in 60s") keeps ticking under an open pick card. Code: the startWiring tick has no modal check. PLAUSIBLE: it could advance while the player reads. | p1-phone-12 | ui/floor-clear.ts startWiring |
| N16 | LOW | Titles | beat the floor-5 mini-boss | WARDBREAKER ("Defeat a Guardian") unlocks from a mini-boss. | p1-phone-32 | core titles / achievements |

## (c) PASS
- Camp: FIGHT / Enter starts the fight; Upgrades/Hero/Atlas links. Break card: NEXT FLOOR, 60 s AFK countdown. Auto-continue ON chains floors 2->3->4 with no card (d1 desk).
- HUD: ENEMIES/WAVE banner; HP bar; buff/debuff bar: BURN x3 on the floor-10 boss and FROZEN on floor 20 when not guarding (d1-desk-20, -26); labelled heals.
- Desktop keys: Enter = tap (20 hits), Space = Guard (WHIFF · off-balance), "Press Space as the strike lands!" coach.
- Audio: soundtrack switch, Preview, Master volume (network + storage evidence). Update banner: a simulated newer version.json shows "Update ready — click to refresh"; a click reloads straight to camp.
- Pets: 3-pet choice, rename + Save, egg shown in Stats/Allies; Stats + point allocation; ally portraits; locked allies + titles full colour + padlock.
- Calendar: only claimed days checked. Titles: 77 listed; equip CLIMBER, which shows in chat.
- Trial: plays and finishes ("TRIAL DONE · #1 · 495 pts"), 0 errors. Chat: HTML shown as text. Ranks podium. Clan create, invite, accept (2 accounts). Raid: Horn, Attack, live clanmate shown ("Qa2phone"), DOWN state + copy, Summit Caches to the mailbox.
- Register, title, Atlas pick (Heavy Hand) persists; second device login shows the same floor 10 / gold 40 and the taken node; Sign out is present in Account.
- Grounding: floors 1-6, 10, 20, 30, 36, 44, 60: every unit on the walkway (no floater seen; floor 36 gave snails, not the reptile).
- UNTESTED: hero-tree node learn (new accounts have 0 points; a dev jump resets the save), ally swap action, Giant Slam, Victory Chest, acid, Battle Focus, the floor-36 reptile.
