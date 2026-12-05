import { collectionChart, findCollection, parseBase } from '@hatch/bases'

import type { EditorOptions } from '@hatch/editor'
import type { Store } from './store.ts'
import { vaultFiles } from './vaultFiles.ts'

/**
 * Numbers for ```chart blocks with `collection:`. Collection files are read
 * once and kept until they change on disk. `onLoaded` redraws when a read
 * finishes.
 */
export function collectionChartFor(store: Store, notePath: () => string | null, onLoaded: () => void): NonNullable<EditorOptions['collectionChart']> {
  const texts = new Map<string, { mtime: number; text: string | null }>()
  return (target, o) => {
    const v = store.state.vault
    if (!v) return 'No vault is open'
    const path = findCollection(v, target, notePath() ?? '')
    if (!path) return `No collection called ${target}`
    const mtime = v.entries().find((e) => e.path === path)?.mtime ?? 0
    const cached = texts.get(path)
    if (!cached || cached.mtime !== mtime) {
      texts.set(path, { mtime, text: cached?.text ?? null })
      void v.fs.readText(path).then(
        (text) => {
          texts.set(path, { mtime, text })
          onLoaded()
        },
        () => texts.delete(path),
      )
    }
    const text = texts.get(path)!.text
    if (text === null) return 'Loading the collection'
    try {
      const files = vaultFiles(v, store.state.indexVersion)
      return collectionChart(
        parseBase(text),
        { files, self: files.find((f) => f.path === notePath()) ?? null, resolve: (t, from) => v.resolveLink(t, from), backlinks: (p) => v.backlinks(p).map((b) => b.note.path) },
        o,
      )
    } catch (e) {
      return `The collection can't be read: ${(e as Error).message}`
    }
  }
}
