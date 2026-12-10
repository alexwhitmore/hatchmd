# @hatch/vault

Vault access and indexing: notes, links, backlinks, search, attachments. Obsidian-compatible.

## Rules

- Reads and indexes files. Only `.md` files are notes.
- `Vault.write` is the one way to write. Never rewrite a file the person didn't change, never save over one you couldn't parse.
- Obsidian-compatible: keep `.obsidian/` and unknown fields.

## Check it

- The move log (`src/moveLog.oracle.test.ts`) and link fixes on a move (`src/moves.oracle.test.ts`) have oracles (TanStack Oracles, see docs/oracles.md). Before changing them, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`, and after it run the gap check: `node scripts/oracle-gaps.mjs moveLog` (or `moves`)
