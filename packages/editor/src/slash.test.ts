import { describe, expect, it } from 'vitest'
import { type SlashItem, defaultSlashItems, filter } from './slash.ts'

const item = (id: string, title: string, group?: string): SlashItem => ({ id, title, hint: '', keywords: '', glyph: '', group, apply: () => {} })
const ids = (items: SlashItem[]) => items.map((x) => x.id)

describe('slash menu filter', () => {
  it('lists every item by group when nothing is typed', () => {
    const groups = filter(defaultSlashItems(), '').map((x) => x.id)
    expect(groups.slice(0, 4)).toEqual(['text', 'h1', 'h2', 'h3'])
    expect(groups.indexOf('bullet')).toBeLessThan(groups.indexOf('quote'))
  })
  it("puts a plugin's own groups after the built in ones, in the order they appear", () => {
    const items = [item('x', 'Extra', 'Mine'), item('y', 'Other', 'Theirs'), item('h1', 'Heading 1'), item('collection', 'Collection')]
    expect(ids(filter(items, ''))).toEqual(['h1', 'collection', 'x', 'y'])
  })
  it('ranks a title start over a word start over a keyword over a fuzzy match', () => {
    const items = [item('a', 'Fuzzy hd2 thing'), item('b', 'Big heading'), item('c', 'Heading 2')]
    items[0]!.keywords = 'head'
    expect(ids(filter(items, 'head'))).toEqual(['c', 'b', 'a'])
  })
  it('finds Heading 2 from "hd2"', () => {
    expect(ids(filter(defaultSlashItems(), 'hd2'))[0]).toBe('h2')
    expect(filter(defaultSlashItems(), 'zzzq')).toEqual([])
    // The exact name comes first: /table is a table, not a table of contents
    expect(filter(defaultSlashItems(), 'table')[0]?.title).toBe('Table')
  })
})

describe('items that need the host', () => {
  const listed = (options: Parameters<NonNullable<SlashItem['when']>>[0]) => ids(defaultSlashItems().filter((it) => !it.when || it.when(options)))

  it('lists Page, Template and Collection only when the host can do them', () => {
    expect(listed({})).not.toContain('page')
    expect(listed({})).not.toContain('template')
    expect(listed({})).not.toContain('collection')
    const all = listed({ onNewPage: () => {}, onInsertTemplate: () => {}, embedBlock: (lang) => (lang === 'base' ? () => ({ update() {}, destroy() {} }) : null) })
    expect(all).toEqual(expect.arrayContaining(['page', 'template', 'collection']))
  })
})
