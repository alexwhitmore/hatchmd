# @hatch/yaml

A small YAML reader and writer for config files like Obsidian's .base files.

## Rules

- What `stringifyYaml` writes must read back as the same value. `fuzz.test.ts` checks that.
- Obsidian must still read it.
