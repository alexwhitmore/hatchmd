# @hatch/bases

Obsidian Bases: read and write .base files, and run their filters, formulas and views over a vault.

## Rules

- Reads and writes Obsidian `.base` files. Keep fields Hatch doesn't understand.
- YAML goes through `@hatch/yaml`, never string building.
- Behaviour should match Obsidian (see `docs/bases.md`, `docs/reviews/review-bases-1.md`).
