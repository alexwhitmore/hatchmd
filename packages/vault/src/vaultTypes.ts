import type { FileEntry } from './fs.ts'
import type { NoteMeta } from './noteIndex.ts'

/** The shapes the vault hands out: its tree, search hits, change events and snapshots */

export interface TreeNode {
  name: string
  path: string
  /** Notes are .md files; canvases are JSON Canvas boards (.canvas); bases are Obsidian Bases views (.base); sheets are .csv and .tsv files, which open in a grid */
  kind: 'folder' | 'note' | 'canvas' | 'base' | 'sheet'
  children?: TreeNode[]
}

export interface SearchHit {
  path: string
  title: string
  score: number
  snippet: string
}

export type VaultEvent =
  | { type: 'changed'; path: string }
  | { type: 'created'; path: string }
  | { type: 'deleted'; path: string }
  | { type: 'renamed'; from: string; to: string }
  /** Many files changed at once (outside edits, sync). Re-read what you need. */
  | { type: 'reindexed'; changed: string[]; removed: string[] }
  /** A file or a folder with everything in it went somewhere else. One pair per file. */
  | { type: 'moved'; moves: [from: string, to: string][] }

/** How a set of moves changes the links in notes. Made by `Vault.planLinkFixes` before the files move. */
export interface LinkFixes {
  /** Notes with a link to fix, by the path they have before the move */
  sources: string[]
  /** The text of the note at `source` (its path before the move) with its links fixed */
  fix(text: string, source: string): string
}

/** Bump when NoteMeta's shape or indexing rules change, so old snapshots are rebuilt */
export const SNAPSHOT_VERSION = 3
export interface VaultSnapshot {
  version: number
  files: FileEntry[]
  notes: NoteMeta[]
  /** Folders on disk, empty ones too. Older snapshots lack it and catch up from the disk. */
  dirs?: string[]
}
