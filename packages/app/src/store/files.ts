import { checkProposal } from '@hatch/ai'
import { folderRefsRewriter, parseBase } from '@hatch/bases'
import { componentFile } from '@hatch/blocks'
import { pagesOf, recordAgentWrites } from '@hatch/vault'
import { favoritePaths, moved, readBookmarks, writeBookmarks } from '../favorites.ts'
import { type DeletedFolder, deleteFolderKeeping, describeCounts, isFolder, type MoveOutcome, movedPath, moveTarget, moveWithLinks, pathMapper, remapKeys, restoreDeletedFolder } from '../fileMoves.ts'
import type { Store } from '../store.ts'
import { readTemplateSettings, writeTemplateFolder } from '../templates.ts'
import { sheetText } from '../sheets/sheetText.ts'
import type { AppState } from './state.ts'
import { boardFolder, isBoard, isSessions } from '../views.ts'

/**
 * Renaming, moving and deleting notes, files and folders, and writing changes the chat proposed.
 * Every path change goes through `relocateNow`, so links, comments, history and the tree follow it.
 * Part of the store: call these through `store` (store.ts), which hands them here.
 */
export class FileActions {
  constructor(private readonly store: Store) {}

  /** Copy a note, canvas or collection next to itself as "Name copy", and open it. `andOpen` false stays put (a collection) */
  async duplicateNote(path: string, andOpen = true) {
    const v = this.store.state.vault
    if (!v) return null
    await this.store.flushActive()
    const ext = /\.(md|canvas|base)$/i.exec(path)?.[0] ?? ''
    const to = v.freePath(`${path.slice(0, path.length - ext.length)} copy${ext}`)
    await v.write(to, await v.read(path))
    if (andOpen) this.store.open(to)
    return to
  }

  /** Put an older version of a file back (from a backup), updating the open note in place */
  async restoreFile(path: string, data: Uint8Array) {
    const v = this.store.state.vault
    if (!v) return
    await this.store.flushActive()
    if (/\.(md|canvas|base)$/i.test(path)) {
      const text = new TextDecoder().decode(data)
      // What the note says now stays in its history
      const now = await v.read(path).catch(() => null)
      if (now !== null) void this.store.history.snapshot(path, now)
      await v.write(path, text)
      this.store.sync?.applyExternal?.(path, text)
    } else {
      await v.fs.writeBinary(path, data)
      await v.syncFromDisk()
    }
    this.store.set({ tree: v.tree(), indexVersion: this.store.state.indexVersion + 1 })
  }

  /**
   * Put an accepted change (from the chat) into a note, the way an edit by
   * hand gets there: through the open editor when the note is open, so it can
   * be undone and saves like typing, and through the vault otherwise. The
   * text from before stays in History, and the new text is kept with `label`.
   *
   * It never overwrites: `changed` means the note is no longer what the change
   * was made against, and nothing was written. `done` means the note already
   * says what the change wanted.
   */
  async applyProposal(edit: { path: string; before: string | null; after: string }, label = 'AI edit'): Promise<'applied' | 'changed' | 'done'> {
    const v = this.store.state.vault
    if (!v) return 'changed'
    return this.store.serial(async () => {
      const { path, after } = edit
      // A spreadsheet is read as the chat read it: from its bytes, its byte order mark kept
      const sheet = /\.(csv|tsv)$/i.test(path) && v.has(path) ? await sheetText(v, path) : null
      if (sheet && !sheet.exact) throw new Error('the file is not UTF-8 text, so change it in its grid')
      const current = sheet ? sheet.text : await this.store.currentText(path)
      const check = checkProposal(edit, current)
      if (check !== 'apply') return check
      const md = /\.md$/i.test(path)
      // Only text files Hatch knows: an attachment would lose its bytes. A board or collection must still parse
      if (!md && !TEXT_FILES.test(path)) throw new Error('the chat can only change notes, boards, collections and plain text files')
      if (!md) unparseable(path, after)
      if (current !== null) await this.store.history.snapshot(path, current)
      // Logged first, so the save the editor makes of it next isn't taken for the person's typing
      if (md) await recordAgentWrites(v.fs, [path], 'Hatch chat', new Date(), new Map([[path, after]]))
      const ed = this.store.editor
      // Properties live outside the editor's undo, so a change to them goes in through the file
      if (current !== null && ed && this.store.sync?.holds(path) && frontmatter(current) === frontmatter(after)) {
        // An edit in the editor: undo takes it back, and it saves, syncs and moves comments like typing does
        ed.setMarkdown(after, { keepHistory: true })
        await this.store.flushActive()
      } else if (md) {
        await v.write(path, after)
        if (this.store.sync?.holds(path)) await this.store.takeFromDisk(path)
      } else if (sheet) {
        // A spreadsheet: its grid, if open, hears of the change and shows it
        await v.writeBinary(path, new TextEncoder().encode(after))
      } else {
        await v.fs.writeText(path, after)
        await v.syncFromDisk()
        this.store.sync?.applyExternal?.(path, after)
      }
      void this.store.history.snapshot(path, (await v.read(path).catch(() => null)) ?? after, label)
      // A component the chat made: notes using it draw it now
      if (componentFile(path)) await this.store.loadOwnComponents(v)
      this.store.set({ tree: v.tree(), indexVersion: this.store.state.indexVersion + 1 })
      this.store.syncing.cloud?.soon()
      return 'applied'
    })
  }

  /** A new, empty folder. It is a real folder on disk, so it is still there after a reload. */
  async newFolder(parent?: string) {
    const v = this.store.state.vault
    if (!v) return
    try {
      const path = await v.createFolder(parent ?? this.store.currentFolder())
      this.store.expandTo(path)
      this.store.setCurrentFolder(path)
      return path
    } catch (e) {
      this.store.notify(`Couldn't make the folder: ${e instanceof Error ? e.message : String(e)}`, 'error')
      return
    }
  }

  /** Rename a folder, with everything in it. Returns its new path. `undo` offers to take it back. */
  async renameFolder(path: string, name: string, opts: { undo?: boolean } = {}) {
    const v = this.store.state.vault
    if (!v || !name.trim()) return path
    const to = v.freeFolderPath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', name, path)
    if (to === path) return path
    const done = await this.relocate(path, to)
    if (!done) return path
    const links = linksNote(done)
    // The new name shows where it was typed, so no toast says so. Cmd+Z outside a text field takes it back
    if (opts.undo) this.lastUndo = () => this.undoMove(to, path)
    if (links) this.store.notify(links)
    return to
  }

  /**
   * Move a note, a file or a folder (with everything in it) into a folder.
   * '' is the top of the vault. When the name is taken there it gets a free
   * one, and the toast says so. Returns its new path, or null when it didn't move.
   */
  async moveTo(path: string, folder: string): Promise<string | null> {
    const v = this.store.state.vault
    if (!v) return null
    const target = moveTarget(v, path, folder)
    if (!target) return path
    if ('error' in target) {
      this.store.notify(target.error, 'error')
      return null
    }
    const done = await this.relocate(path, target.to)
    if (!done) return null
    // The folder it went into opens, so it can be seen there
    this.store.expandTo(target.to)
    // It shows in its new folder, so only what can't be seen gets a toast: a new name, or links changed elsewhere
    this.lastUndo = () => this.undoMove(target.to, path)
    const parts: string[] = []
    if (target.clash) parts.push(`It is called “${leaf(target.to)}” there, because “${leaf(path)}” was taken`)
    const links = linksNote(done)
    if (links) parts.push(links)
    if (parts.length) this.store.notify(parts.join('. '))
    return target.to
  }

  /** Put something back where it was before a move or a rename */
  private async undoMove(now: string, was: string) {
    await this.relocate(now, was)
  }

  /** What Cmd+Z outside a text field takes back: the last rename, move or delete */
  private lastUndo: (() => Promise<unknown>) | null = null

  /** The toast's Undo: Cmd+Z doesn't take the same thing back a second time */
  private runUndo(undo: () => Promise<unknown>) {
    if (this.lastUndo === undo) this.lastUndo = null
    void undo()
  }

  /** Take back the last rename, move or delete. False when there is nothing to take back */
  undoLast() {
    const run = this.lastUndo
    if (!run) return false
    this.lastUndo = null
    void run()
    return true
  }

  /** One move at a time, after any note being made */
  private relocate(from: string, to: string): Promise<MoveOutcome | null> {
    return this.store.serial(() => this.relocateNow(from, to))
  }

  /**
   * The one way a note, a file or a folder changes its path: a rename or a
   * move. Links are fixed, and what belongs to each file follows it: saves of
   * the open note, comments, version history, the address and its history,
   * the current folder, folder icons and what is open in the tree.
   */
  private async relocateNow(from: string, to: string): Promise<MoveOutcome | null> {
    const v = this.store.state.vault
    if (!v) return null
    await this.store.flushActive()
    const folderMove = isFolder(v, from)
    const open = this.store.activeFile()
    const openTo = open ? movedPath(open, from, to) : null
    // No save while the files move. One written now would land at the old path after it
    // has moved, or at the new one before the move gets there (and be copied over)
    const sync = this.store.sync
    await sync?.hold?.()
    // A synced folder's access rules move with it, ahead of its files
    if (folderMove) this.store.syncing.withCloud((c) => c.moveRules(from, to))
    const ed = this.store.editor
    let done: MoveOutcome
    try {
      done = await moveWithLinks(v, from, to, {
        // Saves follow the files once they are there. What was typed meanwhile is saved when the hold ends
        moved: (moves) => {
          for (const [a, b] of moves) sync?.retarget(a, b)
        },
        // Collections that filter on a folder keep listing it under its new name
        rewriters: [folderRefsRewriter],
        // The open note is rewritten in the editor (an undoable edit that saves
        // normally), never behind its back on disk
        live: (p) => (ed && this.store.editor === ed && this.store.sync?.holds(p) ? ed.getMarkdown() : null),
        setLive: (_p, text) => ed?.setMarkdown(text, { keepHistory: true }),
        wrote: (p, text) => {
          if (p === (openTo ?? open)) this.store.sync?.applyExternal?.(p, text)
        },
      })
    } catch (e) {
      // The folder stayed where it was: so do its rules
      if (folderMove) this.store.syncing.withCloud((c) => c.moveRules(to, from))
      this.store.notify(e instanceof Error ? e.message : String(e), 'error')
      return null
    } finally {
      sync?.release?.()
    }
    void this.store.comments.movedMany(done.moves, folderMove ? { from, to } : undefined)
    void this.store.history.renamedMany(done.moves)
    for (const [a, b] of done.moves) this.store.ownEdits.moved(a, b)
    const where = pathMapper(done.moves, folderMove ? [[from, to]] : [])
    this.store.router.moved(where)
    const settings = this.store.platform.settings
    // Which view of a collection was showing is remembered per path
    for (const [a, b] of done.moves) {
      if (!a.endsWith('.base')) continue
      const view = settings.get<number | null>(`base-view:${a}`, null)
      if (view !== null) settings.set(`base-view:${b}`, view)
    }
    const patch: Partial<AppState> = {}
    // Favorites and recents follow what moved
    const bookmarks = this.store.state.favorites.some((f) => where(f)) ? await readBookmarks(v) : null
    if (bookmarks) {
      const next = moved(bookmarks, where)
      if (next !== bookmarks) await writeBookmarks(v, next).catch(() => {})
      patch.favorites = favoritePaths(next)
    }
    if (this.store.state.recents.some((r) => where(r))) {
      patch.recents = this.store.state.recents.map((r) => where(r) ?? r)
      settings.set(this.store.recentsKey(), patch.recents)
    }
    const active = this.store.state.activePath
    const activeTo = active ? where(active) : null
    if (activeTo) {
      patch.activePath = activeTo
      settings.set(`last:${this.store.state.vaultLocation || this.store.state.vaultName}`, activeTo)
    }
    const picked = this.store.state.treeFolder
    if (picked) {
      const path = folderMove ? (movedPath(picked.path, from, to) ?? picked.path) : picked.path
      const at = picked.at === active ? (activeTo ?? active) : picked.at
      if (path !== picked.path || at !== picked.at) patch.treeFolder = { path, at }
    }
    if (folderMove) {
      const expanded = remapKeys(this.store.state.expanded, from, to)
      if (expanded !== this.store.state.expanded) {
        patch.expanded = expanded
        settings.set('expanded', expanded)
      }
      const folderIcons = remapKeys(this.store.state.folderIcons, from, to)
      if (folderIcons !== this.store.state.folderIcons) {
        patch.folderIcons = folderIcons
        await v.fs.writeText('.hatch/icons.json', JSON.stringify(folderIcons, null, 2) + '\n').catch(() => {})
      }
      // The templates folder is a setting that names a folder
      try {
        const templates = movedPath((await readTemplateSettings(v)).folder, from, to)
        if (templates !== null) await writeTemplateFolder(v, templates)
      } catch {}
    }
    this.store.set(patch)
    this.store.plugins.emitActiveNote(this.store.activeFile())
    if (done.failed.length) this.store.notify(`Links in ${done.failed.length} ${done.failed.length === 1 ? 'file' : 'files'} could not be updated`, 'warning')
    this.store.syncing.cloud?.soon()
    return done
  }

  /**
   * Delete a folder. One with notes or files in it takes them along: ask
   * first (the tree does). Each note's last text stays in History and its
   * comments are set aside, the same as when one note is deleted.
   */
  async deleteFolder(path: string) {
    const v = this.store.state.vault
    if (!v) return
    const drop = <T>(record: Record<string, T>) => {
      const keys = Object.keys(record).filter((k) => k === path || k.startsWith(`${path}/`))
      if (!keys.length) return record
      const out = { ...record }
      for (const k of keys) delete out[k]
      return out
    }
    try {
      let gone: DeletedFolder | null = null
      if (v.isEmptyFolder(path)) await v.removeEmptyFolder(path)
      else {
        await this.store.flushActive()
        const open = this.store.activeFile()
        if (open?.startsWith(`${path}/`)) this.store.sync?.retarget(open, null)
        gone = await deleteFolderKeeping(v, path, { snapshot: (p, text) => this.store.history.snapshot(p, text), comments: (notes, root) => this.store.comments.deletedMany(notes, root) })
        // Already agreed to here: sync doesn't ask about the same files again
        const agreed = [...gone.notes, ...gone.files]
        this.store.syncing.withCloud((c) => c.allowDeletes(agreed))
      }
      const folderIcons = drop(this.store.state.folderIcons)
      if (folderIcons !== this.store.state.folderIcons) await v.fs.writeText('.hatch/icons.json', JSON.stringify(folderIcons, null, 2) + '\n').catch(() => {})
      const expanded = drop(this.store.state.expanded)
      if (expanded !== this.store.state.expanded) this.store.platform.settings.set('expanded', expanded)
      const active = this.store.state.activePath
      const lost = !!active && !isSessions(active) && (isBoard(active) ? !v.hasFolder(boardFolder(active)) : !v.has(active))
      // History keeps its entries: Back steps over what's gone
      this.store.set({ folderIcons, expanded, ...(lost ? { activePath: v.recent(1)[0]?.path ?? null } : {}) })
      if (lost) this.store.plugins.emitActiveNote(this.store.activeFile())
      // An empty folder just goes: it shows it's gone, and nothing in it is lost
      if (!gone) return
      const held = gone
      const what = describeCounts({ notes: held.notes.length, files: held.files.length })
      const undo = () => this.undeleteFolder(held)
      this.lastUndo = undo
      // Deleting is the one action that keeps an Undo toast: it is the only quick way back, and it says what went with it
      this.store.notify(`Deleted “${leaf(path)}”${what ? ` with ${what}` : ''}`, 'info', { sticky: false, action: { label: 'Undo', run: () => this.runUndo(undo) } })
    } catch (e) {
      this.store.notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  /** Bring a folder that was just deleted back, with what was in it */
  private async undeleteFolder(gone: DeletedFolder) {
    const v = this.store.state.vault
    if (!v) return
    try {
      const { restored, missing } = await restoreDeletedFolder(v, gone)
      this.store.syncing.withCloud((c) => c.forgetDeletes(restored))
      this.store.comments.diskChanged()
      this.store.expandTo(`${gone.folder}/x`)
      if (missing.length) this.store.notify(`“${leaf(gone.folder)}” is back, but ${missing.length} ${missing.length === 1 ? 'file' : 'files'} could not be brought back`, 'warning')
    } catch (e) {
      this.store.notify(`Couldn't bring the folder back: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  }

  /** Rename a note, canvas or collection. Links to it follow. `undo` offers to take it back. */
  async renameNote(path: string, title: string, opts: { undo?: boolean } = {}) {
    const v = this.store.state.vault
    const clean = title.trim().replace(/[\\/:*?"<>|#^[\]]/g, '-')
    if (!v || !clean) return
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
    const ext = /\.(canvas|base|csv|tsv)$/i.exec(path)?.[0] ?? '.md'
    const to = v.freePath(`${dir}${clean}${ext}`)
    if (to === path) return
    const done = await this.relocate(path, to)
    if (!done) return
    const links = linksNote(done)
    // The new name shows where it was typed, so no toast says so. Cmd+Z outside a text field takes it back
    if (opts.undo) this.lastUndo = () => this.undoMove(to, path)
    if (links) this.store.notify(links)
  }

  /** Text files come back whole from Undo, so they go at once. Anything else (an image, a PDF) asks first */
  undoableDelete(path: string) {
    return /\.(md|canvas|base|txt|csv|json)$/i.test(path)
  }

  async deleteNote(path: string) {
    const v = this.store.state.vault
    if (!v) return
    await this.store.flushActive()
    this.store.sync?.retarget(path, null)
    // Keep the last text, so a deleted note can be brought back from History
    const last = await v.read(path).catch(() => null)
    if (last !== null) void this.store.history.snapshot(path, last)
    // Its pages go with it, and Undo brings them back too
    const folder = path.endsWith('.md') ? pagesOf(path) : ''
    let pages: DeletedFolder | null = null
    if (folder && isFolder(v, folder)) {
      const open = this.store.activeFile()
      if (open?.startsWith(`${folder}/`)) this.store.sync?.retarget(open, null)
      pages = await deleteFolderKeeping(v, folder, { snapshot: (p, text) => this.store.history.snapshot(p, text), comments: (notes, root) => this.store.comments.deletedMany(notes, root) })
      const agreed = [...pages.notes, ...pages.files]
      this.store.syncing.withCloud((c) => c.allowDeletes(agreed))
    }
    await v.remove(path)
    void this.store.comments.deleted(path)
    // History keeps its entries: Back steps over a note that's gone
    const active = this.store.state.activePath
    const next = active === path || (folder && active?.startsWith(`${folder}/`)) ? (v.recent(1)[0]?.path ?? null) : active
    this.store.set({ activePath: next })
    this.store.plugins.emitActiveNote(next)
    const count = pages?.notes.length ?? 0
    const undo = async () => {
      if (last !== null) await this.undeleteNote(path, last)
      if (pages) await this.undeleteFolder(pages)
    }
    if (last !== null || pages) this.lastUndo = undo
    this.store.notify(
      `Deleted “${leaf(path)}”${count ? ` with ${count === 1 ? 'its page' : `its ${count} pages`}` : ''}`,
      'info',
      last === null && !pages ? {} : { sticky: false, action: { label: 'Undo', run: () => this.runUndo(undo) } },
    )
  }

  /**
   * Delete notes for good, with no way back in Hatch: the notes, their
   * attachments that no other note uses, their versions in History and their
   * comments, set-aside copies included. Ask first. Returns what went.
   */
  async purgeNotes(paths: readonly string[]): Promise<{ notes: string[]; files: string[] }> {
    const v = this.store.state.vault
    if (!v) return { notes: [], files: [] }
    await this.store.flushActive()
    const notes = paths.filter((p) => v.get(p))
    const purging = new Set(notes)
    // Attachments that go along: the note's own .assets folder, and files it links to that no other note does
    const files = new Set<string>()
    for (const p of notes) {
      const meta = v.get(p)
      const linked = [...(meta?.links ?? []), ...(meta?.embeds ?? [])].map((l) => v.resolveLink(l, p)).filter((f): f is string => !!f && !f.endsWith('.md'))
      for (const f of [...v.attachmentsFor(p), ...linked]) {
        const ownFolder = f.startsWith(`${p.replace(/\.md$/i, '')}.assets/`)
        if (ownFolder || v.backlinks(f).every((b) => purging.has(b.note.path))) files.add(f)
      }
    }
    const removed: string[] = []
    for (const p of notes) {
      this.store.sync?.retarget(p, null)
      await v.remove(p)
      await this.store.history.forget(p)
      removed.push(...(await this.store.comments.purged(p).catch(() => [])))
    }
    for (const f of files) if (v.findPath(f)) await v.remove(f)
    // Their .assets folders, now empty
    for (const p of notes) {
      const dir = `${p.replace(/\.md$/i, '')}.assets`
      if (v.hasFolder(dir) && v.isEmptyFolder(dir)) await v.removeEmptyFolder(dir).catch(() => {})
    }
    // The person said yes already: sync passes the deletions on without asking again
    this.store.syncing.withCloud((c) => c.allowDeletes([...notes, ...files, ...removed]))
    const active = this.store.state.activePath
    const next = active && purging.has(active) ? (v.recent(1)[0]?.path ?? null) : active
    this.store.set({ activePath: next, tree: v.tree(), indexVersion: this.store.state.indexVersion + 1 })
    if (next !== active) this.store.plugins.emitActiveNote(next)
    return { notes, files: [...files] }
  }

  /** Bring a note (or canvas, or collection) that was just deleted back, with its comments */
  private async undeleteNote(path: string, text: string) {
    const v = this.store.state.vault
    if (!v) return
    try {
      if (v.findPath(path)) return this.store.notify(`“${leaf(path)}” is there again already`, 'warning')
      if (path.endsWith('.md')) await v.write(path, text)
      else {
        await v.fs.writeText(path, text)
        await v.syncFromDisk()
      }
      await this.store.comments.restored(path)
      this.store.open(path)
    } catch (e) {
      this.store.notify(`Couldn't bring it back: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  }
}

/** The name of a note or folder as the tree shows it */
export const leaf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.(md|canvas|base)$/i, '')
const linksNote = (done: MoveOutcome) => (done.updated.length ? `Updated links in ${done.updated.length} ${done.updated.length === 1 ? 'file' : 'files'}` : '')

/** The properties block at the top of a note, or '' */
function frontmatter(text: string): string {
  return /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0] ?? ''
}

/** Throws when a board (.canvas, JSON) or collection (.base, YAML) wouldn't parse */
function unparseable(path: string, text: string) {
  try {
    if (/\.canvas$/i.test(path)) JSON.parse(text)
    else if (/\.base$/i.test(path)) parseBase(text)
  } catch {
    throw new Error(`the new ${/\.canvas$/i.test(path) ? 'board' : 'collection'} file would not open`)
  }
}

/** The files besides notes that a proposed change may write */
const TEXT_FILES = /\.(canvas|base|txt|json|ya?ml|csv|tsv)$/i
