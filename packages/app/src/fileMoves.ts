import { boardFolder, boardPath, isBoard } from './views.ts'
// Moving, renaming and deleting notes and folders with everything that
// belongs to them. The store calls these and looks after what is open on
// screen. They need only a vault, so they are unit tested on their own.

import { basename, dirname, isFolder, isHiddenPath, joinPath, movedPath, type Vault } from '@hatch/vault'
import { DELETED_COMMENTS_DIR, restoreComments } from '@hatch/comments'

// Moving a note with its links is shared with the MCP server: it lives in @hatch/vault
export { isFolder, movedPath, moveWithLinks, type MoveOutcome } from '@hatch/vault'

/** The same for many moves at once. A board's address (`/board:Folder`) follows its folder. */
export function pathMapper(moved: readonly (readonly [string, string])[], roots: readonly (readonly [string, string])[] = []): (path: string) => string | null {
  const files = new Map(moved)
  return (path) => {
    if (isBoard(path)) {
      for (const [from, to] of roots) {
        const hit = movedPath(boardFolder(path), from, to)
        if (hit !== null) return boardPath(hit)
      }
      return null
    }
    return files.get(path) ?? null
  }
}

/** Rename the keys of a record that are a moved folder or inside it. Returns the same record when none are. */
export function remapKeys<T>(record: Record<string, T>, from: string, to: string): Record<string, T> {
  let out: Record<string, T> | null = null
  for (const key of Object.keys(record)) {
    const hit = movedPath(key, from, to)
    if (hit === null) continue
    out ??= { ...record }
    delete out[key]
    out[hit] = record[key]!
  }
  return out ?? record
}

/**
 * Where something lands when it is moved into `folder` ('' is the top of the
 * vault). Null when it is there already. When the name is taken there, a
 * free one is picked ("Note 1") and `clash` says so.
 */
export function moveTarget(vault: Vault, path: string, folder: string): { to: string; clash: boolean } | { error: string } | null {
  const folderMove = isFolder(vault, path)
  if (!folderMove && !vault.has(path)) return { error: 'That is no longer in your vault' }
  if (folderMove && (folder === path || folder.startsWith(`${path}/`))) return { error: "A folder can't be moved into itself" }
  if (folder && !vault.hasFolder(folder)) return { error: 'That folder is no longer in your vault' }
  if (dirname(path) === folder) return null
  const to = folderMove ? vault.freeFolderPath(folder, basename(path)) : vault.freePath(joinPath(folder, basename(path)))
  return { to, clash: basename(to) !== basename(path) }
}

// -- deleting a folder ---------------------------------------------------------------

/** What a folder holds, for the question asked before it is deleted */
export function folderCounts(vault: Vault, folder: string): { notes: number; files: number } {
  const { files } = vault.folderContents(folder)
  const notes = files.filter((f) => vault.get(f)).length
  return { notes, files: files.length - notes }
}

/** "3 notes and 1 other file", "1 note", "2 files", or "" for an empty folder */
export function describeCounts({ notes, files }: { notes: number; files: number }): string {
  const n = notes ? `${notes} ${notes === 1 ? 'note' : 'notes'}` : ''
  const f = files ? `${files} ${notes ? 'other ' : ''}${files === 1 ? 'file' : 'files'}` : ''
  return n && f ? `${n} and ${f}` : n || f
}

/** A deleted folder, as much as is kept to bring it back */
export interface DeletedFolder {
  folder: string
  notes: string[]
  /** Other files that were in it */
  files: string[]
  /** Folders that were inside it, so empty ones come back too */
  folders: string[]
  /** What the files held. A file is missing here when the folder was too big to keep whole. */
  kept: Map<string, Uint8Array>
}

/** Undo keeps the notes whatever their size, and other files up to this many bytes in all */
const UNDO_KEEP_BYTES = 64 * 1024 * 1024

interface DeleteKeepers {
  /** Keeps a note's last text (the version history) */
  snapshot?(path: string, text: string): Promise<void> | void
  /** Sets the notes' comments aside */
  comments?(notes: string[], folder: string): Promise<void> | void
  keepBytes?: number
}

/**
 * Read a folder from the disk again before it is deleted, so files the index
 * has not seen yet (made by another app, or brought by sync) are counted in
 * the question and kept for undo. Returns what it holds, or null when it is
 * empty on disk too.
 */
export async function folderToDelete(vault: Vault, folder: string): Promise<{ notes: number; files: number } | null> {
  await vault.syncFolder(folder)
  return vault.isEmptyFolder(folder) ? null : folderCounts(vault, folder)
}

/**
 * Delete a folder and everything in it. Each note's last text goes to the
 * version history first, so it can be brought back from there, and comments
 * are set aside the way they are for one deleted note. The folder is read
 * from the disk first, so a file the index had not seen is kept too.
 */
export async function deleteFolderKeeping(vault: Vault, folder: string, keep: DeleteKeepers = {}): Promise<DeletedFolder> {
  await vault.syncFolder(folder)
  const { files, folders } = vault.folderContents(folder)
  const notes = files.filter((f) => vault.get(f))
  const others = files.filter((f) => !vault.get(f))
  const kept = new Map<string, Uint8Array>()
  const decoder = new TextDecoder()
  const waits: Promise<void>[] = []
  for (const note of notes) {
    const data = await vault.readBinary(note).catch(() => null)
    if (!data) continue
    kept.set(note, data)
    const saving = keep.snapshot?.(note, decoder.decode(data))
    if (saving) waits.push(saving)
  }
  let room = keep.keepBytes ?? UNDO_KEEP_BYTES
  const sizes = new Map(vault.entries().map((e) => [e.path, e.size]))
  for (const file of others) {
    if ((sizes.get(file) ?? 0) > room) continue
    const data = await vault.readBinary(file).catch(() => null)
    if (!data || data.byteLength > room) continue
    room -= data.byteLength
    kept.set(file, data)
  }
  await Promise.all(waits)
  await keep.comments?.(notes, folder)
  await vault.removeFolder(folder)
  return { folder, notes, files: others, folders, kept }
}

/**
 * Put a deleted folder back: its folders, its notes, and the other files
 * that were kept. Nothing that has appeared at those paths since is replaced.
 * Returns the paths that came back and the ones that could not.
 */
export async function restoreDeletedFolder(vault: Vault, gone: DeletedFolder): Promise<{ restored: string[]; missing: string[] }> {
  const fs = vault.fs
  await fs.mkdir(gone.folder)
  for (const d of gone.folders) await fs.mkdir(d)
  const restored: string[] = []
  const missing: string[] = []
  for (const path of [...gone.notes, ...gone.files]) {
    const data = gone.kept.get(path)
    if (!data || (await fs.exists(path).catch(() => true))) {
      missing.push(path)
      continue
    }
    await fs.writeBinary(path, data)
    restored.push(path)
  }
  // Comments were set aside when the notes went
  if (await fs.exists(`${DELETED_COMMENTS_DIR}/${gone.folder}`).catch(() => false)) for (const note of gone.notes) if (restored.includes(note)) await restoreComments(fs, note).catch(() => false)
  await vault.syncFromDisk()
  return { restored, missing }
}

/** Folders something can be moved into: every folder in the tree, minus the thing itself and what is inside it */
export function moveDestinations(vault: Vault, path: string): string[] {
  const folderMove = isFolder(vault, path)
  const here = dirname(path)
  return ['', ...vault.folders()].filter((f) => f !== here && !isHiddenPath(f) && !f.split('/').some((seg) => seg.endsWith('.assets')) && !(folderMove && (f === path || f.startsWith(`${path}/`))))
}
