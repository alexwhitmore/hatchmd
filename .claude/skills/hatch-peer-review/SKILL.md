---
name: hatch-peer-review
description: Use when a Hatch plan or branch is complex or risky (vault writes, sync, Markdown round-trip, server auth or input, sharing and publishing, the plugin sandbox, stored formats, migrations, or a large change across packages), before building it and again before merging. Gets an independent review from a different model and closes every finding before the pull request merges.
---

# Peer review before merge

Nobody reads Hatch pull requests by hand, so this review is the quality gate for complex work. You wrote the code or the plan. A different model (Gemini 4 Neon through the Antigravity CLI `agy` by default, Codex, or Grok) reviews it with fresh eyes. You fix what holds up.

## 1. Decide if it needs one

Review when the work touches anything under "Review" in AGENTS.md, Peer review. Skip code review for copy, styles, a single component, tests or docs only, dependency bumps and small fixes. A Neon run is heavy, so don't run it out of habit. For mid-size work, `REVIEW_MODEL=gemini-4-neon-medium` is lighter.

Any user-facing copy (sites, docs, UI strings, posts, tweets) gets a prose review instead.

## Prose review

Run a prose review on any branch that changes user-facing copy, docs, UI strings or site pages. It reviews only changed Markdown, docs, UI strings and site copy with `agy` (`PROSE_MODEL`, default `gemini-4-carbon-high`) and flags AI-sounding phrasing, hype, filler, vague claims, wrong tone, unclear instructions and grammar:

```bash
python3 scripts/peer-review.py --prose diff
# or: KIND=prose python3 scripts/peer-review.py diff
```

For standalone copy that isn't in a branch diff (posts, tweets, site drafts), pipe it to `scripts/ask.py`:

```bash
pbpaste | python3 scripts/ask.py prose -
python3 scripts/ask.py prose draft.md
```

## Where it runs

`agy` must be installed and signed in where the script runs. On Alex's Mac it is installed with `brew install --cask antigravity-cli` and signed in once with his Google AI Pro account, so from a cloud thread run the review on the Mac through Remote Control. A cloud container has no sign-in: there it works only when the environment sets `GEMINI_API_KEY` (pay as you go) and `~/.gemini/antigravity-cli/settings.json` has `"modelProvider": "gemini"`. Never ask for, copy or print a key or sign-in token. If `agy` is missing or its quota is spent, say so and use `REVIEWER=codex` if that is installed, else a Fable subagent review, rather than waiting.

`REVIEWER=grok` uses xAI's Grok Build CLI (`grok`, installed with `curl -fsSL https://x.ai/cli/install.sh | bash` into `~/.grok/bin`, signed in once with `grok login` on a SuperGrok or X Premium+ plan). It runs read-only: only the read tools, no shell, no subagents, no web, the read-only sandbox. Use it as a third opinion on risky work, or when Neon's quota is spent.

## 2. Review the plan (for big or hard-to-reverse work)

Write the plan to a file (your scratchpad is fine), then:

```bash
python3 scripts/peer-review.py plan <plan-file>
```

Fold real findings into the plan before you build. One round is usually enough.

## 3. Review the diff

Commit everything first. The reviewer sees only committed code, in its own copy, so you can keep working while it runs. Run `scripts/check.sh affected` before, so the reviewer spends its time on design and logic, not on what tests already catch.

```bash
python3 scripts/peer-review.py diff
```

Run it in the background. Neon often takes 5 to 15 minutes. It prints every finding with file, line and why, and saves them under `.git/peer-reviews/`.

## 4. Triage every finding

The reviewer can be wrong. Check each finding against the code before acting.

- **Real:** fix it, with a test when it's a bug. Commit.
- **Not real:** note the evidence (file and line, or a test) that shows why.
- **Real but out of scope:** say so, and name it as a follow-up.

If you fixed any high finding in a way that changed the design, run the diff review once more. The script allows two rounds a day for a branch (`REVIEW_EXTRA_ROUND=1` for a third, only when Alex says so). After that, settle disagreements yourself against the code, and ask Alex only if one would change what the feature does.

## 5. Record it

Add a "Peer review" section to the pull request description: the reviewer and round count, then one line per finding with what happened (fixed in which commit, rejected and why, or follow-up). For large or security-sensitive work, also write `docs/reviews/review-<area>-<n>.md` with the findings and a Resolution section, like the existing ones.

Don't merge with a high finding that is neither fixed nor rejected with evidence.
