import type { VaultSnapshot } from '@hatch/vault'

/**
 * Saved vault indexes, so an app can show a vault the moment it opens and
 * check the disk for changes afterwards. Kept in IndexedDB, one per vault.
 * A snapshot is only a speed-up: if it's missing or old, the vault is read
 * from disk as usual.
 */

const DB = 'hatch-snapshots'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('No IndexedDB'))
      return
    }
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('v')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  })
}

export async function loadSnapshot(key: string): Promise<VaultSnapshot | null> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction('v').objectStore('v').get(key)
      r.onsuccess = () => resolve((r.result as VaultSnapshot | undefined) ?? null)
      r.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function saveSnapshot(key: string, snap: VaultSnapshot): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve) => {
      const t = db.transaction('v', 'readwrite')
      t.objectStore('v').put(snap, key)
      t.oncomplete = () => resolve()
      t.onerror = () => resolve()
      // Aborted (the disk is full): the window closing waits on this, so it must end
      t.onabort = () => resolve()
    })
  } catch {}
}
