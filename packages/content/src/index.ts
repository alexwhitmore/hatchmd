/**
 * Typed queries over a vault, for sites, kits, the chat and MCP:
 *
 *   const posts = content(vault)
 *     .collection('Blog', { schema: { date: 'date', draft: 'checkbox' } })
 *     .where('draft', '!=', true)
 *     .sort('date', 'desc')
 *     .limit(10)
 *     .all()
 *
 * Properties come back as their type wants them: the schema's, else the
 * vault's declared type (.obsidian/types.json), else as written. A value that
 * can't be its schema type is null, and its key is listed in `problems`.
 */
import { type BaseContext, type FileInfo, parseBase, runView, vaultFiles, views } from '@hatch/bases'
import { coerceProperty, type Frontmatter, type FrontmatterValue, type PropertyType, type PropertyTypes } from '@hatch/markdown'
import { type Heading, markdownToHtml, PLAIN_HOOKS, type RenderHooks, slugify } from '@hatch/text'
import type { NoteMeta, Vault } from '@hatch/vault'

export type Schema = Record<string, PropertyType>
type ValueOf<T extends PropertyType> = T extends 'number' ? number : T extends 'checkbox' ? boolean : T extends 'multitext' | 'tags' | 'aliases' ? string[] : string
/** A schema's properties as TypeScript sees them. Any can be missing (null) */
export type Data<S extends Schema> = {
  [K in keyof S]: ValueOf<S[K]> | null
} & Record<string, FrontmatterValue | undefined>

export interface Entry<D = Record<string, FrontmatterValue | undefined>> {
  path: string
  /** The file name as a URL part: "Cabin roof.md" is "cabin-roof" */
  slug: string
  title: string
  folder: string
  tags: string[]
  /** The `date` (or `created`) property, or a daily note's name, as YYYY-MM-DD */
  date: string | null
  mtime: number
  /** Properties, typed */
  data: D
  /** Properties that didn't fit their schema type (they're null in data) */
  problems: string[]
  /** The Markdown after the properties block */
  body(): Promise<string>
  /** The body as HTML, with its headings */
  html(hooks?: RenderHooks): Promise<{ html: string; headings: Heading[] }>
}

export type Op = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'contains' | 'in' | 'exists'
type Key = 'title' | 'path' | 'date' | 'mtime' | (string & {})

export interface ContentOptions {
  /** Only these notes are seen at all (a site passes its published ones) */
  keep?: (path: string) => boolean
}

export interface Page<T> {
  items: T[]
  page: number
  pages: number
  total: number
}

const DATE = /^\d{4}-\d{2}-\d{2}/
const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

/** The value a query compares for a key: the fields every entry has, else a property */
const FIELDS = new Set(['title', 'path', 'date', 'mtime', 'slug', 'folder', 'tags'])
function field(e: Entry<Record<string, unknown>>, key: Key): unknown {
  return FIELDS.has(key) ? e[key as 'title'] : e.data[key]
}

/** A value as text, for comparing: lists by their items */
const asText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) ? v.map(asText).join(', ') : JSON.stringify(v))

const none = (v: unknown) => v === null || v === undefined || v === ''

/** Order for sorting: numbers and dates as such, text the way people read it, empty last */
function compare(a: unknown, b: unknown): number {
  if (none(a) || none(b)) return none(a) === none(b) ? 0 : none(a) ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return asText(a).localeCompare(asText(b), undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

function test(v: unknown, op: Op, want: unknown): boolean {
  const list = Array.isArray(v) ? v : null
  const same = (x: unknown) => (typeof x === 'string' && typeof want === 'string' ? x.toLowerCase() === want.toLowerCase() : x === want)
  switch (op) {
    case 'exists':
      return v !== null && v !== undefined && v !== '' && !(list && !list.length)
    case '=':
      return list ? list.some(same) : same(v)
    case '!=':
      return list ? !list.some(same) : !same(v)
    case 'contains':
      if (list) return list.some(same)
      return typeof v === 'string' && typeof want === 'string' && v.toLowerCase().includes(want.toLowerCase())
    case 'in':
      return Array.isArray(want) && (list ? list.some((x) => want.some((w) => compare(x, w) === 0)) : want.some((w) => compare(v, w) === 0))
    case '<':
    case '<=':
    case '>':
    case '>=': {
      if (v === null || v === undefined || v === '' || list) return false
      const c = compare(v, want)
      return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0
    }
  }
}

interface Steps<D> {
  filters: ((e: Entry<D>) => boolean)[]
  sorts: { key: Key; dir: 1 | -1 }[]
  skip: number
  take: number | null
}

const OPS: readonly string[] = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'exists']

/** A query. Each call returns a new one, so a base query can be shared and narrowed */
export class Query<D> {
  constructor(
    private readonly source: () => Entry<D>[],
    private readonly steps: Steps<D> = {
      filters: [],
      sorts: [],
      skip: 0,
      take: null,
    },
  ) {}

  private with(patch: Partial<Steps<D>>): Query<D> {
    return new Query(this.source, { ...this.steps, ...patch })
  }

  /** Keep entries whose key equals a value (lists: contain it), or compare with an operator */
  where(key: Key, value: unknown): Query<D>
  where(key: Key, op: Op, value?: unknown): Query<D>
  where(key: Key, ...args: unknown[]): Query<D> {
    const [op, want] = args.length >= 2 || args[0] === 'exists' ? [args[0] as Op, args[1]] : ['=' as Op, args[0]]
    if (!OPS.includes(op)) throw new Error(`Unknown comparison "${String(op)}"`)
    return this.filter((e) => test(field(e as Entry<Record<string, unknown>>, key), op, want))
  }

  /** Keep entries with this tag (or one inside it: "work" keeps "work/urgent") */
  tagged(tag: string): Query<D> {
    const t = tag.replace(/^#/, '').toLowerCase()
    return this.filter((e) => e.tags.some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(`${t}/`)))
  }

  filter(fn: (e: Entry<D>) => boolean): Query<D> {
    return this.with({ filters: [...this.steps.filters, fn] })
  }

  /** Sort by a key. Several calls sort by the first, then the next */
  sort(key: Key, dir: 'asc' | 'desc' = 'asc'): Query<D> {
    return this.with({
      sorts: [...this.steps.sorts, { key, dir: dir === 'desc' ? -1 : 1 }],
    })
  }

  limit(n: number): Query<D> {
    return this.with({ take: Math.max(0, Math.floor(n)) })
  }

  offset(n: number): Query<D> {
    return this.with({ skip: Math.max(0, Math.floor(n)) })
  }

  private matching(): Entry<D>[] {
    const { filters, sorts } = this.steps
    const out = this.source().filter((e) => filters.every((f) => f(e)))
    if (!sorts.length) return out
    return out.toSorted((a, b) => {
      for (const s of sorts) {
        const av = field(a as Entry<Record<string, unknown>>, s.key)
        const bv = field(b as Entry<Record<string, unknown>>, s.key)
        // Empty values go last whichever way it sorts
        const c = none(av) || none(bv) ? compare(av, bv) : compare(av, bv) * s.dir
        if (c) return c
      }
      return a.path.localeCompare(b.path)
    })
  }

  all(): Entry<D>[] {
    const { skip, take } = this.steps
    const out = this.matching()
    return out.slice(skip, take === null ? undefined : skip + take)
  }

  first(): Entry<D> | null {
    return this.limit(1).all()[0] ?? null
  }

  count(): number {
    return this.matching().length
  }

  /** One page of results, counted from 1 */
  paginate(page: number, size: number): Page<Entry<D>> {
    const per = Math.max(1, Math.floor(size))
    const all = this.matching()
    const pages = Math.max(1, Math.ceil(all.length / per))
    const p = Math.min(Math.max(1, Math.floor(page) || 1), pages)
    return {
      items: all.slice((p - 1) * per, p * per),
      page: p,
      pages,
      total: all.length,
    }
  }
}

export interface Content {
  /** Every note */
  notes<S extends Schema = Record<never, never>>(opts?: { schema?: S }): Query<Data<S>>
  /** Notes in a folder, and in folders inside it unless deep is false */
  collection<S extends Schema = Record<never, never>>(folder: string, opts?: { schema?: S; deep?: boolean }): Query<Data<S>>
  /** One note by path, or null */
  entry<S extends Schema = Record<never, never>>(path: string, opts?: { schema?: S }): Entry<Data<S>> | null
  /**
   * The notes a collection (.base) view lists, in its order: its filters,
   * sorts and limit, by view name or index. Narrow them further with the query.
   */
  base<S extends Schema = Record<never, never>>(path: string, opts?: { view?: string | number; schema?: S }): Promise<Query<Data<S>>>
}

export function content(vault: Vault, options: ContentOptions = {}): Content {
  const keep = options.keep ?? (() => true)
  const visible = (n: NoteMeta) => !n.path.split('/').some((s) => s.startsWith('.')) && keep(n.path)

  const entryOf = <S extends Schema>(n: NoteMeta, schema: S | undefined, declared: PropertyTypes): Entry<Data<S>> => {
    const data: Record<string, FrontmatterValue | undefined> = {}
    const problems: string[] = []
    const fm: Frontmatter = n.frontmatter
    for (const [k, v] of Object.entries(fm)) {
      const type = schema?.[k] ?? declared[k]
      if (!type) {
        data[k] = v
        continue
      }
      const c = coerceProperty(v, type)
      if (c.ok) data[k] = c.value
      else if (schema?.[k]) {
        data[k] = null
        problems.push(k)
      } else data[k] = v
    }
    // Every schema key is there, null when the note doesn't have it
    for (const k of Object.keys(schema ?? {})) if (!(k in data)) data[k] = null
    const dateProp = [fm.date, fm.created].find((v) => typeof v === 'string' && DATE.test(v)) as string | undefined
    const body = async () => (await vault.read(n.path)).replace(FRONTMATTER, '')
    return {
      path: n.path,
      slug: slugify(n.name),
      title: n.title,
      folder: n.folder,
      tags: n.tags,
      date: dateProp?.slice(0, 10) ?? (/^\d{4}-\d{2}-\d{2}$/.test(n.name) ? n.name : null),
      mtime: n.mtime,
      data: data as Data<S>,
      problems,
      body,
      html: async (hooks = PLAIN_HOOKS) => markdownToHtml(await body(), hooks),
    }
  }

  /** Entries are made when a query runs, from the vault as it is then */
  const source =
    <S extends Schema>(schema: S | undefined, pick: (n: NoteMeta) => boolean) =>
    () => {
      const declared = vault.propertyTypes()
      return vault
        .allNotes()
        .filter((n) => visible(n) && pick(n))
        .map((n) => entryOf(n, schema, declared))
    }

  return {
    notes: (opts) => new Query(source(opts?.schema, () => true)),
    collection: (folder, opts) => {
      const f = folder.replace(/^\/+|\/+$/g, '')
      const deep = opts?.deep ?? true
      return new Query(source(opts?.schema, (n) => !f || n.folder === f || (deep && n.folder.startsWith(`${f}/`))))
    },
    entry: (path, opts) => {
      const n = vault.get(path)
      return n && visible(n) ? entryOf(n, opts?.schema, vault.propertyTypes()) : null
    },
    base: async (path, opts) => {
      const doc = parseBase(await vault.read(path))
      const all = views(doc)
      const want = opts?.view
      const index = typeof want === 'number' ? want : want ? all.findIndex((v) => v.name.toLowerCase() === want.toLowerCase()) : 0
      if (index < 0 || index >= all.length) throw new Error(`${path} has no view called "${String(want)}"`)
      // The view sees only the notes this content can (a site's published ones)
      const files: FileInfo[] = vaultFiles(vault)
        .filter((f) => keep(f.path))
        .map((f) => ({
          ...f,
          links: f.links.filter(keep),
          embeds: f.embeds.filter(keep),
        }))
      const ctx: BaseContext = {
        files,
        self: files.find((f) => f.path === path) ?? null,
        resolve: (t, from) => {
          const p = vault.resolveLink(t, from)
          return p && keep(p) ? p : null
        },
        backlinks: (p) =>
          vault
            .backlinks(p)
            .map((b) => b.note.path)
            .filter(keep),
      }
      const paths = runView(doc, index, ctx).rows.map((r) => r.file.path)
      const order = new Map(paths.map((p, i) => [p, i]))
      // Kept in the view's order until the query sorts them some other way
      return new Query(() => {
        const declared = vault.propertyTypes()
        return paths
          .map((p) => vault.get(p))
          .filter((n): n is NoteMeta => !!n && visible(n))
          .map((n) => entryOf(n, opts?.schema, declared))
          .toSorted((a, b) => order.get(a.path)! - order.get(b.path)!)
      })
    },
  }
}
