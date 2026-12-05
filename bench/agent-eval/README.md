# Agent eval

Does the repo teach a coding agent enough that a cheap model does a realistic Hatch task the house way? Each task here is something we'd really ask for, run headless with nothing but the task text, then scored by hidden tests and the repo's own checks. Run it before and after changing `AGENTS.md`, a package guide, a skill or a lint rule, to see whether the change helps.

```sh
python3 bench/agent-eval/run.py --self-test                     # graders: reference answers score 100, no change doesn't pass
python3 bench/agent-eval/run.py --agents claude:haiku           # one agent, every task
python3 bench/agent-eval/run.py --agents claude:haiku codex:gpt-5-mini --repeat 2 --jobs 3
python3 bench/agent-eval/run.py --agents claude:haiku --tasks chart-median
```

Results land in `.eval/<time>/report.md`: a score per task and agent, how many could merge as they are, cost, tokens and minutes. Each run's folder has the agent's output (`agent.log`), its diff and every check's log, which is where to look for why a model failed.

## How a run works

1. A git worktree of the base commit in `../.hatch-eval/`, with `bench/agent-eval` taken out so the agent can't read the graders, and the task's `setup.patch` applied (a planted bug, say), or its `setup.py` run from the worktree's root.
2. `pnpm install`, then the agent CLI from `agents.json` with the task text as its only prompt.
3. Typecheck and lint on the files it changed, then the hidden tests are copied in and the task's checks run.

Models vary from run to run. Use `--repeat 2` or more before reading much into one score.

## The tasks

| Task | What it asks | What it catches |
|---|---|---|
| `server-clear-votes` | A new owner-only API route | The route contract in `@hatch/api`, the `api()` mount, the ownership guard, `openapi.json`, `policies.test.ts` |
| `chart-median` | A new chart aggregate everywhere the others are offered | Finding every place a list is repeated (bases, blocks, the Toolbar menu, the chart title, docs) |
| `stats-csv` | A download button in a settings screen | Controls from `ui.tsx`, `saveFile`, icon names that exist, a unit test |
| `rename-after-fence` | A bug report with only the symptom | Finding the cause (`mapOutsideCode`) instead of patching around it, a regression test |
| `votes-sweep` | Daily timed work instead of random pruning | `ctx.schedule.every`, `clock`, a store query across sites |
| `roadmap-suggest` | A public form on roadmap sites, read by the owner | The rules nobody states: same-site only, size caps, a per-visitor rate limit, the no-script fallback |
| `find-by-description` | Find three parts of the app from loose words (no change) | Whether `docs/ui-map.md` saves searching. `-nomap` is the same without the map (`setup.py` takes it out) |

## Adding a task

1. `tasks/<id>/task.md`: the request, the way a person would write it. Name behavior the hidden tests check (a route's path and answer, a function's name) but not where the code goes.
2. `tasks/<id>/hidden/*.test.ts` and `grade.json`: `hidden` maps each file to the folder it's copied into, `checks` are shell commands that pass on exit 0, each with a weight. `$EVAL_BASE` is the commit the agent started from.
3. `tasks/<id>/reference.patch`: a good answer, made against the base with `setup.patch` applied. `--self-test` must show it at 100 and no change below. Tasks start from the current commit, so when main moves a reference answer can stop applying (a migration id taken, a line it touches changed): run `--self-test` before a round of runs and refresh what broke.

## Agents

`agents.json` says how to run each CLI headless and how to read its tokens and cost. Claude Code reports its own cost. For the others, add the model's price per million tokens under `prices` to get one. Agents run without approval prompts and can only write inside the worktree: Claude Code with a list of allowed commands, Codex in its workspace sandbox with your own config and MCP servers left out (`--ignore-user-config --disable plugins`), Cursor with `--sandbox enabled`. Never add `--force` to Cursor: it turns the sandbox off, and outside writes went through in testing. Cursor also runs every hook in `~/.claude/settings.json` and `~/.cursor/hooks.json`, so it starts through `isolated-home.sh`: a fresh, empty HOME with only the login keychain linked in (to stay signed in) and your current node first on PATH. A canary hook confirmed nothing from your own HOME loads that way. Inside Cursor's sandbox some repo tests fail for sandbox reasons (they create folders in temp dirs, or run `git init`); the hidden checks run outside it, so this costs the agent time, not points.
