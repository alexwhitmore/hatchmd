#!/bin/sh
# Runs an agent CLI under a fresh, empty HOME, so it loads none of your own
# hooks or settings (Cursor reads ~/.claude/settings.json and ~/.cursor/hooks.json,
# and would run every hook registered there). What it keeps:
#   - the login keychain, linked in (macOS), so the CLI stays signed in
#   - CURSOR_CONFIG_DIR pointing at your ~/.cursor for its config, without hooks.json
#     being read from HOME
#   - the node and pnpm this script was started with, first on PATH, since the
#     agent's shell won't load your shell profile
# Usage: isolated-home.sh <cli> [args...]
set -eu
real_home=$HOME
th=$(mktemp -d "${TMPDIR:-/tmp}/agent-home-XXXXXX")
cleanup() {
  # Unlink the keychain first so removing the folder never touches it
  [ -L "$th/Library/Keychains" ] && rm "$th/Library/Keychains"
  rm -rf "$th"
}
trap cleanup EXIT
# A timeout sends TERM to the whole group: exit so the EXIT trap cleans up
trap 'exit 130' INT
trap 'exit 143' TERM
if [ -d "$real_home/Library/Keychains" ]; then
  mkdir -p "$th/Library"
  ln -s "$real_home/Library/Keychains" "$th/Library/Keychains"
fi
node_dir=$(dirname "$(command -v node)")
for f in .zprofile .zshrc .bash_profile .bashrc; do
  printf 'export PATH="%s:$PATH"\n' "$node_dir" > "$th/$f"
done
# pnpm comes through corepack, which would download it again into an empty HOME
[ -d "$real_home/.cache/node/corepack" ] && export COREPACK_HOME="${COREPACK_HOME:-$real_home/.cache/node/corepack}"
export CURSOR_CONFIG_DIR="${CURSOR_CONFIG_DIR:-$real_home/.cursor}"
HOME=$th "$@"
