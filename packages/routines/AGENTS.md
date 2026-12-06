# @hatch/routines

Routines are YAML files in `.hatch/routines/` that fetch, pick, query and write on a schedule with no model in the loop. Plan and the reasons behind each rule: `docs/plans/routines.md`.

## What's here

- `format.ts`: `checkRoutine(id, source)` reads a file the way the runner will and returns `{ routine, problems }`, every problem in plain words. `parseSchedule` reads "every day at 07:30" and friends.
- `engine.ts`: `runRoutine(routine, ports)`. Every outside effect goes through `RoutinePorts` (vault, clock, fetch, state). Items count as seen only after a whole run succeeds.
- `template.ts`: `fill` puts values in as escaped text on one line. A value inside a link's address must be http(s) or the line is skipped.
- `time.ts`: `isDue` and `localDate`, in the routine's time zone.
- `guide.ts`: `ROUTINES_GUIDE`, what agents read (MCP `routines`).

## Rules

- No code from the vault runs, ever. A new kind of step is added here, with a check and tests.
- Keys never go in routine files. `checkRoutine` refuses key-shaped values, bearer headers and passwords in addresses. A step names a key, and the runner binds it to hosts.
- Never read or write hidden paths or notes kept from agents.
- Change the guide when the format changes, and the MCP tests that read it.

## Check it

`npx vitest run packages/routines packages/mcp`
