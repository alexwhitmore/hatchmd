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

describe('Chinese and Japanese', () => {
  const cjk = () => {
    const ix = new SearchIndex()
    ix.set({ id: 'tokyo', title: '旅行メモ', body: '来月は東京都に住んでいる友達に会いに行きます。', path: 'Travel/旅行メモ' })
    ix.set({ id: 'kyoto', title: '京都の寺', body: '清水寺と金閣寺を見に行った。', path: 'Travel/京都の寺' })
    ix.set({ id: 'beijing', title: '北京出差', body: '下周去北京开会，住在朝阳区。', path: 'Work/北京出差' })
    ix.set({ id: 'cabin', title: 'Cabin', body: 'Cedar shingles before winter.' })
    return ix
  }

  it('reads a run with no spaces as every pair of characters, and indexes each character too', () => {
    expect(tokenize('東京都')).toEqual(['東京', '京都'])
    expect(tokenize('東京都', true)).toEqual(['東', '京', '都', '東京', '京都'])
    expect(tokenize('iPhone用ケース')).toEqual(['iphone', '用ケ', 'ケー', 'ース'])
    expect(tokenize('寺')).toEqual(['寺'])
  })

  it('finds a word in the middle of a sentence', () => {
    expect(ids(cjk(), '住んで')).toEqual(['tokyo'])
    expect(ids(cjk(), '金閣寺')).toEqual(['kyoto'])
    expect(ids(cjk(), '开会')).toEqual(['beijing'])
    expect(ids(cjk(), '朝阳区')).toEqual(['beijing'])
  })

  it('finds one character anywhere, and needs every pair of a longer word', () => {
    expect(ids(cjk(), '都').toSorted()).toEqual(['kyoto', 'tokyo'])
    expect(ids(cjk(), '東京タワー')).toEqual([])
  })

  it('mixes with English words', () => {
    const ix = cjk()
    ix.set({ id: 'mix', title: 'Notes', body: 'Hatch の検索は速い' })
    expect(ids(ix, 'hatch 検索')).toEqual(['mix'])
  })

  it('shows the line with the match in a snippet', () => {
    expect(snippet('はじめに\n来月は東京都に住んでいる友達に会いに行きます。', ['住ん', 'んで'])).toBe('来月は東京都に住んでいる友達に会いに行きます。')
  })
})
