import { describe, expect, it } from 'vitest'
import { type CapFilesystem, CapacitorFileSystem } from './mobile.ts'
import { BrowserFolderFileSystem } from './web.ts'

/** Just enough of the File System Access API, with the browser's rules for removing */
class FakeDir {
  readonly kind = 'directory'
  children = new Map<string, FakeDir | FakeFile>()
  constructor(readonly name: string) {}
  async getDirectoryHandle(name: string, o: { create?: boolean } = {}) {
    let c = this.children.get(name)
    if (!c && o.create) this.children.set(name, (c = new FakeDir(name)))
    if (!(c instanceof FakeDir)) throw new DOMException('Not found', 'NotFoundError')
    return c
  }
  async getFileHandle(name: string, o: { create?: boolean } = {}) {
    let c = this.children.get(name)
    if (!c && o.create) this.children.set(name, (c = new FakeFile(name)))
    if (!(c instanceof FakeFile)) throw new DOMException('Not found', 'NotFoundError')
    return c
  }
  async removeEntry(name: string, o: { recursive?: boolean } = {}) {
    const c = this.children.get(name)
    if (!c) throw new DOMException('Not found', 'NotFoundError')
    if (c instanceof FakeDir && c.children.size && !o.recursive) throw new DOMException('Not empty', 'InvalidModificationError')
    this.children.delete(name)
  }
  async *entries() {
    yield* this.children.entries()
  }
}
class FakeFile {
  readonly kind = 'file'
  data: Uint8Array = new Uint8Array()
  constructor(readonly name: string) {}
  /** Like the browser: a snapshot whose file was saved since can't be read */
  async getFile() {
    const data = this.data
    const fresh = () => {
      if (this.data !== data) throw new DOMException('Changed since', 'NotReadableError')
    }
    return {
      lastModified: 1,
      size: data.byteLength,
      text: async () => (fresh(), new TextDecoder().decode(data)),
      arrayBuffer: async () => (fresh(), data.slice().buffer),
    }
  }
  async createWritable() {
    return {
      write: async (d: string | Uint8Array) => void (this.data = typeof d === 'string' ? new TextEncoder().encode(d) : d),
      close: async () => {},
      abort: async () => {},
    }
  }
}

/** Just enough of Capacitor's Filesystem, over a map of paths */
function fakeCap(): CapFilesystem {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const inside = (p: string) => [...files.keys(), ...dirs].filter((x) => x.startsWith(p + '/'))
  return {
    async readdir({ path }) {
      if (!dirs.has(path)) throw new Error('Does not exist')
      const names = new Set(inside(path).map((x) => x.slice(path.length + 1).split('/')[0]!))
      return { files: [...names].map((name) => ({ name, type: dirs.has(`${path}/${name}`) ? 'directory' : 'file', size: 0, mtime: 0 })) }
    },
    async readFile({ path }) {
      return { data: files.get(path) ?? '' }
    },
    async writeFile({ path, data }) {
      files.set(path, data)
      for (let d = path.slice(0, path.lastIndexOf('/')); d; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') dirs.add(d)
    },
    async mkdir({ path }) {
      for (let d = path; d; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') dirs.add(d)
    },
    async deleteFile({ path }) {
      files.delete(path)
    },
    async rmdir({ path, recursive }) {
      if (inside(path).length && !recursive) throw new Error('Folder is not empty')
      for (const x of inside(path)) files.delete(x) || dirs.delete(x)
      dirs.delete(path)
    },
    async rename() {},
    async stat({ path }) {
      if (dirs.has(path)) return { type: 'directory' }
      if (files.has(path)) return { type: 'file' }
      throw new Error('Does not exist')
    },
  }
}

for (const [label, make] of [
  ['the browser', () => new BrowserFolderFileSystem(new FakeDir('root') as unknown as FileSystemDirectoryHandle)],
  ['the phone', () => new CapacitorFileSystem(fakeCap(), 'Hatch')],
] as const) {
  describe(`file system on ${label}`, () => {
    it('removes a folder only when it is empty, and lists one folder', async () => {
      const fs = make()
      await fs.mkdir('Hatch')
      await fs.writeText('Full/Sub/n.md', 'n')
      await fs.writeText('a.md', 'a')
      await fs.mkdir('Empty/Inner')
      await expect(fs.removeDir('Full')).rejects.toThrow()
      await expect(fs.removeDir('Empty')).rejects.toThrow()
      await expect(fs.removeDir('a.md')).rejects.toThrow()
      await expect(fs.removeDir('')).rejects.toThrow(/root/)
      await fs.removeDir('Empty/Inner')
      await fs.removeDir('Empty')
      expect(await fs.exists('Empty')).toBe(false)
      expect(await fs.readText('Full/Sub/n.md')).toBe('n')
      expect(await fs.readText('a.md')).toBe('a')
      expect((await fs.list('Full')).map((e) => e.path).sort()).toEqual(['Full/Sub', 'Full/Sub/n.md'])
      expect(await fs.list('Nowhere')).toEqual([])
    })
  })
}

describe('file system on the browser', () => {
  it('never renames over another file', async () => {
    const fs = new BrowserFolderFileSystem(new FakeDir('root') as unknown as FileSystemDirectoryHandle)
    await fs.writeText('a.md', 'a')
    await fs.writeText('b.md', 'b')
    await expect(fs.rename('a.md', 'b.md')).rejects.toThrow(/already exists/)
    expect([await fs.readText('a.md'), await fs.readText('b.md')]).toEqual(['a', 'b'])
    await fs.rename('a.md', 'c/a.md')
    expect(await fs.readText('c/a.md')).toBe('a')
    expect(await fs.exists('a.md')).toBe(false)
  })

  it('keeps a file renamed onto its own name', async () => {
    const fs = new BrowserFolderFileSystem(new FakeDir('root') as unknown as FileSystemDirectoryHandle)
    await fs.writeText('a.md', 'a')
    await fs.rename('a.md', './a.md')
    expect(await fs.readText('a.md')).toBe('a')
  })

  it('writes a file again right after removing it, without waiting', async () => {
    const fs = new BrowserFolderFileSystem(new FakeDir('root') as unknown as FileSystemDirectoryHandle)
    await fs.writeText('a.md', 'old')
    const removing = fs.remove('a.md')
    const writing = fs.writeText('a.md', 'new')
    await Promise.all([removing, writing])
    expect(await fs.readText('a.md')).toBe('new')
  })

  it('reads what a save of the same file is writing, not a failure', async () => {
    const fs = new BrowserFolderFileSystem(new FakeDir('root') as unknown as FileSystemDirectoryHandle)
    await fs.writeText('a.md', 'old')
    const saving = fs.writeText('a.md', 'new')
    expect(await fs.readText('a.md')).toBe('new')
    await saving
  })

  it('reads again when a save lands mid-read', async () => {
    const root = new FakeDir('root')
    const fs = new BrowserFolderFileSystem(root as unknown as FileSystemDirectoryHandle)
    await fs.writeText('a.md', 'old')
    const file = root.children.get('a.md') as FakeFile
    const getFile = file.getFile.bind(file)
    let once = true
    // Another tab or app saves between the snapshot and reading it
    file.getFile = async () => {
      const f = await getFile()
      if (once) file.data = new TextEncoder().encode('new')
      once = false
      return f
    }
    expect(await fs.readText('a.md')).toBe('new')
  })
})
