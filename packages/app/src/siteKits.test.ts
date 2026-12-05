import { describe, expect, it } from 'vitest'
import { buildSite, readSiteConfig } from '@hatch/publish'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { SITE_KITS, startSite } from './siteKits.ts'

describe('site kits', () => {
  it('each kit makes a site that builds, in a folder of its own', async () => {
    for (const kit of SITE_KITS) {
      const v = await Vault.open(new MemoryFileSystem({ 'Blog/Mine.md': '# Mine\n', 'Welcome.md': '# Welcome\n' }))
      const config = await startSite(v, kit, { title: 'Cabin notes', examples: true, today: '2026-11-30' })
      expect(await readSiteConfig(v)).toEqual(config)
      // An existing folder is never written into
      expect(config.folders).toEqual([kit.folder === 'Blog' ? 'Blog 2' : kit.folder])
      expect(await v.fs.readText('Blog/Mine.md')).toBe('# Mine\n')
      const site = await buildSite(v, config)
      expect(site.pages.length, kit.id).toBeGreaterThanOrEqual(2)
      expect(new TextDecoder().decode(site.files.get('index.html'))).toContain('Cabin notes')
      // Blogs show the example post with its date
      expect(
        site.pages.some((p) => p.date === '2026-11-30'),
        kit.id,
      ).toBe(kit.kind === 'blog' || kit.kind === 'portfolio')
      expect(config.newsletter ?? false).toBe(!!kit.newsletter)
    }
  })

  it('without examples, it only sets the kind', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Welcome.md': '# Welcome\n' }))
    const config = await startSite(
      v,
      SITE_KITS.find((k) => k.id === 'portfolio')!,
      { title: 'Me', examples: false },
    )
    expect(config).toMatchObject({ kind: 'portfolio', folders: [], title: 'Me' })
    expect(v.allNotes().map((n) => n.path)).toEqual(['Welcome.md'])
  })
})
