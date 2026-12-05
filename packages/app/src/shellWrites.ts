import type { Store } from './store.ts'

/**
 * Files the desktop shell writes in the open vault itself (a quick capture to
 * Inbox.md). Before the write, what's being typed in that note is saved, so
 * the shell writes on top of it. After it, the tree, search and the open
 * editor take the new text at once.
 */
export function followShellWrites(store: Store): void {
  store.platform.onBeforeFileChange?.(async (path) => {
    if (store.holds(path)) await store.flushActive()
  })
  store.platform.onFilesChanged?.((path) => {
    void store.state.vault
      ?.syncFromDisk()
      .then(() => store.takeFromDisk(path))
      .catch(() => {})
  })
}
