import type { Node } from 'prosemirror-model'
import type { Command } from 'prosemirror-state'
import type { Decoration, NodeView } from 'prosemirror-view'
import { isInTable, selectedRect } from 'prosemirror-tables'
import { columnWidths } from './bridge.ts'

/**
 * Column widths. Each header cell can hold its column's share of the table's
 * width (`width`, a dash count in the Markdown: `| ---- | -------- |` is one
 * third and two thirds). Keeping it on the cell means moving, copying, sorting,
 * deleting and merging someone else's edit all carry it along with no
 * bookkeeping. A column without one (just added) gets the average.
 *
 * A table with widths is as wide as the page, and its columns split that
 * width by their shares. Without widths, columns size to their content as before.
 */

/** Dashes a column starts with when the first border is dragged: enough for fine steps */
const BASE = 20
/** No column narrower than a cell's own minimum */
export const MIN_PX = 96

/** The widths of a table's columns, or none when they're even */
export function tableWidths(table: Node): number[] | undefined {
  const head = table.firstChild
  if (!head) return undefined
  const set: (number | null)[] = []
  head.forEach((cell) => set.push(typeof cell.attrs.width === 'number' ? cell.attrs.width : null))
  return columnWidths(set, set.length)
}

/** Lays the table out by these widths (none: columns size to their content) */
export function layoutTable(el: HTMLTableElement, widths: readonly number[] | undefined): void {
  let group = el.querySelector(':scope > colgroup')
  if (!widths?.length) {
    group?.remove()
    el.classList.remove('h-table-fixed')
    el.style.removeProperty('min-width')
    return
  }
  if (!group) {
    group = document.createElement('colgroup')
    el.prepend(group)
  }
  const total = widths.reduce((a, b) => a + b, 0)
  group.replaceChildren(
    ...widths.map((w) => {
      const col = document.createElement('col')
      col.style.width = `${(w / total) * 100}%`
      return col
    }),
  )
  el.classList.add('h-table-fixed')
  el.style.minWidth = `${minTableWidth(widths)}px`
}

/** Wide enough that the narrowest column still gets a cell's minimum: narrow screens scroll sideways instead of squeezing it */
export function minTableWidth(widths: readonly number[]): number {
  const total = widths.reduce((a, b) => a + b, 0)
  return Math.ceil((MIN_PX * total) / Math.min(...widths))
}

/** How many columns the pins plugin pins on this table (see tablePins.ts) */
const pinsOf = (decos: readonly Decoration[]) => {
  for (const d of decos) if (typeof (d.spec as { pins?: unknown }).pins === 'number') return (d.spec as { pins: number }).pins
  return 0
}

/** Pinned columns may take at most this share of the scroll box, so there's always room to see the rest */
const MAX_PINNED_SHARE = 0.6

/**
 * Where each pinned column sticks (`--h-pin-<column>` on the table: the
 * widths of the columns before it), or `data-pin-wide` on the box when the
 * pinned columns would cover most of it. Then only the first stays pinned
 */
function placePins(box: HTMLElement, table: HTMLTableElement, pins: number) {
  for (let i = 1; i < 64 && table.style.getPropertyValue(`--h-pin-${i}`); i++) table.style.removeProperty(`--h-pin-${i}`)
  box.removeAttribute('data-pin-wide')
  if (pins < 2) return
  const head = table.querySelector('tr')
  if (!head) return
  let left = 0
  const cells = [...head.children] as HTMLElement[]
  for (let i = 0; i < pins && i < cells.length; i++) {
    if (i) table.style.setProperty(`--h-pin-${i}`, `${left}px`)
    left += cells[i]!.offsetWidth
  }
  if (left > box.clientWidth * MAX_PINNED_SHARE) box.setAttribute('data-pin-wide', '')
}

/**
 * The table in its scroll box, with a colgroup kept in step with its widths.
 * The box is marked `h-table-scrolled` while scrolled sideways, which shows
 * the line beside the pinned columns
 */
export function tableView(node: Node, decos: readonly Decoration[] = []): NodeView {
  const dom = document.createElement('div')
  dom.className = 'h-table-wrap'
  const table = document.createElement('table')
  table.className = 'h-table'
  const body = document.createElement('tbody')
  table.append(body)
  dom.append(table)
  layoutTable(table, tableWidths(node))
  let current = node
  let pins = pinsOf(decos)
  /** Whether offsets are set, so unpinning clears them */
  let placed = false
  const measure = () => {
    placePins(dom, table, pins)
    placed = pins > 1
  }
  // Measured once the table is in the page, and again whenever it changes size
  const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
  sized?.observe(table)
  sized?.observe(dom)
  const onScroll = () => dom.classList.toggle('h-table-scrolled', dom.scrollLeft > 0)
  dom.addEventListener('scroll', onScroll, { passive: true })
  return {
    dom,
    contentDOM: body,
    update(next, nextDecos) {
      if (next.type !== current.type) return false
      current = next
      layoutTable(table, tableWidths(next))
      pins = pinsOf(nextDecos)
      // A cell's text can change its column's width without the table changing size
      if (pins > 1 || placed) measure()
      return true
    },
    destroy() {
      sized?.disconnect()
      dom.removeEventListener('scroll', onScroll)
    },
    // The colgroup, the pin offsets and the scrolled mark are ours, not the document's
    ignoreMutation: (m) => m.type !== 'selection' && (m.target === table || m.target.nodeName === 'COLGROUP' || m.target.nodeName === 'COL' || (m.type === 'attributes' && m.target === dom)),
  }
}

/**
 * Set the widths of a table's columns, by the header cells. `widths` null
 * shares the width evenly again. Returns the transaction's steps on `tr`
 */
function setWidths(state: Parameters<Command>[0], tablePos: number, widths: (number | null)[] | null) {
  const table = state.doc.nodeAt(tablePos)
  const head = table?.firstChild
  if (!table || !head) return null
  const tr = state.tr
  let pos = tablePos + 2
  head.forEach((cell, _o, i) => {
    const w = widths ? (widths[i] ?? null) : null
    if (cell.attrs.width !== w) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, width: w })
    pos += cell.nodeSize
  })
  return tr.docChanged ? tr : null
}

/**
 * Trade width between column `col` and its right neighbor so that `col` takes
 * `share` (0 to 1) of the two together. `from` is where the widths start (the
 * columns as they look now, for a table without widths). Only those two columns
 * change, unless the table had no widths yet
 */
export function resizeColumns(tablePos: number, col: number, share: number, from: readonly number[]): Command {
  return (state, dispatch) => {
    const table = state.doc.nodeAt(tablePos)
    if (table?.type.spec.tableRole !== 'table') return false
    const columns = table.firstChild?.childCount ?? 0
    if (col < 0 || col + 1 >= columns || from.length !== columns) return false
    const widths = tableWidths(table) ?? from
    const pair = widths[col]! + widths[col + 1]!
    const left = Math.max(3, Math.min(pair - 3, Math.round(pair * share)))
    const next = widths.slice()
    next[col] = left
    next[col + 1] = pair - left
    const tr = setWidths(state, tablePos, next.every((w) => w === next[0]) ? null : next)
    if (!tr) return false
    dispatch?.(tr)
    return true
  }
}

/** Widths for a table that has none yet, from how wide its columns look: BASE dashes for an average column */
export function widthsFromPx(px: readonly number[]): number[] {
  const mean = px.reduce((a, b) => a + b, 0) / px.length || 1
  return px.map((w) => Math.max(3, Math.round((w / mean) * BASE)))
}

/** Make the caret's column wider (1) or narrower (-1), against its right neighbor (the left one, for the last column) */
export const nudgeColumn =
  (dir: 1 | -1): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const rect = selectedRect(state)
    const columns = rect.map.width
    if (columns < 2) return false
    const tablePos = rect.tableStart - 1
    const widths = tableWidths(rect.table) ?? Array.from({ length: columns }, () => BASE)
    const col = rect.left
    const other = col + 1 < columns ? col + 1 : col - 1
    const step = Math.max(1, Math.round(widths[col]! / 4))
    const grow = dir === 1 ? Math.min(step, widths[other]! - 3) : -Math.min(step, widths[col]! - 3)
    if (grow === 0) return false
    const next = widths.slice()
    next[col] = widths[col]! + grow
    next[other] = widths[other]! - grow
    const tr = setWidths(state, tablePos, next.every((w) => w === next[0]) ? null : next)
    if (!tr) return false
    dispatch?.(tr)
    return true
  }

/** Share the width evenly again */
export const resetColumnWidths: Command = (state, dispatch) => {
  if (!isInTable(state)) return false
  const rect = selectedRect(state)
  if (!tableWidths(rect.table)) return false
  const tr = setWidths(state, rect.tableStart - 1, null)
  if (!tr) return false
  dispatch?.(tr)
  return true
}
