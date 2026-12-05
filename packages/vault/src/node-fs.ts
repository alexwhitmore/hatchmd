import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname as osDirname, join, resolve, sep } from 'node:path'
import { type FileEntry, type FileSystem, normalizePath } from './fs.ts'

const SKIP = new Set(['node_modules', '.git'])
const isTemp = (name: string) => name.includes('.hatch-') && name.endsWith('.tmp')

/** Real-disk filesystem rooted at a vault folder. Never touches paths outside it. */
export class NodeFileSystem implements FileSystem {
  readonly root: string
  readonly movesFolders = true

  constructor(root: string) {
    this.root = resolve(root)
  }

  private abs(path: string): string {
    const full = resolve(this.root, normalizePath(path))
    if (full !== this.root && !full.startsWith(this.root + sep)) throw new Error(`Path escapes the vault: "${path}"`)
    return full
  }

  async list(under?: string): Promise<FileEntry[]> {
    const out: FileEntry[] = []
    const walk = async (dir: string, rel: string) => {
      const entries = await readdir(dir, { withFileTypes: true })
      await Promise.all(
        entries.map(async (e) => {
          if (SKIP.has(e.name) || isTemp(e.name)) return
          const r = rel ? `${rel}/${e.name}` : e.name
          const full = join(dir, e.name)
          if (e.isDirectory()) {
            out.push({ path: r, kind: 'dir', mtime: 0, size: 0 })
            await walk(full, r)
          } else if (e.isFile()) {
            const s = await stat(full)
            out.push({ path: r, kind: 'file', mtime: s.mtimeMs, size: s.size })
          }
        }),
      )
    }
    const from = under ? normalizePath(under) : ''
    try {
      await walk(from ? await this.inside(from, true) : this.root, from)
    } catch (e) {
      // A folder that is not there holds nothing
      if (!from || !['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
    }
    return out
  }
  async readText(path: string) {
    return readFile(await this.inside(path, true), 'utf8')
  }
  async writeText(path: string, text: string) {
    await this.atomicWrite(path, Buffer.from(text, 'utf8'))
  }

  /**
   * `abs`, and also resolve links, so a link inside the vault can't lead outside it.
   * `self`: follow the path itself too (reading), not only the folder that holds it
   * (removing or renaming a link acts on the link, not what it points at).
   */
  private async inside(path: string, self = false): Promise<string> {
    const full = this.abs(path)
    await this.checkReal(full, self)
    return full
  }

  /** Resolve symlinks and make sure the real location is still inside the vault. */
  private async checkReal(full: string, self = false) {
    const root = await realpath(this.root)
    let dir = self ? full : osDirname(full)
    // walk up to the nearest existing directory
    for (;;) {
      try {
        const real = await realpath(dir)
        if (real !== root && !real.startsWith(root + sep)) throw new Error('Path escapes the vault through a link')
        return
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        const up = osDirname(dir)
        if (up === dir) return
        dir = up
      }
    }
  }

  /** Write to a temp file next to the target, then rename over it. */
  private async atomicWrite(path: string, data: Uint8Array) {
    const full = this.abs(path)
    await this.checkReal(full)
    await mkdir(osDirname(full), { recursive: true })
    const tmp = `${full}.hatch-${randomUUID().slice(0, 8)}.tmp`
    await writeFile(tmp, data)
    try {
      await rename(tmp, full)
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    }
  }
  async readBinary(path: string) {
    return new Uint8Array(await readFile(await this.inside(path, true)))
  }
  async writeBinary(path: string, data: Uint8Array) {
    await this.atomicWrite(path, data)
  }
  async exists(path: string) {
    try {
      await stat(await this.inside(path, true))
      return true
    } catch {
      return false
    }
  }
  async mkdir(path: string) {
    await mkdir(await this.inside(path), { recursive: true })
  }
  async remove(path: string) {
    if (!normalizePath(path)) throw new Error('Refusing to delete the vault root')
    await rm(await this.inside(path), { recursive: true, force: true })
  }
  async removeDir(path: string) {
    if (!normalizePath(path)) throw new Error('Refusing to delete the vault root')
    // rmdir fails on a folder with anything in it
    await rmdir(await this.inside(path))
  }
  async rename(from: string, to: string) {
    const [a, b] = await Promise.all([this.inside(from), this.inside(to)])
    // Never rename over another file. A case-only rename ("note" -> "Note")
    // finds the same file on macOS and Windows, which is fine.
    const [sa, sb] = await Promise.all([lstat(a), lstat(b).catch(() => null)])
    if (sb && !(sb.ino === sa.ino && sb.dev === sa.dev)) throw new Error(`"${to}" already exists`)
    await mkdir(osDirname(b), { recursive: true })
    await rename(a, b)
  }
}
