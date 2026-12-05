import { joinPath, moveWithLinks, type Vault } from '@hatch/vault'
import { mergeText } from '@hatch/text'
import { setBody, splitNote } from './note.ts'

/** Where the other version goes when two edits to a note clash: hidden, so it's never a task or a page, but it syncs */
const CONFLICTS = '.hatch/conflicts'

export interface Saved {
  /** Where the note is now */
  path: string
  text: string
  /** The other version, kept when both changed the same lines */
  conflict: string | null
}

/** The note was deleted, or moved somewhere the move log doesn't know */
export class NoteGone extends Error {
  constructor(path: string) {
    super(`"${path}" isn't in the workspace any more`)
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
const stampOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`

/**
 * Writing notes the way an editor needs: one write at a time per note, each
 * reading the note fresh; a save merged with a change made on disk since the
 * editor opened it; renames that wait for unsaved typing; and old paths
 * followed through the move log. Any app on a vault (Team, the wiki, a plugin)
 * shares this, so a note saved by one is merged the same way by another.
 */
export class Notes {
  constructor(
    readonly vault: Vault,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Where a path is now, following renames: for old links and addresses */
  async follow(path: string): Promise<string | null> {
    if (this.vault.has(path)) return path
    // Read again each time: an agent or another device may have moved it since
    await this.vault.moveLog.load()
    return this.vault.moveLog.follow(path, (p) => this.vault.has(p))
  }

  /**
   * Save a note's text. `base` is the text the editor started from: when the
   * note changed on disk since (an agent, sync, another tab), both changes are
   * merged line by line. When they touch the same lines, the other version is
   * kept as a copy next to it, so nothing is lost. Returns the text saved.
   */
  async saveBody(path: string, body: string, base: string | null = null): Promise<Saved> {
    // Renamed since the editor opened it (here, by an agent, on another device): save where it is now
    const where = await this.follow(path)
    if (!where) {
      // Deleted while you typed: what you typed is kept, and the page that says it's gone says where
      this.recoveredCopies.set(path, await this.keepCopy(path, body))
      for (const fn of this.recoveredListeners) fn()
      throw new NoteGone(path)
    }
    return this.serial(where, async () => {
      const text = await this.vault.read(where)
      const theirs = splitNote(text).body
      if (theirs === body) return { path: where, text: body, conflict: null }
      let next = body
      let conflict: string | null = null
      if (base !== null && theirs !== base) {
        // Merged with Windows line endings taken out, then put back the way the note had them
        const crlf = theirs.includes('\r\n')
        const lf = (s: string) => s.replace(/\r\n/g, '\n')
        const merged = mergeText(lf(base), lf(body), lf(theirs))
        if (merged === null) {
          conflict = await this.keepCopy(where, text)
        } else next = crlf ? merged.replace(/\r?\n/g, '\r\n') : merged
      }
      await this.vault.write(where, setBody(text, next))
      return { path: where, text: next, conflict }
    })
  }

  /** Move a note, with every link to it rewritten. What's typed and not saved yet goes in first, under the old name */
  async move(path: string, to: string): Promise<void> {
    await this.flush(path)
    await this.serial(path, () => moveWithLinks(this.vault, path, to))
  }

  /** Notes deleted with typing not saved yet: where that typing was kept */
  private recoveredCopies = new Map<string, string>()
  private recoveredListeners = new Set<() => void>()
  recovered(path: string): string | undefined {
    return this.recoveredCopies.get(path)
  }
  /** Told when a copy is kept (it's written past the index, so no vault event says so) */
  onRecovered(fn: () => void): () => void {
    this.recoveredListeners.add(fn)
    return () => void this.recoveredListeners.delete(fn)
  }

  /**
   * A note's text, or '' when there's no such file yet. Only a missing file
   * counts as empty: a read that fails on one that exists throws, so the
   * write after it can't replace the note with nothing.
   */
  async readOrEmpty(path: string): Promise<string> {
    return (await this.vault.fs.exists(path)) ? this.vault.read(path) : ''
  }

  /**
   * Keep a version of a note in `.hatch/conflicts`, stamped with the time.
   * Written past the index: a hidden file is never a note, so it can't show up
   * as a task, a page, a link target or a backlink.
   */
  private async keepCopy(path: string, text: string): Promise<string> {
    const base = joinPath(CONFLICTS, path.replace(/\.md$/, ` ${stampOf(this.now())}`))
    let copy = `${base}.md`
    for (let n = 2; await this.vault.fs.exists(copy); n++) copy = `${base} ${n}.md`
    await this.vault.fs.writeText(copy, text)
    return copy
  }

  /** Saves an editor has waiting, by note: a rename or a move saves them first, under the old name */
  private flushes = new Map<string, () => Promise<void>>()
  onFlush(path: string, flush: () => Promise<void>): () => void {
    this.flushes.set(path, flush)
    return () => {
      if (this.flushes.get(path) === flush) this.flushes.delete(path)
    }
  }
  /** Save what an editor has waiting for this note now. A save that fails rejects */
  async flush(path: string): Promise<void> {
    await this.flushes.get(path)?.()
  }

  /**
   * Writes to one note run one after another, each reading the note fresh just
   * before it writes. Two posts in a row from here can't drop one another, and
   * the window for a write from elsewhere (an agent, sync) is the moment
   * between that read and the write.
   */
  private queues = new Map<string, Promise<unknown>>()
  serial<T>(path: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(path) ?? Promise.resolve()).catch(() => {}).then(fn)
    this.queues.set(path, run)
    void run
      .finally(() => {
        if (this.queues.get(path) === run) this.queues.delete(path)
      })
      .catch(() => {})
    return run
  }
}
