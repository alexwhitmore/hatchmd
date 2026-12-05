import { operationMarkdown, operations, overviewMarkdown, tagOrder } from './markdown.ts'
import type { Language } from './samples.ts'
import { oneLine, type Spec } from './spec.ts'

// A whole API reference as notes: an overview, then a folder per tag with a page per operation, numbered so the
// sidebar keeps the spec's order. A docs site reads them like any other notes, so search, llms.txt, the .md copy of
// each page and the sidebar need nothing of their own

export interface ReferencePage {
  /** Vault path, under the reference's folder */
  path: string
  /** The note: front matter and Markdown */
  text: string
  /** "GET /users/{id}" for an operation's page, null for the overview */
  operation: string | null
}

export interface ReferenceOptions {
  /** The vault folder the pages go in, like "Acme docs/API reference" */
  folder: string
  /** The overview's title. Default: the spec's own title, else "API reference" */
  title?: string
  languages?: Language[]
  /** Base addresses readers call, in place of the spec's servers */
  servers?: string[]
  /** Operations ("GET /path") that a note of the site's own already shows: no page is made for them */
  skip?: Set<string>
  /** Filled with operations whose page couldn't be written */
  skipped?: string[]
}

/** "Change a site's title" -> change-a-sites-title */
const slugOf = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '') || 'endpoint'

/** A folder name that's safe on every file system */
const folderName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Other'

/** Front matter as YAML: strings in double quotes, which JSON writes in a form YAML reads */
const front = (fields: Record<string, string | number | boolean | undefined>) =>
  `---\n${Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(
      ([k, v]) =>
        `${k}: ${
          typeof v === 'string'
            ? JSON.stringify(v)
                .replace(/\u2028/g, '\\u2028')
                .replace(/\u2029/g, '\\u2029')
            : v
        }`,
    )
    .join('\n')}\n---\n`

/** A table for each tag: the endpoint, then a link to its page */
const table = (lines: string[]) => (lines.length ? ['| Endpoint | What it does |', '| --- | --- |', ...lines].join('\n') : '')

/** Every page of the reference */
export function referencePages(spec: Spec, o: ReferenceOptions): ReferencePage[] {
  const base = o.folder.replace(/\/+$/, '')
  const ops = operations(spec).filter((r) => !o.skip?.has(`${r.method.toUpperCase()} ${r.path}`))
  const tags = tagOrder(spec, ops)
  const folderOf = new Map(tags.map((t, i) => [t.name, `${base}/${i + 1} ${folderName(t.label)}`]))
  const taken = new Set<string>()
  const pages: ReferencePage[] = []
  const linked: { tag: string | null; line: string }[] = []
  ops.forEach((r, i) => {
    const dir = (r.tag && folderOf.get(r.tag)) || base
    // An operation id is stable when the summary is reworded, so links to the page keep working. "sites.update"
    // under Sites is just "update"
    const id = typeof r.op.operationId === 'string' ? r.op.operationId.trim() : ''
    const tagSlug = r.tag ? slugOf(r.tag) : ''
    let slug = id ? slugOf(id.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[._/]+/g, '-')) : slugOf(r.title)
    if (tagSlug && slug.startsWith(`${tagSlug}-`) && slug.length > tagSlug.length + 1) slug = slug.slice(tagSlug.length + 1)
    let path = `${dir}/${slug}.md`
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${dir}/${slug}-${n}.md`
    taken.add(path.toLowerCase())
    const operation = `${r.method.toUpperCase()} ${r.path}`
    // One operation the writer can't read (a spec is someone else's input) is left out, and the rest still come
    let body: string | null
    try {
      body = operationMarkdown(spec, r.method, r.path, { languages: o.languages, server: o.servers?.[0], shown: '' })
    } catch {
      body = null
    }
    if (!body) {
      o.skipped?.push(operation)
      return
    }
    pages.push({
      path,
      operation,
      text: `${front({ title: r.title, method: r.method.toUpperCase(), openapi: operation, order: i + 1, deprecated: r.op.deprecated || undefined })}\n${body}\n`,
    })
    linked.push({ tag: r.tag, line: `| \`${operation}\` | [[${path}\\|${r.title.replace(/[[\]|]/g, ' ')}]] |` })
  })
  // The overview: what the API is, then every endpoint by tag
  const groups = [
    table(linked.filter((l) => !l.tag).map((l) => l.line)),
    ...tags.map((t) => {
      const lines = linked.filter((l) => l.tag === t.name).map((l) => l.line)
      return lines.length ? [`### ${t.label}`, t.description ? oneLine(t.description) : '', table(lines)].filter(Boolean).join('\n\n') : ''
    }),
  ].filter(Boolean)
  const intro = overviewMarkdown(spec, { servers: o.servers })
  const title = o.title || oneLine(spec.info?.title) || 'API reference'
  pages.unshift({
    path: `${base}/index.md`,
    operation: null,
    text: `${front({ title, order: 0, sidebar_title: 'Overview' })}\n${[intro, groups.length ? `## Endpoints\n\n${groups.join('\n\n')}` : ''].filter(Boolean).join('\n\n')}\n`,
  })
  return pages
}
