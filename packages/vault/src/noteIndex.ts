import { type Block, type Frontmatter, type Inline, parseDocument, parseFrontmatter } from '@hatch/markdown'
import { basename, dirname, extname, joinPath, stripExt } from './fs.ts'

/**
 * What the vault knows about each note without reading it again: its title,
 * tags, headings, links and text (indexNote), and how a link finds the file it
 * points at. The Vault class in vault.ts keeps these up to date.
 */

/** One note as the vault index knows it, without reading the file again. */
export interface NoteMeta {
  /** From the top of the vault, with `.md`, no leading slash: "People/Maya Chen.md" */
  path: string
  /** File name without extension */
  name: string
  /** First H1, or the file name */
  title: string
  /** The folder it's in, "" at the top: "People" */
  folder: string
  /** Its properties, already read: `{ stage: 'lead', value: 12000, tags: ['crm'] }`. Dates and times stay text ("2026-12-01", "2026-12-09T08:14"). Empty when it has none */
  frontmatter: Frontmatter
  /** Tags from properties and the text, without `#` */
  tags: string[]
  /** Its headings in order */
  headings: { level: number; text: string }[]
  /** Raw link targets as written, e.g. "Projects/Cabin" or "site.png" */
  links: string[]
  /** Raw targets of `![[embeds]]` */
  embeds: string[]
  /** Plain text for search, without properties or Markdown. Not sent to community plugins: use `read(path)` */
  text: string
  /** Last change, in milliseconds since 1970 */
  mtime: number
  /** Size in bytes */
  size: number
}

/** What links are resolved against: the files there are, and their names */
export interface LinkIndex {
  has(path: string): boolean
  names: Map<string, string[]>
  /** The real path for a lowercased one, when there is one */
  find?(lower: string): string | undefined
}
export interface Resolved {
  path: string
  /** Found as a path from the top of the vault, relative to the linking note, or by its name alone */
  how: 'exact' | 'relative' | 'name'
}

/** lowercase file name -> paths with that name, shortest path first (like Obsidian) */
export function nameIndexOf(paths: Iterable<string>): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const p of paths) {
    // trash and config folders never satisfy a link by name
    if (p.split('/').some((seg) => seg.startsWith('.'))) continue
    const k = basename(p).toLowerCase()
    const list = m.get(k)
    if (list) list.push(p)
    else m.set(k, [p])
  }
  for (const list of m.values()) list.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)
  return m
}

export function resolveIn(index: LinkIndex, target: string, from?: string): Resolved | null {
  const clean = target.split('#')[0]!.split('^')[0]!.trim()
  if (!clean) return from ? { path: from, how: 'exact' } : null
  let decoded = clean
  try {
    decoded = decodeURI(clean)
  } catch {}
  // A dot in a note's name isn't an extension: [[Next.js Glossary]] and [[page.js]] are notes when no such file exists
  const candidates = extname(decoded) !== '' && !decoded.endsWith('.md') ? [decoded, `${decoded}.md`] : decoded.endsWith('.md') ? [decoded] : [`${decoded}.md`, decoded]
  const fromDir = from ? dirname(from) : ''
  for (const c of candidates) {
    if (index.has(c)) return { path: c, how: 'exact' }
    const rel = joinPathSafe(fromDir, c)
    if (rel && index.has(rel)) return { path: rel, how: 'relative' }
  }
  // A target with a folder in it is a path, and paths match whatever the capitals (as on macOS and Windows)
  if (decoded.includes('/') && index.find) {
    for (const c of candidates) {
      const exact = index.find(c.toLowerCase())
      if (exact && index.has(exact)) return { path: exact, how: 'exact' }
      const rel = joinPathSafe(fromDir, c)
      const near = rel ? index.find(rel.toLowerCase()) : undefined
      if (near && index.has(near)) return { path: near, how: 'relative' }
    }
  }
  for (const c of candidates) {
    const match = index.names.get(basename(c).toLowerCase())?.[0]
    if (match) return { path: match, how: 'name' }
  }
  return null
}

/** The path from a folder to a file, with `../` where it has to go up */
export function relativePath(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split('/') : []
  const b = to.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  return '../'.repeat(a.length - i) + b.slice(i).join('/')
}

/** A character as a %XX escape, for link targets */
export const escapeChar = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`

/** A note's index entry at a new path. Its text is the same, so nothing is read again. */
export function rehome(meta: NoteMeta, path: string): NoteMeta {
  const name = basename(stripExt(path))
  const h1 = meta.headings.find((h) => h.level === 1)
  return { ...meta, path, name, folder: dirname(path), title: typeof meta.frontmatter.title === 'string' ? meta.frontmatter.title : h1?.text.trim() || name }
}

function joinPathSafe(dir: string, p: string): string | null {
  try {
    return joinPath(dir, p)
  } catch {
    return null
  }
}

export function sanitizeName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|#^[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A [[link]] written in a property (`parent: "[[Roof]]"`), as Obsidian reads them */
const LINK_IN_PROPERTY = /(?<!!)\[\[([^\]|\n]+?)(?:\|[^\]\n]*)?\]\]/g
const PICTURE_IN_BLOCK = /\[\[([^\]|#\n]+?\.(?:png|jpe?g|gif|webp|svg|avif|bmp))(?:\|[^\]\n]*)?\]\]/gi

/** Build index metadata for one note. */
export function indexNote(path: string, src: string, mtime: number, size: number): NoteMeta {
  const doc = parseDocument(src)
  const frontmatter = parseFrontmatter(doc.frontmatter)
  const links: string[] = []
  const embeds: string[] = []
  const headings: { level: number; text: string }[] = []
  const textParts: string[] = []
  const tags = new Set<string>()

  const fmTags = frontmatter.tags ?? frontmatter.tag
  for (const t of Array.isArray(fmTags) ? fmTags : typeof fmTags === 'string' ? fmTags.split(/[,\s]+/) : []) {
    if (t !== null && String(t).trim()) tags.add(String(t).replace(/^#/, ''))
  }

  // Links in properties count like links in the text: backlinks find them and renames fix them
  const propertyLinks = (v: unknown): void => {
    if (Array.isArray(v)) for (const x of v) propertyLinks(x)
    else if (typeof v === 'string' && v.includes('[[')) for (const m of v.matchAll(LINK_IN_PROPERTY)) links.push(m[1]!.trim())
  }
  for (const v of Object.values(frontmatter)) propertyLinks(v)

  const inlineText = (nodes: Inline[]): string =>
    nodes
      .map((n) => {
        if (n.type === 'text') {
          if (!n.marks.some((m) => m.type === 'code')) for (const m of n.text.matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)) if (/\D/.test(m[1]!)) tags.add(m[1]!)
          for (const m of n.marks) if (m.type === 'link' && !/^[a-z]+:/i.test(m.href)) links.push(m.href)
          return n.text
        }
        if (n.type === 'wikilink') {
          // In a table the alias pipe is escaped (`[[Note\|alias]]`): the backslash is not part of the name
          ;(n.embed ? embeds : links).push(n.target.replace(/\\$/, ''))
          return n.alias ?? n.target
        }
        if (n.type === 'image') {
          if (!/^[a-z]+:/i.test(n.src)) embeds.push(n.src)
          return n.alt
        }
        return ' '
      })
      .join('')

  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      switch (b.type) {
        case 'paragraph':
          textParts.push(inlineText(b.content))
          break
        case 'heading': {
          const t = inlineText(b.content)
          headings.push({ level: b.level, text: t })
          textParts.push(t)
          break
        }
        case 'quote':
          if (b.callout?.title) textParts.push(b.callout.title)
          walk(b.children)
          break
        case 'list':
          for (const it of b.items) walk(it.children)
          break
        case 'code':
          // Components name pictures as "[[photo.png]]" in their YAML: those count as used
          if (b.lang) for (const m of b.text.matchAll(PICTURE_IN_BLOCK)) embeds.push(m[1]!)
          textParts.push(b.text)
          break
        case 'math':
          textParts.push(b.text)
          break
        case 'raw':
          textParts.push(b.text.replace(/[|<>-]/g, ' '))
          break
        case 'table':
          for (const row of b.rows) textParts.push(row.map((c) => inlineText(c)).join('  '))
          break
        case 'hr':
          break
      }
    }
  }
  walk(doc.blocks.map((b) => b.block))

  const name = basename(stripExt(path))
  const h1 = headings.find((h) => h.level === 1)
  return {
    path,
    name,
    title: typeof frontmatter.title === 'string' ? frontmatter.title : h1?.text.trim() || name,
    folder: dirname(path),
    frontmatter,
    tags: [...tags],
    headings,
    links,
    embeds,
    text: textParts.join('\n'),
    mtime,
    size,
  }
}

/** Apply `fn` to the parts of Markdown that are not fenced code, math blocks or inline code. */
export function mapOutsideCode(text: string, fn: (s: string) => string): string {
  const lines = text.split('\n')
  let fence: string | null = null
  let out = ''
  let buf = ''
  const flush = () => {
    out += buf.replace(/(`+)[^`]*?\1|[^`]+|`+/g, (m) => (m.startsWith('`') ? m : fn(m)))
    buf = ''
  }
  lines.forEach((line, i) => {
    const nl = i < lines.length - 1 ? '\n' : ''
    const marker = /^ {0,3}(`{3,}|~{3,}|\$\$)/.exec(line)?.[1]
    if (fence) {
      out += line + nl
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && (fence !== '$$' || marker === '$$')) fence = null
      return
    }
    if (marker && !(marker === '$$' && line.trim().length > 2 && line.trim().endsWith('$$'))) {
      flush()
      fence = marker
      out += line + nl
      return
    }
    buf += line + nl
  })
  flush()
  return out
}
