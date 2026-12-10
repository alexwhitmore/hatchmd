import { dirname, type FileSystem, normalizePath } from '@hatch/vault'

/**
 * A piece of text, with enough around it to tell it from the same words elsewhere.
 * The same shape as @hatch/editor's TextAnchor, kept here so the comment store
 * (and the MCP server that reads it) doesn't need the editor installed.
 */
export interface TextAnchor {
  quote: string
  prefix: string
  suffix: string
}

/**
 * Comments on notes, kept beside the vault's notes and never in them. Each
 * note has one JSON file under `.hatch/comments/`, named after the note's
 * path, so the notes stay plain Markdown that any app can open.
 */

export interface CommentMessage {
  id: string
  author: string
  /** When it was written, as an ISO date */
  at: string
  text: string
}

export interface CommentThread {
  id: string
  /** The text the thread is about, and a little of the text around it */
  anchor: TextAnchor
  resolved: boolean
  messages: CommentMessage[]
}

export interface CommentFile {
  version: 1
  threads: CommentThread[]
}

const COMMENTS_DIR = '.hatch/comments'

/** Where a note's comments are kept */
export const commentsPath = (notePath: string) => `${COMMENTS_DIR}/${normalizePath(notePath)}.json`

export const emptyComments = (): CommentFile => ({ version: 1, threads: [] })

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Read a comments file. Throws when it isn't one we understand, so a file
 * from a newer version or a damaged one is never saved over. Fields we
 * don't know are kept.
 */
export function parseComments(text: string): CommentFile {
  const data: unknown = JSON.parse(text)
  if (!isObject(data) || data.version !== 1 || !Array.isArray(data.threads)) throw new Error('Not a comments file this version can read')
  for (const t of data.threads as unknown[]) {
    if (!isObject(t) || typeof t.id !== 'string' || !isObject(t.anchor) || typeof t.anchor.quote !== 'string' || !Array.isArray(t.messages)) throw new Error('A comment thread is damaged')
    t.anchor.prefix = typeof t.anchor.prefix === 'string' ? t.anchor.prefix : ''
    t.anchor.suffix = typeof t.anchor.suffix === 'string' ? t.anchor.suffix : ''
    t.resolved = t.resolved === true
    for (const m of t.messages as unknown[]) {
      if (!isObject(m) || typeof m.id !== 'string' || typeof m.text !== 'string') throw new Error('A comment is damaged')
      m.author = typeof m.author === 'string' ? m.author : ''
      m.at = typeof m.at === 'string' ? m.at : ''
    }
  }
  return data as unknown as CommentFile
}

export const serializeComments = (file: CommentFile) => `${JSON.stringify(file, null, 2)}\n`

/**
 * A note's comments. A note without a file has none. `broken` means a file
 * is there but couldn't be read: show nothing and never write over it.
 */
export async function loadComments(fs: FileSystem, notePath: string): Promise<{ file: CommentFile; broken: boolean }> {
  const path = commentsPath(notePath)
  if (!(await fs.exists(path).catch(() => false))) return { file: emptyComments(), broken: false }
  try {
    return { file: parseComments(await fs.readText(path)), broken: false }
  } catch {
    return { file: emptyComments(), broken: true }
  }
}

/** Save a note's comments. A note with no threads left has no file */
export async function saveComments(fs: FileSystem, notePath: string, file: CommentFile): Promise<void> {
  const path = commentsPath(notePath)
  if (!file.threads.length) {
    if (await fs.exists(path)) await fs.remove(path)
    return
  }
  await fs.mkdir(dirname(path))
  await fs.writeText(path, serializeComments(file))
}

/** A note was renamed or moved: its comments go with it. True when there were any */
export async function moveComments(fs: FileSystem, from: string, to: string): Promise<boolean> {
  const a = commentsPath(from)
  const b = commentsPath(to)
  if (a === b || !(await fs.exists(a))) return false
  // Anything already at the new name belonged to a note that is gone.
  // A change of capitals only is the same file on some disks, so it is left alone
  if (a.toLowerCase() !== b.toLowerCase() && (await fs.exists(b))) await fs.remove(b)
  await fs.mkdir(dirname(b))
  await fs.rename(a, b)
  return true
}

/**
 * Several notes moved at once (a folder was renamed or moved): their comments
 * go with them. `root` is the folder that moved, when it was one: its comments
 * then go in one step where the file system can do that, and a folder with
 * no comments in it costs one look. True when there were any.
 */
export async function moveCommentsMany(fs: FileSystem, moves: readonly (readonly [string, string])[], root?: { from: string; to: string }): Promise<boolean> {
  if (root) {
    const a = `${COMMENTS_DIR}/${normalizePath(root.from)}`
    const b = `${COMMENTS_DIR}/${normalizePath(root.to)}`
    if (!(await fs.exists(a))) return false
    if (fs.movesFolders && !(await fs.exists(b))) {
      await fs.mkdir(dirname(b))
      await fs.rename(a, b)
      return true
    }
  }
  let any = false
  for (const [from, to] of moves) if (/\.md$/i.test(from) && (await moveComments(fs, from, to))) any = true
  return any
}

/** Where the comments of a deleted note wait, in case the note is brought back */
export const DELETED_COMMENTS_DIR = `${COMMENTS_DIR}/.deleted`
export const deletedCommentsPath = (notePath: string) => `${DELETED_COMMENTS_DIR}/${normalizePath(notePath)}.json`
/** Comments of deleted notes are kept this long, the same as a note's history */
const DELETED_COMMENTS_MAX_AGE = 60 * 86_400_000

/**
 * A note was deleted: its comments are set aside, so they can come back with
 * the note. The file is written fresh, so its date says when the note went.
 * True when there were any.
 */
export async function removeComments(fs: FileSystem, notePath: string): Promise<boolean> {
  const path = commentsPath(notePath)
  if (!(await fs.exists(path))) return false
  const kept = deletedCommentsPath(notePath)
  // Copied as it is, readable or not
  const text = await fs.readText(path)
  await fs.mkdir(dirname(kept))
  await fs.writeText(kept, text)
  await fs.remove(path)
  return true
}

/**
 * A folder was deleted with the notes in it: their comments are set aside like
 * a single note's. `root` is that folder. Returns how many notes had some.
 */
export async function removeCommentsMany(fs: FileSystem, notes: readonly string[], root: string): Promise<number> {
  const dir = `${COMMENTS_DIR}/${normalizePath(root)}`
  if (!(await fs.exists(dir))) return 0
  let n = 0
  for (const note of notes) if (await removeComments(fs, note)) n++
  // What is left belonged to notes that were already gone
  await fs.remove(dir)
  return n
}

/**
 * A note was deleted for good: its comments go, and so does any copy set
 * aside when it was deleted before. Returns the paths that were removed.
 */
export async function purgeComments(fs: FileSystem, notePath: string): Promise<string[]> {
  const gone: string[] = []
  for (const path of [commentsPath(notePath), deletedCommentsPath(notePath)]) {
    if (!(await fs.exists(path))) continue
    await fs.remove(path)
    gone.push(path)
  }
  return gone
}

/**
 * A deleted note was brought back: so are its comments. Comments already at
 * that name are left alone. True when some came back.
 */
export async function restoreComments(fs: FileSystem, notePath: string): Promise<boolean> {
  const kept = deletedCommentsPath(notePath)
  const path = commentsPath(notePath)
  if (!(await fs.exists(kept)) || (await fs.exists(path))) return false
  const text = await fs.readText(kept)
  await fs.mkdir(dirname(path))
  await fs.writeText(path, text)
  await fs.remove(kept)
  return true
}

/** Drop the comments of notes deleted more than 60 days ago. Returns how many went */
export async function pruneDeletedComments(fs: FileSystem, now = Date.now(), maxAge = DELETED_COMMENTS_MAX_AGE): Promise<number> {
  const old = (await fs.list()).filter((e) => e.kind === 'file' && e.path.startsWith(`${DELETED_COMMENTS_DIR}/`) && e.mtime < now - maxAge)
  for (const e of old) await fs.remove(e.path)
  return old.length
}

// -- Merging ------------------------------------------------------------------------

/**
 * Put this session's changes on top of what is in the file now, so comments
 * that arrived from another device while the note was open are kept.
 *
 * - `base` is the file as this session last read or wrote it.
 * - `local` is `base` with this session's changes.
 * - `disk` is the file as it is now.
 *
 * Threads and messages are matched by id and both sides are kept. A thread
 * deleted here (in `base`, not in `local`) stays deleted, and so does one
 * deleted elsewhere (in `base`, not in `disk`). Where this session changed
 * `resolved`, its choice wins.
 */
export function mergeComments(base: CommentFile, local: CommentFile, disk: CommentFile): CommentFile {
  const baseById = new Map(base.threads.map((t) => [t.id, t]))
  const localById = new Map(local.threads.map((t) => [t.id, t]))
  const diskIds = new Set(disk.threads.map((t) => t.id))
  const threads: CommentThread[] = []
  for (const d of disk.threads) {
    const l = localById.get(d.id)
    const b = baseById.get(d.id)
    if (!l) {
      // Deleted here, or new from elsewhere
      if (!b) threads.push(d)
      continue
    }
    const seen = new Set(d.messages.map((m) => m.id))
    const known = new Set(b?.messages.map((m) => m.id))
    // Messages written here since the last read or save
    const mine = l.messages.filter((m) => !seen.has(m.id) && !known.has(m.id))
    const resolved = b && l.resolved === b.resolved ? d.resolved : l.resolved
    threads.push(mine.length || resolved !== d.resolved ? { ...d, resolved, messages: [...d.messages, ...mine] } : d)
  }
  // Threads started here. One that was in `base` and is gone from the file was deleted elsewhere
  for (const l of local.threads) if (!diskIds.has(l.id) && !baseById.has(l.id)) threads.push(l)
  return { ...disk, threads }
}

/** True when two files hold the same comments */
export const sameComments = (a: CommentFile, b: CommentFile) => a === b || serializeComments(a) === serializeComments(b)

// -- Changing threads ---------------------------------------------------------------
// Each returns a new file and leaves the one it was given alone.

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

const message = (author: string, text: string, now: Date): CommentMessage => ({ id: newId(), author, at: now.toISOString(), text: text.trim() })

/** Start a thread on a piece of text. Returns the file and the new thread's id */
export function addThread(file: CommentFile, anchor: TextAnchor, author: string, text: string, now = new Date()): { file: CommentFile; id: string } {
  const id = newId()
  const thread: CommentThread = { id, anchor: { quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix }, resolved: false, messages: [message(author, text, now)] }
  return { file: { ...file, threads: [...file.threads, thread] }, id }
}

const mapThread = (file: CommentFile, id: string, fn: (t: CommentThread) => CommentThread): CommentFile => ({ ...file, threads: file.threads.map((t) => (t.id === id ? fn(t) : t)) })

export const addReply = (file: CommentFile, id: string, author: string, text: string, now = new Date()): CommentFile =>
  mapThread(file, id, (t) => ({ ...t, messages: [...t.messages, message(author, text, now)] }))

export const setResolved = (file: CommentFile, id: string, resolved: boolean): CommentFile => mapThread(file, id, (t) => ({ ...t, resolved }))

export const deleteThread = (file: CommentFile, id: string): CommentFile => ({ ...file, threads: file.threads.filter((t) => t.id !== id) })

/** "5 min ago" for a saved date, or the date itself once it is older than a week */
export function relativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`
  return new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' })
}
