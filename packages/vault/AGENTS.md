# @hatch/vault

Vault access and indexing: notes, links, backlinks, search, attachments. Obsidian-compatible.

## Rules

- Reads and indexes files. Only `.md` files are notes.
- `Vault.write` is the one way to write. Never rewrite a file the person didn't change, never save over one you couldn't parse.
- Obsidian-compatible: keep `.obsidian/` and unknown fields.

## Check it

- The move log has an oracle (`src/moveLog.oracle.test.ts`, TanStack Oracles, on trial). Before changing `followMoves`, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`, and after it run the gap check: `pnpm exec oracle-gaps --package packages/vault --source src/moveLog.ts --config vitest.oracle.config.ts --seed 20261203`
