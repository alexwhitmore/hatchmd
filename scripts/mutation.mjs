#!/usr/bin/env node
// The mutation check (Stryker), with a ratchet: would our tests notice a bug?
//
// Stryker makes thousands of small changes to a package's code (a `<` becomes
// `<=`, a branch is skipped, a string goes empty) and runs the tests that reach
// each one. A change no test fails on survives: a bug the tests would let
// through. scripts/mutation.json records the most survivors each package may
// have. A run that finds more fails, so test strength never slides back.
// Finding fewer prints the new count: record it with --update.
//
//   node scripts/mutation.mjs              the packages whose code or tests changed since origin/main
//   node scripts/mutation.mjs --all        every package (slow: about ten minutes each)
//   node scripts/mutation.mjs --update     also write lower counts back to scripts/mutation.json
//   node scripts/mutation.mjs --survivors  print each survivor, file:line and the change, to write tests from
//   node scripts/mutation.mjs --list       print the entries and stop
//   node scripts/mutation.mjs text vault   only these packages
//
// Each package keeps its results in .stryker-incremental/ (gitignored), so a
// second run only retests mutants whose code or tests changed. Every test of the
// package runs, oracles and laws included (with 100 cases a law instead of 2000).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
process.chdir(root)
const MANIFEST = 'scripts/mutation.json'
/** @typedef {{ name: string, mutate: string[], tests: string[], skip?: string[], mutants: number, survived: number }} Entry */
const manifest = /** @type {{ about: string, packages: Entry[] }} */ (JSON.parse(readFileSync(MANIFEST, 'utf8')))
const args = process.argv.slice(2)
/** @param {string} f */
const flag = (f) => args.includes(f)
const names = args.filter((a) => !a.startsWith('--'))

let entries = manifest.packages
if (flag('--list')) {
  for (const e of entries) console.log(`${String(e.survived).padStart(5)} of ${String(e.mutants).padEnd(5)} survive  ${e.name}  (${score(e)}% caught)`)
  process.exit(0)
}
if (names.length) entries = entries.filter((e) => names.includes(e.name))
else if (!flag('--all')) {
  let base = ''
  try {
    base = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim()
  } catch {
    console.log('mutation: no origin/main to compare with, so checking every package')
  }
  if (base) {
    const changed = execFileSync('git', ['diff', '--name-only', base], { encoding: 'utf8' })
      .split('\n')
      .concat(execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n'))
      .filter(Boolean)
    const touches = (/** @type {Entry} */ e) => changed.some((f) => f === MANIFEST || [...e.mutate, ...e.tests].some((g) => !g.startsWith('!') && f.startsWith(g.slice(0, g.indexOf('*')))))
    entries = entries.filter(touches)
  }
}
if (!entries.length) {
  console.log('mutation: no mutated package or its tests changed, nothing to check')
  process.exit(0)
}

/** @param {{ mutants: number, survived: number }} e */
function score(e) {
  return e.mutants ? ((100 * (e.mutants - e.survived)) / e.mutants).toFixed(1) : '0'
}

const { Stryker } = await import('@stryker-mutator/core')
mkdirSync('.stryker-incremental', { recursive: true })
let fail = false
let wrote = false
for (const e of entries) {
  const started = Date.now()
  console.log(`mutation: ${e.name}, at most ${e.survived} survivors...`)
  // The tests reach the config through the environment: vitest.mutation.config.ts reads it in each runner
  process.env.HATCH_MUTATION_TESTS = e.tests.join(',')
  // Tests too slow to run once per mutant (an oracle that takes minutes): they keep their own gap check
  process.env.HATCH_MUTATION_SKIP = (e.skip ?? []).join(',')
  // Random tests run 100 cases per law instead of 2000: enough to catch a mutant, twenty times faster
  process.env.HATCH_FUZZ_RUNS ??= '100'
  process.env.HATCH_EXHAUSTIVE_LINES ??= '2'
  const stryker = new Stryker({
    testRunner: 'vitest',
    vitest: { configFile: 'vitest.mutation.config.ts' },
    plugins: ['@stryker-mutator/vitest-runner'],
    mutate: e.mutate,
    coverageAnalysis: 'perTest',
    // Constants built when a module loads would need every test rerun for each mutant: slow, and rarely a real bug
    ignoreStatic: true,
    incremental: true,
    incrementalFile: `.stryker-incremental/${e.name}.json`,
    // HATCH_MUTATION_PROGRESS=1 prints how far a long run has got
    reporters: ['json', ...(process.env.HATCH_MUTATION_PROGRESS ? ['progress-append-only'] : [])],
    jsonReporter: { fileName: `.stryker-incremental/${e.name}.report.json` },
    tempDirName: '.stryker-tmp',
    cleanTempDir: 'always',
    logLevel: 'warn',
    concurrency: Number(process.env.JOBS ?? 4),
  })
  /** @typedef {{ status: string, fileName: string, mutatorName: string, replacement?: string, location: { start: { line: number } } }} Mutant */
  /** @type {Mutant[]} */
  let results
  try {
    results = await stryker.runMutationTest()
  } catch (error) {
    console.log(`  couldn't run: ${error instanceof Error ? error.message : String(error)}`)
    fail = true
    continue
  }
  const counted = results.filter((r) => r.status !== 'CompileError' && r.status !== 'RuntimeError' && r.status !== 'Ignored')
  // A mutant no test reaches is a survivor too: nothing would notice it
  const survivors = counted.filter((r) => r.status === 'Survived' || r.status === 'NoCoverage')
  const now = { mutants: counted.length, survived: survivors.length }
  const secs = Math.round((Date.now() - started) / 1000)
  if (flag('--survivors')) {
    for (const s of survivors.sort((a, b) => a.fileName.localeCompare(b.fileName) || a.location.start.line - b.location.start.line)) {
      const file = s.fileName.replace(`${root}/`, '')
      console.log(`  ${file}:${s.location.start.line}  ${s.mutatorName}${s.status === 'NoCoverage' ? ' (no test runs this)' : ''}  ${(s.replacement ?? '').replace(/\s+/g, ' ').slice(0, 90)}`)
    }
  }
  const line = `${now.survived} of ${now.mutants} survive, ${score(now)}% caught (${secs}s)`
  if (now.survived > e.survived) {
    console.log(`  ${line}: more than ${e.survived}.`)
    console.log(`  Rerun with --survivors to see them, then add a test that fails for each, or delete the code no test needs.`)
    fail = true
  } else if (now.survived < e.survived || now.mutants !== e.mutants) {
    console.log(`  ${line}, was ${e.survived} of ${e.mutants}${flag('--update') ? ': recorded' : '. Record it with --update'}`)
    if (flag('--update')) {
      Object.assign(e, now)
      wrote = true
    }
  } else console.log(`  ${line}`)
}
if (wrote) writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
process.exit(fail ? 1 : 0)
