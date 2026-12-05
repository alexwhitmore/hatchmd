#!/usr/bin/env bash
# Prove the database backups work, end to end, against a local S3 server:
#
# 1. Start the server the way the Docker image does (deploy/start.sh with
#    deploy/litestream.yml), with backups going to a local bucket.
# 2. Make an account, then stop the server.
# 3. Delete the data folder, as if the machine were lost.
# 4. Start again on the empty folder. Litestream must restore the database
#    from the bucket before the server starts, and the account must still sign in.
# 5. Restore by hand to separate files with `start.sh restore`, the way
#    docs/deploy.md says to: the latest copy (checked by SQLite's integrity
#    check) and one from before the account existed.
#
# Run it after changing anything in deploy/ or the server's database setup.
#
# Needs `litestream` 0.5 on PATH (https://litestream.io/install, or
# `go install github.com/benbjohnson/litestream/cmd/litestream@v0.5.18`) and
# moto's S3 server (`pip install 'moto[server]'`). Uses ports 4391 and 8797.
set -euo pipefail
# Billing and a CA bundle from the caller's shell would stop the server or Litestream here.
unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET AWS_CA_BUNDLE
cd "$(dirname "$0")/.."
ROOT=$PWD
TMP=$(mktemp -d)
S3_PORT=4391
PORT=8797
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; rm -rf "$TMP"; }
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }
fail() { echo "FAIL: $1"; [ -f "$TMP/server.log" ] && tail -30 "$TMP/server.log"; exit 1; }
wait_for() { for _ in $(seq 1 60); do curl -s -o /dev/null "$1" && return 0; sleep 0.5; done; return 1; }

command -v litestream >/dev/null || fail "litestream isn't installed (see the top of this script)"
command -v moto_server >/dev/null || fail "moto_server isn't installed: pip install 'moto[server]'"
for p in $S3_PORT $PORT; do curl -s -o /dev/null "http://localhost:$p/" && fail "port $p is in use"; done

step "build the server"
pnpm --filter @hatch/server build >/dev/null 2>&1 || fail "server build failed"

step "local S3 on :$S3_PORT"
moto_server -p $S3_PORT >"$TMP/s3.log" 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$S3_PORT/" || fail "S3 server didn't start"
curl -sf -X PUT "http://localhost:$S3_PORT/hatch-backups" >/dev/null || fail "couldn't make the bucket"

# Everything the image sets, plus backup settings pointing at the local bucket
export NODE_ENV=production PORT HATCH_DB="$TMP/data/hatch.db" HATCH_MAIL=log
export HATCH_URL="http://localhost:$PORT" HATCH_ORIGINS="http://localhost:$PORT" HATCH_SITES_HOST="sites.localhost:$PORT"
export HATCH_AUTH_SECRET=backup-check-secret-backup-check-secret
export HATCH_BACKUP_BUCKET=hatch-backups HATCH_BACKUP_ENDPOINT="http://localhost:$S3_PORT"
export HATCH_BACKUP_KEY_ID=test HATCH_BACKUP_SECRET=test-secret
export HATCH_BACKUP_CONFIG="$ROOT/deploy/litestream.yml"

SERVER=
start() {
  (cd apps/server/dist && exec "$ROOT/deploy/start.sh") >>"$TMP/server.log" 2>&1 &
  SERVER=$!
  PIDS+=("$SERVER")
  wait_for "http://localhost:$PORT/health" || fail "server didn't start"
}
# Stop the way Docker does: SIGTERM, then wait for the last changes to upload
stop() {
  kill -TERM "$SERVER"
  for _ in $(seq 1 80); do kill -0 "$SERVER" 2>/dev/null || return 0; sleep 0.5; done
  fail "Litestream didn't exit within 40 seconds of SIGTERM"
}
auth() {
  curl -s -o "$TMP/auth.json" -w '%{http_code}' -X POST "http://localhost:$PORT/api/auth/$1" \
    -H 'Content-Type: application/json' -H "Origin: http://localhost:$PORT" -d "$2"
}
EMAIL=backup-check@example.com
PASSWORD=correct-horse-battery-staple

step "first start, empty bucket"
start
grep -q 'no backup found, starting fresh' "$TMP/server.log" || fail "Litestream didn't look for a backup before starting"
node="$(pgrep -P "$SERVER" -f server.mjs || true)"
[ -n "$node" ] || fail "the server isn't running under Litestream"
if tr '\0' '\n' <"/proc/$node/environ" | grep -q '^HATCH_BACKUP_SECRET='; then fail "the server can see the backup secret"; fi
echo "server runs under Litestream and can't see the backup keys"

step "make an account"
# Litestream uploads the new database within one sync interval (10 seconds)
sleep 11
EMPTY=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sleep 1
code=$(auth sign-up/email "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Backup Check\"}")
[ "$code" = 200 ] || fail "sign up returned $code: $(cat "$TMP/auth.json")"
echo "signed up $EMAIL"

step "stop, then lose the disk"
stop
grep -q 'litestream shut down' "$TMP/server.log" || fail "Litestream didn't shut down cleanly"
rm -rf "$TMP/data"
echo "data folder deleted"

step "start on the empty folder"
start
grep -q 'restore completed' "$TMP/server.log" || fail "Litestream didn't restore the database"
code=$(auth sign-in/email "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")
[ "$code" = 200 ] || fail "sign in after restore returned $code: $(cat "$TMP/auth.json")"
echo "restored, and the account signs in"

step "a second start keeps the database it has"
stop
start
[ "$(grep -c 'restore completed' "$TMP/server.log")" = 1 ] || fail "Litestream restored over an existing database"
grep -q 'database exists, skipping restore' "$TMP/server.log" || fail "Litestream didn't see the existing database"
echo "existing database kept"
stop

step "restore by hand, latest and to a point in time"
deploy/start.sh restore -o "$TMP/latest.db" -integrity-check full >>"$TMP/restore.log" 2>&1 || { cat "$TMP/restore.log"; fail "restore failed"; }
deploy/start.sh restore -o "$TMP/empty.db" -timestamp "$EMPTY" >>"$TMP/restore.log" 2>&1 || { cat "$TMP/restore.log"; fail "point in time restore failed"; }
count() { node -e "const db = require('better-sqlite3')(process.argv[1], { readonly: true }); console.log(db.prepare('select count(*) n from user where email = ?').get(process.argv[2]).n)" "$1" "$EMAIL"; }
[ "$(cd apps/server && count "$TMP/latest.db")" = 1 ] || fail "the restored copy is missing the account"
[ "$(cd apps/server && count "$TMP/empty.db")" = 0 ] || fail "the copy from before the sign up has the account"
echo "the latest copy passes the integrity check and has the account, the one from before sign up doesn't"

step result
echo "backups passed"
