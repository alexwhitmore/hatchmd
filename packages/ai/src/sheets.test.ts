import { describe, expect, it } from 'vitest'
import { ProposalBook } from './proposals.ts'
import { type SheetView, sheetTools } from './sheets.ts'

const FILE = '﻿city,name,amount\r\nAustin,Bo,"1,200"\r\nDenver,Ada,90\r\naustin ,Cy,5\r\n'

function setup(text = FILE, files = ['Sales/Orders.csv'], exact = true) {
  const shown: [string, SheetView][] = []
  const book = new ProposalBook()
  const tools = sheetTools({ sheets: () => files, readSheet: async (p) => (files.includes(p) ? { text, exact } : null), showSheet: (p, v) => void shown.push([p, v]) }, book)
  const run = (name: string, input: Record<string, unknown>) => tools.find((t) => t.name === name)!.run(input)
  return { run, shown, book }
}

describe('sheet tools', () => {
  it('reads rows filtered and sorted, numbered as the file has them', async () => {
    const { run } = setup()
    const out = (await run('read_sheet', { file: 'orders', where: [{ column: 'CITY', equals: 'austin' }], sort: [{ column: 'amount' }] })).output
    expect(out).toContain('Sales/Orders.csv: 3 rows. Columns: city,name,amount'.replace(/,/g, ', '))
    expect(out).toContain('2 rows match (city is "austin"), sorted by amount.')
    expect(out).toContain('row,city,name,amount\n3,austin ,Cy,5\n1,Austin,Bo,"1,200"')
    expect((await run('read_sheet', {})).output).toBe('Sales/Orders.csv')
    expect(await run('read_sheet', { file: 'nope' })).toMatchObject({ isError: true })
    expect(await run('read_sheet', { file: 'orders', sort: [{ column: 'price' }] })).toMatchObject({ isError: true })
  })

  it('shows rows in the grid by column number, and changes nothing', async () => {
    const { run, shown, book } = setup()
    expect((await run('show_sheet', { file: 'Sales/Orders.csv', find: 'den', sort: [{ column: 'name', desc: true }] })).output).toContain('1 of 3 rows')
    expect(shown).toEqual([['Sales/Orders.csv', { find: 'den', sort: [{ col: 1, desc: true }], filters: [] }]])
    expect(book.all()).toEqual([])
  })

  it('proposes cell, row and column changes and keeps every other byte', async () => {
    const { run, book } = setup()
    await run('propose_sheet_edit', { file: 'orders', set: [{ row: 2, column: 'amount', value: '95' }] })
    expect(book.all()[0]!.after).toBe(FILE.replace(',90', ',95'))
    // A second change builds on the first, and still compares against the file as it was
    await run('propose_sheet_edit', { file: 'orders', add_rows: { rows: [['Reno', 'Di, Jr', '7']] } })
    expect(book.all()).toHaveLength(1)
    expect(book.all()[0]!.before).toBe(FILE)
    expect(book.all()[0]!.after).toBe(`${FILE.replace(',90', ',95')}Reno,"Di, Jr",7\r\n`)
    await run('propose_sheet_edit', { file: 'orders', delete_columns: ['name'] })
    expect(book.all()[0]!.after).toBe('﻿city,amount\r\nAustin,"1,200"\r\nDenver,95\r\naustin ,5\r\nReno,7\r\n')
    await run('propose_sheet_edit', { file: 'orders', delete_rows: [1, 3], add_column: { name: 'x' } }).then((r) => expect(r).toMatchObject({ isError: true }))
    await run('propose_sheet_edit', { file: 'orders', delete_rows: [1, 3] })
    expect(book.all()[0]!.after).toBe('﻿city,amount\r\nDenver,95\r\nReno,7\r\n')
    await run('propose_sheet_edit', { file: 'orders', add_column: { name: 'note', before: 'amount' } })
    expect(book.all()[0]!.after).toBe('﻿city,note,amount\r\nDenver,,95\r\nReno,,7\r\n')
    expect(await run('propose_sheet_edit', { file: 'orders', set: [{ row: 9, column: 'city', value: 'x' }] })).toMatchObject({ isError: true })
  })

  it('asks which file when two have the name, and takes what a model gets wrong without harm', async () => {
    const { run } = setup(FILE, ['A/Orders.csv', 'B/Orders.csv'])
    expect((await run('read_sheet', { file: 'Orders' })).output).toContain('More than one spreadsheet is called "Orders": A/Orders.csv, B/Orders.csv')
    expect((await run('read_sheet', { file: 'B\\Orders.csv' })).output).toContain('B/Orders.csv: 3 rows')
    const one = setup()
    expect((await one.run('read_sheet', { file: 'orders', where: { column: 'name', equals: 'ada' } })).output).toContain('1 rows match')
    expect(await one.run('read_sheet', { file: 'orders', sort: 'name' })).toMatchObject({ isError: true })
    expect(await one.run('propose_sheet_edit', { file: 'orders', set: [{ row: 1, value: 'x' }] })).toMatchObject({ isError: true })
    expect(await one.run('propose_sheet_edit', { file: 'orders', set: [{ row: true, column: 'name', value: 'x' }] })).toMatchObject({ isError: true })
    await one.run('propose_sheet_edit', { file: 'orders', set: [{ row: '2', column: 'amount', value: 42 }], add_rows: null })
    expect(one.book.all()[0]!.after).toBe(FILE.replace(',90', ',42'))
    // An empty new row is still a row
    await one.run('propose_sheet_edit', { file: 'orders', add_rows: { rows: [[], ['Reno']] } })
    expect(one.book.all()[0]!.after).toBe(`${FILE.replace(',90', ',42')},,\r\nReno,,\r\n`)
    expect(await one.run('propose_sheet_edit', { file: 'orders', add_rows: { rows: ['Reno,1'] } })).toMatchObject({ isError: true })
    expect(await setup('').run('propose_sheet_edit', { file: 'orders', add_rows: { rows: [['a']] } })).toMatchObject({ isError: true })
  })

  it('reads a file that is not UTF-8 but will not change it', async () => {
    const { run } = setup(FILE, ['Sales/Orders.csv'], false)
    expect((await run('read_sheet', { file: 'orders' })).output).toContain('not UTF-8')
    expect(await run('propose_sheet_edit', { file: 'orders', set: [{ row: 1, column: 'name', value: 'x' }] })).toMatchObject({ isError: true })
  })

  it('stops a long read short of flooding the conversation', async () => {
    const wide = `${Array.from({ length: 300 }, (_, i) => `c${i}`).join(',')}\n${Array.from({ length: 200 }, () => Array.from({ length: 300 }, () => 'x'.repeat(50)).join(',')).join('\n')}\n`
    const out = (await setup(wide).run('read_sheet', { file: 'orders', limit: 200 })).output
    expect(out.length).toBeLessThan(60_000)
    expect(out).toContain('and 240 more')
    expect(out).toContain('Ask for more with offset')
  })
})
