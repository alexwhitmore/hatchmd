import type { Platform } from '@hatch/platform'

/**
 * Where API keys live. Never in the vault (it syncs and gets backed up),
 * never in settings, never in a log.
 *
 * - Desktop: the system keychain, through the main process.
 * - Web and phone: this device's browser storage (IndexedDB). The key stays
 *   on the device and is sent only to the service it belongs to.
 * - When neither can be used (a private window with storage off): memory,
 *   until the app closes. `where` says which, so the page can tell the person.
 */
export interface KeyStore {
  readonly where: 'keychain' | 'device' | 'session'
  /** Find out where keys are kept, when that takes asking (the desktop's keychain may be missing) */
  check?(): Promise<void>
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
}

const DB = 'hatch-ai-keys'
const STORE = 'keys'

function open(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB did not open'))
  })
}

async function tx<T>(idb: IDBFactory, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open(idb)
  try {
    return await new Promise<T>((resolve, reject) => {
      const r = fn(db.transaction(STORE, mode).objectStore(STORE))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
    })
  } finally {
    db.close()
  }
}

/** Ask the browser not to clear this site's storage when the disk runs low. Best effort */
function keep() {
  if (typeof navigator !== 'undefined') void navigator.storage?.persist?.().catch(() => false)
}

/**
 * Keys in this device's browser storage, or in memory when that can't be used.
 *
 * A failed read is tried again next time: one bad moment (a full disk, a
 * busy database) must not make a saved key look gone for the rest of the
 * visit. Only a failed write moves to memory, and then `where` says
 * `session`, so the page can say the key won't outlast the tab.
 */
export function deviceKeys(idb: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): KeyStore {
  const memory = new Map<string, string>()
  return {
    get where() {
      return !idb || memory.size ? ('session' as const) : ('device' as const)
    },
    async get(name) {
      if (memory.has(name)) return memory.get(name)!
      if (!idb) return null
      for (let tries = 0; tries < 2; tries++) {
        try {
          const v = await tx<unknown>(idb, 'readonly', (s) => s.get(name))
          return typeof v === 'string' ? v : null
        } catch {
          // Try once more, then say nothing is there this time
        }
      }
      return null
    },
    async set(name, value) {
      if (idb) {
        try {
          await tx(idb, 'readwrite', (s) => s.put(value, name))
          // Read it back: a write that didn't land must not look saved
          if ((await tx<unknown>(idb, 'readonly', (s) => s.get(name))) === value) {
            memory.delete(name)
            keep()
            return
          }
        } catch {
          // Kept in memory below
        }
      }
      memory.set(name, value)
    },
    async remove(name) {
      memory.delete(name)
      if (!idb) return
      await tx(idb, 'readwrite', (s) => s.delete(name)).catch(() => undefined)
      // Read it back: a key that is still there must not look removed
      const left = await tx<unknown>(idb, 'readonly', (s) => s.get(name)).catch(() => undefined)
      if (typeof left === 'string') throw new Error('The key could not be removed from this browser.')
    },
  }
}

/** The key store for this shell */
export function keyStoreFor(platform: Pick<Platform, 'secrets'>): KeyStore {
  const s = platform.secrets
  if (!s) return deviceKeys()
  let where: KeyStore['where'] = 'keychain'
  return {
    get where() {
      return where
    },
    // An older shell can't say: it always used the keychain
    check: async () => {
      where = (await s.where?.().catch(() => null)) === 'session' ? 'session' : 'keychain'
    },
    get: (n) => s.get(n),
    set: (n, v) => s.set(n, v),
    remove: (n) => s.remove(n),
  }
}
