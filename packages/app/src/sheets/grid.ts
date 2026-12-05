import { csvRowStarts, csvSeparator, parseCsv, rowCells } from '@hatch/import'

/**
 * A CSV or TSV file ready to draw, kept as the file's own bytes plus where
 * each row starts. Cells are read only for the rows on screen, so a million
 * rows cost 4 bytes each instead of a string per cell, and the file is never
 * turned into one giant string.
 */
export interface Grid {
  data: Uint8Array
  sep: string
  head: string[]
  /** Each column's width in characters, and whether it holds numbers (from the first rows) */
  widths: number[]
  numeric: boolean[]
  /** Columns of only TRUE and FALSE, drawn as checkboxes: how the column writes "true" (its capitals), or null */
  bools: (string | null)[]
  /** Digits after the point that numbers in the column line up to (0 for none) */
  decimals: number[]
  /**
   * Byte offsets: row r (0 is the header) is data[starts[r]..starts[r + 1]).
   * Holds count + 2 entries once the whole file is indexed.
   */
  starts: Uint32Array
  /** Blank lines above the header, left out of `starts` */
  skip: number
  /** Data rows (the header not counted) */
  count: number
  /** False while only the first rows are indexed and the rest are still being read */
  done: boolean
  /** Rows the whole file probably holds, from the first rows' average length (count once done) */
  estimate: number
}

/** The first rows are read on the page straight away; the rest in the worker */
export const FIRST_BYTES = 256 * 1024
const FIRST_ROWS = 1000

const decoder = new TextDecoder()
const NUMBER = /^-?[$€£]?\d[\d,]*(\.\d+)?%?$/
/** Plain numbers, whose decimals line up */
const PLAIN = /^-?\d+(\.(\d+))?$/
const BOOL = /^(true|false)$/i
/** Where else in the file widths are measured, so a column that grows further down isn't cut off */
const SPOTS = [0.25, 0.5, 0.75, 1]
const SPOT_BYTES = 16 * 1024
const MAX_DECIMALS = 4

/** The cells of one row (0 is the header) */
function rowAt(data: Uint8Array, sep: string, starts: Uint32Array, r: number): string[] {
  if (r + 1 >= starts.length) return []
  return parseCsv(decoder.decode(data.subarray(starts[r], starts[r + 1])), sep)[0] ?? []
}

/** The grid from the first rows only: quick enough to draw at once, before the worker reads the rest */
export function firstGrid(data: Uint8Array, tab: boolean): Grid {
  const sep = csvSeparator(data, tab)
  const read = csvRowStarts(data, sep, Math.min(data.length, FIRST_BYTES))
  // The header is the first line with anything in it, as on import
  const skip = blankLines(data, sep, read.starts)
  const starts = read.starts.subarray(skip)
  const end = read.end
  const rows = Math.max(0, starts.length - 2)
  const head = rowAt(data, sep, starts, 0)
  const sample: string[][] = []
  for (let r = 1; r <= Math.min(rows, FIRST_ROWS); r++) sample.push(rowAt(data, sep, starts, r))
  const cols = Math.max(head.length, ...sample.map((r) => r.length))
  const further = rows > FIRST_ROWS ? SPOTS.flatMap((at) => rowsNear(data, sep, Math.floor(at * data.length))) : []
  const widths: number[] = []
  const numeric: boolean[] = []
  const bools: (string | null)[] = []
  const decimals: number[] = []
  for (let c = 0; c < cols; c++) {
    let w = (head[c] ?? '').length
    let nums = 0
    let filled = 0
    let truths = 0
    let truth: string | null = null
    let places = 0
    for (const r of sample) {
      const v = (r[c] ?? '').trim()
      if (v.length > w) w = v.length
      if (!v) continue
      filled++
      if (NUMBER.test(v)) nums++
      const plain = PLAIN.exec(v)
      if (plain?.[2] && plain[2].length > places) places = plain[2].length
      if (BOOL.test(v)) {
        truths++
        truth ??= /^[A-Z]+$/.test(v) ? 'TRUE' : /^[A-Z]/.test(v) ? 'True' : 'true'
      }
    }
    for (const r of further) if ((r[c] ?? '').length > w) w = r[c]!.length
    const isNum = filled > 0 && nums === filled
    places = isNum ? Math.min(places, MAX_DECIMALS) : 0
    if (places) for (const r of sample) w = Math.max(w, lineUp((r[c] ?? '').trim(), places).length)
    widths.push(w)
    numeric.push(isNum)
    bools.push(filled > 0 && truths === filled ? truth : null)
    decimals.push(places)
  }
  const done = end >= data.length
  const bytes = (starts[starts.length - 1] ?? 0) - (starts[1] ?? 0)
  const estimate = done || !rows ? rows : Math.round(((data.length - (starts[1] ?? 0)) / Math.max(1, bytes)) * rows)
  return { data, sep, head, widths, numeric, bools, decimals, starts, skip, count: rows, done, estimate }
}

/** The same grid with every row indexed */
export function fullGrid(first: Grid, all: Uint32Array): Grid {
  const starts = all.subarray(first.skip)
  const count = Math.max(0, starts.length - 2)
  return { ...first, starts, count, done: true, estimate: count }
}

/** A few rows from the middle or the end of a big file: from the line after `at`, for widths only */
function rowsNear(data: Uint8Array, sep: string, at: number): string[][] {
  const from = Math.max(0, Math.min(at, data.length - SPOT_BYTES))
  const start = data.indexOf(10, from) + 1
  if (start <= 0) return []
  const text = decoder.decode(data.subarray(start, Math.min(data.length, start + SPOT_BYTES)))
  // The last line may be cut off, so it's left out
  return parseCsv(text.slice(0, text.lastIndexOf('\n') + 1), sep).slice(0, 200)
}

/** A number written with the column's decimals, so the points line up. Anything else as it is */
export function lineUp(v: string, places: number): string {
  if (!places) return v
  const m = PLAIN.exec(v)
  if (!m) return v
  const have = m[2]?.length ?? 0
  return have >= places ? v : `${v}${have ? '' : '.'}${'0'.repeat(places - have)}`
}

/** How many lines at the top hold nothing (blank or only separators and spaces) */
function blankLines(data: Uint8Array, sep: string, starts: Uint32Array): number {
  let r = 0
  while (r + 2 < starts.length && rowAt(data, sep, starts, r).every((c) => !c.trim())) r++
  return r
}

/** A data row's cells, columns `from` up to `to`, cut to `max` bytes each. Null for a row that isn't indexed yet */
export function gridRow(g: Grid, row: number, from = 0, to = g.widths.length, max = Infinity): string[] | null {
  return row < g.count ? rowCells(g.data, g.starts[row + 1]!, g.sep.charCodeAt(0), from, to, max) : null
}
