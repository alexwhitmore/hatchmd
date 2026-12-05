# Ablation eval: pre-registered plan

Written and committed before any run, so the rule can't bend to the results.

## Question

Which agent-facing text earns its place in the context window? After the prune in #294 and #296, three sets of text are tested on clean commits that differ only in that text (`variants.py`):

| | Text | Size |
|---|---|---|
| A, full | Root `AGENTS.md`, 33 package and app guides, all 15 skills | ~21 + 20 KB guides, ~370 KB skills |
| B, domain only | A without the 12 general skills that came from elsewhere (keeps `hatch-design-system`, `hatch-peer-review`, `hatch-plugin`) | ~41 KB guides, ~17 KB skills |
| C, minimal | `minimal-AGENTS.md` as the root guide (about 1 KB), no package guides, no skills | ~1 KB |

`docs/` and `CLAUDE.md` stay the same in all three: tests read some docs, and `CLAUDE.md` only points at `AGENTS.md`.

## Tasks

Two real tasks from `bench/agent-eval/tasks`, one per side of the codebase:

- `server-clear-votes`: an owner-only API route (contract, mount, ownership, OpenAPI, tests).
- `stats-csv`: a download button in a settings screen (house controls, saving files, a unit test).

Each has hidden probe tests plus one added stress test (another site's votes and a repeat clear, a full year of CSV rows). `--self-test` scores the reference answers 100 and no change 45 and 33.

## Runs

- Model under test: Claude Haiku (`claude:haiku`), 3 fresh replicates per task and condition, 18 runs.
- Each run: its own worktree and `pnpm install`, a fresh empty HOME and only network and API settings from the environment, so no user skills, memory, CLAUDE.md or hooks leak in. Graders are removed from the worktree.
- Leak audit (`audit.py`): which guides, skills and docs each run opened with a tool, and which skills were only listed.

## Scoring

- Probe score P (0 to 100): `run.py`'s weighted checks (hidden tests including the stress test, typecheck, lint, the task's checks).
- Judge score J (0 to 100): a different model (Claude Fable 5.2) scores the blinded diff on `rubrics.json`. It sees the task text and the diff only: no condition, run name, branch, hash or notes, in shuffled order.
- Run score S = 0.6 P + 0.4 J.
- A condition's score on a task is the median S of its 3 runs. Its overall score is the mean of its two task medians.

## Prune rule

Compare neighbors, larger text set against smaller:

1. A against B. Keep the general skills only if A's overall score beats B's by **5 points or more** and A loses to B on neither task by 5 or more. Otherwise delete them.
2. B against C. Keep the guides B has beyond C (the full root `AGENTS.md`, the package guides, Hatch's 3 skills) only if B beats C by 5 or more on the same terms. Otherwise replace the root guide with the minimal one and delete the package guides.

Exemptions, decided now: text whose area neither task touches is reported as untested, not deleted, since these tasks can't show whether it helps. That's `electron-security` (desktop main process), `hatch-plugin` (plugins), `hatch-peer-review` (merge process) and `systematic-debugging` (bug hunts). It's also the parts of `AGENTS.md` and package guides for areas no task touches, if rule 2 fails: then only the sections for the server, the app's settings screens and shared rules go, and the rest is reported as untested.

Ties and noise: with 3 runs per cell, a difference under 5 points is treated as no difference, which under this rule means the smaller set wins.

## What gets reported

The scorecard (per run P, J, S, cost, tokens, minutes), which guides and skills were never opened, where extra text helped or hurt, and every recurring failure, each turned into a test or lint rather than new prose.

## Correction (before results)

The first version of this file, committed before the runs, counted 14 skills and 11 general ones. There are 15 and 12 (`variants.py` always kept exactly the three `hatch-*` skills, so the runs are unaffected). The rule is unchanged: after the four exemptions, rule 1 decides on the 10 general skills whose areas the tasks touch.
