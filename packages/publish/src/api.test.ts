import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite } from './site.ts'

const dec = new TextDecoder()
const json = (files: Map<string, Uint8Array>, path: string) => JSON.parse(dec.decode(files.get(path))) as Record<string, unknown>

async function build(api: boolean, kind: 'blog' | 'careers' = 'blog') {
  const vault = await Vault.open(
    new MemoryFileSystem({
      '.obsidian/types.json': JSON.stringify({ types: { price: 'number', tags: 'tags' } }),
      'Blog/index.md': '# Home\n\nWelcome.\n',
      'Blog/Cabin roof.md':
        '---\nprice: "1200"\ndate: 2026-11-02\ntags: [build]\npublish: true\nrelated: "[[Secret]]"\nhome: "[[index]]"\ncover: "[[Private/pic.png]]"\nnote: "Nice %% margin 40% %%"\n%% owner: bob@example.com %%\n---\n# Cabin roof\n\nSee [[Secret]] and [[index|the home page]].\n\n%% only for me #secrettag %%\n\n<!-- draft: ask Sam -->\n\n```form\ntitle: Ask\nfields:\n  - Name*\n```\n',
      'Private/Secret.md': '# Secret\n\nNot published.\n',
    }),
  )
  return (await buildSite(vault, { title: 'Blog', kind, folders: ['Blog'], url: 'https://blog.example.com/', api })).files
}

describe('content API', () => {
  it('lists every published page with typed properties', async () => {
    const files = await build(true)
    const index = json(files, 'api/pages.json') as { title: string; url: string; pages: { url: string; title: string; data: Record<string, unknown>; json: string; date: string | null }[] }
    expect(index.title).toBe('Blog')
    expect(index.url).toBe('https://blog.example.com/')
    expect(index.pages.map((p) => p.url).sort()).toEqual(['', 'blog/cabin-roof/'])
    const roof = index.pages.find((p) => p.url === 'blog/cabin-roof/')!
    // Declared a number, so a number; publish only steers publishing
    // Comments in properties stay private, and links name only published pages
    expect(roof.data).toEqual({ price: 1200, date: '2026-11-02', tags: ['build'], related: 'Secret', home: 'https://blog.example.com/', note: 'Nice' })
    expect(JSON.stringify(index)).not.toMatch(/secrettag|bob@|margin|Private/)
    expect(roof.date).toBe('2026-11-02')
    expect(roof.json).toBe('api/pages/blog/cabin-roof/index.json')
    expect(JSON.stringify(index)).not.toContain('Not published')
  })

  it('gives each page its Markdown and HTML as the site shows them', async () => {
    const files = await build(true)
    const page = json(files, 'api/pages/blog/cabin-roof/index.json') as { markdown: string; html: string; title: string }
    expect(page.title).toBe('Cabin roof')
    // No comments or forms, and a link to a note that isn't published is just its name
    expect(page.markdown).not.toContain('only for me')
    expect(page.markdown).not.toContain('ask Sam')
    expect(page.markdown).not.toContain('```form')
    expect(page.markdown).toContain('See Secret and [the home page](https://blog.example.com/)')
    expect(page.html).toContain('<p>')
    expect(page.html).not.toContain('only for me')
    expect(json(files, 'api/pages/index.json')).toMatchObject({ url: '', title: 'Home' })
  })

  it('is only built when the owner turns it on, and never for careers sites', async () => {
    expect([...(await build(false)).keys()].filter((k) => k.startsWith('api/'))).toEqual([])
    expect([...(await build(true, 'careers')).keys()].filter((k) => k.startsWith('api/'))).toEqual([])
  })
})
