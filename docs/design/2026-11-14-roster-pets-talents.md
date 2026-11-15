# Roster: allies, pets and the hero talent tree (v0.2 slice-roster, 2026-11-14)

Hunter, verbatim: "design a cool pet system as well, something about a pet you can get, make different models with them, not
just allies, but pets, make sure there is an ally system of which ally you want to use, make them have different weapons,
maximum is 2 simultaneous allies at a time and a pet, make pets only animals, and they give different buffs to your team based
on what they do and have a small little auto attack with different stats and stuff and can level up, then amke sure we can
swap our allies somewhere and theres different ones to choose from and talent trees for them, and make a HUGE talent tree
system for our main hero as well".

Everything here is our own: names, trees, numbers and wording. No reference material was opened.

## 0. What ships in this slice (pure modules + UI behind a host; no engine wiring)
| file | owns |
|---|---|
| `core/allies-data.ts` | ids, the 12-ally table, duos, the shared gold curve, `RosterMods` / `RosterProc` / `ModPatch` types, caps |
| `core/allies.ts` | ally reducers (swap, buy levels, rank XP, ally talents), unlocks, summon/forge hooks, `rosterMods()` + cache, `softCap()` |
| `core/pets-data.ts` | the 11-pet table (10 animals + Vesper), growth tiers, skill nodes |
| `core/pets.ts` | pet reducers (activate, XP, treats, hatch, skills), buff and attack maths |
| `core/talents-data.ts` | the compact branch table and the generator that builds the 199-node graph |
| `core/talents.ts` | hero XP and levels, the point economy, allocation, keystones, respec, path finding, recommended paths |
| `core/roster-codec.ts` | `RosterState` (v1), `newRoster`, `decodeRoster` (never throws), `validateRoster`, v0.1 migration |
| `ui/roster/*` | Roster, Ally detail, Pet den, Hero tree screens, `RosterUiHost`, art placeholders, `roster.css`, the lab harness |

**Import rule** (same as gear): nothing here imports `engine.ts`, `balance.ts` or `codec.ts`. Read-only type imports from
`api.ts` only. Wave 2 makes the engine import the roster.

## 1. Allies (replaces "5 always-on crew")
- **2 active slots** + the Climber + 1 pet. Slot B opens when a second ally is owned. Inactive allies keep their climb levels,
  rank and talents. At least one ally stays active.
- **Battle presentation** (Hunter: "the highlight should be seeing the fight between your units and the enemies"): the 2
  active allies and the pet are drawn **large and readable next to the Climber**; the roster screens are dense menus that stay
  out of the way (compact cards, no oversized banners) and the hero tree is full-screen only while open.
- **Swap** in the Roster screen, between fights only: `swap` is refused while a boss fight runs (`ctx.boss`); otherwise the new
  ally steps in at the next enemy spawn (the engine applies it on `spawn`).
- **Two progressions per ally**:
  - *Climb levels* (gold, per climb, reset by Reforge exactly like crew levels today; the first active ally restarts at Lv 1).
    Every ally uses ONE shared curve, so the choice is about role, never tier.
  - *Rank* 1-15 (permanent): ally XP from fights while active (1 per kill, 10 per Guardian) and duplicates (800 XP). Each rank
    gives +1.5 % ally DPS, +3 % ally HP and 1 talent point in that ally's own tree (ranks are idle-axis power: kept small, §4.2).
- **Shared gold curve** (calibrated against today's 5-crew envelope, test `roster-allies.test.ts`):
  `dps(L) = 4 × L × 2^floor(L/25) × 1.75^(breakthroughs passed)`, breakthroughs (×1.75) at levels 75/110/150/200/260/330;
  `cost(L → L+1) = 10 × 1.07^L` (G2's growth; Captain's crew discount still applies). Two allies at equal gold land at
  geometric mean ×1.00 (pointwise 0.48-1.59: two units' ×2 milestones land in step where five crew staggered theirs) of
  today's best 5-crew DPS from 1e2 to 1e100 gold; pet + ranks + talents sit on top (§4).

| id | name | weapon | role | type | rhythm | DPS × | HP × | signature | answers |
|---|---|---|---|---|---|---|---|---|---|
| brann | **Brann Ropewright** (crew1) | Grapnel Anchor | Bruiser | physical | 1.2 s | 1.10 | 1.30 | *Hook & Haul*: every 4th swing staggers the target 0.4 s | charge −25 % |
| wren | **Wren Skyarrow** (crew2) | Windrune Longbow | Archer | wind | 0.8 s | 1.00 | 0.80 | *Split Wind*: every 5th shot splits to 2 more enemies at 50 % | volley −30 % |
| lumen | **Lumen Vael** (crew3) | Sunlantern Staff | Mage | light | 1.6 s | 0.95 | 0.80 | *Daybreak Flare*: splashes 40 % to every other enemy; +15 % by Day | venom −40 % |
| kesh | **Kesh Tempest** (crew4) | Thunder Chains | Chain caster | storm | 1.0 s | 1.00 | 0.85 | *Arc Chain*: each hit jumps to 2 more enemies (60 %, 36 %) | stun −50 % |
| astra | **Astra Vey** (crew5) | Comet Lance | Lancer | star | 1.4 s | 0.95 | 1.20 | *Comet Charge*: +30 % to bosses and elites; the first hit on a boss ×3 | slam −25 % |
| marro | **Marro Stonewake** | Ridgebreaker Greatsword | Cleaver | physical | 1.5 s | 1.10 | 1.20 | *Ridge Cleave*: hits the front two; +5 % per kill for 5 s (×3) | strike −20 % |
| sela | **Sela Farshot** | Long-sight Arbalest | Sniper | physical | 2.2 s | 1.10 | 0.75 | *Weak Point*: +20 % crit; +1× crit damage on bosses; interrupts one charge-up per fight | volley −30 % |
| nix | **Nix Duskfeather** | Dusk Fangs (twin daggers) | Skirmisher | shadow | 0.5 s | 1.05 | 0.80 | *Nightbleed*: every hit bleeds 20 % more over 3 s; +15 % at Night | stun −50 % |
| hale | **Hale Ironwall** | Cliffwall Tower Shield | Tank | physical | 1.8 s | 0.60 | 2.20 | *Bulwark*: takes 35 % of strikes aimed at the party at −50 %; blocks one slam per boss | strike −20 % |
| corin | **Corin Lilt** | Galewood Lute | Bard / healer | sound | 1.2 s | 0.55 | 0.90 | *Hearthsong*: party heals 1.5 % max HP per s while the combo is ≥ ×1.5; combo time +0.15 s | venom −40 % |
| dagny | **Dagny Emberhand** | Rune Gauntlets | Brawler | fire | 0.7 s | 1.00 | 1.10 | *Rune Rhythm*: +4 % damage per combo step above ×1 (max +40 %) | slam −25 % |
| sorrel | **Sorrel Mournwind** | Harvest Moon Scythe | Reaper | moon | 1.6 s | 1.00 | 1.00 | *Reap*: +100 % to enemies under 25 % HP; +10 % at Night | charge −25 % |

- **Answers** (the enemy attack kinds of slice-atlas): every active ally cuts the damage of one kind; two allies answering the
  same kind add, capped at 60 %. The tank and the bard also act on the party (taunt, heal), which is how "allies interact with
  enemy attacks".
- **Unlocks** (any one source): Brann at start; Wren floor 5; Lumen 12; Kesh 20; Astra 30 (today's crew floors); Hale = stage 1
  boss (floor 10); Marro = stage 2 boss (floor 20); Corin = trophy `guardPerfect25` or floor 35; Nix = stage 4 boss or a
  summon; Sela = floor 45 or a summon; Sorrel = stage 5 boss or a summon; Dagny = Forge recipe `runeGauntlets` or a summon.
- **Summons hook** (`rosterSummon(r, rarity, rng)`, called by gacha.ts per pull at integration): an Epic pull gives an ally with
  5 %, a Legendary with 25 % (a summonable ally not yet owned, else 800 ally XP to a random owned summonable). Pets: 3 % / 12 %
  (an egg, else 3 treats).
- **Duos** (both active): Wall & Song (Hale + Corin: party HP +20 %, regen +0.5 %/kill), Crossfire (Wren + Sela: crit +3 pts,
  both +10 %), Rope & Ridge (Brann + Marro: both +8 %), Stormlight (Lumen + Kesh: signatures +25 %, both +6 %), Duskreap
  (Nix + Sorrel: both +15 % at Night), Starwall (Astra + Hale: slam −20 %, Guard window +8 ms), Ember Ballad (Dagny + Corin:
  combo cap +0.2×), Live Wire (Kesh + Dagny: both +8 %, combo time +0.2 s). Duo bonuses scale with the *Duo bonus* talents.
- **Ally talent tree** (19 nodes, generated): three branches of 6 — *Edge* (DPS +3 % ×4 incl. 5 % faster attacks, boss damage +8 %,
  mastery +8 %), *Craft* (signature power +10 %/node, +25 % notable), *Bond* (ally HP +8 % ×2, answers +5 pts, party tap +2 %,
  combo time +0.05 s, duo +25 %) — and a **capstone** (needs 12 points in the tree; each ally has its own named capstone:
  signature power +50 % plus +10-12 % DPS, boss damage, attack speed, HP or combo time).
  Points = rank (max 15) → 15 of 19 nodes: a real choice. A node needs the one above it in its branch.

## 2. Pets (animals only)
One active pet. Every pet: a **team buff** themed to what it does, a small **auto-attack**, levels 1-30, 3 visual **growth
tiers** (small 1-9, medium 10-19, large 20-30: evolutions at 10 and 20) and **4 skill nodes** (3 ranks each, unlocked at levels
1/5/10/20; skill points = floor(level / 3) → 10 at 30, 12 ranks exist).
- **Attack maths** (Vesper's proven model, generalised): the pet's charge collects the team's damage since its last attack;
  an attack deals `share × charge × (guardianMult on Guardians) × petPower`. Over time the pet deals `p / (1 + p)` of all
  damage for any profile, so it never needs re-tuning per floor. Triggers: a timer, or every N taps (tap pets only work for
  an active player, by design).
- **Pet XP**: 1 per kill and 10 per Guardian while active, treats +150. `xpToNext(L) = 65 × L` → L10 ≈ day 1, L20 ≈ day 7.
- Pets come from Den eggs (quests, the calendar, stage bosses) and the summon hook; an egg hatches after 15 battles (Vesper 25).

| id | animal | rarity | buff (Lv 1 → 30) | attack | share 1 → 30 | extra |
|---|---|---|---|---|---|---|
| vesper | **Vesper**, dragon (Legendary) | 4 | +5 → 15 % damage to Guardians | breath every 3 s, fire | 5 → 28 % | ×2.4 on Guardians (today's) |
| stormhawk | Storm Hawk | 3 | +2 → 6 pts crit chance | dive every 8 taps, storm | 4 → 18 % | crits of its dive count for Storm Charge |
| emberfox | Ember Fox | 2 | +5 → 20 % gold | bite every 2.5 s, fire | 3 → 14 % | 5 % of its hits drop ×3 kill gold |
| frostlynx | Frost Lynx | 2 | enemy strikes come 4 → 12 % slower | pounce every 2 s, frost | 3 → 14 % | each hit chills: next strike +0.2 s |
| moonowl | Moon Owl | 3 | Guard windows +4 → 12 ms (×2 at Night) | swoop every 4 s, moon | 4 → 16 % | share ×1.5 at Night |
| ironboar | Iron Boar | 1 | party HP +6 → 24 % | charge every 3.5 s, physical | 3 → 13 % | every 3rd charge staggers a boss 0.3 s |
| whalecalf | Sky Whale Calf (grounded) | 3 | offline gold +10 → 40 % | spout every 5 s, water | 3 → 13 % | heals 1 % HP per spout |
| cliffgoat | Cliff Goat | 1 | combo time +0.1 → 0.4 s | headbutt every 10 taps, physical | 4 → 17 % | its headbutt adds 1 combo step |
| mistwolf | Mist Wolf | 2 | ally DPS +3 → 10 % | bite every 1.5 s, shadow | 3 → 13 % | bites bleed (+20 % over 3 s) |
| thunderram | Thunder Ram | 3 | ability power +5 → 20 % | ram every 12 taps, storm | 5 → 20 % | 1 s off every ability cooldown per ram |
| glasswing | Glass-wing Swarm (perched) | 2 | tap damage +3 → 12 % | flutter every 1 s, light | 2 → 11 % | — |

Rarity scales nothing hidden: the table is the truth. Skill nodes per pet: *Bond* (buff +8 %/rank), *Fang* (share +6 %/rank),
*Instinct* (its extra +20 %/rank; pets without an extra: +10 % on Guardians/rank), *Signature* (a named upgrade: attack interval −10 %/rank or taps −1/rank).

**Vesper decision (needs Hunter's yes):** Vesper stays as the **Legendary pet**, a beast like the others. Her egg → hatchling →
drake → sky dragon stages become the 3 growth tiers plus the egg; her breath keeps today's numbers, so a v0.1 player loses
nothing (§6).

## 3. Hero talent tree: "Skyforged Paths" (permanent; survives Reforge)
- **199 nodes**: a Basecamp hub, 6 branches × 32 nodes, 6 bridge nodes linking neighbouring branches. Branches: **Blade** (taps,
  crits, boss damage), **Bulwark** (HP, damage cut, Guard), **Gale** (combo, abilities, cooldowns), **Beastbond** (pets),
  **Warband** (allies), **Fortune** (gold, offline, timers).
- Per branch (generated from one table row): a 12-node spine (notables at 4, 8 and the Peak at 12), a left fork off spine 4
  and a right fork off spine 8 (9 nodes each, notable at 5), each ending in a **keystone**. Bridges hang off spine 6.
- Kinds: small (1 point), notable (1 point, named, bigger), keystone (2 points, a build-defining trade-off). **Keystones**: the
  two in a branch exclude each other; at most 3 keystones in all.
- **Points**: `(level − 1) + floor(level / 10) + bonus` where bonus = stage-boss first kills (stages 1-11) + trophy grants
  (max 10). Lv 100 → 109 + up to 21 = 130 points against 192 spendable node-points: about two thirds of the tree.
- **Hero level** 1-100, account XP: kill `1 + floor(floor/20)`, Guardian `10 + floor(floor/2)`, stage boss first kill
  `150 × stage`, quest 60, offline `10 %` of the live kill rate. `xpToNext(L) = round(24 × L^1.45)` → measured Lv 21 / 50 / 100
  on day 1 / 7 / 30 under the ASSUMED pacing in `roster-talents.test.ts` (2 h then 1 h live a day, 25 kills/min, 8 h offline).
- **Allocation**: a node needs an allocated neighbour (the hub starts allocated). The UI allocates a whole path at once.
  **Respec**: gold = 30 minutes of income (min 1 000); free once every 7 days, and the first ever is free.
- **Active play first** (Hunter's die-if-you-don't-attack rule): the tap, combo and Guard axes get the big numbers; the idle
  axes (ally DPS, offline gold) are capped inside the roster (`ROSTER_CAPS.crew` ×1.8, `offlineGold` ×1.8) and Hearth Hoard is
  the only idle keystone (it costs tap damage).

| branch | smalls (spine / left / right) | notables | keystones (pick one) |
|---|---|---|---|
| Blade | tap +2 % / crit +0.4 pt, crit dmg +0.05× / boss +3 %, tap +2 % | Honed Edge, Rhythm of Steel, Keen Instinct, Headsman's Draw, **Skyforged Blade** | Glass Edge (tap ×1.3, HP ×0.8) · Thousand Cuts (every tap strikes twice at 60 %, crit dmg −1×) |
| Bulwark | HP +4 % / damage cut +0.8 % / Guard +2 ms, regen +0.2 % | Stone Skin, Deep Breath, Steady Stance, Second Wind, **Unbowed** | Riposte (a PERFECT Guard counters for 8× tap; tap −10 %) · Iron Vow (HP ×1.5, regen +1 %, combo cap −0.5×) |
| Gale | combo time +0.06 s / ability power +3 %, cooldown −1 % / combo cap +0.03× | Quickstep, Crescendo, Storm Battery, Quick Wits, **Eye of Calm** | Overcharge (ability power ×1.5, cooldowns ×1.3) · Eye of the Storm (combo cap +0.5×, fades twice as fast) |
| Beastbond | pet power +3 % / pet buff +4 % / pet speed −1.5 %, pet power +2 % | Fang and Claw, Wild Rhythm, Kindred, Quick Paws, **Heart of the Herd** | Pack Leader (pet buff ×1.6, ally DPS ×0.85) · Apex Bond (pet power ×1.8, pet buff off) |
| Warband | ally DPS +1 % / ally HP +4 % / duo +5 %, answers +2 pts | Drill Sergeant, Marching Drum, Shieldmates, Duo Drills, **Banner of the Climb** | Vanguard (slot B closes; slot A ×2.2 DPS, ×1.6 HP) · Shared Rhythm (allies +6 % per combo step, −20 % under ×1.5) |
| Fortune | gold +2.5 % / offline +3 % / Guardian time +0.3 s, Gold Rush +0.5 s | Prospector, Gold Fever, Patient Purse, Borrowed Time, **Sunvault** | Hearth Hoard (offline ×1.5, tap ×0.9) · Gilded Climb (gold ×1.5, Guardian time −4 s) |

**Recommended paths** (UI toggles): *Striker* (Blade → Gale), *Warden* (Bulwark → Warband), *Tamer* (Beastbond → Fortune):
a greedy planner over the graph toward each preset's target notables and keystone (`recommendedPath`).

## 4. Balance
### 4.1 RosterMods (the modifier contract; same convention as GearMods)
`rosterMods(r)` returns one object, cached by `r.rev` (every reducer that changes a modifier bumps it; climb levels do not).
Multipliers are 1 when neutral, additives 0. Within the roster all `+%` shares on an axis add (talents + ally talents + pet
buff + duo), then keystone multipliers multiply, then `ROSTER_CAPS` clamp. Application by the engine:
- `tapDamage × tap`; ally DPS = `allyDps(level) × allies[i].dpsMult × crew`; gold × `gold` (offline also × `offlineGold`);
  crit chance + `critChance`, crit multiplier + `critMult`; cooldowns × `cooldown`; ability strength × `abilityPower`;
  combo grace + `comboTime`, combo max + `comboCap`; party max HP × `hp`, each ally's HP × `allies[i].hpMult`; strike damage ×
  (1 − `damageReduction`); regen + `regen` × max HP per kill; Guardian timer + `guardianTime`; Gold Rush + `goldRushTime`;
  Guard half-windows + `guardWindowMs` (GOOD never below ±110 ms stays atlas's rule); damage to bosses/elites × `bossDamage`;
  enemy strike interval × `strikeEvery`; the pet attack from `pet` × `petPower` and its interval × `petEvery`
  (gear's `dragon` / `breathEvery` multiply into these two).
- `procs`: one `switch` over `t` for the 5 talent kinds (doubleTap, counter, comboFade, solo, allyCombo); each `t` at most once
  (numbers add when merged). Per-ally signatures (12 kinds) sit on `allies[i].signature` (already scaled by `sigPower`), never
  merged; the pet's extra (9 kinds) on `pet.extra`; damage cuts per enemy attack kind on `answers` (≤ 60 % each).

### 4.2 Power budget (the roster's whole contribution, × over none) and the measured result
Metrics as in gear §9.2: **active** = `tap × crit factor` (crit factor `(1 + c(m − 1)) / 1.2`), **idle** = `crew × (1 + pet
share)` over `1 + Vesper's v0.1 share`, **survival** = `hp / (1 − DR)`, **gold** = `gold`. Builds: the *Striker* path for the
active player, the most idle-heavy legal build for the idle player. Hero level ↔ day: 1 = day 0, 20 = day 1, 50 = day 7,
100 = day 30. Measured by `roster-balance.test.ts` (values filled in from the test output, §8).

| metric (the build that specialises in it) | budget Lv 1 / 20 / 50 / 100 | measured Lv 1 / 20 / 50 / 100 | |
|---|---|---|---|
| Active damage (Striker: Dagny + Corin, Glass-wing) | ×1.0-1.2 / 1.3-2.0 / 2.0-3.4 / 3.0-5.0 | ×1.00 / 1.69 / 3.12 / 3.48 | PASS |
| Idle damage (idle build: Brann + Marro, Mist Wolf) | ≤ ×1.15 / 1.5 / 2.0 / 2.5 | ×1.03 / 1.49 / 1.84 / 2.21 | PASS |
| Survival (Warden: Hale + Corin, Iron Boar) | ×1.0-1.3 / 1.1-2.0 / 1.3-2.8 / 1.6-3.5 | ×1.00 / 1.84 / 2.60 / 2.88 | PASS |
| Gold (Tamer: Wren + Sela, Ember Fox) | ×1.0-1.3 / 1.0-1.6 / 1.05-2.2 / 1.1-2.6 | ×1.00 / 1.44 / 1.93 / 2.15 | PASS |
| Active ÷ idle | ≥ 1.25 from Lv 50 | 0.97 / 1.13 / 1.70 / 1.58 | PASS |
| Striker survival (Glass Edge trade-off) | ≥ ×0.75 | ×1.00 / 1.00 / 0.80 / 1.21 | PASS |
| Pet share of all damage, p/(1+p) | 2-25 % once grown | active 4.6 / 8.5 / 14.5 %, idle 6.8 / 14.8 / 20.0 % | PASS |
The first pass measured idle ×4.7 at day 30 (rank +5 %/rank × ally tree × duo × crew talents all multiplying) and active ×4.5 at
day 7 (combo cap ×1.58): both were cut in the data (rank 1.5 %, smaller Edge/duo/Warband numbers, Eye of the Storm +0.5×, combo
cap ≤ +1×). The bands were restated once, before the second measurement, to name the specialised build each one applies to.

**Per-source damage shares** (targets for the wave-2 sim re-tune; the pet share is exact maths, the rest are sim targets):
| source | Active Lv 1 / 20 / 50 / 100 | Idle Lv 1 / 20 / 50 / 100 |
|---|---|---|
| Climber taps (+ combo) | ≥ 45 % / 50 % / 55 % / 55 % | 0 |
| Allies (2) | 45 / 35 / 28 / 25 % | 90 / 86 / 84 / 82 % |
| Pet | 5 / 10 / 14 / 17 % (= p/(1+p)) | 5 / 10 / 14 / 17 % |
| Ally/pet procs | ≤ 5 % | ≤ 5 % |
The "crew-only loses at par" rule holds because allies + pet alone are the idle column: capped at ×2.0 while the active
column reaches ×3-5 and taps carry ≥ 45 % of Active damage (AT1's ≥ 40 %).

### 4.3 Stacking maths and the soft cap
Every damage axis is a product of systems: `D = base × Sparks × class × boons × atlas × gear × roster × combo × Overdrive`.
Each system already caps itself (gear `CAPS`, `ROSTER_CAPS`, atlas tiers). The permanent non-Spark systems (gear × roster ×
atlas) then pass one soft cap per axis so a lucky stack cannot explode:

`soft(M) = M` for `M ≤ S`, else `S × (M / S)^k`, with `k = 0.5`, exported as `softCap(M, S, k)`.

| axis | S (knee) | example: gear ×5.3 · roster ×3.6 · atlas ×1.6 = ×30.5 → |
|---|---|---|
| tap (active) | 12 | 12 × (30.5/12)^0.5 = **×19.13** |
| ally DPS (idle) | 3 | gear ×1.35 · roster ×2.0 · atlas ×1.1 = ×2.97 → ×2.97 (under the knee) |
| gold | 4 | gear ×2.05 · roster ×1.6 · atlas ×1.2 = ×3.9 → ×3.9 |
| survival | 6 | gear ×2.95 · roster ×2.4 · atlas ×1.3 = ×9.2 → 6 × (9.2/6)^0.5 = **×7.4** |
Sparks stay outside the soft cap (they are the prestige loop's reward, and G3b measures them). The knee sits above the
day-30 budget product, so honest play never touches it; it bites only on stacks past the budget. Unit-tested: continuous at
S, monotonic, never above M.

## 5. UI (new files, behind `RosterUiHost`)
`mountRoster(el, host, { screen })` → `{ show(screen, arg?), update(), destroy() }`. Screens: **Allies** (party strip, 2 active
slots, duo banner, ally cards; swap by tap-slot-then-card, drag a card onto a slot, or the detail's buttons), **Ally detail**
(sheet: stats, signature with live numbers, duos, the 19-node tree, respec), **Pet den** (pet grid, model, level/XP, buff and
attack with live numbers, evolution preview at 3 sizes, skill nodes, Set active, Feed), **Hero tree** (a pannable, zoomable map:
one SVG edge layer + DOM nodes in one transformed layer, 60 fps pan via `translate3d/scale` in rAF only, labels at near zoom,
node card with exact numbers and the totals, path highlight with its point cost, keystone glow, search, branch/kind filters,
Striker/Warden/Tamer path toggles). Type ≥ 14 px body, ≥ 12 px labels. Only transform/opacity animate.

```ts
interface RosterUiHost {
  state(): RosterState;                       // read-only snapshot
  ctx(): RosterCtx;                           // bestFloor, boss, day, gold, goldPerMin, phase
  act(a: RosterAction): RosterResult;         // the host runs core rosterAct(), saves, re-renders, toasts errors
  onChange(cb: () => void): () => void;       // subscribe; returns unsubscribe
  art(id: string): string | null;             // painted art URL (manifest) or null → built-in SVG
  fmt(x: number): string;                     // engine.formatNumber
  close(): void;
}
```
Integration (wave 2):
- Code-split the screens (`import('./ui/roster')`); open them full-screen from a Roster button and close back to the fight. The
  hero tree is full-screen only while open.
- Wire `/?roster=1` to `mountRosterHarness` (one line in the app boot). Today the lab page is `src/ui/roster/lab.html` (dev
  server), `?screen=allies|ally|pets|tree&ally=&pet=&node=&boss=1&fresh=1`; `window.__roster` exposes `state()` and `act()`.
- Engine: replace `crew: Record<CrewId, number>` by the roster (2 active slots), crew HP by per-slot HP (`allies[i].hpMult`), the
  dragon by `roster.pet` + `run`; map GameEvents to `gainXp` (kill / fail / stageBoss / quest / offline), call `checkUnlocks` on
  newBest, `rosterSummon` per gacha pull, `forgeUnlock` per craft, `reforgeRoster` on Reforge; apply `rosterModsCached` like GearMods.
- Battle (the highlight): draw the 2 active allies and the pet large next to the Climber with their weapon art, attack rhythm
  (`allies[i].every`) and the pet's attack on its trigger; a swap steps in at the next spawn.
- Leaderboard: `teamSnapshot(state)` + `allyTags` / `petTags` (slice-chat `teamArchetype`).
- e2e: `tests/e2e/roster.spec.ts` starts its own Vite dev server (`SKY_NO_SERVER=1 npx playwright test tests/e2e/roster.spec.ts`).

## 6. Save and migration
- `RosterState` (`v: 1`) is the optional `roster` field of the save body. `decodeRoster(x)` never throws: `undefined` → the v0.1
  migration needs the game state, so `migrateFromV01(game)` builds it; a damaged field is repaired with a note; a future
  version → fresh + `future: true` (do not overwrite the stored copy). `validateRoster(r)` = the notes a decode would produce.
- **v0.1 → roster**: crew1-5 → Brann, Wren, Lumen, Kesh, Astra (owned when their level > 0 or their unlock floor is reached).
  Each ally's climb level = the most levels the gold it already cost buys on the shared curve (gold-for-gold, so the climb
  keeps its strength). The two strongest become active. Rank starts at 1. Hero XP from lifetime stats (2 per kill, 15 per
  Guardian kill) → a level and points; stage bosses already passed count as first kills. **Vesper**: a found egg stays an
  egg (battles kept); a hatched dragon of level d becomes Vesper at pet level `[1,4,7,10,13,16,20,23,26,30][d−1]` (drake =
  10, sky dragon = 20, her breath share unchanged at every mapped level); breath timer and charge carry over.
- **Measured**: a mid-game v0.1 climb (crew 120/95/80/60/31) keeps ×0.58 of its crew DPS in its two allies before the pet
  (the three benched allies keep their converted levels). It lasts until the next Reforge resets climb levels; wave 2 may refund
  the benched allies' gold instead if Hunter prefers (a decision, not made here).
- Tests: round trip, every repair path, fuzz (decode of mutated states never throws and always validates), v0.1 fixtures.

## 7. Performance
- Mods: computed on change only (cached by `rev`), never per tick; the engine's per-tick cost is a lookup.
- Tree: 199 DOM nodes + 1 SVG with 4 edge paths (base / allocated / path / recommended), rebuilt only on allocation or
  selection; pan and zoom write one `transform` per rAF. Labels toggle with one attribute at a zoom threshold.
- Screens are code-split (Settings/Forge pattern); the SVG art placeholders are strings, no requests.

## 8. Measured (2026-11-14)
- Unit: 47 roster tests (allies 13, pets 9, talents 10, codec 6, balance 9) in `game/tests/unit/roster-*.test.ts`; full suite 138/138.
  e2e: `roster.spec.ts` 16/16 (4 tests × 4 phone projects, WebKit).
- Budget: §4.2. Ally curve parity: geometric mean 1.00. Hero pacing: Lv 21 / 50 / 100 on day 1 / 7 / 30 (ASSUMED pacing).
- Screens: 17 lab states at 402x874 (WebKit) and 1440x900 (Chromium): 0 page errors, 0 horizontal overflow, 0 text overlaps
  outside the map, no text under 12 px. Map labels: 0 overlaps at the desktop opening zoom; 1-3 at the phone opening and at far
  zoom (labels never render under 12 px on screen, so some touch at far zoom; each sits on its own pill and stays readable).
- Perf: mods are cached by `rev` (one WeakMap lookup per read); the tree writes one transform per rAF while panning, and node
  classes change only on a state change (199 nodes, 1 SVG with 4 paths). Measured over 120 frames of automated pan:
  Chromium 1440x900: JS p95 0.4 ms per frame, frames 16.7 ms mean / 17.7 ms p95, JS heap 10 MB. Windows WebKit at 402x874
  (iPhone proxy): idle 17 ms per frame; panning 42 ms at DSF 3 and 25 ms at DSF 2 with JS ≤ 2 ms (timer-quantized), so the
  cost is raster/composite, not script, and the keystone glow is not the cause (no change with it off). These runs went
  through heavy.mjs's 20 % CPU cap, and this proxy already read 38-40 ms for the whole v0.1 game (KB gotcha). A real iPhone pan
  is wave 3's perf-audit item (G6b); if it misses, cut the raster by splitting the edge SVG into per-branch tiles first.
