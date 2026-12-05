# Agent sessions review 3

Scope: the Usage page, findings from peer reviews as checks, unproven claims, the correction ladder, command guards, "already in your instructions", and what fills the context. Reviewer: a Fable 5.2 subagent, one round, read-only, against `origin/main...HEAD`. It found no injection: `validCommand` and single-quote quoting held, and every channel goes through the trusted-sender check.

## High

**1. The guard missed most real forms of a banned command.** `guards.ts`. The script read the command only up to its first double quote, couldn't see JSON-escaped new lines, needed space before `sudo`, ignored subshells, `time`, `FOO=1`, `xargs`, full paths and `sh -c`, wanted the words of `git push --force` side by side, and stopped reading after 64 KB.

## Medium

**2.** A banned word inside single quotes was blocked (`echo 'a; npm b'`).
**3.** The guard hook was never taken out, and an account added later never got it while the list said the guards were on.
**4.** Guard files were written in place (a hook running mid-write could read half a script and block), and guards were saved before settings, so a changed settings file left a guard listed with no hook.
**5.** Instruction-file weight was overstated: every personal file was charged to every tool's calls, and shown next to tool results that were counted once.
**6.** "Said it worked without running anything" over-counted: plans ("to make sure the tests pass") counted, the `n't` branch of the negation never matched, and evidence from an earlier prompt was forgotten.
**7.** The week-over-week comparison moved a resumed session's earlier prompts into this week.
**8.** Waiting time counted agent working time: it started at a step's start and an interrupt didn't end it.
**9.** "Already said" matched the opposite rule ("Use pnpm, not npm" against "Use npm, never pnpm"), and any one repo's CLAUDE.md counted for a correction made across repos.
**10.** Several rounds on one branch made a false "keeps coming back" pattern, single-link grouping chained unrelated findings, and a dismissed pattern came back when its wording shifted.

## Low

Backticked commands a guard can't hold were offered (`rm -rf /`). Folders with a trailing slash never matched. A non-string `why` in `guards.json` broke the script. A Codex count without `last_token_usage` reset calls and peak. A stale entry that couldn't be read again was retried on every scan. The sideways-scrolling tables weren't focusable. The ladder's `why` showed Markdown backticks. Grok's per-turn token counts may inflate peak (format unconfirmed).

## Resolution

All in the commit "Sessions: fixes from peer review 3".

1. Fixed. The guard is now `hatch-guard.js`, run by Hatch's own Node (`ELECTRON_RUN_AS_NODE`) through a small `hatch-guard.sh` that lets everything through when Hatch is gone, so the settings entry stays the same. It parses the hook's JSON and splits the command like a shell: quotes, escapes, `;` `&` `|` `(` `)` and new lines, `$(…)` and backticks (also inside double quotes), `sh|bash|zsh -c`, comments, `VAR=` and wrappers (`sudo`, `doas`, `env`, `time`, `nohup`, `xargs`, `timeout`, `nice`, `command`, `exec`, `then`, `do`…), with their flags. A guard matches on the program's base name, with its other words anywhere in that command. Input up to 4 MB. Tests cover every bypass in the review and the quoted cases that must run. The docs say it guards against habits, not a determined agent.
2. Fixed by the parser: quoted text is an argument, never a command.
3. Fixed. Removing the last guard takes the hook out of every account. The list names accounts without the hook, and "Guard every account" adds it after a system dialog.
4. Fixed. Scripts and `guards.json` are written whole and swapped in, then `chmod`. Settings are written before `guards.json`, so a refused write saves nothing.
5. Fixed. Personal files are matched to the tool and Claude account that reads them, and shown as their own line: about N tokens per call and the share of an average call. They're no longer in "What fills the context".
6. Fixed. `NOT` matches `n't` (and `n’t`), plans and conditions don't count, and evidence lasts until the next file change rather than the next prompt. The label says "with nothing run after the last change". A test tool without a shell command still isn't seen, and the code says so.
7. Fixed. Prompts and waits are bucketed by when they happened.
8. Fixed. Steps record when they finished, the wait starts there, and an interrupt clears it. Reader version 3 reads sessions again for the new field.
9. Fixed. A line that bans different things than the correction isn't a match, and a correction made across repos is only matched by a personal file.
10. Fixed. Patterns need findings from at least two branches, grouping uses the average similarity, and the id comes from the words the group shares most.

Low: `bannedCommand` runs `validCommand` on backticked commands; folders are normalized and must be full paths; `guards.json` entries need a string `why`; Codex keeps calls and peak; an unreadable stale entry isn't retried until it changes; the ladder's text is plain.

Not changed:

- The scroll regions stay unfocusable: the repo's lint bans `tabIndex` on non-interactive elements, and Chromium (which Electron uses) makes scroll containers keyboard-focusable on its own.
- Grok's turn totals are left as they are until checked against real files, which this session can't reach.
