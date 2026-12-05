#!/bin/sh
# Starts Caddy for the web app, after keeping this build's files beside earlier ones.
#
# A tab opened before a deploy (or served from the service worker's cache) still
# asks for its own build's code when it opens a canvas, a collection or settings.
# Those files have a content hash in their name, so builds never clash. Each
# start copies the new build's /assets into the hatch-assets volume, which keeps
# a retired build's files for 30 days after the deploy that replaced it.
#
# Caddy serves the current build from the image first, so a problem with the
# volume never takes the app down: only older tabs would miss their files.
set -u
ARCHIVE=/srv/assets
LIVE="$ARCHIVE/.live"
{
  mkdir -p "$ARCHIVE"
  # The outgoing build retires now: its files start their 30 days today, however long it ran
  if [ -f "$LIVE" ]; then
    while IFS= read -r f; do [ -f "$ARCHIVE/$f" ] && touch "$ARCHIVE/$f"; done < "$LIVE"
  fi
  cp -Rf /srv/app/assets/. "$ARCHIVE"/
  (cd /srv/app/assets && find . -type f) > "$LIVE"
  find "$ARCHIVE" -type f ! -name .live -mtime +30 -delete
} || echo "web-start: couldn't update the earlier builds' files in $ARCHIVE. The app still serves; tabs from before this deploy may need a reload."
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
