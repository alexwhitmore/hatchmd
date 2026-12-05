import type { Editor } from '@hatch/editor'
import type { Vault } from '@hatch/vault'
import { takeWarm } from './warmReads.ts'

export interface SyncEvents {
  onState(state: 'idle' | 'saving' | 'saved' | 'error', error?: string): void
  onConflict(copyPath: string): void
  /** The open note changed on disk and was reloaded into the editor */
  onExternalReload(): void
  /** A note's text reached disk. `prev` is what was there before. Keep it cheap: it runs on every save. */
  onSaved?(path: string, text: string, prev: string): void
  /** The open note is about to be replaced by a newer version from disk. `prev` is the text it had. */
  onReplaced?(path: string, prev: string): void
}

/** True once an editor has been destroyed. Putting text into it would throw. */
const gone = (ed: Editor) => (ed.view as { isDestroyed?: boolean }).isDestroyed === true

const SAVE_DELAY = 350
const POLL_MS = 2500

/** Unsaved text for a note that is no longer in the editor (its save failed). */
interface Pending {
  md: string
  base: string
}

/**
 * Owns the link between the editor and the file it shows. The rules that keep
 * notes safe:
 *  - a save only happens from the editor instance that loaded the note
 *  - "has unsaved edits" is tracked by counting edits, never by comparing
 *    serialized text (some files don't round-trip byte for byte)
 *  - saves run one at a time; a failed save stays pending and retries, even
 *    after you move to another note
 *  - before writing, the file is re-read; changes made elsewhere are merged
 *    (appends) or kept side by side (real conflicts), never overwritten
 */
export class NoteSync {
  /** Path of the note the editor holds, or null */
  path: string | null = null
  /** The editor instance that holds `path` */
  private holder: Editor | null = null
  /** Last content known to be on disk for `path` */
  private base = ''
  /** Edits made in the editor, and how many of them are on disk */
  private edits = 0
  private savedEdits = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private chain: Promise<void> = Promise.resolve()
  private retryMs = 1000
  private poller: ReturnType<typeof setInterval> | null = null
  /** Notes whose last save failed after the editor moved on */
  private pending = new Map<string, Pending>()
  private lastError: string | null = null
  /** Disk text already saved as a conflict copy, per path (so retries don't repeat it) */
  private copied = new Map<string, string>()
  /** True while we put text into the editor ourselves */
  private reloading = false
  /** Holds on saving (a move is under way). Saves wait while it is above 0 */
  private held = 0

  constructor(
    private vault: Vault,
    private editor: () => Editor | null,
    private events: SyncEvents,
  ) {}

  get dirty() {
    return this.edits !== this.savedEdits || this.pending.size > 0
  }

  /** Called on every edit */
  changed() {
    if (this.reloading) return
    this.edits++
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY)
  }

  /** Save now if there are unsaved edits. Resolves when the save (if any) finished. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // Held: the edits stay unsaved and go when the hold ends
    if (this.held) return this.chain
    const ed = this.editor()
    if (ed && ed === this.holder && this.path && this.edits !== this.savedEdits) {
      // Snapshot synchronously: the editor may be destroyed while we wait
      const md = ed.getMarkdown()
      const at = this.edits
      const path = this.path
      this.chain = this.chain.then(() => this.saveOpen(path, md, at)).catch(() => {})
    }
    if (this.pending.size) this.chain = this.chain.then(() => this.savePending()).catch(() => {})
    return this.chain
  }

  /**
   * Write `md` over `path`, given the last version we know was on disk.
   * Returns what is now on disk, or throws.
   */
  private async write(path: string, md: string, base: string): Promise<{ out: string; merged: boolean }> {
    const disk = await this.vault.read(path).catch(() => null)
    let out = md
    let merged = false
    if (disk !== null && disk !== base) {
      if (disk.startsWith(base)) {
        // Someone (an agent, another device) appended: keep both
        out = md + disk.slice(base.length)
        merged = true
      } else {
        // Real conflict: theirs goes next to ours, once
        if (this.copied.get(path) !== disk) {
          const copy = this.vault.freePath(path.replace(/\.md$/, ' (conflict).md'))
          await this.vault.write(copy, disk)
          this.copied.set(path, disk)
          this.events.onConflict(copy)
        }
      }
    }
    await this.vault.write(path, out)
    this.copied.delete(path)
    return { out, merged }
  }

  private async saveOpen(path: string, md: string, at: number) {
    if (path !== this.path) {
      // retargeted (renamed) while queued: save to the new path
      if (this.path === null) return
      path = this.path
    }
    this.events.onState('saving')
    try {
      const prev = this.base
      const { out, merged } = await this.write(path, md, prev)
      this.tell(() => this.events.onSaved?.(path, out, prev))
      if (path === this.path) {
        this.savedEdits = Math.max(this.savedEdits, at)
        if (merged && this.edits === at) {
          // Nothing typed since the snapshot: show the merged text
          this.base = out
          this.reloadEditor(out)
        } else {
          // Typed since: the next save merges the appended part again
          this.base = merged ? md : out
        }
      }
      this.done()
    } catch (e) {
      this.failed(e)
    }
  }

  private async savePending() {
    for (const [path, p] of [...this.pending]) {
      try {
        const { out } = await this.write(path, p.md, p.base)
        this.tell(() => this.events.onSaved?.(path, out, p.base))
        this.pending.delete(path)
      } catch (e) {
        return this.failed(e)
      }
    }
    this.done()
  }

  private done() {
    this.retryMs = 1000
    this.lastError = null
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.events.onState(this.dirty ? 'error' : 'saved', this.dirty ? (this.lastError ?? undefined) : undefined)
  }

  private failed(e: unknown) {
    this.lastError = e instanceof Error ? e.message : String(e)
    this.events.onState('error', this.lastError)
    // stay dirty and try again with backoff
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      // force the open note's snapshot to be retaken
      void this.flush()
    }, this.retryMs)
    this.retryMs = Math.min(this.retryMs * 2, 30_000)
  }

  /** The open note's unsaved text moves to the pending list so it keeps retrying. */
  private park() {
    const ed = this.holder
    if (!this.path || !ed || this.edits === this.savedEdits) return
    this.pending.set(this.path, { md: ed.getMarkdown(), base: this.base })
    this.savedEdits = this.edits
  }

  /**
   * Show a note whose text was already read, in the same frame. Only for the
   * first note in an editor: false when something else is open or waiting to save.
   */
  show(path: string, ed: Editor, md: string): boolean {
    if (this.path || this.holder || this.pending.has(path)) return false
    this.path = path
    this.base = md
    ed.setMarkdown(md)
    this.holder = ed
    this.edits = this.savedEdits = 0
    return true
  }

  /** Load a note into an editor. Flushes the previous note first. */
  async load(path: string, ed: Editor): Promise<string | null> {
    await this.flush()
    // A failed save keeps retrying in the background instead of being dropped
    this.park()
    // Detach before the async read so nothing can save into the wrong file,
    // and stop typing from landing in the outgoing note
    this.holder = null
    this.path = path
    ed.view.dom.setAttribute('contenteditable', 'false')
    const parked = this.pending.get(path)
    const md = parked ? parked.md : await (takeWarm(this.vault, path) ?? this.vault.read(path).catch(() => null))
    // The editor was closed or rebuilt while the file was read (a note opened, then
    // a canvas right after). Nothing goes into it. A rebuilt editor adopts the note.
    if (gone(ed)) return null
    ed.view.dom.setAttribute('contenteditable', 'true')
    if (this.path !== path) return null
    if (parked) {
      // Coming back to a note whose save failed: continue from the unsaved text
      this.pending.delete(path)
      this.base = parked.base
      ed.setMarkdown(parked.md)
      this.holder = ed
      this.edits = this.savedEdits + 1
      void this.flush()
      return parked.md
    }
    this.base = md ?? ''
    ed.setMarkdown(this.base)
    this.holder = ed
    this.edits = this.savedEdits = 0
    if (!this.pending.size) this.events.onState('idle')
    return this.base
  }

  /** The editor was rebuilt: put the same note into the new instance. */
  async adopt(ed: Editor) {
    if (!this.path) return
    const path = this.path
    await this.chain
    if (this.edits !== this.savedEdits) {
      // Unsaved text from the old instance would be lost; keep it pending
      this.park()
    }
    const md = this.pending.get(path)?.md ?? (await this.vault.read(path).catch(() => this.base))
    if (this.path !== path || gone(ed)) return
    if (!this.pending.has(path)) this.base = md
    ed.setMarkdown(md)
    this.holder = ed
  }

  /**
   * Stop saving while files move: save what there is first, then hold every
   * later save (typing goes on). Resolves once nothing is being written. Call
   * `release` after, whatever happened.
   */
  hold(): Promise<void> {
    const saved = this.flush()
    this.held++
    return saved
  }

  /** Saves go on. What was typed while held is saved now, to wherever the note is by then. */
  release() {
    if (!this.held) return
    this.held--
    if (!this.held && this.dirty) void this.flush()
  }

  /** A rename or delete is happening: point saves at the new path (or stop). */
  retarget(from: string, to: string | null) {
    const p = this.pending.get(from)
    if (p) {
      this.pending.delete(from)
      if (to) this.pending.set(to, p)
    }
    if (this.path !== from) return
    if (to === null) {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
      this.holder = null
      this.savedEdits = this.edits
    }
    this.path = to
  }

  holds(path: string, ed: Editor | null) {
    return this.path === path && !!ed && this.holder === ed
  }

  /**
   * Something in Hatch rewrote the open note (link update on rename, a
   * property change). Put the new text in the editor and treat it as on disk.
   */
  applyExternal(path: string, md: string) {
    if (path !== this.path || !this.holder) return false
    const prev = this.base
    this.tell(() => this.events.onSaved?.(path, md, prev))
    this.base = md
    this.reloadEditor(md)
    return true
  }

  /**
   * Something outside the editor just wrote `path` (an agent the person allowed).
   * Take it now instead of at the next poll: with nothing unsaved the editor shows
   * the new text, and with unsaved typing the save merges or keeps both.
   */
  async fromDisk(path: string): Promise<void> {
    if (path !== this.path) return
    if (this.timer || this.edits !== this.savedEdits) await this.flush()
    await this.check(true)
  }

  /** Poll the open note for changes made outside Hatch. */
  watch() {
    this.unwatch()
    this.poller = setInterval(() => void this.check(), POLL_MS)
    addEventListener('focus', this.onFocus)
  }
  unwatch() {
    if (this.poller) clearInterval(this.poller)
    this.poller = null
    removeEventListener('focus', this.onFocus)
  }
  private onFocus = () => void this.check()

  private async check(now = false) {
    const path = this.path
    const ed = this.editor()
    // Nothing is taken from disk while a move is under way: the file is between two places
    if (!path || !ed || ed !== this.holder || this.timer || this.held || (!now && document.hidden)) return
    await this.chain
    const base = this.base
    const edits = this.edits
    const disk = await this.vault.read(path).catch(() => null)
    // Anything that happened while we were reading wins over this check
    if (disk === null || disk === base || path !== this.path || this.base !== base || this.edits !== edits || this.timer || this.held || ed !== this.holder) return
    if (this.edits === this.savedEdits) {
      // No local edits: take the new version
      this.tell(() => this.events.onReplaced?.(path, base))
      this.base = disk
      this.reloadEditor(disk)
      await this.vault.refresh(path)
      this.events.onExternalReload()
    } else {
      // Local edits too: the next save merges or keeps both
      void this.flush()
    }
  }

  /** Tell a listener that only watches (version history). It can never fail a save. */
  private tell(fn: () => void) {
    try {
      fn()
    } catch {}
  }

  private reloadEditor(md: string) {
    const ed = this.holder
    if (!ed || gone(ed)) return
    const { from } = ed.view.state.selection
    this.reloading = true
    try {
      ed.setMarkdown(md, { keepHistory: true })
    } finally {
      this.reloading = false
    }
    // keep the caret roughly where it was
    try {
      const size = ed.view.state.doc.content.size
      const pos = Math.min(from, size)
      const sel = ed.view.state.selection.constructor as unknown as { near(p: unknown): unknown }
      ed.view.dispatch(ed.view.state.tr.setSelection(sel.near(ed.view.state.doc.resolve(pos)) as never))
    } catch {}
  }
}
