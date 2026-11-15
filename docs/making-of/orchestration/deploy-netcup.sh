#!/usr/bin/env bash
# Skyreach -> Netcup (container `skyreach` behind NPM, https://skyreach.meetvantaweb.com). See HOSTING.md.
#   deploy:   bash deploy-netcup.sh <dist-dir> <serve-dir>      e.g. game/dist tools/serve
#   rollback: bash deploy-netcup.sh --rollback [release-id]     (default: the previous release)
#   status:   bash deploy-netcup.sh --status
# Each release = an image skyreach:<id> built from ~/skyreach/releases/<id> (uploaded to <id>.partial, then renamed).
# Zero-downtime swap: the new container is pre-created (alias skyreach-app), the old one stops gracefully, the new one starts; NPM holds
# requests across the ~1-3 s gap (skyreach.conf @skyreach_hold). Health-checked; the old one is restored on failure. Last 3 releases kept.
set -euo pipefail
HOST=${SKYREACH_HOST_ALIAS:-netcup}
URL=https://skyreach.meetvantaweb.com
NODE_IMG='node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a'

remote() { # $1 = mode (deploy|rollback|status), $2 = release id (optional)
  ssh -o ConnectTimeout=20 "$HOST" bash -s -- "$@" <<'EOF'
set -euo pipefail
MODE=$1; ID=${2:-}; R=$HOME/skyreach; N=skyreach; NX=skyreach-next; ALIAS=skyreach-app
cd "$R"
# status/health/restart-count, e.g. running/healthy/0
state() { docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}/{{.RestartCount}}' "$1" 2>/dev/null || echo gone; }
# healthy within 45 s; an exit, crash loop or 'unhealthy' fails at once instead of burning the whole wait
wait_healthy() { local s; for _ in $(seq 1 90); do s=$(state "$1"); case $s in running/healthy/0) return 0;; gone|exited/*|dead/*|restarting/*|*/unhealthy/*|*/*/[1-9]*) return 1;; esac; sleep 0.5; done; return 1; }
# created, NOT started: a bad image or flag fails here, before the live container is touched. The alias is what NPM proxies to.
create_c() {
  docker create --name "$NX" --restart unless-stopped --network vw-frontend --network-alias "$ALIAS" \
    --read-only --tmpfs /tmp:size=16m --memory 256m --memory-swap 256m --cpus 1 --pids-limit 128 \
    --cap-drop ALL --security-opt no-new-privileges --log-opt max-size=10m --log-opt max-file=3 \
    -v "$R/data:/data" "skyreach:$1" >/dev/null
}
if [ "$MODE" = status ]; then
  echo "current=$(cat CURRENT 2>/dev/null) previous=$(cat PREVIOUS 2>/dev/null) live=$(state $N)"
  docker ps -a --filter name=skyreach --format '{{.Names}} {{.Image}} {{.Status}}'
  docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} dns={{$v.DNSNames}}{{end}}' "$N" 2>/dev/null || true
  ls -1 releases; docker images skyreach --format '{{.Tag}} {{.Size}}'; exit 0
fi
if [ "$MODE" = deploy ]; then
  [ -d "releases/$ID.partial" ] || { echo "no upload for $ID"; exit 1; }
  mv "releases/$ID.partial" "releases/$ID"
  docker build -q -t "skyreach:$ID" "releases/$ID" >/dev/null
else # rollback
  [ -n "$ID" ] || ID=$(cat PREVIOUS 2>/dev/null || true)
  [ -n "$ID" ] && docker image inspect "skyreach:$ID" >/dev/null 2>&1 || { echo "no image to roll back to (id='$ID')"; exit 1; }
fi
OLD=$(cat CURRENT 2>/dev/null || true)
docker rm -f "$NX" "$N-prev" >/dev/null 2>&1 || true
create_c "$ID"
# Hand-off with ONE writer at a time: the app keeps accounts/pvp/clans in memory and writes whole files, so two live containers would
# overwrite each other's changes. The old one stops first (SIGTERM -> graceful close + flush, usually < 1 s), then the pre-created new
# one starts. NPM holds requests across that gap (skyreach.conf @skyreach_hold), so players see a short pause, not a 502.
T0=$(date +%s%N)
if docker inspect "$N" >/dev/null 2>&1; then docker stop -t 10 "$N" >/dev/null; docker rename "$N" "$N-prev"; fi
docker start "$NX" >/dev/null
if wait_healthy "$NX"; then
  GAP=$(( ($(date +%s%N) - T0) / 1000000 ))
  docker rm -f "$N-prev" >/dev/null 2>&1 || true
  docker rename "$NX" "$N"   # the alias stays with the container
  [ "$OLD" != "$ID" ] && echo "$OLD" > PREVIOUS
  echo "$ID" > CURRENT
  echo "OK skyreach:$ID healthy (was ${OLD:-none}; stop->healthy ${GAP} ms)"
else
  echo "FAILED skyreach:$ID ($(state $NX)); last log lines:"; docker logs --tail 20 "$NX" 2>&1 || true
  docker rm -f "$NX" >/dev/null 2>&1 || true
  [ "$MODE" = deploy ] && { rm -rf "releases/$ID"; docker rmi "skyreach:$ID" >/dev/null 2>&1 || true; } # a failed release never takes a "last 3" slot
  if docker inspect "$N-prev" >/dev/null 2>&1; then docker rename "$N-prev" "$N"; docker start "$N" >/dev/null; wait_healthy "$N" && echo "ROLLED BACK to ${OLD:-?} (healthy)" || echo "ROLLBACK UNHEALTHY: check docker logs $N"; fi
  exit 1
fi
# keep the 3 newest releases (never CURRENT/PREVIOUS); drop their images too
KEEP="$(cat CURRENT) $(cat PREVIOUS 2>/dev/null || true)"
for d in $(ls -1 releases | grep -v '\.partial$' | sort | head -n -3); do
  case " $KEEP " in *" $d "*) continue;; esac
  rm -rf "releases/$d"; docker rmi "skyreach:$d" >/dev/null 2>&1 || true
done
rm -rf releases/*.partial
EOF
}

case "${1:-}" in
  --status) remote status; exit ;;
  --rollback) remote rollback "${2:-}"; curl -s -o /dev/null -w "edge /__time -> %{http_code}\n" "$URL/__time"; exit ;;
  ''|-h|--help) sed -n 2,8p "$0"; exit 1 ;;
esac
DIST=${1:?dist dir}; SERVE=${2:?serve dir}
[ -f "$DIST/index.html" ] && [ -f "$DIST/manifest.webmanifest" ] || { echo "not a built dist: $DIST"; exit 1; }
[ -f "$SERVE/serve.mjs" ] || { echo "no serve.mjs in $SERVE"; exit 1; }
SHA=$(git -C "$SERVE" rev-parse --short HEAD 2>/dev/null || echo nogit)
ID=$(date -u +%Y%m%d-%H%M%S)-$SHA

STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/dist" "$STAGE/serve"
cp -r "$DIST"/. "$STAGE/dist/"
for f in "$SERVE"/*.mjs; do case $f in *.test.mjs) ;; *) cp "$f" "$STAGE/serve/";; esac; done
# serve.mjs listens on 127.0.0.1 (right for the PC tunnel); NPM reaches the container over the docker network.
# shortcut: delete this shim once serve.mjs takes a host option (e.g. SKYREACH_LISTEN_HOST).
cat > "$STAGE/bind-all.mjs" <<'JS'
import net from 'node:net';
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...a) { if (a[1] === '127.0.0.1') a[1] = '0.0.0.0'; return listen.apply(this, a); };
JS
cat > "$STAGE/Dockerfile" <<DOCKER
FROM $NODE_IMG
COPY dist /app/dist
COPY serve /app/serve
COPY bind-all.mjs /app/bind-all.mjs
ENV NODE_ENV=production SKYREACH_SECRET_FILE=/data/serve-secret.json SKYREACH_SAVES_DIR=/data/saves
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=1s --retries=3 \\
  CMD wget -q -O /dev/null http://127.0.0.1:8080/__time || exit 1
CMD ["node", "--import", "file:///app/bind-all.mjs", "/app/serve/serve.mjs", "--port", "8080", "--dist", "/app/dist"]
DOCKER

echo "uploading $ID ($(du -sh "$STAGE" | cut -f1)) to $HOST"
(cd "$STAGE" && tar -czf - .) | ssh -o ConnectTimeout=20 "$HOST" "mkdir -p ~/skyreach/releases/$ID.partial && tar -xzf - -C ~/skyreach/releases/$ID.partial"
remote deploy "$ID"
curl -s -o /dev/null -w "edge /__time -> %{http_code}\n" "$URL/__time"
