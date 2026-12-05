import { type CsvShape, reshapeCsv } from '@hatch/import'
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useResetOn } from '../hooks.ts'
import { boolWord, type CellChange, type ColView, History, reshaped, rowEdit, shiftView, shiftWidths, type Step, toTsv, withRows } from '../sheets/edits.ts'
import { firstGrid, fullGrid, type Grid, gridRow } from '../sheets/grid.ts'
import { CELL_CHARS, type GridModel, GridPainter, ROW } from '../sheets/painter.ts'
import type { GridFilter, GridSort, GridView } from '../sheets/protocol.ts'
import { MAX_RANGE, pasteChanges, rangeCells, selectionCells } from '../sheets/gridCells.ts'
import { useAskedView } from '../sheets/asked.ts'
import { SheetReader } from '../sheets/reader.ts'
import { allWhole, around, cellRange, extend, extendWhole, holds, type Range, rowCount, rowRuns, type Selection, selectedCols, span, wholeCols, wholeRows } from '../sheets/selection.ts'
import { BOX, Scroller } from '../sheets/tallScroll.ts'
import { StoreContext } from '../storeContext.ts'
import { before, CHAR, colWidth, gridHost, useGridClipboard } from './csvGridParts.ts'
import { CsvBar, CsvHeadCell } from './CsvGridHead.tsx'
import { gridMenu, nextSort } from './csvGridMenu.ts'
import { Menu, type MenuEntry } from './ui.tsx'

/** Columns drawn past each edge */
const OVER_COLS = 3

const rowsText = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'row' : 'rows'}`
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const TRUE = /^\s*true\s*$/i

/**
 * A CSV or TSV file as a grid. The first rows show at once. A worker finds
 * where the rest start, and sorts and filters them. Cells become text only as
 * they come on screen, and scrolling goes straight to `GridPainter`, past React.
 *
 * Cells, rows and columns are selected like a spreadsheet's (drag, Shift, and
 * Cmd or Ctrl for more than one range), copied and pasted as tab-separated
 * text, and edited in place. Rows and columns can be added and taken out from
 * the right-click menu. An edit rewrites only the rows it changed (see
 * edits.ts), and `onChange` gets the file's new bytes to save.
 */
export function CsvGrid({
  data,
  tab,
  name,
  path,
  rows: known,
  onReady,
  onChange,
  onNotice,
}: {
  data: Uint8Array
  tab: boolean
  name: string
  path: string
  /** Rows the file had when last read, if it's the same size now: the grid starts at its true height */
  rows?: number
  onReady?(g: Grid): void
  onChange?(data: Uint8Array): void
  /** Something to tell the person (a change that couldn't be made). Inside Hatch it's a toast; elsewhere, yours to show */
  onNotice?(message: string, kind: 'error' | 'warning'): void
}) {
  const { settings, notify } = gridHost(useContext(StoreContext), onNotice)
  const first = useMemo(() => firstGrid(data, tab), [data, tab])
  const [cur, setCur] = useState<{ from: Grid; grid: Grid } | null>(null)
  const grid = cur?.from === first ? cur.grid : first
  // The newest grid, for the handlers between a change and the redraw it causes
  const now = useRef(grid)
  now.current = grid
  const [order, setOrder] = useState<Uint32Array | null>(null)
  const [sort, setSort] = useState<GridSort[]>([])
  const [find, setFind] = useState('')
  const [filters, setFilters] = useState<GridFilter[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sel, setSel] = useState<Selection>([])
  const [editing, setEditing] = useState<{ r: number; c: number; value: string; typed: boolean } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null)
  const widthsKey = `csvWidths:${path}`
  const [custom, setCustom] = useState<Record<number, number>>(() => settings.get(widthsKey, {}))
  const history = useRef(new History())
  useResetOn(first, () => {
    setOrder(null)
    setSort([])
    setFind('')
    setFilters([])
    setBusy(false)
    setFailed(false)
    setSel([])
    setEditing(null)
    setCustom(settings.get(widthsKey, {}))
    history.current = new History()
  })
  // Another order is other rows under the same places
  useResetOn(order, () => {
    setSel([])
    setEditing(null)
  })
  const active = sel[sel.length - 1] ?? null
  const box = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const selLayer = useRef<HTMLDivElement>(null)
  const focusBox = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLInputElement>(null)
  const [cols, setCols] = useState<[number, number]>([0, 0])

  // A small file is read whole on the page, so it only goes to the worker to be sorted or filtered
  const work = useRef<{ reader: SheetReader; rows: Promise<Uint32Array> | null; running: boolean; next: GridView | null } | null>(null)
  useEffect(() => {
    const reader = new SheetReader()
    const mine = { reader, rows: first.done ? null : reader.rows(data, first.sep, first.skip), running: false, next: null }
    work.current = mine
    onReady?.(first)
    mine.rows?.then(
      (starts) => {
        if (work.current !== mine) return
        const g = fullGrid(first, starts)
        setCur({ from: first, grid: g })
        onReady?.(g)
      },
      () => work.current === mine && setFailed(true),
    )
    return () => {
      work.current = null
      reader.close()
    }
  }, [first, data, onReady])
  /** The worker's copy of the file, sent with any edits so far if it has none yet (later edits follow it, see `write`) */
  const worker = async () => {
    const w = work.current
    if (!w) return null
    await (w.rows ??= w.reader.rows(now.current.data, first.sep, first.skip))
    return w
  }
  /** Sorts and filters go to the worker one at a time, and only the newest waits */
  const show = async (v: GridView) => {
    const w = work.current
    if (!w) return
    w.next = v
    if (w.running) return
    w.running = true
    setBusy(true)
    try {
      while (w.next && work.current === w) {
        const next: GridView = w.next
        w.next = null
        // The worker's file first: a new one may be on its way (see `replace`)
        await worker()
        const rows = await w.reader.view(next)
        // An older answer still shows while a newer one is on its way, so typing feels live
        if (work.current !== w) break
        // An open editor saves to its row in the order it was opened in
        finish(true)
        setOrder(rows)
      }
    } catch {
      if (work.current === w) setFailed(true)
    } finally {
      w.running = false
      if (work.current === w) setBusy(false)
    }
  }
  const view = (next: Partial<GridView>) => {
    const v = { sort, find, filters, ...next }
    setSort(v.sort)
    setFind(v.find)
    setFilters(v.filters)
    void show(v)
  }
  useAskedView(path, first, view)

  // While the rest is read, the grid is sized for the estimate so the scrollbar doesn't jump when it arrives
  const total = grid.done ? grid.count : Math.max(grid.count, known ?? grid.estimate)
  const count = order ? order.length : total
  // The row-number column is sized for the file's likely length from the start, with room to spare, so it doesn't widen when the rest arrives
  const digits = Math.max(total, known ?? Math.round(first.estimate * 1.25)).toLocaleString().length

  const layout = useMemo(() => {
    const widths = grid.widths.map((w, c) => custom[c] ?? colWidth(w))
    const offsets: number[] = []
    let x = 0
    for (const w of widths) {
      offsets.push(x)
      x += w
    }
    const gutter = Math.max(48, digits * CHAR + 28)
    return { widths, offsets, total: x, gutter }
  }, [grid.widths, digits, custom])
  const ncols = layout.widths.length

  const rowOf = (i: number) => (order ? order[i]! : i)
  const model = useMemo((): GridModel => {
    const fileRow = (i: number) => (order ? order[i]! : i)
    return {
      count,
      number: (i) => fileRow(i) + 1,
      cells: (i, from, to) => gridRow(grid, fileRow(i), from, to, CELL_CHARS),
      offsets: layout.offsets,
      widths: layout.widths,
      numeric: grid.numeric,
      bools: grid.bools,
      decimals: grid.decimals,
      gutter: layout.gutter,
    }
  }, [grid, order, count, layout])

  const scroller = useRef<Scroller>(null)
  scroller.current ??= new Scroller()
  const at = scroller.current
  const painter = useRef<GridPainter | null>(null)

  /** A cell's place in the scrolling box, as drawn now. Row -1 is the heading, which stays at the top */
  const cellRect = (r: number, c: number) => ({
    top: r < 0 ? (box.current?.scrollTop ?? 0) : ROW + r * ROW + (at.scroll - at.top),
    left: layout.gutter + layout.offsets[c]!,
    width: layout.widths[c]!,
    height: ROW,
  })
  /** The selection and the editor follow their cells as the grid scrolls. Clipped at the row numbers, which stay in view */
  const place = useRef(() => {})
  place.current = () => {
    const el = box.current
    if (!el) return
    const edge = el.scrollLeft + layout.gutter
    const put = (node: HTMLElement, r: Range) => {
      const s = span(r)
      const a = cellRect(s.top, s.left)
      const b = cellRect(s.bottom, s.right)
      // A range of a million rows is drawn only as far as the screen
      const top = Math.max(a.top, el.scrollTop)
      const bottom = Math.min(b.top + b.height, el.scrollTop + el.clientHeight)
      const left = Math.max(a.left, edge)
      const right = b.left + b.width
      node.hidden = right <= left || bottom <= top
      node.style.transform = `translate(${left}px, ${top}px)`
      node.style.width = `${right - left}px`
      node.style.height = `${bottom - top}px`
    }
    const layer = selLayer.current
    if (layer) {
      // One box for each range of more than one cell
      const ranges = sel.filter((s) => s.r !== s.r2 || s.c !== s.c2 || sel.length > 1)
      while (layer.childElementCount < ranges.length) layer.append(Object.assign(document.createElement('div'), { className: 'h-csv-sel' }))
      ;[...layer.children].forEach((node, k) => {
        const r = ranges[k]
        if (r) put(node as HTMLElement, r)
        else (node as HTMLElement).hidden = true
      })
    }
    if (focusBox.current) {
      if (active && !editing && count) put(focusBox.current, cellRange(active.r2, active.c2))
      else focusBox.current.hidden = true
    }
    const input = editor.current
    if (input && editing) {
      const rect = cellRect(editing.r, editing.c)
      input.style.transform = `translate(${rect.left}px, ${rect.top}px)`
      input.style.width = `${Math.max(rect.width, 160)}px`
    }
  }
  const paint = useRef(() => {})
  paint.current = () => {
    const el = box.current
    if (!el || !painter.current) return
    const left = el.scrollLeft
    const width = el.clientWidth - layout.gutter
    const c0 = Math.max(0, before(layout.offsets, left) - OVER_COLS)
    const c1 = Math.min(ncols, before(layout.offsets, left + Math.max(0, width)) + 1 + OVER_COLS)
    painter.current.paint(at, c0, c1)
    place.current()
    // Only the header is React's, and only when it has other columns to show
    setCols((was) => (was[0] === c0 && was[1] === c1 ? was : [c0, c1]))
  }

  useLayoutEffect(() => {
    const el = box.current
    if (!el || !body.current) return
    painter.current = new GridPainter(body.current)
    let frame = 0
    let idle: ReturnType<typeof setTimeout> | undefined
    const settle = () => {
      // The scrollbar shows the place in the list, with nothing on screen moving
      const to = at.go(at.top)
      if (Math.abs(el.scrollTop - to) > 1) {
        el.scrollTop = to
      }
      // Once more at rest, which draws the rows a fast scroll left out
      at.scroll = el.scrollTop
      paint.current()
      painter.current?.settle()
    }
    // The scrollbar sends no wheel or touch events. A flick keeps scrolling for a while after its last
    let handUntil = 0
    const onWheel = () => {
      handUntil = performance.now() + 400
    }
    const onTouch = () => {
      handUntil = performance.now() + 3000
    }
    const onScroll = () => {
      clearTimeout(idle)
      idle = setTimeout(settle, 150)
      frame ||= requestAnimationFrame(() => {
        frame = 0
        if (el.scrollTop !== at.scroll) at.moved(el.scrollTop, performance.now() < handUntil)
        paint.current()
      })
    }
    const ro = new ResizeObserver(() => {
      at.view = Math.max(0, el.clientHeight - ROW)
      paint.current()
    })
    ro.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchmove', onTouch, { passive: true })
    const rows = body.current
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchmove', onTouch)
      cancelAnimationFrame(frame)
      clearTimeout(idle)
      painter.current = null
      rows.replaceChildren()
    }
  }, [at])

  // Another order starts at its top. The same rows, only counted or edited, stay where they are
  const shown = useRef<unknown>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !painter.current) return
    at.total = count * ROW
    at.view = Math.max(0, el.clientHeight - ROW)
    painter.current.setModel(model)
    const top = shown.current === order ? at.top : 0
    shown.current = order
    el.scrollTop = at.go(top)
    at.scroll = el.scrollTop
    paint.current()
    painter.current.settle()
  }, [model, at, count, order])
  // The selection and the editor are drawn by hand too
  useLayoutEffect(() => place.current(), [sel, editing, layout])

  const goTo = (top: number) => {
    const el = box.current
    if (!el) return
    el.scrollTop = at.go(top)
    at.scroll = el.scrollTop
    paint.current()
  }
  /** Scroll just enough to show a cell */
  const reveal = (r: number, c: number) => {
    const el = box.current
    if (!el) return
    if (r * ROW < at.top) goTo(r * ROW)
    else if ((r + 1) * ROW > at.top + at.view) goTo((r + 1) * ROW - at.view)
    const left = layout.offsets[c]!
    const right = left + layout.widths[c]!
    const room = el.clientWidth - layout.gutter
    if (left < el.scrollLeft) el.scrollLeft = left
    else if (right > el.scrollLeft + room) el.scrollLeft = right - room
  }
  /** Select a cell, or stretch the last range to it, or add a range there */
  const select = (r: number, c: number, how: 'new' | 'extend' | 'add' = 'new') => {
    if (!count || !ncols) return
    const row = clamp(r, 0, count - 1)
    const col = clamp(c, 0, ncols - 1)
    setSel((s) => (how === 'new' ? [cellRange(row, col)] : extend(s, row, col, how === 'add')))
    reveal(row, col)
  }

  // -- Changing cells -------------------------------------------------------

  /** Write rows' new text: on screen now, to the worker's copy for sorting and filtering, and to the file */
  const write = (rows: [number, string][]) => {
    const g = withRows(now.current, rows)
    now.current = g
    setCur({ from: first, grid: g })
    const w = work.current
    if (w?.rows) void w.rows.then(() => w.reader.edit(rows, g.data)).catch(() => {})
    onChange?.(g.data)
  }
  /** A whole new grid (rows or columns added or taken out, or undone): the worker gets the new file when it next needs it */
  const replace = (g: Grid, widths: Record<number, number>, cv: ColView, toWorker: boolean) => {
    now.current = g
    setCur({ from: first, grid: g })
    keepWidths(widths)
    setSel([])
    const w = work.current
    if (w && toWorker) w.rows = w.rows ? w.reader.rows(g.data, first.sep, first.skip) : null
    onChange?.(g.data)
    onReady?.(g)
    // Rows moved, so a sort or filter is worked out again, by the same columns where they went
    setSort(cv.sort)
    setFilters(cv.filters)
    if (cv.sort.length || cv.filters.length || find.trim()) void show({ ...cv, find })
    else setOrder(null)
  }
  const change = (changes: CellChange[]) => {
    if (reshaping.current) return
    const e = rowEdit(now.current, changes)
    if (!e) return
    history.current.add({ kind: 'rows', ...e })
    write(e.after)
  }
  const step = (back: boolean) => {
    if (reshaping.current) return
    const s: Step | null = back ? history.current.undo() : history.current.redo()
    if (!s) return
    const i = back ? 0 : 1
    if (s.kind === 'rows') write(back ? s.before : s.after)
    else replace(back ? s.before : s.after, s.widths[i], s.views[i], true)
  }
  /** Add or take out rows or columns. In the worker when it has the file, so a million rows don't hold the page */
  const reshaping = useRef(false)
  const reshape = async (op: CsvShape) => {
    if (!now.current.done || reshaping.current) return
    finish(true)
    // One at a time, and no edits meanwhile: the worker's file and the page's stay the same
    reshaping.current = true
    const before = now.current
    try {
      const w = work.current?.rows ? await worker() : null
      const res = w ? await w.reader.reshape(op) : reshapeCsv(before, op)
      if (now.current !== before) return
      const after = reshaped(before, op, w ? res : { data: res.data.slice(), starts: res.starts.slice() })
      const widths = shiftWidths(custom, op)
      const cv = shiftView({ sort, filters }, op)
      history.current.add({ kind: 'grid', before, after, widths: [custom, widths], views: [{ sort, filters }, cv] })
      replace(after, widths, cv, false)
    } catch {
      notify('That change couldn’t be made', 'error')
      const w = work.current
      if (w?.rows) w.rows = w.reader.rows(now.current.data, first.sep, first.skip)
    } finally {
      reshaping.current = false
    }
  }
  const rangeRows = (s: Range) => {
    const x = rangeCells(now.current, s, rowOf)
    if (x.cut) notify(`Only the first ${MAX_RANGE.toLocaleString()} rows were used`, 'warning')
    return x
  }
  const clear = (s: Selection) => {
    const changes: CellChange[] = []
    for (const r of s) {
      const { out, left, right } = rangeRows(r)
      for (const { row } of out) for (let c = left; c <= right; c++) changes.push({ row, col: c, value: '' })
    }
    change(changes)
  }
  /** Tick or untick the checkbox columns in a range: all ticked if any isn't yet */
  const toggle = (s: Range) => {
    const { out, left } = rangeRows(s)
    const boxes = out.flatMap(({ row, cells }) => cells.map((v, k) => ({ row, col: left + k, v })).filter((x) => grid.bools[x.col]))
    if (!boxes.length) return false
    const on = boxes.some((x) => !TRUE.test(x.v))
    change(boxes.map((x) => ({ row: x.row, col: x.col, value: boolWord(grid.bools[x.col]!, on) })))
    return true
  }
  const startEdit = (r: number, c: number, typed?: string) => {
    // Edits wait for every row to be found, which takes a moment in a big file
    if (!now.current.done || reshaping.current || r >= count) return
    if (typed === undefined && r >= 0 && grid.bools[c]) {
      toggle(cellRange(r, c))
      return
    }
    const value = typed ?? (r < 0 ? (grid.head[c] ?? '') : (gridRow(now.current, rowOf(r), c, c + 1)?.[0] ?? ''))
    setEditing({ r, c, value, typed: typed !== undefined })
  }
  const openEdit = useRef(editing)
  openEdit.current = editing
  const finish = (keep: boolean, move?: [number, number]) => {
    const e = openEdit.current
    if (!e) return
    openEdit.current = null
    setEditing(null)
    if (keep) change([{ row: e.r < 0 ? -1 : rowOf(e.r), col: e.c, value: editor.current?.value ?? e.value }])
    box.current?.focus({ preventScroll: true })
    if (move && e.r >= 0) select(e.r + move[0], e.c + move[1])
  }
  useLayoutEffect(() => {
    const input = editor.current
    if (!editing || !input) return
    input.focus({ preventScroll: true })
    if (editing.typed) input.setSelectionRange(input.value.length, input.value.length)
    else input.select()
    // `editing` changes only when the editor opens: what's typed stays in the input
  }, [editing])

  // -- Copy and paste -------------------------------------------------------

  const selectedCells = (headings: boolean) => selectionCells(now.current, sel, ncols, rowOf, headings, (g, r) => rangeRows(r))
  const copyText = (cut: boolean): string | null => {
    if (!active || editing) return null
    const text = toTsv(selectedCells(false))
    if (cut && now.current.done) clear(sel)
    return text
  }
  /** Pasted text into the cells from the selection's top left. One value fills every selected cell */
  const pasteText = (text: string) => {
    if (!active || editing || !now.current.done) return
    const { changes, range } = pasteChanges(text, active, count, ncols, rowOf)
    change(changes)
    setSel([range])
  }
  useGridClipboard(box, copyText, pasteText)

  // -- Pointer and keyboard -------------------------------------------------

  /** The cell under the pointer: col -1 for the row numbers, row -1 for the headings. Null past the last row or column */
  const cellAt = (e: { clientX: number; clientY: number }) => {
    const el = box.current!
    const rect = el.getBoundingClientRect()
    const y = e.clientY - rect.top
    const x = e.clientX - rect.left
    const cx = el.scrollLeft + x - layout.gutter
    const c = x < layout.gutter ? -1 : cx >= layout.total ? null : before(layout.offsets, cx)
    if (c === null) return null
    if (y < ROW) return { r: -1, c }
    const r = Math.floor((el.scrollTop + y - ROW - (at.scroll - at.top)) / ROW)
    return r < 0 || r >= count ? null : { r, c }
  }
  const dragging = useRef<'cells' | 'rows' | 'cols' | null>(null)
  const pointerKind = useRef('mouse')
  /** A press picks a cell, a row (its number) or a column (its heading). Shift stretches the last range, Cmd or Ctrl adds one */
  const press = (e: { clientX: number; clientY: number; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; target: EventTarget }) => {
    const hit = cellAt(e)
    if (!hit || (hit.r < 0 && hit.c < 0)) return null
    const add = e.metaKey || e.ctrlKey
    if (hit.c < 0) {
      setSel((s) => (e.shiftKey && s.length ? extendWhole(s, 'rows', hit.r, count, ncols) : wholeRows(s, hit.r, hit.r, ncols, add)))
      return 'rows' as const
    }
    if (hit.r < 0) {
      setSel((s) => (e.shiftKey && s.length ? extendWhole(s, 'cols', hit.c, count, ncols) : wholeCols(s, hit.c, hit.c, count, add)))
      return 'cols' as const
    }
    if ((e.target as Element).closest?.('.h-checkbox') && now.current.done && !add && !e.shiftKey) {
      select(hit.r, hit.c)
      toggle(cellRange(hit.r, hit.c))
      return null
    }
    select(hit.r, hit.c, e.shiftKey ? 'extend' : add ? 'add' : 'new')
    return 'cells' as const
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    pointerKind.current = e.pointerType
    if (e.button !== 0 || e.pointerType !== 'mouse' || (e.target as Element).closest('.h-csv-edit, .h-csv-resize, .h-csv-sort')) return
    const kind = press(e)
    if (kind) {
      dragging.current = kind
      e.currentTarget.setPointerCapture(e.pointerId)
      // No text selection while cells are dragged, and the heading's button doesn't take focus: the grid keeps it
      e.preventDefault()
      box.current?.focus({ preventScroll: true })
    }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const kind = dragging.current
    if (!kind) return
    const hit = cellAt(e)
    if (!hit) return
    if (kind === 'rows' && hit.r >= 0) setSel((s) => extend(s, hit.r, ncols - 1, false))
    else if (kind === 'cols' && hit.c >= 0) setSel((s) => extend(s, count - 1, hit.c, false))
    else if (kind === 'cells' && hit.r >= 0 && hit.c >= 0) select(hit.r, hit.c, 'extend')
  }
  const onPointerUp = () => {
    dragging.current = null
  }
  // A finger selects on a tap, not when it starts a scroll. A tap on the selected cell edits it
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (pointerKind.current === 'mouse' || (e.target as Element).closest('.h-csv-edit, .h-csv-sort')) return
    const hit = cellAt(e)
    const one = active && sel.length === 1 && active.r === active.r2 && active.c === active.c2 ? active : null
    if (hit && one && hit.r === one.r && hit.c === one.c && !(e.target as Element).closest('.h-checkbox')) startEdit(hit.r, hit.c)
    else press(e)
  }
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('.h-csv-edit, .h-checkbox, .h-csv-resize, .h-csv-sort')) return
    const hit = cellAt(e)
    // A heading double-clicked is renamed
    if (hit && hit.c >= 0) startEdit(hit.r, hit.c)
  }
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    const hit = cellAt(e)
    if (!hit || (hit.r < 0 && hit.c < 0) || (e.target as Element).closest('.h-csv-edit')) return
    e.preventDefault()
    finish(true)
    // A click outside the selection selects what was clicked first
    const s = holds(sel, hit) ? sel : around(hit, count, ncols)
    if (s !== sel) setSel(s)
    setMenu({ x: e.clientX, y: e.clientY, items: menuFor(hit, s) })
  }

  /** The right-click menu for what was clicked, with the selection it acts on */
  const menuFor = (hit: { r: number; c: number }, s: Selection): MenuEntry[] => {
    const runs = rowRuns(s)
    const rows = rowCount(s)
    const cs = selectedCols(s)
    // Built only when asked for: a whole column is a million rows
    const fileRows = () => runs.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => rowOf(a + k)))
    const value = hit.r >= 0 && hit.c >= 0 ? (gridRow(now.current, rowOf(hit.r), hit.c, hit.c + 1)?.[0] ?? '') : ''
    const col = Math.max(0, hit.c)
    return gridMenu({
      row: hit.r,
      col: hit.c,
      rows,
      adds: Math.min(rows, 1000),
      cols: cs.length,
      allCols: cs.length >= ncols,
      editable: now.current.done && !!onChange,
      name: colName,
      value,
      sorted: sort.length > 0,
      copy: (headings) => void navigator.clipboard?.writeText(toTsv(selectedCells(headings))),
      cut: () => void navigator.clipboard?.writeText(copyText(true) ?? ''),
      paste: () => void navigator.clipboard?.readText().then(pasteText, () => notify('Press Cmd+V or Ctrl+V to paste here', 'warning')),
      clear: () => clear(s),
      // Rows go in above the selection's first row or below its last, where the file has them
      insertRows: (below) => void reshape({ kind: 'insertRows', at: below ? rowOf(runs.at(-1)![1]) + 1 : rowOf(runs[0]![0]), count: Math.max(1, Math.min(rows, 1000)) }),
      deleteRows: () => void reshape({ kind: 'deleteRows', rows: fileRows() }),
      insertColumn: (right) => void reshape({ kind: 'insertColumn', at: right ? Math.max(...cs) + 1 : Math.min(...cs), name: `Column ${ncols + 1}` }),
      deleteColumns: () => void reshape({ kind: 'deleteColumns', cols: cs }),
      rename: () => startEdit(-1, col),
      sortBy: (desc, add) => view({ sort: [...(add ? sort.filter((x) => x.col !== col) : []), { col, desc }] }),
      clearSort: () => view({ sort: [] }),
      filterBy: () => view({ filters: [...filters.filter((f) => f.col !== col), { col, value }] }),
    })
  }

  /** The keyboard: arrows move the selection (Shift stretches it), Enter edits, typing replaces, Delete clears, Space ticks */
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || (e.target as Element).closest('.h-csv-head')) return
    const mod = e.metaKey || e.ctrlKey
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (mod && (key === 'z' || key === 'y')) {
      step(key === 'z' && !e.shiftKey)
      e.preventDefault()
      return
    }
    if (mod && key === 'a') {
      if (count) setSel(wholeRows([], 0, count - 1, ncols, false))
      e.preventDefault()
      return
    }
    if (!active) {
      // Nothing selected yet: the first key picks the top left cell in view
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(key)) {
        const page = Math.max(ROW, at.view - ROW)
        const to = { PageDown: at.top + page, PageUp: at.top - page, Home: 0, End: count * ROW }[key]
        if (to === undefined) return
        goTo(to)
      } else select(Math.ceil(at.top / ROW), cols[0] + (cols[0] ? OVER_COLS : 0))
      e.preventDefault()
      return
    }
    const page = Math.max(1, Math.floor(at.view / ROW) - 1)
    const moves: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [page, 0], PageUp: [-page, 0] }
    const move = moves[key]
    const how = e.shiftKey ? 'extend' : 'new'
    if (move) {
      // Cmd or Ctrl goes to the edge
      const far = mod && !key.startsWith('Page')
      const r = far && move[0] ? (move[0] > 0 ? count - 1 : 0) : active.r2 + move[0]
      const c = far && move[1] ? (move[1] > 0 ? ncols - 1 : 0) : active.c2 + move[1]
      select(r, c, how)
    } else if (key === 'Home' || key === 'End') select(mod ? (key === 'Home' ? 0 : count - 1) : active.r2, key === 'Home' ? 0 : ncols - 1, how)
    else if (key === 'Tab') {
      // At the last column Tab leaves the grid, as it does any other control
      const c = active.c2 + (e.shiftKey ? -1 : 1)
      if (c < 0 || c >= ncols) return
      select(active.r2, c)
    } else if (key === 'Enter' || key === 'F2') startEdit(active.r2, active.c2)
    else if (key === 'Escape') setSel([])
    else if (key === 'Delete' || key === 'Backspace') {
      if (now.current.done) clear(sel)
    } else if (key === ' ' && !mod) {
      if (!now.current.done || !toggle(active)) return
    } else if (key === 'ContextMenu' || (key === 'F10' && e.shiftKey)) {
      const r = cellRect(active.r2, active.c2)
      const g = box.current!.getBoundingClientRect()
      setMenu({ x: g.left + r.left - box.current!.scrollLeft + 8, y: g.top + r.top - box.current!.scrollTop + ROW, items: menuFor({ r: active.r2, c: active.c2 }, sel) })
    } else if (e.key.length === 1 && !mod && !e.altKey) startEdit(active.r2, active.c2, e.key)
    else return
    e.preventDefault()
  }

  // -- Column widths --------------------------------------------------------

  const keepWidths = (next: Record<number, number>) => {
    setCustom(next)
    settings.set(widthsKey, next)
  }
  /** Double-clicking the edge fits the column to its longest text, from the sample and the rows on screen */
  const fit = (c: number) => {
    let chars = Math.max(grid.widths[c] ?? 0, (grid.head[c] ?? '').length)
    const from = Math.floor(at.top / ROW)
    for (let i = from; i < Math.min(count, from + Math.ceil(at.view / ROW) + 1); i++) chars = Math.max(chars, gridRow(grid, rowOf(i), c, c + 1, CELL_CHARS)?.[0]?.length ?? 0)
    keepWidths({ ...custom, [c]: colWidth(chars, 800) })
  }

  const sortBy = (col: number, add: boolean) => view({ sort: nextSort(sort, col, add) })

  if (failed)
    return (
      <div className="h-notfound" role="alert">
        <p>This file couldn’t be read as a table.</p>
      </div>
    )

  const [c0, c1] = cols
  const rowWidth = layout.gutter + layout.total
  const colName = (c: number) => grid.head[c]?.trim() || `Column ${c + 1}`
  const picked = new Set(allWhole(sel, 'cols') ? selectedCols(sel) : [])
  const narrowed = find.trim() || filters.length
  // What a screen reader hears as the selection moves
  const said =
    active && !editing ? `${colName(active.c2)}, row ${(rowOf(active.r2) + 1).toLocaleString()}: ${gridRow(grid, rowOf(active.r2), active.c2, active.c2 + 1, CELL_CHARS)?.[0] || 'empty'}` : ''
  return (
    <>
      <CsvBar
        find={find}
        filters={filters.map((f) => ({ key: f.col, name: colName(f.col), value: f.value, f }))}
        count={narrowed && order ? (order.length ? `${order.length.toLocaleString()} of ${rowsText(total)}` : 'No rows match') : ''}
        said={said}
        onFind={(v) => view({ find: v })}
        onRemove={(f) => view({ filters: filters.filter((x) => x !== f) })}
      />
      <div
        className="h-csv"
        ref={box}
        onKeyDown={keys}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
        tabIndex={0}
        role="grid"
        aria-readonly={!onChange}
        aria-multiselectable="true"
        aria-busy={busy || !grid.done}
        aria-label={name}
        aria-rowcount={grid.done ? count + 1 : -1}
        aria-colcount={ncols + 1}
      >
        <div className="h-csv-head" role="row" aria-rowindex={1} style={{ width: rowWidth }}>
          <div className="h-csv-num" role="columnheader" aria-colindex={1} style={{ width: layout.gutter }}>
            <span className="sr-only">Row</span>
          </div>
          {Array.from({ length: Math.max(0, c1 - c0) }, (_, k) => {
            const c = c0 + k
            const i = sort.findIndex((s) => s.col === c)
            return (
              <CsvHeadCell
                key={c}
                c={c}
                name={colName(c)}
                kind={{ num: !!grid.numeric[c], bool: !!grid.bools[c] }}
                sort={i < 0 ? null : { at: i, desc: sort[i]!.desc, of: sort.length }}
                picked={picked.has(c)}
                width={layout.widths[c]!}
                left={layout.gutter + layout.offsets[c]!}
                onPick={(add) => setSel(wholeCols(sel, c, c, count, add))}
                onSort={(add) => sortBy(c, add)}
                onWidth={(w, done) => (done ? keepWidths({ ...custom, [c]: w }) : setCustom((was) => (was[c] === w ? was : { ...was, [c]: w })))}
                onFit={() => fit(c)}
              />
            )
          })}
        </div>
        <div className="h-csv-body" role="rowgroup" ref={body} style={{ height: Math.min(count * ROW, BOX), width: rowWidth }} />
        <div className="h-csv-sels" ref={selLayer} aria-hidden="true" />
        <div className="h-csv-focus" ref={focusBox} hidden aria-hidden="true" />
        {editing && (
          <input
            ref={editor}
            className="h-csv-edit"
            data-head={editing.r < 0 || undefined}
            aria-label={editing.r < 0 ? `Rename ${colName(editing.c)}` : `${colName(editing.c)}, row ${(rowOf(editing.r) + 1).toLocaleString()}`}
            defaultValue={editing.value}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') finish(true, [e.shiftKey ? -1 : 1, 0])
              else if (e.key === 'Tab') finish(true, [0, e.shiftKey ? -1 : 1])
              else if (e.key === 'Escape') finish(false)
              else return
              e.preventDefault()
            }}
            onBlur={() => finish(true)}
          />
        )}
      </div>
      {menu && <Menu anchor={{ x: menu.x, y: menu.y }} items={menu.items} label={`${name} actions`} onClose={() => setMenu(null)} />}
    </>
  )
}
