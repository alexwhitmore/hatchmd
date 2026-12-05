// Pages inside a note. A page made inside "Trip.md" goes in a folder named
// after it ("Trip/"), which is how Obsidian vaults keep a note's sub-notes.
// The tree shows the two as one row: the note, with the folder's contents
// under it. The folder gets no row of its own.

import type { TreeNode } from '@hatch/vault'

export interface PageItem {
  node: TreeNode
  /** The folder that holds this note's pages, shown under the note */
  pages?: TreeNode
}

/**
 * One level of the tree with each note's pages folder folded into the note.
 * A folder joins a note in the same folder whose name is the folder's name
 * plus ".md". `keep` lists folders that stay rows of their own (boards).
 */
export function withPages(nodes: readonly TreeNode[], keep: ReadonlySet<string> = new Set()): PageItem[] {
  const folders = new Map<string, TreeNode>()
  for (const n of nodes) if (n.kind === 'folder' && !keep.has(n.path)) folders.set(`${n.path}.md`, n)
  const joined = new Set<TreeNode>()
  for (const n of nodes) {
    const f = n.kind === 'note' ? folders.get(n.path) : undefined
    if (f) joined.add(f)
  }
  const out: PageItem[] = []
  for (const n of nodes) {
    if (joined.has(n)) continue
    const pages = n.kind === 'note' ? folders.get(n.path) : undefined
    out.push(pages ? { node: n, pages } : { node: n })
  }
  return out
}
