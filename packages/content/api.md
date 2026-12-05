# @hatchmd/content public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/content

```ts
function content: (vault: Vault, options?: ContentOptions) => Content
interface Content
  notes: <S extends Schema = Record<never, never>>(opts?: { schema?: S; }) => Query<Data<S>>
  collection: <S extends Schema = Record<never, never>>(folder: string, opts?: { schema?: S; deep?: boolean; }) => Query<Data<S>>
  entry: <S extends Schema = Record<never, never>>(path: string, opts?: { schema?: S; }) => Entry<Data<S>> | null
  base: <S extends Schema = Record<never, never>>(path: string, opts?: { view?: string | number; schema?: S; }) => Promise<Query<Data<S>>>
interface ContentOptions
  keep?: ((path: string) => boolean) | undefined
type Data = Data<S>
interface Entry
  path: string
  slug: string
  title: string
  folder: string
  tags: string[]
  date: string | null
  mtime: number
  data: D
  problems: string[]
  body: () => Promise<string>
  html: (hooks?: RenderHooks) => Promise<{ html: string; headings: Heading[]; }>
type Op = (itself)
interface Page
  items: T[]
  page: number
  pages: number
  total: number
class Query
  new<D>(source: () => Entry<D>[], steps?: Steps<D>) => Query<D>
  where: { (key: Key, value: unknown): Query<D>; (key: Key, op: Op, value?: unknown): Query<D>; }
  tagged: (tag: string) => Query<D>
  filter: (fn: (e: Entry<D>) => boolean) => Query<D>
  sort: (key: Key, dir?: "asc" | "desc") => Query<D>
  limit: (n: number) => Query<D>
  offset: (n: number) => Query<D>
  all: () => Entry<D>[]
  first: () => Entry<D> | null
  count: () => number
  paginate: (page: number, size: number) => Page<Entry<D>>
type Schema = (itself)
```
