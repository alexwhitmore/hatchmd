import { defaultAddress } from '@hatch/url-state'
import { type FileEntry, type FileSystem, MemoryFileSystem, normalizePath } from '@hatch/vault'
import { detectOS, localSettings, type OpenedVault, type Platform } from './index.ts'

/**
 * The subset of @capacitor/filesystem Hatch uses. Passed in by the mobile
 * shell so this package has no Capacitor dependency.
 */
export interface CapFilesystem {
  readdir(o: { path: string; directory: string }): Promise<{ files: { name: string; type: 'file' | 'directory'; size: number; mtime: number }[] }>
  readFile(o: { path: string; directory: string; encoding?: string }): Promise<{ data: string | Blob }>
  writeFile(o: { path: string; directory: string; data: string; encoding?: string; recursive?: boolean }): Promise<unknown>
  mkdir(o: { path: string; directory: string; recursive?: boolean }): Promise<unknown>
  deleteFile(o: { path: string; directory: string }): Promise<unknown>
  rmdir(o: { path: string; directory: string; recursive?: boolean }): Promise<unknown>
  rename(o: { from: string; to: string; directory: string; toDirectory?: string }): Promise<unknown>
  stat(o: { path: string; directory: string }): Promise<{ type: 'file' | 'directory' }>
}

const DIR = 'DOCUMENTS'

function b64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}
function unb64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** A vault folder inside the app's Documents directory. */
export class CapacitorFileSystem implements FileSystem {
  constructor(
    private cap: CapFilesystem,
    private root: string,
  ) {}
  // Capacitor's rename moves a folder with what's in it
  readonly movesFolders = true
  private p = (path: string) => [this.root, normalizePath(path)].filter(Boolean).join('/')

  async list(under?: string): Promise<FileEntry[]> {
    const out: FileEntry[] = []
    const walk = async (rel: string, top = false) => {
      let files: Awaited<ReturnType<CapFilesystem['readdir']>>['files']
      try {
        files = (await this.cap.readdir({ path: this.p(rel), directory: DIR })).files
      } catch (e) {
        // A folder that is not there holds nothing
        if (top && rel) return
        throw e
      }
      for (const f of files) {
        const p = rel ? `${rel}/${f.name}` : f.name
        if (f.type === 'directory') {
          out.push({ path: p, kind: 'dir', mtime: 0, size: 0 })
          await walk(p)
        } else out.push({ path: p, kind: 'file', mtime: f.mtime, size: f.size })
      }
    }
    await walk(under ? normalizePath(under) : '', true)
    return out
  }
  async readText(path: string) {
    const r = await this.cap.readFile({ path: this.p(path), directory: DIR, encoding: 'utf8' })
    return typeof r.data === 'string' ? r.data : await r.data.text()
  }
  async readBinary(path: string) {
    const r = await this.cap.readFile({ path: this.p(path), directory: DIR })
    return typeof r.data === 'string' ? unb64(r.data) : new Uint8Array(await r.data.arrayBuffer())
  }
  async writeText(path: string, text: string) {
    await this.cap.writeFile({ path: this.p(path), directory: DIR, data: text, encoding: 'utf8', recursive: true })
  }
  async writeBinary(path: string, data: Uint8Array) {
    await this.cap.writeFile({ path: this.p(path), directory: DIR, data: b64(data), recursive: true })
  }
  async exists(path: string) {
    try {
      await this.cap.stat({ path: this.p(path), directory: DIR })
      return true
    } catch {
      return false
    }
  }
  async mkdir(path: string) {
    await this.cap.mkdir({ path: this.p(path), directory: DIR, recursive: true }).catch(() => {})
  }
  async remove(path: string) {
    const s = await this.cap.stat({ path: this.p(path), directory: DIR })
    if (s.type === 'directory') await this.cap.rmdir({ path: this.p(path), directory: DIR, recursive: true })
    else await this.cap.deleteFile({ path: this.p(path), directory: DIR })
  }
  async removeDir(path: string) {
    if (!normalizePath(path)) throw new Error('Refusing to delete the vault root')
    const s = await this.cap.stat({ path: this.p(path), directory: DIR })
    if (s.type !== 'directory') throw new Error(`"${normalizePath(path)}" is a file`)
    // Without `recursive`, rmdir fails on a folder with anything in it
    await this.cap.rmdir({ path: this.p(path), directory: DIR, recursive: false })
  }
  async rename(from: string, to: string) {
    await this.cap.rename({ from: this.p(from), to: this.p(to), directory: DIR, toDirectory: DIR })
  }
}

export interface MobilePlatformOptions {
  /** Capacitor Filesystem plugin, or null when running in a plain browser */
  filesystem: CapFilesystem | null
  /** Seed notes for a first launch */
  starter: Record<string, string | Uint8Array>
}

export function createMobilePlatform({ filesystem, starter }: MobilePlatformOptions): Platform {
  const settings = localSettings()
  return {
    kind: 'mobile',
    os: detectOS(),
    // The app is one bundled page, so its address lives in the hash. Deep links call address.open (apps/mobile)
    address: defaultAddress('hash'),
    settings,
    async openInitialVault(): Promise<OpenedVault> {
      if (!filesystem) return { fs: new MemoryFileSystem(starter), name: 'Hatch', location: 'Preview' }
      const fs = new CapacitorFileSystem(filesystem, 'Hatch')
      const fresh = !settings.get('seeded', false)
      if (fresh) {
        for (const [path, data] of Object.entries(starter)) {
          if (typeof data === 'string') await fs.writeText(path, data)
          else await fs.writeBinary(path, data)
        }
        settings.set('seeded', true)
      }
      return { fs, name: 'Hatch', location: 'On this device', fresh }
    },
  }
}
