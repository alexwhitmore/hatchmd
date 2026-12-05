import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { favoritePaths, moved, readBookmarks, toggled, writeBookmarks } from './favorites.ts'

describe('favorites', () => {
  it('keeps what Obsidian put in the file, and lists only top level files', async () => {
    const v = await Vault.open(
      new MemoryFileSystem({
        '.obsidian/bookmarks.json': JSON.stringify({
          items: [
            { type: 'group', title: 'G', items: [{ type: 'file', path: 'In group.md' }] },
            { type: 'file', path: 'A.md', subpath: '#Intro' },
            { type: 'file', path: 'B.md' },
          ],
          extra: 1,
        }),
      }),
    )
    const b = (await readBookmarks(v))!
    expect(favoritePaths(b)).toEqual(['B.md'])
    const next = moved(toggled(b, 'C.md', true), (p) => (p === 'B.md' ? 'Moved/B.md' : null))
    await writeBookmarks(v, next)
    const raw = JSON.parse(await v.fs.readText('.obsidian/bookmarks.json'))
    expect(raw.extra).toBe(1)
    expect(raw.items).toHaveLength(4)
    expect(favoritePaths((await readBookmarks(v))!)).toEqual(['Moved/B.md', 'C.md'])
    expect(favoritePaths(toggled(next, 'C.md', false))).toEqual(['Moved/B.md'])
  })

  it('never writes over a file it cannot read', async () => {
    const v = await Vault.open(new MemoryFileSystem({ '.obsidian/bookmarks.json': '{ broken' }))
    expect(await readBookmarks(v)).toBeNull()
    const empty = await Vault.open(new MemoryFileSystem({}))
    expect(await readBookmarks(empty)).toEqual({ raw: {}, items: [] })
  })
})
