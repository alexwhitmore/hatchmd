import { describe, expect, it } from 'vitest'
import {
  addView,
  BaseDate,
  BaseParseError,
  chartData,
  displayName,
  evaluate,
  type FileInfo,
  formulas as formulasOf,
  newBaseText,
  newItemSeed,
  parseBase,
  parseExpr,
  ParseError,
  runView,
  serializeBase,
  setFormula,
  simpleFilters,
  summarize,
  toText,
  updateView,
  viewFiltersRaw,
  views,
  type Scope,
} from './index.ts'

const NOW = new Date(2026, 10, 28, 12, 0).getTime()

function file(path: string, props: Record<string, unknown> | null = {}, extra: Partial<FileInfo> = {}): FileInfo {
  const name = path.split('/').pop()!
  const dot = name.lastIndexOf('.')
  return {
    path,
    name,
    basename: dot > 0 ? name.slice(0, dot) : name,
    ext: dot > 0 ? name.slice(dot + 1) : '',
    folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
    size: 100,
    ctime: NOW - 86_400_000 * 10,
    mtime: NOW - 86_400_000,
    props,
    tags: [],
    links: [],
    embeds: [],
    ...extra,
  }
}

const FILES = [
  file(
    'Books/Dune.md',
    { status: 'reading', pages: 412, price: 9.99, rating: 5, finished: '2026-11-20', author: '[[Frank Herbert]]' },
    { tags: ['book', 'scifi/classic'], links: ['People/Frank Herbert.md'] },
  ),
  file('Books/Emma.md', { status: 'done', pages: 474, price: 4.5, rating: 4, finished: '2025-02-01' }, { tags: ['book'] }),
  file('Books/Piranesi.md', { status: 'to read', pages: 272, price: 12 }, { tags: ['book'] }),
  file('People/Frank Herbert.md', { born: 1920 }),
  file('Books/cover.png', null),
]
const ctx = {
  files: FILES,
  self: null,
  resolve: (t: string) => FILES.find((f) => f.basename === t.split('/').pop() || f.path === t || f.path === t + '.md')?.path ?? null,
  backlinks: (p: string) => FILES.filter((f) => f.links.includes(p)).map((f) => f.path),
  now: NOW,
}

function scope(f: FileInfo): Scope {
  return { file: f, self: null, now: NOW, fileAt: (p) => FILES.find((x) => x.path === p) ?? null, resolve: ctx.resolve, backlinks: ctx.backlinks, formula: () => null }
}
const ev = (src: string, f = FILES[0]!) => evaluate(parseExpr(src), scope(f))

describe('expressions', () => {
  it('does arithmetic and comparisons', () => {
    expect(ev('price / pages * 100')).toBeCloseTo(2.4248, 3)
    expect(ev('pages > 400 && status == "reading"')).toBe(true)
    expect(ev('!(rating >= 5) || false')).toBe(false)
    expect(ev('10 % 4 + -1')).toBe(1)
    expect(ev('missing + 1')).toBe(null)
    expect(ev('1 / 0')).toBe(null)
  })

  it('reads note and file properties', () => {
    expect(ev('note.status')).toBe('reading')
    expect(ev('file.name')).toBe('Dune.md')
    expect(ev('file.basename + " (" + file.ext + ")"')).toBe('Dune (md)')
    expect(ev('file.folder')).toBe('Books')
    expect(ev('file.tags')).toEqual(['#book', '#scifi/classic'])
    expect(ev('file.hasTag("scifi")')).toBe(true)
    expect(ev('file.hasTag("sci")')).toBe(false)
    expect(ev('file.hasTag("nope", "#book")')).toBe(true)
    expect(ev('file.inFolder("Books")')).toBe(true)
    expect(ev('file.inFolder("Boo")')).toBe(false)
    expect(ev('file.hasProperty("pages")')).toBe(true)
    expect(ev('file.hasLink("Frank Herbert")')).toBe(true)
    expect(ev('author.linksTo(file("People/Frank Herbert.md"))')).toBe(true)
    expect(toText(ev('file.backlinks', FILES[3]))).toBe('Dune')
  })

  it('works with dates and durations', () => {
    expect(ev('finished < today()')).toBe(true)
    expect(ev('date(finished) > today() - "2 weeks"')).toBe(true)
    expect(ev('finished > now() - "1w"')).toBe(false)
    expect((ev('today() + "1 month"') as BaseDate).d.getMonth()).toBe(11)
    expect(ev('date("2026-01-31") + "1M"')).toEqual(new BaseDate(new Date(2026, 1, 28).getTime(), false))
    expect(ev('date("2026-03-05").format("ddd D MMM YYYY")')).toBe('Thu 5 Mar 2026')
    expect(ev('date(finished).relative()')).toBe('1 week ago')
    expect(ev('(today() - date("2026-11-21")).days')).toBe(7)
    expect(ev('(today() - date("2026-11-21")).weeks')).toBe(1)
    expect(toText(ev('today() - date("2026-11-21")'))).toBe('7 days')
    expect(ev('today() - date("2026-11-21") > "3 days"')).toBe(true)
    expect(ev('duration("2h").minutes')).toBe(120)
    expect(() => ev('(today() - finished).round()')).toThrow('.days')
    expect(ev('file.mtime.year')).toBe(2026)
    expect(ev('finished + "1d"')).toEqual(new BaseDate(new Date(2026, 10, 21).getTime(), false))
  })

  it('has text, number and list methods', () => {
    expect(ev('status.upper()')).toBe('READING')
    expect(ev('status.contains("ead")')).toBe(true)
    expect(ev('status.contains("EAD")')).toBe(false)
    expect(ev('5.toFixed(1)')).toBe('5.0')
    expect(ev('"a,b,c".split(",").length')).toBe(3)
    expect(ev('price.round(1)')).toBe(10)
    expect(ev('price.toFixed(2)')).toBe('9.99')
    expect(ev('[3, 1, 2].sort()')).toEqual([1, 2, 3])
    expect(ev('[1, 2, 3, 4].filter(value > 2).map(value * 10)')).toEqual([30, 40])
    expect(ev('[1, 2, 3].reduce(acc + value, 0)')).toBe(6)
    expect(ev('file.tags.contains("#book")')).toBe(true)
    expect(ev('file.tags.join(" ")')).toBe('#book #scifi/classic')
    expect(ev('if(rating > 4, "great", "fine")')).toBe('great')
    expect(ev('max(1, 5, 3) + min([4, 2])')).toBe(7)
    expect(ev('number("12") + 1')).toBe(13)
    expect(ev('list(status)')).toEqual(['reading'])
    expect(ev('status.isEmpty()')).toBe(false)
    expect(ev('missing.isEmpty()')).toBe(true)
  })

  it('reports bad expressions clearly', () => {
    expect(() => parseExpr('status ==')).toThrow(ParseError)
    expect(() => parseExpr('"open')).toThrow('never closed')
    expect(() => parseExpr('a b')).toThrow(ParseError)
    expect(() => parseExpr('('.repeat(200) + '1' + ')'.repeat(200))).toThrow('too deep')
    expect(() => ev('nope()')).toThrow('no function')
    expect(() => ev('status - 1')).toThrow("Can't use")
  })

  it('stops runaway work', () => {
    expect(() => ev('"x".repeat(1000).split("").map(value.repeat(1000).split("").map(value)).length')).toThrow('too long')
    expect(() => ev('"x".repeat(1000).split("").reduce(acc + acc, "ab")')).toThrow('too long')
  })
})

const BASE = `filters:
  and:
    - file.hasTag("book")
    - file.ext == "md"
formulas:
  ppp: (price / pages * 100).toFixed(2)
  loop: formula.loop + 1
properties:
  formula.ppp:
    displayName: Cents per page
  hatchUnknown: keep me
views:
  - type: table
    name: All books
    order:
      - file.name
      - status
      - formula.ppp
    sort:
      - property: pages
        direction: DESC
    summaries:
      pages: Sum
  - type: cards
    name: Reading
    filters:
      or:
        - status == "reading"
        - status == "to read"
    groupBy:
      property: status
      direction: ASC
    image: note.cover
    someFutureSetting: 3
`

describe('bases', () => {
  it('puts board columns in the order the view gives, empty ones too', () => {
    const doc = parseBase('filters: file.inFolder("Books")\nviews:\n  - type: board\n    groupBy:\n      property: status\n      order: [to read, wishlist, reading]\n')
    expect(views(doc)[0]!.groupBy!.order).toEqual(['to read', 'wishlist', 'reading'])
    const r = runView(doc, 0, ctx)
    // Listed values first in their order (wishlist has no notes but still shows), then the rest sorted, the picture with no status last
    expect(r.groups!.map((g) => [g.label, g.rows.length])).toEqual([
      ['to read', 1],
      ['wishlist', 0],
      ['reading', 1],
      ['done', 1],
      ['', 1],
    ])
  })

  it('runs a view: filters, formulas, sorting', () => {
    const doc = parseBase(BASE)
    const r = runView(doc, 0, ctx)
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.file.basename)).toEqual(['Emma', 'Dune', 'Piranesi'])
    expect(r.columns).toEqual(['file.name', 'note.status', 'formula.ppp'])
    expect(r.rows[1]!.get('formula.ppp')).toBe('2.42')
    const loop = r.rows[1]!.get('formula.loop')
    expect(loop instanceof Error ? loop.message : loop).toContain('uses itself')
    expect(
      summarize(
        'Sum',
        r.rows.map((x) => x.get('pages') as number),
      ),
    ).toBe(1158)
  })

  it('runs a view with its own filters and groups', () => {
    const r = runView(parseBase(BASE), 1, ctx)
    expect(r.view.type).toBe('cards')
    expect(r.groups!.map((g) => [g.label, g.rows.map((x) => x.file.basename)])).toEqual([
      ['reading', ['Dune']],
      ['to read', ['Piranesi']],
    ])
  })

  it('includes every file with no filters', () => {
    const r = runView(parseBase(''), 0, ctx)
    expect(r.total).toBe(5)
    expect(r.rows[0]!.get('note.status')).toBe('reading')
  })

  it('shows nothing for a broken filter, and says why', () => {
    const r = runView(parseBase('filters: "status =="\n'), 0, ctx)
    expect(r.rows).toEqual([])
    expect(r.errors[0]).toContain('ends too soon')
  })

  it('keeps settings it does not know when editing', () => {
    let doc = parseBase(BASE)
    doc = updateView(doc, 1, { name: 'Now reading', limit: 5 })
    doc = addView(doc, 'list', 'Plain list', 0)
    const text = serializeBase(doc)
    expect(text).toContain('hatchUnknown: keep me')
    expect(text).toContain('someFutureSetting: 3')
    const back = parseBase(text)
    expect(views(back).map((v) => v.name)).toEqual(['All books', 'Now reading', 'Plain list'])
    expect(views(back)[2]!.order).toEqual(['file.name', 'note.status', 'formula.ppp'])
    expect(simpleFilters(viewFiltersRaw(back, 1))).toEqual({ mode: 'or', items: ['status == "reading"', 'status == "to read"'] })
  })

  it('refuses files that are not a base', () => {
    expect(() => parseBase('- a\n- b')).toThrow(BaseParseError)
    expect(() => parseBase('views: 3')).toThrow(BaseParseError)
    expect(() => parseBase('a: [')).toThrow(BaseParseError)
  })

  it('summaries', () => {
    expect(summarize('Average', [1, 2, null, 3])).toBe(2)
    expect(summarize('Average', [6, 7.5, 8])).toBe(7.17)
    expect(summarize('Median', [5, 1, 3, 2])).toBe(2.5)
    expect(summarize('Empty', [1, null, ''])).toBe(2)
    expect(summarize('Unique', ['a', 'a', 'b'])).toBe(2)
    expect(toText(summarize('Latest', ['2026-01-01', '2026-05-01']))).toBe('2026-05-01')
  })
})

describe('review 1', () => {
  it('built-ins pay for their work, and text and lists stay small', () => {
    const t = Date.now()
    expect(() =>
      ev('[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(index)))).flat().flat().flat().unique().map(value).unique()'),
    ).not.toThrow()
    expect(() => ev('"x".repeat(1000).repeat(1000).repeat(300)')).toThrow('too long')
    expect(Date.now() - t).toBeLessThan(2000)
  })

  it('one budget for the whole view', () => {
    const r = runView(parseBase('filters: "[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(value)).length > 0"\n'), 0, { ...ctx, budget: 300 })
    expect(r.rows).toEqual([])
    expect(r.errors[0]).toContain('too much work')
  })

  it('odd column names are just names', () => {
    const doc = parseBase('views:\n  - type: table\n    order: [file.name, file.__proto__, file.constructor, file.name]\n')
    expect(views(doc)[0]!.order).toEqual(['file.name', 'file.__proto__', 'file.constructor'])
    expect(typeof displayName(doc, 'file.__proto__')).toBe('string')
    expect(typeof displayName(doc, 'file.constructor')).toBe('string')
  })

  it('formula names that would reach object internals are refused', () => {
    expect(formulasOf(setFormula(parseBase(''), '__proto__', '1'))).toEqual({})
    expect(formulasOf(setFormula(parseBase(''), 'ok_1', '1'))).toEqual({ ok_1: '1' })
  })

  it('day math follows the calendar', () => {
    expect(toText(ev('date("2026-11-01") + "1d"'))).toBe('2026-11-02')
    expect(toText(ev('date("2026-03-08") + "1w"'))).toBe('2026-03-15')
    expect(ev('(date("2026-11-08") - date("2026-11-01")).days')).toBe(7)
    expect(() => ev('today() + "1 constructor"')).toThrow('not a duration')
  })

  it('descending sort keeps empty values last', () => {
    const files = [file('a.md', { x: 'b' }), file('b.md', { x: '' }), file('c.md', { x: 'a' }), file('d.md', {}), file('e.md', { x: [] })]
    const r = runView(parseBase('views:\n  - type: table\n    sort:\n      - property: x\n        direction: DESC\n'), 0, { ...ctx, files })
    expect(r.rows.map((x) => x.file.basename).slice(0, 2)).toEqual(['a', 'c'])
  })

  it('new bases quote folder names safely', () => {
    const text = newBaseText('Notes #1')
    expect(runView(parseBase(text), 0, { ...ctx, files: [file('Notes #1/x.md')] }).rows.length).toBe(1)
  })

  it('summaries handle huge lists', () => {
    const big = Array.from({ length: 200_000 }, (_, i) => i)
    expect(summarize('Max', big)).toBe(199_999)
    expect(summarize('Unique', big)).toBe(200_000)
  })
})

describe('charts', () => {
  const rows = (text: string, files = FILES) => runView(parseBase(text), 0, { ...ctx, files }).rows
  it('counts by a property, list items on their own', () => {
    const r = rows('filters: file.hasTag("book")\n')
    expect(chartData(r, { kind: 'bar', x: 'note.status', y: null, aggregate: 'count' })).toEqual([
      { label: 'done', value: 1 },
      { label: 'reading', value: 1 },
      { label: 'to read', value: 1 },
    ])
    expect(chartData(r, { kind: 'bar', x: 'file.tags', y: null, aggregate: 'count' })).toEqual([
      { label: '#book', value: 3 },
      { label: '#scifi/classic', value: 1 },
    ])
  })
  it('sums and averages a number, and puts empty last', () => {
    const r = rows('filters: file.ext == "md"\n')
    expect(chartData(r, { kind: 'bar', x: 'note.status', y: 'note.pages', aggregate: 'sum' })).toEqual([
      { label: 'done', value: 474 },
      { label: 'reading', value: 412 },
      { label: 'to read', value: 272 },
      { label: 'Empty', value: 0 },
    ])
    expect(chartData(r, { kind: 'line', x: 'note.finished', y: 'note.rating', aggregate: 'average' }).map((p) => p.label)).toEqual(['2025-02-01', '2026-11-20', 'Empty'])
  })
})

describe('new items', () => {
  it('reads the folder and equality filters every note must pass', () => {
    const doc = parseBase(`filters:
  and:
    - file.inFolder("Projects")
    - status == "active"
views:
  - type: table
    name: T
    filters:
      and:
        - note.priority == 2
        - done == false
        - file.hasTag("x")
  - type: table
    name: Either
    filters:
      or:
        - kind == "a"
        - kind == "b"
`)
    expect(newItemSeed(doc, 0)).toEqual({ folder: 'Projects', properties: { status: 'active', priority: 2, done: false } })
    expect(newItemSeed(doc, 1)).toEqual({ folder: 'Projects', properties: { status: 'active' } })
    expect(newItemSeed(parseBase('filters: file.inFolder("A") && rank == -1 && (x == 1 || y == 2)\n'), 0)).toEqual({ folder: 'A', properties: { rank: -1 } })
  })
})
