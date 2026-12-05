import { oneAtATime, Vault } from '@hatch/vault'
import type { OpenedVault } from './index.ts'
import { loadSnapshot, saveSnapshot } from './snapshots.ts'

export interface Workspace {
  vault: Vault
  /** Done once the index matches the disk. Creates and renames wait for it, so they never take the name of a file added since the index was saved */
  synced: Promise<unknown>
  /** Read the disk again (files changed outside, the move log). Never overlapping; a hidden page waits until it's back in view */
  refresh(): Promise<unknown>
  /** The folder's name while the vault is a real folder that agents can also write to, else null */
  folder: string | null
  /** Told each time `synced` changes (a failed first catch-up that a later read fixed) */
  onSynced(fn: (synced: Promise<unknown>) => void): () => void
  /** Stop watching and saving: call it before opening another vault */
  stop(): void
}

export interface WorkspaceOptions {
  /** Where the saved index is kept: one per app and folder (`team:<location>`) */
  key: string
  /** A folder just picked is read in full: another folder with the same name may have left an index under this key */
  picked?: boolean
  /** The files a new, empty workspace starts with (the guide agents read, a few examples) */
  seed?: () => Record<string, string>
}

/**
 * Open a vault the way a Hatch app on the web needs it: from the index saved
 * last time when there is one, so a big workspace opens at once, then caught
 * up with the disk. The index is saved again a little after each change and
 * when the page goes away. A real folder (one an agent or a sync client also
 * writes) is read again every few seconds while the page is in view.
 */
export async function openWorkspace(opened: OpenedVault, o: WorkspaceOptions): Promise<Workspace> {
  const key = o.key
  const snap = o.picked ? null : await loadSnapshot(key)
  const saved = snap ? Vault.fromSnapshot(opened.fs, opened.name, snap) : null
  // An empty index is never trusted: the starter files below would be written over whatever the folder holds now
  const fromSnap = saved?.allFiles().length ? saved : null
  const vault = fromSnap ?? (await Vault.open(opened.fs, opened.name))
  if (!vault.allFiles().length && o.seed) await vault.writeNew(new Map(Object.entries(o.seed())))

  // Once another vault opens, nothing still waiting (a timer, idle time) saves this one: it would land under the next vault's key
  let stopped = false
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(saveTimer)
    if (!stopped) void saveSnapshot(key, vault.snapshot())
  }
  // Copying the index takes a moment on a big workspace: done when the page is idle, so it never lands on a click
  const saveIdle = () => ('requestIdleCallback' in window ? requestIdleCallback(save, { timeout: 5000 }) : save())
  const offSave = vault.on(() => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveIdle, 3000)
  })
  addEventListener('pagehide', save)

  const listeners = new Set<(s: Promise<unknown>) => void>()
  let synced: Promise<unknown> = Promise.resolve()
  const setSynced = (s: Promise<unknown>) => {
    synced = s
    for (const fn of listeners) fn(s)
  }
  // A sync that fails is tried once more; if that fails too, creates and renames refuse until a later sync works
  let syncing: Promise<unknown> = Promise.resolve()
  if (fromSnap) {
    synced = vault
      .syncFromDisk()
      .catch(() => vault.syncFromDisk())
      .then(() => vault.moveLog.load().catch(() => {}))
    syncing = synced.catch(() => {})
  }
  // Reads never overlap (two at once could each drop what the other just found) and wait for the first catch-up.
  // Asked for again and again (another tab saving as you type), one runs and at most one more waits
  const readDisk = oneAtATime(() => {
    syncing = syncing
      .then(() => vault.syncFromDisk())
      .then((r) => {
        setSynced(Promise.resolve())
        return r.changed || r.removed ? vault.moveLog.load() : undefined
      })
      .catch(() => {})
    return syncing
  })
  let stale = false
  const refresh = () => {
    if (document.visibilityState !== 'visible') {
      stale = true
      return Promise.resolve()
    }
    stale = false
    return readDisk()
  }
  const onVisible = () => {
    if (stale) void refresh()
  }
  document.addEventListener('visibilitychange', onVisible)
  const folder = opened.location?.startsWith('folder:') ? opened.name : null
  // The browser's file system has no change events: a real folder is read again every few seconds while in view
  const timer = folder
    ? setInterval(() => {
        if (document.visibilityState === 'visible') void refresh()
      }, 2000)
    : undefined
  // Read in full: saved once the first screen has painted, so the next start is quick
  if (!fromSnap) setTimeout(saveIdle, 1000)

  return {
    vault,
    get synced() {
      return synced
    },
    refresh,
    folder,
    onSynced(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    stop() {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      offSave()
      clearTimeout(saveTimer)
      removeEventListener('pagehide', save)
      listeners.clear()
    },
  }
}
