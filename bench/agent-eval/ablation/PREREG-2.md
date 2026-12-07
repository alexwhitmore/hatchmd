# Ablation eval, round 2: pre-registered plan

Written and committed before any run, so the rules can't bend to the results. Round 1 is `PREREG.md` and `docs/reviews/review-agent-docs-1.md`.

## Question

Since round 1 the root `AGENTS.md` grew back to 16.7 KB, most of it the "Find it fast" table of files and suites per area. This round moves that table to `docs/code-map.md` (checked by `docs/stale-ref` like the guides), leaves a two-line pointer in the root, turns the "no DOM" rule five package guides stated into a lint (`hatch/no-dom`), and trims prose that restated tests. Does the smaller text cost quality, and what does it save in tokens and time?

| Condition | Text | Root guide |
|---|---|---|
| `before` | `main` as it is (commit b9fd29f) | 16.7 KB |
| `after` | This branch: the changes above, nothing else | 4.7 KB |
| `minimal` | `before` with variant C: the 1 KB root guide, no package guides, no skills | 1 KB |

`before` and `after` differ only in agent-facing text, one lint rule and docs. `bench/agent-eval` is taken out of every worktree, so the eval's own changes here reach no agent.

## Tasks

- `server-clear-votes`: an owner-only API route.
- `stats-csv`: a download button in a settings screen.
- `find-by-description`: find three parts of the app from loose words, change nothing. This one tests the map the root used to carry. Its checks now read the agent's final answer (`answer.txt`), not its whole log, so a path that only appeared in a file it read no longer counts.

## Runs

- Claude Haiku (`claude:haiku`) through `run.py`, isolated HOME, its own worktree and `pnpm install` per run, as in round 1.
- 5 replicates per task for `before` and `after`, 3 for `minimal`: 39 runs.
- `before` and `after` run at the same time (two processes), so both see the same API load. `minimal` runs after.
- Leak audit with `audit.py`. Blinded judging of the two code tasks with `judge.py` (Claude Fable 5.2), as in round 1. `find-by-description` has no diff, so its score is its probe score.

## Scoring

- Run score: 0.6 probe + 0.4 judge for the code tasks, the probe alone for `find-by-description`.
- A condition's score on a task is the median of its runs.
- Efficiency, per task and condition: median total tokens (input, cache writes, cache reads and output, as Claude Code reports them), median minutes the agent ran, median turns and median cost. Reported with every run's value, whichever way they go.

## Rules

1. Ship rule. `after` merges if it loses to `before` by less than 5 points on every task. If it loses by 5 or more on any task, the root map goes back and only the lint and the trims merge.
2. Prune rule, as in round 1. `after`'s extra text over `minimal` stays only if `after` beats `minimal` by 5 or more overall and loses on no task by 5 or more. If it fails, the text these tasks exercise goes: the "Find it fast" pointer and the `apps/server` line of "Where things live". Everything else in the root and package guides is for areas no task touches and is reported as untested, not deleted.
3. Claims. A saving in tokens or time is reported as a saving only where the `after` median is lower on every task. Anything else is reported as mixed, with the numbers.
