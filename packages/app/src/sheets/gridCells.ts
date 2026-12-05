import { type CellChange, fromTsv } from './edits.ts'
import { type Grid, gridRow } from './grid.ts'
import { allWhole, type Range, type Selection, selectedCols, selectedRows, span } from './selection.ts'

/** The most rows one copy, paste or clear takes, so a whole column of a million rows can't freeze the page */
export const MAX_RANGE = 100_000

/** A shown row's row in the file (after sorting and filtering) */
type RowOf = (i: number) => number

/** A range's cells, row by row, at most MAX_RANGE rows. `cut` says some were left out */
export function rangeCells(g: Grid, s: Range, rowOf: RowOf) {
  const { bottom, left, right } = span(s)
  const top = Math.max(0, span(s).top)
  const last = Math.min(bottom, top + MAX_RANGE - 1)
  const out: { row: number; cells: string[] }[] = []
  for (let i = top; i <= last; i++) out.push({ row: rowOf(i), cells: gridRow(g, rowOf(i), left, right + 1) ?? [] })
  return { out, left, right, cut: last < bottom }
}

/** The selection as rows of cells to copy: whole rows or columns together, otherwise the last range */
export function selectionCells(g: Grid, sel: Selection, cols: number, rowOf: RowOf, headings: boolean, cells: typeof rangeCells): string[][] {
  const active = sel[sel.length - 1]
  if (!active) return []
  const rowsOnly = allWhole(sel, 'rows')
  const keepCols = allWhole(sel, 'cols') ? selectedCols(sel) : null
  const out: string[][] = []
  const lines = (row: string[], left: number) => (keepCols ? keepCols.map((c) => row[c - left] ?? '') : row)
  const left = rowsOnly || keepCols ? 0 : span(active).left
  const right = rowsOnly || keepCols ? cols - 1 : span(active).right
  if (headings) out.push(lines(g.head.slice(left, right + 1), left))
  if (rowsOnly) for (const i of selectedRows(sel, MAX_RANGE)) out.push(gridRow(g, rowOf(i), 0, cols) ?? [])
  else for (const x of cells(g, keepCols ? { ...active, c: 0, c2: cols - 1 } : active, rowOf).out) out.push(lines(x.cells, left))
  return out
}

/** Pasted text as changes from the range's top left, and the range it fills. One value fills every cell of the range */
export function pasteChanges(text: string, at: Range, rows: number, cols: number, rowOf: RowOf): { changes: CellChange[]; range: Range } {
  const cells = fromTsv(text)
  const s = span(at)
  const fill = cells.length === 1 && cells[0]!.length === 1
  const height = Math.max(0, Math.min(fill ? s.bottom - s.top + 1 : cells.length, rows - s.top, MAX_RANGE))
  const width = Math.min(fill ? s.right - s.left + 1 : cells.reduce((n, r) => Math.max(n, r.length), 0), cols - s.left)
  const changes: CellChange[] = []
  for (let i = 0; i < height; i++)
    for (let k = 0; k < width; k++) {
      const value = fill ? cells[0]![0]! : cells[i]?.[k]
      if (value !== undefined) changes.push({ row: rowOf(s.top + i), col: s.left + k, value })
    }
  return { changes, range: { r: s.top, c: s.left, r2: s.top + height - 1, c2: s.left + width - 1 } }
}
