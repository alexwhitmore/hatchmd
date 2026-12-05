#!/bin/sh
# Monthly restore drill: restores the newest backup into a scratch file, checks SQLite
# finds nothing wrong with it and that it holds accounts, then pings a monitor. A backup
# nobody has restored is a hope, not a backup. Runs from .github/workflows/restore-drill.yml,
# or by hand with the same settings as the server's backups:
#
#   HATCH_BACKUP_BUCKET=... HATCH_BACKUP_ACCOUNT=... HATCH_BACKUP_KEY_ID=... \
#   HATCH_BACKUP_SECRET=... scripts/restore-drill.sh
#
# HATCH_RESTORE_HEARTBEAT_URL, when set, is pinged only after a good restore. Point it at a
# monitor that alerts when a month goes by without one (healthchecks.io's free plan works).
# Needs sqlite3, and litestream 0.5 on PATH or docker (then it runs the server image's Litestream).
# Never touches the live database or the bucket's contents.
set -eu

: "${HATCH_BACKUP_BUCKET:?set HATCH_BACKUP_BUCKET}"
: "${HATCH_BACKUP_KEY_ID:?set HATCH_BACKUP_KEY_ID}"
: "${HATCH_BACKUP_SECRET:?set HATCH_BACKUP_SECRET}"
if [ -z "${HATCH_BACKUP_ENDPOINT:-}" ]; then
  : "${HATCH_BACKUP_ACCOUNT:?set HATCH_BACKUP_ACCOUNT (your Cloudflare account id) or HATCH_BACKUP_ENDPOINT}"
  HATCH_BACKUP_ENDPOINT="https://$HATCH_BACKUP_ACCOUNT.r2.cloudflarestorage.com"
fi

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
export HATCH_BACKUP_ENDPOINT HATCH_BACKUP_BUCKET HATCH_BACKUP_KEY_ID HATCH_BACKUP_SECRET
export HATCH_DB=/data/hatch.db HATCH_BACKUP_HEARTBEAT_URL=

started=$(date +%s)
if command -v litestream >/dev/null; then
  litestream restore -config "$ROOT/deploy/litestream.yml" -o "$OUT/hatch.db" "$HATCH_DB"
else
  # The same Litestream build as the server image (deploy/Dockerfile)
  IMAGE=$(sed -n 's/^FROM \(litestream\/litestream:[^ ]*\) AS litestream$/\1/p' "$ROOT/deploy/Dockerfile")
  [ -n "$IMAGE" ] || { echo "restore drill: no Litestream image in deploy/Dockerfile" >&2; exit 1; }
  # As this user, so the scratch folder stays private to it
  docker run --rm --user "$(id -u):$(id -g)" -e HATCH_DB -e HATCH_BACKUP_ENDPOINT -e HATCH_BACKUP_BUCKET -e HATCH_BACKUP_KEY_ID \
    -e HATCH_BACKUP_SECRET -e HATCH_BACKUP_HEARTBEAT_URL \
    -v "$ROOT/deploy/litestream.yml:/etc/litestream.yml:ro" -v "$OUT:/out" \
    "$IMAGE" restore -config /etc/litestream.yml -o /out/hatch.db "$HATCH_DB"
fi
took=$(( $(date +%s) - started ))

[ -s "$OUT/hatch.db" ] || { echo "restore drill: nothing was restored" >&2; exit 1; }
check=$(sqlite3 "$OUT/hatch.db" 'pragma integrity_check')
[ "$check" = ok ] || { echo "restore drill: the restored database is damaged: $check" >&2; exit 1; }
accounts=$(sqlite3 "$OUT/hatch.db" 'select count(*) from user')
[ "$accounts" -gt 0 ] || { echo "restore drill: the restored database has no accounts" >&2; exit 1; }
size=$(wc -c < "$OUT/hatch.db" | tr -d ' ')

echo "restore drill: restored $size bytes with $accounts accounts in ${took}s, and SQLite found nothing wrong"
if [ -n "${HATCH_RESTORE_HEARTBEAT_URL:-}" ]; then
  curl -fsS -m 10 --retry 3 "$HATCH_RESTORE_HEARTBEAT_URL" > /dev/null
fi
