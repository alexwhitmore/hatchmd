import { commentRange, commentSelection, type CommentRange, resolveAnchors, revealRange, setCommentRanges, type TextAnchor } from '@hatch/editor'
import type { HatchPlugin } from '@hatch/plugin-api'
import type { Vault } from '@hatch/vault'
import {
  addReply,
  addThread,
  type CommentFile,
  type CommentThread,
  deleteThread,
  emptyComments,
  loadComments,
  mergeComments,
  moveComments,
  moveCommentsMany,
  pruneDeletedComments,
  purgeComments,
  removeComments,
  removeCommentsMany,
  restoreComments,
  sameComments,
  saveComments,
  setResolved,
} from '@hatch/comments'
import { commentsCode, mountLater } from './deferred.ts'
import type { Store } from './store.ts'

/**
 * Comments on the open note: the panel beside it, the highlights in the
 * editor, and the file they are saved in (see commentStore.ts). The note
 * itself never changes. Each thread remembers the text it is about and is
 * found again by that text whenever the note loads or changes.
 *
 * The file can change under an open note (sync, another app). So every save
 * reads it again and puts this session's changes on top (`mergeComments`),
 * and `diskChanged` reloads it when the vault says files changed.
 */

const COMMENTS_PANEL = 'comments:comments'
/** The highlight for a comment that is still being written */
const DRAFT_ID = '~draft'
const SHOW_RESOLVED = 'comments:showResolved'
export const ADD_HOTKEY = 'Mod-Alt-m'

export interface CommentItem {
  thread: CommentThread
  /** Where its text is in the note now, or null when the text is gone */
  range: { from: number; to: number } | null
}

export interface CommentsState {
  /** The note the comments belong to, or null when no note is open */
  path: string | null
  /** Still reading the file, or waiting for the note to show */
  loading: boolean
  /** The file is there but can't be read. Nothing is saved over it */
  broken: boolean
  /** Threads in the order their text appears in the note, detached ones last */
  items: CommentItem[]
  /** The thread being looked at */
  active: string | null
  /** A new comment being written, and the text it is about */
  draft: { anchor: TextAnchor; key: number; focus: boolean } | null
  showResolved: boolean
}

export class CommentsController {
  state: CommentsState = { path: null, loading: false, broken: false, items: [], active: null, draft: null, showResolved: false }
  private listeners = new Set<() => void>()
  private file: CommentFile = emptyComments()
  /** The file as it was last read or written. What differs in `file` was changed here and not saved yet */
  private base: CommentFile = emptyComments()
  /** Stands for the open note. A new one each time another note opens, the same one through a rename */
  private note: object = {}
  private vault: Vault | null = null
  /** Text typed and not sent yet, by note and box, so it is still there when the note opens again */
  private unsent = new Map<string, { anchor?: TextAnchor; text: string }>()
  private reloading = false
  private pruned = new WeakSet<Vault>()
  /** The editor is showing the note the comments belong to */
  private docReady = false
  /** The note's comments file has been read */
  private fileReady = false
  /** A rename under way: the app still calls the note by its old name for a moment */
  private renamed: { from: string; to: string } | null = null
  private loads = 0
  private drafts = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Saves and moves run one after another */
  private writes: Promise<unknown> = Promise.resolve()
  /** People can turn comments off in Settings */
  private on = false

  constructor(readonly store: Store) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get = () => this.state
  private set(patch: Partial<CommentsState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn()
  }

  /** The name comments are signed with */
  author(): string {
    return this.store.state.account.user?.name?.trim() || 'You'
  }

  /** The first note's comments, read while the vault opened, so its highlights are in the first frame */
  private early: { vault: Vault; path: string; read: { file: CommentFile; broken: boolean } } | null = null
  prime(vault: Vault, path: string, read: { file: CommentFile; broken: boolean }) {
    this.early = this.on ? { vault, path, read } : null
  }

  start() {
    this.on = true
    this.set({ showResolved: this.store.platform.settings.get(SHOW_RESOLVED, false) })
    this.follow()
    // Turned on with a note already showing
    if (this.state.path && this.store.editor) this.docReady = true
    // Back from another app, which may have changed the file
    if (typeof addEventListener === 'function') addEventListener('focus', this.diskChanged)
  }
  stop() {
    this.on = false
    if (typeof removeEventListener === 'function') removeEventListener('focus', this.diskChanged)
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.vault = null
    this.unsent.clear()
    this.note = {}
    this.file = emptyComments()
    this.base = emptyComments()
    this.docReady = false
    this.fileReady = false
    this.loads++
    this.set({ path: null, loading: false, broken: false, items: [], active: null, draft: null })
    this.push([])
  }

  /** Follow the open note: read its comments when another note opens. True when it was another note */
  follow(): boolean {
    const v = this.store.state.vault
    let open = this.store.activeFile()
    if (this.renamed) {
      if (open === this.renamed.from) open = this.renamed.to
      else this.renamed = null
    }
    const path = v && open && open.toLowerCase().endsWith('.md') ? open : null
    if (path === this.state.path && v === this.vault) return false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    // A comment being written waits for its note to open again
    if (v !== this.vault) this.unsent.clear()
    else if (this.state.path && !this.unsent.get(unsentKey(this.state.path, DRAFT_ID))?.text.trim()) this.unsent.delete(unsentKey(this.state.path, DRAFT_ID))
    const waiting = path ? this.unsent.get(unsentKey(path, DRAFT_ID)) : undefined
    this.vault = v
    this.note = {}
    this.file = emptyComments()
    this.base = emptyComments()
    this.docReady = false
    this.fileReady = false
    const load = ++this.loads
    const early = this.early && this.early.vault === v && this.early.path === path ? this.early.read : null
    this.early = null
    this.set({ path, loading: !!path && !early, broken: false, items: [], active: null, draft: waiting?.anchor ? { anchor: waiting.anchor, key: ++this.drafts, focus: false } : null })
    this.push([])
    if (!path || !v) return true
    const loaded = (r: { file: CommentFile; broken: boolean }) => {
      if (load !== this.loads) return
      // A comment sent before the file was read stays
      this.file = mergeComments(this.base, this.file, r.file)
      this.base = r.file
      this.fileReady = true
      this.set({ broken: r.broken })
      this.resolve()
      // The note normally says when it has loaded. If that was missed, carry on anyway
      if (!this.docReady)
        this.timer = setTimeout(() => {
          this.timer = null
          this.docReady = true
          this.resolve()
        }, 1500)
    }
    if (early) loaded(early)
    else void this.writes.then(() => loadComments(v.fs, path)).then(loaded)
    return true
  }

  /** The note's text changed, or the note finished loading into the editor */
  editorChanged() {
    // The open note can change without word of it (deleted on another device)
    this.follow()
    if (!this.state.path) return
    if (!this.docReady) {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
      this.docReady = true
      this.resolve()
      return
    }
    // While typing, the editor keeps highlights in place. Catch up a moment later
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.resolve()
    }, 250)
  }

  /** Find every thread's text in the note as it is now, and highlight what was found */
  private resolve() {
    const ed = this.store.editor
    if (!ed || !this.docReady || !this.fileReady || !this.state.path) return
    const doc = ed.view.state.doc
    const found = resolveAnchors(doc, this.file.threads).map(({ item, range }): CommentItem => ({ thread: item, range }))
    const placed = found.filter((i) => i.range).sort((a, b) => a.range!.from - b.range!.from || a.range!.to - b.range!.to)
    const items = [...placed, ...found.filter((i) => !i.range)]
    const { active, draft } = this.state
    // Open threads are highlighted. A resolved one only while it is being looked at
    const ranges: CommentRange[] = placed.filter((i) => !i.thread.resolved || i.thread.id === active).map((i) => ({ id: i.thread.id, ...i.range!, active: i.thread.id === active }))
    const drafting = draft ? resolveAnchors(doc, [draft])[0]!.range : null
    if (drafting) ranges.push({ id: DRAFT_ID, ...drafting, active: true })
    this.set({ items, loading: false })
    this.push(ranges)
  }

  private push(ranges: CommentRange[]) {
    const ed = this.store.editor
    if (ed) setCommentRanges(ed.view, ranges)
  }

  private showPanel() {
    if (this.store.state.panel !== COMMENTS_PANEL) this.store.togglePanel(COMMENTS_PANEL)
  }

  private writable(): boolean {
    if (!this.state.broken) return true
    this.store.notify('The comments for this note could not be read, so they are left as they are.', 'warning')
    return false
  }

  /**
   * Save this session's changes. The file is read again first, so comments
   * that arrived from another device since the note opened are kept.
   */
  private save() {
    const v = this.vault
    const path = this.state.path
    const note = this.note
    const then = { file: this.file, base: this.base }
    if (!v || !path) return
    this.writes = this.writes
      .then(async () => {
        const disk = await loadComments(v.fs, path)
        // The note may have closed since. Its last changes are still saved
        const here = note === this.note
        if (disk.broken) {
          if (here) this.set({ broken: true })
          throw new Error('The comments file for this note can no longer be read, so it is left as it is.')
        }
        const local = here ? this.file : then.file
        const merged = mergeComments(here ? this.base : then.base, local, disk.file)
        await saveComments(v.fs, path, merged)
        if (note !== this.note) return
        // Anything changed while it was writing goes on top
        const now = this.file
        this.file = now === local ? merged : mergeComments(local, now, merged)
        this.base = merged
        if (!sameComments(this.file, now)) this.resolve()
      })
      .catch((e) => this.store.notify(`Your comment could not be saved: ${e instanceof Error ? e.message : String(e)}`, 'error'))
  }

  /**
   * The comments file may have changed on disk (sync, another app). Read it
   * again and keep what this session changed.
   */
  diskChanged = () => {
    const v = this.vault
    const path = this.state.path
    const note = this.note
    if (!this.on || !v || !path || !this.fileReady || this.reloading) return
    this.reloading = true
    this.writes = this.writes
      .then(async () => {
        this.reloading = false
        if (note !== this.note) return
        const disk = await loadComments(v.fs, path)
        if (note !== this.note) return
        if (disk.broken) {
          if (!this.state.broken) this.set({ broken: true })
          return
        }
        const was = this.state.broken
        const merged = was ? disk.file : mergeComments(this.base, this.file, disk.file)
        this.base = disk.file
        if (!was && sameComments(merged, this.file)) return
        this.file = merged
        const active = this.state.active
        this.set({ broken: false, active: active && merged.threads.some((t) => t.id === active) ? active : null })
        this.resolve()
      })
      .catch(() => {
        this.reloading = false
      })
  }

  /** Text typed in a box and not sent yet. `id` is a thread, or the new comment */
  unsentText(id: string = DRAFT_ID): string {
    return (this.state.path && this.unsent.get(unsentKey(this.state.path, id))?.text) || ''
  }
  keepUnsent(text: string, id: string = DRAFT_ID) {
    const path = this.state.path
    if (!path) return
    const key = unsentKey(path, id)
    const anchor = this.unsent.get(key)?.anchor
    if (text || anchor) this.unsent.set(key, { anchor, text })
    else this.unsent.delete(key)
  }

  /** Start a comment on the selected text. The panel opens with a box to write in */
  begin(sel?: TextAnchor | null) {
    const ed = this.store.editor
    if (!this.on) return this.store.notify('Comments are turned off. Turn them on in Settings, under Plugins.')
    if (!this.state.path || !ed) return this.store.notify('Open a note to comment on it.')
    const picked = sel ?? commentSelection(ed.view)
    if (!picked) return this.store.notify('Select some text to comment on it.')
    if (!this.writable()) return
    // It can start before the note's first change was heard
    this.docReady = true
    const anchor = { quote: picked.quote, prefix: picked.prefix, suffix: picked.suffix }
    // Words already typed for a comment move to the new selection
    this.unsent.set(unsentKey(this.state.path, DRAFT_ID), { anchor, text: this.unsentText() })
    this.set({ draft: { anchor, key: ++this.drafts, focus: true }, active: null })
    this.showPanel()
    this.resolve()
  }

  /** Save the comment being written as a new thread */
  submitDraft(text: string) {
    const { draft } = this.state
    if (!draft || !text.trim() || !this.writable()) return
    const added = addThread(this.file, draft.anchor, this.author(), text)
    this.file = added.file
    if (this.state.path) this.unsent.delete(unsentKey(this.state.path, DRAFT_ID))
    this.set({ draft: null, active: added.id })
    this.save()
    this.resolve()
  }
  cancelDraft() {
    if (!this.state.draft) return
    if (this.state.path) this.unsent.delete(unsentKey(this.state.path, DRAFT_ID))
    this.set({ draft: null })
    this.resolve()
    this.store.editor?.view.focus()
  }

  reply(id: string, text: string) {
    if (!text.trim() || !this.writable()) return
    this.file = addReply(this.file, id, this.author(), text)
    if (this.state.path) this.unsent.delete(unsentKey(this.state.path, id))
    this.save()
    this.resolve()
  }
  setResolved(id: string, resolved: boolean) {
    if (!this.writable()) return
    this.file = setResolved(this.file, id, resolved)
    if (resolved && this.state.active === id) this.set({ active: null })
    this.save()
    this.resolve()
  }
  remove(id: string) {
    if (!this.writable()) return
    this.file = deleteThread(this.file, id)
    if (this.state.path) this.unsent.delete(unsentKey(this.state.path, id))
    if (this.state.active === id) this.set({ active: null })
    this.save()
    this.resolve()
  }

  /** Look at a thread. From the panel, the note scrolls to its text */
  select(id: string, opts: { reveal?: boolean } = {}) {
    this.set({ active: id })
    this.resolve()
    const ed = this.store.editor
    const range = ed && opts.reveal ? commentRange(ed.view, id) : null
    if (ed && range) revealRange(ed.view, range.from)
  }

  /** A highlight was clicked in the note */
  clicked(id: string) {
    if (id === DRAFT_ID || !this.on) return
    this.showPanel()
    this.select(id)
  }

  setShowResolved(showResolved: boolean) {
    this.store.platform.settings.set(SHOW_RESOLVED, showResolved)
    this.set({ showResolved })
  }

  /** A note was renamed or moved in the app: its comments go with it */
  moved(from: string, to: string): Promise<void> {
    const v = this.store.state.vault
    if (!v) return Promise.resolve()
    if (v === this.vault)
      for (const [key, kept] of [...this.unsent]) {
        if (!key.startsWith(`${from}\n`)) continue
        this.unsent.delete(key)
        this.unsent.set(`${to}\n${key.slice(from.length + 1)}`, kept)
      }
    // Keep showing the same threads under the new name
    if (this.state.path === from && this.vault === v) {
      this.renamed = { from, to }
      this.set({ path: to })
    }
    const run = this.writes.then(() => moveComments(v.fs, from, to))
    this.writes = run.catch(() => {})
    return run.then(
      () => {},
      (e) => this.store.notify(`The comments for this note could not be moved: ${e instanceof Error ? e.message : String(e)}`, 'warning'),
    )
  }

  /** A folder was renamed or moved in the app: the comments of every note in it go along. `root` is the folder, before and after */
  movedMany(moves: readonly (readonly [string, string])[], root?: { from: string; to: string }): Promise<void> {
    const v = this.store.state.vault
    if (!v || !moves.length) return Promise.resolve()
    const where = new Map(moves)
    if (v === this.vault)
      for (const [key, kept] of [...this.unsent]) {
        const cut = key.indexOf('\n')
        const to = where.get(key.slice(0, cut))
        if (to === undefined) continue
        this.unsent.delete(key)
        this.unsent.set(`${to}${key.slice(cut)}`, kept)
      }
    // Keep showing the same threads under the new name
    const open = this.state.path
    const openTo = open && this.vault === v ? where.get(open) : undefined
    if (open && openTo) {
      this.renamed = { from: open, to: openTo }
      this.set({ path: openTo })
    }
    const run = this.writes.then(() => moveCommentsMany(v.fs, moves, root))
    this.writes = run.catch(() => {})
    return run.then(
      () => {},
      (e) => this.store.notify(`The comments for these notes could not be moved: ${e instanceof Error ? e.message : String(e)}`, 'warning'),
    )
  }

  /** A folder was deleted in the app: the comments of its notes are set aside, in case the notes are brought back */
  deletedMany(notes: readonly string[], root: string): Promise<void> {
    const v = this.store.state.vault
    if (!v) return Promise.resolve()
    if (v === this.vault) for (const key of [...this.unsent.keys()]) if (key.startsWith(`${root}/`)) this.unsent.delete(key)
    const run = this.writes.then(() => removeCommentsMany(v.fs, notes, root))
    this.writes = run.catch(() => {})
    return run.then(
      () => {},
      (e) => this.store.notify(`The comments for these notes could not be kept: ${e instanceof Error ? e.message : String(e)}`, 'warning'),
    )
  }

  /** A note was deleted for good: its comments go with it, set-aside copies too. Resolves to the files removed. */
  purged(path: string): Promise<string[]> {
    const v = this.store.state.vault
    if (!v) return Promise.resolve([])
    if (v === this.vault) for (const key of [...this.unsent.keys()]) if (key.startsWith(`${path}\n`)) this.unsent.delete(key)
    const run = this.writes.then(() => purgeComments(v.fs, path))
    this.writes = run.catch(() => {})
    return run
  }

  /** A note was deleted in the app: its comments are set aside, in case History brings it back */
  deleted(path: string): Promise<void> {
    const v = this.store.state.vault
    if (!v) return Promise.resolve()
    if (v === this.vault) for (const key of [...this.unsent.keys()]) if (key.startsWith(`${path}\n`)) this.unsent.delete(key)
    const run = this.writes.then(() => removeComments(v.fs, path))
    this.writes = run.catch(() => {})
    // Now and then, clear out the comments of notes deleted long ago
    if (!this.pruned.has(v)) {
      this.pruned.add(v)
      this.writes = this.writes.then(() => pruneDeletedComments(v.fs)).catch(() => {})
    }
    return run.then(
      () => {},
      (e) => this.store.notify(`The comments for this note could not be kept: ${e instanceof Error ? e.message : String(e)}`, 'warning'),
    )
  }

  /** A deleted note was brought back: so are its comments. Call it before the note opens */
  restored(path: string): Promise<void> {
    const v = this.store.state.vault
    if (!v) return Promise.resolve()
    const run = this.writes.then(() => restoreComments(v.fs, path))
    this.writes = run.catch(() => {})
    return run.then(
      (back) => {
        if (back && this.state.path === path) this.diskChanged()
      },
      () => {},
    )
  }
}

const unsentKey = (path: string, id: string) => `${path}\n${id}`

export function commentsPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'comments',
      name: 'Comments',
      version: '1.0.0',
      description: 'Comment on text in a note. Comments are kept beside your notes, never in them.',
      permissions: ['vault:read', 'vault:write', 'editor', 'ui'],
      icon: 'comment',
      builtin: true,
    },
    activate(ctx) {
      const c = store.comments
      c.start()
      ctx.workspace.onActiveNoteChange(() => void c.follow())
      ctx.editor!.onChange(() => c.editorChanged())
      ctx.subscriptions.push(() => c.stop())
      ctx.ui!.addPanel({ id: 'comments', title: 'Comments', icon: 'comment', render: (el) => mountLater(el, commentsCode, (m) => <m.CommentsPanel c={c} />) })
      ctx.ui!.addCommand({ id: 'add', title: 'Add comment', icon: 'comment', hotkey: ADD_HOTKEY, run: () => c.begin() })
      ctx.ui!.addCommand({ id: 'show', title: 'Show comments', icon: 'comment', run: () => store.togglePanel(COMMENTS_PANEL) })
    },
  }
}
