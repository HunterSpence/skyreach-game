# Design doc v0: Skyreach

Date: 2026-11-13. Status: v0, the spec for the first playable build (v0.1). Inputs: `docs/research/2026-11-13-mobile-game-research.md`
(pillars and numbers) and `docs/design/2026-11-13-reference-teardown.md` (what to beat). Name confirmed by Hunter 2026-11-13: **Skyreach**.


## Platform and delivery
- **Free web game** that runs in iPhone Safari and is added to the Home Screen: full screen, offline, its own icon.
  Two players: Hunter and his cousin (iPhone 18 Pro class, 402×874 CSS px viewport).
- Private hosting behind a passcode. TestFlight later only if Hunter pays (same code, wrapped by Capacitor).
- **Offline-first.** No server, no chat, no cloud. Saves go to localStorage, plus an export/import save code.

## Identity (original; nothing taken from the reference game)
- **Fantasy:** climb a tower that pierces the sky. The world is the **sky itself**: altitude changes the whole palette and
  backdrop, procedurally drawn with parallax, so no two bands look alike.
  | Floors | Band |
  |---|---|
  | 1-9 | Meadow Dawn |
  | 10-19 | Cloud Sea |
  | 20-29 | Storm Front |
  | 30-39 | Aurora Reach |
  | 40-49 | High Orbit |
  | 50+ | Starfield, cycling hue every 10 floors |
- **Altitude meter:** every floor = 12 m. "Floor 37 · 444 m" — a detail only this game has.
- **Look:** clean, glowing, vector-style art drawn in code (shapes, gradients, particles, light), not pixel art.
  Enemies are **Sentinels**: crystalline constructs with a glowing core that crack and shatter. The crew are bold
  silhouettes with a signature colour each. The AI art pass (week 1-2, Qwen-Image) replaces the placeholder portraits and backdrops.
- **Feel targets:**
  - every tap gives a hit flash, knockback, particles and a short haptic where the browser allows it;
  - crits get a big gold callout;
  - damage numbers merge into a single rolling total per enemy, in their own lane;
  - a boss kill gets slow-mo, a shatter and a shake.

## Core loop (v0.1)
1. **Floors.** Each floor has 5 Sentinels and then clears. Every **5th floor is a Guardian** (boss) with a **30 s timer**.
2. **Damage = Tap + Crew.**
   - Tap = the Climber's strike.
   - Crew = up to 5 companions doing automatic damage per second (DPS), unlocked by floor (1, 5, 12, 20, 30).
3. **Gold** drops from every kill and buys levels: the Climber (tap damage) and each crew member (DPS).
   - Cost grows ×1.07 per level.
   - Every 25 levels the unit's damage doubles (milestone).
   - The **best value** buy is always highlighted. Buy x1 / x10 / Max.
4. **Guardian fail** never dead-ends.
   - You drop back one floor and keep farming automatically.
   - You **earn Embers from the damage you dealt** (pillar 3: every run pays).
   - A coach line names the single best next buy. (Teardown weakness 1.)
5. **Abilities** (unlock as you climb), each with a visible cooldown ring:
   - **Overdrive**: tap damage ×3 for 10 s, 60 s cooldown.
   - **Gold Rush**: gold ×2 for 15 s, 90 s cooldown.
   - **Skyfall**: a burst of 20× crew DPS, 45 s cooldown.
6. **Boons, pick 1 of 3** after each Guardian kill: run-only modifiers that make each climb play differently (pillar 4).
   - Pool of about 12, for example: +15% crit chance · taps hit twice · crew +40% · gold +30% · Guardian timer +8 s ·
     crits charge Overdrive · each kill heals the timer 1 s.

## Prestige: Reforge (pillar 1; teardown weakness 1)
- Unlocks at **floor 20** on the first climb, earlier than the first wall, never after it. It is always visible with a preview:
  "Reforge now: +N Sparks".
- **Sparks** = `floor((runGold / 1e3)^(1/3))` (research: fractional exponent of run earnings). Each Spark = **+10% all damage
  and gold, additive**, permanent.
- **Embers** (from Guardian fails, a small trickle) and Sparks feed the **Summit Tree**, a small tree of permanent perks:
  - offline cap 8h → 24h
  - auto-buy best value
  - start each climb at floor 5/10/15
  - an extra Boon choice
  - crit damage
  - ability cooldowns
- Reforge resets: floor, gold, unit levels and Boons. It keeps: Sparks, Embers, the Summit Tree and best floor.

## Offline and return (pillar 5)
- Offline earnings = idle DPS × time × 0.5, **capped at 8h** (upgradable to 24h), and floors climbed while away up to your best floor.
- A designed **Welcome back** screen: a gold count-up, floors gained and the best next buy.

## Goals (pillar 8)
- One always-visible **Next goal** strip, e.g. "Reach floor 20 to unlock Reforge" or "Get the Archer to Lv 25 (×2)".
- Milestone chips at floors 10/25/50/100/150, each with a reward.

## Rival code (two-player)
- "Share code" encodes best floor, Sparks, total time and a checksum. Enter your cousin's code to see a head-to-head card.
- No server.

## Screen layout (402×874 portrait)
- **Top ~46%:** battle canvas.
  - HUD: floor + altitude + band name, the enemy's HP bar, the Guardian timer ring, and the ability buttons along the canvas bottom edge.
  - Damage numbers live in a lane above the enemy, never over the HUD.
- **Gold bar:** gold, tap damage, crew DPS.
- **Bottom panel**, DOM (crisp text, scrolling lists, testable), 4 tabs:
  - **Climb**: Climber + crew upgrades, buy-mode toggle, best-value badge
  - **Boons**: this run's boons
  - **Summit**: Reforge + tree
  - **Menu**: save code, rival code, sound, stats
- Safe areas respected. Touch targets ≥ 44 px. Rows never cut off: the list scrolls inside the panel.

## Numbers (start values; the balance simulator tunes them)
| Parameter | Start value |
|---|---|
| Sentinel HP(f) | `8 · 1.17^(f-1)`; Guardian = ×6 |
| Gold per kill | `HP(f) · 0.30`; Guardian ×5 |
| Climber tap damage | `1 + level` × milestone doublings × Sparks × Boons |
| Crew base DPS (by slot) | 4, 25, 180, 1.4e3, 1.2e4 |
| Crew base cost (by slot) | 10, 120, 1.5e3, 2e4, 3e5 |
| Cost per level | `base · 1.07^level` |
| Crit | 5% base, ×5 |

Big numbers use `break_eternity.js` from day 1, shown as K, M, B, T, then aa, ab…

## Balance gates (the simulator must pass these before a build ships)
A scripted bot plays two profiles. **Active** = 5 taps/s, abilities on cooldown, greedy best-value buys. **Idle** = 0 taps, buys every 60 s.
1. **Active:** floor 20 (Reforge) is reached in **8-15 min** on the first climb.
2. **No stall longer than 3 min** without a new best floor in the first 60 min, for either profile, allowing for Reforge decisions.
3. **The second climb reaches the previous best floor in ≤ 50% of the time.**
4. **No overflow and no NaN**, through simulated 1 week of idle.

## Self-testing (Claude runs all of it; Hunter only feel-tests)
- The `window.__sky` test hook (enabled with `?test=1`) can:
  - read state
  - `advance(seconds)` the clock
  - `grant(gold)`
  - `setFloor(n)`
- **Playwright on WebKit** (Safari's engine) at 402×874, 440×956 and 375×667:
  - boot with no errors
  - tap kills and gold rises
  - buying works
  - a Guardian fail drops back and pays Embers
  - a Boon pick appears after a Guardian kill
  - Reforge resets and keeps the right things
  - save → reload → same state; export → import code round-trips
  - offline return screen after `advance(3600)`
  - no element overflows the viewport
  - screenshots of every tab
- **Unit tests** on the pure core: cost formula, milestones, Sparks formula and save codec.
- **Test the test:** each e2e check is shown to fail once against a deliberately broken build (MapDoctor's planted-fault method).

## Out of scope for v0.1 (named, not built)
Art pass (AI portraits and backdrops), music, the Summit Tree beyond 3 nodes, milestone rewards past floor 50, daily goals,
achievements, Home Screen icon set, hosting. These are the next steps once the loop is fun.

---

## v0.2 (2026-11-14, slice-atlas): taps matter, the party can die, the Sky Atlas

Hunter, 2026-11-14 (verbatim): "dont make the game so easy that the player doesnt have to click and he can just completely be carried
by the guys he gets" · "make it to where if I dont attack in rounds I will actually die type of balanced" · "make a cooler menu pop up
where we can pick the abilities we gets ... make it better than his" · "make the game more COOL ... more adventure not so relaxed
looking ... I want animations and cool movements on stuff" · "make sure the auto-buy for skills is actually working and attributing
them to the correct place". Targets were written first: `docs/plan/2026-11-14-v0.2-gates.md` (G10-G13). Every number below lives in
`game/src/core/balance.ts`.

### Taps carry the fight (G10)
- A tap = (Climber strike + **2.6% of crew DPS**, +0.1% per Climber level, cap 5%) x combo x crit. Taps never go obsolete: they
  grow with the crew. v0.1 needed Climber levels first, so the crew carried the first climb.
- **Combo**: each tap adds 1/15 heat; the multiplier is 1 + 2 x heat (cap **x3**, x3.5 with Thunder Chain). It holds **1 s** after
  the last tap (1.5 s with the Tempest set), then fades to x1 over **0.5 s**. A steady 5 taps/s reaches x3 in 3 s. It breaks on a down.
- Measured (sim, 20 seeds): taps deal ~60-66% of an Active player's damage to Reforge 2; an Active player reaches Idle's 60-minute
  floor 2.2-2.9x sooner.

### The party has HP (G12)
- Party HP **100** (x Hearthguard defence). Every enemy strikes on its own rhythm: the first strike lands one interval after it
  appears (a short grace), then every **1.5 s** (Sentinels) / **2 s** (Guardians). Damage scales by floor: 2% of 100 HP on floor 1,
  4% from floor 5, 4.2% from floor 20; Guardians hit **x2.2**. Each kill heals **25%**; a new floor refills it.
- **Down** (HP 0): the party is knocked back **3 floors** (never below 1), the combo breaks, a **2.5 s** Downed moment plays, then
  the climb continues at full HP. A Guardian lost this way pays its Embers like a timer fail.
- **No death loop**: a down sets a *hold* at the highest floor below it that the crew survives **alone** (`crewSurvives`: every
  enemy dies before its strikes empty the party, a Guardian inside its timer). With no tap by the end of the Downed moment the
  party parks there and from then on climbs only into floors the crew survives alone. Any tap releases the hold (the player chose
  to fight). Offline earnings use the same rule: the climb parks on the safe floor and is paid there.
- Why it works as a rule of thumb: at par, crew-only DPS is ~40% of an Active player's, so the same floor takes ~2.5x longer and
  the strikes win; the Guardian timer stays 30 s but is rarely what decides a fight now.

### The Sky Atlas (G11; our own concept and names, nothing from the cousin's game)
- A full-screen chart of floating sky-islands linked by glowing wind currents. It opens on its own when a pick is earned (a
  Guardian floor beaten for the first time this climb, 1 pick each; Basecamp's skipped Guardians pay theirs at the Reforge) and
  from the compass button in the battle strip. Live time waits while it is open.
- **Four routes** (lanes): **Tempest** (taps, crits, combo), **Hearthguard** (crew and party defence), **Wyrmfire** (Vesper and
  Skyfall), **Gilded Winds** (gold, ability rhythm). Tiers 1-5 plus a tier-6 capstone; from an island the next pick is the same
  lane or a neighbour (2-3 forks; the Windgate start forks to all 4), so routes cross and builds mix. Capstones lead to
  **Jetstream** (+10% all damage, 10 ranks).
- All 12 v0.1 Boons live on the chart as islands (their own names and icons); the rest are new: Thunder Chain (combo cap x3.5),
  Siphon Core (crits x7, crit taps heal 2%), Stone Skin (HP +30%), Second Wind (+15% heal per kill), Shieldwall (strikes -20%),
  Kindled Scales (breath +40%, hatches 6 battles sooner), Hot Wind (breath 33% more often), Scorch (breath x1.5 on Guardians),
  Cinder Ward (each breath heals 6%).
- **Capstones transform an ability**: Starfall Chain (Skyfall locks in your combo: its meteor storm hits x your multiplier),
  Bulwark (Overdrive makes the crew hit x2 and blocks every strike), Dragonfall (Skyfall makes Vesper breathe at once at x3),
  Midas Gale (Gold Rush also sets off Overdrive).
- **Set bonus** at 3 nodes of a route: Storm Rhythm (combo holds +0.5 s, +5% crit), Hearth Bond (HP +25%, crew +10%), Wyrm Pact
  (breath +25%), Golden Hour (gold +25%, cooldowns -10%).
- The chart shows everything: locked islands are dimmed, reachable ones pulse, taken ones glow along the path, passed ones fade.
  Tapping an island opens a card with the exact before -> after numbers the core computes; "Ride this current" sends a comet down
  the wind current to the new island. Drifting islands, parallax clouds, flowing particles on the open currents, drag to pan,
  pinch or the zoom button. Reduce motion stops all of it.
- **Resets on Reforge** (each climb is a new route; Summit stays permanent). Nothing persists: the Summit tree already carries the
  permanent layer, and a fresh route each climb is the replay hook.

### Auto-buy (G13)
- Steady Hands buys the best-value unit when affordable. When it is not, it waits only if the gold the next **10 s** should bring
  covers the gap (on a Guardian, only the Guardian's own fall counts: a Guardian pays nothing until it falls); otherwise it buys
  the best-value affordable unit. One `buy` event per unit per pass (`auto: true`, total levels and cost). It never spends picks,
  Embers, Summit perks or the dragon's growth: those are scarce choices the player makes. `view.autoBuyHint` says why it is idle
  (locked, off, or saving for a named unit).

### Enemies fight back, and the Guard (added the same day)
- Every enemy attacks on its own rhythm from ~1.5 s into a fight. Kinds: **Strike** (the Climber), **Volley** (the rearmost crew
  member), **Slam** (everyone, slow wind-up), **Venom** (damage over 3 s), **Stun** (benches the strongest crew member 2.5 s),
  **Charge** (a big hit on the Climber, long wind-up, its red tail cannot be Guarded). Minions are mostly easy (band 3+ adds
  normal moves); Guardians are normal with 1-2 hard moves (one more from floor 35). A hard move has at most one twist: a varied
  wind-up (+-120 ms, the ring shows it honestly), a double hit 250 ms apart, or a feint (a fake glint 300 ms before the real one).
  Each pattern is scaled so its party damage per second equals the plain strike rhythm, so the tuned survival balance holds.
- Crew members have 100 HP each: at 0 they are knocked out (0 DPS) for 8 s or until the next floor. Kills heal them too.
- **Guard** (bottom-right button, 60 px): press as the attack lands. PERFECT (easy +-90, normal +-70, hard +-55 ms): no damage, the
  enemy staggers 1 s (a Guardian's timer stops), the combo jumps and a x3 crit counter lands. GOOD (+-200 / +-150 / +-110 ms):
  -60% damage. Anything else is a whiff: Off-balance 1.2 s (no Guard, +25% damage taken), so mashing is punished. The ring
  shrinks onto the button's edge at the landing; green easy, gold normal, orange hard, red = do not Guard. One coach line the
  first time: "Tap GUARD as the strike lands!" The sim's Active bot never Guards (every gate still passes); Guard is a skill bonus.

### Counted taps (GCAP "Idle By Design": not rewarding faster clicks)
Taps count up to **15 per second** (a burst of 3 for a quick double tap); a tap past the cap still animates but deals nothing, so
auto-clickers and frantic mashing gain nothing and skill (combo upkeep, Guard timing, ability timing) is what wins. The cap runs on
the app's wall clock (runtime only, never saved); the sim's 5 taps/s never reach it.

### Saves
Save version 2 with a migration chain (`codec.ts migrate`, each step pure). A v0.1 save loads: its Boons plus a pending offer become the same number of unspent atlas picks (the atlas opens with them), Boon
effects clear, the party starts at full HP. `game/tests/unit/atlas.test.ts` and `tests/e2e/atlas.spec.ts` prove it.
