import { csvRowStarts as indexRows, csvSeparator as separator, parseCsv } from '@hatch/import'
import { describe, expect, it } from 'vitest'
import { boolWord, fromTsv, History, rowEdit, toTsv, withRows } from './edits.ts'
import { FIRST_BYTES, firstGrid, fullGrid, gridRow, lineUp } from './grid.ts'

const bytes = (s: string) => new TextEncoder().encode(s)
const rows = (s: string, sep = ',') => {
  const d = bytes(s)
  const { starts } = indexRows(d, sep)
  const out: string[][] = []
  for (let r = 0; r + 1 < starts.length; r++) out.push(parseCsv(new TextDecoder().decode(d.subarray(starts[r], starts[r + 1])), sep)[0] ?? [])
  return out
}

describe('indexRows', () => {
  it('splits rows the way the CSV reader does', () => {
    const text = 'a,b\r\n"x\ny",2\n\n"he said ""hi""",3\nlast,4'
    expect(rows(text)).toEqual(parseCsv(text))
  })

  it('handles a byte-order mark, a trailing newline and lone carriage returns', () => {
    expect(rows('﻿name,n\rAda,1\r\n')).toEqual([
      ['name', 'n'],
      ['Ada', '1'],
    ])
  })

  it('treats a quote inside an unquoted cell as text', () => {
    expect(rows('size\n5" pipe\nnext')).toEqual([['size'], ['5" pipe'], ['next']])
  })

  it('stops at a row boundary past the limit, never mid-row', () => {
    const d = bytes('h\n"one\ntwo"\nthree\n')
    const { starts, end } = indexRows(d, ',', 4)
    expect(end).toBe(12)
    expect(starts.length).toBe(3)
  })
})

describe('grid', () => {
  it('reads semicolon files', () => {
    expect(separator(bytes('"a,b";c;d\n1;2;3'), false)).toBe(';')
    expect(separator(bytes('a;b,c,d'), false)).toBe(',')
    expect(separator(bytes('a,b'), true)).toBe('\t')
  })

  it('draws a small file straight away, whole', () => {
    const g = firstGrid(bytes('Name,Score\nAda,10\nGrace,9.5\n'), false)
    expect(g.done).toBe(true)
    expect(g.head).toEqual(['Name', 'Score'])
    expect(g.count).toBe(2)
    expect(g.numeric).toEqual([false, true])
    expect(gridRow(g, 1)).toEqual(['Grace', '9.5'])
    expect(gridRow(g, 2)).toBeNull()
  })

  it('starts a big file from its first rows and estimates the rest', () => {
    let text = 'id,word\n'
    for (let i = 0; i < 40_000; i++) text += `${i},w${i % 10}\n`
    const data = bytes(text)
    expect(data.length).toBeGreaterThan(FIRST_BYTES)
    const first = firstGrid(data, false)
    expect(first.done).toBe(false)
    expect(first.count).toBeLessThan(40_000)
    expect(Math.abs(first.estimate - 40_000)).toBeLessThan(4_000)
    const g = fullGrid(first, indexRows(data, first.sep).starts)
    expect(g.count).toBe(40_000)
    expect(gridRow(g, 39_999)).toEqual(['39999', 'w9'])
  })
})

describe('blank lines above the header', () => {
  it('are skipped, as on import', () => {
    let text = ' \n,,\nName,Score\n'
    for (let i = 0; i < 20_000; i++) text += `n${i},${i}\n`
    const data = bytes(text)
    const first = firstGrid(data, false)
    expect(first.head).toEqual(['Name', 'Score'])
    expect(gridRow(first, 0)).toEqual(['n0', '0'])
    const g = fullGrid(first, indexRows(data, first.sep).starts)
    expect(g.count).toBe(20_000)
    expect(gridRow(g, 19_999)).toEqual(['n19999', '19999'])
  })
})

describe('what columns hold', () => {
  it('finds checkbox columns, lines up decimals, and measures widths down the whole file', () => {
    let text = 'id,done,price\n'
    for (let i = 0; i < 30_000; i++) text += `${i < 29_000 ? 1 : 1_000_000_000 + i},${i % 2 ? 'TRUE' : 'FALSE'},${i % 3 ? '9.5' : '10'}\n`
    const g = firstGrid(bytes(text), false)
    expect(g.bools).toEqual([null, 'TRUE', null])
    expect(g.decimals).toEqual([0, 0, 1])
    // The long ids are only near the end
    expect(g.widths[0]).toBe(10)
    expect(lineUp('10', 2)).toBe('10.00')
    expect(lineUp('9.5', 2)).toBe('9.50')
    expect(lineUp('n/a', 2)).toBe('n/a')
  })
})

describe('editing', () => {
  const grid = () => firstGrid(bytes('Name,Done,Note\nAda,TRUE,"x, y"\nGrace,FALSE\n'), false)

  it('rewrites only the rows that change, and undoes exactly', () => {
    const g = grid()
    const e = rowEdit(g, [
      { row: 1, col: 2, value: 'new' },
      { row: 0, col: 0, value: 'Ada' },
    ])!
    expect(e.after).toEqual([[2, 'Grace,FALSE,new']])
    const h = new History()
    h.add({ kind: 'rows', ...e })
    const edited = withRows(g, e.after)
    expect(new TextDecoder().decode(edited.data)).toBe('Name,Done,Note\nAda,TRUE,"x, y"\nGrace,FALSE,new\n')
    expect(gridRow(edited, 1)).toEqual(['Grace', 'FALSE', 'new'])
    const step = h.undo()!
    const back = withRows(edited, step.kind === 'rows' ? step.before : [])
    expect(new TextDecoder().decode(back.data)).toBe(new TextDecoder().decode(g.data))
    expect(h.undo()).toBeNull()
    expect(h.redo()).toEqual({ kind: 'rows', ...e })
    expect(rowEdit(g, [{ row: 0, col: 0, value: 'Ada' }])).toBeNull()
    // Emptying the only cell keeps the row
    const one = firstGrid(bytes('name\na\nb\nc\n'), false)
    const gone = withRows(one, rowEdit(one, [{ row: 1, col: 0, value: '' }])!.after)
    expect(gone.count).toBe(3)
    expect(indexRows(gone.data, ',').starts.length).toBe(one.starts.length)
    expect(gridRow(gone, 1)).toEqual([''])
  })

  it('copies and pastes as tab-separated cells', () => {
    expect(
      toTsv([
        ['a', 'b\tc'],
        ['1', ''],
      ]),
    ).toBe('a\t"b\tc"\n1\t')
    expect(fromTsv('a\tb\r\n1\t2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(fromTsv('one value')).toEqual([['one value']])
    expect(fromTsv(toTsv([['5" pipe']]))).toEqual([['5" pipe']])
    expect(boolWord('TRUE', false)).toBe('FALSE')
    expect(boolWord('true', true)).toBe('true')
  })
})
