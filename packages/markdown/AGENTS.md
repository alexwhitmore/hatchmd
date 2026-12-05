# @hatch/markdown

Markdown parser and serializer with lossless round-trip for unchanged blocks.

## Rules

- The promise: a block nobody changed is written back byte for byte. `markdown.test.ts` checks fixtures, `fuzz.test.ts` checks random notes (`HATCH_FUZZ_RUNS=20000` for a long run).
- Obsidian must still read anything written here.
- No DOM.
