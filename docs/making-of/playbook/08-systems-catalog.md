---
title: Game-dev playbook 08 — systems catalog (reusable feature modules from Skyreach)
domain: projects
tags: [game-dev, playbook, skyreach, systems, combat, gear, gacha, social, pvp]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/08-systems-catalog
---

# 08 Systems catalog

Shorthand: [[projects/game-dev-playbook/00-index]]. Paths: `REPO/game/src/` on branch `int-ui` unless they start with `tools/`. Design docs: `REPO/docs/design/2026-11-14-*.md` on `int-ui`. v0.2 wiring is still in progress (08:25 CST).

**Pattern for every system:**
- a pure core module (data + reducers, unit-tested under node);
- a `*Mods` contract that multiplies into the engine (`GearMods`, `RosterMods`);
- a UI host interface, so the screens build behind a harness;
- server pieces as `tools/serve/<name>.mjs` modules receiving a ctx from `serve.mjs`.

## Combat
| System | Purpose | Data shape / file | Pitfalls seen |
|---|---|---|---|
| Tap + crew damage, combo | taps scale with crew DPS; a decaying combo | `core/engine.ts`, `balance.ts`; `ui/combo.ts` | cap counted taps at 15/s |
| Party HP + enemy strikes | "if I dont attack … I will actually die" | events `enemyStrike`, `enemyTelegraph`, `unitDown`/`unitUp`, `partyDown`; knockback to a holding floor | no death loop (AT2); no strikes "looks boring" |
| Guard / parry | hard-but-fair block | `engine.guard(s, atMs)`: PERFECT ±70 ms (counter + stagger), GOOD ±150 ms (−60%), WHIFF → off-balance 1.2 s; hard tier 400-550 ms telegraph ±110/±55 + a twist; GOOD never < ±110 ms | instant feedback per press; colour-coded telegraphs; unblockable red charge tail; never cover the Guard button |
| Attack kinds | readable variety | strike, volley, slam, venom, stun, charge; `battle/scene.ts` 3-beat choreography, 60-90 ms impact hit-stop (496fac7) | stagger group attacks 150-250 ms |
| Groups and bosses | "not just one guy"; boss movesets | `core/encounters.ts`: x1-x4 = 3-5 waves of 1-4 minions, x5 = mini-boss (ELITE), x0 = boss (≤ 1.5 s skippable intro); `core/bosses.ts`: 12 Guardians × 3-4 moves, phases at 50/25%, PERFECT-only shields; `battle/boss-vfx.ts` (p95 < 0.1 ms) | stacked tags + numbers on tags (order 88): one tag per foe, number lanes above heads |
| Floor clear | "a little pause and more numbers" | `floorClear {floor, gold, dmg, kills, crits, bestHit, timeMs, combo}`; next spawn held ~1.1 s | count-ups, slow-mo + punch |
| Day/night Skyclock | real time matters | `core/skyclock.ts`: phase from SERVER time + device tz (1 change/24 h); real moon phase (Meeus, ±30 min); boss affinity, +35% in the opposing phase | never a hard gate, except labelled optional Eclipse bosses |

## Progression
| System | Data / file | Notes |
|---|---|---|
| Classes | 4 classes picked at the start (Breaker, Captain, Seeker, Stormcaller) | balanced within ±15% in the sim (G3c) |
| Prestige (Reforge) + Summit tree | Sparks (cube root of run gold) + Embers → permanent perks | unlock it BEFORE the first wall; show the preview "+N Sparks" |
| Sky Atlas route map | 4 routes, sets, capstones (`ui/atlas.ts`, events `atlasPoint`/`atlasPick`) | replaced the 3-card Boon pick; our own theme |
| Stages + eras | `core/stages.ts`: a bg theme id per stage, named stage bosses; eras Dawn/Dusk/Starfall/Eclipse/Celestial by Reforge count (`eraOf`, `stageBg`) | elite names repeated after stage 6 (fixed ed07f13) |
| Allies, pets, talents | `core/allies.ts`, `pets.ts`, `talents.ts`, `roster-codec.ts`: 12 allies (2 active + Climber + 1 pet), 19-node trees, 8 duos; 11 animal pets × 3 tiers; 199-node hero tree | refund on migration; soft cap; healers need VISIBLE heals (85) |
| Attributes + stat sheet | planned: STR/AGI/CON/INT/SPI/LCK, 3 points per hero level; base in white + bonus % in green, tap a row for the per-source breakdown | NOT built yet (V02-PLAN 87, STATS slice) |
| Auto-buy | buy the best AFFORDABLE unit, events coalesced with `auto:true` (gate AB1) | v0.2 found it gated behind a prestige perk, so it did nothing before the first prestige; now available from the start (V02-PLAN 90) |

## Gear and live-ops (`core/gear*.ts`, `gems.ts`, `enchant.ts`, `forge.ts`, `gacha.ts`, `daily.ts`, `achievements.ts`; UI `ui/gear/*`)
- **5 drop rarities** (Common, Uncommon, Rare, Epic, Legendary: stat ×1.0/1.3/1.7/2.2/2.8), plus **Celestial**, craft-only (×3.6, rolls maxed).
- **8 slots** (Weapon Charm, Helm, Armor, Boots, Ring ×2, Necklace, Relic); sets themed to the Atlas routes.
- **Gems** drop from bosses only: typed sockets, free swaps. **Enchant / rebind / reshape / salvage.**
- **Forge:** recipes need a level, named bosses, gem types, stage materials and currency; a recipe is hidden until revealed; fuzz-tested so a Celestial is never craftable early (FG1).
- **Summons:** earned currency only; a guaranteed Epic per 10, pity that carries over, per-item odds shown.
- **Dailies, calendar, trophies:** daily quests, a cumulative 28-day calendar, a tap-to-claim login reward, achievements with tiers and titles; the rare currency on set days.
- **Pitfalls:** "22th" ordinals; the forge "not forged yet" check failing when the item was merely owned; `gear.css` imported only by the harness.
- **Perf:** a virtualised inventory, code-split screens.

## Social (server modules + clients)
| System | Server / client | Notes |
|---|---|---|
| Global + clan chat, ticker | `tools/serve/serve.mjs` `/__chat`; `app/chat-client.ts`, `ui/chat.ts` | the signed-cookie name, never the body; > 280 chars → 413; control and bidi characters stripped; 429 rate limit; polls only while visible (3 s open, 20 s badge). Hunter: no moderation features (V02-PLAN 22) |
| Profiles, leaderboard, ranks | `/__profile`, `/__score`, `/__leaderboard`; `ui/ranks.ts` | a monotonic per-metric max; 8 metrics + duelRating; ETag/304; lineup rows + podium + FLIP animation |
| Clans | `/__clan*`; `ui/clan.ts` | roles, invites, mailbox; SVG emblem designer + upload (magic-byte PNG/JPEG/WebP, ≤ 200 KB, ≤ 512 px) |
| Clan raids (Sky Siege) | `tools/serve/raid.mjs`, `app/raid-client.ts`, `battle/raid-scene.ts` | 2 keys/week, 3 tickets per 12 h, a multi-part boss with HP on the server, damage capped by plausibility, rewards paid exactly once; ctx-shape bug (hpMax 1) caught by the boot test |
| PvP (Sky Duels) | `tools/serve/pvp.mjs`, `app/pvp-client.ts` (`DuelCore`, 10 ms step), `battle/duel-scene.ts` | live 60 s or ghost; server plausibility bucket; escrowed wagers settled once per id; Elo. Shortcut: guard results client-reported |
| Identity | `core/identity.ts`, `ui/identity.ts` | 25 portraits, 69 titles in 4 tiers, rank frames (gold/silver/bronze/top-10), 4-week seasons with a soft reset |

## Shell and platform
- **Settings** (`ui/settings-menu.ts`, `core/gfx.ts`, `app/gfx-bench.ts`, `app/keys.ts`): Graphics, Audio, Gameplay, Controls, Accessibility, Account, Data, About. Auto tiering steps down only after 2 × 30 s windows with p95 > 20 ms. Risk: Shift as Guard collides with Shift+Tab.
- **Nav:** a 5-tab shell (Climb, Atlas, Hero, Social, Menu) with sub-tabs; Battle Focus (`html[data-focus="1"]`, crew 1.8-2.15x); a desktop drawer over a full-viewport battle.
- **Title screen** (V02-PLAN 82): key art, an animated logo, ALPHA BUILD / EARLY ACCESS badges, Hunter's studio credit, and a version line from a vite define (`__SKY_BUILD__`, b81d57c).
- **FPS:** one 12 px number top-left, ON by default; `?perf=1` shows the detailed overlay.
