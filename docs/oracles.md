# Oracles

An oracle is a test that states a law about some code ("every table written
as CSV reads back as the same table") and checks it over hundreds of
generated inputs against a model that shares no code with Hatch: a
reference parser, a simpler implementation, or the input itself. Hatch uses
[TanStack Oracles](https://github.com/TanStack/oracles) for this, on top of
fast-check.

Each oracle is a `*.oracle.test.ts` file next to the code. It runs with the
unit tests. Its gap check makes small changes to a copy of the code and
counts the changes no law notices. `scripts/oracles.json` records the most
gaps each file may have, and `node scripts/oracle-gaps.mjs` fails when a
change makes that number go up. `scripts/check.sh` runs it for the files a
branch changed. A new oracle must be listed there
(`scripts/lint/oracles.test.ts` fails otherwise).

```sh
node scripts/oracle-gaps.mjs              # oracles whose code changed since origin/main
node scripts/oracle-gaps.mjs inline       # one oracle
node scripts/oracle-gaps.mjs --all --update   # every oracle, and record lower counts
```

Before writing or changing an oracle, read
`node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`.

## What has one

| Area | Oracle | Model | Found |
|---|---|---|---|
| Note properties | `packages/markdown/src/frontmatter.oracle.test.ts` | the `yaml` package (YAML 1.2) | 9 bugs, fixed |
| Bold, italic, links and code in text | `packages/markdown/src/inline.oracle.test.ts` | `markdown-it` (CommonMark) and Hatch's own reader | 8 bugs, fixed |
| Links when a note or folder moves | `packages/vault/src/moves.oracle.test.ts` | where each link should point | 2 bugs, fixed |
| The move log | `packages/vault/src/moveLog.oracle.test.ts` | the moves replayed one by one | 1 bug, fixed |
| Merging two edits of a note | `packages/text/src/merge.oracle.test.ts` | the edits themselves | none |
| Raw HTML in notes | `packages/text/src/sanitize.oracle.test.ts` | `parse5` (the WHATWG HTML parser) | nothing unsafe; 3 reading bugs, fixed |
| CSV files and grid edits | `packages/import/src/csv.oracle.test.ts` | the table itself and `parseCsv` | none (a doc claim corrected) |

## Next, by risk

1. Sync between devices (`packages/sync`, `apps/server`): `apps/server/src/sync.model.test.ts` is a model check (fast-check) that found 2 lost saves. Moving it to an oracle would give it a gap check.
2. Team vault roles and folder rules (`apps/server`): who may read or write what, against a table of roles.
3. Live editing (`packages/live`): every device ends on the same text.
4. Search (`packages/search`): word forms and snippets against a plain scan.
5. Bases filters and formulas (`packages/bases`): against a small evaluator.
6. Hotkeys: reading and writing a shortcut gives the same keys on every platform.
7. Design tokens: W3C import and export round trip.
