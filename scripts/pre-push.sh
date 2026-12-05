#!/usr/bin/env bash
# The checks .githooks/pre-push runs. Also fine to run by hand before a push.
set -uo pipefail
cd "$(dirname "$0")/.."
[ -n "${HATCH_SKIP_PUSH_CHECK:-}" ] && exit 0

# Git sends "<local ref> <local sha> <remote ref> <remote sha>" per ref. Pushing
# only deletes (local sha all zeros) has nothing to check. Run by hand (no refs
# on stdin), it checks.
if [ ! -t 0 ]; then
  refs=0 pushing=0
  while read -r _ sha _ _; do
    refs=1
    [ -n "${sha:-}" ] && [ "$sha" != 0000000000000000000000000000000000000000 ] && pushing=1
  done
  [ $refs = 1 ] && [ $pushing = 0 ] && exit 0
fi
[ -x node_modules/.bin/tsc ] || { echo "pre-push: no node_modules, so no checks. Run pnpm install."; exit 0; }

base=$(git merge-base HEAD origin/main 2>/dev/null || true)
if [ -n "$base" ]; then
  changed=$(git diff --name-only "$base" HEAD)
  # Docs, screenshots and the like can't break a build
  grep -qE '^(packages|apps|scripts)/|^(package\.json|pnpm-lock\.yaml|tsconfig[^/]*\.json|vitest\.config\.ts|\.oxlintrc\.json)$' <<<"$changed" || exit 0
fi

fail=0
start=$SECONDS
echo "pre-push: typecheck, lint and the unit tests these commits touch (git push --no-verify skips)"
pnpm -s typecheck || fail=1
node scripts/lint.mjs || fail=1
# The npm packages' public API is written down in packages/<name>/api.md
if [ -z "$base" ] || grep -q '^packages/' <<<"$changed"; then
  node_modules/.bin/tsx scripts/api-report.ts --check || fail=1
fi
if [ -n "$base" ]; then
  # Only the test files that import what changed
  node_modules/.bin/vitest run --changed "$base" --passWithNoTests --reporter=dot || fail=1
else
  node_modules/.bin/vitest run --reporter=dot || fail=1
fi
if [ $fail = 1 ]; then
  echo "pre-push: checks failed, so nothing was pushed. Fix them, or git push --no-verify to push anyway."
  exit 1
fi
echo "pre-push: clean in $((SECONDS - start))s. Browser suites: scripts/check.sh affected"
