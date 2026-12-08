import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { board, type Card, type HookEvent } from '../board.ts'
import { collisions, type Collision, type Place } from '../collide.ts'
import { alreadySaid, type Correction, type CorrectionCheck, findCorrections, followUp, sameRule, type TrackedRule } from '../corrections.ts'
import { type InstructionFile, usageReport } from '../usage.ts'
import { quietRules } from '../quiet.ts'
import { reviewPatterns } from '../reviews.ts'
import { reviewerScores } from '../scorecard.ts'
import { knownErrors } from '../errors.ts'
import { sessionResults } from '../results.ts'
import { buildRecall, type Decision } from '../recall.ts'
import { buildBrief, type BriefLine } from '../brief.ts'
import type { Guard } from '../guards.ts'
import { readPeerReviews } from './reviews.ts'
import { readInstructions } from './instructions.ts'
import type { CorrectionsLook } from '../bridge.ts'
import { readHookEvents } from '../hooks.ts'
import { SearchIndex, searchText } from '../search.ts'
import { summarize, type Session, type SessionSummary, type Tool } from '../types.ts'
import { placeOf } from './git.ts'
import { listSources, peekCwd, readSource, type Roots, type SourceFile } from './sources.ts'

/**
 * Hatch's own copy of every session, kept after each tool deletes its files
 * (Claude Code after 30 days). Lives in Hatch's data folder, never in a
 * vault:
 *
 *   sessions/key.bin         the data key, sealed by the system keychain
 *   sessions/index.bin       summaries and search text for every session
 *   sessions/s/<hash>.bin    each session, secrets already taken out
 *   sessions/settings.json   folder rules and how long to keep sessions
 *   sessions/events.jsonl    what hooks reported
 *
 * Every .bin file is gzipped and encrypted with AES-256-GCM. Without a
 * keychain to seal the key, nothing is copied: sessions are read from each
 * tool's own files while Hatch runs, and kept only in memory. The same when
 * the keychain won't open the key (locked, or a prompt was refused): the copy
 * is left as it is, never deleted, until it opens again or the person deletes
 * it.
 */

export interface Sealer {
  seal(data: Buffer): Promise<Buffer>
  open(data: Buffer): Promise<Buffer>
}

export type FolderRule = 'include' | 'exclude'

export interface LibrarySettings {
  /** By folder: the longest matching folder decides. A folder with no rule is not read until the person decides */
  folders: Record<string, FolderRule>
  /** Days to keep a session after its last change. 0 keeps them for good */
  keepDays: number
  /** Days between looks for corrections: every day, week or two weeks */
  correctionsEvery: 1 | 7 | 14
  /** Have the person's own Claude Code check each look's suggestions. Off unless they turn it on: it sends the quotes to Anthropic */
  checkWithClaude: boolean
  /** Claude Code config folders the person added, for accounts Hatch can't find on its own */
  claudeDirs: string[]
}

interface Entry {
  summary: SessionSummary
  /** Source file, its size and time when read */
  source: string
  size: number
  mtime: number
  text: string
  /** The readers' version when read: a file read by older readers is read again */
  reader?: number
}

/** Bump when the readers learn something new from the same files, so sessions still on disk are read again */
const READER = 7

type Skipped = { size: number; mtime: number; cwd?: string; sub: boolean }

interface IndexFile {
  version: 1
  entries: Entry[]
  forgotten: string[]
  /** Files looked at and not kept, so the next launch doesn't look again */
  skipped?: [string, Skipped][]
  /** The last look for corrections. Kept in the locked index: it quotes prompts */
  corrections?: CorrectionsLook
  /** Rules the person added from corrections, followed to see if they worked */
  tracked?: TrackedRule[]
}

/** Separators both ways, so Windows folders work too */
const within = (folder: string, root: string) => {
  const r = root.replace(/[\\/]+$/, '')
  return folder === r || folder.startsWith(r + '/') || folder.startsWith(r + '\\')
}
/** Case folded where the disk ignores it, so the work folder's rule holds however a tool spelled it */ const fold = (p: string) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p)
/** A big file still being written is read again at most this often on quick scans */
const BIG = 2 * 1024 * 1024
const BIG_EVERY = 30_000

export interface LibraryOptions {
  /** Where each tool keeps sessions, asked again on each scan when it's a function: accounts come and go */
  roots: Roots | (() => Promise<Roots>)
  dir: string
  /** Null: no keychain, so nothing is written */
  sealer: Sealer | null
  now?: () => number
  /** Checks a look's suggestions (the person's own Claude Code). Only called when they turned the check on */
  checker?: (list: Correction[]) => Promise<Map<string, CorrectionCheck>>
  /** Sessions changed: the list, the board or a session the person has open */
  onChange?: () => void
  /** Folders never read, whatever the settings say (the work folder, read by a library of its own) */
  never?: () => string[]
}

const DEFAULTS: LibrarySettings = { folders: {}, keepDays: 365, correctionsEvery: 7, checkWithClaude: false, claudeDirs: [] }
const DAY = 86400_000
/** Sessions changed this recently are checked often, for the board */
const HOT = 24 * 3600_000

export class SessionLibrary {
  private entries = new Map<string, Entry>()
  private bySource = new Map<string, string>()
  private forgotten = new Set<string>()
  private index = new SearchIndex()
  private key: Buffer | null = null
  private places = new Map<string, Promise<Place>>()
  private events: HookEvent[] = []
  private eventsRead = 0
  private live = new Map<string, Session>()
  private unknown = new Map<string, number>()
  /** Files read and not kept (folder not included), so an unchanged one isn't read again */
  private skipped = new Map<string, Skipped>()
  private readAt = new Map<string, number>()
  settings: LibrarySettings = DEFAULTS
  ready = false
  /** The keychain didn't open the key: nothing is written until it does */
  locked = false
  private running: Promise<void> | null = null
  private want: 'hot' | 'full' | null = null
  private saving: Promise<void> | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private dirty = false
  private corrections: CorrectionsLook | null = null
  private tracked: TrackedRule[] = []
  /** A look being made: a second ask waits for it instead of starting another */
  private looking: Promise<CorrectionsLook> | null = null
  /** The Claude Code check, which runs after the look is shown. One at a time */
  private checking: Promise<void> | null = null
  /** Suggestions already sent to Claude Code, so one it didn't answer isn't sent at every look */
  private asked = new Set<string>()

  constructor(private o: LibraryOptions) {}

  get now() {
    return this.o.now?.() ?? Date.now()
  }
  get encrypted() {
    return !!this.o.sealer && !this.locked
  }
  get scanning() {
    return !!this.running
  }
  get eventsFile() {
    return join(this.o.dir, 'events.jsonl')
  }

  // ---- storage ----

  private async loadKey(): Promise<Buffer | null> {
    if (!this.o.sealer) return null
    let sealed: Buffer
    try {
      sealed = await readFile(join(this.o.dir, 'key.bin'))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return this.newKey()
      this.locked = true
      return null
    }
    try {
      return await this.o.sealer.open(sealed)
    } catch {
      // Locked, refused or broken: never a reason to delete the copy. Work from memory until it opens
      this.locked = true
      return null
    }
  }

  private async newKey(): Promise<Buffer> {
    const key = randomBytes(32)
    await mkdir(this.o.dir, { recursive: true })
    await this.write(join(this.o.dir, 'key.bin'), await this.o.sealer!.seal(key))
    return key
  }

  private pack(value: unknown): Buffer {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key!, iv)
    const body = Buffer.concat([c.update(gzipSync(JSON.stringify(value))), c.final()])
    return Buffer.concat([iv, c.getAuthTag(), body])
  }

  private unpack<T>(data: Buffer): T {
    const d = createDecipheriv('aes-256-gcm', this.key!, data.subarray(0, 12))
    d.setAuthTag(data.subarray(12, 28))
    return JSON.parse(gunzipSync(Buffer.concat([d.update(data.subarray(28)), d.final()])).toString('utf8')) as T
  }

  private file(id: string) {
    return join(this.o.dir, 's', createHash('sha256').update(id).digest('hex').slice(0, 32) + '.bin')
  }

  private async write(path: string, data: Buffer | string) {
    const tmp = `${path}.${process.pid}.tmp`
    await writeFile(tmp, data, { mode: 0o600 })
    await rename(tmp, path)
  }

  /** The index is written at most every few seconds while agents work, and at once with `now` */
  private saveIndex(now = false): Promise<void> {
    this.dirty = true
    if (!this.key) return Promise.resolve()
    if (now) return this.flush()
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null
        void this.flush().catch(() => {})
      }, 10_000)
      this.saveTimer.unref?.()
    }
    return Promise.resolve()
  }

  /** Write what's waiting. Call before quitting */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (!this.key) return
    if (this.saving) await this.saving
    if (!this.dirty) return
    this.saving = (async () => {
      while (this.dirty) {
        this.dirty = false
        const body: IndexFile = { version: 1, entries: [...this.entries.values()], forgotten: [...this.forgotten], skipped: [...this.skipped], ...(this.corrections ? { corrections: this.corrections } : {}), tracked: this.tracked }
        await this.write(join(this.o.dir, 'index.bin'), this.pack(body))
        // Only ids, so the sessions MCP server (which can't open the index) leaves forgotten sessions out too
        await this.write(join(this.o.dir, 'forgotten.json'), JSON.stringify([...this.forgotten]))
      }
    })().finally(() => (this.saving = null))
    return this.saving
  }

  async saveSettings(next: Partial<LibrarySettings>) {
    this.settings = { ...this.settings, ...next }
    await mkdir(this.o.dir, { recursive: true })
    await this.write(join(this.o.dir, 'settings.json'), JSON.stringify(this.settings, null, 2))
    // Turned on: the suggestions already shown are checked now, not at the next look
    if (next.checkWithClaude) this.check()
    // The window shows the new settings now, not after the scan below (a full one can take a while)
    this.o.onChange?.()
    await this.scan()
  }

  // ---- folders ----

  /** The rule for a folder: the longest folder with a rule that contains it */
  ruleFor(folder?: string): FolderRule | 'ask' {
    if (!folder) return 'ask'
    if (this.o.never?.().some((f) => within(fold(folder), fold(f)))) return 'exclude'
    let best = ''
    let rule: FolderRule | 'ask' = 'ask'
    for (const [f, r] of Object.entries(this.settings.folders)) {
      if (within(folder, f) && f.length > best.length) {
        best = f
        rule = r
      }
    }
    return rule
  }

  /** Folders with sessions and no rule yet, with how many sessions each has */
  newFolders(): { folder: string; sessions: number }[] {
    // A folder given a rule since the last full scan isn't new any more
    return [...this.unknown].filter(([folder]) => this.ruleFor(folder) === 'ask').map(([folder, sessions]) => ({ folder, sessions })).sort((a, b) => b.sessions - a.sessions)
  }

  // ---- reading ----

  async start() {
    await mkdir(this.o.dir, { recursive: true })
    try {
      const saved = JSON.parse(await readFile(join(this.o.dir, 'settings.json'), 'utf8')) as Partial<LibrarySettings>
      this.settings = { ...DEFAULTS, ...saved }
      if (![1, 7, 14].includes(this.settings.correctionsEvery)) this.settings.correctionsEvery = DEFAULTS.correctionsEvery
      this.settings.checkWithClaude = this.settings.checkWithClaude === true
      if (!Array.isArray(this.settings.claudeDirs)) this.settings.claudeDirs = []
      this.settings.claudeDirs = this.settings.claudeDirs.filter((d) => typeof d === 'string')
    } catch {}
    this.key = await this.loadKey()
    if (this.key) await this.loadIndex()
    this.ready = true
    await this.scan()
  }

  private async loadIndex() {
    let data: Buffer
    try {
      data = await readFile(join(this.o.dir, 'index.bin'))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      return this.rebuild()
    }
    try {
      const idx = this.unpack<IndexFile>(data)
      if (idx.version !== 1 || !Array.isArray(idx.entries)) return this.rebuild()
      for (const e of idx.entries) this.put(e)
      for (const f of idx.forgotten ?? []) this.forgotten.add(f)
      for (const [path, skip] of idx.skipped ?? []) this.skipped.set(path, skip)
      if (idx.corrections && Array.isArray(idx.corrections.list) && typeof idx.corrections.at === 'number') this.corrections = { ...idx.corrections, followUps: Array.isArray(idx.corrections.followUps) ? idx.corrections.followUps : [] }
      if (Array.isArray(idx.tracked)) this.tracked = idx.tracked
    } catch {
      return this.rebuild()
    }
  }

  /** The index can't be read: list what is in the copy from each session's own file, so nothing is lost */
  private async rebuild() {
    let names: string[] = []
    try {
      names = await readdir(join(this.o.dir, 's'))
    } catch {
      return
    }
    for (const name of names) {
      if (!name.endsWith('.bin')) continue
      try {
        const s = this.unpack<Session>(await readFile(join(this.o.dir, 's', name)))
        if (s?.id && Array.isArray(s.turns)) this.put({ summary: summarize(s), source: '', size: -1, mtime: -1, text: searchText(s, 12_000) })
      } catch {}
    }
    await this.saveIndex(true)
  }

  /** Stop the timer and write what's waiting */
  async stop() {
    await this.flush()
  }

  private put(e: Entry) {
    const old = this.entries.get(e.summary.id)
    if (old?.source) this.bySource.delete(old.source)
    this.entries.set(e.summary.id, e)
    if (e.source) this.bySource.set(e.source, e.summary.id)
    this.index.put(e.summary.id, e.text)
  }

  private drop(id: string) {
    const e = this.entries.get(id)
    if (!e) return
    this.entries.delete(id)
    this.bySource.delete(e.source)
    this.index.remove(id)
    this.live.delete(id)
  }

  /**
   * Read whatever changed since the last look. `hotOnly` checks only files
   * written in the last day. A scan asked for while one runs is done right
   * after it, so a new folder rule is never left waiting for the next timer.
   */
  scan(hotOnly = false): Promise<void> {
    this.want = !hotOnly || this.want === 'full' ? 'full' : 'hot'
    this.running ??= (async () => {
      try {
        while (this.want) {
          const full = this.want === 'full'
          this.want = null
          await this.scanOnce(!full)
        }
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  private async scanOnce(hotOnly: boolean) {
    let changed = false
    {
      const sources = await listSources(typeof this.o.roots === 'function' ? await this.o.roots() : this.o.roots)
      const now = this.now
      if (!hotOnly) this.unknown.clear()
      let budget = Date.now()
      for (const src of sources) {
        if (hotOnly && now - src.mtime > HOT) continue
        const id = this.bySource.get(src.path)
        const known = id ? this.entries.get(id) : undefined
        // A long session still being written: on quick scans, read again only now and then
        if (known && hotOnly && src.size > BIG && now - (this.readAt.get(src.path) ?? 0) < BIG_EVERY) continue
        if (known && known.size === src.size && Math.abs(known.mtime - src.mtime) < 1 && (known.reader === READER || this.ruleFor(known.summary.cwd) !== 'include')) {
          if (this.ruleFor(known.summary.cwd) !== 'include') {
            this.drop(known.summary.id)
            if (this.key) await rm(this.file(known.summary.id), { force: true })
            changed = true
          }
          continue
        }
        const skip = this.skipped.get(src.path)
        if (!known && skip && skip.size === src.size && Math.abs(skip.mtime - src.mtime) < 1 && this.ruleFor(skip.cwd) !== 'include') {
          if (!hotOnly && !skip.sub && skip.cwd && this.ruleFor(skip.cwd) === 'ask') this.unknown.set(skip.cwd, (this.unknown.get(skip.cwd) ?? 0) + 1)
          continue
        }
        if (!known) {
          // From a folder that isn't included, only the start of the file is read: enough to know the folder
          const peek = await peekCwd(src)
          const rule = this.ruleFor(peek.cwd)
          if (rule !== 'include') {
            if (peek.cwd || src.tool !== 'agy') this.skipped.set(src.path, { size: src.size, mtime: src.mtime, cwd: peek.cwd, sub: peek.sub })
            if (rule === 'ask' && peek.cwd && !peek.sub) this.unknown.set(peek.cwd, (this.unknown.get(peek.cwd) ?? 0) + 1)
            this.dirty = true
            continue
          }
        }
        this.readAt.set(src.path, now)
        if (await this.read(src)) changed = true
        // A session an older reader read that can't be read now keeps what it had, and isn't tried again until it changes
        else if (known) known.reader = READER
        // Don't hold the main process for long: let other work run between files
        if (Date.now() - budget > 30) {
          await new Promise<void>((r) => {
            setImmediate(r)
          })
          budget = Date.now()
        }
      }
      if (!hotOnly) changed = (await this.expire()) || changed
      changed = (await this.readEvents()) || changed
    }
    if (changed || this.dirty) await this.saveIndex()
    if (changed) this.o.onChange?.()
  }

  private async read(src: SourceFile): Promise<boolean> {
    let s: Session | null
    try {
      s = await readSource(src)
    } catch {
      return false
    }
    if (!s || !s.nativeId || this.forgotten.has(s.id) || !s.turns.length) return false
    const rule = this.ruleFor(s.cwd)
    if (rule !== 'include') {
      this.skipped.set(src.path, { size: src.size, mtime: src.mtime, cwd: s.cwd, sub: !!s.parent })
      if (rule === 'ask' && s.cwd && !s.parent) this.unknown.set(s.cwd, (this.unknown.get(s.cwd) ?? 0) + 1)
      if (this.entries.has(s.id)) {
        this.drop(s.id)
        if (this.key) await rm(this.file(s.id), { force: true })
        return true
      }
      return false
    }
    const keep = this.settings.keepDays
    if (keep && this.now - s.updated > keep * 86400_000) return false
    this.skipped.delete(src.path)
    this.put({ summary: summarize(s), source: src.path, size: src.size, mtime: src.mtime, text: searchText(s, 12_000), reader: READER })
    if (this.key) {
      await mkdir(join(this.o.dir, 's'), { recursive: true })
      await this.write(this.file(s.id), this.pack(s))
    } else this.live.set(s.id, s)
    return true
  }

  private async expire(): Promise<boolean> {
    const keep = this.settings.keepDays
    if (!keep) return false
    let changed = false
    for (const [id, e] of this.entries) {
      if (this.now - e.summary.updated <= keep * 86400_000) continue
      this.drop(id)
      if (this.key) await rm(this.file(id), { force: true })
      changed = true
    }
    return changed
  }

  /** New lines from the hooks' events file. Keeps a day of them */
  private async readEvents(): Promise<boolean> {
    let size: number
    try {
      size = (await stat(this.eventsFile)).size
    } catch {
      return false
    }
    if (size === this.eventsRead) return false
    if (size < this.eventsRead) this.eventsRead = 0
    let file = this.eventsFile
    // Keep the file small: past a megabyte it is moved aside, so the hooks start a new one, and its last lines are read from where it went
    if (size > 1024 * 1024) {
      const old = join(this.o.dir, 'events.old.jsonl')
      await rename(this.eventsFile, old)
      file = old
    }
    const text = (await readFile(file)).subarray(this.eventsRead).toString('utf8')
    const end = file === this.eventsFile ? text.lastIndexOf('\n') + 1 : text.length
    this.eventsRead = file === this.eventsFile ? this.eventsRead + Buffer.byteLength(text.slice(0, end)) : 0
    const fresh = readHookEvents(text.slice(0, end))
    const cutoff = this.now - HOT
    this.events = [...this.events.filter((e) => e.at >= cutoff), ...fresh.filter((e) => e.at >= cutoff)]
    return fresh.length > 0
  }

  // ---- answers ----

  get count() {
    return this.entries.size
  }

  list(o: { query?: string; tool?: Tool; folder?: string; limit?: number; before?: number } = {}): SessionSummary[] {
    const hits = o.query?.trim() ? this.index.find(o.query) : null
    const out: SessionSummary[] = []
    for (const e of this.entries.values()) {
      const s = e.summary
      if (hits && !hits.has(s.id)) continue
      if (o.tool && s.tool !== o.tool) continue
      if (o.folder && !(s.cwd && within(s.cwd, o.folder))) continue
      if (o.before && s.updated >= o.before) continue
      // Subagents show inside their session, unless a search found one
      if (s.parent && !hits) continue
      out.push(s)
    }
    return out.sort((a, b) => b.updated - a.updated).slice(0, o.limit ?? 200)
  }

  async get(id: string): Promise<Session | null> {
    if (!this.entries.has(id)) return null
    if (!this.key) return this.live.get(id) ?? null
    try {
      return this.unpack<Session>(await readFile(this.file(id)))
    } catch {
      return null
    }
  }

  /** Subagents a session started */
  children(id: string): SessionSummary[] {
    return [...this.entries.values()].map((e) => e.summary).filter((s) => s.parent === id).sort((a, b) => a.started - b.started)
  }

  async place(folder?: string): Promise<Place> {
    if (!folder) return {}
    let p = this.places.get(folder)
    if (!p) {
      p = placeOf(folder)
      this.places.set(folder, p)
    }
    return p
  }

  async board(hooked: Set<Tool>): Promise<{ cards: Card[]; collisions: Collision[] }> {
    const recent = [...this.entries.values()].map((e) => e.summary).filter((s) => this.now - s.updated < HOT * 2)
    const cards = board(recent, this.events, this.now, hooked)
    const places = new Map<string, Place>()
    await Promise.all(cards.map(async (c) => places.set(c.session.id, await this.place(c.session.cwd))))
    return { cards, collisions: collisions(cards, places) }
  }

  /**
   * What the person kept telling agents in the last 30 days, as of the last
   * look. A new look happens when one is due (daily, weekly or every two
   * weeks, as set), or now when asked. Between looks the list only loses
   * what was forgotten or is no longer read.
   */
  async findCorrections(now = false): Promise<CorrectionsLook> {
    const due = !this.corrections || this.now - this.corrections.at >= this.settings.correctionsEvery * DAY
    if (!now && !due && this.corrections) return this.current(this.corrections)
    this.looking ??= this.look().finally(() => {
      this.looking = null
    })
    return this.looking
  }

  /** Waits for a check in progress. For tests and quitting */
  async checked() {
    await this.looking
    await this.checking
  }

  /** What the person decided in the last 90 days, per repo, for recall at prompt time */
  async decisions(): Promise<Decision[]> {
    const from = this.now - 90 * DAY
    const sessions: Session[] = []
    const roots = new Map<string, string | undefined>()
    for (const e of [...this.entries.values()].toSorted((a, b) => b.summary.updated - a.summary.updated).slice(0, 400)) {
      if (e.summary.updated < from || e.summary.parent) continue
      const s = await this.get(e.summary.id)
      if (!s) continue
      sessions.push(s)
      roots.set(s.id, (await this.place(s.cwd)).root)
    }
    return buildRecall(sessions, (s) => roots.get(s.id))
  }

  /** The start brief's lines: the last sessions per repo and account, blocked commands, repeated corrections */
  async brief(guards: Guard[]): Promise<BriefLine[]> {
    const from = this.now - 14 * DAY
    const sessions: Session[] = []
    const roots = new Map<string, string | undefined>()
    const recent = [...this.entries.values()].filter((e) => e.summary.updated >= from && !e.summary.parent)
    for (const e of recent.toSorted((a, b) => b.summary.updated - a.summary.updated).slice(0, 200)) {
      const s = await this.get(e.summary.id)
      if (!s) continue
      sessions.push(s)
      roots.set(s.id, (await this.place(s.cwd)).root)
    }
    // The last look's corrections, never a new look: that can be slow and start the Claude Code check
    return buildBrief({ sessions, rootOf: (s) => roots.get(s.id), corrections: this.kept(this.corrections?.list ?? []), guards, now: this.now })
  }

  private current(c: CorrectionsLook): CorrectionsLook {
    return { ...c, list: this.kept(c.list), ...(this.checking ? { checking: true } : {}) }
  }

  private async look(): Promise<CorrectionsLook> {
    const since = this.now - 30 * DAY
    // Added rules are followed from the day they were added, which can be longer ago
    const from = Math.min(since, ...this.tracked.map((t) => t.at))
    const sessions: Session[] = []
    for (const e of this.entries.values()) {
      if (e.summary.updated < from || e.summary.parent) continue
      const s = await this.get(e.summary.id)
      if (s) sessions.push(s)
    }
    const repos = new Map<string, string | undefined>()
    const commons = new Map<string, string>()
    for (const s of sessions) {
      const p = await this.place(s.cwd)
      repos.set(s.id, p.root)
      if (p.repo) commons.set(s.id, p.repo)
    }
    const repoOf = (s: Session) => repos.get(s.id)
    // What the agents' own instruction files already say, so a correction they ignore says so
    const roots = typeof this.o.roots === 'function' ? await this.o.roots() : this.o.roots
    const global = [...roots.claude.map((d) => join(d, 'CLAUDE.md')), join(dirname(roots.codex), 'AGENTS.md'), join(dirname(roots.grok), 'AGENTS.md'), ...(roots.agy ? [join(dirname(roots.agy), 'AGENTS.md')] : [])]
    const worktrees = new Set([...repos.values()].filter((r): r is string => !!r))
    const instructions = await readInstructions(global, worktrees)
    // A suggestion Claude Code already checked keeps its answer, so it isn't sent again
    const before = new Map((this.corrections?.list ?? []).flatMap((c) => (c.check ? [[c.id, c.check] as const] : [])))
    const list = this.untracked(findCorrections(sessions.filter((s) => s.updated >= since), { since, repoOf })).map((c) => {
      // A correction said across repos is only already said by a personal file
      const files = instructions.filter((f) => !f.repo || (!!c.repo && f.repo === c.repo))
      const existing = alreadySaid(c.rule, files)
      return { ...c, ...(before.has(c.id) ? { check: before.get(c.id) } : {}), ...(existing ? { existing } : {}) }
    })
    // Personal instruction files go with every call; a repo's only with that repo's
    const readers = new Map<string, InstructionFile>([
      ...roots.claude.map((d) => [join(d, 'CLAUDE.md'), { tool: 'claude', account: d, tokens: 0 }] as const),
      [join(dirname(roots.codex), 'AGENTS.md'), { tool: 'codex', tokens: 0 }],
      [join(dirname(roots.grok), 'AGENTS.md'), { tool: 'grok', tokens: 0 }], ...(roots.agy ? [[join(dirname(roots.agy), 'AGENTS.md'), { tool: 'agy', tokens: 0 }] as const] : []),
    ] as [string, InstructionFile][])
    const personal = instructions.flatMap((f) => (!f.repo && readers.has(f.file) ? [{ ...readers.get(f.file)!, tokens: Math.round(f.chars / 4) }] : []))
    const usage = usageReport([...this.entries.values()].map((e) => e.summary), sessions, this.now, personal)
    // What peer reviews of these repos keep finding, from the 60 days before
    const found = await readPeerReviews(commons.values(), this.now - 60 * DAY)
    const reviews = reviewPatterns(found, this.now - 60 * DAY)
    // Only reviews the sessions read here could have followed up on
    const scores = reviewerScores(found.filter((f) => (f.ran ?? f.at) >= since), sessions, (s) => commons.get(s.id))
    const results = sessionResults(sessions, new Map([...this.entries.values()].map((e) => [e.summary.id, e.summary])), this.now - 7 * DAY)
    // Rules in the instruction files that no session of the last 30 days touched: they cost tokens on every call
    const quiet = quietRules(instructions.map((f) => ({ ...f, tool: readers.get(f.file)?.tool })), sessions.filter((s) => s.updated >= since), repoOf)
    this.corrections = { at: this.now, quiet, list, followUps: followUp(sessions, this.tracked, repoOf), usage, reviews, scores, results, knownErrors: knownErrors(sessions, repoOf, since) }
    await this.saveIndex(true)
    this.check()
    return this.current(this.corrections)
  }

  /**
   * Runs the person's Claude Code on the suggestions it hasn't seen, after the
   * look is shown, since it can take minutes. The page hears when it's done.
   */
  private check() {
    const list = this.corrections?.list.filter((c) => !c.check && !this.asked.has(c.id)) ?? []
    if (this.checking || !this.settings.checkWithClaude || !this.o.checker || !list.length) return
    const checker = this.o.checker
    for (const c of list) this.asked.add(c.id)
    this.checking = (async () => {
      let checks: Map<string, CorrectionCheck> | null = null
      let error: string | undefined
      try {
        checks = await checker(list)
      } catch (e) {
        error = e instanceof Error ? e.message : 'The check didn’t finish.'
        // Tried again at the next look
        for (const c of list) this.asked.delete(c.id)
      }
      if (!this.corrections) return
      const { checkError: _, ...rest } = this.corrections
      this.corrections = checks ? { ...rest, list: rest.list.map((c) => (checks.has(c.id) ? { ...c, check: checks.get(c.id) } : c)) } : { ...rest, checkError: error }
      await this.saveIndex(true)
    })().finally(() => {
      this.checking = null
      this.o.onChange?.()
      // A look made while this one ran: check what it added, unless this one failed
      if (!this.corrections?.checkError) this.check()
    })
  }

  /** Suggestions without the rules the person already added, in the same repo or everywhere */
  private untracked(list: Correction[]): Correction[] {
    return list.filter((c) => !this.tracked.some((t) => (!t.repo || t.repo === c.repo) && (t.id === c.id || sameRule(t.rule, c.rule) || (t.from !== undefined && sameRule(t.from, c.rule)))))
  }

  /** A rule the person added from a correction: from now on, each look says whether they still have to say it */
  async track(rule: TrackedRule) {
    this.tracked = [...this.tracked.filter((t) => t.id !== rule.id), rule].slice(-200)
    if (this.corrections) {
      this.corrections = {
        ...this.corrections,
        list: this.untracked(this.corrections.list),
        followUps: [...this.corrections.followUps.filter((f) => f.id !== rule.id), { ...rule, said: 0, sessions: 0 }],
      }
    }
    await this.saveIndex(true)
    this.o.onChange?.()
  }

  /** Stop following a rule */
  async untrack(id: string) {
    this.tracked = this.tracked.filter((t) => t.id !== id)
    if (this.corrections) this.corrections = { ...this.corrections, followUps: this.corrections.followUps.filter((f) => f.id !== id) }
    await this.saveIndex(true)
    this.o.onChange?.()
  }

  /** Corrections without the sessions no longer in the copy. One said too few times now is left out */
  private kept(list: Correction[]): Correction[] {
    const out: Correction[] = []
    for (const c of this.untracked(list)) {
      const evidence = c.evidence.filter((e) => this.entries.has(e.session))
      const sessions = new Set(evidence.map((e) => e.session)).size
      if (evidence.length < 3 || sessions < 2) continue
      out.push(evidence.length === c.evidence.length ? c : { ...c, evidence, count: evidence.length, sessions, tools: [...new Set(evidence.map((e) => e.tool))] })
    }
    return out
  }

  /** Delete a session from Hatch's copy, and don't read it again */
  async forget(id: string) {
    this.drop(id)
    this.forgotten.add(id)
    if (this.key) {
      await rm(this.file(id), { force: true })
      await this.saveIndex(true)
    }
    this.o.onChange?.()
  }

  /** Drop every copy from inside a folder now, whether or not its tool still has the file */
  async dropWithin(folder: string) {
    for (const f of [...this.unknown.keys()]) if (within(fold(f), fold(folder))) this.unknown.delete(f)
    const gone = [...this.entries.values()].filter((e) => e.summary.cwd && within(fold(e.summary.cwd), fold(folder))).map((e) => e.summary.id)
    for (const id of gone) this.drop(id)
    if (this.key) for (const id of gone) await rm(this.file(id), { force: true })
    if (!gone.length) return
    this.corrections = null
    await this.saveIndex(true)
    this.o.onChange?.()
  }

  /** Delete everything Hatch copied */
  async clear() {
    for (const id of [...this.entries.keys()]) this.drop(id)
    this.forgotten.clear()
    this.skipped.clear()
    this.live.clear()
    this.events = []
    this.eventsRead = 0
    await rm(join(this.o.dir, 's'), { recursive: true, force: true })
    await rm(join(this.o.dir, 'index.bin'), { force: true })
    await rm(this.eventsFile, { force: true })
    await rm(join(this.o.dir, 'events.old.jsonl'), { force: true })
    // Starting over: no folder is read until the person includes it again, or the next scan would copy it all back
    this.settings = { ...this.settings, folders: {} }
    await this.write(join(this.o.dir, 'settings.json'), JSON.stringify(this.settings, null, 2))
    // A copy the keychain wouldn't open is gone now: start a new one
    if (this.locked && this.o.sealer) {
      await rm(join(this.o.dir, 'key.bin'), { force: true })
      this.key = await this.newKey()
      this.locked = false
    }
    this.corrections = null
    this.tracked = []
    this.asked.clear()
    this.o.onChange?.()
    await this.scan()
  }
}
