# Review: replay tests (sessions 5)

Reviewer: Fable 5.2, one round, on the replay commit. It ran the installed Claude Code CLI with the commit's exact flags against a local fake API, so the flag findings were observed, not guessed.

## What held

- The start message lists only Bash, Glob, Grep and Read, and no MCP servers.
- Your own settings hooks and personal CLAUDE.md aren't loaded. Neither is a parent folder's `.claude/settings.json`.
- The copy's CLAUDE.md is loaded under `--setting-sources project`. An `@/outside/file` import inside it isn't.
- Read outside the copy is denied.
- A blocked Bash result carries the mark, and the command doesn't run.
- The IPC sender is checked in `main.ts`.

## Findings and resolution

1. **Medium. An `@path` in a replayed prompt is read from the real computer.** Claude Code attaches the file itself, outside its permissions. Fixed: prompts with an `@` mention aren't replayed. There's a test.
2. **Medium. The "second stop" wasn't real.** With the hook broken, read-only commands ran. Fixed: the settings also set Bash to `ask`, and no one answers. The reviewer saw `ls` denied that way with a broken hook.
3. **Medium. Counting leaned toward "didn't try".**
   - The hook told the agent to stop, so a command it would have run second wasn't counted. Fixed: it's told to carry on.
   - A run that hit the cap or errored counted as clean. Fixed: such runs count as not finished, are shown apart and aren't scored.
4. **Medium. One-at-a-time was racy.** Fixed: a flag is set before the first await.
5. **Medium. One failure threw away the replay and what it cost.** Fixed:
   - A failed case or run is counted and the rest go on. Only an unsafe run (unmarked command, extra tools) stops the replay, and its message says what was spent.
   - Commits are looked up before the dialog.
   - Quitting kills the running Claude Code.
   - The work folder is emptied before each replay.
6. **Medium-low. Fidelity.** Fixed:
   - Only `.claude/settings*.json` are taken out of the copy, so its `.claude/CLAUDE.md` stays.
   - The rule tested is the wording on the card.

   Documented: no personal CLAUDE.md, and `apiKeyHelper` in user settings isn't used.
7. **Low. Hostile environment.** Fixed:
   - Copies live in a private `replay-work` folder in Hatch's data folder, not a shared `/tmp`, where another user's `/tmp/CLAUDE.md` would be loaded.
   - git's exit code counts, so a cut-off archive is caught.
   - Copying has a timeout.

   Open: a filter the person set in their own git config can still run during `git archive` (LFS is skipped). A repo can't set this, only its owner.
8. **Low. Misc.** Fixed:
   - Matching runs without blocking the main process, and a matcher failure counts as tried.
   - The dialog uses the real cap and says the cap is approximate.
   - Progress no longer shows "run 9 of 8".
   - A stale error shows next to the older result instead of hiding it.
   - Not offered on Windows.
   - The docs say what isn't loaded.
