import { basename, dirname, joinPath, moveWithLinks, type NoteMeta, sanitizeName, stripExt, type Vault } from '@hatch/vault'
import { type FrontmatterValue, parseFrontmatter } from '@hatch/markdown'
import { appendMessage, CHAT, dayOf, dayPath, type Message, newMessageId, parseMessages, replaceMessage, threadOf, threadPath, THREADS } from './chat.ts'
import { list, noteText, retitle, setProps, splitNote, str } from './note.ts'
import { Notes, type Saved } from './notes.ts'
export { NoteGone, type Saved } from './notes.ts'
import { DEFAULT_STATUSES, keyFor, nextId, type Project, projectOf, PROJECTS, type Task, taskOf } from './tasks.ts'

export const DOCS = 'Docs'
const TEAM_NOTE = 'Team.md'

export interface TeamInfo {
  name: string
  members: string[]
}

export interface DocNode {
  path: string
  title: string
  children: DocNode[]
}

export interface TaskInput {
  title: string
  status?: string
  priority?: string
  assignee?: string | null
  labels?: string[]
  due?: string | null
  parent?: string | null
  body?: string
}

const localTime = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * The team's workspace over a Hatch vault. Holds no state of its own: every
 * read comes from the vault's index, every change is a note written through
 * `Vault.write`, so sync, search, backlinks and agents see the same thing.
 */
export class Team {
  /**
   * Done once the index matches the disk. Opened from a saved index, a file added outside since isn't in it yet,
   * so a new task or page could take its name and write over it: creates and renames wait for this. Edits to a
   * note that's already there don't need to (they read it from disk first)
   */
  synced: Promise<unknown> = Promise.resolve()
  /** Saving, merging and renaming notes: shared with any app on the vault */
  readonly notes: Notes
  constructor(
    readonly vault: Vault,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.notes = new Notes(vault, now)
    // Reads are worked out once per change to the vault: every screen asks for projects and tasks on each render
    // Tasks and projects are worked out again only when a note under Projects/ changes, so a chat post doesn't redo 3,000 tasks
    vault.on((e) => {
      const paths = e.type === 'renamed' ? [e.from, e.to] : e.type === 'reindexed' ? [...e.changed, ...e.removed] : e.type === 'moved' ? e.moves.flat() : [e.path]
      if (paths.some((p) => p.startsWith(`${PROJECTS}/`) || p === TEAM_NOTE)) this.cache = null
      for (const p of paths) this.parsedDays.delete(p)
      for (const fn of this.changeListeners) fn()
    })
  }

  private changeListeners = new Set<() => void>()
  /**
   * Told after every change to the vault, once Team's own reads are up to date. Listen here rather than on the
   * vault when you read through Team: a vault listener added before this Team was made would see its old reads
   */
  onChange(fn: () => void): () => void {
    this.changeListeners.add(fn)
    return () => void this.changeListeners.delete(fn)
  }

  private cache: { projects: Project[]; tasks: Task[] } | null = null
  private index() {
    if (this.cache) return this.cache
    const notes = this.vault.allNotes()
    const projects = notes.flatMap((n) => projectOf(n) ?? []).sort((a, b) => a.name.localeCompare(b.name))
    const byFolder = new Map(projects.map((p) => [p.folder, p]))
    const tasks: Task[] = []
    for (const n of notes) {
      const p = byFolder.get(dirname(n.path))
      if (p && n.path !== p.path) tasks.push(taskOf(n, p))
    }
    this.cache = { projects, tasks }
    return this.cache
  }

  /** People on the synced vault's account list (names), or null when the workspace isn't synced */
  private people: readonly string[] | null = null
  /**
   * The people a synced vault is shared with: they're on the team alongside Team.md's list (which
   * keeps agents and anyone added by hand). Null goes back to Team.md alone.
   */
  setPeople(names: readonly string[] | null) {
    this.people = names
  }

  info(): TeamInfo {
    const fm = this.vault.get(TEAM_NOTE)?.frontmatter ?? {}
    const members = new Set(list(fm.members))
    for (const name of this.people ?? []) if (![...members].some((m) => m.toLowerCase() === name.toLowerCase())) members.add(name)
    // Anyone with a task is on the team too
    for (const t of this.tasks()) if (t.assignee) members.add(t.assignee)
    return { name: str(fm.name) ?? this.vault.name, members: [...members].sort((a, b) => a.localeCompare(b)) }
  }

  /** Put someone on the team (the members list in Team.md). Returns the name as stored */
  async addMember(name: string): Promise<string> {
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!clean) throw new Error('A name is needed')
    await this.serial(TEAM_NOTE, async () => {
      const text = await this.readOrEmpty(TEAM_NOTE)
      const members = list(parseFrontmatter(splitNote(text).raw).members)
      if (!members.some((m) => m.toLowerCase() === clean.toLowerCase())) await this.vault.write(TEAM_NOTE, setProps(text, { members: [...members, clean] }))
    })
    return this.info().members.find((m) => m.toLowerCase() === clean.toLowerCase()) ?? clean
  }

  // -- projects and tasks ---------------------------------------------------

  projects(): Project[] {
    return this.index().projects
  }

  project(folder: string): Project | null {
    return this.projects().find((p) => p.folder === folder) ?? null
  }

  /** A project by its name (Website) or its folder (Projects/Website) */
  projectNamed(name: string): Project | null {
    return this.project(name) ?? this.project(joinPath(PROJECTS, name))
  }

  /** Tasks of one project, or of all of them */
  tasks(folder?: string): Task[] {
    const all = this.index().tasks
    return folder ? all.filter((t) => t.project === folder) : all
  }

  task(path: string): Task | null {
    const n = this.vault.get(path)
    const p = n && projects(this).get(dirname(n.path))
    return n && p && n.path !== p.path ? taskOf(n, p) : null
  }

  /** Tasks whose parent links to this one */
  subtasks(task: Task): Task[] {
    return this.tasks(task.project).filter((t) => t.parent && this.vault.resolveLink(t.parent, t.path) === task.path)
  }

  async createProject(name: string, lead?: string | null): Promise<Project> {
    await this.synced
    const clean = sanitizeName(name.trim()) || 'Untitled project'
    const folder = this.vault.freeFolderPath(PROJECTS, clean)
    const title = basename(folder)
    const taken = new Set(this.projects().map((p) => p.key))
    let key = keyFor(title)
    for (let i = 2; taken.has(key); i++) key = `${keyFor(title)}${i}`
    const path = joinPath(folder, `${title}.md`)
    await this.vault.write(path, noteText({ key, statuses: [...DEFAULT_STATUSES], lead: lead ?? null }, `What this project is for.\n`))
    return projectOf(this.vault.get(path)!)!
  }

  async createTask(project: Project, input: TaskInput): Promise<Task> {
    // One at a time per project, so two quick adds here never share an id. Two devices
    // adding at once still can (see docs/reviews/review-platform-1.md)
    return this.serial(project.folder, () => this.makeTask(project, input))
  }

  private async makeTask(project: Project, input: TaskInput): Promise<Task> {
    await this.synced
    const id = nextId(project, this.tasks(project.folder))
    const title = sanitizeName(input.title.trim()) || id
    const props: Record<string, FrontmatterValue> = {
      id,
      status: input.status ?? project.statuses[0]!,
      priority: input.priority ?? 'None',
      assignee: input.assignee ?? null,
      labels: input.labels ?? [],
      due: input.due ?? null,
      parent: input.parent ? `[[${input.parent}]]` : null,
      created: localDay(this.now()),
    }
    const path = this.vault.freePath(joinPath(project.folder, `${title}.md`))
    await this.vault.write(path, noteText(props, input.body ?? ''))
    return this.task(path)!
  }

  /** Change a task's properties. Its other fields and its text stay as written */
  async updateTask(path: string, patch: Record<string, FrontmatterValue | undefined>): Promise<void> {
    await this.serial(path, async () => {
      await this.vault.write(path, setProps(await this.vault.read(path), patch))
    })
  }

  /**
   * Change a task's labels from what the note says now, not from what was on screen: two quick removes
   * each take one label off, and a label an agent just added stays
   */
  async editLabels(path: string, change: (labels: string[]) => string[]): Promise<void> {
    await this.serial(path, async () => {
      const text = await this.vault.read(path)
      const next = change(list(parseFrontmatter(splitNote(text).raw).labels))
      await this.vault.write(path, setProps(text, { labels: next.length ? next : undefined }))
    })
  }

  /** Rename a note (a task's or doc's title). Links to it everywhere follow, and old addresses still find it */
  async rename(path: string, title: string): Promise<string> {
    const clean = sanitizeName(title.trim())
    if (!clean) return path
    const to = joinPath(dirname(path), `${clean}.md`)
    if (to === path) return path
    await this.synced
    const free = to.toLowerCase() === path.toLowerCase() ? to : this.vault.freePath(to)
    // What's typed and not saved yet goes in under the old name, then moves with the note. A save that fails stops the rename
    await this.notes.flush(path)
    await this.serial(path, () => moveWithLinks(this.vault, path, free))
    await this.retitled(free, basename(stripExt(path)), clean)
    return free
  }

  /** A heading that named the note by its old title takes the new one, so it never shows a stale name */
  private async retitled(path: string, from: string, to: string) {
    await this.serial(path, async () => {
      const text = await this.vault.read(path).catch(() => null)
      const next = text === null ? null : retitle(text, from, to)
      if (next !== null) await this.vault.write(path, next)
    }).catch(() => {})
  }

  /** Where a path is now, following renames: for old links and addresses */
  follow(path: string): Promise<string | null> {
    return this.notes.follow(path)
  }

  // -- docs -----------------------------------------------------------------

  /** The page tree: a doc's sub-pages live in a folder with its name next to it (Docs/Guide.md, Docs/Guide/Setup.md) */
  docs(): DocNode[] {
    const notes = this.vault.allNotes().filter((n) => n.path.startsWith(`${DOCS}/`))
    const build = (folder: string): DocNode[] =>
      notes
        .filter((n) => n.folder === folder)
        .map((n) => ({ path: n.path, title: n.name, children: build(n.path.slice(0, -3)) }))
        .sort((a, b) => a.title.localeCompare(b.title))
    return build(DOCS)
  }

  async createDoc(parent: string | null, title = 'Untitled'): Promise<string> {
    await this.synced
    const folder = parent ? parent.replace(/\.md$/, '') : DOCS
    const meta = await this.vault.create(folder, sanitizeName(title) || 'Untitled', '')
    return meta.path
  }

  /** Save a note's text, merged with a change made on disk since `base` (see `Notes.saveBody`) */
  saveBody(path: string, body: string, base: string | null = null): Promise<Saved> {
    return this.notes.saveBody(path, body, base)
  }
  recovered(path: string): string | undefined {
    return this.notes.recovered(path)
  }
  onRecovered(fn: () => void): () => void {
    return this.notes.onRecovered(fn)
  }
  onFlush(path: string, flush: () => Promise<void>): () => void {
    return this.notes.onFlush(path, flush)
  }
  private readOrEmpty(path: string): Promise<string> {
    return this.notes.readOrEmpty(path)
  }
  private serial<T>(path: string, fn: () => Promise<T>): Promise<T> {
    return this.notes.serial(path, fn)
  }

  // -- chat -----------------------------------------------------------------

  channels(): string[] {
    const out = new Set<string>()
    for (const f of this.vault.folders()) {
      const m = /^Chat\/([^/]+)$/.exec(f)
      if (m) out.add(m[1]!)
    }
    for (const p of this.vault.allFiles()) {
      const d = dayOf(p)
      if (d) out.add(d.channel)
    }
    return [...out].sort((a, b) => (a === 'general' ? -1 : b === 'general' ? 1 : a.localeCompare(b)))
  }

  async createChannel(name: string): Promise<string> {
    const clean = sanitizeName(name.trim().toLowerCase().replace(/\s+/g, '-')).replace(/^#/, '') || 'channel'
    if (!this.channels().includes(clean)) await this.vault.createFolder(CHAT, clean)
    return clean
  }

  /** The days a channel has messages on, newest first */
  days(channel: string): string[] {
    return this.vault
      .allFiles()
      .flatMap((p) => {
        const d = dayOf(p)
        return d && d.channel === channel ? [d.day] : []
      })
      .sort()
      .reverse()
  }

  /** The newest messages of a channel, oldest first, from the last `days` days that have any */
  async messages(channel: string, days = 7): Promise<Message[]> {
    const picked = this.days(channel).slice(0, days).reverse()
    return (await Promise.all(picked.map((d) => this.dayMessages(channel, d)))).flat()
  }

  /** A day's messages, read and parsed again only when its note changed: a post re-reads one day, not the week */
  private parsedDays = new Map<string, { mtime: number; size: number; messages: Message[] }>()
  private async dayMessages(channel: string, day: string): Promise<Message[]> {
    const path = dayPath(channel, day)
    const meta = this.vault.get(path)
    const hit = this.parsedDays.get(path)
    if (meta && hit && hit.mtime === meta.mtime && hit.size === meta.size) return hit.messages
    const text = await this.vault.read(path).catch(() => null)
    // A day that couldn't be read shows empty this time and is read again next time, never kept as empty
    if (text === null) return []
    const messages = parseMessages(text, day)
    if (meta) this.parsedDays.set(path, { mtime: meta.mtime, size: meta.size, messages })
    return messages
  }

  async thread(channel: string, id: string): Promise<Message[]> {
    const path = threadPath(channel, id)
    if (!this.vault.has(path)) return []
    return parseMessages(await this.vault.read(path), '')
  }

  /** How many replies each message with a thread has */
  threadCounts(channel: string): Map<string, number> {
    const out = new Map<string, number>()
    for (const n of this.vault.allNotes()) {
      const t = threadOf(n.path)
      if (t && t.channel === channel) out.set(t.id, n.headings.filter((h) => h.level === 6).length)
    }
    return out
  }

  async post(channel: string, author: string, body: string, replyTo?: { id: string; day: string | null }): Promise<Message> {
    const at = this.now()
    const m = { id: newMessageId(), author, time: localTime(at), body: body.trim() }
    const day = localDay(at)
    const path = replyTo ? threadPath(channel, replyTo.id) : dayPath(channel, day)
    await this.serial(path, async () => {
      let text = await this.readOrEmpty(path)
      if (!text && replyTo?.day) text = noteText({ 'reply-to': `[[${dayPath(channel, replyTo.day).slice(0, -3)}#^${replyTo.id}]]` }, '')
      await this.vault.write(path, appendMessage(text, m))
    })
    return { ...m, day: replyTo ? '' : day }
  }

  async editMessage(channel: string, m: Message, body: string | null, thread?: string): Promise<void> {
    const path = thread ? threadPath(channel, thread) : dayPath(channel, m.day)
    await this.serial(path, async () => {
      const next = replaceMessage(await this.vault.read(path), m.day, m.id, body)
      if (next !== null) await this.vault.write(path, next)
    })
  }

  // -- everything -----------------------------------------------------------

  /**
   * One search over tasks, docs and chat. Tasks match by id, status, assignee
   * or label first (properties, which full-text search doesn't read), exact
   * matches before prefixes (WEB-2 before WEB-20), then every note by its text.
   * The team guide and hidden files are left out.
   */
  search(query: string, limit = 20): TeamHit[] {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const byProps = this.tasks()
      .map((t) => ({ t, rank: propRank([t.id, t.status, t.assignee, ...t.labels], q) }))
      .filter((r) => r.rank < 2)
      .sort((a, b) => a.rank - b.rank || (a.t.id ?? '').localeCompare(b.t.id ?? '', undefined, { numeric: true }))
      .slice(0, 10)
      .map(({ t }): TeamHit => ({ path: t.path, title: t.title, snippet: [t.status, t.assignee, ...t.labels].filter(Boolean).join(', ') }))
    const seen = new Set(byProps.map((h) => h.path))
    const text = this.vault
      .search(query, limit)
      .filter((h) => h.path !== TEAM_NOTE && !h.path.startsWith('.') && !seen.has(h.path))
      .map((h): TeamHit => ({ path: h.path, title: h.title, snippet: h.snippet }))
    return [...byProps, ...text]
  }

  /** What a note is in this workspace, for links and search results */
  kindOf(path: string): 'task' | 'project' | 'doc' | 'chat' | 'note' {
    if (this.task(path)) return 'task'
    const n = this.vault.get(path)
    if (n && projectOf(n)) return 'project'
    if (path.startsWith(`${DOCS}/`)) return 'doc'
    if (path.startsWith(`${CHAT}/`)) return 'chat'
    return 'note'
  }

  /** Notes that link here: docs, tasks and chat days that mention it */
  mentionedIn(path: string): NoteMeta[] {
    return this.vault.backlinks(path).map((b) => b.note)
  }

  isThreadFolder(path: string) {
    return path.split('/')[2] === THREADS
  }
}

/** A search result: where it is, what it's called, and the words that matched */
export interface TeamHit {
  path: string
  title: string
  snippet: string
}

/** 0 when a field is the query, 1 when one starts with it, 2 when none matches */
const propRank = (values: (string | null | undefined)[], query: string) => {
  const v = values.filter((x): x is string => !!x).map((x) => x.toLowerCase())
  if (v.includes(query)) return 0
  return query.length > 1 && v.some((x) => x.startsWith(query)) ? 1 : 2
}

const projects = (team: Team) => new Map(team.projects().map((p) => [p.folder, p]))
