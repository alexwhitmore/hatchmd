/**
 * A grid's selection: one or more ranges of cells, like a spreadsheet's. Rows
 * are as shown (after sorting and filtering). The last range is the one the
 * keyboard moves; Cmd or Ctrl and a click adds another.
 */
export interface Range {
  /** Where it started */
  r: number
  c: number
  /** The cell it reaches to */
  r2: number
  c2: number
  /** Picked by row numbers (whole rows) or column headings (whole columns) */
  whole?: 'rows' | 'cols'
}

export type Selection = Range[]

export const cellRange = (r: number, c: number): Range => ({ r, c, r2: r, c2: c })

/** A range's edges, smallest first */
export const span = (s: Range) => ({ top: Math.min(s.r, s.r2), bottom: Math.max(s.r, s.r2), left: Math.min(s.c, s.c2), right: Math.max(s.c, s.c2) })

/** The selection with its last range stretched to (r, c), or a new last range there */
export function extend(sel: Selection, r: number, c: number, add: boolean): Selection {
  const last = sel[sel.length - 1]
  if (!last || add) return [...sel, cellRange(r, c)]
  const next: Range = { ...last, r2: last.whole === 'cols' ? last.r2 : r, c2: last.whole === 'rows' ? last.c2 : c }
  return [...sel.slice(0, -1), next]
}

/** Whole rows from r to r2, added to the selection or in place of it */
export const wholeRows = (sel: Selection, r: number, r2: number, cols: number, add: boolean): Selection => [...(add ? sel : []), { r, c: 0, r2, c2: cols - 1, whole: 'rows' }]
export const wholeCols = (sel: Selection, c: number, c2: number, rows: number, add: boolean): Selection => [...(add ? sel : []), { r: 0, c, r2: Math.max(0, rows - 1), c2, whole: 'cols' }]

/** The rows a selection touches, as runs [top, bottom] that don't overlap, smallest first. As many as there are ranges, however many rows */
export function rowRuns(sel: Selection): [number, number][] {
  const runs = sel.map((s) => [span(s).top, span(s).bottom] as [number, number]).sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const [a, b] of runs) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b)
    else if (b >= a) out.push([a, b])
  }
  return out
}

/** How many rows a selection touches */
export const rowCount = (sel: Selection) => rowRuns(sel).reduce((n, [a, b]) => n + b - a + 1, 0)

/** Every row a selection touches, each once, smallest first, at most `most` */
export function selectedRows(sel: Selection, most = Infinity): number[] {
  const out: number[] = []
  for (const [a, b] of rowRuns(sel)) for (let i = a; i <= b && out.length < most; i++) out.push(i)
  return out
}

/** Every column a selection touches, each once, smallest first */
export function selectedCols(sel: Selection): number[] {
  const seen = new Set<number>()
  for (const s of sel) {
    const { left, right } = span(s)
    for (let c = left; c <= right; c++) seen.add(c)
  }
  return [...seen].sort((a, b) => a - b)
}

const contains = (sel: Selection, r: number, c: number) =>
  sel.some((s) => {
    const { top, bottom, left, right } = span(s)
    return r >= top && r <= bottom && c >= left && c <= right
  })

/** Whether every range is whole rows, or whole columns */
export const allWhole = (sel: Selection, kind: 'rows' | 'cols') => sel.length > 0 && sel.every((s) => s.whole === kind)

/** Whether a click lands in the selection: on a heading only a whole-column range holds it, on a row number only a whole-row one */
export function holds(sel: Selection, hit: { r: number; c: number }): boolean {
  if (hit.r < 0) return sel.some((x) => x.whole === 'cols' && hit.c >= span(x).left && hit.c <= span(x).right)
  if (hit.c < 0) return sel.some((x) => x.whole === 'rows' && hit.r >= span(x).top && hit.r <= span(x).bottom)
  return contains(sel, hit.r, hit.c)
}

/** What a click selects on its own: a column for a heading, a row for a row number, otherwise the cell */
export const around = (hit: { r: number; c: number }, rows: number, cols: number): Selection =>
  hit.r < 0 ? wholeCols([], hit.c, hit.c, rows, false) : hit.c < 0 ? wholeRows([], hit.r, hit.r, cols, false) : [cellRange(hit.r, hit.c)]

/** Shift and a click on a row number or heading: the last range reaches there as whole rows or columns */
export function extendWhole(sel: Selection, kind: 'rows' | 'cols', to: number, rows: number, cols: number): Selection {
  const last = sel[sel.length - 1]!
  const next: Range = kind === 'rows' ? { r: last.r, c: 0, r2: to, c2: cols - 1, whole: 'rows' } : { r: 0, c: last.c, r2: Math.max(0, rows - 1), c2: to, whole: 'cols' }
  return [...sel.slice(0, -1), next]
}
