import { describe, expect, it } from 'vitest'
import { matchesFilters, parseQuery, rankingText } from './query.ts'

const props = new Set(['status', 'year', 'due date'])
const parse = (q: string) => parseQuery(q, (k) => props.has(k.toLowerCase()))
const shape = (q: string) => parse(q).map((p) => [p.kind, q.slice(p.start, p.end), p.value, ...(p.key ? [p.key] : []), ...(p.not ? ['not'] : [])])

describe('parseQuery', () => {
  it('splits a query into words and filters, with where each sits for coloring', () => {
    expect(shape('cabin tag:#work path:"Projects/Big ones" status:"in progress" -draft')).toEqual([
      ['word', 'cabin', 'cabin'],
      ['tag', 'tag:#work', 'work'],
      ['path', 'path:"Projects/Big ones"', 'Projects/Big ones'],
      ['property', 'status:"in progress"', 'in progress', 'status'],
      ['word', '-draft', 'draft', 'not'],
    ])
    expect(shape('#cabin/porch [year:2026] [status] "cedar roof" -#old file:plan')).toEqual([
      ['tag', '#cabin/porch', 'cabin/porch'],
      ['property', '[year:2026]', '2026', 'year'],
      ['property', '[status]', '', 'status'],
      ['phrase', '"cedar roof"', 'cedar roof'],
      ['tag', '-#old', 'old', 'not'],
      ['file', 'file:plan', 'plan'],
    ])
  })

  it('keeps colons that are not filters as words, and parts still being typed', () => {
    expect(shape('re: 10:30 https://x.dev unknown:thing - a-b')).toEqual([
      ['word', 're:', 're:'],
      ['word', '10:30', '10:30'],
      ['word', 'https://x.dev', 'https://x.dev'],
      ['word', 'unknown:thing', 'unknown:thing'],
      ['word', '-', '-'],
      ['word', 'a-b', 'a-b'],
    ])
    // Things people type that only look like filters
    expect(shape('issue #12 [x] task status: done -5 [constructor]')).toEqual([
      ['word', 'issue', 'issue'],
      ['word', '#12', '#12'],
      ['word', '[x]', '[x]'],
      ['word', 'task', 'task'],
      ['word', 'status:', 'status:'],
      ['word', 'done', 'done'],
      ['word', '-5', '-5'],
      ['word', '[constructor]', '[constructor]'],
    ])
    // Punctuation after a tag, curly quotes from a phone keyboard, names with spaces in brackets
    expect(shape('#work, “cedar roof” [due date:2026]')).toEqual([
      ['tag', '#work', 'work'],
      ['word', ',', ','],
      ['phrase', '“cedar roof”', 'cedar roof'],
      ['property', '[due date:2026]', '2026', 'due date'],
    ])
    expect(shape('tag: "open')).toEqual([
      ['tag', 'tag:', ''],
      ['phrase', '"open', 'open'],
    ])
  })
})

describe('matchesFilters', () => {
  const note = {
    path: 'Projects/Cabin.md',
    name: 'Cabin',
    title: 'Cabin build',
    tags: ['work/home', 'build'],
    frontmatter: { Status: 'In progress', year: 2026, owners: ['Maya', 'Sam'] },
    text: 'The cedar roof needs shingles.',
  }
  const ok = (q: string) => matchesFilters(parse(q), note)

  it('checks tags, paths, names, properties, phrases and left-out words', () => {
    expect(['#work', 'tag:work/home', 'path:projects', 'file:cab', 'status:progress', '[year:2026]', '[status]', '"cedar roof"', '-draft', 'anything'].filter((q) => !ok(q))).toEqual([])
    expect(['#home', 'path:Reading', 'file:porch', 'status:done', '"roof cedar"', '-cedar', '-#build', '[year:2025]'].filter(ok)).toEqual([])
    // A filter still being typed hides nothing
    expect(ok('tag:')).toBe(true)
  })

  it('never reads properties from the object prototype, and matches values from the start of a word', () => {
    const p = (q: string) => parseQuery(q, () => true)
    expect(matchesFilters(p('[toString:a]'), note)).toBe(false)
    expect(matchesFilters(p('[constructor]'), note)).toBe(false)
    expect(matchesFilters(p('status:in'), note)).toBe(true)
    expect(matchesFilters(p('status:rogress'), note)).toBe(false)
  })

  it('leaves out words where a word starts, so "-art" keeps notes that say "start"', () => {
    expect(ok('-roof')).toBe(false)
    expect(ok('-oof')).toBe(true)
    expect(shape('-[x] #- #1/2 -#')).toEqual([
      ['word', '-[x]', '-[x]'],
      ['word', '#-', '#-'],
      ['word', '#1/2', '#1/2'],
      ['word', '-#', '-#'],
    ])
    expect(ok('path:Projects/Cabin.md') && ok('file:Cabin.md')).toBe(true)
  })

  it('matches a whole tag and the tags inside it, or any start while one is typed', () => {
    expect(ok('#work')).toBe(true)
    expect(ok('#wor')).toBe(false)
    expect(matchesFilters([{ ...parse('#wor')[0]!, prefix: true }], note)).toBe(true)
  })

  it('ranks by plain words and phrases, not by filters', () => {
    expect(rankingText(parse('cabin #work "cedar roof" -draft status:done'))).toBe('cabin cedar roof')
  })
})
