#!/bin/bash
# Draws the desktop app's icon (apps/desktop/build/icon.svg) at every size. Run on a Mac after changing the SVG.
set -euo pipefail
cd "$(dirname "$0")/../apps/desktop/build"
chrome="${HATCH_CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/icon.iconset"
for s in 16 32 128 256 512; do
  for scale in 1 2; do
    px=$((s * scale))
    name="icon_${s}x${s}"
    [ "$scale" = 2 ] && name="$name@2x"
    if [ ! -f "$tmp/$px.png" ]; then
      echo "<style>*{margin:0}svg{width:1024px;height:1024px;display:block}</style>$(cat icon.svg)" > "$tmp/page.html"
      [ -f "$tmp/full.png" ] || "$chrome" --headless --disable-gpu --hide-scrollbars --default-background-color=00000000 --window-size=1024,1024 --screenshot="$tmp/full.png" "file://$tmp/page.html" 2>/dev/null
      sips -z "$px" "$px" "$tmp/full.png" --out "$tmp/$px.png" >/dev/null
    fi
    cp "$tmp/$px.png" "$tmp/icon.iconset/$name.png"
  done
done
iconutil -c icns "$tmp/icon.iconset" -o icon.icns
# Windows and Linux: electron-builder makes theirs from this one
cp "$tmp/1024.png" icon.png
