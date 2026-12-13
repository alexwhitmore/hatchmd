// The mutation check's tests run with one fast-check seed, so a mutant is caught or missed the same way
// every run and the counts in scripts/mutation.json stay put
import fc from 'fast-check'
import './vitest-setup.ts'

fc.configureGlobal({ seed: 20261212, numRuns: Number(process.env.HATCH_FUZZ_RUNS ?? 100) })
