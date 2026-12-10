# @hatchmd/search public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/search

```ts
function fold: (s: string) => string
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
function snippet: (text: string, words: string[], size?: number) => string
const STOPWORDS: Set<string>
function tokenize: (text: string, forIndex?: boolean) => string[]
```
