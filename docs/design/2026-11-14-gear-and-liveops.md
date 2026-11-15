# Gear, gems, forge, summons and live-ops: design (v0.2, slice-gear)

Date: 2026-11-14. Status: wave-1 design + pure core, tuned with `sim/gear-econ.ts`. Wave 2 wires it into GameState, the view,
the codec and the engine, builds the UI (`2026-11-14-gear-ui.md`) and the art (`docs/assets/gear-art.md`).
Hunter, verbatim: "custom items … rings necklaces … daily quests … login reward that you need to click … gatcha game style …
all the stats on the gear … gem crafting and enchanting … a REALLY polished game"; "classes of items, Common, Uncommon, Rare,
Epic, Legendary with colors"; "achievements … the Calendar, trophy system, the gems … from only bosses … different stages …
another currency … only at certain days of the month for login and its important" (all top right); "crafting weapons …
celestial weapons … you need all different gems and bosses beaten and certain level to craft it"; "different backgrounds
when you prestige … different stages have different backgrounds".

Everything is our own: names, numbers, layout. **Every number lives in `game/src/core/gear-data.ts`** (stages and eras in
`stages.ts`); this doc explains them, and the unit tests pin hand-checked values so the two cannot drift silently.

## 0. Pillars
1. **Gear rewards the player who plays.** The big numbers are tap, crit, abilities, combo and boss mechanics; crew damage is
   the smallest stat, capped (×1.35), and almost absent from main stats. An idle player still collects but cannot be carried.
2. **Every login is worth one tap, never a chore.** Rewards wait to be claimed; missing a day costs only the streak bonus.
3. **Disclosed odds, earned currency only.** No real-money purchase, no store, no price in money anywhere. Every rate and
   pity rule is on the summon screen, down to the odds of each unique.
4. **Nothing is destroyed.** Enchanting never breaks or downgrades; gems are never lost; salvage refunds; enchant levels move.
5. **Pure and deterministic.** Reducers take the state, an injected `Rng` and plain inputs; no clock, no DOM, no Math.random.

## 1. Modules
| file | owns |
|---|---|
| `core/gear-data.ts` | every type of the layer (`GearState`, `Item`, `GearMods`, `GearProc`, `LiveEvent`, `GearEvent`, `Reward`) and every table |
| `core/stages.ts` | stages, stage bosses, elites, eras (`stageOf`, `stageBoss`, `isElite`, `eliteName`, `eraOf`, `stageBg`) |
| `core/gear.ts` | new state, item rolls, stat values, inventory, wallet, rewards, caches, equip, sets, `gearMods`(+cached), power multiples, the metric counter, welcome gift |
| `core/gems.ts` | boss/elite drops (gems, forge shards, caches, first kills), codex, craft, sockets |
| `core/enchant.ts` | enchant (+pity, ward), expected costs, rebind, reshape, salvage, lock |
| `core/gacha.ts` | banners, pulls, pity, published and effective odds, Legendary selector |
| `core/daily.ts` | trusted time, day/week keys, resets, daily + weekly quests, login calendar, trader |
| `core/achievements.ts` | `feed()` (the one entry point for game happenings), trophies, titles, name colours |
| `core/forge.ts` | recipes, the requirement checklist, crafting, ascension, refining |
| `core/gear-codec.ts` | encode / decode (never throws, repairs per field) / validate, versioning, the "no gear" migration |
| `sim/gear-econ.ts` | 30-day economy sim, active vs idle: currency flow per week and power vs §9.2 |
**Import rule:** nothing here imports `engine.ts`, `balance.ts` or `codec.ts` (wave 2 makes the engine import gear; a back
import would cycle). Read-only imports: `api.ts` types, `assets.ts` (`guardianSlot`).

## 2. Rarity (exactly five drop classes, conventional colours) + craft-only Celestial
| rarity | colour | tile | stat × | subs | sockets | enchant cap | summon base | drift cache L1 |
|---|---|---|---|---|---|---|---|---|
| Common | `#b8bec9` | `#262a33` | 1.0 | 1 | 0 | +5 | 0 % | 60 % |
| Uncommon | `#4fd06a` | `#12301b` | 1.3 | 2 | 1 | +10 | 55 % | 26 % |
| Rare | `#4aa3ff` | `#0f2742` | 1.7 | 3 | 1 | +15 | 33.5 % | 10 % |
| Epic | `#b36bff` | `#2a1745` | 2.2 | 4 | 2 | +15 | 10 % | 3.4 % |
| Legendary | `#ffa53a` | `#3d2408` | 2.8 | 4 | 3 | +15 | 1.5 % | 0.6 % |
| Celestial (Forge only) | `#8ff7ff` + gold edge `#ffe9a8` | `#0b2b30` | 3.6, rolls maxed | 4 fixed | 3 | +20 | never | never |
- Glow tokens (`rgba` per rarity) in the table in code. Test: every colour ≥ 4.5:1 on the panel `#141a2e` and on its own tile.
- Legendary holds the old Mythic top end: 30 % of Legendaries roll a unique effect, so uniques are rarer inside the tier.
  Summons never give Common; nothing but the Forge gives Celestial (fuzz-tested).

## 3. Gear
### 3.1 Slots, bases, sets, uniques
- 8 slots: Weapon Charm, Helm, Armor, Boots, Ring ×2, Necklace, Relic. 23 bases, 3-4 looks per slot kind (names in the art list).
- Display name: `<Set> <Base>` for set pieces, the unique's name for uniques.
- Sets (Rare+ drops are set pieces 25 / 40 / 50 %), themed to the Sky Atlas routes:
  | set | 2 pieces | 4 pieces |
  |---|---|---|
  | Tempest | +3 % crit chance | each crit cuts ability cooldowns 0.25 s; ability power +25 % |
  | Hearthguard | party HP +20 % | damage reduction +12 %; regen +2 % per kill |
  | Wyrmfire | dragon power +20 % | Vesper breathes 20 % more often; dragon power +20 % |
  | Gilded Winds | gold +10 % | offline gold +40 %; Gold Rush +5 s |
- Ten Legendary uniques (the unique fixes slot and look; one copy owned; a second converts to dust). Their effect **upgrades
  at enchant breakpoints** (+10 and the cap): Thunderclap Charm (lightning every 50th/45th/40th tap, 30/35/40× tap),
  Twinfang Charm (every 8th/7th/6th tap strikes twice), Farsight Crown (crits on Guardians ×2/2.25/2.5), Embermantle (under
  30 % HP −50/55/60 % damage for 5/6/7 s), Galestriders (combo fades at 50/40/30 % speed), Gildgrasp Loop (4/5/6 % of kills
  pay ×10 gold), Echo of the Storm (crit cuts cooldowns 0.5/0.6/0.75 s), Wyrmheart Locket (Vesper's breath crits, +0/1/2×),
  Hearthward Pendant (blocks the first 1/1/2 strikes per floor), Sunsand Hourglass (Guardian fights start with 5/6/8 s of Overdrive).

### 3.2 Stats: exact formula, ranges and caps
`value = lerp(range[role], roll) × rarityMult × (scales ? ilvlMult(ilvl) : 1) × (1 + growth[role] × plus)`
- `roll` ∈ [0, 1] (3 decimals) is stored; values are always recomputed, so a retune moves every item. growth: main 0.10,
  sub 0.05 per enchant level. `ilvl = clamp(best floor at the drop, 1, 400)`; `ilvlMult(i) = 2 − e^(−(i−1)/150)`
  (×1 at 1, ×1.41 at 80, ×1.77 at 220, → ×2). Only open-ended % stats scale with item level.
| stat | main | sub | ilvl | cap in GearMods |
|---|---|---|---|---|
| Tap damage | 4-6 % | 1.5-2.5 % | yes | — |
| Crew damage | 2-3 % | 0.8-1.2 % | yes | ×1.35 total |
| Crit chance | 1-1.5 pts | 0.4-0.6 pts | no | +25 pts |
| Crit damage | +0.10-0.15× | +0.04-0.06× | no | +2× |
| Combo time | 0.3-0.5 s | 0.1-0.2 s | no | +3 s |
| Combo cap | +0.1-0.2× | +0.04-0.08× | no | +2× |
| Party HP | 6-9 % | 2-3.5 % | yes | — |
| Regen per kill | 1-1.5 % | 0.4-0.6 % | no | 8 % |
| Damage reduction | 2-3 % | 0.8-1.2 % | no | 50 % |
| Gold | 4-6 % | 1.5-2.5 % | yes | — |
| Ability cooldown | −2-3.5 % | −0.8-1.2 % | no | −30 % |
| Ability power | 4-6 % | 1.5-2.5 % | yes | — |
| Dragon power | 4-6 % | 1.5-2.5 % | yes | ×1.6 total |
| Offline gold | 8-12 % | 3-5 % | yes | — |
| Guardian timer | 1-1.5 s | 0.3-0.5 s | no | +12 s |
- Main stat pools: Weapon {tap} · Helm {crit dmg, HP} · Armor {HP, DR} · Boots {combo time, cooldown} · Ring {crit chance,
  gold, crew} · Necklace {ability power, dragon, regen} · Relic {Guardian timer, offline, combo cap}. Substats: distinct,
  never the main, drawn by weight (tap 10; crit chance, crit dmg, HP, gold 8; ability power 6; combo time, regen, DR,
  cooldown, dragon 5; crew, combo cap, offline, Guardian timer 4).
- **Why these numbers** (no public data exists for substat ranges, enchant rates or reroll costs; research lane L2 found none):
  they are the smallest values that still make a single drop visible on the Hero screen (+4-6 % tap is one "notch"), sized so
  the 30-day sim lands on the power budget of §9.2; capped utility stats ignore item level because they would hit their cap
  in days otherwise.

### 3.3 The GearMods contract (what wave 2 multiplies into the engine)
`gearMods(g)` sums every equipped main, substat and gem, adds set bonuses, applies the caps and returns one object; wave 2
keeps it and recomputes only when `modsChanged(events)` (never per tick; `gearModsCached` for anything else). Neutral =
`NEUTRAL_GEAR_MODS`. Application: `tapDamage × tap`, `unitDps × crew`, gold awards × `gold` (offline also × `offlineGold`),
crit chance + `critChance`, crit multiplier + `critMult`, ability cooldowns × `cooldown`, ability strength × `abilityPower`,
breath × `dragon` and its interval × `breathEvery`, combo grace + `comboTime`, combo max + `comboCap`, party max HP × `hp`,
strike damage × (1 − `damageReduction`), heal `regen` × max HP per kill, Guardian timer + `guardianTime`, Gold Rush +
`goldRushTime`, and one `switch` over `procs` (16 kinds incl. the Celestials'; each appears at most once, `critCdr` sums).

## 4. Gems: from bosses only
- Six types × tiers 1-8, value `= base × 1.5^(tier−1)`: Ruby tap 1.5 %, Sapphire crew 0.6 %, Topaz gold 1.5 %, Emerald HP
  3 %, Amethyst crit dmg +0.06×, Diamond tap/gold 0.6 % + crew 0.3 % + HP 1.2 % (Tier 8 = 17.1× base).
- **Sources: Guardians (Warden 20 %, Keeper 35 %), stage bosses (100 %, a second 35 %), elites (25 %).** Daily cap 40.
  Quests, the calendar, caches, summons and the trader never give gems (tested); boss trophies give one gem as a boss feat.
  Type and tier follow the **stage of the boss killed** (farming low stages yields low tiers):
  | stage | types | tier weights (T1…T7) |
  |---|---|---|
  | 1 | Ruby, Emerald | 100 |
  | 2 | + Topaz | 80 / 20 |
  | 3 | + Sapphire | 60 / 35 / 5 |
  | 4 | + Amethyst | 45 / 40 / 15 |
  | 5 | same | 0 / 50 / 40 / 10 |
  | 6 | + Diamond | 0 / 35 / 45 / 20 |
  | 7 | all | T3-T5: 50 / 40 / 10 |
  | 8 | all | T3-T5: 30 / 50 / 20 |
  | 9 | all | T4-T6: 50 / 40 / 10 |
  | 10 | all | T4-T6: 30 / 50 / 20 |
  | 11 | all | T5-T7: 50 / 40 / 10 |
  | 12+ | all | T5-T7: 30 / 50 / 20 |
  Type weight 20 each, Diamond 8. Tier 8 exists only by crafting.
- **Codex:** every type × tier ever obtained (48 cells), shown from the top-right Gems button.
- **Craft:** 3 → 1 of the next tier for `10 × 2^(tier−1)` Glimmer. **Sockets:** free to fill and to swap (research: free
  swaps; the old gem returns), type-restricted by slot (Weapon: Ruby/Amethyst/Diamond, Helm: Amethyst/Emerald/Diamond,
  Armor: Emerald/Sapphire/Diamond, Boots: Ruby/Sapphire/Diamond, Ring: Ruby/Topaz/Amethyst/Diamond, Necklace:
  Sapphire/Topaz/Emerald/Diamond, Relic: any), one of each type per item. Rare+ can open one extra socket for 5 Skyhearts.

## 5. Enchanting, rebinding, reshaping, salvage
- **Enchant** `p → p+1` up to the rarity cap. Glimmer `round(20 × 1.3^p × costMult)` (costMult 0.5 / 0.75 / 1 / 1.5 / 2 / 3),
  Starsilver `round(2 × 1.4^(p−7))` from +7. Base chance by target: +1..+5 100 %, +6 90, +7 80, +8 70, +9 60, +10 50, +11 45,
  +12 40, +13 35, +14 30, +15 25, Celestial +16..+20: 22, 20, 18, 16, 15 %.
- **Failure protection:** a failure costs the materials only; each failure on the item raises the next chance to
  `min(1, base × (1 + 0.5 × fails))` ("Resolve"), so +15 succeeds by the 7th try at the latest. **Ward** (from +7, 1-4
  Skyhearts by level) makes one attempt certain. Expected attempts (tested by hand and Monte Carlo): base 50 % → 1.625,
  base 25 % → 2.5657. Expected cost 0 → +15: Rare 6,642 Glimmer, Epic 9,967, Legendary 13,287 (+148 Starsilver, 22.2
  attempts); Celestial 0 → +20: 110,584 Glimmer + 1,210 Starsilver (its long track).
- **Rebind (decision on research's "enchant on the slot"):** levels stay on the item (Hunter asked to enchant the gear;
  uniques and Celestials upgrade at their own levels), but a level **moves** to a new item of the same slot kind for 20 % of
  the Glimmer spent, capped by the new item's rarity cap, so a better drop never feels like a loss.
- **Reshape** (reroll one substat; named so it never collides with the Reforge prestige): `100 × costMult` Glimmer +
  `min(15, 3 + 2 × reshapes)` Starsilver; the new stat differs from the main, the other subs and the old one. Celestials are fixed.
- **Salvage** (not equipped, not locked): Glimmer `round(base × (1 + ilvl/100))` (5 / 12 / 30 / 80 / 200 / 400) + Starsilver
  0 / 0 / 1 / 4 / 10 / 25, plus 60 % of what was spent on it; gems return. Inventory cap 150: an item over the cap salvages on
  arrival, and an auto-salvage setting (Common or Uncommon, never set pieces or uniques) keeps the bag clean.

## 5b. The Forge and Celestial weapons
- **"Level" = all-time best floor.** It already exists, survives Reforge, drives every other unlock, and is what Hunter sees
  climbing; a second XP level would be a new number to balance and to explain.
- **Recipes (12), each forged once** (an heirloom, never a farm; a unique also needs no copy owned): every recipe needs ALL
  of a best floor, named stage bosses and elites beaten, gems of several types at set tiers, stage materials, gold (minutes
  of current income, so it scales; the engine takes `res.goldCost`) and Skyhearts. A recipe is a "???" silhouette with a hint
  ("Defeat the Stage 6 boss (Starfield) to reveal") until its reveal stage's boss falls. `forgeStatus` returns the checklist
  (have / need / met / where to get it) and `forge` crafts only when that same checklist is all met (fuzz-tested).
  | recipe | out | floor | bosses / elites | Skyhearts |
  |---|---|---|---|---|
  | Wyrmfire Ember Fang | Epic | 12 | S1 / S1 | 0 |
  | Tempest Stormglass Edge | Epic | 25 | S2 / S2, S3 | 0 |
  | Gilded Cirrus Spike | Epic | 30 | S3 / S3 | 0 |
  | Hearthguard Duskwire Hook | Legendary | 45 | S4 / S4 | 2 |
  | Twinfang Charm | Legendary unique | 45 | S3, S4 / S4 | 3 |
  | Thunderclap Charm | Legendary unique | 55 | S5 / S5 | 5 |
  | **Skysunder** (Tempest) | Celestial | 100 | S6, S7 / S6, S7 | 25 |
  | **Emberward Blade** (Hearthguard) | Celestial | 110 | S7 / S6, S7 | 25 |
  | **Vesperfang** (Wyrmfire) | Celestial | 120 | S7, S8 / S7 | 30 |
  | **Dawnwake Scepter** (Gilded) | Celestial | 130 | S8 / S7, S8 | 30 |
  | **Polaris Lance** | Celestial | 160 | S9, S10 / S9 | 40 |
  | **Eventide Scythe** | Celestial | 200 | S11 / S10, S11 | 50 |
  Gem and material lists per recipe: `RECIPES` in gear-data.ts (Celestials ask for 3-5 different gem types at T4-T7).
- **Celestial signatures** (all reward active play; each upgrades at +10 and +20): Skysunder: every 25th tap a chain storm for
  40× tap, every 15th while the combo is 50+; Emberward Blade: each tap heals 0.2 % HP, taps +50 % at full HP; Vesperfang: taps
  charge Vesper 2× as fast, a breath during a 30+ combo hits ×2; Dawnwake Scepter: kills in a 20+ combo pay +100 % gold, a
  Guardian finished by a tap pays ×3; Polaris Lance: in Guardian fights each crit adds 0.5 s (max +10 s) and +2 % tap (max
  +60 %); Eventide Scythe: in a 40+ combo each kill adds +1 % tap until the combo breaks (max +60 %). Stats: rarity ×3.6,
  every roll maxed, 4 fixed substats, own enchant track to +20.
- **Stage materials:** one shard per stage band (Meadowstone, Cloudsilk, Storm-forged, Aurora Glass, Orbit Alloy, Starfire for
  stages 1-6; Comet Dust for 7-9; Crownlight for 10+). Drops only from that stage's bosses (stage boss 2 + 50 % a third,
  elite 60 %, other Guardians 25 %; daily cap 60), tested by fuzz. Refine 5 shards + `10 × stage` Glimmer → 1 bar.
- **Ascension:** a Legendary weapon (unequipped, unlocked) can be given up to halve (rounded up) every material of a
  Celestial recipe; its gems return.

## 6. Summons (earned currency only)
| banner | cost | pity |
|---|---|---|
| Skyward (standard) | the free daily pull, then 1 Summon Sigil or 100 Skyglass per pull | Epic+ within 10; Legendary soft from pull 45 (+6 %/pull), hard at 60 |
| Featured (rotates weekly: Tempest + Thunderclap, Hearthguard + Embermantle, Wyrmfire + Wyrmheart, Gilded + Gildgrasp) | 1 Skyheart per pull, ×10 = 9 | same rules, separate counters that carry over across rotations; 75 % of Rare+ are featured-set pieces; a Legendary is the featured unique 50 %, and after a miss the next is guaranteed (long run 2/3 of Legendaries) |
- Base odds: Uncommon 55 %, Rare 33.5 %, Epic 10 %, Legendary 1.5 %. **Effective (pity included, exact stationary distribution,
  checked against 100,000 seeded pulls): Uncommon 51.52 %, Rare 31.38 %, Epic 14.22 %, Legendary 2.88 %, one Legendary per
  34.75 pulls on average.** Per-kind odds are equal (1/7) and per-unique odds are listed (`oddsDetail`); no hidden spread.
- Duplicate unique → 300 Glimmer + 15 Starsilver ("Echo"). Pulls over the inventory cap salvage. **Legendary selector:**
  60 Skyhearts for a chosen unique, or a chosen slot + set at Legendary.

## 7. Live-ops
### 7.1 Time and cheating (the rule)
- **Trusted now:** online, host time: wave 2 calls `GET /__time` → `{"now": <epoch ms>}` (`Cache-Control: no-store`, behind the
  passcode cookie; spec for `tools/serve/serve.mjs`) at boot and on resume, or reads the `Date` header of `/__save` (1 s
  resolution), and keeps host time running with `performance.now()` (monotonic) between fetches. The client only sends claim
  intents to itself; the host is the time authority. Offline, `trustedNow` uses the device clock but never below the
  high-water mark `g.clock.hw`, which travels in the save (cloud saves carry it to a new device).
- **Day key** = the local calendar day, `floor((now + tz·60000) / 86400000)` with `tz = −getTimezoneOffset()` at that
  instant (DST days of 23 h / 25 h are one day each; tested). **Week** = Monday-based.
- Resets happen only when the day key **rises**. Moving the clock back, or flying west, changes nothing; a forward jump
  offline only borrows days, and once online host time pulls `hw` back so nothing new resets until real time passes the
  stored day. One login claim per day key. Changing the time zone east can borrow one day once, never repeatedly.

### 7.2 Quests, free pulls and the trader
- 4 dailies (2 active, 1 steady, 1 gear), seeded by (save seed, day) so a reload never re-rolls; targets scale by best-floor
  band (< 20, < 60, < 150, ≥ 150). Reward 40 Skyglass + `40 × (1 + 0.5 × band)` Glimmer, active ones +1 Cache Key; all 4 →
  daily chest (100 Skyglass, a Gale Cache, a key). 3 weeklies (300 Skyglass, 2 keys, a Sigil, 10 Starsilver each; all 3 → 2
  Skyhearts). Finished but unclaimed quests are delivered at the reset. An idle player clears 2 of 4 and no chest.
- **Comeback loop (research):** each reset gives one free standard pull and tops Cache Keys up to 3 (a top-up, not a stack).
- **Weekly trader** (scarce goods, weekly caps): keys for Glimmer (10), Sigils (3), Starsilver (6), Gale Caches (2), and one
  Skyheart for 1,500 Glimmer + 20 Starsilver (1).

### 7.3 Login calendar (28 days, cumulative, claimed by tap)
The calendar advances one cell per claim: a missed day waits, only the streak breaks (bonus `× (1 + 0.05 × min(streak, 10))`
on Skyglass, Glimmer, Starsilver and gold). Front-loaded (research): day 2 a Sigil, 3 keys, 4 a Rare featured piece, 5 a
Sigil, 7 an Epic; 14 two Gale Caches; 21 an Epic featured piece; 28 a Legendary with a unique. **Skyhearts only on cycle days
7, 14, 21, 28 (3, 3, 3, 5) and +3 when the claim's local date is the 1st of a month** (tested over 60 claims). Lifetime
claims feed the Old Friend trophies (30 / 100 / 365 / 1000).

### 7.4 Trophies (99), claimed by tap
- 20 tiered lines × Bronze/Silver/Gold/Platinum: Guardian kills, stages cleared, best floor, elites, best combo, taps,
  Reforges, atlas capstones, items found, Epic+ found, Legendary+ found, best enchant, gems crafted, gem codex, login streak,
  lifetime logins, pulls, dailies done, items forged, Sentinels defeated. Plus 12 first kills of the named Guardians, a clan
  join, and 6 hidden (25 Guardian fails, 10 knock-downs, two Legendaries in one ×10, a Tier 8 gem, a full 4-piece set, a
  claim between midnight and 4 am).
- Rewards by tier: Bronze 10 Skyglass + 10 min gold; Silver 25 + a key + 30 min; Gold 50 + a key + 1 Skyheart; Platinum 100
  + 3 Skyhearts + a title. Boss trophies add one gem (T1-T4 by tier). Score 10 / 25 / 50 / 100; name colours unlock at 500,
  1,500, 3,000. Titles and colours show in chat and on the leaderboard (the host validates the ids).

## 8. Stages, elites, eras and the event entry point
- **Stages:** 1 Meadow Gate 1-10 · 2 Cloud Sea 11-20 · 3 Storm Front 21-30 · 4 Aurora Reach 31-40 · 5 High Orbit 41-50 ·
  6 Starfield 51-60 · 7 Comet Road 61-80 · 8 Nebula Deep 81-100 · 9 Pulsar Steps 101-130 · 10 Eventide Rim 131-160 · 11 Crown
  of Stars 161-200 · Endless Sky I, II … (50 floors each). Each ends in a **stage boss** (the Keeper on its last floor, at the
  gate to the next band); its first-ever kill pays 1 Skyheart (stages 1-6) or 2 (later). **Elites** = the last Sentinel on
  every floor ending in 7, named per band.
- **Backgrounds:** each stage has its own set (stages 1-6 = the shipped band sets; Comet, Nebula, Pulsar, Eventide, Crown,
  then Drift, Rift, Halo cycling through the Endless Sky).
- **Eras (by Reforge count): I Dawn 0, II Dusk 1+, III Starfall 5+, IV Eclipse 15+, V Celestial 40+.** An era swaps the far
  sky layer for its own and applies one colour grade + weather + particle preset to every stage; the stage keeps its mid
  and near layers, so 5 eras never need 5 × N paintings. `stageBg(stage, era)` returns the layer ids and the preset.
- **`feed(g, event, ctx, rng)`** (achievements.ts) takes one `LiveEvent` and runs quests, trophies, boss drops and first
  kills. Wave 2 maps GameEvents: tap hits → `tap`, kills → `kill` (+ `eliteKill` when `isElite(floor)` and enemy index 4),
  `guardianKill{floor}`, `guardianFail`, floor arrivals → `floor`, `abilityStart` → `ability`, the combo chain → `combo`,
  `breath`, `reforge`, `partyDown`, atlas capstones, play seconds, clan joins. Call `refresh(g, clock, ctx, rng)` on boot, on
  resume, every 60 s and before any claim.

## 9. Economy and power budget
### 9.1 Currencies (source → sink)
| currency | sources | sinks |
|---|---|---|
| Gold (climb) | the climb; the gear layer grants "N minutes of current income" | unit levels; Forge recipes (minutes of income) |
| Skyglass | dailies, weeklies, chests, calendar, trophies, welcome | standard summons |
| Glimmer | salvage, duplicates, dailies, caches, calendar | enchant, gem craft, refine, reshape, rebind, cache levels, trader |
| Starsilver | salvaging Epic+, duplicates, weeklies, calendar | enchant +7 and up, reshape, trader |
| **Skyhearts** (rare, top right) | calendar days 7/14/21/28 and the 1st of a month, Gold/Platinum trophies, stage-boss first kills, all weeklies, the trader (1/week) | featured summons, Forge recipes, ward, extra socket, Legendary selector, Sky Atlas re-pick (3, via `spendSkyhearts`) |
| Cache Keys | active dailies, chests, weeklies, calendar, trophies, the daily top-up | open a Sky Cache |
| Summon Sigils | calendar, weeklies, welcome | a standard pull |
| Sky Caches | Guardians (Warden 12 %, Keeper 25 %, max 6 a day), chests, calendar | items (Drift any rarity; Gale Rare+; Zenith Epic+); cache level raises the odds |
| Gems | bosses and elites only (+ boss trophies) | sockets, crafting, recipes |
| Forge shards | bosses and elites of their stage only | refining, recipes |
Gold is never a gear price: it resets every Reforge, so a permanent layer priced in raw gold would swing from unaffordable to free.

**Skyhearts per week (sim, 10 seeds, mean):** active: week 1 +30 (stage firsts 12, trophies 11, calendar 3, weeklies 2,
welcome 2), weeks 2-4 +11 / +12 / +20, spent on one Celestial (−25) and featured ×10s; idle: week 1 +19, then +6 to +13.
Steady state after the one-time trophies and stage firsts: ~25-30 a month (calendar 17 incl. the 1st, weeklies 8, trader 4),
so a Celestial is a 1-2 month goal.

### 9.2 Power budget (gear's whole contribution, × over no gear) and the measured result
Metrics (`gear.ts`): **active** = `tap × crit factor × Overdrive factor` (crit factor `(1 + c(m−1)) / 1.2` with base 5 % ×5);
**idle** = `crew × (1 + 0.28 × dragon) / 1.28`; **survival** = `hp / (1 − DR)`. Past floor 20 enemy HP doubles per floor, so ×2
damage ≈ one more floor at the wall. The sim assumes best floors of 80 / 130 / 220 (active) and 55 / 95 / 160 (idle) at days
1 / 7 / 30 (wave 2 swaps in the engine sim's marks).
| | budget day 1 / 7 / 30 | measured (10 seeds) | |
|---|---|---|---|
| Active damage (active player) | ×1.4 / 2.5 / 5.0 (±35 %) | ×1.83 / 3.11 / 5.27 | PASS |
| Idle damage (idle player) | ≤ ×1.15 / 1.35 / 1.7 | ×1.09 / 1.23 / 1.37 | PASS |
| Gold (active player) | ×1.15 / 1.4 / 1.9 | ×1.22 / 1.70 / 2.05 | PASS |
| Survival (active player) | ×1.25 / 1.8 / 3.0 | ×1.65 / 2.28 / 2.95 | PASS |
| Active / idle | ≥ 2 from day 7 | 2.53 / 3.85 | PASS |
Day 1 sits near the top of its band (the Epic welcome weapon); wave 2 can trim it with a Rare welcome weapon if the engine sim agrees.

## 10. Save
- `GearState` is plain JSON (`v: 1`), the optional `gear` field of the save body. `decodeGear(x)` never throws: `undefined` →
  a fresh state with the welcome gift pending (the migration for every v0.1 save); a damaged field is repaired or dropped with a
  note (one bad item never costs the rest; equips to it clear); a non-object → fresh + note; a future version → fresh + note +
  `future: true` (wave 2 must not overwrite that stored copy). Values are bounded by what play can produce (rolls 0..1, plus ≤
  cap, tiers 1..8, currencies ≤ 1e9, uniques from the table, Celestial rolls exactly 1). `validateGear(g)` = the notes a decode
  would produce (empty = valid). Pasted codes (strict path): wave 2 rejects an import whose gear decode has notes.
- Welcome gift (once): an Epic Tempest Weapon Charm and a Rare Hearthguard Armor (equipped), 300 Skyglass, 5 Sigils, 3 Keys,
  2 Drift Caches, 600 Glimmer, 2 Skyhearts.
- Size and speed (measured): 150 items (the cap) = 52.5 KB JSON; decode of 500 items 1.1 ms; encode of 150 items 0.4 ms.

## 11. Research input (lane L2) adopted or not
Adopted: daily free pull + key top-up, boss-dropped caches; cache level raising the odds with now/next shown; auto-open with
stop filters from the start; salvage into dust for every unwanted pull; unique effects upgrading at breakpoints; free gem swaps
with slot-typed sockets; a weekly-capped trader; Epic pity every 10 with counters that carry across rotations; per-item odds;
a cumulative calendar with lifetime milestones and front-loaded days 2-5; host time as the authority with a monotonic clock.
Changed: enchant levels stay on the item but move freely (Rebind) instead of belonging to the slot (reason in §5).
Not adopted: set-piece crafting and a set codex bonus (the Forge covers crafting; a codex bonus would add power outside the
budget). Avoided by design: hidden costs, FOMO chores, sessions that need the app open for hours.

## 12. Open questions
1. Featured summons on Skyhearts only (~3 ×10s a month at steady state): right feel, or should Skyglass also buy them at a
   higher price?
2. Titles and name colours need slice-chat's `/__profile` to accept and validate a `title` / `color` id.
3. Combo, party HP and regen numbers assume slice-atlas's combo and strike model; wave 2 re-runs the sim against the merged engine.
4. Celestial +16..+20 costs ~110k Glimmer: a months-long sink by intent; confirm with Hunter after a week of play.
