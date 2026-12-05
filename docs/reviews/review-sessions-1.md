# Agent sessions review 1

Scope: the Agent sessions feature end to end. The readers (Claude Code, Codex, Grok), the encrypted library and scanner, hooks, agent rules, the desktop main process and the Sessions page. Reviewer: a Fable 5.2 subagent, one round, read-only, against `origin/main...HEAD`. "Verified" means the reviewer reproduced it with a scratch script.

## High

**1. The native dialog didn't protect the instruction files as claimed** (verified in part)
`apps/desktop/main/sessions.ts`
- The rules dialog showed only file names, so a compromised window could send any rule text behind an innocent prompt.
- Every confirm defaulted to its action, so Enter pressed while typing said yes. Dialogs attached to the focused window, not the one that asked.
- `cleanSections` didn't strip `<!--` from folder headings, so a heading could close Hatch's markers early.
- Previews sent the whole `settings.json` (which can hold keys) and `CLAUDE.md` to the window.

**2. Hatch's copy could be destroyed silently** (verified)
`packages/sessions/src/node/library.ts`, the keep setting
- Any failure to open the key (locked keychain, denied prompt) was treated as a new keychain and deleted the copy.
- An unreadable index was swallowed, orphaning every session file and losing the forgotten list.
- Shortening "Keep sessions for" deleted older sessions with no confirmation.

**3. Heavy synchronous scanning in the main process every 3 seconds**
`library.ts`, `sources.ts`, main
- Hot scans re-read big growing files, rewrote the whole index on each change, and threw away the corrections cache on every change. Timers ran with no window showing sessions. `skipped` was memory only. Files over 64 MB vanished while a comment said they were read from the end.

## Medium

**4. The hook script wrote raw prompts to a plaintext file** (verified)
`hooks.ts`. Also redaction gaps: `curl -u user:pass`, `mysql -pPass`, short Basic values, `pwd=`, and a secret across the 24,000-character cut.

**5. Writes to settings and instruction files could lose changes** (verified in part)
The change was computed before the dialog and written after it. `writeAtomic` replaced symlinks and widened 0600 files. `ours()` matched any command containing `hatch-hook`. A non-array hook list threw a TypeError reported as invalid JSON.

**6. Dropped scans, and folders read before consent**
`if (this.scanning) return` dropped scans asked for by Include and Skip. Every transcript was read in full to learn its folder.

**7. Windows assumptions**
The hook script needs `sh`. Folder rules joined with `/` only. `tilde()` turned `/home/user2` into `~2`.

**8. Readers took machine text for the person's words**
Claude sidechains, compact summaries, `bash-input`/`bash-stdout` and `task-notification` became prompts (and so corrections). Summaries of other sessions became titles. Codex forks were hidden as subagents. No hook drove the board's "a tool ran" branch, so an answered permission stuck in Needs you.

## Low

**9. "Copy resume command" wasn't shell-safe** (verified)
The folder was double-quoted, so `$(...)` expanded, and the id was unchecked.

**10. Tests, accessibility and copy**
No "You said" / agent labels for screen readers, the hook preview appeared with no focus move, every card repeated the J/K help, two hand-made `h-btn` buttons, the Forget copy was wrong, and `searchText` put files and commands before prompts.

## Checked and clean

The trusted-sender wrapper covers every channel, the preload exposes only named functions, AES-GCM use is right (fresh IV, auth tag, atomic 0600 writes), the hook script's quoting holds against `%`, `$()` and quotes, `withBlock` and `withHooks` keep surrounding content, and the CSS uses tokens only.

## Resolution

All in commit "Sessions: fixes from peer review" unless noted.

1. Fixed. The rules dialog lists the rule text word for word (up to 40 lines). Cancel is the default for every confirm. Dialogs attach to the window that asked. `cleanSections` strips comment markers from folders too. Previews return only Hatch's hooks (`hooksOnly`) or Hatch's block (`ruleBlock`). Main doesn't read the note itself: showing the words in a dialog the window can't answer closes the same hole with less code.
2. Fixed. `loadKey` fails closed: on any open failure the copy is kept, `locked` is set, and sessions are read into memory for that run. The page says so. An unreadable or wrong-version index is rebuilt from `s/*.bin`. Shortening the keep time asks first (browser suite checks it).
3. Partly fixed. Scans queue (one runs, one waits). Big growing files are re-read at most every 30 s on hot scans. Index writes are debounced to 10 s and flushed on quit. The corrections cache survives changes (and now lasts until the next scheduled look). Hot scans run only while a window shows sessions. `skipped` is saved. The 64 MB comment is corrected and documented. Follow-ups: a `utilityProcess` worker, per-file byte offsets, and a per-session index or SQLite.
4. Fixed. The script keeps only the event name, session id, folder and a permission flag, with a checked character set (a test runs the script with `sh`). Redaction covers CLI passwords, Basic after `Authorization:`, `PWD`, and redacts before cutting with room to spare. Over-1 MB events files are renamed and the remainder read, so no append is lost.
5. Fixed. Writes go through `writeIfSame` (re-read after the dialog, refuse if changed), follow `realpath`, and keep the file mode. `OURS` matches only Hatch's own script path. A non-list hook entry gives a clear error.
6. Fixed. Scans queue instead of dropping. Files in folders not included are only peeked (first 256 KB, or Grok's folder name) to learn the folder. The first-run copy now says "It reads no session in a folder until you include it."
7. Fixed for now. Hooks show as unavailable on Windows (`unsupported`), folder rules accept both separators, and `tilde()` checks the path boundary in main and the window.
8. Fixed. The Claude reader skips sidechains (outside subagent files), compact summaries and injected blocks, shows `!cmd` for shell input, and only takes a summary as the title when its leaf is in the file. Codex parents come only from `parent_thread_id`. Claude and Codex hooks now include PostToolUse. Grok remains unverified against real files: follow-up.
9. Fixed. Folders are single-quoted, and the id must match `[\w.-]+`.
10. Fixed: screen reader labels, focus moves to the hook preview, J/K help only on the first card, `Button` everywhere, Forget copy, and prompts first in `searchText`. Tests for the main-process handlers are a follow-up.
