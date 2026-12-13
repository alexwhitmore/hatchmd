import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite, type SiteConfig } from './site.ts'
import { siteWords, translatePage, translateScript, WORD_LANGUAGES } from './siteWords.ts'

const dec = new TextDecoder()
const text = (f: Map<string, Uint8Array>, p: string) => dec.decode(f.get(p))
const DOCS = {
  'Docs/index.md': '# Welcome\n\nHi.\n',
  'Docs/index.ja.md': '# ようこそ\n\nこんにちは。\n',
  'Docs/Guide.md': '# Guide\n\n## Search\n\nOn this page\n\n## Next\n\nMore.\n',
}
const build = async (extra: Partial<SiteConfig> = {}) =>
  buildSite(await Vault.open(new MemoryFileSystem(DOCS)), { title: 'Acme', kind: 'docs', folders: ['Docs'], home: 'Docs/index.md', languages: ['en', 'ja'], url: 'https://docs.acme.dev/', ...extra })

describe("the site's own words", () => {
  it('knows them in nine languages, and takes the site’s own', () => {
    // Every language has every word
    expect(new Set(WORD_LANGUAGES.map((c) => siteWords(c, {}).size))).toEqual(new Set([siteWords('ja', {}).size]))
    expect(siteWords('ja', {}).get('On this page')).toBe('目次')
    expect(siteWords('pt-br', {}).get('Search')).toBe('Pesquisar')
    // Traditional Chinese isn't Simplified: nothing rather than the wrong script
    expect(siteWords('zh-tw', {}).size).toBe(0)
    expect(siteWords('en', {}).size).toBe(0)
    expect(siteWords('en', { words: { en: { 'On this page': 'Contents' } } }).get('On this page')).toBe('Contents')
    expect(siteWords('ja', { words: { ja: { 'On this page': 'このページ' } } }).get('On this page')).toBe('このページ')
  })

  it('changes the site around a note, never the note', () => {
    const words = siteWords('de', {})
    const page =
      '<nav class="toc" aria-label="On this page"><p>On this page</p></nav><div class="prose"><h2>On this page</h2><div><p>Search</p></div></div><a aria-label="Previous: Guide">x</a><span>Search</span>'
    const out = translatePage(page, words, 'de')
    expect(out).toBe(
      '<nav class="toc" aria-label="Auf dieser Seite"><p>Auf dieser Seite</p></nav><div class="prose"><h2>On this page</h2><div><p>Search</p></div></div><a aria-label="Zurück: Guide">x</a><span>Suchen</span>',
    )
    expect(translateScript(`a.textContent='Copied';b.innerHTML='<li>No results</li>';c="Couldn\\u2019t";h.textContent=q?"Results":"Pages"`, words)).toBe(
      `a.textContent='Kopiert';b.innerHTML='<li>Keine Ergebnisse</li>';c="Couldn\\u2019t";h.textContent=q?"Ergebnisse":"Seiten"`,
    )
  })

  it('keeps a site’s own words as words, in scripts and pages alike', () => {
    const words = new Map([
      ['Search', `x\`+alert(1)+\`$\{alert(2)}\\"'<b>`],
      ['Go to page', '</b>`;alert(3);`'],
    ])
    // A script that writes HTML from a template string, as the site search does
    const js = translateScript('o.innerHTML=`<input placeholder="Search" aria-label="Search"><b>Go to page</b>`;t="Search"', words)
    const calls: unknown[] = []
    const [html, t] = runInNewContext(`let o={},t;${js};[o.innerHTML,t]`, { alert: (x: unknown) => calls.push(x) }) as [string, string]
    expect(calls).toEqual([])
    expect(html).toContain(`placeholder="x\`+alert(1)+\`$\{alert(2)}\\&quot;'&lt;b>"`)
    expect(t).toBe(words.get('Search'))
    // In a page, a quoted value can't end its attribute
    const page = translatePage('<button data-label="Search" title="Search">Go</button>', new Map([['Search', 'x" onclick="alert(1)']]), 'en')
    expect(page).not.toMatch(/" onclick=/)
  })

  it('puts them in each language’s pages and scripts', async () => {
    const { files } = await build()
    const en = text(files, 'guide/index.html')
    expect(en).toContain('On this page')
    const ja = text(files, 'ja/guide/index.html')
    expect(ja).toContain('<p>目次</p>')
    expect(ja).toContain('ページをコピー')
    // The untranslated note keeps its English headings
    expect(ja).toContain('>Search</h2>')
    expect(ja).toContain('>Next</h2>')
    // Scripts too, under a name for what's in them now, which the pages use
    const js = (re: RegExp) => [...files.keys()].find((f) => re.test(f))!
    const jaDocs = js(/^ja\/docs\.[0-9a-f]{10}\.js$/)
    const enDocs = js(/^docs\.[0-9a-f]{10}\.js$/)
    expect(text(files, jaDocs)).toContain('ページをMarkdownとしてコピーしました')
    expect(text(files, enDocs)).toContain('Page copied as Markdown')
    expect(jaDocs.slice(3)).not.toBe(enDocs)
    expect(ja).toContain(`src="../${jaDocs.slice(3)}"`)
    expect(files.has(`ja/${enDocs}`)).toBe(false)
  })

  it('works for a site in one language that isn’t English, and for words alone', async () => {
    const one = await build({ languages: ['fr'] })
    const home = text(one.files, 'index.html')
    expect(home).toContain('<html lang="fr"')
    expect(text(one.files, 'guide/index.html')).toContain('Sur cette page')
    // One language: no menu, no alternates, no lang.js
    expect(home).not.toContain('hreflang')
    expect(one.files.has('lang.js')).toBe(false)
    const own = await build({ languages: undefined, words: { en: { 'On this page': 'Contents' } } })
    expect(text(own.files, 'guide/index.html')).toContain('<p>Contents</p>')
  })
})
