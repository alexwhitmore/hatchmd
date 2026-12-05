/** Paths are vault-relative and always use forward slashes, no leading slash. */
export interface FileEntry {
  path: string
  kind: 'file' | 'dir'
  mtime: number
  size: number
}

/**
 * The only thing a platform has to provide. Desktop implements it over the
 * real disk, the web over the File System Access API or memory, mobile over
 * Capacitor's filesystem.
 */
export interface FileSystem {
  /**
   * Every file and folder in the vault. With `under`, only what is inside that
   * folder (nothing when it is not there). Callers still filter the result, so
   * a file system may ignore `under` and list everything.
   */
  list(under?: string): Promise<FileEntry[]>
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
  readBinary(path: string): Promise<Uint8Array>
  writeBinary(path: string, data: Uint8Array): Promise<void>
  exists(path: string): Promise<boolean>
  mkdir(path: string): Promise<void>
  /** Delete a file, or a folder with everything in it */
  remove(path: string): Promise<void>
  /**
   * Delete a folder only when nothing is in it. Throws when something is, so a
   * file that turned up since the folder was last read is never lost.
   */
  removeDir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  /**
   * True when `rename` can move a folder with everything in it in one step.
   * Without it (the browser's file system), a folder is moved file by file.
   */
  readonly movesFolders?: boolean
}

export function normalizePath(p: string): string {
  const parts: string[] = []
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!parts.length) throw new Error(`Path escapes the vault: "${p}"`)
      parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}

export const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)
export const extname = (p: string) => {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i > 0 ? b.slice(i + 1).toLowerCase() : ''
}
export const stripExt = (p: string) => {
  const e = extname(p)
  return e ? p.slice(0, -(e.length + 1)) : p
}
export const joinPath = (...parts: string[]) => normalizePath(parts.filter(Boolean).join('/'))

/** In-memory filesystem, used for tests, the web demo, and new scratch vaults. */
export class MemoryFileSystem implements FileSystem {
  private files = new Map<string, { data: Uint8Array; mtime: number }>()
  private dirs = new Set<string>()
  readonly movesFolders = true

  constructor(seed: Record<string, string | Uint8Array> = {}) {
    for (const [path, data] of Object.entries(seed)) {
      this.put(normalizePath(path), typeof data === 'string' ? new TextEncoder().encode(data) : data)
    }
  }

  private put(path: string, data: Uint8Array) {
    this.files.set(path, { data, mtime: Date.now() })
    let d = dirname(path)
    while (d) {
      this.dirs.add(d)
      d = dirname(d)
    }
  }

  async list(under?: string): Promise<FileEntry[]> {
    const root = under ? normalizePath(under) + '/' : ''
    const out: FileEntry[] = [...this.dirs].filter((d) => d.startsWith(root)).map((path) => ({ path, kind: 'dir', mtime: 0, size: 0 }))
    for (const [path, f] of this.files) if (path.startsWith(root)) out.push({ path, kind: 'file', mtime: f.mtime, size: f.data.byteLength })
    return out
  }
  async readText(path: string) {
    return new TextDecoder().decode(await this.readBinary(path))
  }
  async writeText(path: string, text: string) {
    this.put(normalizePath(path), new TextEncoder().encode(text))
  }
  async readBinary(path: string) {
    const f = this.files.get(normalizePath(path))
    if (!f) throw new Error(`No such file: "${path}"`)
    return f.data
  }
  async writeBinary(path: string, data: Uint8Array) {
    this.put(normalizePath(path), data)
  }
  async exists(path: string) {
    const p = normalizePath(path)
    return this.files.has(p) || this.dirs.has(p)
  }
  async mkdir(path: string) {
    let d = normalizePath(path)
    while (d) {
      this.dirs.add(d)
      d = dirname(d)
    }
  }
  async remove(path: string) {
    const p = normalizePath(path)
    if (!p) throw new Error('Refusing to delete the vault root')
    this.files.delete(p)
    for (const k of [...this.files.keys()]) if (k.startsWith(p + '/')) this.files.delete(k)
    for (const k of [...this.dirs]) if (k === p || k.startsWith(p + '/')) this.dirs.delete(k)
  }
  async removeDir(path: string) {
    const p = normalizePath(path)
    if (!p) throw new Error('Refusing to delete the vault root')
    if (this.files.has(p)) throw new Error(`"${p}" is a file`)
    for (const k of this.files.keys()) if (k.startsWith(p + '/')) throw new Error(`"${p}" is not empty`)
    for (const k of this.dirs) if (k.startsWith(p + '/')) throw new Error(`"${p}" is not empty`)
    this.dirs.delete(p)
  }
  async rename(from: string, to: string) {
    const a = normalizePath(from)
    const b = normalizePath(to)
    const f = this.files.get(a)
    if (f) {
      if (a !== b && this.files.has(b)) throw new Error(`"${b}" already exists`)
      this.files.delete(a)
      this.put(b, f.data)
      return
    }
    for (const [k, v] of [...this.files]) {
      if (k.startsWith(a + '/')) {
        this.files.delete(k)
        this.put(b + k.slice(a.length), v.data)
      }
    }
    for (const k of [...this.dirs]) {
      if (k !== a && !k.startsWith(a + '/')) continue
      this.dirs.delete(k)
      // Empty folders move too
      await this.mkdir(b + k.slice(a.length))
    }
  }
}
