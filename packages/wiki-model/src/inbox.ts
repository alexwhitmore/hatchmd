import { mentions } from '@hatch/comments'
import { pagesOf, sanitizeName } from '@hatch/vault'
import type { Wiki } from './wiki.ts'

const isNote = (p: string) => p.endsWith('.md')

/** Each person's follows and how far they've read their inbox, one hidden file per person */
const INBOX = '.hatch/wiki/inbox'
/** How far back the inbox looks, and the most it lists */
const INBOX_DAYS = 30
const INBOX_MAX = 100
/** The inbox file format this client writes; a newer one is read but never saved over */
const INBOX_VERSION = 1
/** Server history requests at a time, when working out who changed what */
const EDITS_AT_ONCE = 6

/** Something in your inbox: someone mentioned you, replied to you, commented on or changed a page you follow */
export interface InboxItem {
  kind: 'mention' | 'reply' | 'comment' | 'edit'
  /** The page (as it's called now) */
  path: string
  /** The thread, for comments */
  thread?: string
  /** Who: a name, or several for edits ("Priya, Sam") */
  by: string
  /** When, as an ISO date: the latest, for edits */
  at: string
  /** What they wrote, for comments */
  text?: string
  /** Newer than the last time you read your inbox */
  unread: boolean
}

/** Someone else's change to a page, as the server's history tells it */
export interface PageEdit {
  /** Milliseconds since 1970 */
  at: number
  by: string
}

interface InboxFile {
  /** Pages (`.md`) and collections (their folder) followed */
  follows: string[]
  /** Read up to here (ISO date) */
  read: string | null
  /** Everything else in the file (a newer client's fields), kept as it was */
  rest?: Record<string, unknown>
  /** A format newer than this client knows: read, never written */
  newer?: boolean
}

/**
 * Following and the inbox. What you follow and how far you've read are a
 * hidden file per person (`.hatch/wiki/inbox/<name>.json`, synced like stars);
 * the inbox itself is worked out from the comments and, in a shared wiki, the
 * server's history, so there's nothing else to keep.
 */
export class Inbox {
  constructor(
    private readonly wiki: Wiki,
    private readonly now: () => Date,
    private readonly changed: () => void,
  ) {}

  /** Another device or an agent changed the hidden files: read them again */
  forget() {
    this.inboxCache.clear()
  }

  private inboxPath = (me: string) => `${INBOX}/${sanitizeName(me.toLowerCase()) || 'me'}.json`
  private inboxCache = new Map<string, InboxFile>()

  /** The stored file. One that can't be read throws, so it's never saved over */
  private async rawInbox(file: string): Promise<InboxFile> {
    const cached = this.inboxCache.get(file)
    if (cached) return cached
    let data: InboxFile = { follows: [], read: null }
    if (await this.wiki.vault.fs.exists(file)) {
      const raw = JSON.parse(await this.wiki.vault.fs.readText(file)) as Record<string, unknown> | null
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.follows)) throw new Error(`${file} isn't an inbox file`)
      const { follows, read, version, ...rest } = raw as { follows: unknown[]; read?: unknown; version?: unknown }
      // A field this client knows but can't read makes the file read-only, as a conflict does
      const bad =
        follows.some((p) => typeof p !== 'string') ||
        (read !== undefined && read !== null && (typeof read !== 'string' || Number.isNaN(Date.parse(read)))) ||
        (version !== undefined && typeof version !== 'number')
      if (bad) throw new Error(`${file} isn't an inbox file this version can read`)
      data = {
        follows: follows as string[],
        read: typeof read === 'string' ? read : null,
        rest,
        newer: typeof version === 'number' && version > INBOX_VERSION,
      }
    }
    this.inboxCache.set(file, data)
    return data
  }
  private async editInbox(me: string, fn: (f: InboxFile) => InboxFile) {
    const file = this.inboxPath(me)
    await this.wiki.notes.serial(file, async () => {
      const was = await this.rawInbox(file)
      if (was.newer) throw new Error(`${file} was saved by a newer version of the wiki. Update this one to change it.`)
      const next = fn(was)
      const { rest, newer: _newer, follows, read } = next
      await this.wiki.vault.fs.writeText(file, `${JSON.stringify({ ...rest, version: INBOX_VERSION, follows, read }, null, 2)}\n`)
      this.inboxCache.set(file, next)
      this.changed()
    })
  }

  /** What `me` follows, as it's called now: pages (following renames) and collections */
  async follows(me: string): Promise<string[]> {
    const { follows } = await this.rawInbox(this.inboxPath(me)).catch(() => ({ follows: [] as string[] }))
    const out: string[] = []
    for (const p of follows) {
      const now = isNote(p) ? this.wiki.whereNow(p) : this.wiki.vault.hasFolder(p) ? p : null
      if (now && !out.includes(now)) out.push(now)
    }
    return out
  }

  /** Follow a page (with the pages inside it) or a collection (by folder): its comments and changes reach your inbox */
  async setFollow(me: string, path: string, on: boolean): Promise<void> {
    await this.editInbox(me, (f) => {
      const kept = f.follows.filter((p) => p !== path && (!isNote(p) || this.wiki.whereNow(p) !== path))
      return { ...f, follows: on ? [...kept, path] : kept }
    })
  }

  /** Whether a page reaches your inbox: followed itself, or a page or collection it's inside */
  followed(path: string, follows: readonly string[]): boolean {
    return follows.some((f) => f === path || path.startsWith(`${isNote(f) ? pagesOf(f) : f}/`))
  }

  /** Follow a page you wrote or commented on, as Outline does, unless you follow it already (or what it's in) */
  async followAlong(me: string, path: string): Promise<void> {
    if (!me || this.followed(path, await this.follows(me))) return
    await this.setFollow(me, path, true)
  }

  /**
   * Everything up to `at` counts as read: pass the newest item shown, since
   * those times come from the server and other devices, not this clock
   */
  async markRead(me: string, at: Date = this.now()): Promise<void> {
    await this.editInbox(me, (f) => ({ ...f, read: f.read && Date.parse(f.read) > at.getTime() ? f.read : at.toISOString() }))
  }

  /**
   * `me`'s inbox, newest first: mentions and replies anywhere, and comments
   * on and changes to what they follow, from the last 30 days. Changes need
   * `editsOf` (who changed a page since a time, other people only: the
   * server's history knows), so a wiki only on this device lists comments.
   */
  async items(me: string, editsOf?: (path: string, since: number) => Promise<PageEdit[]>): Promise<InboxItem[]> {
    if (!me) return []
    const file = await this.rawInbox(this.inboxPath(me)).catch(() => ({ follows: [] as string[], read: null }))
    const follows = await this.follows(me)
    const read = file.read ? Date.parse(file.read) : -Infinity
    const since = this.now().getTime() - INBOX_DAYS * 86400000
    const recent = (at: string) => Date.parse(at) >= since
    const same = (a: string) => a.toLowerCase() === me.toLowerCase()
    const items: Omit<InboxItem, 'unread'>[] = []
    for (const { note, thread } of await this.wiki.comments.all()) {
      const path = this.wiki.whereNow(note)
      const page = path ? this.wiki.page(path) : null
      // Someone else's draft is theirs alone, comments included
      if (!path || !page || (page.draft && !same(page.createdBy ?? ''))) continue
      thread.messages.forEach((m, i) => {
        if (same(m.author) || !recent(m.at)) return
        const base = { path, thread: thread.id, by: m.author, at: m.at, text: m.text }
        if (mentions(m.text, me)) items.push({ kind: 'mention', ...base })
        else if (thread.messages.slice(0, i).some((x) => same(x.author))) items.push({ kind: 'reply', ...base })
        else if (this.followed(path, follows)) items.push({ kind: 'comment', ...base })
      })
    }
    if (editsOf) {
      // The most recently changed followed pages only, a few server requests at a time
      const asked = this.wiki
        .pages()
        .filter((n) => {
          const page = this.wiki.page(n.path)
          return n.mtime >= since && page && !page.draft && this.followed(n.path, follows)
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, INBOX_MAX)
      let next = 0
      const worker = async () => {
        while (next < asked.length) {
          const n = asked[next++]!
          const edits = (await editsOf(n.path, since).catch(() => [])).filter((e) => !same(e.by))
          if (!edits.length) continue
          const names = [...new Set(edits.map((e) => e.by))]
          items.push({ kind: 'edit', path: n.path, by: names.join(', '), at: new Date(Math.max(...edits.map((e) => e.at))).toISOString() })
        }
      }
      await Promise.all(Array.from({ length: Math.min(EDITS_AT_ONCE, asked.length) }, worker))
    }
    return items
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, INBOX_MAX)
      .map((i) => ({ ...i, unread: Date.parse(i.at) > read }))
  }
}
