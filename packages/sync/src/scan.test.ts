import { describe, expect, it, vi } from 'vitest'
import { MemoryFileSystem } from '../../vault/src/index.ts'
import { memoryStateStore, SyncEngine, type SyncApi } from './index.ts'

/** A server that takes every upload and has nothing new */
function server() {
  const uploads: string[] = []
  const api = {
    changes: async () => ({ rev: 1, more: false, changes: [] }),
    download: async () => null,
    upload: async (_path: string, _base: string | undefined, data: Uint8Array, hash: string) => {
      uploads.push(new TextDecoder().decode(data))
      return { ok: true as const, hash, rev: 2 }
    },
    remove: async () => ({ ok: true as const, rev: 3 }),
  }
  return { api: api as unknown as SyncApi, uploads }
}

describe('scanning for changes', () => {
  it("sees an edit that kept the file's size and modified time (a disk that keeps times to the second)", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 12))
    const fs = new MemoryFileSystem({ 'a.md': 'colour\n' })
    const { api, uploads } = server()
    const engine = new SyncEngine({ fs, api, state: memoryStateStore() })
    await engine.run()
    // The typo fixed in the same second: same size, same time
    await fs.writeText('a.md', 'cooler\n')
    await engine.run()
    expect(uploads).toEqual(['colour\n', 'cooler\n'])
  })

  it('still trusts the modified time of a file that has been still for a while', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 12))
    const fs = new MemoryFileSystem({ 'a.md': 'colour\n' })
    const reads = vi.spyOn(fs, 'readBinary')
    const engine = new SyncEngine({ fs, api: server().api, state: memoryStateStore() })
    vi.setSystemTime(Date.UTC(2026, 11, 12) + 10_000)
    await engine.run()
    reads.mockClear()
    await engine.run()
    expect(reads).not.toHaveBeenCalled()
  })
})
