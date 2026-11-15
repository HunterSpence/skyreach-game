# Similar games: mechanics only (AS OF 2026-11-13)

Scope: functionality, formulas, UX patterns. No code, art, names or text may be copied. Clones (shallow, kept): `C:/Users/Hunter/AppData/Local/Temp/claude/ca81689daadfc9ee/721712f5-49e9-4003-926e-513cc2cac206/scratchpad/lanes/SIMILAR/`; paths below are inside each clone. PUBLISHED = code or changelog we read. THIRD-PARTY = aggregator or search snippet (RUMOUR). n/r = not read.

**Finding:** no open-source Tap Titans or Clicker Heroes clone with real stars exists (4 searches: only hobby repos and paid itch.io templates). The nearest genre match is a 2.3k-line unlicensed single file. The deep ideas come from prestige and incremental games.

## Candidates (12)
| # | Game | Link | License | Stars / last commit | Why relevant |
|---|---|---|---|---|---|
| 1 | Antimatter Dimensions | github.com/IvarK/AntimatterDimensionsSourceCode | MIT | 417 / 2026-07-17 (API) | prestige ladder, autobuyers, offline sim, away modal |
| 2 | Synergism | github.com/Pseudo-Corp/SynergismOfficial | MIT | 379 / 2026-11-12 | root-law prestige, offline with auto-resets |
| 3 | Trimps | github.com/Trimps/Trimps.github.io | GPL-2.0, ideas only | 287 / 2025-03-12 | zone push, 24h Time Warp |
| 4 | PokeClicker | github.com/pokeclicker/pokeclicker | ISC in package.json:33, no LICENSE file, Pokemon IP: ideas only | 726 (third-party) / 2026-10-29 | click+auto, 10 kills per route, 30 s timer |
| 5 | The Modding Tree | github.com/Acamaeda/The-Modding-Tree | MIT | not fetched / 2024-10-28 | prestige gain, next-at, softcap |
| 6 | A Dark Room | github.com/doublespeakgames/adarkroom | MPL-2.0 | 8,395 (third-party) / 2025-05-23 | unlock pacing |
| 7 | Kittens Game | github.com/nuclear-unicorn/kittensgame | WET PAWS (no derivatives): ideas only | 121 / 2026-11-07 | save migration, flux bank, balance simulator |
| 8 | Pixelscape idle-rpg-clicker | github.com/jameop1/idle-rpg-clicker | NONE: ideas only | not fetched / 2026-10-18 | closest genre: tap, companions, boss every 5, ascend |
| 9 | Evolve | github.com/pmotschmann/Evolve | MPL-2.0 | 1,281 / 2026-10-16 | many prestige types (not cloned) |
| 10 | IdleFantasy | github.com/tristinbaker/IdleFantasy | GPL-3.0 (snippet) | not fetched | infinite tower (not cloned, unverified) |
| 11 | Cookie Clicker | orteil.dashnet.org/cookieclicker/main.js | proprietary, readable: ideas only | n/a | prestige and price constants |
| 12 | Universal Paperclips | decisionproblem.com/paperclips | proprietary | n/a | exists (HTTP 200); n/r |

## Feature matrix
| Game | Prestige gain | Offline | Boss timer / fail | Autobuy | Bignum | Save |
|---|---|---|---|---|---|---|
| AD | 10^(log10(maxAM)/308-0.75) | tick sim + diff modal | none | interval ladder | break_infinity | deflate+b64, patches |
| Synergism | floor((coins/1e12)^0.5) | 200 ticks, 3-day cap | none | Automation.ts | Decimal | btoa(JSON) |
| Trimps | helium, many multipliers | 24h tick-exact + coarse tail | none | n/r | decimal.min.js | n/r |
| PokeClicker | none | formula, x0.5, 24h | 30 s gym; fail pays 0 | n/r | n/r | btoa(JSON) |
| Modding Tree | gain^exp + softcap | time bank, 1h | none | n/r | break_eternity | n/r |
| A Dark Room | none | n/r | none | none | n/r | Base64, version chain |
| Kittens | n/r | flux bank | none | n/r | n/r | LZ, version 15 |
| Cookie Clicker | (cookies/1e12)^(1/3) | n/r | none | none | n/r | base64 |
| Pixelscape | 1+floor(level/25) | 8h, shows rate % | HP fight, no timer | none | plain numbers | raw localStorage |

## Formulas with file:line
- **AD:** IP = `10^(log10(maxAM)/308 - 0.75)` floored (`src/game.js:102`). Offline: `simulateTime`, ticks of `remaining/i`, max 1e5 (`game.js:895-984`, `core/player.js:798`), tick floor 33 ms (`core/storage/storage.js:86-89`), snapshot `playerStart` (`game.js:914`) diffed by `afterSimulation` (`:886`). Autobuyer intervals 150000/20000/4000/500 ms (`core/player.js:79-112`), each upgrade x0.6, floor 100 ms (`core/autobuyers/autobuyer.js:147`). Dimension cost mult x1e3..x1e15 (`core/dimensions/antimatter-dimension.js:337-340`). Save: JSON, pako, btoa, prefix "AntimatterDimensionsSavefileFormat" (`core/storage/serializer.js:43,72-85`); numbered patches (`core/storage/migrations.js:5`).
- **Cookie Clicker:** chips = `(cookies/1e12)^(1/3)` with a coded inverse (`main.js:4195-4205`); price growth 1.15 (`:7983`).
- **Synergism:** `floor((coinsThisPrestige/1e12)^(0.5 + challenge5/100))` (`src/Synergism.ts:2997-3006`). Offline: 200 ticks (`src/Calculate.ts:871-872`), 10 ms UI-yield slices (`:845`), cap 3 days (`:860-863`), resets credited as `time / fastest reset` (`:891`).
- **Modding Tree:** `gain = ((base/requires)^exp * gainMult)^gainExp`, softcap `gain^p * cap^(1-p)` (`js/game.js:22-28`); inverse `getNextAt` (`:38-66`); offline time drains at `max(remain/10, diff)` per tick (`:410-417`), limit 1 h (`js/mod.js:10`).
- **Trimps:** exact-tick cap 864000 x 100 ms = 24 h (`main.js:2700`); remainder goes to a coarse catch-up (`:2889-2899`, `trustworthyTrimps` `:3136`); design note `updates.html:1097`.
- **PokeClicker:** 10 kills per route (`src/modules/GameConstants.ts:728`); gym 30 s, dungeon 60 s (`:16,21`); gym fail only ends the run (`src/scripts/gym/GymRunner.ts:89-98`); offline = hits-to-kill x elapsed, x0.5, 24 h cap (`src/scripts/Game.ts:176-205`); loop pauses when hidden (`:322-326`); repeat-farm payout 0/0.25/0.5/0.75/1 by clears (`GameConstants.ts:1563-1570`); click power `bonus^1.4` (`src/scripts/party/Party.ts:47-48`).
- **Pixelscape:** boss `stage%5` (`index.html:876`); HP `26*1.30^(st-1)`, boss x6; gold `8*1.24^(st-1)`, boss x5 (`:930-931`); ascend `1+floor(level/25)` shards, +35% each (`:2006-2007`); offline min 60 s, cap 8 h (`:2238-2250`); `fmt` 2/1/0 decimals under 10/100/above (`:567-577`).
- **Kittens:** price ratios 1.12/1.15 (`js/buildings.js:358,379`); flux = `delta/60000 * ticks/s * ratio` (`js/time.js:123`), spent 1 per tick (`:153-154`); LZ save (`game.js:3037-3040`), `saveVersion: 15` (`:2345`), step migration (`:3304`).
- **A Dark Room:** reveal when `wood >= 0.5*cost` and all other inputs seen, sticky, with a story line (`script/room.js:1073-1099`); export = Base64 (`engine.js:374-375`); version if-chain (`state_manager.js:242-317`).
- **Published, not code:** AdCap growth 1.07 (gamedeveloper.com/design/the-math-of-idle-games-part-i, fetched). Our 1.07 and cube-root Sparks match AdCap and Cookie Clicker; our 1e3 divisor is far lower than Cookie's 1e12, so the first Reforge pays at 1,000 run gold.

## Steal-worthy ideas, ranked
| # | Mechanic | From | Why it beats the reference | Effort |
|---|---|---|---|---|
| 1 | Prestige preview plus inverse "next Spark at N gold" | Cookie Clicker, Modding Tree | the reference hides the next goal | S |
| 2 | Welcome-back built from a before/after state diff, plus "idle rate X% of active, capped Nh" | AD, Pixelscape | lists every change with no hand-kept tally | S |
| 3 | A fail always pays; payout decays on repeat farming | PokeClicker tiers | its gym fail pays 0; decay stops an exploit loop | S |
| 4 | Show-at-half-cost reveal, sticky, one story line | A Dark Room | locked slots stop looking like abilities | S |
| 5 | Offline time bank: spend as 10x speed, or on a boss fail | Kittens, Modding Tree | gives the return a verb, replaces a flat haircut | M |
| 6 | Offline gains priced at your fastest-reset rate | Synergism `:891` | offline reflects run skill | M |
| 7 | Autobuy as a ladder (interval x0.6 per buy) | AD | every Summit buy is felt | M |
| 8 | Save code: magic prefix, deflate, version patches, our checksum | AD, Kittens | pasted codes self-identify and migrate | S |
| 9 | Timer boosts rescale time left proportionally | PokeClicker `GymRunner.ts:71-84` | Boon "+8 s" cannot be wasted | S |
| 10 | Help page opens for current content | AD `h2p.js:31-32` | replaces a tutorial | S |
| 11 | Generated balance doc from the simulator | Kittens `combat-balance.md` | diffable gate artifact | S |
| 12 | 3-significant-digit formatter | Pixelscape | readable at 402 px | S |

## Traps they hit
1. **Offline autobuy fires once per long tick** (1000 ticks over an hour = 3.6 s ticks; `src/core/secret-formula/h2p.js:141-146`). Compute offline buys analytically. PUBLISHED.
2. **Suspension is not offline.** AD added a toggle to skip simulating suspended time (`changelog.js:165`) and raised the cap 6h to 24h (`:301-303`). iPhone Safari suspends tabs: use timestamps on `visibilitychange`.
3. **Negatives and NaN:** Trimps damage negative in Time Warp (`updates.html:159,221`); Kittens negative price (`changelog.txt:479`); AD NaN from autobuyer input (`changelog.js:118`). Clamp at load and in the codec.
4. **Clock set backwards** gave negative portal time (`Trimps updates.html:1465`): clamp elapsed to >= 0.
5. **Gold slower than HP guarantees a wall:** Pixelscape HP x1.30 vs gold x1.24 per stage (`index.html:930-931`). Our `gold = 0.30*HP` keeps the ratio; the simulator must still prove it.
6. **Early rounding:** Trimps rounded Dark Essence before multipliers, stuck at 1 (`updates.html:1446`). Floor last.
7. **Multiplier soup:** Trimps stacks long multiplier chains in one function (`main.js:4262-4312`). Keep named, listed buckets.
8. **Empty systems:** Kittens' generated doc says DEF/STR/SPD "are generated but unused" (`combat-balance.md:8`). Ship no stat that does nothing.
9. **Plain numbers overflow to infinity** (`Pixelscape index.html:568`), with no export and one raw save key. Our spec covers all three.
10. **"Slow at start and end"** appears only in an automated review summary (vaporlens.app, AD): RUMOUR.

## Not verified
Stars for #5, #8, #10 (GitHub API rate-limited); Trimps portal unlock level; Evolve, IdleFantasy, Paperclips code; any issue threads (no accounts); the r/AntimatterDimensions stuck-points post (HTTP 403).

---
Orchestrator re-check (2026-11-13), three citations read in the shallow clones:
- AntimatterDimensions `src/core/storage/serializer.js:72-85`: a save pipeline of TextEncoder → `pako.deflate` → bytes-to-string → `btoa`. ✅
- adarkroom `script/room.js:1073`: `craftUnlocked()` reveal logic. ✅
- Cookie Clicker `main.js:4195-4205`: `HowMuchPrestige = (cookies/1e12)^(1/3)` with the explicit inverse `HowManyCookiesReset`. ✅
