import { describe, expect, it } from 'vitest'
import { shiftView } from './edits.ts'
import { extendWhole, holds, rowCount, rowRuns, selectedRows, wholeCols, wholeRows } from './selection.ts'

describe('selection', () => {
  it('counts rows by runs, without listing a million of them', () => {
    const sel = [...wholeRows([], 5, 2, 3, false), { r: 4, c: 0, r2: 9, c2: 0 }, { r: 20, c: 1, r2: 20, c2: 1 }]
    expect(rowRuns(sel)).toEqual([
      [2, 9],
      [20, 20],
    ])
    expect(rowCount(sel)).toBe(9)
    expect(selectedRows(sel, 3)).toEqual([2, 3, 4])
    expect(rowCount(wholeCols([], 0, 0, 1_000_000, false))).toBe(1_000_000)
    // No rows at all
    expect(rowCount(wholeCols([], 0, 0, 0, false))).toBe(1)
  })
  it('Shift on a row number or heading stretches to whole rows or columns', () => {
    const rows = extendWhole([{ r: 3, c: 1, r2: 3, c2: 1 }], 'rows', 6, 100, 4)
    expect(rows).toEqual([{ r: 3, c: 0, r2: 6, c2: 3, whole: 'rows' }])
    expect(holds(rows, { r: 5, c: -1 })).toBe(true)
    const cols = extendWhole([{ r: 3, c: 1, r2: 3, c2: 1 }], 'cols', 2, 100, 4)
    expect(holds(cols, { r: -1, c: 2 })).toBe(true)
    expect(holds(cols, { r: -1, c: 3 })).toBe(false)
  })
})

describe('sorts and filters follow their columns', () => {
  const v = { sort: [{ col: 2, desc: true }], filters: [{ col: 0, value: 'a' }] }
  it('across a column put in or taken out', () => {
    expect(shiftView(v, { kind: 'insertColumn', at: 1, name: 'x' })).toEqual({ sort: [{ col: 3, desc: true }], filters: [{ col: 0, value: 'a' }] })
    expect(shiftView(v, { kind: 'deleteColumns', cols: [0] })).toEqual({ sort: [{ col: 1, desc: true }], filters: [] })
    expect(shiftView(v, { kind: 'deleteRows', rows: [1] })).toEqual(v)
  })
})
