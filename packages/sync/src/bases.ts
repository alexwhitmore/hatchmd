import type { BaseStore } from './engine.ts'

/**
 * The last agreed version of each synced note, kept on this device so sync
 * can merge two devices' changes (see `merge` in @hatch/sync). One IndexedDB
 * database for the device, keyed by vault and hash. Nothing here is needed:
 * when it can't be opened or read, sync keeps conflict copies as before.
 */

const DB = 'hatch-sync-bases'
const STORE = 'bases'

let opened: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('No IndexedDB'))
      return
    }
    const r = indexedDB.open(DB, 1)
    r.addEventListener('upgradeneeded', () => r.result.createObjectStore(STORE))
    r.addEventListener('success', () => resolve(r.result))
    r.addEventListener('error', () => reject(r.error ?? new Error("Couldn't open the sync store")))
  })
  // A failed open is tried again next time
  opened.catch(() => (opened = null))
  return opened
}

function wait<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.addEventListener('success', () => resolve(r.result))
    r.addEventListener('error', () => reject(r.error ?? new Error('IndexedDB request failed')))
  })
}

export function deviceBaseStore(vault: string): BaseStore {
  const range = () => IDBKeyRange.bound([vault, ''], [vault, '￿'])
  return {
    async get(hash) {
      try {
        const db = await open()
        const v = (await wait(db.transaction(STORE).objectStore(STORE).get([vault, hash]))) as Uint8Array | undefined
        return v ?? null
      } catch {
        return null
      }
    },
    async put(hash, data) {
      try {
        const db = await open()
        await wait(db.transaction(STORE, 'readwrite').objectStore(STORE).put(data, [vault, hash]))
      } catch {
        // Without it the next conflict on this note keeps a copy instead of merging
      }
    },
    async keep(hashes) {
      try {
        const db = await open()
        const keys = (await wait(db.transaction(STORE).objectStore(STORE).getAllKeys(range()))) as [string, string][]
        const gone = keys.filter((k) => !hashes.has(k[1]))
        if (!gone.length) return
        // A transaction of its own: one that waited for the read may have closed already
        const store = db.transaction(STORE, 'readwrite').objectStore(STORE)
        for (const k of gone) store.delete(k)
      } catch {
        // Tidied next run
      }
    },
  }
}
