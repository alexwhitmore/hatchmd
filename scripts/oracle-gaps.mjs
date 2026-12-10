#!/usr/bin/env node
// The gap check for every oracle in scripts/oracles.json, with a ratchet.
//
// An oracle (a *.oracle.test.ts file, TanStack Oracles) checks laws about a
// source file over many generated inputs. The gap check makes small changes to
// a copy of that file and counts the changes no law notices: its gaps. Each
// entry in scripts/oracles.json records the most gaps its file may have. A
// check that finds more fails, so coverage never slides back. Finding fewer
// prints the new count: record it with --update.
//
//   node scripts/oracle-gaps.mjs            the entries whose source or oracle changed since origin/main
//   node scripts/oracle-gaps.mjs --all      every entry (slow: minutes per file)
//   node scripts/oracle-gaps.mjs --update   also write lower counts back to scripts/oracles.json
//   node scripts/oracle-gaps.mjs --list     print the entries and stop
//   node scripts/oracle-gaps.mjs moveLog    only entries whose oracle path contains this
//
// Each run reuses the evidence of earlier runs whose inputs didn't change, so a
// second run of an unchanged file takes seconds.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
process.chdir(root)
const MANIFEST = 'scripts/oracles.json'
/** @typedef {{ oracle: string, source: string, gaps: number }} Check */
const manifest = /** @type {{ about: string, seed: number, checks: Check[] }} */ (JSON.parse(readFileSync(MANIFEST, 'utf8')))
const args = process.argv.slice(2)
/** @param {string} f */
const flag = (f) => args.includes(f)
const filters = args.filter((a) => !a.startsWith('--'))

/** The package directory of an oracle file: the folder above src/ */
/** @param {string} oracle */
const packageOf = (oracle) => oracle.slice(0, oracle.indexOf('/src/'))

let entries = manifest.checks
if (flag('--list')) {
  for (const e of entries) console.log(`${String(e.gaps).padStart(5)} gaps  ${e.oracle} -> ${e.source}`)
  process.exit(0)
}
if (filters.length) entries = entries.filter((e) => filters.some((f) => e.oracle.includes(f)))
else if (!flag('--all')) {
  let base = ''
  try {
    base = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim()
  } catch {
    console.log('oracle-gaps: no origin/main to compare with, so checking every entry')
  }
  if (base) {
    const changed = new Set(
      execFileSync('git', ['diff', '--name-only', base], { encoding: 'utf8' })
        .split('\n')
        .concat(execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n'))
        .filter(Boolean),
    )
    entries = entries.filter((e) => changed.has(e.oracle) || changed.has(`${packageOf(e.oracle)}/${e.source}`) || changed.has(MANIFEST))
  }
}
if (!entries.length) {
  console.log('oracle-gaps: no oracle or owned file changed, nothing to check')
  process.exit(0)
}

let fail = false
let wrote = false
for (const e of entries) {
  const pkg = packageOf(e.oracle)
  const oracle = relative(pkg, e.oracle)
  const started = Date.now()
  process.stdout.write(`oracle-gaps: ${e.oracle} (${e.source}, at most ${e.gaps} gaps)... `)
  const run = spawnSync(
    'pnpm',
    ['exec', 'oracle-gaps', '--package', pkg, '--source', e.source, '--config', 'vitest.oracle.config.ts', '--seed', String(manifest.seed)],
    // The package's oracle config reads HATCH_ORACLE, so only this oracle runs against each change
    { encoding: 'utf8', env: { ...process.env, HATCH_ORACLE: oracle }, maxBuffer: 256 * 1024 * 1024 },
  )
  const out = `${run.stdout}\n${run.stderr}`
  const done = /oracle-gaps: done completed, (\d+) gaps?, report (\S+)/.exec(out)
  const secs = Math.round((Date.now() - started) / 1000)
  if (!done) {
    console.log(
      `failed after ${secs}s\n${out
        .split('\n')
        .filter((l) => l.startsWith('oracle-gaps: '))
        .slice(-8)
        .join('\n')}`,
    )
    fail = true
    continue
  }
  const gaps = Number(done[1])
  if (gaps > e.gaps) {
    console.log(`${gaps} gaps, more than ${e.gaps} (${secs}s). Report: ${done[2]}`)
    console.log('  A law no longer notices some change to the code. Read the report, then add a history or a law that does.')
    fail = true
  } else if (gaps < e.gaps) {
    console.log(`${gaps} gaps, down from ${e.gaps} (${secs}s)${flag('--update') ? ': recorded' : '. Record it with --update'}`)
    if (flag('--update')) {
      e.gaps = gaps
      wrote = true
    }
  } else console.log(`${gaps} gaps (${secs}s)`)
}
if (wrote) writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
process.exit(fail ? 1 : 0)
