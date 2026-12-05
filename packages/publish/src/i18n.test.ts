import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite, type SiteConfig } from './site.ts'
import { languageName, siteLanguages, translationOf } from './i18n.ts'

const dec = new TextDecoder()
const text = (f: Map<string, Uint8Array>, p: string) => dec.decode(f.get(p))
const DOCS = {
  'Docs/index.md': '# Welcome\n\nHi.\n',
  'Docs/index.ja.md': '# ようこそ\n\nこんにちは。\n',
  'Docs/Guides/Install.md': '---\ndescription: Set it up.\n---\n# Install\n\nSee [[Writing]].\n',
  'Docs/ja/Guides/Install.md': '---\ndescription: 設定する。\n---\n# インストール\n\n[[Writing]] を見る。\n',
  'Docs/Guides/Writing.md': '# Writing\n\nOnly in English so far.\n',
}
const build = async (extra: Partial<SiteConfig> = {}, files: Record<string, string> = DOCS) =>
  buildSite(await Vault.open(new MemoryFileSystem(files)), { title: 'Acme', kind: 'docs', folders: ['Docs'], home: 'Docs/index.md', languages: ['en', 'ja'], url: 'https://docs.acme.dev/', ...extra })

describe('translated sites', () => {
  it('reads the languages and which notes are translations', () => {
    expect(siteLanguages({ languages: ['EN', 'ja', 'ja', 'not a code', 'pt-BR'] })).toEqual(['en', 'ja', 'pt-br'])
    expect(siteLanguages({ languages: ['en'] })).toEqual([])
    expect(siteLanguages({})).toEqual([])
    const codes = ['en', 'ja']
    expect(translationOf('Docs/Guide.ja.md', codes, ['Docs'])).toEqual({ of: 'Docs/Guide.md', code: 'ja' })
    expect(translationOf('Docs/ja/Guides/Guide.md', codes, ['Docs'])).toEqual({ of: 'Docs/Guides/Guide.md', code: 'ja' })
    // A folder named like a language deeper down, or a dot that isn't a site language, is an ordinary note
    expect(translationOf('Docs/Guides/ja/Guide.md', codes, ['Docs'])).toBe(null)
    expect(translationOf('Docs/v1.2.md', codes, ['Docs'])).toBe(null)
    expect(translationOf('Docs/Guide.fr.md', codes, ['Docs'])).toBe(null)
    expect(languageName('ja')).toBe('日本語')
  })

  it('builds each language at its own address from the translations', async () => {
    const { files, warnings } = await build()
    expect(warnings).toEqual([])
    const home = text(files, 'index.html')
    expect(home).toContain('<html lang="en"')
    expect(home).toContain('Welcome')
    expect(home).not.toContain('ようこそ')
    const ja = text(files, 'ja/index.html')
    expect(ja).toContain('<html lang="ja"')
    expect(ja).toContain('ようこそ')
    const install = text(files, 'ja/guides/install/index.html')
    expect(install).toContain('インストール')
    // Links between pages stay in the language
    expect(install).toContain('href="../../guides/writing/" class="internal">Writing</a> を見る')
    // The translations aren't pages of their own anywhere
    expect([...files.keys()].some((f) => /index-ja|\/ja\/ja\//.test(f))).toBe(false)
    expect(files.has('ja/guides/ja/install/index.html')).toBe(false)
    expect(files.has('lang.js')).toBe(true)
    // The sidebar keeps the original's order, though インストール sorts after Writing
    const side = install.slice(install.indexOf('class="sidebar"'))
    expect(side.indexOf('インストール')).toBeLessThan(side.indexOf('Writing'))
  })

  it('links every copy of a page, and switches between them', async () => {
    const { files } = await build()
    const en = text(files, 'guides/install/index.html')
    expect(en).toContain('<link rel="alternate" hreflang="en" href="https://docs.acme.dev/guides/install/">')
    expect(en).toContain('<link rel="alternate" hreflang="ja" href="https://docs.acme.dev/ja/guides/install/">')
    expect(en).toContain('hreflang="x-default" href="https://docs.acme.dev/guides/install/"')
    expect(en).toContain('class="lang-menu"')
    expect(en).toContain('href="../../ja/guides/install/" hreflang="ja" lang="ja">日本語</a>')
    const ja = text(files, 'ja/guides/install/index.html')
    expect(ja).toContain('href="../../../guides/install/" hreflang="en" lang="en">English</a>')
    expect(ja).toContain('<script src="../../../lang.js" defer></script>')
  })

  it('shows the original where a translation is missing, and keeps search engines on the original', async () => {
    const { files } = await build()
    const page = text(files, 'ja/guides/writing/index.html')
    expect(page).toContain('Only in English so far.')
    expect(page).toContain('<meta name="robots" content="noindex">')
    expect(page).toContain('<link rel="canonical" href="https://docs.acme.dev/guides/writing/">')
    // The original doesn't send readers or search engines to an untranslated copy
    expect(text(files, 'guides/writing/index.html')).not.toContain('hreflang="ja" href=')
    const map = text(files, 'sitemap.xml')
    expect(map).toContain('https://docs.acme.dev/ja/guides/install/')
    expect(map).not.toContain('https://docs.acme.dev/ja/guides/writing/')
    expect(files.has('ja/sitemap.xml')).toBe(false)
  })

  it('gives each language its own search and Markdown for agents', async () => {
    const { files } = await build()
    expect(text(files, 'ja/llms.txt')).toContain('インストール')
    expect(text(files, 'llms.txt')).not.toContain('インストール')
    expect(text(files, 'ja/guides/install.md')).toContain('インストール')
    expect([...files.keys()].some((f) => f.startsWith('ja/') && f.includes('search'))).toBe(true)
  })

  it('builds as before with one language', async () => {
    const { files } = await build({ languages: ['en'] })
    expect(text(files, 'index.html')).not.toContain('lang-menu')
    expect(files.has('ja/index.html')).toBe(false)
    expect(files.has('lang.js')).toBe(false)
  })
})
