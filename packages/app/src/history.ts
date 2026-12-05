/**
 * Version history kept on this device: older copies of each note, recorded
 * as the note is saved. It needs no account and no Git backup.
 *
 * This file holds the rules (when to keep a version, when to drop one) and
 * an in-memory store. The IndexedDB store is in `historyDb.ts`, with the
 * store the app uses (`DeviceVersionStore`): IndexedDB, or memory when
 * IndexedDB can't be opened. Nothing here may slow down or fail a save:
 * recording is queued, runs later, and swallows its own errors.
 */

/** One kept version of a note. The text is read separately, by `id`. */
export interface Version {
  id: number
  /** Which vault it belongs to */
  scope: string
  path: string
  /** When it was recorded, in ms */
  at: number
  /** Length of the text, in characters */
  size: number
  /** What made this version, when it wasn't plain typing: "AI edit" */
  label?: string
}

/** Where versions are kept. `MemoryVersionStore` for tests, `DeviceVersionStore` in the app. */
export interface VersionStore {
  /** True when versions only last until the app closes (IndexedDB could not be opened) */
  readonly temporary?: boolean
  /** Set by `VersionHistory`, called when `temporary` turns true */
  onTemporary?: (() => void) | null
  /** Versions of one note, oldest first */
  list(scope: string, path: string): Promise<Version[]>
  /** Every version of every note, without text */
  all(): Promise<Version[]>
  text(id: number): Promise<string | null>
  add(v: Omit<Version, 'id'>, text: string): Promise<Version>
  remove(ids: number[]): Promise<void>
  /** A note was renamed: its versions follow it */
  move(scope: string, from: string, to: string): Promise<void>
}

export interface HistoryLimits {
  /** A version is kept at most this often while typing, in ms */
  gap: number
  /** A change at least this many characters is kept right away */
  largeAbs: number
  /** So is a change of this share of the note, when it is at least `largeMin` characters */
  largeRatio: number
  largeMin: number
  /** Versions kept per note */
  perNote: number
  /** Versions older than this are dropped, in ms */
  maxAge: number
  /** Characters kept across all notes */
  maxTotal: number
  /** How long after a save the recording runs, in ms */
  delay: number
}

const HISTORY_LIMITS: HistoryLimits = {
  gap: 5 * 60_000,
  largeAbs: 2048,
  largeRatio: 0.2,
  largeMin: 200,
  perNote: 100,
  maxAge: 60 * 86_400_000,
  maxTotal: 50 * 1024 * 1024,
  delay: 1500,
}

const byAge = (a: Version, b: Version) => a.at - b.at || a.id - b.id

/** Versions in memory. Used by tests, and by the app when IndexedDB can't be opened (see `DeviceVersionStore`). */
export class MemoryVersionStore implements VersionStore {
  private rows = new Map<number, { v: Version; text: string }>()
  private next = 1
  async list(scope: string, path: string) {
    return [...this.rows.values()]
      .filter((r) => r.v.scope === scope && r.v.path === path)
      .map((r) => ({ ...r.v }))
      .sort(byAge)
  }
  async all() {
    return [...this.rows.values()].map((r) => ({ ...r.v }))
  }
  async text(id: number) {
    return this.rows.get(id)?.text ?? null
  }
  async add(v: Omit<Version, 'id'>, text: string) {
    const row = { ...v, id: this.next++ }
    this.rows.set(row.id, { v: row, text })
    return { ...row }
  }
  async remove(ids: number[]) {
    for (const id of ids) this.rows.delete(id)
  }
  async move(scope: string, from: string, to: string) {
    for (const r of this.rows.values()) if (r.v.scope === scope && r.v.path === from) r.v.path = to
  }
}

/** Is going from `before` characters to `after` a big enough jump to keep a version at once? */
export function isLargeChange(before: number, after: number, limits: Pick<HistoryLimits, 'largeAbs' | 'largeRatio' | 'largeMin'> = HISTORY_LIMITS): boolean {
  const d = Math.abs(after - before)
  if (d >= limits.largeAbs) return true
  return d >= limits.largeMin && d > Math.max(before, after) * limits.largeRatio
}

interface Queued {
  scope: string
  path: string
  text: string
  /** What the note was before the first save in this batch */
  prev?: string
}

/**
 * Decides which saves become versions, and keeps the store within its limits.
 *
 * - `saved` is the hot path. It only notes the text and sets a timer.
 * - `snapshot` always keeps the text (before a restore, a reload, a delete),
 *   unless it is the same as the newest version.
 */
export class VersionHistory {
  readonly limits: HistoryLimits
  private queue = new Map<string, Queued>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private chain: Promise<void> = Promise.resolve()
  /** The newest version of the note recorded last, so most saves need no read */
  private newest: { v: Version; text: string } | null = null
  /** Characters stored in all, once counted */
  private total: number | null = null
  private listeners = new Set<() => void>()
  /** Goes up whenever the stored versions change */
  revision = 0
  /** Off: nothing new is recorded. What is already kept stays. */
  enabled = true

  constructor(
    private store: VersionStore,
    private scope: () => string,
    limits: Partial<HistoryLimits> = {},
    private now: () => number = Date.now,
  ) {
    this.limits = { ...HISTORY_LIMITS, ...limits }
    if ('onTemporary' in store) store.onTemporary = () => this.changed()
  }

  /** Versions can't be kept on this device past this session. The panel says so */
  get temporary(): boolean {
    return this.store.temporary === true
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getRevision = () => this.revision
  private changed() {
    this.revision++
    for (const fn of this.listeners) fn()
  }

  /** A note was saved. Cheap: the work happens later, off the save path. */
  saved(path: string, text: string, prev?: string) {
    if (!this.enabled || !/\.md$/i.test(path)) return
    const scope = this.scope()
    const key = `${scope}\n${path}`
    const q = this.queue.get(key)
    if (q) q.text = text
    else this.queue.set(key, { scope, path, text, prev })
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, this.limits.delay)
  }

  /** Record everything waiting. Resolves when the store is up to date. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const batch = [...this.queue.values()]
    this.queue.clear()
    for (const q of batch) this.run(() => this.consider(q))
    return this.chain
  }

  /**
   * Keep this text as a version now, whatever the timing rules say. A `label`
   * says what made it ("AI edit"), and is put on the version even when that
   * text was already the newest one kept.
   */
  snapshot(path: string, text: string, label?: string): Promise<void> {
    if (!this.enabled || !/\.md$/i.test(path)) return Promise.resolve()
    const scope = this.scope()
    // Anything queued for this note is older than `text`, so it goes first
    void this.flush()
    this.run(async () => {
      if (!text) return
      const newest = await this.newestOf(scope, path)
      if (newest?.text === text) {
        if (!label || newest.v.label === label) return
        // Already kept by an ordinary save a moment ago: keep it once, with its label
        await this.store.remove([newest.v.id])
        if (this.total !== null) this.total -= newest.v.size
        this.newest = null
      }
      await this.add(scope, path, text, label)
    })
    return this.chain
  }

  /** A note was renamed or moved: its versions follow it. */
  renamed(from: string, to: string): Promise<void> {
    return this.renamedMany([[from, to]])
  }

  /** Several notes moved at once (a folder was renamed or moved): their versions follow them. */
  renamedMany(moves: readonly (readonly [string, string])[]): Promise<void> {
    const scope = this.scope()
    const notes = moves.filter(([from]) => /\.md$/i.test(from))
    if (!notes.length) return this.chain
    // Waiting saves are re-keyed in two steps, so a swap of two names can't lose one
    const waiting: Queued[] = []
    for (const [from, to] of notes) {
      const q = this.queue.get(`${scope}\n${from}`)
      if (!q) continue
      this.queue.delete(`${scope}\n${from}`)
      waiting.push({ ...q, path: to })
    }
    for (const q of waiting) this.queue.set(`${scope}\n${q.path}`, q)
    this.run(async () => {
      this.newest = null
      for (const [from, to] of notes) await this.store.move(scope, from, to)
      this.changed()
    })
    return this.chain
  }

  /** A note was deleted for good: every version of it here goes, and nothing waiting for it is recorded. */
  forget(path: string): Promise<void> {
    const scope = this.scope()
    this.queue.delete(`${scope}\n${path}`)
    this.run(async () => {
      const ids = (await this.store.list(scope, path)).map((v) => v.id)
      if (!ids.length) return
      await this.store.remove(ids)
      this.newest = null
      this.total = null
      this.changed()
    })
    return this.chain
  }

  /** Versions of a note, newest first */
  async list(path: string): Promise<Version[]> {
    const scope = this.scope()
    await this.chain
    const revision = this.revision
    try {
      const versions = (await this.store.list(scope, path)).reverse()
      this.listed = { scope, path, revision, versions }
      return versions
    } catch {
      return []
    }
  }

  /** The last list read, while nothing has changed since: the panel opens with it instead of a loading line */
  private listed: { scope: string; path: string; revision: number; versions: Version[] } | null = null
  peek(path: string): Version[] | null {
    const l = this.listed
    return l && l.path === path && l.scope === this.scope() && l.revision === this.revision ? l.versions : null
  }

  /** The text of one version, or null when it is gone */
  async text(id: number): Promise<string | null> {
    try {
      return await this.store.text(id)
    } catch {
      return null
    }
  }

  /** The newest version of every note in this vault that has any, newest first */
  async notes(): Promise<Version[]> {
    const scope = this.scope()
    await this.chain
    try {
      const last = new Map<string, Version>()
      for (const v of (await this.store.all()).sort(byAge)) if (v.scope === scope) last.set(v.path, v)
      return [...last.values()].sort((a, b) => b.at - a.at)
    } catch {
      return []
    }
  }

  // -- rules --------------------------------------------------------------------

  /** One job at a time, and a failed job never stops the next */
  private run(job: () => Promise<void>) {
    this.chain = this.chain.then(job).catch(() => {
      this.newest = null
      this.total = null
    })
  }

  private async newestOf(scope: string, path: string) {
    const n = this.newest
    if (n && n.v.scope === scope && n.v.path === path) return n
    const v = (await this.store.list(scope, path)).pop()
    const text = v ? await this.store.text(v.id) : null
    this.newest = v && text !== null ? { v, text } : null
    return this.newest
  }

  private async consider(q: Queued) {
    const newest = await this.newestOf(q.scope, q.path)
    if (!newest) {
      // First time this note is saved here: keep how it was before, so the
      // original can always come back. A note that was empty starts from its first text.
      const first = q.prev && q.prev !== q.text ? q.prev : q.text
      if (first) await this.add(q.scope, q.path, first)
      if (first === q.text || !isLargeChange(first.length, q.text.length, this.limits)) return
    } else {
      if (newest.text === q.text) return
      const old = this.now() - newest.v.at >= this.limits.gap
      if (!old && !isLargeChange(newest.v.size, q.text.length, this.limits)) return
    }
    if (q.text) await this.add(q.scope, q.path, q.text)
  }

  private async add(scope: string, path: string, text: string, label?: string) {
    const v = await this.store.add({ scope, path, at: this.now(), size: text.length, ...(label ? { label } : {}) }, text)
    this.newest = { v, text }
    await this.prune(scope, path, v)
    this.changed()
  }

  private async prune(scope: string, path: string, added: Version) {
    const { perNote, maxAge, maxTotal } = this.limits
    const cutoff = this.now() - maxAge
    // This note: too old goes, then the oldest past the count
    const mine = await this.store.list(scope, path)
    const fresh = mine.filter((v) => v.at >= cutoff)
    const keep = fresh.slice(Math.max(0, fresh.length - perNote))
    const kept = new Set(keep.map((v) => v.id))
    const drop = mine.filter((v) => !kept.has(v.id))
    if (drop.length) await this.store.remove(drop.map((v) => v.id))
    const dropped = drop.reduce((n, v) => n + v.size, 0)

    if (this.total === null) {
      // Once per session: count what is stored, and clear out old versions of every note
      const all = await this.store.all()
      const old = all.filter((v) => v.at < cutoff)
      if (old.length) await this.store.remove(old.map((v) => v.id))
      this.total = all.reduce((n, v) => n + (v.at < cutoff ? 0 : v.size), 0)
    } else this.total += added.size - dropped

    if (this.total > maxTotal) {
      // Over the cap: the oldest versions go first, whichever note they belong to
      const all = (await this.store.all()).sort(byAge)
      let total = all.reduce((n, v) => n + v.size, 0)
      const out: number[] = []
      for (const v of all) {
        if (total <= maxTotal) break
        out.push(v.id)
        total -= v.size
      }
      if (out.length) await this.store.remove(out)
      this.total = total
    }
    if (this.newest && (await this.store.text(this.newest.v.id)) === null) this.newest = null
  }
}

/** "+120 characters", "−8 characters" or "Same length", for a version next to the one before it */
export function sizeChange(size: number, before: number | null): string {
  const n = (x: number) => `${x.toLocaleString()} ${x === 1 ? 'character' : 'characters'}`
  if (before === null) return n(size)
  const d = size - before
  return d === 0 ? 'Same length' : `${d > 0 ? '+' : '−'}${n(Math.abs(d))}`
}

/**
 * What changed between two versions, in the note's own words: 'Added "Ran a baseline"', 'Removed
 * "old plan"' or 'Changed "budget to 1500"'. Null when nothing readable changed (spaces, marks).
 */
export function changeSummary(before: string, after: string, words = 6): string | null {
  let start = 0
  const end = Math.min(before.length, after.length)
  while (start < end && before[start] === after[start]) start++
  let tail = 0
  while (tail < end - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  // Widen to whole words, so a change inside a word shows the word
  const word = /[\p{L}\p{N}'’]/u
  while (start > 0 && word.test(after[start - 1] ?? '') && word.test(before[start - 1] ?? '')) start--
  const clean = (s: string) => {
    const w = s
      .replace(/[#*_`>[\]|~=-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (!w.length) return null
    const text = w.slice(0, words).join(' ')
    return text.length > 48 ? text.slice(0, 48).trimEnd() : text
  }
  const grow = (s: string, from: number, cut: number) => {
    let to = s.length - cut
    while (to > from && to < s.length && word.test(s[to - 1] ?? '') && word.test(s[to] ?? '')) to++
    return s.slice(from, to)
  }
  const added = clean(grow(after, start, tail))
  const removed = clean(grow(before, start, tail))
  if (added && removed) return `Changed "${added}"`
  if (added) return `Added "${added}"`
  if (removed) return `Removed "${removed}"`
  return null
}

/** "just now", "5 min ago", "3 h ago", then the date */
export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.round((now - at) / 1000)
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
