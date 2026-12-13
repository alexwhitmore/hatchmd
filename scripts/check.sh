#!/usr/bin/env bash
# Run every check: typecheck, lint, unit tests, then the browser suites against
# fresh builds. Starts and stops its own servers.
#
#   scripts/check.sh            everything, with the oracle gap check and the mutation check for changed code
#                               (scripts/oracle-gaps.mjs, scripts/mutation.mjs)
#   scripts/check.sh quick      typecheck and unit tests only
#   scripts/check.sh e2e-canvas just that browser suite (plus builds); several names work too
#   scripts/check.sh affected   only the suites the changed files touch (see scripts/affected.py)
#   scripts/check.sh desktop-budget  build the desktop app and check its size, launch time and memory
#   JOBS=2 scripts/check.sh     how many browser suites run at once (default 4)
#   SHARD=1/4 SKIP_UNIT=1       one of four slices of the browser suites (CI), balanced by time (scripts/shards.py)
#   TIMINGS=record              save how long each local suite took to scripts/suite-timings.json
#
# The server suites need ports 4275 (build pointed at the server) and 8787 (server) to be free.
# The local build takes 4290, or the next free port when another checkout has it.
# Screenshots go to $SHOTS if set.
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
TMP=$(mktemp -d)
SHOTS=${SHOTS:-}
PIDS=()
# The browser suites' Python: the repo's own .venv when scripts/setup-browser-tests.sh made one
PY=python3
[ -x .venv/bin/python ] && PY=$ROOT/.venv/bin/python
export PY
# Servers start in their own process group, so stopping one stops its children too.
# macOS has no setsid, so Python starts the group there
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill -- "-$p" 2>/dev/null; done; rm -rf "$TMP"; }
if command -v setsid >/dev/null; then
  bg() { setsid bash -c "$1" >/dev/null 2>&1 & PIDS+=($!); }
else
  bg() { "$PY" -c 'import os, sys; os.setsid(); os.execvp("bash", ["bash", "-c", sys.argv[1]])' "$1" >/dev/null 2>&1 & PIDS+=($!); }
fi
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }
fail=0

# CI runs these in their own job, so browser jobs set SKIP_UNIT=1
if [ -z "${SKIP_UNIT:-}" ]; then
  step typecheck
  pnpm -s typecheck || fail=1
  step lint
  pnpm -s lint --quiet || fail=1
  step "unit tests"
  pnpm -s test || fail=1
  python3 scripts/affected.py --self-test || fail=1
  node scripts/lint/browser.mjs --self-test || fail=1
  python3 scripts/peer-review.py --self-test || fail=1
  python3 scripts/ask.py --self-test || fail=1
  python3 scripts/shards.py --self-test || fail=1
fi
[ "${1:-}" = quick ] && exit $fail

# The gap check for the oracles whose code changed (scripts/oracles.json): fails when a law stops
# noticing changes it used to notice. Earlier runs' evidence is reused, so unchanged files take seconds
if [ -z "${SKIP_UNIT:-}" ] && [ -z "${1:-}" ]; then
  step "oracle gap check"
  node scripts/oracle-gaps.mjs || fail=1
  # Would the tests notice a bug in the packages this branch changed (docs/mutation.md)
  step "mutation check"
  node scripts/mutation.mjs || fail=1
fi

# The suite lists live in scripts/affected.py (pnpm make suite adds to them)
LOCAL=($(python3 scripts/affected.py --suites local))
SERVER=($(python3 scripts/affected.py --suites server))
DESKTOP=($(python3 scripts/affected.py --suites desktop))
[ ${#LOCAL[@]} -gt 0 ] && [ ${#SERVER[@]} -gt 0 ] && [ ${#DESKTOP[@]} -gt 0 ] || { echo "scripts/affected.py didn't list the browser suites. Run python3 scripts/affected.py --self-test to see why."; exit 1; }
# Pick suites: none given runs all, `affected` runs the ones the changes touch, or name them
if [ "${1:-}" = affected ]; then
  aff=$(python3 scripts/affected.py) || { step result; echo "affected.py failed, so I can't tell which suites to run. Run scripts/check.sh with no arguments to run them all."; exit 1; }
  set -- $aff
  [ $# = 0 ] && { step result; echo "no browser suites affected"; exit $fail; }; fi
if [ -n "${1:-}" ]; then
  ALL_SERVER=" ${SERVER[*]} "; ALL_DESKTOP=" ${DESKTOP[*]} "; LOCAL=(); SERVER=(); DESKTOP=()
  for s in "$@"; do case "$ALL_SERVER" in *" $s "*) SERVER+=("$s") ;; *) case "$ALL_DESKTOP" in *" $s "*) DESKTOP+=("$s") ;; *) LOCAL+=("$s") ;; esac ;; esac; done
fi
# Browser suites against the static build share nothing, so several run at once.
# Suites against the server share one database and run one after another
JOBS=${JOBS:-4}
# device-check runs its devices in parallel too: two browsers, so it doesn't crowd the timing suites
export DEVICE_JOBS=${DEVICE_JOBS:-2}
# SHARD=2/4 keeps the second of four slices of the static suites, and no server suites
# (CI splits the run across machines this way, with the server suites on a machine of their own).
# Slices are filled longest suite first from recorded times, so they finish together
if [ -n "${SHARD:-}" ]; then
  keep=()
  # The phone layout and device checks are slow (every screen at many sizes): left out of the slices
  for s in "${LOCAL[@]}"; do [ "$s" = responsive-check ] || [ "$s" = device-check ] || keep+=("$s"); done
  LOCAL=($(python3 scripts/shards.py pick "$SHARD" "${keep[@]}")) || exit 1
  SERVER=(); DESKTOP=()
fi
# SERVER_ONLY=1: just the suites that need the server (CI gives them their own machine)
[ -n "${SERVER_ONLY:-}" ] && LOCAL=() && DESKTOP=()

# Run one browser suite; print only failures and the verdict
run() {
  if "$PY" "scripts/$1.py" "$2" $SHOTS >"$TMP/$1.log" 2>&1; then
    grep -E 'passed' "$TMP/$1.log" | tail -1
  else
    grep -E '^FAIL|^DEBUG|failed|Error|scripts/.*\.py", line' "$TMP/$1.log" | tail -8
    fail=1
  fi
}

# A port already in use would mean testing someone else's server
# The local build has no fixed address, so another checkout's preview there is skipped
LOCAL_PORT=4290
while curl -s -o /dev/null "http://localhost:$LOCAL_PORT/"; do LOCAL_PORT=$((LOCAL_PORT + 1)); done
# The fixed ports are only for the server suites, so a running dev server doesn't block the local ones
if [ ${#SERVER[@]} -gt 0 ]; then
  for port in 4275 4276 8787; do
    if curl -s -o /dev/null "http://localhost:$port/"; then echo "Port $port is in use. Stop whatever is running there first, or run only local suites."; exit 1; fi
  done
fi

wait_for() { for _ in $(seq 1 60); do curl -s -o /dev/null "$1" && return 0; sleep 0.5; done; echo "timed out waiting for $1"; return 1; }

if [ ${#LOCAL[@]} -gt 0 ]; then
  step "build (local)"
  (cd apps/web && npx vite build --outDir "$TMP/local" --logLevel error) || exit 1
  # Vite 8 allows one preview per checkout unless told otherwise, and this runs two (local and server builds)
  bg "cd apps/web && exec npx vite preview --bypass-lock --outDir '$TMP/local' --port $LOCAL_PORT --strictPort"
  wait_for http://localhost:$LOCAL_PORT/ || exit 1
  # Each suite logs to its own file; results print in the listed order once all are done
  # Each suite also notes how many seconds it took (<suite>.secs), for TIMINGS=record
  # The suite comes in as $1, not through xargs -I: macOS xargs refuses an -I command over 255 bytes
  printf '%s\n' "${LOCAL[@]}" | PORT=$LOCAL_PORT OUT=$TMP SHOT_DIR=$SHOTS xargs -n1 -P "$JOBS" sh -c 't=$(date +%s); "$PY" "scripts/$1.py" "http://localhost:$PORT" $SHOT_DIR >"$OUT/$1.log" 2>&1; echo $? >"$OUT/$1.code"; echo $(( $(date +%s) - t )) >"$OUT/$1.secs"' _
  for s in "${LOCAL[@]}"; do
    step "$s"
    if [ "$(cat "$TMP/$s.code")" = 0 ]; then grep -E 'passed' "$TMP/$s.log" | tail -1
    # A failure under parallel load gets one more run on its own. Passing then is
    # reported as a flake (worth fixing), not hidden
    elif "$PY" "scripts/$s.py" http://localhost:$LOCAL_PORT $SHOTS >"$TMP/$s.retry.log" 2>&1; then
      echo "FLAKY: failed with others running, passed alone. First run:"; grep -E '^FAIL|Error' "$TMP/$s.log" | tail -3
    else grep -E '^FAIL|^DEBUG|failed|Error|scripts/.*\.py", line' "$TMP/$s.retry.log" | tail -8; fail=1; fi
  done
  [ "${TIMINGS:-}" = record ] && python3 scripts/shards.py record "$TMP"
fi

if [ ${#SERVER[@]} -gt 0 ]; then
  step "build (with server)"
  (cd apps/web && VITE_HATCH_SERVER=http://localhost:8787 npx vite build --outDir "$TMP/auth" --logLevel error) || exit 1
  bg "cd apps/server && STRIPE_SECRET_KEY= HATCH_DB='$TMP/db/hatch.db' HATCH_ORIGINS=http://localhost:4275,http://localhost:4276 HATCH_SITES_HOST=sites.localhost:8787 HATCH_MAIL=log HATCH_MAIL_OUTBOX='$TMP/outbox.jsonl' HATCH_DNS_FILE='$TMP/dns.json' exec npx tsx src/index.ts >'$TMP/server.log' 2>&1"
  bg "cd apps/web && exec npx vite preview --bypass-lock --outDir '$TMP/auth' --port 4275 --strictPort"
  wait_for http://localhost:8787/health || { cat "$TMP/server.log"; exit 1; }
  wait_for http://localhost:4275/ || exit 1
  for s in "${SERVER[@]}"; do
    step "$s"
    OUTBOX="$TMP/outbox.jsonl" DNS_FILE="$TMP/dns.json" run "$s" http://localhost:4275
  done
fi

# The desktop app runs last and alone: its launch times would suffer next to browser suites
for s in ${DESKTOP[@]+"${DESKTOP[@]}"}; do
  step "$s"
  if "$PY" "scripts/$s.py" >"$TMP/$s.log" 2>&1; then grep -E 'passed' "$TMP/$s.log" | tail -1
  else grep -E 'OVER|FAIL|failed|Error' "$TMP/$s.log" | tail -12 | grep . || tail -15 "$TMP/$s.log"; fail=1; fi
done

step "result"
[ $fail = 0 ] && echo "all checks passed" || echo "SOME CHECKS FAILED"
exit $fail
