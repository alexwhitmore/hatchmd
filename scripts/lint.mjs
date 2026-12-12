#!/usr/bin/env node
// Lint with a ratchet. Runs oxlint (with type information), the design checks
// in scripts/lint/design.mjs, the interface copy checks in scripts/lint/copy.mjs, the house conventions in scripts/lint/conventions.mjs,
// the package boundaries in scripts/lint/boundaries.mjs, the file size limit in
// scripts/lint/size.mjs, formatting (oxfmt, scripts/lint/format.mjs) and, on full runs, the dead code check in
// scripts/lint/deadcode.mjs, and the checks on guides and docs in scripts/lint/docs.mjs. Then compares errors with
// scripts/lint/baseline.json.
//
// The baseline counts the errors each file already had when a rule was turned
// on. A file may keep those, but never gain one. So strict rules apply to every
// new line today, and old code gets cleaned up as it's touched, without one
// giant rewrite.
//
//   node scripts/lint.mjs                    everything (pnpm lint)
//   node scripts/lint.mjs --files a.ts b.css only these files (the agent hook)
//   node scripts/lint.mjs --warnings         list warnings too, not just their count
//   node scripts/lint.mjs --update-baseline  shrink the baseline after fixing errors
//   node scripts/lint.mjs --grow-baseline    let the baseline grow. Only when a
//                                            person turns on a new rule. Never to
//                                            hide a new error.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { designApplies, designDiagnostics } from './lint/design.mjs'
import { copyApplies, copyDiagnostics } from './lint/copy.mjs'
import { silencingDiagnostics } from './lint/silencing.mjs'
import { conventionDiagnostics, conventionsApply } from './lint/conventions.mjs'
import { boundariesApply, boundaryDiagnostics, packageGraphDiagnostics } from './lint/boundaries.mjs'
import { deadCodeDiagnostics } from './lint/deadcode.mjs'
import { sizeApplies, sizeDiagnostics } from './lint/size.mjs'
import { formatApplies, formatDiagnostics } from './lint/format.mjs'
import { docsApply, docsDiagnostics, repoDocsDiagnostics } from './lint/docs.mjs'
import { browserCodeApplies, browserCodeDiagnostics, browserCssApplies, browserCssDiagnostics } from './lint/browser.mjs'

const root = resolve(import.meta.dirname, '..')
process.chdir(root)
const BASELINE = 'scripts/lint/baseline.json'
const DIRS = ['packages', 'apps', 'scripts']
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const SKIP = /(^|\/)(node_modules|dist|out|release|ios|android)(\/|$)|\.min\.js$/

const args = process.argv.slice(2)
const has = (/** @type {string} */ flag) => args.includes(flag)
const filesAt = args.indexOf('--files')
const only =
  filesAt === -1
    ? null
    : args
        .slice(filesAt + 1)
        .filter((a) => !a.startsWith('--'))
        .map((f) => relative(root, resolve(f)))
const grow = has('--grow-baseline')
const update = grow || has('--update-baseline')
if (only && update) {
  console.error('Update the baseline from a full run, without --files.')
  process.exit(2)
}

/**
 * Every file under the lint roots, minus build output
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (SKIP.test(p)) continue
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

// -- Collect problems -------------------------------------------------------------

const targets = only ? only.filter((f) => existsSync(f) && !SKIP.test(f)) : DIRS.flatMap((d) => walk(d))
const codeFiles = only ? targets.filter((f) => CODE.test(f)) : DIRS
const cssFiles = targets.filter(designApplies)
const conventionFiles = targets.filter(conventionsApply)
const copyFiles = targets.filter(copyApplies)
const boundaryFiles = targets.filter(boundariesApply)
const sizeFiles = targets.filter(sizeApplies)
const browserCssFiles = targets.filter(browserCssApplies)
const browserCodeFiles = targets.filter(browserCodeApplies)
// Markdown sits outside the code folders, so a full run asks git for it
const docFiles = only
  ? targets.filter(docsApply)
  : execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'], { encoding: 'utf8' })
      .split('\n')
      .filter((f) => f && existsSync(f) && docsApply(f))
// This file and the checks themselves name the comments they look for
const silenceFiles = targets.filter((f) => CODE.test(f) && !f.startsWith('scripts/lint'))

/** @typedef {{ code: string, message: string, help?: string, severity: string, filename: string, line: number, column: number, weight?: number }} Diagnostic */
/** @typedef {{ code: string, message: string, help?: string, severity: string, filename: string, labels?: { span?: { line?: number, column?: number } }[] }} OxDiagnostic */

/**
 * oxlint's JSON report, as { code, message, severity, filename, line, column }
 * @param {string[]} paths
 * @returns {Diagnostic[]}
 */
function oxlint(paths) {
  if (paths.length === 0) return []
  /** @type {string} */
  let raw
  try {
    raw = execFileSync('node_modules/.bin/oxlint', ['--type-aware', '-c', '.oxlintrc.json', '-f', 'json', ...paths], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  } catch (error) {
    // oxlint exits 1 when it finds errors. The report is still on stdout
    const out = /** @type {{ stdout?: string }} */ (error).stdout
    if (!out) throw error
    raw = out
  }
  const report = /** @type {{ diagnostics: OxDiagnostic[] }} */ (JSON.parse(raw))
  return report.diagnostics.map((d) => {
    const span = d.labels?.[0]?.span ?? {}
    return { code: d.code, message: d.message, help: d.help, severity: d.severity, filename: d.filename, line: span.line ?? 0, column: span.column ?? 0 }
  })
}

/** @type {Diagnostic[]} */
const diagnostics = [
  ...oxlint(codeFiles),
  ...cssFiles.flatMap((f) => designDiagnostics(f, readFileSync(f, 'utf8'))),
  ...silenceFiles.flatMap((f) => silencingDiagnostics(f, readFileSync(f, 'utf8'))),
  ...copyFiles.flatMap((/** @type {string} */ f) => copyDiagnostics(f, readFileSync(f, 'utf8'))),
  ...conventionFiles.flatMap((/** @type {string} */ f) => conventionDiagnostics(f, readFileSync(f, 'utf8'))),
  ...boundaryFiles.flatMap((/** @type {string} */ f) => boundaryDiagnostics(f, readFileSync(f, 'utf8'))),
  // The whole package graph: about fifty package.json files, so every run checks it
  ...packageGraphDiagnostics(),
  ...sizeFiles.flatMap((/** @type {string} */ f) => sizeDiagnostics(f, readFileSync(f, 'utf8'))),
  ...formatDiagnostics(only ? targets.filter(formatApplies) : DIRS),
  ...browserCssFiles.flatMap((/** @type {string} */ f) => browserCssDiagnostics(f, readFileSync(f, 'utf8'))),
  ...browserCodeFiles.flatMap((/** @type {string} */ f) => browserCodeDiagnostics(f, readFileSync(f, 'utf8'))),
  ...docFiles.flatMap((/** @type {string} */ f) => docsDiagnostics(f, readFileSync(f, 'utf8'))),
  ...(only ? [] : repoDocsDiagnostics()),
  ...(only ? [] : deadCodeDiagnostics()),
]
const errors = diagnostics.filter((d) => d.severity === 'error')
const warnings = diagnostics.filter((d) => d.severity !== 'error')

// -- Compare with the baseline ----------------------------------------------------

/** @typedef {Record<string, Record<string, number>>} Counts */

/**
 * { file: { rule: count } }. A diagnostic with a weight counts that many times (file size)
 * @param {Diagnostic[]} list
 * @returns {Counts}
 */
function countErrors(list) {
  /** @type {Counts} */
  const counts = {}
  for (const d of list) {
    counts[d.filename] ??= {}
    counts[d.filename][d.code] = (counts[d.filename][d.code] ?? 0) + (d.weight ?? 1)
  }
  return counts
}

const baseline = existsSync(BASELINE) ? /** @type {Counts} */ (JSON.parse(readFileSync(BASELINE, 'utf8'))) : {}
const now = countErrors(errors)

if (update) {
  /** @type {Counts} */
  const next = {}
  /** @type {string[]} */
  const grew = []
  for (const file of Object.keys(now).sort()) {
    for (const rule of Object.keys(now[file]).sort()) {
      const was = baseline[file]?.[rule] ?? 0
      const count = grow ? now[file][rule] : Math.min(now[file][rule], was)
      if (now[file][rule] > was) grew.push(`${file}  ${rule}  ${was} -> ${now[file][rule]}`)
      if (count > 0) {
        next[file] ??= {}
        next[file][rule] = count
      }
    }
  }
  writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`)
  const total = (/** @type {Counts} */ b) => Object.values(b).reduce((n, rules) => n + Object.values(rules).reduce((a, c) => a + c, 0), 0)
  console.log(`Baseline: ${total(baseline)} errors before, ${total(next)} now.`)
  if (grew.length > 0 && !grow) {
    console.log(`\nThese are new errors, so they stay errors. Fix them:\n  ${grew.join('\n  ')}`)
    process.exit(1)
  }
  process.exit(0)
}

/** @type {{ file: string, rule: string, count: number, allowed: number }[]} */
const fresh = []
/** @type {string[]} */
const stale = []
for (const [file, rules] of Object.entries(now)) {
  for (const [rule, count] of Object.entries(rules)) {
    const allowed = baseline[file]?.[rule] ?? 0
    if (count > allowed) fresh.push({ file, rule, count, allowed })
  }
}
// Only a full run sees every file, so only a full run can tell the baseline is stale
if (!only) {
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(rules)) {
      if ((now[file]?.[rule] ?? 0) < allowed) stale.push(`${file}  ${rule}`)
    }
  }
}

// -- Report -----------------------------------------------------------------------

for (const { file, rule, count, allowed } of fresh) {
  const hits = errors.filter((d) => d.filename === file && d.code === rule)
  const note =
    rule === 'hatch/file-size'
      ? `  (it may stay at its old size, but not grow)`
      : allowed > 0
        ? `  (${allowed} of these are old and allowed. ${count - allowed} new. Fix the new one, or any ${count - allowed} of them)`
        : ''
  console.log(`\n${file}  ${rule}${note}`)
  for (const d of hits) {
    console.log(`  ${d.line}:${d.column}  ${d.message}${d.help ? `\n        ${d.help}` : ''}`)
  }
}
if (has('--warnings')) {
  for (const d of warnings) console.log(`${d.filename}:${d.line}:${d.column}  warning ${d.code}  ${d.message}`)
}

/** @type {string[]} */
const parts = []
if (fresh.length > 0) parts.push(`${fresh.reduce((n, f) => n + f.count - f.allowed, 0)} new lint errors`)
if (stale.length > 0) parts.push(`${stale.length} baseline entries can shrink, because errors were fixed. Run pnpm lint:baseline and commit scripts/lint/baseline.json`)
if (!only && warnings.length > 0 && !has('--warnings')) parts.push(`${warnings.length} warnings (pnpm lint --warnings lists them)`)
if (fresh.length === 0 && stale.length === 0) parts.unshift('Lint clean')
console.log(`\n${parts.join('. ')}.`)
if (stale.length > 0) console.log(`  ${stale.slice(0, 20).join('\n  ')}`)
process.exit(fresh.length > 0 || stale.length > 0 ? 1 : 0)
