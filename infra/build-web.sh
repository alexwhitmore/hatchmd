#!/bin/sh
# Builds the web app into infra/.web for the Web Worker (alchemy.run.ts), the
# same way deploy/web-start.sh serves it from Caddy:
#
# - Files in /assets have a content hash in their name, so builds never clash.
#   A tab opened before a deploy (or served from the service worker's cache)
#   still asks for its own build's code, so every deploy also carries the
#   earlier builds' files from infra/.web-archive, each kept for 30 days after
#   the deploy that replaced its build. Keep that folder between deploys (it's
#   git-ignored): deploy from the same machine, or cache it in CI.
# - _headers gives the same security and cache headers the Caddyfile does.
set -eu
cd "$(dirname "$0")"
ARCHIVE=.web-archive
OUT=.web

# The API's address is built into the app, like the Dockerfile's HATCH_API_URL
: "${HATCH_API_HOST:?set HATCH_API_HOST (docs/deploy.md, Cloudflare with Alchemy)}"
(cd .. && VITE_HATCH_SERVER="https://$HATCH_API_HOST" VITE_HATCH_ERROR_DSN="${HATCH_ERROR_DSN:-}" VITE_HATCH_RELEASE="${HATCH_RELEASE:-}" pnpm --filter @hatch/web build)
rm -rf "$OUT"
cp -R ../apps/web/dist "$OUT"

mkdir -p "$ARCHIVE"
# The outgoing build retires now: its files start their 30 days today
if [ -f "$ARCHIVE/.live" ]; then
  while IFS= read -r f; do [ -f "$ARCHIVE/$f" ] && touch "$ARCHIVE/$f"; done < "$ARCHIVE/.live"
fi
cp -Rf "$OUT/assets/." "$ARCHIVE"/
(cd "$OUT/assets" && find . -type f) > "$ARCHIVE/.live"
find "$ARCHIVE" -type f ! -name .live -mtime +30 -delete
# Earlier builds' files go in beside this one's, which win on a clash
(cd "$ARCHIVE" && find . -type f ! -name .live) | while IFS= read -r f; do
  [ -e "$OUT/assets/$f" ] && continue
  mkdir -p "$(dirname "$OUT/assets/$f")"
  cp -p "$ARCHIVE/$f" "$OUT/assets/$f"
done
rm -f "$OUT/assets/.live"

cat > "$OUT/_headers" <<'HEADERS'
/*
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Cache-Control: no-cache
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
HEADERS
echo "web app ready in infra/$OUT ($(find "$OUT" -type f | wc -l | tr -d ' ') files)"
