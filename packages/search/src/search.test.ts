import { describe, expect, it } from 'vitest'
import { SearchIndex, snippet, tokenize } from './index.ts'
import { stem } from './tokens.ts'

const notes = [
  { id: 'cabin', title: 'Cabin', body: 'The roof needs cedar shingles before winter. Porch plans are in the folder.', tags: ['projects'], path: 'Projects/Cabin' },
  { id: 'porch', title: 'Porch plan', body: 'Six by twelve feet, facing the lake. Cedar again.', path: 'Projects/Porch plan' },
  { id: 'red', title: 'Red Rising', body: 'A book about a miner on Mars.', tags: ['reading'], path: 'Reading/Red Rising' },
  { id: 'cafe', title: 'Café list', body: 'Places with good coffee in Montréal.', path: 'Lists/Café list' },
  { id: 'journal', title: '2026-11-28', body: 'Measured the overhang. The v0.1 goal for Hatch is search that keeps up with typing.', path: 'Journal/2026-11-28' },
]
const index = () => {
  const ix = new SearchIndex()
  for (const n of notes) ix.set(n)
  return ix
}
const ids = (ix: SearchIndex, q: string) => ix.search(q).map((h) => h.id)

describe('tokenize', () => {
  it('lowercases, drops accents and splits on anything that is not a letter or digit', () => {
    expect(tokenize('Café #Montréal, v0.1!')).toEqual(['cafe', 'montreal', 'v0', '1'])
  })
})

describe('stem', () => {
  it('takes common English endings off so other forms share a start', () => {
    expect(['deploying', 'deployment', 'deploys', 'running', 'stories', 'merged', 'class', 'status', 'paged', 'v0.1s'].map(stem)).toEqual([
      'deploy',
      'deploy',
      'deploy',
      'run',
      'story',
      'merg',
      'class',
      'status',
      'paged',
      'v0.1s',
    ])
  })
})

describe('SearchIndex', () => {
  it('finds other forms of a word', () => {
    const ix = new SearchIndex()
    ix.set({ id: 'a', title: 'Notes', body: 'Deploy the blog from the repo root.' })
    ix.set({ id: 'b', title: 'Other', body: 'Nothing about it here.' })
    expect(ix.search('deploying the blog').map((h) => h.id)).toEqual(['a'])
    expect(ix.search('deployment').map((h) => h.id)).toEqual(['a'])
  })

  it('finds only real forms, not words that share a start with the stem', () => {
    const pairs = [
      ['evening', 'event'],
      ['indeed', 'index'],
      ['experiment', 'experience'],
      ['complement', 'complete'],
      ['banned', 'bank'],
      ['planning', 'planet'],
      ['logging', 'logic'],
    ]
    for (const [q, word] of pairs) {
      const ix = new SearchIndex()
      ix.set({ id: 'a', title: 'Note', body: `Something about the ${word} here.` })
      expect(
        ix.search(q!).map((h) => h.id),
        q,
      ).toEqual([])
    }
  })

  it('snippets count a word and its forms once, and land on the word after an emoji', () => {
    const text = 'Deployments are weekly.\nOther things.\ndeploy to staging first'
    expect(snippet(text, ['deploy', 'deployments', 'staging'])).toBe('deploy to staging first')
    expect(snippet('Ship it 🚀deploy now', ['deploy'])).toBe('Ship it 🚀deploy now')
    expect(snippet('- [ ] renew the domain', ['renew'])).toBe('renew the domain')
  })

  it('ranks a title match above a body match', () => {
    expect(ids(index(), 'porch')).toEqual(['porch', 'cabin'])
  })

  it('matches words as prefixes while typing', () => {
    expect(ids(index(), 'red ris')).toEqual(['red'])
    expect(ids(index(), 'shing')).toEqual(['cabin'])
  })

  it('needs every word of a short query', () => {
    expect(ids(index(), 'cedar lake')).toEqual(['porch'])
  })

  it('ranks a question by how many of its words match, ignoring filler', () => {
    expect(ids(index(), 'what is the v0.1 goal for hatch?')[0]).toBe('journal')
  })

  it('finds a title from letters typed in order', () => {
    expect(ids(index(), 'cbn')).toEqual(['cabin'])
  })

  it('ignores accents', () => {
    expect(ids(index(), 'cafe montreal')).toEqual(['cafe'])
  })

  it('counts tags', () => {
    expect(ids(index(), 'reading')).toEqual(['red'])
  })

  it('follows changes and deletes', () => {
    const ix = index()
    ix.set({ id: 'porch', title: 'Deck plan', body: 'Pine this time.' })
    ix.delete('red')
    expect(ids(ix, 'porch')).toEqual(['cabin'])
    expect(ids(ix, 'pine')).toEqual(['porch'])
    expect(ids(ix, 'mars')).toEqual([])
    expect(ix.size).toBe(4)
  })

  it('stays right after sweeping many old versions', () => {
    const ix = new SearchIndex()
    for (let i = 0; i < 3000; i++) {
      ix.set({ id: `n${i % 10}`, title: `Note ${i % 10}`, body: `version ${i}` })
      ix.search('note')
    }
    expect(ix.size).toBe(10)
    expect(ids(ix, 'version 2999')).toEqual(['n9'])
    expect(ids(ix, 'version 1234')).toEqual([])
  })

  it('warms a few notes at a time', () => {
    const ix = index()
    expect(ix.warm(2)).toBe(false)
    expect(ix.warm(10)).toBe(true)
    expect(ids(ix, 'mars')).toEqual(['red'])
  })

  it('says which words matched', () => {
    expect(index().search('shing')[0]!.words).toEqual(['shingles'])
  })
})

describe('snippet', () => {
  it('shows the text around the first match', () => {
    const text = `${'Intro words here. '.repeat(10)}The roof needs cedar shingles.`
    expect(snippet(text, ['cedar'])).toBe('…here. Intro words here. The roof needs cedar shingles.')
  })

  it('starts at the top when nothing matches', () => {
    expect(snippet('Short note', ['zzz'])).toBe('Short note')
  })
})
