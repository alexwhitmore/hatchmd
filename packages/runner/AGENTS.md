# @hatch/runner

The `hatch-runner` CLI. It reads a vault's routines, runs the approved ones when they're due, and writes `.hatch/routines/status.json`. The routine format and engine are `@hatch/routines`. The plan is `docs/plans/routines.md` and the user guide `docs/routines.md`.

## What's here

- `runner.ts`: `createRunner(deps)` with `list`, `tick`, `approve` and the keyed `fetch`. Clock, network, state and keys come in through `RunnerDeps`, so tests use fakes.
- `config.ts`: reads and checks `runner.json` (vault, data, keys bound to hosts).
- `state.ts`: approvals by hash, last runs, seen items, in the runner's data folder (0600), never in the vault.
- `keys.ts`: reads a key from its environment variable or file, fresh each time.
- `cli.ts`: run (every minute), once, list, approve.

## Rules

- Never run a routine whose file hash isn't approved in the runner's own state. Approval never comes from the vault.
- A key goes only to the hosts `runner.json` lists for it, and a keyed request never follows a redirect (`getPublic` in `@hatch/net`).
- Write status only when it changes, so a quiet run wakes no synced device.

## Check it

`npx vitest run packages/runner packages/routines`
