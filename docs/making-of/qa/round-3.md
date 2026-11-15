# Skyreach v0.2 QA round 3 (release-v02 bd04805), 2026-11-14

Tester: flagship (Opus 5.5). Build: `release/game/dist` (version.json sha bd04805) served read-only by the release `tools/serve/serve.mjs` on 127.0.0.1:4421, scratch saves/secret under `scratch/qa3/data/`. Headless Chromium (Playwright from release/game/node_modules): phone 402x874 touch DSF 2, desktop 1920x1080. Driver `scratch/qa3/driver.mjs` (port 4431) + `c.mjs`. Screenshots `scratch/qa3/shots/`.

## Notes as found
### Phone, new account qa3phone at "/" (no params)
- Register -> TAP TO CLIMB -> class picker drawn ABOVE the camp card (p1-phone-03). N1 FIXED.
- Camp: no ENEMIES/WAVE banner (p1-phone-04). N14 phone FIXED. The GUARD button + ring still peek out under the camp card's bottom-right corner.
- Floor 1 fight (p1-phone-05): "0.2" floater sits on the top edge of the foe's red HP bar; "5.6" + "+1.9" stack on the Climber. Recruit price 450 (camp) -> 1.90K (10 s into floor 1) -> 2.50K (break) -> 580/620/810 (floor 5).
- Floor 1 break (p1-phone-06): BEST STREAK 25, no multiplier. N2 FIXED. "Auto +1 Lv" floater printed across The Climber's 3.00K price while Brann was bought (also p1-phone-15 across the Climber/Brann border).
- Floor-clear gold FALLS as floors rise: +13, +11, +10, +9.5, +8.6 (floors 1-5) while kills rise 5 -> 16.
- Floor 5 start (p1-phone-08): toast "Floor 5 reached: +2 Embers" covers "Beat the Guard…" and the F10 chip (D10 STILL BROKEN). The boss intro (Mossback Warden / Gardener of the Low Wall / Signature) plays over a LIVE fight: the 0:31 timer runs, "-4.7"/"14" floaters and the "MINI-BOSS Mossback Warden" plate pile up under the intro text, a "GUARDIAN" ticker band runs across a MINI-BOSS, and "Tap to skip" overlaps the GUARD label.
- Floor 5 unguarded: ACID debuff appears in the buff bar ("Debuff: Acid. Takes 20% more damage from hits. Guard venom moves to stop it.") (p1-phone-09). PASS. Same shot: big "533" floater + "5%" over the MINI-BOSS tag and the "Mossback Warden" plate (number pile-up on the boss plate, D14/N13 family).
- Partner pick then 3-pet pick drawn ABOVE everything, no break card over them (p1-phone-11, -12). N3 FIXED. Corin Lilt (Bard) has NO portrait: a white lute glyph on a pink disc in the pick, the Climb row, Allies slots and roster (p1-phone-11, -15, -21).
- Atlas auto-opened after the pet pick; break countdown held at 60s for 6 s under it. N15 FIXED.
- Pets (p1-phone-17): den Vesper/Storm Hawk full colour + padlock. N5 FIXED. Name still "Sky Whal…" next to the pencil. N4 STILL BROKEN. Rename -> "Bubbles" works (p1-phone-18) but the HUD pet-chip aria-label/title still "Sky Whale Calf (egg…)". N6 STILL BROKEN.
- Allies (p1-phone-21): Wren Skyarrow "Locked · Unlock: Reach floor 5" while the player is ON floor 5 having beaten it (Wren was the partner not chosen). The pet row shows a grown whale portrait for an egg.
- Swap: tap Slot A ("Pick an ally for slot A") then Corin (in Slot B): nothing happens, no swap, no message (p1-phone-22, -23).
- Summit (p1-phone-24): no wrong Vesper pet card. N12 FIXED.
- Titles & Portraits > Portraits > Allies lists Brann, Wren, Lumen, Kesh and Astra TWICE each (DOM text dump; p1-phone-25).
- Titles (p1-phone-26): WARDBREAKER "Defeat a Guardian" unlocked by the floor-5 MINI-BOSS; GUARDIAN HUNTER counts it 1/10. N16 STILL BROKEN.

### Desktop 1920x1080 (account qa3desk; boosted via the `?test=1&cloud=1` hook: pickClass, setFloor 31, grant, step, advance; then normal "/" for clan/raid)
- Floor 31 (d1-desk-02, -04): numbers printed ON the foe HP bar ("51", "202K") and colliding ("-3.6" + "91.5K" -> "-3.691.5K"). D14 STILL BROKEN. Drawer is now a 472 px left column (D25 partly fixed) but Brann and Lumen stand UNDER it (cut at x≈470). "Holding safe: tap to fight on, or grow the crew to r…" truncated in the collapsed desktop drawer.
- Boss floors 10/20/30 (dev ?floor=N, 4 frames each, contact sheet shots/x-climber-sheet.png): Climber never torn (12/12 frames). Bosses ~60% height (D12 FIXED, d1-desk-31, -34). Allies spread out, not behind the Climber (N8 FIXED desktop). Floor 20: FROZEN debuff icon + frosted party (PASS). Floor 30: the BOSS tag and an orange marker sit across "Thunder Bastion" (d1-desk-34).
- Dev jump to a boss floor opens "Choose your partner" over a floor with NO boss drawn yet while the 0:32 timer shows (d1-desk-05, -11).
- Floor 36/37 (dev, d1-desk-38..43): snails/beetle, all grounded; no reptile spawned (floor-36 reptile NOT reproduced). HARD VERTICAL SEAM in the stage at x≈1018 (ice pillar cut, walkway misaligned) (d1-desk-39; also d1-desk-02 at x≈1050).
- Welcome back sheets: "Gold 10.7K -> 1.40K" shown in green as a gain (d1-desk-44); after 8 h simulated away at 124K/s "Earning at 50%" paid only 1.40K -> 12.2K (d1-desk-50). PLAUSIBLE (test-hook state).
- Hero Tree (d1-desk-51..53): floor-10 stage boss -> Lv 2, "2 free / 2"; Whetstone (+2% tap, cost 2) -> Learn -> "Learned Whetstone", tap 6283 -> 6408, path lit, 0 free; survives a reload (talents hub,blade.s1). PASS. Hero XP is very slow: 8 h simulated offline = +2.6 XP (Lv 2 needs 90).
- /__score 429 + console error "Failed to load resource 429" on normal play (phone floor-1 clear, desk boot): the client posts scores faster than the host's 10 s gap.

### Clan + raid (qa3phone owner, qa3desk member)
- Create clan, invite by name, accept: PASS (p1-phone-28, d1-desk-45).
- Phone attack (p1-phone-31..35): party visible (small, bottom-left), no sky seam, party survived 30 s (~10% HP). N11 phone FIXED. "GIANT SLAM! Cinder Colossus" in the DOM every ~7 s (PASS); Guard was pressed on each slam, but no PERFECT/GOOD text was captured (Guard result UNVERIFIED). Summary "Board #1 –".
- Desk attack (d1-desk-47..49): felled the Colossus; "The Colossus falls! · Final blow Skybreaker! · Victory Chest in your mailbox" (PASS). Live counter said "Your damage 14.1K", the summary 3,684 (overkill counted live). Board "-". After all parts broke the attack kept running (SHARD RAIN!) with no felled cue until the timer ended.
- Phone mailbox: "Victory Chest: Cinder Colossus (tier 1) 120 min of gold · +2 Embers · +60 Clan Coins · rare gear cache + key · 2 common…" -> Claim -> "Claimed: …" toast (p1-phone-37). PASS.

### Battle Focus (phone, p1-phone-38)
- HP + combo move to a bottom strip (D30c FIXED); no chat ticker over GUARD (D30b FIXED); an EMPTY dark rounded panel sits under the strip. Hit VFX (white/green shards + swirl) covers the Climber and the lead foe; a pale rectangle behind the Climber's legs (x≈350-420) (D30a/N9 PLAUSIBLE, still present). "57" + "+4.1" sit on the foe HP bar.

## (a) Open items re-tested: 15 FIXED, 9 STILL BROKEN (incl. partial), 6 NOT RE-TESTED
| id | verdict | evidence (shots/) |
|---|---|---|
| D05 | STILL BROKEN (partial): the 2nd foe's right side sits under the GUARD ring arc on the phone | p1-phone-37 |
| D10 | STILL BROKEN: "Floor 5 reached: +2 Embers" toast covers the goal strip + F10 chip; "Auto +1 Lv" floater lands on the Climber's 3.00K price | p1-phone-08, -06, -15 |
| D12 | FIXED: Guardians ~60% of the screen height | d1-desk-31, -34 |
| D14 | STILL BROKEN: numbers on foe HP bars and colliding (phone + desktop) | p1-phone-05, -37, -38, d1-desk-02, -04 |
| D16 | FIXED: "Costs more: powers every tap" | p1-phone-04 |
| D17 | PARTIAL: now explained ("15 min of income"), but the figure still jumps 450 -> 1.90K -> 2.50K -> 580 in 5 floors | p1-phone-04, -05, -06, -08 |
| D18 | NOT RE-TESTED for a brand-new account | |
| D19 | FIXED on desktop; phone lane strip hides Beastbond off-screen right with no scroll cue | d1-desk-51, p1-phone-20 |
| D20, D22, D32, D33 | NOT RE-TESTED | |
| D25 | PARTIAL: drawer is a 472 px left column; the two allies stand under its right edge | d1-desk-04 |
| D30 | (b)(c) FIXED; (a) torn Climber NOT reproduced (12 boss frames + focus) but an empty panel + VFX cover remain | x-climber-sheet, p1-phone-38 |
| N1 | FIXED | p1-phone-03 |
| N2 | FIXED (BEST STREAK) | p1-phone-06 |
| N3 | FIXED | p1-phone-11, -12 |
| N4 | STILL BROKEN ("Sky Whal…") | p1-phone-17 |
| N5 | FIXED | p1-phone-17 |
| N6 | STILL BROKEN (chip label ignores the nickname) | DOM, p1-phone-19 |
| N7 | NOT RE-TESTED | |
| N8 | FIXED on desktop boss floors | d1-desk-31, -34 |
| N9 | PLAUSIBLE STILL BROKEN: shard/swirl hit VFX covers the Climber + lead foe (phone focus) | p1-phone-38 |
| N10 | NOT RE-TESTED (Trial) | |
| N11 | FIXED: party visible, no seam, survives 30 s | p1-phone-32, d1-desk-48 |
| N12 | FIXED | p1-phone-24 |
| N13 | PARTIAL: phone floor-5 boss plate still collides with "533"/"5%"; floor 10 phone not re-shot | p1-phone-09 |
| N14 | FIXED (phone camp) | p1-phone-04 |
| N15 | FIXED | (countdown held 60s) |
| N16 | STILL BROKEN | p1-phone-26 |

## (b) NEW defects
| id | sev | screen | steps | what is wrong | screenshot | likely file |
|---|---|---|---|---|---|---|
| R3-1 | MEDIUM | Boss intro (phone) | enter floor 5 | Intro card plays over a LIVE fight: timer runs, damage numbers + boss plate pile up under the title, a "GUARDIAN" band on a MINI-BOSS, "Tap to skip" over the GUARD label | p1-phone-08 | battle/boss-vfx.ts intro |
| R3-2 | MEDIUM | Partner pick, Climb, Allies | floor-5 partner pick | Corin Lilt has no portrait: a lute glyph on a pink disc everywhere | p1-phone-11, -21 | ui/art.ts portrait map |
| R3-3 | MEDIUM | Hero > Allies | choose Corin at floor 5 | Wren shows "Locked · Unlock: Reach floor 5" while on floor 5 | p1-phone-21 | ui/roster allies |
| R3-4 | MEDIUM | Titles & Portraits | open profile | Allies portraits list Brann/Wren/Lumen/Kesh/Astra twice | p1-phone-25 | ui/profile portraits list |
| R3-5 | MEDIUM | Climb stage (desktop) | floor 31/36 at 1920 | Hard vertical background seam at x≈1018-1050 | d1-desk-39, -02 | battle/scene.ts stage bg tiling |
| R3-6 | MEDIUM (PLAUSIBLE) | Welcome back | return after time away | Gold DROP 10.7K -> 1.40K shown green as a gain; 8 h at 124K/s "50%" paid +10.8K | d1-desk-44, -50 | app offline/welcome + cloud merge |
| R3-7 | LOW | Allies swap | Slot A, then the ally in Slot B | Nothing happens, no swap, no message | p1-phone-22, -23 | ui/roster allies |
| R3-8 | LOW | Network | normal play | /__score 429 + console error | (log) | app score poster |
| R3-9 | LOW | Raid summary | fell the Colossus | Board shows "-"/"#1 –"; live "Your damage 14.1K" vs summary 3,684; no felled cue until the timer ends | d1-desk-48, -49, p1-phone-35 | ui raid overlay |
| R3-10 | LOW | Floor clear | floors 1-5 | Clear gold falls 13 -> 8.6 while kills rise 5 -> 16 | p1-phone-06, -15 | core/engine.ts tally |
| R3-11 | LOW | Desktop drawer | collapsed drawer | "Holding safe: … grow the crew to r…" truncated | d1-desk-02 | ui/climb.ts goal text |
| R3-12 | LOW | Battle Focus (phone) | Focus on | Empty dark panel under the HP/combo strip | p1-phone-38 | ui focus layout |
| R3-13 | LOW | Boss plate (desktop) | floor 30 | BOSS tag + orange marker across "Thunder Bastion" | d1-desk-34 | battle/feel.ts plate |
| R3-14 | LOW | Pets/Allies | egg pet | Allies pet row and battle draw a grown whale for an egg | p1-phone-21, -38 | ui/roster, battle pet |
| R3-15 | LOW (balance) | Hero XP | play/offline | 8 h simulated offline = +2.6 hero XP; first node needs the floor-10 stage boss | (state) | core/talents-data.ts |

## (c) PASS
Register/login, class picker, camp + FIGHT, auto-buy, floor-clear card, acid debuff (floor 5, unguarded), frozen debuff + frosted party (floor 20), partner + 3-pet picks, Atlas pick, pet rename, den, Summit, titles list, hero-tree learn (2 points, +2% applied, persists), clan create/invite/accept, horn, raid attack, Giant Slam, Colossus felled + Victory Chest mailed and claimed, bosses at 60% height, Climber never torn in 12 boss frames, Battle Focus layout. 0 page errors in every flow; console errors only from the /__score 429.
UNTESTED: Trial (N10), Guard result inside a raid, a real ally swap with a 3rd recruit (needs about 600 gold), floor-36 reptile (did not spawn), D18/D20/D22/D32/D33/N7.
