import type { FileSystem } from '@hatch/vault'
import { type CommentFile, type CommentThread, DELETED_COMMENTS_DIR, loadComments, parseComments, saveComments } from './store.ts'

const COMMENTS_DIR = '.hatch/comments'

/** A thread and the note it's on */
export interface FoundThread {
  note: string
  thread: CommentThread
}

/**
 * Every note's comments for an app that isn't the notes app: one change at a
 * time per note, each reading the file fresh, so two quick replies (or a
 * reply here and one from another tab) don't drop each other. A file that
 * can't be read is never written over.
 */
export class CommentBook {
  private queues = new Map<string, Promise<unknown>>()
  private listeners = new Set<() => void>()
  constructor(readonly fs: FileSystem) {}

  async load(note: string): Promise<{ file: CommentFile; broken: boolean }> {
    return loadComments(this.fs, note)
  }

  /** Change a note's comments. Throws when its file is there but can't be read */
  edit(note: string, fn: (file: CommentFile) => CommentFile): Promise<CommentFile> {
    const run = (this.queues.get(note) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const { file, broken } = await loadComments(this.fs, note)
        if (broken) throw new Error("This page's comments file can't be read, so it isn't changed")
        const next = fn(file)
        if (next !== file) await saveComments(this.fs, note, next)
        for (const l of this.listeners) l()
        return next
      })
    this.queues.set(note, run)
    void run
      .finally(() => {
        if (this.queues.get(note) === run) this.queues.delete(note)
      })
      .catch(() => {})
    return run
  }

  /** Told after each change made here (comment files are written past the vault's index) */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  /** The files changed elsewhere (sync, another device): tell the listeners to read again */
  changed() {
    for (const l of this.listeners) l()
  }

  /** Every thread on every note, newest message first. Files that can't be read are skipped */
  async all(): Promise<FoundThread[]> {
    const out: FoundThread[] = []
    const files = (await this.fs.list(COMMENTS_DIR).catch(() => [])).filter(
      (e) => e.kind === 'file' && e.path.endsWith('.md.json') && e.path.startsWith(`${COMMENTS_DIR}/`) && !e.path.startsWith(`${DELETED_COMMENTS_DIR}/`),
    )
    for (const f of files) {
      const note = f.path.slice(COMMENTS_DIR.length + 1, -'.json'.length)
      try {
        for (const thread of parseComments(await this.fs.readText(f.path)).threads) out.push({ note, thread })
      } catch {
        // A damaged file: left out here, and left alone
      }
    }
    const last = (t: CommentThread) => t.messages.at(-1)?.at ?? ''
    return out.sort((a, b) => last(b.thread).localeCompare(last(a.thread)))
  }
}

/** Whether a comment mentions someone as @Name (any capitals, not inside a longer word) */
export function mentions(text: string, name: string): boolean {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}_])@${esc}(?![\\p{L}\\p{N}_])`, 'iu').test(text)
}

/** A thread on the page as a whole, not on a piece of its text */
export const isPageThread = (t: CommentThread) => !t.anchor.quote
