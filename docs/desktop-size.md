# Desktop app size and speed

The desktop app should stay small, open fast and hold little memory, without
losing anything it does. `scripts/desktop-budget.py` measures it and fails when
something grows; `scripts/check.sh desktop-budget` runs it on its own.

## What it measures

| Number | What it is |
| --- | --- |
| app on disk | The whole unpacked app: the Electron runtime (most of it) plus Hatch's files |
| Hatch's own files | `app.asar` and `app.asar.unpacked`: the window (`dist/`), the main process and the MCP server (`out/`) |
| main process JS | `out/main.cjs`. Every launch reads and runs it before the window can open |
| MCP server JS | `out/mcp.cjs`, which agents run with plain Node |
| window startup JS | What the window loads before it can draw, gzipped. The web app's `perf-budget` holds the same code |
| first launch: window shown | A fresh profile: no caches yet, like the first open after installing |
| launch: main process JS ran | From the first line of Hatch's main code to the end of its imports |
| launch: app ready | Electron ready, so the window can be made |
| launch: window shown | The window shows once the vault has painted (`hatch:shown`) |
| memory once settled | Every Hatch process together, 3 seconds after the window shows |

Launch numbers are the median of four launches after the first, with a 300-note vault.

## Running it

```sh
python3 scripts/desktop-budget.py             # build, measure, fail on any budget it's over
python3 scripts/desktop-budget.py --no-build  # measure the app already in apps/desktop/release
python3 scripts/desktop-budget.py --record    # also add the run to scripts/desktop-history.jsonl
python3 scripts/desktop-budget.py --history   # every recorded run, oldest first
```

The app runs with `HATCH_PERF=<folder>`: a throwaway profile in that folder, no
update check, and a `[perf]` line with timings and memory before it quits. Your
own Hatch profile and vault are never touched. On Linux without a screen it runs
under `xvfb-run`, where software drawing makes memory and times higher than on a
desktop.

## Keeping it small

- Record a run (`--record`) in the commit that changes a number, so the history shows what each change did.
- Lower a budget when something gets smaller or faster. Raise one only with a reason in the commit.
- Code the window doesn't need to open loads after it shows.
- Nothing from `node_modules` ships: esbuild bundles the main process and Vite bundles the window.
