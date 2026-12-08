// Checks on what's written for agents and people, so the guides can stay short:
// a rule a machine can check lives here instead of in prose.
//
// - docs/root-files: the repo root holds README.md, AGENTS.md and CLAUDE.md, no other write-ups.
// - docs/index: every guide in docs/ has a line in docs/README.md.
// - docs/em-dash: Hatch's own writing has no em dashes (the writing style in AGENTS.md).
// - docs/stale-ref: a file path or browser suite named in an agent guide exists, so the maps
//   in AGENTS.md, the package guides and Hatch's skills can't point at code that moved.
// - docs/wall: a paragraph or list item in a top-level guide runs past 500 characters before
//   `## In the code` (docs/writing.md). Code blocks, tables and folded callouts don't count.
// - docs/heading: a section heading in a top-level guide is a question, or a bare Overview or
//   Introduction, which says nothing about the section (docs/writing.md).
// - docs/position: "see above", "described below" and the like. Agents read a section on its
//   own, pulled out of the page, so a link to the section has to stand in for where it sits.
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
/** Guides people read on the docs site, where the writing rules in docs/writing.md apply */
const TOP_GUIDE = /^docs\/[^/]+\.md$/
const WALL = 500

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
  if (TOP_GUIDE.test(file)) out.push(...writingDiagnostics(file, text))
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

/** Components whose insides are Markdown, so their text is checked like the page's (as in scripts/docs-site/vault.ts) */
const MARKDOWN_BLOCKS = new Set(['steps', 'tabs', 'columns', 'preview'])

/**
 * The page as readers see it on the docs site, same length so line numbers stay right:
 * front matter, code blocks and the "In the code" section blanked, Markdown components kept.
 * @param {string} text
 */
function readerText(text) {
  const blank = (/** @type {string} */ s) => s.replace(/[^\n]/g, ' ')
  const lines = text.split('\n')
  /** @type {string | null} */
  let code = null
  /** @type {string[]} */
  const blocks = []
  const out = lines.map((line) => {
    const m = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(line)
    if (code !== null) {
      if (m && m[1] === code && !m[2]) code = null
      return blank(line)
    }
    if (m && !m[2] && blocks.at(-1) === m[1]) {
      blocks.pop()
      return blank(line)
    }
    if (m && MARKDOWN_BLOCKS.has(m[2] ?? '')) {
      blocks.push(m[1] ?? '')
      return blank(line)
    }
    if (m) {
      code = m[1] ?? ''
      return blank(line)
    }
    return line
  })
  return out
    .join('\n')
    .replace(/^---\n[\s\S]*?\n---\n/, blank)
    .replace(/^## In the code[ \t]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, blank)
}

/**
 * The writing rules a machine can check (docs/writing.md): blocks too long to skim,
 * headings that say nothing, and "see above" that a section read on its own can't follow.
 * @param {string} file
 * @param {string} text
 */
function writingDiagnostics(file, text) {
  const out = []
  const body = readerText(text)
  let at = 0
  for (const block of body.split(/\n(?=\s*\n)|\n(?=\s*(?:\||#{1,6} |[-*] |\d+\. ))/)) {
    const start = at
    at += block.length + 1
    const trimmed = block.trim()
    // Link addresses aren't read, so they don't count
    const read = trimmed.replace(/\]\([^)\s]*\)/g, ']').length
    if (read <= WALL || /^(\||#{1,6}\s|>\s*\[![^\]]+\]-|<(?:details|div|table|figure|!--)\b)/.test(trimmed)) continue
    out.push(
      diag(
        file,
        text,
        start + block.indexOf(trimmed),
        'docs/wall',
        `This block is ${read} characters, too long to skim. Split it into a short paragraph and a list, or fold the detail into a \`> [!details]-\` callout (docs/writing.md).`,
      ),
    )
  }
  const prose = body.replace(/(`+)(?:(?!\n\s*\n)[\s\S])*?\1/g, (m) => m.replace(/[^\n]/g, ' '))
  for (const m of prose.matchAll(/\b(see (?:above|below)(?![ \t]+(?:the|a|an|this|that|your|its)\b)|(?:described|listed|mentioned|covered) (?:above|below|earlier))\b/gi)) {
    out.push(
      diag(
        file,
        text,
        m.index ?? 0,
        'docs/position',
        `"${m[1]}" means nothing to an agent reading this section on its own. Link the other section ([Backups](#backups)), or name the thing ("the table of settings").`,
      ),
    )
  }
  for (const m of body.matchAll(/^#{2,6} (.+)$/gm)) {
    const heading = m[1].trim()
    if (heading.endsWith('?') || /^(overview|introduction)$/i.test(heading)) {
      out.push(diag(file, text, m.index ?? 0, 'docs/heading', `"${heading}" doesn't say what the section is about. Name it by its subject or task (docs/writing.md).`))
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
