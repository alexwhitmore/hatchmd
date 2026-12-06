import { exportKeys, importKeys, type VaultKeys } from './crypto.ts'

/**
 * Where a device keeps an encrypted vault's keys. In browsers, Electron and
 * mobile web views the keys go into IndexedDB as non-extractable CryptoKeys:
 * code in the page can use them but can never read the key bytes out. When
 * IndexedDB isn't there (tests), the raw key falls back to local settings.
 */

const DB = 'hatch-keys'
const STORE = 'keys'

function db(): Promise<IDBDatabase> | null {
  if (typeof indexedDB === 'undefined') return null
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const open = db()
  if (!open) return undefined
  const d = await open
  return new Promise<T>((resolve, reject) => {
    const r = fn(d.transaction(STORE, mode).objectStore(STORE))
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  }).finally(() => d.close())
}

type Fallback = { get<T>(k: string, f: T): T; set(k: string, v: unknown): void }

/**
 * Where IndexedDB is there but fails (private windows, a full disk), nothing
 * is kept: the raw key never lands in settings on a device that should have
 * had non-extractable keys. The vault asks for its passphrase next start.
 */
export async function saveKeys(id: string, keys: VaultKeys, fallback: Fallback) {
  if (typeof indexedDB === 'undefined') return fallback.set(id, exportKeys(keys))
  fallback.set(id, null)
  try {
    // Only the derived, non-extractable keys are stored; the root bytes are dropped
    await tx('readwrite', (s) => s.put({ content: keys.content, ids: keys.ids, hashes: keys.hashes }, id))
  } catch {}
}

export async function loadKeys(id: string, fallback: Fallback): Promise<VaultKeys | null> {
  try {
    const stored = await tx<{ content: CryptoKey; ids: CryptoKey; hashes: CryptoKey } | undefined>(
      'readonly',
      (s) => s.get(id) as IDBRequest<{ content: CryptoKey; ids: CryptoKey; hashes: CryptoKey } | undefined>,
    )
    if (stored?.content) return { ...stored, root: new Uint8Array() }
  } catch {}
  const raw = fallback.get<string | null>(id, null)
  if (!raw) return null
  const keys = await importKeys(raw)
  // A raw key that an older version saved when IndexedDB failed: move it there, out of settings
  if (typeof indexedDB !== 'undefined') await saveKeys(id, keys, fallback)
  return keys
}

export async function forgetKeys(id: string, fallback: Fallback) {
  fallback.set(id, null)
  try {
    await tx('readwrite', (s) => s.delete(id))
  } catch {}
}
