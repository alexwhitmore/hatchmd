import { pageTree, treeFolder } from '@hatch/blocks'
import type { EditorOptions } from '@hatch/editor'
import type { Store } from './store.ts'
import { vaultFiles } from './vaultFiles.ts'

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/**
 * The notes a ```pages block lists in the editor: every note in the vault,
 * by its title or name, with its description. The tree's links are note
 * paths, which the editor opens like [[links]]. It redraws when the vault
 * changes (NoteView refreshes blocks on every index change).
 */
export function pageTreeFor(store: Store, notePath: () => string | null): NonNullable<EditorOptions['pageTree']> {
  return (folder, depth) => {
    const v = store.state.vault
    if (!v) return 'No vault is open'
    const notes = vaultFiles(v, store.state.indexVersion).filter((f) => f.ext === 'md' && f.props?.unlisted !== true)
    const folders = [
      ...new Set(
        notes.flatMap((f) =>
          f.path
            .split('/')
            .slice(0, -1)
            .map((_, i, a) => a.slice(0, i + 1).join('/')),
        ),
      ),
    ]
    const from = notePath() ?? ''
    const dir = treeFolder(folder, from, folders)
    if (dir === null) return `No folder called ${folder.replace(/^\[\[|\]\]$/g, '').trim()}`
    const list = notes.map((f) => {
      const order = Number(f.props?.order)
      return {
        path: f.path,
        title: str(f.props?.sidebar_title) || str(f.props?.title) || f.basename,
        link: f.path,
        description: str(f.props?.description),
        ...(f.props?.order !== undefined && Number.isFinite(order) ? { order } : {}),
      }
    })
    return pageTree(list, dir, depth, from)
  }
}
