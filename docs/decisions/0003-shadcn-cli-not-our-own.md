# 0003: The registry installs with the shadcn CLI

Hatch's board, chat, search, editor and grid are published as shadcn registry items under the `@hatchmd` namespace, and people install them with `npx shadcn@<version> add @hatchmd/<item>`. Hatch has no installer of its own. See [shadcn.md](../shadcn.md).

## Considered

- **Our own `hatch add`** reading the same JSON: full control over what gets installed, but a program and a release process to own, for a job the shadcn CLI already does.
- **The shadcn CLI**: a tool people and their agents already know, with `--dry-run`, `--diff` and `--view` for free, and listed registries show up in shadcn's own directory and MCP server.

## Consequences

- A bare name (`shadcn add board`) installs from shadcn's own registry, not Hatch's. Every documented command names `@hatchmd/`, and the registry's unit test fails if one doesn't.
- The docs pin the CLI version that `apps/registry` builds with, so a shadcn release can't change what people get until the pin moves. The unit test checks the docs against it.
- Items depend on the published `@hatchmd` packages. `scripts/registry-install.ts` installs them into a new app with the pinned CLI and type-checks the result, so a drift between the items and npm shows up before users hit it.
- Worth revisiting if the shadcn CLI starts rewriting files in ways that break items, or stops supporting namespaced registries.
