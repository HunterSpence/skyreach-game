#!/usr/bin/env bash
# Skyreach v0.1 (PC host, quick tunnel) -> v0.2 (Netcup container, https://skyreach.meetvantaweb.com). See HOSTING.md "Cutover from the PC host".
#   bash cutover-netcup.sh [--dry-run] [--skip-deploy] [--force] <dist-dir> <serve-dir>     e.g. game/dist tools/serve
#     --dry-run      print every step; touches nothing remote and writes nothing (local read-only checks still run)
#     --skip-deploy  saves only (the final re-sync, after the v0.2 image is already live)
#     --force        overwrite a box save that is further along than the PC copy (default: refuse and exit 3)
# Steps: preflight -> tar the PC saves (timestamped; this exact tar is what gets uploaded) -> deploy-netcup.sh -> upload + sha check ->
# on the box: stage, refuse to clobber newer saves, backup.sh, stop container, merge, verify byte-for-byte, start, wait healthy -> edge check -> rollback recipe.
# It NEVER stops the PC host or the Skyreach task and never reads serve-secret.json: the PC stays live until Hunter says so, and the
# box keeps its own passcode (HOSTING.md: only saves/ travels). The copy is a point-in-time snapshot of a live game: for the final
# switch, stop the PC task (Hunter's call) and re-run with --skip-deploy.
set -euo pipefail
HOST=${SKYREACH_HOST_ALIAS:-netcup}
URL=https://skyreach.meetvantaweb.com
PC=${SKYREACH_PC_DIR:-C:/Users/Hunter/games/skyreach-host} # read-only here, except cutover-backups/ beside it
HERE=$(cd "$(dirname "$0")" && pwd)
DRY=0; SKIP=0; FORCE=0; POS=()
for a in "$@"; do case $a in
  --dry-run) DRY=1;; --skip-deploy) SKIP=1;; --force) FORCE=1;;
  -h|--help|'') sed -n 2,6p "$0"; exit 1;; -*) echo "unknown flag $a"; exit 1;; *) POS+=("$a");;
esac; done
DIST=${POS[0]:-}; SERVE=${POS[1]:-}
STAMP=$(date -u +%Y%m%d-%H%M%S)
BK_DIR=$PC/cutover-backups; TGZ=$BK_DIR/saves-$STAMP.tgz
say() { echo "== $*"; }
die() { echo "ABORT: $*" >&2; exit 1; }
problem() { if [ $DRY = 1 ]; then echo "WARN (a real run aborts here): $*"; else die "$*"; fi; }
step() { if [ $DRY = 1 ]; then echo "[dry-run] would: $*"; return 1; fi; return 0; }

say "preflight (local, read-only)"
[ -d "$PC/saves" ] || die "no PC saves dir: $PC/saves"
N=$(find "$PC/saves" -maxdepth 1 -name '*.json' | wc -l | tr -d ' '); [ "$N" -ge 1 ] || die "no player saves in $PC/saves"
for f in "$PC"/saves/*.json; do node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(typeof j.code!=="string"||!Number.isFinite(j.playSeconds))process.exit(1)' "$f" || die "unreadable save record: $f"; done
echo "PC saves: $N player file(s) (+ rolling history dirs), all parse as {code, playSeconds}"
USER_AT=$(ssh -G "$HOST" 2>/dev/null | awk '$1=="user"{print $2}') # ssh -G only prints the resolved config; it does not connect
[ "$USER_AT" = vw-deploy ] || problem "ssh alias '$HOST' resolves to user '${USER_AT:-?}', not vw-deploy (root is break-glass)"
echo "ssh $HOST -> user $USER_AT"
[ -f "$HERE/deploy-netcup.sh" ] || die "deploy-netcup.sh not beside this script"
if [ $SKIP = 0 ]; then
  [ -f "${DIST:-/x}/index.html" ] && [ -f "$DIST/manifest.webmanifest" ] || problem "not a built dist: '${DIST:-<missing>}' (build v0.2 first)"
  [ -f "${SERVE:-/x}/serve.mjs" ] || problem "no serve.mjs in '${SERVE:-<missing>}'"
fi
NS=$(netstat -ano 2>/dev/null || true) # read into a variable first: grep -q on a pipe would SIGPIPE netstat under pipefail
if grep -q ':4175 .*LISTENING' <<<"$NS"; then echo "note: the PC host (4175) is still live: this copy is a snapshot; it keeps running, as intended"; else echo "note: nothing listens on 4175"; fi

say "1/5 back up the PC saves (this exact tar is what gets uploaded)"
if step "mkdir -p $BK_DIR && (cd $PC && tar -czf - saves) > $TGZ  (then a tar -tzf count check)"; then
  mkdir -p "$BK_DIR"; (cd "$PC" && tar -czf - saves) > "$TGZ" # no 'C:' in a tar argument: GNU tar reads host:path as a remote file
  [ "$(tar -tzf - < "$TGZ" | grep -c '^saves/[^/]*\.json$')" = "$N" ] || die "backup tar is missing player files: $TGZ"
  echo "wrote $TGZ ($(du -h "$TGZ" | cut -f1))"
fi

say "2/5 deploy v0.2 to the box (deploy-netcup.sh health-checks it and auto-restores on failure)"
if [ $SKIP = 1 ]; then echo "skipped (--skip-deploy)"; elif step "bash $HERE/deploy-netcup.sh ${DIST:-<dist>} ${SERVE:-<serve>}"; then bash "$HERE/deploy-netcup.sh" "$DIST" "$SERVE"; fi

say "3/5 upload the tar and verify its sha256 on the box"
if step "ssh $HOST 'umask 077; mkdir -p ~/skyreach/incoming; cat > ~/skyreach/incoming/saves-$STAMP.tgz' < $TGZ; compare sha256sum"; then
  SHA=$(sha256sum "$TGZ" | cut -d' ' -f1)
  ssh -o ConnectTimeout=20 "$HOST" "umask 077; mkdir -p ~/skyreach/incoming; cat > ~/skyreach/incoming/saves-$STAMP.tgz" < "$TGZ"
fi

remote_apply() { # $1 stamp, $2 sha256 of the tar, $3 force(0|1)
  ssh -o ConnectTimeout=20 "$HOST" bash -s -- "$@" <<'EOF'
set -euo pipefail
STAMP=$1; SHA=$2; FORCE=$3; R=$HOME/skyreach; N=skyreach
IN=$R/incoming/saves-$STAMP.tgz; ST=$R/incoming/stage-$STAMP
health() { docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$N" 2>/dev/null || echo gone; }
wait_healthy() { for _ in $(seq 1 45); do case $(health) in healthy) return 0;; unhealthy|gone) return 1;; esac; sleep 1; done; return 1; }
psec() { grep -o '"playSeconds":[0-9.eE+-]*' "$1" | head -1 | cut -d: -f2; }
[ "$(sha256sum "$IN" | cut -d' ' -f1)" = "$SHA" ] || { echo "upload corrupted (sha mismatch)"; exit 1; }
[ -x "$R/bin/backup.sh" ] || { echo "no $R/bin/backup.sh"; exit 1; }
rm -rf "$ST"; mkdir -p "$ST"; tar -xzf "$IN" -C "$ST"
[ -d "$ST/saves" ] || { echo "tar has no saves/"; exit 1; }
# never overwrite a player who is further along on the box (players already moved, or a staging test) unless --force
conf=0
for f in "$ST"/saves/*.json; do
  b=$(basename "$f"); t=$R/data/saves/$b; [ -f "$t" ] || continue
  if awk -v old="$(psec "$t")" -v new="$(psec "$f")" 'BEGIN{exit !(old > new + 1)}'; then echo "CONFLICT $b: box playSeconds $(psec "$t") > incoming $(psec "$f")"; conf=$((conf+1)); fi
done
if [ "$conf" -gt 0 ] && [ "$FORCE" != 1 ]; then echo "refusing: $conf save(s) are further along on the box. Nothing was changed. Re-run with --force to overwrite."; rm -rf "$ST" "$IN"; exit 3; fi
"$R/bin/backup.sh"
BK=$(ls -1t "$HOME"/skyreach-backups/skyreach-data-*.tgz | head -1)
echo "REMOTE-BACKUP $BK"
stopped=0; trap '[ "$stopped" = 1 ] && docker start "$N" >/dev/null 2>&1 || true' EXIT # never leave the container down
docker stop -t 10 "$N" >/dev/null; stopped=1
mkdir -p "$R/data/saves"; cp -a "$ST"/saves/. "$R/data/saves/"
bad=0; for f in "$ST"/saves/*.json; do cmp -s "$f" "$R/data/saves/$(basename "$f")" || { echo "MISMATCH $(basename "$f")"; bad=1; }; done
docker start "$N" >/dev/null; stopped=0
[ "$bad" = 0 ] || { echo "copy verification FAILED; container restarted: restore with the rollback recipe"; exit 1; }
wait_healthy || { echo "UNHEALTHY after the data copy; last log lines:"; docker logs --tail 20 "$N" 2>&1 || true; exit 1; }
echo "OK $(ls "$R"/data/saves/*.json | wc -l) player save(s) on the box, container $(health)"
rm -rf "$ST" "$IN"
EOF
}

if [ $DRY = 1 ]; then LOG=/dev/null; else LOG=$(mktemp); fi
STAGE4=0
recipe() {
RBK=$(grep -o 'REMOTE-BACKUP .*' "$LOG" 2>/dev/null | cut -d' ' -f2 || true); RBK=${RBK:-<newest ~/skyreach-backups/skyreach-data-*.tgz, made at step 4>}
cat <<EOF
 players : untouched. The PC host and the Skyreach task were never stopped; nobody has the new link until Hunter sends it.
 box data: ssh $HOST 'docker stop skyreach && tar -xzf $RBK -C ~/skyreach && docker start skyreach'
 box code: bash $HERE/deploy-netcup.sh --rollback      (image swap to PREVIOUS; run again to flip forward)
 PC saves: this script never wrote them. If ever needed: (cd $PC && tar -xzf - < $TGZ)
 verify  : open $URL, log in with an existing player name (the box has its own passcode), check the progress shows.
 next    : after Hunter confirms, he stops the PC task, then: bash $HERE/cutover-netcup.sh --skip-deploy   (final re-sync of the last minutes of play)
EOF
}
on_exit() { # a failed box step must still print the way back
  local rc=$?
  if [ $rc != 0 ] && [ "$STAGE4" = 1 ]; then if [ $rc = 3 ]; then echo "(exit 3: refused before touching anything on the box)"; else echo "FAILED (exit $rc) during the box step; the way back:"; recipe; fi; fi
  [ "$LOG" != /dev/null ] && rm -f "$LOG" || true
}
trap on_exit EXIT
say "4/5 on the box: stage, conflict check, backup, stop, merge, verify, start, health"
if step "ssh $HOST bash -s <<EOF  (sha check -> stage -> refuse if a box save is newer [--force overrides] -> ~/skyreach/bin/backup.sh -> docker stop skyreach -> cp -a saves -> cmp every file -> docker start -> wait healthy)"; then
  STAGE4=1; remote_apply "$STAMP" "$SHA" "$FORCE" | tee "$LOG"
  curl -s -o /dev/null -w "edge /__time -> %{http_code}\n" "$URL/__time"
fi

say "5/5 rollback recipe (printed only; nothing below runs)"
recipe
[ $DRY = 1 ] && echo "(dry run: nothing remote was touched, nothing was written)"
exit 0
