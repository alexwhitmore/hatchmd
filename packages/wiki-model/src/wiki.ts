import type { FrontmatterValue } from '@hatch/markdown'
import { CommentBook, moveComments, moveCommentsMany, removeComments, restoreComments } from '@hatch/comments'
import { list, Notes, retitle, setProps, str } from '@hatch/team-model'
import { Inbox } from './inbox.ts'
import { basename, dirname, fillTemplate, isHiddenPath, joinPath, type NoteMeta, pagesOf, sanitizeName, stripExt, type Vault } from '@hatch/vault'

/** Templates live here, as Hatch's notes app keeps them: a new page can start from any of them */
export const TEMPLATES = 'Templates'
/** Pages put in the trash, kept 30 days. Hidden, so they're never in search, links or the tree, as Obsidian's own trash */
export const TRASH = '.trash'
/** In each trashed page's folder: where it was and who trashed it */
const ITEM = 'item.json'
/** A trash folder's name as `trash` makes it: never a path that could leave .trash */
const isTrashId = (id: string) => /^[a-z0-9]{6,40}$/.test(id)
/** Each person's starred pages, one hidden file per person */
const STARS = '.hatch/wiki/stars'
/** The guide agents read before working in the wiki */
export const WIKI_NOTE = 'Wiki.md'
const TRASH_DAYS = 30

export interface Collection {
  /** The folder its pages are in, at the top of the vault */
  folder: string
  name: string
  /** The page that describes it, next to the folder (`Engineering.md` for `Engineering/`) */
  overview: string
  icon: string | null
  color: string | null
  /** Pages pinned to the top of its page, by path */
  pinned: string[]
  /** How its pages are listed: by hand (drag), by title, or newest first */
  sort: 'manual' | 'title' | 'updated'
}

export interface PageNode {
  path: string
  title: string
  icon: string | null
  children: PageNode[]
}

export interface Page {
  path: string
  title: string
  icon: string | null
  /** The collection it's in, by folder */
  collection: string
  /** The pages above it, top first, the collection not included */
  parents: { path: string; title: string }[]
  draft: boolean
  /** When it was archived, as YYYY-MM-DD */
  archived: string | null
  createdBy: string | null
  created: string | null
  /** Last changed, in ms */
  mtime: number
  fullWidth: boolean
  template: boolean
  /** On the web: `publish: true`, as every Hatch site reads it. A draft never is */
  public: boolean
}

export interface WikiHit {
  path: string
  title: string
  snippet: string
  collection: string
  archived: boolean
  draft: boolean
}

/** Where a moved page goes among its new siblings: just before or after one of them */
export interface Place {
  before?: string
  after?: string
}

export interface Trashed {
  id: string
  /** Where it was */
  path: string
  title: string
  at: string
  by: string
  /** How many pages under it went with it */
  children: number
}

const isNote = (p: string) => p.endsWith('.md')
const titleOf = (p: string) => basename(stripExt(p))
const pad = (n: number) => String(n).padStart(2, '0')
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const truthy = (v: FrontmatterValue | undefined) => v === true || v === 'true' || v === 'yes'
const num = (v: FrontmatterValue | undefined) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() && !Number.isNaN(Number(v)) ? Number(v) : null)
/** A page's sub-pages folder and its pictures folder, which go where the page goes */
const companions = (from: string, to: string): [string, string][] => [
  [pagesOf(from), pagesOf(to)],
  [`${pagesOf(from)}.assets`, `${pagesOf(to)}.assets`],
]
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/**
 * A team wiki over a Hatch vault: collections are the folders at the top,
 * pages are notes, and a page's sub-pages live in a folder with its name next
 * to it (`Engineering/Setup.md`, `Engineering/Setup/Laptop.md`), the same
 * layout the notes app and Team use. What a page is (draft, archived, its
 * icon, its place among its siblings) is in its properties, so an agent with
 * only the files, or Obsidian, sees and changes the same thing.
 *
 * Holds no state of its own beyond caches: reads come from the vault's index,
 * writes go through the vault, so sync, search and backlinks see them.
 */
export class Wiki {
  /** Done once the index matches the disk; creates and moves wait for it (see Team.synced) */
  synced: Promise<unknown> = Promise.resolve()
  readonly notes: Notes
  /** Each page's comment threads, beside the vault as the notes app keeps them */
  readonly comments: CommentBook
  /** What each person follows, and their mentions, replies and changes to what they follow */
  readonly inbox: Inbox
  constructor(
    readonly vault: Vault,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.notes = new Notes(vault, now)
    this.comments = new CommentBook(vault.fs)
    this.inbox = new Inbox(this, now, () => this.changed())
  }

  // -- reading --------------------------------------------------------------

  /** The collections, in the order the wiki's guide note lists them, then by name */
  collections(): Collection[] {
    const order = list(this.vault.get(WIKI_NOTE)?.frontmatter.collections)
    const folders = this.vault.folders().filter((f) => !f.includes('/') && !isHiddenPath(f) && f !== TEMPLATES)
    return folders
      .map((folder) => this.collection(folder)!)
      .sort((a, b) => {
        const ia = order.indexOf(a.name)
        const ib = order.indexOf(b.name)
        return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib) || a.name.localeCompare(b.name)
      })
  }

  collection(folder: string): Collection | null {
    const name = folder.split('/')[0]!
    if (!name || !this.vault.hasFolder(name)) return null
    const overview = `${name}.md`
    const fm = this.vault.get(overview)?.frontmatter ?? {}
    const sort = str(fm.sort)
    return {
      folder: name,
      name,
      overview,
      icon: str(fm.icon),
      color: str(fm.color),
      pinned: list(fm.pinned).flatMap((t) => this.resolve(t, overview) ?? []),
      sort: sort === 'title' || sort === 'updated' ? sort : 'manual',
    }
  }

  /** A page's sub-pages, or a collection's top pages. Drafts are left out unless they're `me`'s, archived pages always */
  children(parent: string, me: string | null = null): PageNode[] {
    const folder = parent.endsWith('.md') ? pagesOf(parent) : parent
    const sort = this.collection(folder)?.sort ?? 'manual'
    return this.vault
      .allNotes()
      .filter((n) => n.folder === folder && this.listed(n, me))
      .sort((a, b) => this.compare(a, b, sort))
      .map((n) => ({ path: n.path, title: n.name, icon: str(n.frontmatter.icon), children: this.children(n.path, me) }))
  }

  /** Whether a page shows in the tree: not archived, and not someone else's draft */
  private listed(n: NoteMeta, me: string | null): boolean {
    const fm = n.frontmatter
    if (str(fm.archived) || truthy(fm.archived)) return false
    return str(fm.status) !== 'draft' || this.mine(n, me)
  }

  private mine(n: NoteMeta, me: string | null): boolean {
    return !!me && str(n.frontmatter.createdBy)?.toLowerCase() === me.toLowerCase()
  }

  private compare(a: NoteMeta, b: NoteMeta, sort: Collection['sort']): number {
    if (sort === 'updated') return b.mtime - a.mtime
    if (sort === 'manual') {
      const oa = num(a.frontmatter.order)
      const ob = num(b.frontmatter.order)
      if (oa !== null || ob !== null) return (oa ?? 1e9) - (ob ?? 1e9) || a.name.localeCompare(b.name)
    }
    return a.name.localeCompare(b.name)
  }

  page(path: string): Page | null {
    const n = this.vault.get(path)
    if (!n || !isNote(path) || isHiddenPath(path)) return null
    const collection = path.split('/')[0]!
    if (!path.includes('/') || !this.vault.hasFolder(collection)) return null
    const fm = n.frontmatter
    const parents: Page['parents'] = []
    for (let f = n.folder; f.includes('/'); f = dirname(f)) {
      const p = `${f}.md`
      parents.unshift({ path: p, title: basename(f) })
    }
    return {
      path,
      title: n.name,
      icon: str(fm.icon),
      collection,
      parents,
      draft: str(fm.status) === 'draft',
      archived: str(fm.archived) ?? (truthy(fm.archived) ? day(new Date(n.mtime)) : null),
      createdBy: str(fm.createdBy),
      created: str(fm.created),
      mtime: n.mtime,
      fullWidth: truthy(fm.fullWidth),
      template: n.folder === TEMPLATES || n.folder.startsWith(`${TEMPLATES}/`),
      public: truthy(fm.publish),
    }
  }

  /** The pages on the web, in the order of the tree */
  publicPages(): Page[] {
    return this.pages().flatMap((n) => {
      const p = this.page(n.path)
      return p?.public && !p.draft && !p.archived ? [p] : []
    })
  }

  /** Put a page on the web, or take it off; `withPages` does the same for every page inside it */
  async setPublic(path: string, on: boolean, withPages = false): Promise<void> {
    if (on && this.page(path)?.draft) throw new Error('Publish the draft first: drafts are never on the web')
    const inside = withPages ? this.vault.folderContents(pagesOf(path)).files.filter((p) => isNote(p) && !isHiddenPath(p)) : []
    // Drafts and archived pages inside stay off the web
    for (const p of [path, ...inside.filter((p) => !on || (!this.page(p)?.draft && !this.page(p)?.archived))]) await this.setProps(p, { publish: on ? true : undefined })
  }

  /** Every page in the wiki (not templates, not the trash), newest change first */
  pages(): NoteMeta[] {
    return this.vault
      .allNotes()
      .filter((n) => n.folder.length > 0 && !isHiddenPath(n.path) && n.folder !== TEMPLATES && !n.folder.startsWith(`${TEMPLATES}/`))
      .sort((a, b) => b.mtime - a.mtime)
  }

  /** Pages changed lately, for Home. Drafts only for their writer, archived ones never */
  recent(me: string | null, limit = 20): NoteMeta[] {
    return this.pages()
      .filter((n) => this.listed(n, me))
      .slice(0, limit)
  }

  drafts(me: string): NoteMeta[] {
    return this.pages().filter((n) => str(n.frontmatter.status) === 'draft' && str(n.frontmatter.createdBy)?.toLowerCase() === me.toLowerCase())
  }

  archived(): NoteMeta[] {
    return this.pages().filter((n) => str(n.frontmatter.archived) || truthy(n.frontmatter.archived))
  }

  templates(): NoteMeta[] {
    return this.vault
      .allNotes()
      .filter((n) => n.folder === TEMPLATES || n.folder.startsWith(`${TEMPLATES}/`))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /** Pages that link here */
  backlinks(path: string): NoteMeta[] {
    return this.vault
      .backlinks(path)
      .map((b) => b.note)
      .filter((n) => !isHiddenPath(n.path))
  }

  /** A `[[link]]` or a path, as a page path */
  resolve(target: string, from?: string): string | null {
    const t = /^\[\[([^\]|#]+)/.exec(target.trim())?.[1] ?? target.trim()
    return this.vault.resolveLink(t, from)
  }

  /** The wiki's name and the people on it, from the guide note (Wiki.md). Anyone who wrote a page is on it too */
  info(): { name: string; members: string[] } {
    const fm = this.vault.get(WIKI_NOTE)?.frontmatter ?? {}
    const members = new Set(list(fm.members))
    for (const n of this.pages()) {
      const by = str(n.frontmatter.createdBy)
      if (by) members.add(by)
    }
    return { name: str(fm.name) ?? this.vault.name, members: [...members].sort((a, b) => a.localeCompare(b)) }
  }

  /**
   * Pages that match, best first: by title and text from the vault's index.
   * Archived pages only when asked, other people's drafts never, templates
   * and the trash never. `collection` keeps it to one.
   */
  search(query: string, o: { me?: string | null; collection?: string; archived?: boolean; limit?: number } = {}): WikiHit[] {
    if (!query.trim()) return []
    const limit = o.limit ?? 30
    const out: WikiHit[] = []
    for (const h of this.vault.search(query, limit * 3)) {
      const n = this.vault.get(h.path)
      const page = n ? this.page(h.path) : null
      if (!n || !page || page.template) continue
      if (o.collection && page.collection !== o.collection) continue
      if (page.archived && !o.archived) continue
      if (page.draft && !this.mine(n, o.me ?? null)) continue
      out.push({ path: h.path, title: n.name, snippet: h.snippet, collection: page.collection, archived: !!page.archived, draft: page.draft })
      if (out.length >= limit) break
    }
    return out
  }

  // -- writing --------------------------------------------------------------

  async createCollection(name: string, props: { icon?: string; color?: string } = {}): Promise<Collection> {
    await this.synced
    const folder = await this.vault.createFolder('', sanitizeName(name.trim()) || 'Untitled')
    // A note with the collection's name may be there already (Wiki.md, a loose note): its text stays
    const overview = `${folder}.md`
    if (this.vault.has(overview)) await this.setProps(overview, { icon: props.icon, color: props.color })
    else await this.vault.write(overview, setProps('', { icon: props.icon, color: props.color }))
    return this.collection(folder)!
  }

  /** Put someone on the wiki (the members list in Wiki.md). Returns the name as stored */
  async addMember(name: string): Promise<string> {
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!clean) throw new Error('A name is needed')
    await this.notes.serial(WIKI_NOTE, async () => {
      const text = await this.notes.readOrEmpty(WIKI_NOTE)
      const members = list(this.vault.get(WIKI_NOTE)?.frontmatter.members)
      if (!members.some((m) => m.toLowerCase() === clean.toLowerCase())) await this.vault.write(WIKI_NOTE, setProps(text, { members: [...members, clean] }))
    })
    return this.info().members.find((m) => m.toLowerCase() === clean.toLowerCase()) ?? clean
  }

  /**
   * A new page under a collection (by folder) or under a page (by path). It
   * goes at the end of its siblings. A draft is listed only for its writer
   * until it's published. A template's text is filled in ({{title}}, {{date}}, {{author}}).
   */
  async createPage(parent: string, o: { title?: string; by: string; draft?: boolean; template?: string; body?: string }): Promise<string> {
    await this.synced
    const folder = parent.endsWith('.md') ? pagesOf(parent) : parent
    const title = sanitizeName(o.title?.trim() ?? '') || 'Untitled'
    const path = this.vault.freePath(joinPath(folder, `${title}.md`))
    // A template's own properties (its icon) come along, and its text is filled in
    const start = o.template ? fillTemplate(await this.vault.read(o.template), { title: titleOf(path), date: this.now() }).replace(/\{\{\s*author\s*\}\}/gi, o.by) : (o.body ?? '')
    const last = this.vault
      .allNotes()
      .filter((n) => n.folder === folder)
      .reduce((m, n) => Math.max(m, num(n.frontmatter.order) ?? -1), -1)
    await this.vault.write(
      path,
      setProps(start, {
        status: o.draft ? 'draft' : undefined,
        createdBy: o.by,
        created: day(this.now()),
        order: last >= 0 ? last + 1 : undefined,
      }),
    )
    return path
  }

  /** Change a page's properties, keeping every other line of them as written. Undefined removes one */
  async setProps(path: string, patch: Record<string, FrontmatterValue | undefined>): Promise<void> {
    await this.notes.flush(path)
    await this.notes.serial(path, async () => {
      const text = await this.vault.read(path)
      const next = setProps(text, patch)
      if (next !== text) await this.vault.write(path, next)
    })
  }

  publish(path: string) {
    return this.setProps(path, { status: undefined })
  }

  /** Archived pages leave the tree and search's default view, and come back as they were */
  /** Archived pages come off the web too (and stay off when they come back) */
  archive(path: string) {
    return this.setProps(path, { archived: day(this.now()), publish: undefined })
  }
  unarchive(path: string) {
    return this.setProps(path, { archived: undefined })
  }

  /** Rename a page: links to it everywhere follow, and so do its sub-pages */
  async rename(path: string, title: string): Promise<string> {
    const clean = sanitizeName(title.trim())
    if (!clean) return path
    const to = joinPath(dirname(path), `${clean}.md`)
    if (to === path) return path
    await this.synced
    const free = to.toLowerCase() === path.toLowerCase() ? to : this.vault.freePath(to)
    await this.moveNote(path, free)
    // A heading that named the page by its old title takes the new one
    const text = await this.vault.read(free).catch(() => null)
    const next = text === null ? null : retitle(text, titleOf(path), clean)
    if (next !== null) await this.vault.write(free, next).catch(() => {})
    return free
  }

  /**
   * Move a page (and everything under it) under another page or to the top of
   * a collection. `at` puts it just before or after a sibling there; left
   * out, it goes at the end. Links follow. Returns where it is now.
   */
  async move(path: string, parent: string, at: Place = {}): Promise<string> {
    await this.synced
    const folder = parent.endsWith('.md') ? pagesOf(parent) : parent
    if (folder === pagesOf(path) || folder.startsWith(`${pagesOf(path)}/`)) throw new Error("A page can't go inside itself")
    let to = path
    if (dirname(path) !== folder) {
      to = this.vault.freePath(joinPath(folder, basename(path)))
      await this.moveNote(path, to)
    }
    await this.place(to, at)
    return to
  }

  /** A page and the pages under it, as they'd be after it goes to `to` */
  private tree(path: string, to: string): [string, string][] {
    const root = pagesOf(path)
    return [
      [path, to],
      ...this.vault
        .folderContents(root)
        .files.filter(isNote)
        .map((f): [string, string] => [f, pagesOf(to) + f.slice(root.length)]),
    ]
  }

  /** Move a page with its links, sub-pages and comments */
  private async moveNote(path: string, to: string) {
    const moves = this.tree(path, to)
    await this.notes.move(path, to)
    await moveCommentsMany(this.vault.fs, moves).catch(() => {})
  }

  /** Every page in a folder in the hand-made order, hidden ones (archived, drafts) included */
  private siblings(folder: string): NoteMeta[] {
    return this.vault
      .allNotes()
      .filter((n) => n.folder === folder)
      .sort((a, b) => this.compare(a, b, 'manual'))
  }

  /**
   * Put a page before or after a sibling by giving it an `order` between its
   * neighbours', so only that page is written and the others keep their
   * dates. When there's no room (siblings without an order yet), they're all
   * numbered once.
   */
  private async place(path: string, at: Place) {
    const folder = dirname(path)
    const rest = this.siblings(folder).filter((n) => n.path !== path)
    const anchor = at.before ?? at.after
    let i = anchor ? rest.findIndex((n) => n.path === anchor) : -1
    if (i < 0) i = rest.length
    else if (at.after) i++
    const prev = num(rest[i - 1]?.frontmatter.order)
    const next = num(rest[i]?.frontmatter.order)
    const hasPrev = i > 0
    const hasNext = i < rest.length
    let order: number | null = null
    if (!hasPrev && !hasNext) order = 0
    else if (hasPrev && !hasNext && prev !== null) order = Math.floor(prev) + 1
    else if (!hasPrev && hasNext && next !== null) order = next - 1
    else if (prev !== null && next !== null && next - prev > 1e-6) order = (prev + next) / 2
    if (order !== null) {
      if (num(this.vault.get(path)?.frontmatter.order) !== order) await this.setProps(path, { order })
      return
    }
    const all = rest.map((n) => n.path)
    all.splice(i, 0, path)
    for (const [k, p] of all.entries()) if (num(this.vault.get(p)?.frontmatter.order) !== k) await this.setProps(p, { order: k })
  }

  /** Move a page one place up or down among the pages next to it (the ones `me` sees) */
  async nudge(path: string, by: -1 | 1, me: string | null = null): Promise<void> {
    const folder = dirname(path)
    const shown = this.siblings(folder).filter((n) => n.path === path || this.listed(n, me))
    const i = shown.findIndex((n) => n.path === path)
    const other = shown[i + by]
    if (i < 0 || !other) return
    await this.place(path, by < 0 ? { before: other.path } : { after: other.path })
  }

  /** A copy of a page, next to it, with its sub-pages when asked. Returns the copy's path */
  async duplicate(path: string, o: { by: string; children?: boolean }): Promise<string> {
    await this.synced
    const copy = this.vault.freePath(joinPath(dirname(path), `${titleOf(path)} copy.md`))
    const write = async (from: string, to: string) => {
      const text = await this.vault.read(from)
      await this.vault.write(to, setProps(text, { createdBy: o.by, created: day(this.now()), status: undefined, archived: undefined }))
    }
    await write(path, copy)
    if (o.children) {
      const root = pagesOf(path)
      for (const f of this.vault.folderContents(root).files.filter(isNote)) await write(f, pagesOf(copy) + f.slice(root.length))
    }
    await this.place(copy, { after: path })
    return copy
  }

  /** Turn a page into a template: a copy in Templates that new pages can start from */
  async saveAsTemplate(path: string): Promise<string> {
    const text = await this.vault.read(path)
    const to = this.vault.freePath(joinPath(TEMPLATES, basename(path)))
    await this.vault.write(to, setProps(text, { createdBy: undefined, created: undefined, order: undefined, status: undefined, archived: undefined }))
    return to
  }

  // -- the trash ------------------------------------------------------------
  //
  // Each trashed page is a folder `.trash/<id>/` holding the page, its
  // sub-pages and pictures, and `item.json` saying where it was and who
  // trashed it. item.json is written first, so a page is never in the trash
  // without it, and nothing else lists what's there: two devices trashing at
  // once can't drop each other's pages.

  private itemPath = (id: string) => joinPath(TRASH, id, ITEM)

  /** Put a page in the trash, with everything under it. It can come back for 30 days */
  async trash(path: string, by: string): Promise<Trashed> {
    await this.synced
    const id = newId()
    const children = this.vault.folderContents(pagesOf(path)).files.filter(isNote).length
    const item: Trashed = { id, path, title: titleOf(path), at: this.now().toISOString(), by, children }
    await this.notes.flush(path)
    await this.vault.fs.writeText(this.itemPath(id), `${JSON.stringify({ version: 1, ...item }, null, 2)}\n`)
    const to = joinPath(TRASH, id, basename(path))
    const pages = this.tree(path, to).map(([p]) => p)
    await this.vault.move(path, to)
    for (const [a, b] of companions(path, to)) if (this.vault.hasFolder(a)) await this.vault.move(a, b)
    // Comments wait beside the deleted pages, and come back with them
    for (const p of pages) await removeComments(this.vault.fs, p).catch(() => false)
    this.changed()
    return item
  }

  /** What's in the trash, newest first. Items past 30 days are left out (see `emptyOld`) */
  async trashed(): Promise<Trashed[]> {
    const cutoff = this.now().getTime() - TRASH_DAYS * 86400000
    return (await this.readTrash()).filter((t) => Date.parse(t.at) >= cutoff)
  }

  /** Bring a page back to where it was, or to the top of its collection when its parent is gone. Returns its path */
  async restore(id: string): Promise<string> {
    await this.synced
    const item = (await this.readTrash()).find((t) => t.id === id)
    if (!item) throw new Error('That page is no longer in the trash')
    const from = joinPath(TRASH, id, basename(item.path))
    let folder = dirname(item.path)
    if (!this.vault.hasFolder(folder)) folder = item.path.split('/')[0]!
    if (!this.vault.hasFolder(folder)) await this.vault.createFolder('', folder)
    const to = this.vault.freePath(joinPath(folder, basename(item.path)))
    // Each page's name before it was trashed, and where it goes now: its comments wait under the first
    const plan = this.tree(from, to).map(([t, now]): [string, string] => [t === from ? item.path : pagesOf(item.path) + t.slice(pagesOf(from).length), now])
    await this.vault.move(from, to)
    for (const [a, b] of companions(from, to)) if (await this.vault.fs.exists(a)) await this.vault.move(a, b)
    // Their comments come back too, under the names the pages have now
    for (const [was, now] of plan) {
      if ((await restoreComments(this.vault.fs, was).catch(() => false)) && was !== now) await moveComments(this.vault.fs, was, now).catch(() => false)
    }
    // Pages read from the trash after a restart were never indexed (hidden files aren't notes): index them now
    for (const p of [to, ...this.vault.folderContents(pagesOf(to)).files.filter(isNote)]) if (!this.vault.get(p)) await this.vault.write(p, await this.vault.fs.readText(p))
    await this.vault.removeFolder(joinPath(TRASH, id)).catch(() => {})
    this.changed()
    return to
  }

  /** Delete a trashed page for good */
  async deleteForever(id: string): Promise<void> {
    if (!isTrashId(id)) throw new Error('Not a trash item')
    await this.vault.removeFolder(joinPath(TRASH, id)).catch(() => this.vault.fs.removeDir(joinPath(TRASH, id)).catch(() => {}))
    this.changed()
  }

  /** Delete what has been in the trash longer than 30 days */
  async emptyOld(): Promise<number> {
    const cutoff = this.now().getTime() - TRASH_DAYS * 86400000
    const old = (await this.readTrash()).filter((t) => Date.parse(t.at) < cutoff)
    for (const t of old) await this.deleteForever(t.id)
    return old.length
  }

  /** Every item in the trash, newest first: the folders under .trash with an item.json we can read. Anything else there (Obsidian's own trash) is left alone */
  private async readTrash(): Promise<Trashed[]> {
    const items: Trashed[] = []
    const ids = (await this.vault.fs.list(TRASH).catch(() => []))
      .filter((e) => e.kind === 'file' && basename(e.path) === ITEM && dirname(dirname(e.path)) === TRASH)
      .map((e) => basename(dirname(e.path)))
      .filter(isTrashId)
    for (const id of ids) {
      const text = await this.vault.fs.readText(this.itemPath(id)).catch(() => null)
      if (text === null) continue
      try {
        const t = JSON.parse(text) as Partial<Trashed>
        if (typeof t.path !== 'string' || typeof t.at !== 'string' || Number.isNaN(Date.parse(t.at))) continue
        items.push({
          id,
          path: t.path,
          title: typeof t.title === 'string' ? t.title : titleOf(t.path),
          at: t.at,
          by: typeof t.by === 'string' ? t.by : '',
          children: typeof t.children === 'number' ? t.children : 0,
        })
      } catch {
        // A damaged item.json: the item isn't listed, and never deleted for being old
      }
    }
    return items.sort((a, b) => b.at.localeCompare(a.at))
  }

  // -- stars and pins -------------------------------------------------------

  private starsPath = (me: string) => `${STARS}/${sanitizeName(me.toLowerCase()) || 'me'}.json`
  /** The stored list per file, as written (pages that are gone for now are kept: they may come back) */
  private starCache = new Map<string, string[]>()

  /** The stored list. A file that can't be read throws, so it's never saved over */
  private async rawStars(file: string): Promise<string[]> {
    const cached = this.starCache.get(file)
    if (cached) return cached
    let paths: string[] = []
    if (await this.vault.fs.exists(file)) {
      const data = JSON.parse(await this.vault.fs.readText(file)) as { pages?: unknown }
      if (!Array.isArray(data.pages)) throw new Error(`${file} isn't a stars file`)
      paths = data.pages.filter((p): p is string => typeof p === 'string')
    }
    this.starCache.set(file, paths)
    return paths
  }

  /** A page's path now, following renames (by this device, sync or an agent). Null when it's gone */
  whereNow(p: string): string | null {
    return this.vault.has(p) ? p : this.vault.moveLog.follow(p, (x) => this.vault.has(x))
  }

  /** `me`'s starred pages, as they are now (following renames), in the order starred. Ones not here now are left out */
  async stars(me: string): Promise<string[]> {
    const paths = await this.rawStars(this.starsPath(me)).catch(() => [])
    const out: string[] = []
    for (const p of paths) {
      const now = this.whereNow(p)
      if (now && !out.includes(now)) out.push(now)
    }
    return out
  }

  async setStar(me: string, path: string, on: boolean): Promise<void> {
    const file = this.starsPath(me)
    await this.notes.serial(file, async () => {
      const raw = await this.rawStars(file)
      // The page under any name it had: an old path that leads here is the same star
      const kept = raw.filter((p) => p !== path && this.whereNow(p) !== path)
      const next = on ? [...kept, path] : kept
      await this.vault.fs.writeText(file, `${JSON.stringify({ version: 1, pages: next }, null, 2)}\n`)
      this.starCache.set(file, next)
      this.changed()
    })
  }

  /** Pin a page to the top of its collection's page, for everyone */
  async setPinned(path: string, on: boolean): Promise<void> {
    const c = this.collection(path)
    if (!c) return
    const link = `[[${path.replace(/\.md$/, '')}]]`
    const now = c.pinned.filter((p) => p !== path).map((p) => `[[${p.replace(/\.md$/, '')}]]`)
    const next = on ? [...now, link] : now
    if (!this.vault.has(c.overview)) await this.vault.write(c.overview, '')
    await this.setProps(c.overview, { pinned: next.length ? next : undefined })
  }

  // -- change listeners -----------------------------------------------------

  /** Hidden files (stars, the trash list) are written past the index: listeners hear of them here */
  private listeners = new Set<() => void>()
  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  private changed() {
    for (const fn of this.listeners) fn()
  }
  /** Another device or an agent changed the hidden files: read them again */
  forget() {
    this.starCache.clear()
    this.inbox.forget()
    this.comments.changed()
    this.changed()
  }
}
