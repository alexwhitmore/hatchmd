import { describe, expect, it } from 'vitest'
import { MemoryFileSystem } from './fs.ts'
import { Vault } from './vault.ts'

describe('vault snapshots', () => {
  it('open at once from a snapshot, then catch up with the disk', async () => {
    const fs = new MemoryFileSystem({ 'a.md': '# A\n\n[[b]] #one\n', 'b.md': '# B\n', 'img.png': new Uint8Array([1]) })
    const v = await Vault.open(fs, 'V')
    const snap = JSON.parse(JSON.stringify(v.snapshot()))
    // Changes made while the app was closed
    await new Promise((r) => {
      setTimeout(r, 5)
    })
    await fs.writeText('b.md', '# B changed\n')
    await fs.writeText('c.md', '# C\n')
    await fs.remove('a.md')
    const fast = Vault.fromSnapshot(fs, 'V', snap)!
    expect(fast.get('a.md')?.title).toBe('A')
    expect(fast.backlinks('b.md').map((x) => x.note.path)).toEqual(['a.md'])
    expect(fast.tags().get('one')).toBe(1)
    await fast.syncFromDisk()
    expect(fast.get('a.md')).toBeUndefined()
    expect(fast.get('b.md')?.title).toBe('B changed')
    expect(fast.get('c.md')?.title).toBe('C')
    expect(fast.has('img.png')).toBe(true)
    expect(Vault.fromSnapshot(fs, 'V', { ...snap, version: 0 })).toBeNull()
  })
})
