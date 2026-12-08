import { describe, expect, it } from 'vitest'
import { parseDocument, parseFrontmatter } from '@hatch/markdown'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite } from './site.ts'
import { isDeck } from './isDeck.ts'
import { slideTitle, splitSlides } from './slides.ts'

const dec = new TextDecoder()
const blocks = (md: string) => parseDocument(md).blocks.map((s) => s.block)

const DECK = `---
slides: true
---
# Trip planning

Where we go next

---

## Budget

- Cabin: $400
- Fuel: $120

Note: Mention the cabin deposit is due Friday.

Keep this short.

---
---

## Thanks
`

describe('slides', () => {
  it('knows a deck by its properties', () => {
    expect(isDeck(parseFrontmatter('---\nslides: true\n---\n'))).toBe(true)
    expect(isDeck(parseFrontmatter('---\nslides: yes\n---\n'))).toBe(true)
    expect(isDeck(parseFrontmatter('---\nslides: false\n---\n'))).toBe(false)
    expect(isDeck(parseFrontmatter(null))).toBe(false)
  })

  it('splits at each rule, takes speaker notes from Note:, and skips empty slides', () => {
    const slides = splitSlides(blocks(DECK))
    expect(slides).toHaveLength(3)
    expect(slides.map((s) => slideTitle(s))).toEqual(['Trip planning', 'Budget', 'Thanks'])
    expect(slides.map((s) => s.layout)).toEqual(['title', 'content', 'title'])
    // The notes are out of what the audience sees, and the label is gone
    expect(slides[1]!.blocks.map((b) => b.type)).toEqual(['heading', 'list'])
    expect(slides[1]!.notes).toHaveLength(2)
    const first = slides[1]!.notes[0]!
    expect(first.type === 'paragraph' && first.content[0]?.type === 'text' ? first.content[0].text : '').toBe('Mention the cabin deposit is due Friday.')
  })

  it('reads Note: on its own line, and leaves a sentence that only mentions notes alone', () => {
    const s = splitSlides(blocks('## One\n\nNotes:\nSay hello.\n\n---\n\n## Two\n\nNote that this stays.'))
    expect(s[0]!.blocks).toHaveLength(1)
    expect(s[0]!.notes).toHaveLength(1)
    expect(s[1]!.notes).toHaveLength(0)
    expect(s[1]!.blocks).toHaveLength(2)
  })

  it('takes notes from a Note: line straight under other text, which never shows', () => {
    const s = splitSlides(blocks('## One\n\nShown line\nNote: hidden line\nmore hidden'))
    expect(s[0]!.blocks).toHaveLength(2)
    const shown = s[0]!.blocks[1]!
    expect(shown.type === 'paragraph' ? shown.content.map((i) => (i.type === 'text' ? i.text : '')).join('') : '').toBe('Shown line')
    expect(JSON.stringify(s[0]!.notes)).toContain('hidden line')
    expect(JSON.stringify(s[0]!.blocks)).not.toContain('hidden')
  })

  it('leaves out slides with nothing to show', () => {
    expect(splitSlides(blocks('## One\n\n---\n\nNote: only notes here\n\n---\n\n## Two'))).toHaveLength(2)
    expect(splitSlides(blocks(''))).toHaveLength(0)
  })

  it('picks a layout from what a slide holds', () => {
    const layouts = splitSlides(
      blocks('# Title\n\nSub\n\n---\n\n## Words and a picture\n\n- One\n- Two\n\n![[map.svg]]\n\n---\n\n> A line worth quoting.\n\nSomeone\n\n---\n\n## Just a list\n\n- One\n- Two'),
    ).map((s) => s.layout)
    expect(layouts).toEqual(['title', 'split', 'quote', 'content'])
    // A callout isn't a quote, and two pictures don't split
    expect(splitSlides(blocks('> [!tip] Hi\n> There')).map((s) => s.layout)).toEqual(['content'])
    expect(splitSlides(blocks('## Two\n\nWords\n\n![[a.png]]\n\n![[b.png]]')).map((s) => s.layout)).toEqual(['content'])
  })

  it('shows a quote slide’s last line naming who said it under the quote', () => {
    const text = (b: unknown) =>
      JSON.stringify(b)
        .match(/"text":"[^"]*"/g)
        ?.join('') ?? ''
    for (const md of ['> One wall at a time.\n> — Ada', '> One wall at a time.\n>\n> -- Ada']) {
      const [quote, cite] = splitSlides(blocks(md))[0]!.blocks
      expect(quote!.type).toBe('quote')
      expect(text(quote)).not.toContain('Ada')
      expect(cite!.type).toBe('paragraph')
      expect(text(cite)).toContain('— Ada')
    }
    // A quote with no such line stays whole
    expect(splitSlides(blocks('> Just words.\n> More words.'))[0]!.blocks).toHaveLength(1)
  })

  it('keeps the place of each slide in the note, past empty parts', () => {
    expect(splitSlides(blocks('## One\n\n---\n\n---\n\n## Three')).map((s) => s.part)).toEqual([0, 2])
  })

  it('a note without rules is one slide', () => {
    expect(splitSlides(blocks('# Just one\n\nText'))).toHaveLength(1)
  })

  it('publishes a deck page without its speaker notes', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Talks/Trip.md': DECK, 'Talks/Plain.md': '# Plain\n\nNot a deck.\n\n---\n\nStill a page.' }))
    const { files, pages } = await buildSite(v, { title: 'Talks', kind: 'blog', folders: ['Talks'] })
    const page = dec.decode(files.get('talks/trip/index.html'))
    expect(page).toContain('class="kind-blog is-deck"')
    expect(page.match(/class="hs-slide /g)).toHaveLength(3)
    expect(page).toContain('id="slide-2" aria-roledescription="slide" aria-label="2 of 3: Budget"')
    expect(page).toMatch(/<script src="\.\.\/\.\.\/slides\.[0-9a-f]{10}\.js" defer><\/script>/)
    // Speaker notes stay private: not on the page, in search or in the description
    expect(page).not.toContain('deposit')
    expect(page).not.toContain('Keep this short')
    expect(dec.decode(files.get('search.json'))).not.toContain('deposit')
    expect(pages.find((p) => p.path === 'Talks/Trip.md')!.description).toBe('Where we go next')
    // Heading ids stay unique across slides
    const ids = [...page.matchAll(/<h[1-6] id="([^"]+)"/g)].map((m) => m[1])
    expect(new Set(ids).size).toBe(ids.length)
    // A note that only uses rules as dividers is still a page
    const plain = dec.decode(files.get('talks/plain/index.html'))
    expect(plain).not.toContain('hs-deck')
    expect(plain).not.toContain('slides.')
    const css = dec.decode(files.get([...files.keys()].find((k) => /^site\.[0-9a-f]+\.css$/.test(k))!))
    expect(css).toContain('.hs-slide{')
  })

  it('a deck embedded in another page brings its slides, not its speaker notes', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Talks/Trip.md': DECK, 'Talks/Recap.md': '# Recap\n\n![[Trip]]\n\n![[Trip#Budget]]' }))
    const { files } = await buildSite(v, { title: 'Talks', kind: 'blog', folders: ['Talks'] })
    const recap = dec.decode(files.get('talks/recap/index.html'))
    expect(recap).toContain('Cabin: $400')
    expect(recap).not.toContain('deposit')
    expect(recap).not.toContain('Keep this short')
    expect(dec.decode(files.get('search.json'))).not.toContain('deposit')
  })

  it('a deck with nothing to show publishes as an empty page, never its notes', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Talks/Empty.md': '---\nslides: true\n---\nNote: secret plan' }))
    const { files } = await buildSite(v, { title: 'Talks', kind: 'blog', folders: ['Talks'] })
    const page = dec.decode(files.get('talks/empty/index.html'))
    expect(page).not.toContain('secret')
    expect(page).not.toContain('hs-deck')
  })

  it('leaves the deck styles and script out of sites without a deck', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'B/index.md': '# Hi' }))
    const { files } = await buildSite(v, { title: 'T', kind: 'blog', folders: ['B'] })
    expect([...files.keys()].some((k) => k.startsWith('slides.'))).toBe(false)
    expect(dec.decode(files.get([...files.keys()].find((k) => /^site\.[0-9a-f]+\.css$/.test(k))!))).not.toContain('.hs-slide')
  })
})
