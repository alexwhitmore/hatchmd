import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite, type SiteConfig } from './site.ts'
import { textWidth, wrapTitle } from './socialCards.ts'

const html = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path))

describe('link-preview cards', () => {
  it('wraps a title into lines, cutting with … when it runs long', () => {
    expect(wrapTitle('Building a better sheet', 28, 2)).toEqual(['Building a better sheet'])
    expect(wrapTitle('How I think about animations in interfaces', 28, 2)).toEqual(['How I think about animations', 'in interfaces'])
    const cut = wrapTitle('one two three four five six seven eight nine ten eleven twelve', 12, 2)
    expect(cut).toHaveLength(2)
    expect(cut[1]!.endsWith('…')).toBe(true)
    // A long word breaks across lines; wide scripts count wider
    const long = wrapTitle('Supercalifragilisticexpialidocious', 12, 3)
    expect(long.join('')).toBe('Supercalifragilisticexpialidocious')
    expect(long.every((l) => textWidth(l) <= 12)).toBe(true)
    const cjk = wrapTitle('設計についての長い文章を書くときに考えていることのすべて'.repeat(2), 28, 2)
    expect(cjk).toHaveLength(2)
    expect(textWidth(cjk[0]!)).toBeLessThanOrEqual(28)
    expect(cjk[1]!.endsWith('…')).toBe(true)
  })

  it('makes a card for posts without a cover and points the preview tags at it', async () => {
    const vault = await Vault.open(
      new MemoryFileSystem({
        'B/index.md': '# Kit',
        'B/One.md': '---\ndate: 2026-01-01\n---\n# Grids & <you>\n\nHi',
        'B/Two.md': '---\ndate: 2026-02-01\ncover: pic.png\n---\n# Two\n\nHi',
        'B/pic.png': 'png',
      }),
    )
    const svgs: string[] = []
    // Cards only: the 180px home screen icon is drawn with the same raster
    const raster = async (svg: string, width: number) => (width === 1200 && svgs.push(svg), new Uint8Array([137, 80, 78, 71]))
    const config = { title: 'Kit', kind: 'blog' as const, folders: ['B'], home: 'B/index.md', url: 'https://kit.example/', accent: '#16a34a' }
    const { files } = await buildSite(vault, config, { cards: raster })
    const card = [...files.keys()].find((k) => /^b\/one\/card\.[0-9a-f]{8}\.png$/.test(k))!
    expect(files.get(card)).toEqual(new Uint8Array([137, 80, 78, 71]))
    expect([...files.keys()].some((k) => k.startsWith('b/two/card'))).toBe(false)
    expect(svgs).toHaveLength(2)
    expect(svgs[0]).toContain('Grids &amp; &lt;you&gt;')
    expect(svgs[0]).toContain('fill="#16a34a"')
    expect(svgs[0]).toContain('January 1, 2026')
    const one = html(files, 'b/one/index.html')
    expect(one).toContain(`<meta property="og:image" content="https://kit.example/${card}">`)
    expect(one).toContain('<meta name="twitter:card" content="summary_large_image">')
    // The home page gets one too: the site's name, no date
    const homeCard = [...files.keys()].find((k) => /^card\.[0-9a-f]{8}\.png$/.test(k))!
    expect(svgs[1]).toContain('>Kit</tspan>')
    expect(svgs[1]).not.toContain('2026')
    expect(html(files, 'index.html')).toContain(`<meta property="og:image" content="https://kit.example/${homeCard}">`)
    // Turned off, without a way to draw them, or without an address, there are none
    const cards = async (c: SiteConfig, o = {}) => [...(await buildSite(vault, c, o)).files.keys()].filter((k) => k.includes('card.')).length
    expect(await cards({ ...config, cards: false }, { cards: raster })).toBe(0)
    expect(await cards(config)).toBe(0)
    // Without the site's address no preview tag could point at a card, so none are made
    const { url: _, ...noUrl } = config
    expect(await cards(noUrl, { cards: raster })).toBe(0)
  })
})
