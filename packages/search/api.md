# @hatchmd/search public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/search

```ts
interface Filterable
  path: string
  name: string
  title: string
  tags: readonly string[]
  frontmatter: Readonly<Record<string, unknown>>
  text: string
function fold: (s: string) => string
function hasFilters: (parts: readonly search/query:QueryPart[]) => boolean
function hasTag: (tags: readonly string[], tag: string, prefix?: boolean) => boolean
function matchesFilters: (parts: readonly search/query:QueryPart[], note: search/query:Filterable) => boolean
function parseQuery: (query: string, isProperty?: (key: string) => boolean) => search/query:QueryPart[]
interface QueryPart
  kind: search/query:QueryPartKind
  start: number
  end: number
  key?: string | undefined
  value: string
  not: boolean
  prefix?: boolean | undefined
type QueryPartKind = search/query:QueryPartKind
function rankingText: (parts: readonly search/query:QueryPart[]) => string
interface SearchDoc
  id: string
  title: string
  body: string
  tags?: string[] | undefined
  path?: string | undefined
interface SearchHit
  id: string
  score: number
  words: string[]
class SearchIndex
  new() => search/search:SearchIndex
  size: number
  has: (id: string) => boolean
  set: (doc: search/search:SearchDoc) => void
  delete: (id: string) => void
  clear: () => void
  warm: (count?: number) => boolean
  flush: () => void
  search: (query: string, opts?: search/search:SearchOptions) => search/search:SearchHit[]
interface SearchOptions
  limit?: number | undefined
  only?: ((id: string) => boolean) | undefined
function snippet: (text: string, words: string[], size?: number) => string
const STOPWORDS: Set<string>
function tokenize: (text: string, forIndex?: boolean) => string[]
```
