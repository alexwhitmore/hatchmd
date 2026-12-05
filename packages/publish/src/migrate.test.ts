import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { readSiteConfig, writeSiteConfig } from './config.ts'
import { migrateDocs } from './migrate.ts'

const enc = new TextEncoder()
const file = (path: string, text: string) => ({ path, data: enc.encode(text) })
const mintlify = [
  file(
    'docs.json',
    JSON.stringify({ name: 'Acme', colors: { primary: '#16a34a' }, navigation: { pages: ['introduction', 'quickstart'] }, redirects: [{ source: '/start', destination: '/quickstart' }] }),
  ),
  file('introduction.mdx', '---\ntitle: Introduction\n---\n\nWelcome. <Note>Read this first.</Note>\n'),
  file('quickstart.mdx', '---\ntitle: Quickstart\n---\n\n<Marquee>Fast</Marquee>\n\nSee [the intro](/introduction).\n'),
]

describe('migrateDocs', () => {
  it('imports, sets up the site, builds it and reports what needs a look', async () => {
    const vault = await Vault.open(new MemoryFileSystem({}))
    const m = await migrateDocs(vault, mintlify)
    expect(m.dest).toBe('Acme')
    expect(m.configured).toBe(true)
    const config = await readSiteConfig(vault)
    expect(config).toMatchObject({ title: 'Acme', kind: 'docs', folders: ['Acme'], accent: '#16a34a', redirects: [{ from: '/start', to: '/quickstart' }] })
    expect(m.site?.files.has('quickstart/index.html')).toBe(true)
    expect(m.report).toContain('# Migration report')
    expect(m.report).toContain('Redirects carried over: 1')
    expect(m.report).toMatch(/Marquee/)
    expect(m.report).toMatch(/Built \d+ pages/)
  })

  it('keeps a vault’s own site settings', async () => {
    const vault = await Vault.open(new MemoryFileSystem({ 'Notes/index.md': '# Notes\n' }))
    await writeSiteConfig(vault, { title: 'Mine', kind: 'docs', folders: ['Notes'] })
    const m = await migrateDocs(vault, mintlify, { folder: 'Imported docs' })
    expect(m.dest).toBe('Imported docs')
    expect(m.configured).toBe(false)
    expect((await readSiteConfig(vault))?.title).toBe('Mine')
    expect(m.report).toContain('this vault already had a site')
  })
})
