# Skyreach

**An original idle tower-climber you play in the browser, on an iPhone or on a PC.**
Tap to strike, lead a hero and two allies with a pet up a tower that pierces the sky, break bosses, raid with your clan,
and climb higher every run.

**Play:** https://skyreach.meetvantaweb.com — make a username and password, and your save follows you between phone and PC.
On iPhone: open it in Safari, then **••• → Share → Add to Home Screen** for a full-screen app that also plays offline.

| Phone | Desktop |
|---|---|
| ![Phone: floor 38, a Stormcaller with Kesh, Astra and a Mistwolf](docs/screenshots/phone-climb.png) | ![Desktop: floor 34 in Aurora Reach](docs/screenshots/desktop-fight.png) |

Everything here was built in about two days (first commit 2026-11-13 13:25 CST) by **Hunter directing an AI build team**:
one orchestrator (Claude Code) planning, splitting the work into parallel slices, reviewing every diff and deploying; many
AI agents building, testing and attacking the slices; and a local GPU pipeline painting every sprite and composing every
track. Hunter played it, gave **137 orders** in plain words, and every one of them is logged verbatim in
[`docs/making-of/orders-log.md`](docs/making-of/orders-log.md).

---

## What is in the game

| System | What it does |
|---|---|
| **Climb** | Floors of enemy waves (groups of 1 to 4 foes), mini-bosses, and a named Guardian every 10 floors with its own signature moves, phases and shields. |
| **Hero + classes** | Breaker, Stormcaller, Seeker or Captain; a 199-node hero talent tree (node costs 2/3/5 points). |
| **Allies + pets** | 12 allies (2 active, free swaps, duo bonuses) and 11 animal pets that grow from eggs and level in battle. |
| **Guard** | Time a tap (or Space) to parry enemy attacks: Perfect / Good / Miss windows, combos, Second Wind. |
| **Status effects** | Burn, acid, frozen, weaken, regen, with a buff/debuff bar. |
| **Sky Clock** | Real-time dawn/day/dusk/night and moon phases that change the sky and the modifiers. |
| **Gear** | Forge, enchant, summon, caches, trophies, calendar quests. |
| **Sky Atlas** | A pick-one-of-three upgrade map earned as you climb. |
| **Summit (Reforge)** | Restart higher for Sparks and Embers; a dragon companion grows with Embers. |
| **Social** | Accounts, ranks, chat, titles and portraits, clans with emblems, **Sky Duels** (PvP) and **Sky Siege** raids (clan boss, Giant Slam, Victory Chest). |
| **Polish** | Camp + FIGHT screen, floor-clear break, music styles with preview, graphics presets, update banner, offline earnings. |

Two layouts from one codebase: a portrait phone layout and a desktop layout with a left drawer.

---

## How it was made

The short version (the long version is in [`docs/making-of/`](docs/making-of/)):

1. **Research → design → plan, all gated.** Mobile game research and similar open-source games (mechanics only), a
   mechanics-only teardown of the cousin's beta, a design doc, then a build plan whose pass/fail gates were written
   *before* any code ([`docs/research/`](docs/research/), [`docs/design/`](docs/design/), [`docs/plan/`](docs/plan/)).
2. **Parallel slices in git worktrees.** Each slice (core engine, battle canvas, UI, server, bosses, roster, gear, raids,
   duels, accounts, art) was built by its own agent in its own worktree against a shared contract
   ([`docs/making-of/orchestration/INT-CONTRACT.md`](docs/making-of/orchestration/INT-CONTRACT.md)), then merged by the
   orchestrator in a fixed order. 437 commits.
3. **Red / blue / green.** Plans were attacked by a red-team agent before building; finished work was gated by a separate
   verifier; alternatives came from a third model family.
4. **QA rounds until clean.** Each round a fresh agent played the live build end to end on phone and desktop sizes,
   screenshotted every screen and filed defects; fix agents took them by root cause; the next round re-tested every row
   ([`docs/making-of/qa/`](docs/making-of/qa/)).
5. **Live ops.** Deploys go out with zero downtime (the proxy holds requests through a ~1.5 s container swap), players
   get an in-game "Update ready" banner, and saves are backed up daily.
6. **The PC stayed usable.** Every build, browser test and GPU job ran through a job gate that caps CPU with a Windows
   job object and only uses the GPU when the owner is idle
   ([`docs/making-of/orchestration/`](docs/making-of/orchestration/)).

**Art and music** were generated locally on the owner's GPU, never copied: Qwen-Image for sprites and backgrounds,
BiRefNet for cut-outs, Real-ESRGAN for upscaling, ACE-Step 1.5 for the soundtrack. Every
asset is logged with its model and license ([`docs/assets/`](docs/assets/), `tools/assets/`).
165 images and 32 music tracks ship in `game/public/`.

The reusable lessons (method, orchestration, tooling, art/audio, QA, balance, hosting, systems catalog, speed) are written up
as a playbook: [`docs/making-of/playbook/`](docs/making-of/playbook/00-index.md).

---

## Repo layout

| Path | What |
|---|---|
| `game/` | The game: Vite + TypeScript + Phaser 4 battle canvas + plain DOM UI (~35k lines in `src/`). |
| `game/src/core/` | Headless engine: state, balance numbers, bosses, roster, gear, save codec. No DOM. |
| `game/src/battle/` | The Phaser battle scene: units, bosses, VFX, sky, duel and raid scenes, audio. |
| `game/src/ui/`, `game/src/app/` | Screens, panels, HUD, settings, accounts, cloud save, chat, ranks, clans, PvP and raid clients. |
| `game/sim/` | Balance simulator: player profiles × seeds, pass/fail per balance gate. |
| `game/tests/` | 48 unit test files (node) and 35 Playwright specs (iPhone sizes in WebKit, desktop in Chromium). |
| `game/public/` | Generated art, icons, music, PWA manifest and service worker. |
| `tools/serve/` | The game host (`serve.mjs`): static files, accounts, cloud saves, scores, chat, clans, duels, raids. |
| `tools/assets/` | The local art + music pipeline and its license log. |
| `docs/` | Research, design, plans and gates, art direction, QA notes. |
| `docs/making-of/` | Orders log, playbook, orchestration tools, QA round reports, hosting. |

---

## Run it

```bash
cd game
npm ci
npm run dev            # local dev server (single-player; cloud features need the host below)
npm run build          # production build into game/dist
```

With the host (accounts, cloud saves, ranks, chat, clans, duels, raids):

```bash
cd game && npm run build && cd ..
SKYREACH_SAVES_DIR=./data/saves SKYREACH_SECRET_FILE=./data/serve-secret.json \
  node tools/serve/serve.mjs --port 4175 --dist game/dist
```

Tests:

```bash
cd game
npm run test:unit                                      # unit tests
npx playwright test --project=iphone-402               # browser tests (also iphone-440, iphone-375, safari-402, chrome-1920)
npm run sim                                            # balance simulator
```

Dev shortcuts: `?floor=30&gold=1e7` jumps ahead in a separate dev save (it never touches a real save).

---

## Hosting

A small Docker container on a US VPS behind Nginx Proxy Manager and Cloudflare. Each release is an immutable image; a
rollback is an image swap. Details (with the server address removed): [`docs/making-of/HOSTING.md`](docs/making-of/HOSTING.md),
scripts in [`docs/making-of/orchestration/`](docs/making-of/orchestration/).

---

## Credits

Game design direction and every order: **Hunter Spence**. Built with Claude Code and a team of AI agents.
All code, names, art and music are original to this project; the reference teardown records mechanics only.
