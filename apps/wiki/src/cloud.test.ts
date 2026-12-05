import { MemoryFileSystem, moveWithLinks, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { guardedFs, guardMoves } from './cloud.ts'

describe('guardedFs', () => {
  it('stops changes the rules do not allow and lets reads and allowed changes through', async () => {
    const base = new MemoryFileSystem()
    await base.writeText('Handbook/Leave.md', 'old')
    const fs = guardedFs(base, (p) => !p.startsWith('Handbook'))
    expect(await fs.readText('Handbook/Leave.md')).toBe('old')
    await expect(fs.writeText('Handbook/Leave.md', 'new')).rejects.toThrow(/only read/)
    await expect(fs.remove('Handbook/Leave.md')).rejects.toThrow(/only read/)
    // A move needs both ends
    await expect(fs.rename('Handbook/Leave.md', 'Product/Leave.md')).rejects.toThrow(/only read/)
    await fs.writeText('Product/Plan.md', 'ok')
    expect(await base.readText('Product/Plan.md')).toBe('ok')
    expect(await base.readText('Handbook/Leave.md')).toBe('old')
  })

  it('checks everything inside a folder that is moved or deleted', async () => {
    const base = new MemoryFileSystem()
    await base.writeText('Eng/Plan.md', 'a')
    await base.writeText('Eng/Secret/Keys.md', 'b')
    const fs = guardedFs(base, (p) => !p.startsWith('Eng/Secret') && !p.startsWith('Ops/Secret'))
    await expect(fs.remove('Eng')).rejects.toThrow(/only read/)
    await expect(fs.rename('Eng', 'Ops')).rejects.toThrow(/only read/)
    expect(await base.readText('Eng/Secret/Keys.md')).toBe('b')
    await fs.remove('Eng/Plan.md')
    expect(await base.exists('Eng/Plan.md')).toBe(false)
  })

  it('refuses a page move before anything moves where folders move file by file', async () => {
    const base = new MemoryFileSystem({ 'Eng/Plan.md': 'a', 'Eng/Plan/Notes.md': 'b', 'Eng/Plan/Secret/Keys.md': 'c' })
    const canWrite = (p: string) => !p.startsWith('Eng/Plan/Secret')
    // The browser's files: no one-step folder moves, so the vault goes file by file
    Object.defineProperty(base, 'movesFolders', { value: false })
    const vault = await Vault.open(guardedFs(base, canWrite))
    guardMoves(vault, canWrite)
    await expect(moveWithLinks(vault, 'Eng/Plan.md', 'Ops/Plan.md')).rejects.toThrow(/only read/)
    expect(
      (await base.list())
        .filter((e) => e.kind === 'file')
        .map((e) => e.path)
        .sort(),
    ).toEqual(['Eng/Plan.md', 'Eng/Plan/Notes.md', 'Eng/Plan/Secret/Keys.md'])
  })
})
