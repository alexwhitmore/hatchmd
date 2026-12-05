import { lineUp } from './grid.ts'
import type { Scroller } from './tallScroll.ts'

/** Row height in pixels. Fixed, so any row's place is known without measuring it */
export const ROW = 32
/** Rows drawn past each edge, so a fast scroll never shows a gap */
const OVER = 12
/** While rows fly past nobody reads them, so only a few more are drawn */
const OVER_FAST = 2
/** The most text drawn in one cell. The rest is past its edge anyway */
export const CELL_CHARS = 400

export interface GridModel {
  /** Rows in view, after sorting and filtering */
  count: number
  /** The row's number in the file, from 1 */
  number(row: number): number
  /** Cells of one row, columns `from` up to `to`. Null while that row isn't known yet */
  cells(row: number, from: number, to: number): string[] | null
  offsets: number[]
  widths: number[]
  numeric: boolean[]
  /** Columns drawn as checkboxes (see Grid.bools) */
  bools: (string | null)[]
  decimals: number[]
  gutter: number
}

const TRUE = /^\s*true\s*$/i

interface Slot {
  el: HTMLDivElement
  num: HTMLDivElement
  numText: Text
  cells: { el: HTMLDivElement; text: Text; box: HTMLSpanElement | null; col: number }[]
  /** The row it shows, -1 when hidden */
  row: number
  y: number
}

/**
 * Draws the rows on screen. The same elements are used again as rows come and
 * go (row r is always in slot r modulo the number of slots, and columns the
 * same way), so scrolling a row into view only changes the text of its cells:
 * nothing is made, removed or laid out again, and React doesn't run.
 */
export class GridPainter {
  private slots: Slot[] = []
  private colSlots = 0
  private model: GridModel | null = null
  private c0 = 0
  private c1 = 0
  private shift = 0
  private top = 0

  constructor(private body: HTMLElement) {}

  setModel(model: GridModel) {
    this.model = model
    for (const s of this.slots) {
      s.row = -1
      for (const c of s.cells) c.col = -1
    }
  }

  private slot(): Slot {
    const el = document.createElement('div')
    el.className = 'h-csv-row'
    el.setAttribute('role', 'row')
    el.hidden = true
    const num = document.createElement('div')
    num.className = 'h-csv-num'
    num.setAttribute('role', 'rowheader')
    num.setAttribute('aria-colindex', '1')
    const numText = document.createTextNode('')
    num.append(numText)
    el.append(num)
    this.body.append(el)
    return { el, num, numText, cells: [], row: -1, y: -1 }
  }

  private fit(rows: number, cols: number) {
    if (rows > this.slots.length) {
      // A new number of slots puts every row somewhere else
      while (this.slots.length < rows) this.slots.push(this.slot())
      for (const s of this.slots) s.row = -1
    }
    if (cols > this.colSlots) {
      this.colSlots = cols
      for (const s of this.slots) {
        s.row = -1
        for (const c of s.cells) this.drop(c)
      }
    }
    for (const s of this.slots)
      while (s.cells.length < this.colSlots) {
        const el = document.createElement('div')
        el.className = 'h-csv-cell'
        el.setAttribute('role', 'gridcell')
        const text = document.createTextNode('')
        el.append(text)
        s.el.append(el)
        s.cells.push({ el, text, box: null, col: -1 })
      }
  }

  private fill(s: Slot, row: number, from: number, to: number) {
    const m = this.model!
    const cells = m.cells(row, from, to)
    if (!cells) return false
    for (let c = from; c < to; c++) {
      const cell = s.cells[c % this.colSlots]!
      if (cell.col !== c) {
        cell.col = c
        cell.el.style.width = `${m.widths[c]}px`
        cell.el.style.left = `${m.gutter + m.offsets[c]!}px`
        cell.el.classList.toggle('num', !!m.numeric[c])
        cell.el.classList.toggle('bool', !!m.bools[c])
        cell.el.setAttribute('aria-colindex', String(c + 2))
        cell.el.hidden = false
        if (m.bools[c] && !cell.box) cell.box = checkbox(cell.el)
        if (cell.box) cell.box.hidden = !m.bools[c]
      }
      const raw = cells[c - from] ?? ''
      if (m.bools[c]) {
        // The box says it; the text is for screen readers and copying
        const on = TRUE.test(raw) ? 'true' : 'false'
        if (cell.box!.getAttribute('aria-checked') !== on) cell.box!.setAttribute('aria-checked', on)
        if (cell.text.data) cell.text.data = ''
        continue
      }
      const text = lineUp(raw, m.decimals[c] ?? 0)
      if (cell.text.data !== text) cell.text.data = text
    }
    return true
  }

  paint(at: Scroller, c0: number, c1: number) {
    const m = this.model
    if (!m) return
    const over = Math.abs(at.top - this.top) > OVER * ROW ? OVER_FAST : OVER
    this.top = at.top
    const first = Math.max(0, Math.floor(at.top / ROW) - over)
    const last = Math.min(m.count, Math.ceil((at.top + at.view) / ROW) + over)
    const shift = at.scroll - at.top
    this.fit(Math.ceil(at.view / ROW) + 2 * OVER + 2, c1 - c0)
    const moved = c0 !== this.c0 || c1 !== this.c1
    const rows = this.slots.length
    for (let i = first; i < last; i++) {
      const s = this.slots[i % rows]!
      if (s.row !== i) {
        if (!this.fill(s, i, c0, c1)) {
          // Not found yet: the worker is still reading that far
          if (!s.el.hidden) s.el.hidden = true
          s.row = -1
          continue
        }
        s.row = i
        s.numText.data = m.number(i).toLocaleString()
        s.num.style.width = `${m.gutter}px`
        s.el.setAttribute('aria-rowindex', String(i + 2))
        if (s.el.hidden) s.el.hidden = false
      } else if (moved) {
        // Only the columns that came into view
        if (c0 < this.c0) this.fill(s, i, c0, Math.min(this.c0, c1))
        if (c1 > this.c1) this.fill(s, i, Math.max(this.c1, c0), c1)
      }
      if (moved || c1 - c0 < this.colSlots) for (const c of s.cells) if (c.col >= 0 && (c.col < c0 || c.col >= c1)) this.drop(c)
      const y = i * ROW + shift
      if (s.y !== y) {
        s.y = y
        s.el.style.transform = `translateY(${y}px)`
      }
    }
    // Rows past the edges stay as they are: scrolling back to one costs nothing. Unless they'd be out of date or place
    const stale = moved || shift !== this.shift
    for (const s of this.slots)
      if (!s.el.hidden && (s.row < 0 || s.row >= m.count || (stale && (s.row < first || s.row >= last)))) {
        s.row = -1
        s.el.hidden = true
      }
    this.shift = shift
    this.c0 = c0
    this.c1 = c1
  }

  /** Scrolling stopped: put rows and cells back in reading order, which screen readers follow */
  settle() {
    const order = (parent: HTMLElement, els: HTMLElement[]) => {
      let next: ChildNode | null = null
      for (let i = els.length - 1; i >= 0; i--) {
        if (els[i]!.nextSibling !== next) parent.insertBefore(els[i]!, next)
        next = els[i]!
      }
    }
    // Hidden ones go last
    const place = (n: number) => (n < 0 ? 0xffffffff : n)
    for (const s of this.slots) {
      const cells = [...s.cells].sort((a, b) => place(a.col) - place(b.col))
      order(s.el, [s.num, ...cells.map((c) => c.el)])
    }
    order(
      this.body,
      [...this.slots].sort((a, b) => place(a.row) - place(b.row)).map((s) => s.el),
    )
  }

  private drop(c: Slot['cells'][number]) {
    c.col = -1
    c.el.hidden = true
  }
}

/** The box a TRUE or FALSE cell shows. Clicking it is handled by the grid, which knows the cell */
function checkbox(cell: HTMLElement): HTMLSpanElement {
  const box = document.createElement('span')
  box.className = 'h-checkbox'
  box.setAttribute('role', 'checkbox')
  box.setAttribute('aria-checked', 'false')
  cell.prepend(box)
  return box
}
