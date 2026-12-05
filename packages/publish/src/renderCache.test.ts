import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { createBuildCache } from './renderCache.ts'
import { buildSite, type BuiltSite } from './site.ts'
import type { SiteConfig } from './config.ts'

const dump = (b: BuiltSite) => ({ files: Object.fromEntries([...b.files].map(([k, v]) => [k, new TextDecoder().decode(v)])), warnings: b.warnings })

const card = (who: string) => ['title: Card', 'description: A card.', 'keys:', '  name:', '    type: text', 'example: |', '  name: Ada', 'template: |', `  <p>${who} {{name}}</p>`].join('\n')

const vaultOf = (files: Record<string, string>) => Vault.open(new MemoryFileSystem(files))

const base: Record<string, string> = {
  'B/index.md': '# Kit\n\nSee [[One]].',
  'B/One.md': '---\ndate: 2026-01-01\n---\n# One\n\nTo [[Two]], [[Gone]] and ![a picture](pic.png).\n\n## Part\n\n```card\nname: Ada\n```',
  'B/Two.md': '---\ndate: 2026-02-01\n---\n# Two\n\n![[One#Part]]',
  'B/pic.png': 'png',
  '.hatch/components/card.yaml': card('Hi'),
}

describe('build cache', () => {
  it('builds the same site with or without it, build after build', async () => {
    const config: SiteConfig = { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md' }
    const cache = createBuildCache()
    const vault = await vaultOf(base)
    const plain = dump(await buildSite(vault, config))
    expect(dump(await buildSite(vault, config, { cache }))).toEqual(plain)
    expect(dump(await buildSite(vault, config, { cache }))).toEqual(plain)
  })

  it('draws a page again when what it links to, its pictures or its components change', async () => {
    const config: SiteConfig = { title: 'Kit', kind: 'docs', folders: ['B'] }
    const cache = createBuildCache()
    await buildSite(await vaultOf(base), config, { cache })
    // Two moved (a new address), the picture is gone, Gone exists now, and the card says something else
    const { 'B/Two.md': two, 'B/pic.png': _, ...rest } = base
    const changed = await vaultOf({ ...rest, 'B/Moved/Two.md': two!, 'B/Gone.md': '# Gone', '.hatch/components/card.yaml': card('Hello') })
    const plain = dump(await buildSite(changed, config))
    const cached = dump(await buildSite(changed, config, { cache }))
    expect(cached).toEqual(plain)
    expect(Object.values(cached.files).join('')).toContain('Hello Ada')
    // Broken links are still reported on a build that reuses pages
    const again = await vaultOf(base)
    const warned = dump(await buildSite(again, config)).warnings
    expect(warned.join(' ')).toContain('Gone')
    await buildSite(again, config, { cache })
    expect(dump(await buildSite(again, config, { cache })).warnings).toEqual(warned)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('draws a page again on a new day, for components that count days', async () => {
    const countdown = ['title: Countdown', 'description: Days to go.', 'keys:', '  when:', '    type: date', 'example: |', '  when: 2026-12-25', 'template: |', '  <p>{{when.daysLeft}} left</p>'].join(
      '\n',
    )
    const vault = await vaultOf({ 'B/index.md': '# Kit\n\n```countdown\nwhen: 2026-12-25\n```', '.hatch/components/countdown.yaml': countdown })
    const config: SiteConfig = { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md' }
    const cache = createBuildCache()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T12:00:00'))
    const first = dump(await buildSite(vault, config, { cache })).files['index.html']!
    vi.setSystemTime(new Date('2026-12-03T12:00:00'))
    const later = dump(await buildSite(vault, config, { cache })).files['index.html']!
    expect(later).not.toEqual(first)
    expect(later).toEqual(dump(await buildSite(vault, config)).files['index.html'])
  })
})
