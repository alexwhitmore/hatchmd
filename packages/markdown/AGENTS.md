# @hatch/markdown

Markdown parser and serializer with lossless round-trip for unchanged blocks.

## Rules

- The promise: a block nobody changed is written back byte for byte. `markdown.test.ts` checks fixtures, `fuzz.test.ts` checks random notes (`HATCH_FUZZ_RUNS=20000` for a long run).
- Obsidian must still read anything written here.
- Note properties (`src/frontmatter.ts`) have an oracle, `src/frontmatter.oracle.test.ts` (TanStack Oracles), that checks reading against the `yaml` package as a YAML 1.2 reference. Before changing frontmatter code, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`; after it, run the gap check: `pnpm exec oracle-gaps --package packages/markdown --source src/frontmatter.ts --config vitest.oracle.config.ts --seed 20261210`
