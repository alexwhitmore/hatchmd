import { csvField, type CsvShape, editRow, parseCsv, replaceRows, rowCells, rowText } from '@hatch/import'
import type { Grid } from './grid.ts'
import type { GridFilter, GridSort } from './protocol.ts'

/** One cell's new value. `row` is a data row as the file has it, from 0, or -1 for the header */
export interface CellChange {
  row: number
  col: number
  value: string
}

/** Rows rewritten by one change, as `starts` numbers them (0 is the header): their new text, and what Undo puts back */
export interface RowEdit {
  after: [number, string][]
  before: [number, string][]
}

/** The rows these changes rewrite. Null when nothing would change */
export function rowEdit(g: Grid, changes: CellChange[]): RowEdit | null {
  const byRow = new Map<number, Map<number, string>>()
  for (const ch of changes) {
    if (!Number.isInteger(ch.row) || ch.row < -1 || ch.row >= g.count) continue
    let cells = byRow.get(ch.row)
    if (!cells) byRow.set(ch.row, (cells = new Map<number, string>()))
    cells.set(ch.col, ch.value)
  }
  const after: [number, string][] = []
  const before: [number, string][] = []
  const sep = g.sep.charCodeAt(0)
  for (const [row, cells] of byRow) {
    const now = rowCells(g.data, g.starts[row + 1]!, sep, 0, Infinity)
    for (const [c, v] of cells) if ((now[c] ?? '') === v) cells.delete(c)
    if (!cells.size) continue
    after.push([row + 1, editRow(g.data, g.starts, row + 1, g.sep, cells)])
    before.push([row + 1, rowText(g.data, g.starts, row + 1)])
  }
  return after.length ? { after, before } : null
}

/** The grid with these rows' text in place. A new header renames the columns */
export function withRows(g: Grid, rows: [number, string][]): Grid {
  const next = { ...g, ...replaceRows(g.data, g.starts, new Map(rows)) }
  return rows.some(([r]) => r === 0) ? { ...next, head: rowCells(next.data, next.starts[0]!, g.sep.charCodeAt(0), 0, Infinity) } : next
}

/** The grid after rows or columns were added or taken out (see reshapeCsv), with what's known about each column kept in step */
export function reshaped(g: Grid, op: CsvShape, res: { data: Uint8Array; starts: Uint32Array }): Grid {
  const count = Math.max(0, res.starts.length - 2)
  const next: Grid = { ...g, ...res, count, estimate: count }
  const cols = <T>(list: T[], fresh: T): T[] => {
    if (op.kind === 'insertColumn') return [...list.slice(0, op.at), fresh, ...list.slice(op.at)]
    if (op.kind === 'deleteColumns') return list.filter((_, c) => !op.cols.includes(c))
    return list
  }
  if (op.kind !== 'insertColumn' && op.kind !== 'deleteColumns') return next
  // A column added past a short header pads it with empty ones
  const pad = op.kind === 'insertColumn' ? Math.max(0, op.at - g.widths.length) : 0
  const grow = <T>(list: T[], fresh: T) => cols([...list, ...Array<T>(pad).fill(fresh)], fresh)
  return {
    ...next,
    head: rowCells(res.data, res.starts[0]!, g.sep.charCodeAt(0), 0, Infinity),
    widths: grow(g.widths, op.kind === 'insertColumn' ? Math.max(8, op.name.length) : 0),
    numeric: grow(g.numeric, false),
    bools: grow<string | null>(g.bools, null),
    decimals: grow(g.decimals, 0),
  }
}

/** Where column c is after columns are added or taken out: -1 if it went */
function shiftCol(c: number, op: CsvShape): number {
  if (op.kind === 'insertColumn') return c >= op.at ? c + 1 : c
  if (op.kind === 'deleteColumns') return op.cols.includes(c) ? -1 : c - op.cols.filter((d) => d < c).length
  return c
}

/** Saved column widths with columns added or taken out, so each width stays with its column */
export function shiftWidths(widths: Record<number, number>, op: CsvShape): Record<number, number> {
  const out: Record<number, number> = {}
  for (const [k, w] of Object.entries(widths)) {
    const c = shiftCol(Number(k), op)
    if (c >= 0) out[c] = w
  }
  return out
}

/** The columns a grid sorts and filters by, as a sort and filters name them */
export interface ColView {
  sort: GridSort[]
  filters: GridFilter[]
}

/** A sort and filters that follow their columns as columns are added or taken out. A column that went drops out */
export function shiftView(v: ColView, op: CsvShape): ColView {
  return {
    sort: v.sort.flatMap((s) => (shiftCol(s.col, op) < 0 ? [] : [{ ...s, col: shiftCol(s.col, op) }])),
    filters: v.filters.flatMap((f) => (shiftCol(f.col, op) < 0 ? [] : [{ ...f, col: shiftCol(f.col, op) }])),
  }
}

/** Cells to copy, as tab-separated text that spreadsheets paste as cells */
export function toTsv(rows: string[][]): string {
  return rows.map((cells) => cells.map((t) => csvField(t, '\t')).join('\t')).join('\n')
}

/** Pasted text as cells: tab-separated from a spreadsheet, or one value */
export function fromTsv(text: string): string[][] {
  const clean = text.replace(/\r?\n$/, '')
  // One value as it is, unless it's one quoted cell (copied from here or a spreadsheet)
  if (!clean.includes('\t') && !clean.includes('\n') && !/^".*"$/.test(clean)) return [[clean]]
  return parseCsv(clean, '\t')
}

/** How a column writes true or false (see Grid.bools) */
export function boolWord(truth: string, on: boolean): string {
  if (on) return truth
  return truth === 'TRUE' ? 'FALSE' : truth === 'True' ? 'False' : 'false'
}

/**
 * One step Undo and Redo go through: some rows' text before and after, or,
 * for rows and columns added or taken out, the whole grid before and after
 * (the files' bytes are never changed in place, so this keeps references, not copies)
 */
export type Step = ({ kind: 'rows' } & RowEdit) | { kind: 'grid'; before: Grid; after: Grid; widths: [Record<number, number>, Record<number, number>]; views: [ColView, ColView] }

/** Undo and Redo for a grid's edits */
export class History {
  private done: Step[] = []
  private undone: Step[] = []
  private static MAX = 200
  /** Whole grids kept for Undo: each can hold a big file */
  private static GRIDS = 4

  add(e: Step) {
    this.done.push(e)
    if (this.done.length > History.MAX) this.done.shift()
    // Past a few whole grids, the oldest steps go (with everything before them)
    const grids = this.done.filter((s) => s.kind === 'grid')
    if (grids.length > History.GRIDS) this.done = this.done.slice(this.done.indexOf(grids[0]!) + 1)
    this.undone = []
  }

  undo(): Step | null {
    const e = this.done.pop()
    if (!e) return null
    this.undone.push(e)
    return e
  }

  redo(): Step | null {
    const e = this.undone.pop()
    if (!e) return null
    this.done.push(e)
    return e
  }
}
