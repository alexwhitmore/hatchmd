#!/usr/bin/env bash
# Set up this checkout to run the browser suites (scripts/check.sh) on a Mac or
# Linux machine. Everything goes in .venv at the repo root: delete it to undo.
# scripts/check.sh uses .venv by itself once it exists.
#
# Uses your installed Google Chrome. Without one, it downloads Playwright's
# Chromium into .venv/browsers (about 150 MB).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/python -m pip install --quiet --upgrade pip
.venv/bin/python -m pip install --quiet -r scripts/requirements-browser.txt
if [ -z "$(.venv/bin/python -c 'import sys; sys.path.insert(0, "scripts"); from hatch_browser import chrome; print(chrome() or "")')" ]; then
  echo "No Google Chrome found, so downloading Chromium into .venv/browsers"
  PLAYWRIGHT_BROWSERS_PATH=$PWD/.venv/browsers .venv/bin/python -m playwright install chromium
fi
command -v setsid >/dev/null || echo "(No setsid here, which is fine: check.sh starts its servers another way)"
echo "Ready. Run scripts/check.sh"
