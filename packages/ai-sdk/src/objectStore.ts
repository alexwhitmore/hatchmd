/**
 * A vault in an object store (R2, Vercel Blob, S3...). Object stores only know
 * keys, so folders are the key prefixes, plus any folder made on this instance
 * that has nothing in it yet. Each file is one object under `prefix`.
 *
 * So an empty folder lasts only as long as this instance: once its last file
 * goes, other instances (and the next cold start) don't see it. Notes are
 * never lost that way, only empty folders. Keys ending in "/" (the folder
 * markers some dashboards make) are ignored.
 */
import { dirname, type FileEntry, type FileSystem, normalizePath } from '@hatch/vault'

export interface StoredObject {
  key: string
  size: number
  /** Last write, in ms */
  mtime: number
}

/** The calls a store has to answer. `list` returns every key under the prefix, paging inside */
export interface ObjectStore {
  list(prefix: string): Promise<StoredObject[]>
  /** null when there is no such key */
  get(key: string): Promise<Uint8Array | null>
  put(key: string, data: Uint8Array): Promise<void>
  delete(keys: string[]): Promise<void>
  /** Whether a key is there, without downloading it. Optional: `get` stands in */
  has?(key: string): Promise<boolean>
}

export function objectStoreFileSystem(store: ObjectStore, { prefix = '' }: { prefix?: string } = {}): FileSystem {
  const root = prefix ? normalizePath(prefix) + '/' : ''
  const key = (path: string) => {
    const p = normalizePath(path)
    if (!p) throw new Error('The vault root is a folder, not a file')
    return root + p
  }
  const made = new Set<string>()
  const files = async (under = '') => {
    const objects = await store.list(root + (under ? normalizePath(under) + '/' : ''))
    return objects.filter((o) => o.key.startsWith(root) && o.key.length > root.length && !o.key.endsWith('/')).map((o) => ({ ...o, path: o.key.slice(root.length) }))
  }
  const read = async (path: string) => {
    const data = await store.get(key(path))
    if (!data) throw new Error(`No such file: "${path}"`)
    return data
  }
  const isFile = async (path: string) => (store.has ? store.has(key(path)) : (await store.get(key(path))) !== null)

  const fs: FileSystem = {
    movesFolders: true,
    async list(under) {
      const base = under ? normalizePath(under) : ''
      const found = await files(base)
      const dirs = new Set([...made].filter((d) => !base || d.startsWith(base + '/')))
      for (const f of found) for (let d = dirname(f.path); d && d !== base; d = dirname(d)) dirs.add(d)
      const out: FileEntry[] = [...dirs].map((path) => ({ path, kind: 'dir', mtime: 0, size: 0 }))
      for (const f of found) out.push({ path: f.path, kind: 'file', mtime: f.mtime, size: f.size })
      return out
    },
    readText: async (path) => new TextDecoder().decode(await read(path)),
    writeText: (path, text) => store.put(key(path), new TextEncoder().encode(text)),
    readBinary: read,
    writeBinary: (path, data) => store.put(key(path), data),
    async exists(path) {
      const p = normalizePath(path)
      if (!p || made.has(p)) return true
      if (await isFile(p)) return true
      return (await files(p)).length > 0
    },
    async mkdir(path) {
      for (let d = normalizePath(path); d; d = dirname(d)) made.add(d)
    },
    async remove(path) {
      const p = normalizePath(path)
      if (!p) throw new Error('Refusing to delete the vault root')
      const keys = (await files(p)).map((f) => f.key)
      if (await isFile(p)) keys.push(key(p))
      if (keys.length) await store.delete(keys)
      for (const d of [...made]) if (d === p || d.startsWith(p + '/')) made.delete(d)
    },
    async removeDir(path) {
      const p = normalizePath(path)
      if (!p) throw new Error('Refusing to delete the vault root')
      if (await isFile(p)) throw new Error(`"${p}" is a file`)
      if ((await files(p)).length || [...made].some((d) => d.startsWith(p + '/'))) throw new Error(`"${p}" is not empty`)
      made.delete(p)
    },
    async rename(from, to) {
      const a = normalizePath(from)
      const b = normalizePath(to)
      if (a === b) return
      const data = await store.get(key(a))
      if (data) {
        if (await isFile(b)) throw new Error(`"${b}" already exists`)
        await store.put(key(b), data)
        await store.delete([key(a)])
        return
      }
      // A folder: copy each file, then delete the old ones, so a failure part way leaves copies, never losses
      const inside = await files(a)
      if (!inside.length && !made.has(a)) throw new Error(`No such file or folder: "${a}"`)
      for (const f of inside) await store.put(key(b + f.path.slice(a.length)), await read(f.path))
      if (inside.length) await store.delete(inside.map((f) => f.key))
      for (const d of [...made]) {
        if (d === a || d.startsWith(a + '/')) {
          made.delete(d)
          made.add(b + d.slice(a.length))
        }
      }
      made.add(b)
    },
  }
  return fs
}
