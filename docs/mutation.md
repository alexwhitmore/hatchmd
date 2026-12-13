# Mutation testing

Would our tests notice a bug? The mutation check answers that with a number. It makes thousands of small changes to a package's code, the kind a slip of the hand makes (`<` becomes `<=`, a branch is skipped, a string goes empty), and runs the tests that reach each one. A change no test fails on *survives*: a bug the tests would let through.

```sh
node scripts/mutation.mjs              # the packages whose code or tests changed since origin/main
node scripts/mutation.mjs yaml         # one package
node scripts/mutation.mjs --survivors  # each survivor as file:line and the change
node scripts/mutation.mjs --update     # record lower counts
node scripts/mutation.mjs --list       # every package and its score
```

It uses [Stryker](https://stryker-mutator.io) with Vitest. `scripts/check.sh` runs it in full mode for the packages a branch changed.

## The ratchet

`scripts/mutation.json` lists each package that is checked: the code it changes, the tests that should notice, and how many changes may survive. A run with more survivors fails. A run with fewer prints the new count, and `--update` records it, so the number only goes down.

New code brings new mutants. When it fails the check, add tests that notice its changes, or delete what no test needs.

## Reading a survivor

```
packages/yaml/src/index.ts:52  EqualityOperator  q !== "'"
```

The test suite passes with that line changed. Either:

- a test is missing: write one that fails with the change (often a law over generated inputs, see [development.md](development.md#test-standards)), or
- the code doesn't matter: the branch can never be taken, so delete it.

Don't chase every survivor. A string in an error message, or a check that only makes a fast path faster, can survive harmlessly. Spend tests where a survivor would lose a file, leak a page or let in a request.

## How it runs

- Every test of the package counts, oracles and laws too. Random tests run 100 cases a law instead of 2000 (`HATCH_FUZZ_RUNS`), with one fast-check seed so counts don't move between runs (`scripts/mutation-setup.ts`).
- Tests that time the code (names with "quickly" or "fast") are left out: nothing is fast with every line counted.
- Results are kept in `.stryker-incremental/`, so the next run only retests mutants whose code or tests changed.
- `HATCH_MUTATION_PROGRESS=1` prints how far a run has got.
- A first run of a package takes a few minutes. Most of it is mutants that survive, since every test that reaches them has to run.

## What it found

The first run (2026-12-12) caught 51.5% of mutants in `text`, 57.6% in `markdown`, 57.7% in `vault`, 69.7% in `search`, 75.3% in `yaml` and 71.7% in the sync engine.

- **YAML.** Its own tests let 386 of 1278 mutants through. A law that checks `parseYaml` against an independent YAML 1.2 reader (`packages/yaml/src/yaml.laws.test.ts`) brought that to 320, and found two bugs on its first run: `[it's]` failed to read (a quote inside a word opened a string), and a whole number past 2^53 written by `stringifyYaml` read back as text.
- **Sync.** The sync simulation (`apps/server/src/sync.sim.test.ts`) took the engine from 287 survivors of 837 to 237, and found five bugs in it.
