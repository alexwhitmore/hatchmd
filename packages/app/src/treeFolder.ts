// The "current folder": where the next new note, folder, canvas or collection
// goes. It works like the file tree in a code editor. Picking a folder in the
// tree chooses it. Otherwise it follows the open note.

import { boardFolder, isBoard, isSessions } from './views.ts'

/** A folder picked in the tree, and the note that was open when it was picked */
export interface FolderChoice {
  /** Vault path of the folder. '' is the top of the vault. */
  path: string
  at: string | null
}

export const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** The folder the open note (or board) is in */
export function folderOfActive(activePath: string | null): string {
  if (!activePath || isSessions(activePath)) return ''
  if (isBoard(activePath)) return boardFolder(activePath)
  return folderOf(activePath)
}

/**
 * Where new things go. A folder picked in the tree wins until another note
 * is opened. After that the open note's folder is current again, the way the
 * selection in a file tree follows the open file.
 */
export function creationFolder(choice: FolderChoice | null, activePath: string | null, exists: (folder: string) => boolean = () => true): string {
  if (choice && choice.at === activePath && exists(choice.path)) return choice.path
  return folderOfActive(activePath)
}

/** What a click in the tree chooses: a folder is itself, a note is its folder, empty space is the top */
export function folderForClick(target: { kind: string; path: string } | null): string {
  if (!target) return ''
  return target.kind === 'folder' ? target.path : folderOf(target.path)
}
