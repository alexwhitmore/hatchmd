import { type FileEntry, type FileSystem, MemoryFileSystem, normalizePath } from '@hatch/vault'
import { detectOS, localSettings, type OpenedVault, type Platform } from './index.ts'

type Dir = FileSystemDirectoryHandle

/** How much of a big file is handed to the browser per write */
const WRITE_PART = 4 * 1024 * 1024

/** A real folder on disk through the browser's File System Access API (Chromium). */
export class BrowserFolderFileSystem implements FileSystem {
  constructor(private root: Dir) {}

  private async dir(path: string, create = false): Promise<Dir> {
    let d = this.root
    for (const seg of normalizePath(path).split('/').filter(Boolean)) d = await d.getDirectoryHandle(seg, { create })
    return d
  }
  private async file(path: string, create = false): Promise<FileSystemFileHandle> {
    const p = normalizePath(path)
    const i = p.lastIndexOf('/')
    const d = await this.dir(i === -1 ? '' : p.slice(0, i), create)
    return d.getFileHandle(p.slice(i + 1), { create })
  }

  async list(under?: string): Promise<FileEntry[]> {
    const out: FileEntry[] = []
    const walk = async (d: Dir, rel: string) => {
      for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (name === 'node_modules' || name === '.git') continue
        const p = rel ? `${rel}/${name}` : name
        if (h.kind === 'directory') {
          out.push({ path: p, kind: 'dir', mtime: 0, size: 0 })
          await walk(h as Dir, p)
        } else {
          const f = await (h as FileSystemFileHandle).getFile()
          out.push({ path: p, kind: 'file', mtime: f.lastModified, size: f.size })
        }
      }
    }
    const from = under ? normalizePath(under) : ''
    let start: Dir
    try {
      start = await this.dir(from)
    } catch {
      // A folder that is not there holds nothing
      return out
    }
    await walk(start, from)
    return out
  }
  readText(path: string) {
    return this.read(path, (f) => f.text())
  }
  async readBinary(path: string) {
    return new Uint8Array(await this.read(path, (f) => f.arrayBuffer()))
  }
  /**
   * Waits for a save of the same file, and reads again when one lands mid-read. The browser
   * fails a read whose file was saved after it started (NotReadableError), and while a save
   * swaps the new contents in the file can briefly be missing (NotFoundError).
   */
  private async read<T>(path: string, get: (f: File) => Promise<T>): Promise<T> {
    const key = normalizePath(path)
    for (let tries = 0; ; tries++) {
      await this.writing.get(key)?.catch(() => {})
      try {
        return await get(await (await this.file(path)).getFile())
      } catch (e) {
        const raced = e instanceof DOMException && (e.name === 'NotReadableError' || e.name === 'NotFoundError')
        if (!raced || tries >= 2) throw e
      }
    }
  }
  /** One write per file at a time: a second writable on the same file waits or fails in some browsers */
  private writing = new Map<string, Promise<void>>()
  private serial(path: string, fn: () => Promise<void>): Promise<void> {
    const key = normalizePath(path)
    const next = (this.writing.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
    this.writing.set(key, next)
    void next.finally(() => this.writing.get(key) === next && this.writing.delete(key)).catch(() => {})
    return next
  }
  private async put(path: string, data: string | BufferSource) {
    const w = await (await this.file(path, true)).createWritable()
    try {
      // A big file goes in a few megabytes at a time: the browser copies what it's given on the page's
      // thread, and 75 MB in one go would hold the page for a frame or more
      if (data instanceof Uint8Array && data.length > WRITE_PART) for (let at = 0; at < data.length; at += WRITE_PART) await w.write(data.subarray(at, at + WRITE_PART) as unknown as BufferSource)
      else await w.write(data)
      await w.close()
    } catch (e) {
      // Never leave a writable open: it would block every later write to this file
      await w.abort().catch(() => {})
      throw e
    }
  }
  writeText(path: string, text: string) {
    return this.serial(path, () => this.put(path, text))
  }
  writeBinary(path: string, data: Uint8Array) {
    return this.serial(path, () => this.put(path, data as unknown as BufferSource))
  }
  async exists(path: string) {
    try {
      await this.file(path)
      return true
    } catch {
      try {
        await this.dir(path)
        return true
      } catch {
        return false
      }
    }
  }
  async mkdir(path: string) {
    await this.dir(path, true)
  }
  // Removing waits its turn with writes to the same path. A write that starts while
  // the browser is still removing the file fails with NoModificationAllowedError
  remove(path: string) {
    return this.serial(path, async () => {
      const p = normalizePath(path)
      if (!p) throw new Error('Refusing to delete the vault root')
      const i = p.lastIndexOf('/')
      const d = await this.dir(i === -1 ? '' : p.slice(0, i))
      await d.removeEntry(p.slice(i + 1), { recursive: true })
    })
  }
  removeDir(path: string) {
    return this.serial(path, async () => {
      const p = normalizePath(path)
      if (!p) throw new Error('Refusing to delete the vault root')
      const i = p.lastIndexOf('/')
      const d = await this.dir(i === -1 ? '' : p.slice(0, i))
      // Make sure it is a folder: removeEntry would take a file too
      await d.getDirectoryHandle(p.slice(i + 1))
      // Without `recursive`, the browser refuses a folder with anything in it
      await d.removeEntry(p.slice(i + 1))
    })
  }
  /** Copied, then the old one removed: this file system can't rename. Never copies over another file. */
  async rename(from: string, to: string) {
    // Copying a file onto itself and then removing the old one would delete it
    if (normalizePath(from) === normalizePath(to)) return
    if (await this.exists(to)) throw new Error(`"${normalizePath(to)}" already exists`)
    await this.writeBinary(to, await this.readBinary(from))
    await this.remove(from)
  }
}

export interface WebPlatformOptions {
  /** Files for a new vault, loaded only the first time one is made */
  seed: () => Promise<Record<string, string | Uint8Array>>
  /** False: a new visitor goes straight to the seeded notes, without "What are you making?" (a showcase) */
  welcome?: boolean
  /** Example plugins on from the start, in a vault where nobody chose plugins yet (see `Platform.examplePlugins`) */
  examplePlugins?: string[]
}

// -- remembered folders: handles live in IndexedDB (they can't go in localStorage) ----------

const DB = 'hatch-web'
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB failed to open'))
  })
}
async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    const db = await idb()
    return await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(key)
      r.onsuccess = () => resolve(r.result as T | undefined)
      r.onerror = () => resolve(undefined)
    })
  } catch {
    return undefined
  }
}
async function kvSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await idb()
    await new Promise<void>((resolve) => {
      const t = db.transaction('kv', 'readwrite')
      t.objectStore('kv').put(value, key)
      t.oncomplete = () => resolve()
      t.onerror = () => resolve()
    })
  } catch {}
}

/** Write a set of files into an empty vault */
async function seedInto(fs: FileSystem, files: Record<string, string | Uint8Array>) {
  for (const [path, data] of Object.entries(files)) {
    if (typeof data === 'string') await fs.writeText(path, data)
    else await fs.writeBinary(path, data)
  }
}

/**
 * The vault that lives in this browser: the Origin Private File System,
 * which is real files, private to the site, kept across visits. Made from
 * the starter vault the first time. Where OPFS isn't available (some
 * private windows), the vault is kept in memory and says so.
 */
async function browserVault(seed: WebPlatformOptions['seed'], welcome: boolean, key = 'default'): Promise<OpenedVault> {
  try {
    const root = await navigator.storage.getDirectory()
    const dir = await (await root.getDirectoryHandle('vaults', { create: true })).getDirectoryHandle(key, { create: true })
    const fs = new BrowserFolderFileSystem(dir)
    // Ask the browser not to clear it under storage pressure
    void navigator.storage.persist?.().catch(() => false)
    // Empty when the first name never comes. TypeScript's DOM types don't list keys() yet
    const names = (dir as unknown as { keys(): AsyncIterator<string> }).keys()
    const empty = (await names.next()).done === true
    if (empty) await seedInto(fs, await seed())
    return { fs, name: key === 'default' ? 'My vault' : key, location: `browser:${key}`, fresh: empty && welcome }
  } catch {
    return { fs: new MemoryFileSystem(await seed()), name: 'Demo vault', location: 'In this browser (not saved)' }
  }
}

/**
 * A vault of its own in this browser's private storage, apart from the one
 * Hatch's web app opens, for apps that keep their data beside it. Made from
 * `seed` the first time.
 */
export function openBrowserVault(key: string, seed: WebPlatformOptions['seed']): Promise<OpenedVault> {
  if (!/^[\w-]+$/.test(key) || key === 'default') throw new Error(`A browser vault's key is letters, digits, - and _, and not "default": "${key}"`)
  return browserVault(seed, false, key)
}

export function createWebPlatform({ seed, welcome = true, examplePlugins }: WebPlatformOptions): Platform {
  return {
    kind: 'web',
    examplePlugins,
    os: detectOS(),
    settings: localSettings(),
    async openInitialVault(): Promise<OpenedVault> {
      // A folder picked earlier, if the browser still lets us in without asking
      const handle = await kvGet<Dir>('folder')
      if (handle) {
        try {
          if ((await (handle as unknown as { queryPermission(o: { mode: string }): Promise<string> }).queryPermission({ mode: 'readwrite' })) === 'granted')
            return { fs: new BrowserFolderFileSystem(handle), name: handle.name, location: `folder:${handle.name}` }
        } catch {}
      }
      return browserVault(seed, welcome)
    },
    async pickVault() {
      const picker = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<Dir> }).showDirectoryPicker
      if (!picker) return null
      try {
        const handle = await picker({ mode: 'readwrite' })
        await kvSet('folder', handle)
        return { fs: new BrowserFolderFileSystem(handle), name: handle.name, location: `folder:${handle.name}` }
      } catch {
        return null
      }
    },
    openExternal: (url) => window.open(url, '_blank', 'noopener'),
  }
}
