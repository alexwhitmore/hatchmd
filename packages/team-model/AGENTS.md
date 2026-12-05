# @hatch/team-model

Projects, tasks, docs and chat kept as plain notes, and `Team`, which reads them from the vault's index and writes them through `Vault.write`. The Team app and `@hatch/react` both use it, and anything else can (a server, a script).

## Rules

- No React and no DOM.
- The formats are written down in `Team.md` (`seed.ts`), which is what agents read. Change both together.
- Writes to one note run one at a time and read the note fresh just before writing (`serial`). Properties change in place with `setProps`, so fields Team doesn't know survive.
- Reads that screens call on every draw are cached until a note they depend on changes (`index()`, `parsedDays`). Keep it that way: the hooks rely on getting the same array back while nothing changed.

## Check it

- Unit tests: `npx vitest run packages/team-model apps/team`
