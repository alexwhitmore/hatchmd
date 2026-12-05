#!/bin/sh
# The server image's entry point.
#
#   start.sh                       run the server, under Litestream when HATCH_BACKUP_BUCKET is set
#   start.sh restore [options]     restore a copy of the database from the backup bucket
#                                  (litestream restore options, e.g. -timestamp and -o)
#
# See deploy/litestream.yml and docs/deploy.md, "Backups".
set -eu

if [ -z "${HATCH_BACKUP_BUCKET:-}" ]; then
  if [ "${1:-}" = restore ]; then
    echo 'backups: set HATCH_BACKUP_BUCKET to restore from it' >&2
    exit 1
  fi
  echo 'backups are off: set HATCH_BACKUP_BUCKET to turn them on (docs/deploy.md, "Backups")' >&2
  exec node server.mjs
fi

# R2 by default. Any S3 compatible store works with HATCH_BACKUP_ENDPOINT.
if [ -z "${HATCH_BACKUP_ENDPOINT:-}" ]; then
  account="${HATCH_BACKUP_ACCOUNT:-${HATCH_R2_ACCOUNT:-}}"
  if [ -z "$account" ]; then
    echo 'backups: set HATCH_BACKUP_ACCOUNT (your Cloudflare account id) or HATCH_BACKUP_ENDPOINT' >&2
    exit 1
  fi
  HATCH_BACKUP_ENDPOINT="https://$account.r2.cloudflarestorage.com"
fi
: "${HATCH_BACKUP_KEY_ID:?backups: set HATCH_BACKUP_KEY_ID}"
: "${HATCH_BACKUP_SECRET:?backups: set HATCH_BACKUP_SECRET}"
# Where in the bucket: one bucket can hold several servers' backups, each under its own path
export HATCH_BACKUP_ENDPOINT HATCH_BACKUP_HEARTBEAT_URL="${HATCH_BACKUP_HEARTBEAT_URL:-}" HATCH_BACKUP_PATH="${HATCH_BACKUP_PATH:-hatch.db}"
config="${HATCH_BACKUP_CONFIG:-/etc/litestream.yml}"

if [ "${1:-}" = restore ]; then
  shift
  exec litestream restore -config "$config" "$@" "$HATCH_DB"
fi
exec litestream replicate -config "$config"
