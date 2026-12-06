// Checks on what's written for agents and people, so the guides can stay short:
// a rule a machine can check lives here instead of in prose.
//
// - docs/root-files: the repo root holds README.md, AGENTS.md and CLAUDE.md, no other write-ups.
// - docs/index: every guide in docs/ has a line in docs/README.md.
// - docs/em-dash: Hatch's own writing has no em dashes (the writing style in AGENTS.md).
// - docs/stale-ref: a file path or browser suite named in an agent guide exists, so the maps
//   in AGENTS.md, the package guides and Hatch's skills can't point at code that moved.
// - docs/public-repo: links to Hatch's code name the public repo (alexwhitmore/hatchmd), never
//   the private one it's copied from, since site footers, npm pages and docs ship them.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const ROOT_DOCS = new Set(['README.md', 'AGENTS.md', 'CLAUDE.md'])
/** Hatch's own writing. Skills that came from elsewhere keep their authors' style */
const OWN_WRITING = /^(docs\/.*\.md|(apps|packages)\/[^/]+\/AGENTS\.md|AGENTS\.md|README\.md|\.claude\/skills\/hatch-[^/]+\/.*\.md)$/
/** Guides an agent reads to find code. Their paths and suite names must exist */
const GUIDES = /^((apps|packages)\/[^/]+\/AGENTS\.md|AGENTS\.md|\.claude\/skills\/hatch-[^/]+\/.*\.md|docs\/(architecture|development|design-rules|ui-map)\.md)$/
/** Paths that live in a vault, a build or someone's home folder, not in this repo */
const NOT_REPO = /^(@|\.hatch\/|\.obsidian\/|node_modules\/|~|https?:)|NN/

export const docsApply = (/** @type {string} */ file) => file.endsWith('.md') && (OWN_WRITING.test(file) || GUIDES.test(file))

/** @type {{ paths: Set<string>, files: string[] } | null} */
let tracked = null
function repoFiles() {
  if (tracked) return tracked
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(Boolean)
  const paths = new Set(files)
  for (const f of files) {
    const parts = f.split('/')
    for (let i = 1; i < parts.length; i++) paths.add(parts.slice(0, i).join('/'))
  }
  tracked = { paths, files }
  return tracked
}

/** @type {Set<string> | null} */
let suites = null
function knownSuites() {
  suites ??= new Set([...readFileSync('scripts/affected.py', 'utf8').matchAll(/'((?:e2e|perf|responsive|fit|device|desktop|a11y)[\w-]*)'/g)].map((m) => m[1]))
  return suites
}

/**
 * @param {string} file
 * @param {string} text
 * @param {number} at
 * @param {string} code
 * @param {string} message
 */
function diag(file, text, at, code, message) {
  const before = text.slice(0, at)
  return { code, message, severity: 'error', filename: file, line: before.split('\n').length, column: at - before.lastIndexOf('\n') }
}

/**
 * Problems in one Markdown file
 * @param {string} file  repo-relative
 * @param {string} text
 */
export function docsDiagnostics(file, text) {
  const out = []
  if (OWN_WRITING.test(file)) {
    for (const m of text.matchAll(/—/g)) out.push(diag(file, text, m.index ?? 0, 'docs/em-dash', 'No em dashes in Hatch writing. Use a period, a comma or a colon.'))
  }
  if (GUIDES.test(file)) {
    const { paths, files } = repoFiles()
    for (const m of text.matchAll(/`([\w./-]+\/[\w.-]+\.(?:ts|tsx|mjs|js|py|css|json|md|sh))`/g)) {
      const ref = m[1]
      if (NOT_REPO.test(ref)) continue
      const found = paths.has(ref) || paths.has(normalize(join(dirname(file), ref))) || files.some((f) => f.endsWith(`/${ref}`))
      if (!found) out.push(diag(file, text, m.index ?? 0, 'docs/stale-ref', `\`${ref}\` isn't in the repo. Point the guide at where the code is now, or take the line out.`))
    }
    const known = knownSuites()
    for (const m of text.matchAll(/\b(e2e(?:-[a-z0-9]+)*)\b/g)) {
      if (!known.has(m[1])) out.push(diag(file, text, m.index ?? 0, 'docs/stale-ref', `There's no browser suite named ${m[1]} in scripts/affected.py.`))
    }
  }
  return out
}

/** Whole-repo problems: stray write-ups at the root, guides missing from docs/README.md */
/** The private repo's name, where the public one (alexwhitmore/hatchmd) belongs */
const PRIVATE_REPO = 'alexwhitmore/hatch($|[^a-z0-9-])'

export function repoDocsDiagnostics() {
  const out = []
  let hits = ''
  try {
    hits = execFileSync('git', ['grep', '-nIE', PRIVATE_REPO, '--', '.', ':!scripts/lint/docs.mjs'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  } catch {
    // git grep exits 1 when nothing matches
  }
  for (const hit of hits.split('\n').filter(Boolean)) {
    const [filename = '', line = '1'] = hit.split(':')
    out.push({
      code: 'docs/public-repo',
      message: 'Link to the public repo, github.com/alexwhitmore/hatchmd. The private one is only where it is copied from.',
      severity: 'error',
      filename,
      line: Number(line),
      column: 1,
    })
  }
  for (const name of readdirSync('.')) {
    if (name.endsWith('.md') && !ROOT_DOCS.has(name)) {
      out.push({ code: 'docs/root-files', message: 'Write-ups go in docs/ (see the table in AGENTS.md), not at the repo root.', severity: 'error', filename: name, line: 1, column: 1 })
    }
  }
  const index = existsSync('docs/README.md') ? readFileSync('docs/README.md', 'utf8') : ''
  for (const name of readdirSync('docs')) {
    if (!name.endsWith('.md') || name === 'README.md') continue
    if (!index.includes(`(${name})`) && !index.includes(`(./${name})`)) {
      out.push({ code: 'docs/index', message: `Add a line for ${name} to docs/README.md, so people and agents can find it.`, severity: 'error', filename: `docs/${name}`, line: 1, column: 1 })
    }
  }
  return out
}
