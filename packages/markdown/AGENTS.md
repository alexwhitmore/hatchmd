# @hatch/markdown

Markdown parser and serializer with lossless round-trip for unchanged blocks.

## Rules

- The promise: a block nobody changed is written back byte for byte. `markdown.test.ts` checks fixtures, `fuzz.test.ts` checks random notes (`HATCH_FUZZ_RUNS=20000` for a long run).
- Obsidian must still read anything written here.
- Note properties (`src/frontmatter.ts`) have an oracle, `src/frontmatter.oracle.test.ts` (TanStack Oracles), that checks reading against the `yaml` package as a YAML 1.2 reference. Inline text (`src/inline.ts` reads, `src/inlineWrite.ts` writes) has one too, `src/inline.oracle.test.ts`, checked against `markdown-it` as the CommonMark reference. Before changing either, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`; after it, run the gap check: `node scripts/oracle-gaps.mjs frontmatter` (or `inline`). See docs/oracles.md
