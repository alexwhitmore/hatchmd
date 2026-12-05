#!/usr/bin/env bash
# The check .githooks/pre-commit runs: scripts/lint.mjs on the staged files only
# (oxlint with types, the design rules, conventions, boundaries and file sizes).
# Typecheck and unit tests wait for the push (scripts/pre-push.sh).
# It lints the files as they are on disk, which is what's staged unless you
# staged part of a file.
set -uo pipefail
cd "$(dirname "$0")/.."
[ -n "${HATCH_SKIP_COMMIT_CHECK:-}" ] && exit 0
[ -x node_modules/.bin/oxlint ] || exit 0

# Added, copied, modified or renamed: deleted files have nothing to lint
files=()
# -z: names with spaces or non-ASCII letters come through as they are, not quoted
while IFS= read -r -d '' f; do files+=("$f"); done < <(git diff --cached --name-only -z --diff-filter=ACMR -- packages apps scripts)
[ ${#files[@]} = 0 ] && exit 0

if ! node scripts/lint.mjs --files "${files[@]}"; then
  echo "pre-commit: lint failed, so nothing was committed. Fix it, or git commit --no-verify to commit anyway."
  exit 1
fi
