import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseFrontmatter } from '../../markdown/src/index.ts'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { parseYaml } from '../../yaml/src/index.ts'
import { importFiles, importSheets, sheetImport, writeImport } from './index.ts'
import { writeZip } from './zip.ts'
import { type Cell, csvCell, excelDate, fetchGoogleSheet, googleSheetDownload, isDateFormat, propertyKey, readCsv, readCsvFile, readXlsx, SheetError, sheetRows } from './sheets.ts'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))
const enc = (s: string) => new TextEncoder().encode(s)
const text = (files: Map<string, Uint8Array>, p: string) => new TextDecoder().decode(files.get(p))

describe('reading workbooks', () => {
  for (const file of ['books-openpyxl.xlsx', 'books-libreoffice.xlsx']) {
    it(`reads ${file}: visible tabs, types, dates and times`, async () => {
      const sheets = await readXlsx(fixture(file))
      expect(sheets.map((s) => s.name)).toEqual(['Books', 'Shopping list', 'Empty'])
      const books = sheets[0]!.rows
      // Blank rows are skipped
      expect(books[0]!.slice(0, 9)).toEqual(['Title', 'Author', 'Pages', 'Read', 'Finished', 'Started at', 'Rating', 'Notes: extra', 'Tags'])
      expect(books[1]!.slice(0, 9)).toEqual(['Dune', 'Frank Herbert', 412, true, '2024-03-01', '2024-02-01T09:30', 4.5, 'Line one\nLine two', 'scifi, classic'])
      expect(books[2]![5]).toBe('14:05')
      expect(books[2]![6]).toBe(0.3)
      expect(sheets[1]!.rows[1]).toEqual(['Milk', 2, '00123'])
    })
  }

  it('reads formula results LibreOffice saved', async () => {
    const [books] = await readXlsx(fixture('books-libreoffice.xlsx'))
    expect(books!.rows[1]![10]).toBe(824)
  })

  it('reads empty shared strings without shifting the rest', async () => {
    const sst = '<sst><si/><si><t>one</t></si><si><r><t xml:space="preserve"/></r><r><t>two</t></r></si></sst>'
    const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row></sheetData></worksheet>'
    const wb = '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'
    const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
    const data = writeZip({ 'xl/workbook.xml': wb, 'xl/_rels/workbook.xml.rels': rels, 'xl/sharedStrings.xml': sst, 'xl/worksheets/sheet1.xml': sheet })
    expect((await readXlsx(data))[0]!.rows).toEqual([[null, 'one', 'two']])
  })

  it('reads cells written plainly and in every other way the format allows', async () => {
    const sst = '<sst><si><t>A &amp; B</t></si><si><r><t>rich </t></r><r><t>text</t></r></si><si><t xml:space="preserve"> pad </t></si></sst>'
    const cells = [
      '<c r="A1" t="s"><v>0</v></c>',
      "<c r='B1' t='s'><v>1</v></c>",
      '<c r="C1"\tt="s"><v>2</v></c>',
      '<c r="D1" t="inlineStr"><is><t>x_x000D_y</t></is></c>',
      '<c r="E1" t="inlineStr"><is><r><t>in</t></r><r><t>line</t></r></is></c>',
      '<c r="F1"><v xml:space="preserve">7</v></c>',
      '<c r="G1" t="str"><v>&lt;b&gt;</v></c>',
    ]
    const sheet = `<worksheet><sheetData><row r="1">${cells.join('')}</row></sheetData></worksheet>`
    const wb = '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'
    const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
    const data = writeZip({ 'xl/workbook.xml': wb, 'xl/_rels/workbook.xml.rels': rels, 'xl/sharedStrings.xml': sst, 'xl/worksheets/sheet1.xml': sheet })
    expect((await readXlsx(data))[0]!.rows).toEqual([['A & B', 'rich text', ' pad ', 'x\ry', 'inline', 7, '<b>']])
  })

  it('says what to do with files that are not workbooks', async () => {
    await expect(readXlsx(enc('hello'))).rejects.toBeInstanceOf(SheetError)
  })

  it('turns Excel serials into dates, including 1904 workbooks', () => {
    expect(excelDate(45352)).toBe('2024-03-01')
    expect(excelDate(45352.5)).toBe('2024-03-01T12:00')
    expect(excelDate(0.25)).toBe('06:00')
    expect(excelDate(43890, true)).toBe('2024-03-01')
    expect(excelDate(1)).toBe('1900-01-01')
  })

  it('knows date formats from number formats', () => {
    expect(isDateFormat('yyyy-mm-dd')).toBe(true)
    expect(isDateFormat('[h]:mm')).toBe(false)
    expect(isDateFormat('_-* #,##0.00\\ _D_M_-')).toBe(false)
    expect(isDateFormat('dd/mm/yyyy;@')).toBe(true)
    expect(isDateFormat('[Red]0.00')).toBe(false)
    expect(isDateFormat('"days"0')).toBe(false)
    expect(isDateFormat('#,##0.00 \\m')).toBe(false)
    expect(isDateFormat('General')).toBe(false)
  })
})

describe('reading CSV', () => {
  it('keeps text that only looks like a number', () => {
    expect(csvCell('00123')).toBe('00123')
    expect(csvCell('42')).toBe(42)
    expect(csvCell('-3.5')).toBe(-3.5)
    expect(csvCell('TRUE')).toBe(true)
    expect(csvCell('1,000')).toBe('1,000')
    expect(csvCell('12345678901234567890')).toBe('12345678901234567890')
    expect(csvCell('  ')).toBe(null)
  })

  it('reads a semicolon file whose header has a comma in quotes', () => {
    expect(readCsv('"Name, full";Age\n"x";1\n', 'S').rows).toEqual([
      ['Name, full', 'Age'],
      ['x', 1],
    ])
  })

  it('reads quotes, line breaks, tabs and semicolons', () => {
    expect(readCsv('﻿a,b\n"x, ""y""","1\n2"\n', 'S').rows).toEqual([
      ['a', 'b'],
      ['x, "y"', '1\n2'],
    ])
    expect(readCsv('a\tb\n1\t2\n', 'S', true).rows).toEqual([
      ['a', 'b'],
      [1, 2],
    ])
    expect(readCsv('a;b\n1;2\n', 'S').rows).toEqual([
      ['a', 'b'],
      [1, 2],
    ])
  })
})

describe('sheets into notes', () => {
  it('makes a collection: a table of notes, one per row', async () => {
    const r = await importFiles([{ path: 'Reading.xlsx', data: fixture('books-openpyxl.xlsx') }])
    expect(r.source).toBe('sheet')
    expect(r.notes).toBe(5)
    expect(r.warnings).toEqual(['“Empty” has nothing in it, so it was left out.'])
    const files = await r.place!('Library')
    expect([...files.keys()].sort()).toEqual(['Books.base', 'Books/Dune 2.md', 'Books/Dune.md', 'Books/Piranesi.md', 'Books/a-b- c.md', 'Shopping list.base', 'Shopping list/Milk.md'])
    const dune = parseFrontmatter(text(files, 'Books/Dune.md'))
    expect(dune).toEqual({
      Author: 'Frank Herbert',
      Pages: '412',
      Read: true,
      Finished: '2024-03-01',
      'Started at': '2024-02-01T09:30',
      Rating: 4.5,
      'Notes extra': 'Line one\nLine two',
      Tags: ['scifi', 'classic'],
      'Pages x2': null,
    })
    // A mixed column is text everywhere, so the property keeps one type
    expect(parseFrontmatter(text(files, 'Books/Dune 2.md')).Pages).toBe('n/a')
    // A name that couldn't be a file name stays as a property
    expect(parseFrontmatter(text(files, 'Books/a-b- c.md'))).toMatchObject({ Title: 'a/b: c', Author: '"Quoted"' })
    expect(parseFrontmatter(text(files, 'Shopping list/Milk.md'))).toEqual({ Qty: 2, Zip: '00123' })
    const base = parseYaml(text(files, 'Books.base')) as Record<string, unknown>
    expect(base).toEqual({
      filters: { and: ['file.inFolder("Library/Books")', 'file.ext == "md"'] },
      properties: { 'file.name': { displayName: 'Title' } },
      views: [
        {
          type: 'table',
          name: 'Books',
          order: ['file.name', 'note.Author', 'note.Pages', 'note.Read', 'note.Finished', 'note.Started at', 'note.Rating', 'note.Notes extra', 'note.Tags', 'note.Pages x2'],
        },
      ],
    })
  })

  it('one sheet sits at the top of the folder, named after the file', async () => {
    const r = await importFiles([{ path: 'Team.csv', data: enc('Name,Role,tags\nAda,Lead,"#ops, on call"\n') }])
    const files = await r.place!('Team')
    expect([...files.keys()].sort()).toEqual(['Ada.md', 'Team.base'])
    expect(parseFrontmatter(text(files, 'Ada.md'))).toEqual({ Role: 'Lead', tags: ['ops', 'on-call'] })
    expect(text(files, 'Team.base')).toContain('file.inFolder("Team")')
  })

  it('makes a table note instead, when asked', async () => {
    const first = await importFiles([{ path: 'Prices.csv', data: enc('Item,Price\nA|B,3\nC,4.5\n') }])
    const r = sheetImport({ ...first.sheets!, layout: 'table' })
    expect([...r.files.keys()]).toEqual(['Prices.md'])
    expect(text(r.files, 'Prices.md')).toBe('| Item | Price |\n| --- | --: |\n| A\\|B | 3 |\n| C | 4.5 |\n')
  })

  it('big sheets start as a CSV file, and the other layouts say what they leave out', async () => {
    const rows = ['n,v', ...Array.from({ length: 2500 }, (_, i) => `${i},x`)].join('\n')
    const r = await importFiles([{ path: 'Big.csv', data: enc(rows) }])
    expect(r.sheets!.layout).toBe('csv')
    expect([...r.files.keys()]).toEqual(['Big.csv'])
    expect(r.attachments).toBe(1)
    expect(text(r.files, 'Big.csv').split('\n').length).toBe(2502)
    const table = sheetImport({ ...r.sheets!, layout: 'table' })
    expect(table.warnings[0]).toMatch(/Only the first 1,000 came in/)
  })

  it('writes CSV that reads back the same', () => {
    const sheet = {
      name: 'S',
      rows: [
        ['a', 'b'],
        ['x, "y"', 1],
        [' pad', true],
        ['two\nlines', null],
      ] as Cell[][],
    }
    const r = sheetImport({ sheets: [sheet], name: 'S', layout: 'csv' })
    expect(readCsv(text(r.files, 'S.csv'), 'S').rows).toEqual(sheet.rows)
  })

  it('a tab named ".." stays inside the import, and same-named tabs get their own folders', async () => {
    const sheets = [
      {
        name: '..',
        rows: [
          ['Name', 'V'],
          ['Welcome', 'pwned'],
        ],
      },
      { name: 'Sales', rows: [['Name'], ['a']] },
      { name: 'Sales', rows: [['Name'], ['b']] },
    ]
    const r = sheetImport({ sheets, name: 'Book', layout: 'collection' })
    const vault = await Vault.open(new MemoryFileSystem())
    await vault.write('Welcome.md', '# Mine\n')
    const folder = await writeImport(vault, '..', r)
    expect(folder).toBe('Imported')
    expect(await vault.read('Welcome.md')).toBe('# Mine\n')
    expect([...(await r.place!('Imported')).keys()].sort()).toEqual(['Sales 2.base', 'Sales 2/b.md', 'Sales.base', 'Sales/a.md', 'Sheet.base', 'Sheet/Welcome.md'])
  })

  it('text that YAML could read as something else stays text', () => {
    const sheet = {
      name: 'S',
      rows: [
        ['Name', 'Mixed', 'Odd'],
        ['a', true, 'x\u2028y'],
        ['b', 'NULL', 'True'],
      ] as Cell[][],
    }
    const files = sheetImport({ sheets: [sheet], name: 'S', layout: 'collection' }).files
    expect(parseFrontmatter(text(files, 'a.md'))).toEqual({ Mixed: 'TRUE', Odd: 'x\u2028y' })
    expect(text(files, 'a.md')).toContain('Mixed: "TRUE"')
    expect(parseFrontmatter(text(files, 'b.md'))).toEqual({ Mixed: 'NULL', Odd: 'True' })
    expect(text(files, 'b.md')).toContain('Odd: "True"')
  })

  it('keeps file warnings when the layout changes', async () => {
    const r = await importFiles([
      { path: 'x.xls', data: enc('x') },
      { path: 'a.csv', data: enc('n\n1\n') },
    ])
    expect(sheetImport({ ...r.sheets!, layout: 'table' }).warnings[0]).toMatch(/x\.xls/)
  })

  it('writes into a new folder and the collection finds its notes', async () => {
    const vault = await Vault.open(new MemoryFileSystem())
    const r = await importFiles([{ path: 'Team.csv', data: enc('Name,Role\nAda,Lead\nBo,Design\n') }])
    const folder = await writeImport(vault, 'Team', r)
    expect(folder).toBe('Team')
    expect(await vault.read('Team/Team.base')).toContain('file.inFolder("Team")')
    expect(await vault.read('Team/Bo.md')).toBe('---\nRole: Design\n---\n')
    // A second import gets its own folder, and its filter follows
    const again = await writeImport(vault, 'Team', r)
    expect(again).toBe('Team 1')
    expect(await vault.read('Team 1/Team.base')).toContain('file.inFolder("Team 1")')
  })

  it('asks for .xlsx when given an old Excel or Numbers file', async () => {
    const r = await importFiles([{ path: 'Old.xls', data: enc('x') }])
    expect(r.source).toBe('sheet')
    expect(r.notes).toBe(0)
    expect(r.warnings[0]).toMatch(/save it as \.xlsx/)
  })

  it('cleans property names', () => {
    expect(propertyKey(' Due: date ')).toBe('Due date')
    expect(propertyKey('- [Price] #')).toBe('Price')
    expect(propertyKey('a\nb')).toBe('a b')
  })
})

describe('Google Sheets links', () => {
  it('finds the download for share and publish links', () => {
    const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
    expect(googleSheetDownload(`https://docs.google.com/spreadsheets/d/${id}/edit?gid=0#gid=0`)).toBe(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`)
    expect(googleSheetDownload(`https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pubhtml`)).toBe(
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pub?output=xlsx',
    )
    expect(googleSheetDownload('https://docs.google.com/document/d/abc/edit')).toBe(null)
    expect(googleSheetDownload(`http://docs.google.com/spreadsheets/d/${id}`)).toBe(null)
    expect(googleSheetDownload(`https://evil.example/spreadsheets/d/${id}`)).toBe(null)
  })

  it('explains sharing when the sheet is private', async () => {
    const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
    const blocked = (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch
    await expect(fetchGoogleSheet(`https://docs.google.com/spreadsheets/d/${id}/edit`, blocked)).rejects.toThrow(/Anyone with the link/)
    const login = (() => Promise.resolve(new Response('<!doctype html>', { status: 200 }))) as unknown as typeof fetch
    await expect(fetchGoogleSheet(`https://docs.google.com/spreadsheets/d/${id}/edit`, login)).rejects.toThrow(/Anyone with the link/)
    const ok = ((url: string) => Promise.resolve(new Response(url.endsWith('format=xlsx') ? fixture('books-openpyxl.xlsx') : ''))) as unknown as typeof fetch
    expect((await fetchGoogleSheet(`https://docs.google.com/spreadsheets/d/${id}/edit`, ok)).length).toBeGreaterThan(1000)
  })
})

describe('a long CSV', () => {
  const long = () => {
    let text = 'Order;Customer;Note\n'
    for (let i = 0; i < 6000; i++) text += `${i};Customer ${i};"semi; colon ${i}"\n`
    return new TextEncoder().encode(text)
  }

  it('comes in as the file it was, without reading every cell', async () => {
    const data = long()
    const r = await importSheets([{ path: 'Orders.csv', data }])
    expect(r.sheets!.layout).toBe('csv')
    expect(sheetRows(r.sheets!.sheets)).toBe(6000)
    expect(r.sheets!.sheets[0]!.rows).toHaveLength(1)
    const files = r.place ? await r.place('Orders') : r.files
    expect([...files.keys()]).toEqual(['Orders.csv'])
    expect(files.get('Orders.csv')).toBe(data)
  })

  it('is read in full when it is wanted as notes, and cut to fit', () => {
    const r = sheetImport({ sheets: [readCsvFile(long(), 'Orders', 'csv')], name: 'Orders', layout: 'collection' })
    expect(r.notes).toBe(5000)
    expect(r.warnings.join(' ')).toContain('6,000 rows')
  })

  it('keeps a TSV a TSV', () => {
    let text = 'a\tb\n'
    for (let i = 0; i < 6000; i++) text += `${i}\tx\n`
    const r = sheetImport({ sheets: [readCsvFile(new TextEncoder().encode(text), 'T', 'tsv')], name: 'T', layout: 'csv' })
    expect([...r.files.keys()]).toEqual(['T.tsv'])
  })
})

describe('a long CSV with blank lines on top', () => {
  it('still finds its header', async () => {
    let text = '""\n \nOrder,Customer\n'
    for (let i = 0; i < 6000; i++) text += `${i},c${i}\n`
    const r = await importSheets([{ path: 'Orders.csv', data: new TextEncoder().encode(text) }])
    expect(sheetRows(r.sheets!.sheets)).toBe(6000)
    expect(r.sheets!.sheets[0]!.rows[0]).toEqual(['Order', 'Customer'])
    expect([...(r.place ? await r.place('Orders') : r.files).keys()]).toEqual(['Orders.csv'])
  })
})
