import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { faviconSvg, initial, inkOn } from './favicon.ts'
import { buildSite } from './site.ts'

const text = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path))

describe('automatic favicon', () => {
  it('draws the first letter in a color that reads on the accent', () => {
    expect(initial('  ada lindqvist')).toBe('A')
    expect(initial('🐣 Hatch')).toBe('🐣')
    expect(initial('')).toBe('H')
    expect(inkOn('#ffffff')).toBe('#000')
    expect(inkOn('#1d4ed8')).toBe('#fff')
    expect(inkOn('#fde047')).toBe('#000')
    expect(inkOn('rgb(0,0,0)')).toBe('#fff')
    const svg = faviconSvg('<b>', '#16a34a')
    expect(svg).toContain('fill="#16a34a"')
    expect(svg).toContain('&lt;')
    expect(faviconSvg('x', 'red;"><script>')).toContain('fill="#111"')
  })

  it('gives a site without an icon its letter, and keeps a picked one', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'B/Post.md': '---\ndate: 2026-01-01\n---\n# Post\n\nHi', 'B/icon.png': 'png' }))
    const config = { title: 'Kit', kind: 'blog' as const, folders: ['B'], accent: '#16a34a' }
    const raster = async () => new Uint8Array([137, 80, 78, 71])
    const { files } = await buildSite(vault, config, { cards: raster })
    const icon = [...files.keys()].find((k) => /^favicon\.[0-9a-f]{8}\.svg$/.test(k))!
    const touch = [...files.keys()].find((k) => /^apple-touch-icon\.[0-9a-f]{8}\.png$/.test(k))!
    expect(text(files, icon)).toContain('>K</text>')
    expect(text(files, 'index.html')).toContain(`<link rel="icon" href="${icon}">\n<link rel="apple-touch-icon" href="${touch}">`)
    expect(text(files, 'b/post/index.html')).toContain(`<link rel="icon" href="../../${icon}">`)
    // Without a way to draw pictures there's only the SVG
    const plain = (await buildSite(vault, config)).files
    expect([...plain.keys()].some((k) => k.startsWith('apple-touch-icon'))).toBe(false)
    expect([...plain.keys()].some((k) => k.startsWith('favicon.'))).toBe(true)
    // The owner's own icon wins, and false means none
    const own = (await buildSite(vault, { ...config, favicon: 'B/icon.png' })).files
    expect([...own.keys()].some((k) => k.startsWith('favicon.'))).toBe(false)
    expect(text(own, 'index.html')).not.toContain('href="data:,"')
    const none = (await buildSite(vault, { ...config, favicon: false })).files
    expect(text(none, 'index.html')).toContain('<link rel="icon" href="data:,">')
  })
})
