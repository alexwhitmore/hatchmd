---
name: hatch-delegate
description: Use when a Hatch job is read-only, cheap to get wrong and easy to check (summarise a long log or file, find where something is used, draft copy variants, a first look at a question), to hand it to Grok or Gemini with scripts/ask.py instead of spending your own usage on it.
---

# Hand cheap jobs to Grok or Gemini

You stay the one who decides and edits. `scripts/ask.py` gives a small read-only job to a cheaper model in this repo and prints its answer, so your own context and usage go to the hard part.

```bash
python3 scripts/ask.py grok "Which files call buildSite, and with what options?"
python3 scripts/ask.py gemini "Summarise what fails and why, in five lines" /tmp/e2e.log
pnpm -s test 2>&1 | python3 scripts/ask.py grok "Which tests failed, and the first error of each?" -
python3 scripts/ask.py prose docs/quickstart.md
pbpaste | python3 scripts/ask.py prose "Check this post for tone and clarity" -
```

## Which one

| Job | Helper |
|---|---|
| Quick lookups in the code, test output, short drafts, anything you want back in seconds | `grok` (grok-4.7-build-fast) |
| Long files or logs, a whole folder, a second opinion on a plan | `gemini` (gemini-4-neon-low) |
| Checking copy, docs, UI strings, posts or tweets for AI phrasing, hype, filler, tone or clarity | `prose` (gemini-4-carbon-high) |
| Something on the web: release notes, docs, prices | yourself for now: `grok --web` in grok 1.0.106 stops or cancels before it answers (it exits 4, never a wrong answer) |
| Edits, decisions, security, anything you will ship without reading | nobody: do it yourself |

`ASK_MODEL` picks a stronger model for one run (`grok-4.7`, `gemini-4-neon-medium`). `PROSE_MODEL` overrides the model for `prose` (`gemini-4-carbon-medium`).

## Rules

- Check what comes back. A helper can be wrong or shallow. Confirm any path, line or claim before you act on it, and never paste an answer into code or a reply unread.
- Never send secrets, keys or anything from outside this repo, and never run it in a work repo.
- Helpers can read files but not run git or commands. Pipe in what they need (`git log ... | ask.py grok "..." -`).
- Files and stdin are capped at 400 KB. For more, name the paths in the job and let the helper read them.
- Exit 4 means the tool is missing, signed out or out of quota: do the job yourself, don't wait. Exit 5 means the helper changed the repo: look at `git status` before going on.
- `python3 scripts/ask.py --log` shows how much went out in the last 30 days.

## Where it runs

Both CLIs are signed in on Alex's Mac (`grok` with his X plan, `agy` with Google AI Pro), so from a cloud thread run it on the Mac through Remote Control, or do the job yourself. Code review is a separate script: see the `hatch-peer-review` skill.
