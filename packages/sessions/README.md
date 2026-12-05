# @hatchmd/sessions

Reads the sessions coding agents leave on disk (Claude Code, Codex, Grok Build) into one shape, and works out the board, collisions, hand-offs and repeated corrections from them. No UI.

```sh
npm install @hatchmd/sessions
```

## Entry points

- `@hatchmd/sessions`: `CHECK_MAX`, `COLUMNS`, `CURSOR_RULES`, `GO_AHEAD`, `HOOK_FILES`, `LEARNED_RULE`, `LONG`, `MAX_TURN`, `NOTE_MAX`, `NOTES_FOLDER`, and 123 more
- `@hatchmd/sessions/node`: `SessionLibrary`, `claudeDirs`, `listSources`, `peekCwd`, `placeOf`, `readSource`, `resumeCommand`, `roots`, `sessionPlace`

Guide: [docs/sessions.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/sessions.md)

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
