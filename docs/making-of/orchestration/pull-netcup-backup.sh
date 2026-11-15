#!/usr/bin/env bash
# Copy the newest Skyreach /data backup (and the 13 before it) from Netcup to this PC. Safe to run any time; no deletes.
#   bash pull-netcup-backup.sh [dest]   default dest: C:/Users/Hunter/games/skyreach-host/netcup-backups
# The tars include serve-secret.json (passcode + cookie key): keep dest out of any git repo or synced public folder.
set -euo pipefail
DEST=${1:-C:/Users/Hunter/games/skyreach-host/netcup-backups}
mkdir -p "$DEST"
for f in $(ssh -o ConnectTimeout=20 netcup 'ls -1t ~/skyreach-backups/skyreach-data-*.tgz | head -14'); do
  b=$(basename "$f"); [ -s "$DEST/$b" ] && continue
  scp -q "netcup:$f" "$DEST/$b.part" && mv "$DEST/$b.part" "$DEST/$b" && echo "pulled $b"
done
ls -1t "$DEST" | head -3
