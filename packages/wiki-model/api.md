# @hatchmd/wiki-model public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/wiki-model

```ts
interface Collection
  folder: string
  name: string
  overview: string
  icon: string | null
  color: string | null
  pinned: string[]
  sort: "title" | "manual" | "updated"
class Inbox
  new(wiki: wiki-model/wiki:Wiki, now: () => Date, changed: () => void) => wiki-model/inbox:Inbox
  forget: () => void
  follows: (me: string) => Promise<string[]>
  setFollow: (me: string, path: string, on: boolean) => Promise<void>
  followed: (path: string, follows: readonly string[]) => boolean
  followAlong: (me: string, path: string) => Promise<void>
  markRead: (me: string, at?: Date) => Promise<void>
  items: (me: string, editsOf?: (path: string, since: number) => Promise<wiki-model/inbox:PageEdit[]>) => Promise<wiki-model/inbox:InboxItem[]>
interface InboxItem
  kind: "edit" | "comment" | "mention" | "reply"
  path: string
  thread?: string | undefined
  by: string
  at: string
  text?: string | undefined
  unread: boolean
interface Page
  path: string
  title: string
  icon: string | null
  collection: string
  parents: { path: string; title: string; }[]
  draft: boolean
  archived: string | null
  createdBy: string | null
  created: string | null
  mtime: number
  fullWidth: boolean
  template: boolean
  public: boolean
interface PageEdit
  at: number
  by: string
interface PageNode
  path: string
  title: string
  icon: string | null
  children: wiki-model/wiki:PageNode[]
interface Place
  before?: string | undefined
  after?: string | undefined
function starterWiki: (today?: Date) => Record<string, string>
const TEMPLATES: "Templates"
const TRASH: ".trash"
interface Trashed
  id: string
  path: string
  title: string
  at: string
  by: string
  children: number
class Wiki
  new(vault: vault/vault:Vault, now?: () => Date) => wiki-model/wiki:Wiki
  synced: Promise<unknown>
  readonly notes: team-model/notes:Notes
  readonly comments: comments/book:CommentBook
  readonly inbox: wiki-model/inbox:Inbox
  readonly vault: vault/vault:Vault
  collections: () => wiki-model/wiki:Collection[]
  collection: (folder: string) => wiki-model/wiki:Collection | null
  children: (parent: string, me?: string | null) => wiki-model/wiki:PageNode[]
  page: (path: string) => wiki-model/wiki:Page | null
  publicPages: () => wiki-model/wiki:Page[]
  setPublic: (path: string, on: boolean, withPages?: boolean) => Promise<void>
  pages: () => vault/noteIndex:NoteMeta[]
  recent: (me: string | null, limit?: number) => vault/noteIndex:NoteMeta[]
  drafts: (me: string) => vault/noteIndex:NoteMeta[]
  archived: () => vault/noteIndex:NoteMeta[]
  templates: () => vault/noteIndex:NoteMeta[]
  backlinks: (path: string) => vault/noteIndex:NoteMeta[]
  resolve: (target: string, from?: string) => string | null
  info: () => { name: string; members: string[]; }
  search: (query: string, o?: { me?: string | null; collection?: string; archived?: boolean; limit?: number; }) => wiki-model/wiki:WikiHit[]
  createCollection: (name: string, props?: { icon?: string; color?: string; }) => Promise<wiki-model/wiki:Collection>
  addMember: (name: string) => Promise<string>
  createPage: (parent: string, o: { title?: string; by: string; draft?: boolean; template?: string; body?: string; }) => Promise<string>
  setProps: (path: string, patch: Record<string, markdown/frontmatter:FrontmatterValue | undefined>) => Promise<void>
  publish: (path: string) => Promise<void>
  archive: (path: string) => Promise<void>
  unarchive: (path: string) => Promise<void>
  rename: (path: string, title: string) => Promise<string>
  move: (path: string, parent: string, at?: wiki-model/wiki:Place) => Promise<string>
  nudge: (path: string, by: -1 | 1, me?: string | null) => Promise<void>
  duplicate: (path: string, o: { by: string; children?: boolean; }) => Promise<string>
  saveAsTemplate: (path: string) => Promise<string>
  trash: (path: string, by: string) => Promise<wiki-model/wiki:Trashed>
  trashed: () => Promise<wiki-model/wiki:Trashed[]>
  restore: (id: string) => Promise<string>
  deleteForever: (id: string) => Promise<void>
  emptyOld: () => Promise<number>
  whereNow: (p: string) => string | null
  stars: (me: string) => Promise<string[]>
  setStar: (me: string, path: string, on: boolean) => Promise<void>
  setPinned: (path: string, on: boolean) => Promise<void>
  onChange: (fn: () => void) => () => void
  forget: () => void
const WIKI_NOTE: "Wiki.md"
interface WikiHit
  path: string
  title: string
  snippet: string
  collection: string
  archived: boolean
  draft: boolean
interface WikiTool
  name: string
  title: string
  description: string
  input: S
  readOnly: boolean
  run: (args: zod:infer<zod:ZodObject<S>>) => Promise<unknown>
function wikiTools: (wiki: wiki-model/wiki:Wiki, as?: string) => wiki-model/agent:WikiTool[]
```
