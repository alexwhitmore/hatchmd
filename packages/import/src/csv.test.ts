import { describe, expect, it } from 'vitest'
import { csvLine, type CsvRows, editRow, replaceRows, rowCells, rowText } from './csvBytes.ts'
import { findCsv, foldedText, matchCsv, sortCsv, sortCsvBy } from './csvView.ts'
import { csvRowStarts, parseCsv } from './sheets.ts'

const bytes = (s: string) => new TextEncoder().encode(s)
/** The same numbers every run */
const random = (seed: number) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000
/** Every row, its header first */
const index = (b: Uint8Array): CsvRows => ({ data: b, sep: ',', starts: csvRowStarts(b, ',').starts })

describe('cells from bytes', () => {
  it('reads what parseCsv reads, whatever the row', () => {
    const r = random(7)
    const bits = ['a', 'B', ',', ',', '"', '""', '\n', ' ', 'é', '日本', '12', ';', '"q"']
    for (let t = 0; t < 4000; t++) {
      let s = 'h1,'
      for (let k = Math.floor(r() * 24); k > 0; k--) s += bits[Math.floor(r() * bits.length)]
      const b = bytes(s)
      const { starts } = csvRowStarts(b, ',')
      for (let i = 0; i + 1 < starts.length; i++) {
        const row = new TextDecoder().decode(b.subarray(starts[i], starts[i + 1]))
        if (row.split(',').every((c) => !c.replace(/["\s]/g, ''))) continue
        expect(rowCells(b, starts[i]!, 44, 0, Infinity), JSON.stringify(s)).toEqual(parseCsv(row)[0] ?? [])
      }
    }
  })

  it('reads only the columns asked for, and cuts long text between letters', () => {
    const b = bytes('1,éééé,3')
    expect(rowCells(b, 0, 44, 1, 2)).toEqual(['éééé'])
    expect(rowCells(b, 0, 44, 1, 2, 3)).toEqual(['é…'])
    expect(rowCells(b, 0, 44, 2, 5)).toEqual(['3', '', ''])
  })
})

describe('sorting', () => {
  const column = (cells: string[], desc = false) => {
    const b = bytes(`k,v\n${cells.map((c, i) => `${i},${c}`).join('\n')}`)
    return [...sortCsv(index(b), 1, desc)].map((r) => cells[r])
  }
  it('numbers, then text, then empty, and empty stays last going down', () => {
    const cells = ['b', '10', '', '9', '-3.5', 'A', '"1,000"', '$5', '0', '-0', '1e3', '12%']
    expect(column(cells)).toEqual(['-3.5', '0', '-0', '$5', '9', '10', '12%', '"1,000"', '1e3', 'A', 'b', ''])
    expect(column(cells, true)).toEqual(['b', 'A', '"1,000"', '1e3', '12%', '10', '9', '$5', '0', '-0', '-3.5', ''])
  })
  it('text ignores case and accents, and looks past the first eight letters', () => {
    expect(column(['zebra', 'Émile', 'eMily', 'emil', 'customer 00010', 'customer 00002', '"say ""hi"""', '"quoted"'])).toEqual([
      'customer 00002',
      'customer 00010',
      'emil',
      'Émile',
      'eMily',
      '"quoted"',
      '"say ""hi"""',
      'zebra',
    ])
  })
  it('agrees with a plain sort on thousands of rows', () => {
    const r = random(3)
    const words = Array.from({ length: 5000 }, () => `Customer ${'x'.repeat(Math.floor(r() * 12))}${Math.floor(r() * 300)}`)
    const nums = Array.from({ length: 5000 }, () => String(Math.round((r() - 0.5) * 1e7) / 100))
    const low = words.map((w, i) => [w.toLowerCase(), i] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]))
    expect(column(words)).toEqual(low.map(([, i]) => words[i]))
    expect(column(nums)).toEqual([...nums].sort((a, b) => Number(a) - Number(b)))
    expect(column(nums, true).map(Number)).toEqual(nums.map(Number).sort((a, b) => b - a))
  })
  it('long equal text and a column past the row', () => {
    const same = 'y'.repeat(5000)
    expect(column([`${same}b`, same, `${same}a`])).toEqual([same, `${same}a`, `${same}b`])
    const b = bytes('a,b\n1\n2,x')
    expect([...sortCsv(index(b), 1, false)]).toEqual([1, 0])
  })
})

describe('filtering', () => {
  const b = bytes('name,note\nAda,"likes ""tea"", a lot"\nBo,café\nCyd,"a, b"\n\nDee,xx TEA\n')
  const idx = index(b)
  const find = (s: string, within?: Uint32Array) => [...findCsv(idx, s, within)]
  it('finds text in any cell, whatever its case, but not in the header', () => {
    expect(find('tea')).toEqual([0, 3])
    expect(find('NAME')).toEqual([])
    expect(find('a, b')).toEqual([2])
    expect(find('"tea"')).toEqual([0])
    expect(find('CAFÉ')).toEqual([1])
    expect(find('a,c')).toEqual([])
    expect(find('  ')).toEqual([0, 1, 2, 3])
    expect(find('x', Uint32Array.of(0, 1))).toEqual([])
    expect(find('e', Uint32Array.of(0, 3))).toEqual([0, 3])
  })
  it('agrees with looking at every cell', () => {
    const r = random(11)
    const lines = Array.from({ length: 3000 }, () => `${'abAB'[Math.floor(r() * 4)]}${Math.floor(r() * 9999)},${r() > 0.9 ? '"q,""z"' : 'mid'},Z${Math.floor(r() * 99)}`)
    const file = bytes(`a,b,c\n${lines.join('\n')}`)
    const at = index(file)
    for (const q of ['a1', 'b', 'z9', '99', 'mid', 'q,', '"z', 'zz', ',', '5'.repeat(300)]) {
      const want = lines.flatMap((l, i) => (parseCsv(l)[0]!.some((c) => c.toLowerCase().includes(q)) ? [i] : []))
      expect([...findCsv(at, q)], q).toEqual(want)
      expect(
        [
          ...findCsv(
            at,
            q,
            Uint32Array.from({ length: 1500 }, (_, i) => i),
          ),
        ],
        q,
      ).toEqual(want.filter((i) => i < 1500))
    }
  })
})

describe('sorting by several columns and matching one', () => {
  const b = bytes('city,name,n\nAustin,Bo,2\nDenver,Ada,1\nAustin,Ada,3\n austin ,Cy,\nDenver,Bo,4\n')
  const idx = index(b)
  it('sorts by the first column, then the next breaks ties', () => {
    expect([
      ...sortCsvBy(idx, [
        { col: 0, desc: false },
        { col: 1, desc: false },
      ]),
    ]).toEqual([2, 0, 3, 1, 4])
    expect([
      ...sortCsvBy(idx, [
        { col: 0, desc: true },
        { col: 2, desc: true },
      ]),
    ]).toEqual([4, 1, 2, 0, 3])
    // Only the rows given
    expect([...sortCsv(idx, 2, false, Uint32Array.of(4, 0, 3))]).toEqual([0, 4, 3])
  })
  it("matches a column's value, whatever its case and spaces", () => {
    expect([...matchCsv(idx, 0, 'AUSTIN')]).toEqual([0, 2, 3])
    expect([...matchCsv(idx, 2, '')]).toEqual([3])
    expect([...matchCsv(idx, 1, 'ada', Uint32Array.of(2, 4))]).toEqual([2])
  })
})

describe("filtering with the engine's string search", () => {
  it('finds the same rows as the byte search, in a plain ASCII file', () => {
    let text = 'id,name,city\n'
    for (let i = 0; i < 3000; i++) text += `${i},${['Ada Brooks', 'Ben Reed', '"Lin, Q"'][i % 3]},${['Seattle', 'DENVER', ''][i % 3]}\n\n`
    const b = bytes(text)
    const idx = index(b)
    const folded = foldedText(b)
    expect(folded).not.toBeNull()
    for (const q of ['a', 'SEA', 'den', '99', 'zzz', 'lin, q', '"lin', 'brooks,s']) expect([...findCsv(idx, q, undefined, folded)], q).toEqual([...findCsv(idx, q)])
    expect(foldedText(bytes('café'))).toBeNull()
  })
})

describe('editing rows in place', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  const dec = (b: Uint8Array) => new TextDecoder().decode(b)

  it('replaces rows and keeps every other byte, line breaks and blank lines too', () => {
    const data = enc('a;b\r\n1;"x;y"\r\n\r\n2;z\r\n3;w')
    const { starts } = csvRowStarts(data, ';')
    const out = replaceRows(
      data,
      starts,
      new Map([
        [1, csvLine(['1', 'he said "hi"; ok'], ';')],
        [3, csvLine(['3', 'two\nlines'], ';')],
      ]),
    )
    expect(dec(out.data)).toBe('a;b\r\n1;"he said ""hi""; ok"\r\n\r\n2;z\r\n3;"two\nlines"')
    expect([...out.starts]).toEqual([...csvRowStarts(out.data, ';').starts])
    expect(rowText(out.data, out.starts, 2)).toBe('2;z')
    // Undo puts the old text back exactly
    const back = replaceRows(
      out.data,
      out.starts,
      new Map([
        [1, rowText(data, starts, 1)],
        [3, rowText(data, starts, 3)],
      ]),
    )
    expect(dec(back.data)).toBe(dec(data))
  })

  it('keeps cells that need no quotes plain', () => {
    expect(csvLine(['a', ' b', 'c,d', ''], ',')).toBe('a, b,"c,d",')
  })

  it('changes one cell and leaves the rest of the row as written', () => {
    const data = enc('h1,h2,h3\n "x" , y ,"a,b"\r\nshort\n')
    const { starts } = csvRowStarts(data, ',')
    expect(editRow(data, starts, 1, ',', new Map([[1, 'new "one"']]))).toBe(' "x" ,"new ""one""","a,b"')
    expect(editRow(data, starts, 2, ',', new Map([[2, 'z']]))).toBe('short,,z')
    // An empty last cell is still a cell
    const trailing = enc('a,b\n1,\n')
    expect(editRow(trailing, csvRowStarts(trailing, ',').starts, 1, ',', new Map([[0, '2']]))).toBe('2,')
  })
})
