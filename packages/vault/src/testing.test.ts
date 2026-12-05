import { describe, expect, it } from 'vitest'
import { note, notePath, testVault, testVaultFiles, TINY_PNG } from './testing.ts'

describe('test vaults', () => {
  it('makes the same vault from the same seed', () => {
    const a = testVaultFiles({ notes: 50, properties: true, tasks: 2 })
    expect(testVaultFiles({ notes: 50, properties: true, tasks: 2 })).toEqual(a)
    expect(testVaultFiles({ notes: 50, properties: true, tasks: 2, seed: 2 })).not.toEqual(a)
  })

  it('indexes notes that link, tag and carry properties', async () => {
    const { vault } = await testVault({ notes: 200, links: 4, properties: true, obsidian: true, daily: 7, pictures: 2 })
    expect(vault.allNotes()).toHaveLength(207)
    const n = vault.get(notePath(5))!
    expect(n.links).toHaveLength(4)
    expect(n.links.every((l) => vault.resolveLink(l, n.path))).toBe(true)
    expect(typeof n.frontmatter.priority).toBe('number')
    expect(n.tags.length).toBeGreaterThan(0)
    expect(vault.propertyTypes().due).toBe('date')
    expect(vault.has('Journal/2026-01-31.md') && vault.has('Journal/2026-01-25.md')).toBe(true)
    expect(vault.get(notePath(0))!.embeds).toEqual(['Picture 0.png'])
    expect(await vault.readBinary('Attachments/Picture 1.png')).toEqual(TINY_PNG)
  })

  it('takes hand-written files, which win', async () => {
    const { vault } = await testVault({ notes: 3, files: { [notePath(1)]: note({ title: 'Mine', props: { due: '2024-05-01' }, tags: ['x'], body: 'Hello' }) } })
    expect(await vault.read(notePath(1))).toBe('---\ndue: 2024-05-01\ntags:\n  - x\n---\n# Mine\n\nHello\n')
    expect(vault.get(notePath(1))!.title).toBe('Mine')
  })
})
