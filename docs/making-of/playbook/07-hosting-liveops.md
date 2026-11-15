---
title: Game-dev playbook 07 — hosting and live ops (tunnel → Netcup, deploy, PWA, saves, cutover)
domain: projects
tags: [game-dev, playbook, skyreach, hosting, netcup, docker, cloudflare, pwa, saves]
status: active
updated: 2026-11-14
permalink: clawrence/projects/game-dev-playbook/07-hosting-liveops
---

# 07 Hosting and live ops

Shorthand: [[projects/game-dev-playbook/00-index]]. The canonical doc is `WT/HOSTING.md` (architecture, ids, undo). Hosts: [[infra/hosts]]. The passcode is the credential **SKYREACH_TEST_PASSCODE** (masked in `~/.secrets/INDEX.md`). The secret file `serve-secret.json` holds the passcode + the cookie key. Never put it in git.

## Stage 1 (v0.1): PC host + Cloudflare quick tunnel
- **Server:** `tools/serve/serve.mjs`, a passcode-gated static server.
  - traversal-safe; HttpOnly Secure cookie;
  - attempts counted on arrival (race-proof) plus a global failure cap; a crash-proof handler;
  - a 64^4·100 passcode space;
  - self-test: `node tools/serve/serve.test.mjs`.
- **Watchdog:** the scheduled task `Skyreach` runs `tools/serve/watchdog.ps1`, the MapDoctor pattern. It keeps the server and cloudflared up and writes the current URL to `C:/Users/Hunter/games/skyreach-host/current-url.txt`.
- **Why it is only a stopgap:**
  - the hostname changes on every restart, and a new hostname is a new origin, so localStorage starts empty;
  - no uptime guarantee, at most 200 in-flight requests, no SSE (V02-PLAN 31).
- **Per-player cloud saves on the host fixed the empty localStorage:** a GET/PUT of `/__save` keyed by the signed player name, with rolling backups (f1db46e, e2bea59).

## Stage 2 (v0.2): permanent Netcup Docker host (staging live; cutover pending)
- **URL:** https://skyreach.meetvantaweb.com. Hunter authorised the Cloudflare DNS write on the unused meetvantaweb.com zone (V02-PLAN 28).
- **Path:** iPhone → Cloudflare (proxied, SSL Full) → Netcup :443 NPM (`vw-nginx-pm`, hand-written vhost `skyreach.conf`; a CF Origin CA cert, valid only behind the proxy, so never grey-cloud the record) → container `skyreach:8080` on docker network `vw-frontend`, with no published ports.
- **Container hardening:**
  - node:22-alpine pinned by digest; user node (uid 1000);
  - read-only rootfs; 256 MB of memory with no swap; 1 CPU; 128 pids; cap-drop ALL; no-new-privileges;
  - a healthcheck on `/__time`.
- **Code baked into the image** `skyreach:<UTC-stamp>-<sha>`, so each release is immutable and a rollback is an image swap. The only host state is `/data` (saves, chat, profiles, scores, clans, the secret), so moving hosts means one image plus one directory.
- **Client IP:** `real_ip_header CF-Connecting-IP`, trusted only from the CDN ranges, so a direct caller cannot pick its own rate-limit key.

## Deploy, roll back, back up (from this PC, Git Bash)
- `bash WT/deploy-netcup.sh game/dist tools/serve`:
  - streams a tar to `releases/<id>.partial` and renames it (atomic);
  - `docker build`, then the old container is renamed to `skyreach-prev`, and the script waits ≤ 45 s for healthy;
  - on failure: logs printed, the bad release deleted, the old container restored;
  - keeps the 3 newest releases.
  - ⚠️ SUPERSEDED (2026-11-14): previously about 3-5 s of downtime; now zero-downtime. The script starts `skyreach-next` (network alias `skyreach-app`), stops the old container, then starts the new one: a ~1.5 s gap that NPM holds (a resolver + request hold in `proxy_host/skyreach.conf`, and a 503 `skyreach-www/__updating.html` fallback). Measured 1487 ms stop→healthy, 0/150 polls non-200 (bd04805, 17:39 CST).
  - Blue/green was rejected on purpose: serve.mjs keeps accounts/pvp/clans in memory and rewrites whole files, so two live containers on one /data would lose writes.
- `--rollback [id]` flips to PREVIOUS (run it again to flip forward). `--status` reports the state.
- **Tested 2026-11-14:** deploy → redeploy → a planted crashing serve.mjs (auto-restored) → rollback (HOSTING.md).
- **Backups:**
  - the Netcup cron `17 4 * * *` runs `~/skyreach/bin/backup.sh`: a tgz of `/data`, kept 14 days;
  - `bash WT/pull-netcup-backup.sh` pulls the newest 14 to `C:/Users/Hunter/games/skyreach-host/netcup-backups/` and never deletes anything. The tars contain the secret, so keep them out of git.
- **Server write rules:** JSON writes use tmp + rename (atomic), there is a SIGTERM flush, and `SKYREACH_LISTEN_HOST` replaces the bind shim (V02-PLAN 52, 57, 79).
- 🅗 **meetvantaweb.com expires 2027-03-07 with auto-renew OFF.** Renew it or the link dies; the saves survive on the box.

## PWA on iOS (verified with Hunter 2026-11-14)
- **Install path, iOS 26 Safari** (the default Compact tab layout): **••• → Share → Add to Home Screen**. In-app browsers (Claude, Discord, Telegram) have no Add to Home Screen at all.
  - The in-game install copy says this (7d0abdf); Hunter could not find Share.
  - Do not show an install toast over gameplay; v0.2 moved it to a Menu dot (d367900).
- **Storage:** a Home Screen app has its own storage. A fresh install with the same player name auto-loads the cloud save (cloudChoice → load when local play < FRESH_SECONDS).
- **Frame rate:** Home Screen apps run at 60 fps by default (WebKit bug 294338); design for 60 with delta-time.
- **Platform hygiene** (V02-PLAN 22):
  - canvas ≤ 4096² and the 384 MB canvas budget;
  - WebGL context-loss recovery;
  - `AudioContext.resume()` on the first touch;
  - the service worker precaches all art for real offline play, and a failed file never fails the install.
- **Desktop:** laptop Chrome is the default PC browser (a recommend-Chrome banner on others). Chrome install criteria: HTTPS, manifest name/short_name, 192 + 512 icons, start_url, display standalone.
- **Cross-play** = the same web game, the same server and the same name = the same save, on phone and laptop. The native iOS app was DROPPED (no $99 account; App Store guideline 4.2 risk) (V02-PLAN 29, 31).

## Save versioning and migration
- **Client save:**
  - two slots with write-read-verify; corrupt copies are kept; import undo;
  - a two-tab guard; a clock high-water mark (payable seconds);
  - backups of unreadable saves and a Backups screen (`app/save.ts`, 98ac508).
  - Rolling aged backups (about 4 copies) are on the wave-2 hardening list (V02-PLAN 45), NOT verified as built.
- **Versioned codec + migration chain:** v1 → v2 → v3 (gear + roster + sky + focus). A FROZEN real v0.1 save fixture is checked in (`game/tests/unit/fixtures/v0.1-save.txt`, 00d6246), and every release must load it (gate AT3).
- **Loop guards:** a tick loop guard (MAX_SUBSTEPS) and a catch-up budget, so a long absence cannot hang the page (00d6246).
- **Server is authoritative for time** (`/__time`, the Date header): dailies, the Skyclock and resets use server UTC, and the client sends only the claim intent (lanes.md L2).
- **Cloud conflicts:** compare "farther" (progress) and "newer" (time), and show both (oss-out.md).

## Cutover (HOSTING.md §Cutover; NOT yet done for v0.2)
1. Deploy and smoke-test on Netcup.
2. `Stop-ScheduledTask Skyreach`, so no write lands after the copy.
3. Tar the PC's `saves`, `chat`, `profiles.json`, `scores.json` and `clans.json` into `~/skyreach/data` (back up first; the PC copy wins).
4. Log in with an existing name and check that `/__save` returns that player's save.
5. Send the new URL and re-add it to the Home Screen (new origin, so the name loads the cloud save).
6. Unregister the PC task only after a few quiet days, and keep the PC saves as a cold copy.

## Next game: do this on day 1
Start directly on stage 2: the container + deploy script + backups + per-player saves + `/__time`. Skip the quick tunnel except for a 10-minute preview.
