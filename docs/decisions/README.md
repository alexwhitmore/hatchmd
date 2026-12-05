# Decisions

Choices about how Hatch is built, why they were made, and what was turned down. Read the matching one before proposing to undo a choice: each says what would make it worth revisiting.

Each record is short: what was decided, the options that were considered, and what follows from it. Add one when a choice is hard to reverse or keeps coming up. Number them in order and don't renumber.

| | Decision |
|---|---|
| [0001](0001-sqlite-not-postgres.md) | The server keeps everything in SQLite, backed up by Litestream, not Postgres |
| [0002](0002-electron-not-tauri.md) | The desktop app stays on Electron, not Tauri or another WebKit shell |
| [0003](0003-shadcn-cli-not-our-own.md) | The component registry uses the shadcn CLI; Hatch ships no installer of its own |
| [0004](0004-no-effect-rewrite.md) | No rewrite on Effect; Hatch takes its ideas one at a time |
