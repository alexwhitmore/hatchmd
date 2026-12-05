# @hatch/desktop

Hatch for macOS, Windows and Linux

## Rules

- Read the `electron-security` skill before touching `main/`, the preload or any IPC channel.
- Context isolation and the sandbox stay on.
- Keep launch light: code the window doesn't need to open loads when it's first used (the updater, the agent protocol library) with `await import()`. A new static import in `main/` runs on every launch; `desktop-budget` times it.

## Check it

- Size, launch time and memory: `scripts/check.sh desktop-budget` (see `docs/desktop-size.md`). Anything new that ships in the app or runs at launch shows up there.
