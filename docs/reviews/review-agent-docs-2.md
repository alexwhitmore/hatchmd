# Review: agent-facing text, 2

The same audit as [round 1](review-agent-docs-1.md), run again a few days later, with a before and after eval that measured tokens and time as well as quality. December 2026. Plan and rules: `bench/agent-eval/ablation/PREREG-2.md`, committed before any run.

## What changed since round 1

The root `AGENTS.md` had grown from 15 KB back to 16.7 KB. About 12 KB of it was the "Find it fast" table: the files and browser suites for each area.

## Claims, by class

| Text | Class | What happened |
|---|---|---|
| "No DOM" in the canvas, markdown, openapi, team-model and highlight guides | Mechanically enforceable | Now `hatch/no-dom` in `scripts/lint/boundaries.mjs` for those packages plus bases, text and yaml. Nothing in them broke it. The lines are gone |
| The `activeHeading` rules listed in `packages/toc/AGENTS.md` | Restates tests | Replaced with a pointer to `toc.test.ts`, which checks each rule |
| "Read the root `AGENTS.md` first" in `apps/registry` | Restates how guides work | Deleted, as round 1 did in the other 33 guides |
| The "Find it fast" table in the root guide | Judgment (where to look) | Tested: moved to a checked `docs/code-map.md` with a two-line pointer in the root (condition `after`). It lost, see below, and stays in the root |

## Eval

Claude Haiku, isolated HOME and its own worktree per run, on three tasks: `server-clear-votes` (an owner-only API route), `stats-csv` (a download button in Settings) and `find-by-description` (find three parts of the app from loose words). 5 runs per task for `before` (main) and `after` (root guide 4.7 KB), 3 for `minimal` (the 1 KB root guide, no package guides, no skills). Fable 5.2 judged the blinded diffs of the two code tasks. Medians:

| | Score | Tokens | Minutes | Turns |
|---|---|---|---|---|
| **server-clear-votes** before | 91.2 | 4.80 M | 4.5 | 63 |
| after | 82.6 | 4.04 M | 3.9 | 56 |
| minimal | 79.4 | 3.45 M | 3.1 | 53 |
| **stats-csv** before | 92.0 | 0.87 M | 1.4 | 28 |
| after | 92.8 | 1.03 M | 1.3 | 30 |
| minimal | 92.8 | 1.28 M | 1.4 | 35 |
| **find-by-description** before | 100 | 224 k | 0.3 | 10 |
| after | 100 | 298 k | 0.4 | 13 |
| minimal | 90 | 497 k | 0.6 | 19 |

Tokens are everything Claude Code reports: input, cache writes, cache reads and output. Cost for all runs: before $1.08, after $0.98, minimal $0.63 (minimal had 3 runs a task, not 5).

A grader bug: `find-by-description`'s checks read `$EVAL_OUT/answer.txt`, and `--out` was relative, so from inside the worktree the file was never found and every run scored 30. The saved answers were checked by hand with the same patterns: before 7 of 7 in all 5 runs, after 7, 6, 7, 7, 7, minimal 6, 7, 5. The table uses those. `run.py` now makes the folder absolute.

## Result under the rules

1. Ship rule: `after` loses to `before` on `server-clear-votes` by 8.6 points (probe 100, 100, 100, 100, 64 against 82, 91, 55, 100, 100: three `after` runs forgot `pnpm api:openapi`). So the table goes back in the root, and only the lint and the trims merge.
2. Prune rule: `after` beats `minimal` by 4.4 overall, under the 5-point bar. The rule was written for a root that had lost its table. With the table back, the comparison that applies is `before` against `minimal`: +7.0 overall, no task lost by 5 or more, so the root keeps its text.
3. Claims: tokens fell on one task and rose on two, for both smaller sets. No saving is claimed.

What the numbers say: a smaller guide isn't cheaper by itself. Without the table the agent searches for what the guide used to tell it, and the search costs more tokens than the text it saved: 2.2 times the tokens to find three parts of the app with the 1 KB guide. Round 1 was different: the text it tested was general skills nobody opened and sections that restated lint and tests, and there the 1 KB guide matched the full set (93.0 against 92.4) at 70% less cost. This round, the text left was the kind that earns its place.

## Still open

- The `server-clear-votes` and `stats-csv` reference answers fail `--self-test` on main: `packages/api/src/routes.ts` reached its 800-line cap (so every new route trips `hatch/file-size`, and the judge marked down agents who split it), `openapi.json` moved, and the stats reference isn't formatted. The same for every condition, but they need refreshing.
- Five runs a cell still leave `server-clear-votes` noisy (one `before` run at 64). A sixth task area would test the guides no task touches.
