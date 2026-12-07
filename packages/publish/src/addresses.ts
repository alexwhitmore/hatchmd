import { slugify } from '@hatch/text'
import { normalizePath, type NoteMeta, stripExt, type Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import { folderLabel } from './docs.ts'

/**
 * A note's address on a site, before any `-2` that keeps two pages apart.
 * `only`: the one folder a docs site is published from, left out of every address.
 */
/** `docsAt`, the address every docs page sits under, like docs/. Only for a docs site published from one folder */
const docsRoot = (config: SiteConfig, only: string | undefined) =>
  config.kind === 'docs' && only && typeof config.docsAt === 'string'
    ? config.docsAt
        .split('/')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => slugify(x))
        .join('/')
    : ''

/** The docs' front page: docs/ with `docsAt`, else the site's home */
export const docsHomeUrl = (config: SiteConfig, only: string | undefined) => (docsRoot(config, only) ? `${docsRoot(config, only)}/` : '')

/** Whether a note is the published folder's own note (index.md or README.md at its top) */
const folderOwn = (path: string, only: string) => path.startsWith(`${only}/`) && /^(index|readme)\.md$/i.test(path.slice(only.length + 1))

/**
 * The home page's note: the configured one, or the shallowest index, home or readme note. With `docsAt`, the
 * published folder's own note is the docs' first page at /docs/, so it isn't picked
 */
export function homeNote(config: SiteConfig, notes: NoteMeta[], only: string | undefined): string | undefined {
  if (config.home) return normalizePath(config.home)
  const skip = docsRoot(config, only) && only ? (p: string) => folderOwn(p, only) : () => false
  return notes.filter((n) => /^(index|home|readme)\.md$/i.test(n.path.split('/').pop()!) && !skip(n.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]?.path
}

export const pageBaseFor = (config: SiteConfig, only: string | undefined) => {
  // `docsAt: "docs"` puts every docs page under /docs/ and leaves / to the home page. The published folder's own note is /docs/
  const at = docsRoot(config, only)
  return (path: string, frontmatter: Record<string, unknown>): string => {
    if (at && only && folderOwn(path, only)) return `${at}/`
    const base = pageBase(config, only, path, frontmatter)
    // A whole address in `slug` is the note's own, where it counts: in the published folder
    const whole = typeof frontmatter.slug === 'string' && frontmatter.slug.trim().startsWith('/') && !!only && path.startsWith(`${only}/`)
    return at && !whole ? `${at}/${base}` : base
  }
}

function pageBase(config: SiteConfig, only: string | undefined, path: string, frontmatter: Record<string, unknown>): string {
  // Docs folders numbered for order ("1 Getting started") leave the number out of the address
  const segs = stripExt(only && path.startsWith(`${only}/`) ? path.slice(only.length + 1) : path).split('/')
  // A docs folder's own index note is the folder's address: guides/, not guides/index/
  const folderNote = config.kind === 'docs' && segs.length > 1 && /^(index|readme)$/i.test(segs[segs.length - 1]!)
  const parts = folderNote ? segs.slice(0, -1) : segs
  // A docs page's `slug` keeps an address: "/docs/start" is the whole address, "start" names the last part.
  // The whole address only on a site published from the note's own folder, where it was meant for
  const raw = config.kind === 'docs' && typeof frontmatter.slug === 'string' ? frontmatter.slug.trim() : ''
  const slug = raw.startsWith('/') && !(only && path.startsWith(`${only}/`)) ? '' : raw
  const own = slug
    .split('/')
    .filter((seg) => /[\p{L}\p{N}]/u.test(seg))
    .map((seg) => slugify(seg))
  if (own.length) parts.splice(slug.startsWith('/') ? 0 : -1, slug.startsWith('/') ? parts.length : 1, ...own)
  return parts.map((seg, i) => (i >= parts.length - own.length && own.length ? seg : slugify(config.kind === 'docs' && (folderNote || i < parts.length - 1) ? folderLabel(seg) : seg))).join('/') + '/'
}

/**
 * Pages whose names have an apostrophe: addresses made before apostrophes were dropped split the word
 * (hatch-s-editor), and those lead to the address now (hatchs-editor)
 */
const APOSTROPHES = /['\u2019\u02bc]/g

export function apostropheMoves(notes: NoteMeta[], urls: Map<string, string>, pageBase: (path: string, frontmatter: Record<string, unknown>) => string) {
  const out: { from: string; to: string }[] = []
  for (const n of notes) {
    const now = urls.get(n.path)
    if (!now || n.path.search(APOSTROPHES) < 0) continue
    const then = pageBase(n.path.replace(APOSTROPHES, '-'), n.frontmatter)
    if (then !== now) out.push({ from: `/${then}`, to: `/${now}` })
  }
  return out
}

/**
 * Published notes renamed or moved in Hatch (the vault's move log): each
 * address one had before leads to its address now. A page at the old
 * address wins (the loop that writes redirects skips those).
 */
export async function movedPages(vault: Vault, notes: NoteMeta[], config: SiteConfig, urls: Map<string, string>, pageBase: (path: string, frontmatter: Record<string, unknown>) => string) {
  await vault.moveLog.ready()
  const log = vault.moveLog.all()
  if (!log.length) return []
  const folders = (config.folders ?? []).map((f) => normalizePath(f))
  const out: { from: string; to: string }[] = []
  // Each note walks back through the log once: newest move first, one path at a time
  const claims: { from: string; to: string; when: number }[] = []
  for (const n of notes) {
    const now = urls.get(n.path)
    if (now === undefined) continue
    // Was it published at its old path? Inside a published folder, or published by its own property wherever it was
    const own = Object.keys(n.frontmatter).some((k) => k.toLowerCase() === 'publish')
    let cur = n.path
    for (let i = log.length - 1; i >= 0; i--) {
      const r = log[i]!
      const was = cur === r.to ? r.from : cur.startsWith(`${r.to}/`) ? r.from + cur.slice(r.to.length) : null
      if (!was) continue
      cur = was
      if (!/\.md$/i.test(was) || !(own || folders.some((f) => f === '' || was.startsWith(`${f}/`)))) continue
      const then = pageBase(was, n.frontmatter)
      if (then !== now) claims.push({ from: `/${then}`, to: `/${now}`, when: i })
    }
  }
  // Two notes that once had the same address: the one that left it last takes it (the first redirect written wins)
  out.push(...claims.sort((a, b) => b.when - a.when).map(({ from, to }) => ({ from, to })))
  return out
}

/** A site address written in the config ("/guides/start", "guides/start/") as a site path ("guides/start/"), or null */
export function redirectPath(raw: string): string | null {
  const t = raw
    .trim()
    .replace(/^\/+/, '')
    .replace(/[?#].*$/, '')
  // Plain path characters only: no backslashes, %-escapes or control characters that could make a dot segment or a path elsewhere
  if (/[\\%\u0000-\u001f\u007f]/.test(t) || /^[a-z][\w+.-]*:/i.test(t) || t.split('/').some((seg) => seg === '..' || seg === '.')) return null
  return t ? `${t.replace(/\/+$/, '')}/` : ''
}
