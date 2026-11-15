# Skyreach hosting: Netcup staging (2026-11-14)

**URL:** https://skyreach.meetvantaweb.com (STAGING: players stay on the PC quick tunnel until the v0.2 cutover).

## Architecture

```
iPhone Safari ──TLS (CF edge cert, Google Trust Services)──▶ Cloudflare (zone meetvantaweb.com, proxied A record, SSL mode Full)
   ──TLS (CF Origin CA cert, key generated on the box)──▶ Netcup <origin-ip> :443  vw-nginx-pm (NPM 2.16)
   ──http, docker network vw-frontend (only NPM + skyreach on it)──▶ alias `skyreach-app` = container `skyreach` :8080 (no published ports)
       node:22-alpine (digest pinned in deploy-netcup.sh) · user node (uid 1000) · read-only rootfs · tmpfs /tmp 16 MB
       · 256 MB memory (no swap) · 1 CPU · 128 pids · cap-drop ALL · no-new-privileges · restart unless-stopped
       · healthcheck GET /__time (until slice-chat lands it falls through to the gate page; 200 either way)
       /app/dist, /app/serve/*.mjs = baked into the image skyreach:<release-id>
       /data  = bind mount of /home/vw-deploy/skyreach/data (rw): serve-secret.json, saves/, and later chat/, profiles.json, scores.json, clans.json
```

Why the code is baked into the image: each release is immutable, so a rollback is an image swap rather than a pointer to files that may since have changed. The only host state is `/data`, which makes moving hosts a copy of one image plus one directory.

| What | Where |
|---|---|
| Release build contexts (last 3) | `netcup:~/skyreach/releases/<UTC-stamp>-<git-sha>/` · images `skyreach:<same id>` |
| Current / previous release | `netcup:~/skyreach/CURRENT`, `~/skyreach/PREVIOUS` |
| Player data + secret | `netcup:~/skyreach/data/` (dir 700; `serve-secret.json` 600) |
| NPM vhost | `vw-nginx-pm:/data/nginx/proxy_host/skyreach.conf`. **Hand-written, so it does not appear in the NPM UI** (no NPM admin login exists in the vault); same pattern as `18.conf` (serpbear). The filename is not numeric, so NPM never overwrites it. Upstream = docker alias `skyreach-app`, re-resolved every 1 s; a Lua hold (`@skyreach_hold`) bridges the deploy gap; nginx-generated 502/503/504 show `/data/nginx/skyreach-www/__updating.html` as a **503** (preview: `/__updating-preview`). Previous version: `skyreach.conf.bak-20261114`. |
| Origin cert | `vw-nginx-pm:/data/custom_ssl/skyreach-cf-origin/{fullchain,privkey}.pem`. CF Origin CA cert id `304120777950512697063534890098993955484932572233`, expires 2041-11-10. It is only valid behind the CF proxy, so never grey-cloud the record. |
| DNS | zone `<redacted>`, record `<redacted>` (A skyreach → <origin-ip>, proxied) |
| Logs | `docker logs skyreach` (10 MB × 3) · NPM `/data/logs/proxy-host-skyreach_{access,error}.log` |

Client IP: the vhost sets `real_ip_header CF-Connecting-IP`, trusted only from the CDN ranges NPM already lists, and re-sends `CF-Connecting-IP: $remote_addr`. A direct-to-origin caller therefore cannot pick its own rate-limit key in serve.mjs. WebSockets are passed through (`Upgrade`/`Connection`, read timeout 3600 s).

## Deploy, roll back, status (from this PC, Git Bash)

```bash
cd C:/Users/Hunter/games/idle-climber            # or a worktree; the release id uses the serve dir's git sha
bash ../idle-climber-wt/deploy-netcup.sh game/dist tools/serve   # build + swap + health-check (auto-restore on failure)
bash ../idle-climber-wt/deploy-netcup.sh --rollback             # back to PREVIOUS (run again to flip forward)
bash ../idle-climber-wt/deploy-netcup.sh --rollback <id>        # any release still kept
bash ../idle-climber-wt/deploy-netcup.sh --status
```

How it works: it stages `dist/`, the non-test `serve/*.mjs`, a bind shim and a Dockerfile, then streams them as a tar to `releases/<id>.partial` and renames that to `<id>` (atomic). It then runs `docker build` and **pre-creates** the new container `skyreach-next` (alias `skyreach-app`, not started), so a bad image or flag fails before the live one is touched. Then it stops the old container (SIGTERM; serve.mjs closes and flushes, usually under 1 s), renames it `skyreach-prev`, starts `skyreach-next` and waits up to 45 s for `healthy`. An exit, a crash loop or `unhealthy` fails at once. On success it removes `skyreach-prev` and renames `skyreach-next` to `skyreach` (the alias stays). On failure it prints the logs, deletes the bad release and restarts `skyreach-prev`. It keeps the 3 newest releases, never deleting CURRENT or PREVIOUS.

**Zero downtime (2026-11-14).** The stop-to-healthy gap is about 1.5 s. During it NPM does not return 502: the vhost's `@skyreach_hold` (Lua) waits until `skyreach-app:8080` accepts a connection (up to ~12 s), then proxies the request once more. A write (non-GET) that may already have reached the old container is never replayed; it gets the 503 page instead. If the hold runs out, the browser sees "Skyreach is updating", which reloads after 3 s. API clients get a 503, never a fake 200.
Why the swap is not blue/green with two live containers: serve.mjs keeps accounts, pvp state and clans in memory and writes whole files (`saveAccounts`, pvp `commit`/`flush`). tmp+rename stops torn files, but not lost updates, so two live writers would overwrite each other's changes. Only one container runs against `/data` at a time.
Tested 2026-11-14 with an edge probe on `/__time` every 0.2 s: re-swap of the live release, 0 non-200 (max latency 1.7 s on the first run, 0.5 s on the second). A planted crash-looping image was detected in about 1 s and the old one restored, with 0 non-200 (max 1.45 s). Before this change a deploy produced raw 502s, for example a player's iPhone at 21:01:42 UTC.
Earlier test (stop-then-start version): deploy → redeploy → planted crashing serve.mjs (auto-restored, bad release removed) → `--rollback`.

## Backups

- Netcup cron (vw-deploy) `17 4 * * *` runs `~/skyreach/bin/backup.sh`. It writes `~/skyreach-backups/skyreach-data-<stamp>.tgz` (dir 700, files 600) and deletes archives older than 14 days. Log: `~/skyreach-backups/backup.log`.
- PC copy: `bash C:/Users/Hunter/games/idle-climber-wt/pull-netcup-backup.sh` pulls the newest 14 into `C:/Users/Hunter/games/skyreach-host/netcup-backups/` and deletes nothing. The tars contain `serve-secret.json`, so keep them out of git.
- Restore one player: `tar -xzf <tgz> -C /tmp/r data/saves/<name>.json`, then copy it into `~/skyreach/data/saves/`. The per-player rolling history in `saves/<name>/` also allows hand undo.

## Cutover from the PC host (at v0.2; a deliberate step, not done)

1. Deploy the v0.2 build here (`deploy-netcup.sh`) and smoke-test it.
2. Stop the PC host so no write lands after the copy: `Stop-ScheduledTask Skyreach`, then confirm port 4175 is closed.
3. Copy everything that lives beside the PC saves dir (saves, plus slice-chat's `chat/`, `profiles.json`, `scores.json`, `clans.json` if present). The PC is authoritative, so same-name files overwrite:
   ```bash
   cd C:/Users/Hunter/games/skyreach-host && tar -czf - $(ls -d saves chat profiles.json scores.json clans.json 2>/dev/null) \
     | ssh netcup 'set -e; ~/skyreach/bin/backup.sh; docker stop skyreach; tar -xzf - -C ~/skyreach/data; docker start skyreach'
   ```
   uid 1000 is both vw-deploy and the container's `node` user, so no chown is needed.
4. Log in with an existing player name and check that `/__save` returns that player's save.
5. Send players the new URL. The Home Screen app is a new origin with empty localStorage, so the same name auto-loads the cloud save. Re-add it to the Home Screen from the new URL.
6. Unregister the PC task (`Unregister-ScheduledTask Skyreach`) only after a few days with no issues; keep the PC saves dir as a cold copy.

## Moving to a dedicated box (if Netcup gets crowded, or P7 retires it)

1. Hetzner US box (needs Hunter's go): Debian, docker, a user `vw-deploy` with **uid 1000** and in the docker group, then `docker network create vw-frontend`.
2. Front it with one of:
   - Caddy, or nginx, holding the same origin cert/key copied from `vw-nginx-pm:/data/custom_ssl/skyreach-cf-origin/` and proxying to `skyreach-app:8080` on `vw-frontend` (copy the hold/fallback blocks from `skyreach.conf` if the front is nginx); or
   - a cloudflared **named** tunnel container (no inbound ports).
3. Move the code: `ssh netcup 'docker save skyreach:$(cat ~/skyreach/CURRENT) | gzip' | ssh newbox 'gunzip | docker load'`. Alternatively, set `SKYREACH_HOST_ALIAS=newbox` and run `deploy-netcup.sh` (the script only assumes `~/skyreach` and the `vw-frontend` network).
4. Move the data with the cutover step-3 pattern, using the newest backup tar. Stop the Netcup container first.
5. Flip DNS record `c52cd38d…` to the new IP (proxied, so no client-visible change). Then remove `skyreach.conf` from NPM, the Netcup container, images, cron and `~/skyreach`.

## Undo (remove the staging host entirely)

`docker rm -f skyreach`; delete `skyreach.conf` and `/data/nginx/skyreach-www/` from NPM, then run `nginx -t` and `nginx -s reload` inside `vw-nginx-pm`; CF API `DELETE /zones/9c07…/dns_records/c52cd38d…` and `DELETE /certificates/3041…4232`; remove the cron line and `~/skyreach`.

## What serve.mjs needs (for slice-chat; nothing here blocks staging)

1. **Listen host option.** serve.mjs hard-codes `.listen(PORT, '<origin-ip>')`. The image runs `node --import file:///app/bind-all.mjs`, a three-line shim that rewrites that bind to `<origin-ip>`. Add `SKYREACH_LISTEN_HOST` (default `<origin-ip>`) and the shim plus the misleading startup log line both go away.
2. Sibling data dirs need no change: chat/profiles/scores/clans resolve from `dirname(SKYREACH_SAVES_DIR)`, which is `/data`, and is writable. `raid.mjs` beside serve.mjs is shipped, because every non-test `*.mjs` in the serve dir is copied.
3. Writes to `profiles.json`/`scores.json`/`clans.json` should use tmp + rename like the saves do, so that a backup tar or a crash never captures half a file.
4. If chat/raids use WebSockets: handle the `upgrade` event in node. NPM and Cloudflare already pass it through.

## Accounts (slice-accounts, 2026-11-14)

- The shared passcode is gone. Each player creates a username (3 to 20 of a-z 0-9 _ -) and a password (6 to 128 characters) on the login page, which is what `/` shows without a valid cookie. The `sky_player` cookie lasts 1 year, so a phone stays logged in.
- `accounts.json` (scrypt hashes, never plaintext) sits beside `profiles.json` in the data dir. It is created on the first register, and the backup tar picks it up with the rest of `/data`.
- `serve-secret.json` is read only for `cookieKey`; its old `passcode` field is ignored. Every cookie from the passcode era is dead, so everyone, Hunter included, sees the login page once.
- **Legacy saves:** the first "Create account" for a name that has a save but no account claims that save (the log line is `claimed legacy save <name>`). Hunter should register `hunt` right after the deploy.
- Limits: 20 failed tries per IP per hour, and 5 failed logins per name lock that name for 60 s. Each account gets one display-name change (409 `rename_used` after it).
- Recovery: there is no password reset. To reset one, stop the host, delete that name's entry from `accounts.json`, start the host, and have the player register again (their save is claimed again).

## 🅗 Hunter

- **meetvantaweb.com expires 2027-03-07 with auto-renew OFF** (Cloudflare Registrar). Renew it, or turn auto-renew on, to keep this link. If it lapses, the URL dies and players need a new link. Their saves survive on the box.
- Cutover timing (v0.2) and the new link sent to the cousin.
