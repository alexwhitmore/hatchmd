# Agent sessions review 4

Scope: recall at prompt time (the UserPromptSubmit hook, the decisions file, the desktop handlers, the Usage numbers). Reviewer: a Fable 5.2 subagent, one round, read-only, against the recall commit. It found the output shape, exit codes, the stdin cap, cost at 2,000 entries, file modes, atomic writes and the Windows guard fine.

## Findings

- **High 1.** Pasted text and editor selections became "you said this". Fixed: only prompts of 3 lines or fewer, under 1,200 characters, without code fences count, and only their first sentences; quoted lines and lines with backticks are skipped; `<ide_selection>`, `<ide_opened_file>` and `<ide_diagnostics>` are stripped (also in the Claude reader). The line now reads "from your prompt in the session …".
- **Medium 1.** A parent folder's decisions reached nested repos. Fixed: the hook finds the nearest folder with `.git` from the prompt's folder and needs it to equal the decision's repo.
- **Medium 2.** The default Claude account saw every account's decisions. Fixed: with `CLAUDE_CONFIG_DIR` unset the account is `~/.claude`.
- **Medium 3.** The plaintext file outlived forgets and deletes, and the log kept snippets. Fixed: the dialog says the file is unencrypted and why, forget and delete rewrite it at once, the hook ignores decisions over 90 days old, the log keeps a hash, and off empties both.
- **Medium 4.** A refresh could refill the file after turning off. Fixed: writes go through one queue with a generation counter and re-check the hook before writing; off empties the files before taking the hook out.
- **Medium 5.** "Off" showed while some accounts still had the hook. Fixed: on when any account has it, with "Add to every account" when some don't, and refreshes keep going.
- **Medium 6.** The score threshold didn't scale (one decision never fired). Fixed: a match needs two shared words covering at least a third of the decision; BM25 only orders.
- **Medium 7.** "Used" measured topic and reply length. Fixed: most of the decision's words must appear in the replies before the person's next prompt, looked up by hash in the decisions file.
- **Low.** Empty snippet counted as used (gone with hashes). The recall-ask pattern no longer matches "we decided" or "remember that". The unused folders setting is gone. Scripts are refreshed whenever Usage reads the state. The timer only runs when the decisions file has something, so it no longer starts the library on its own. The header counts toward the cap. Titles lose quotes and new lines. Stats are cached for 5 minutes and read up to 1,000 summaries. Turning on with no Claude settings says so.

Not changed: worktrees of one repo keep separate decision lists (keyed by worktree root, as corrections are). Sharing them would need the hook to resolve `git rev-parse --git-common-dir`, which costs a process per prompt.
