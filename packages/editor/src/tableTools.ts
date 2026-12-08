import { type Command, Plugin, PluginKey, TextSelection, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, isInTable, selectedRect, TableMap } from 'prosemirror-tables'
import { Fragment, type Node } from 'prosemirror-model'
import { iconButton, menuItem, menuSeparator } from '@hatch/ui-dom'
import { lockScroll } from './scrollLock.ts'
import { visibleBounds } from './bounds.ts'
import { pinColumns, pinnedColumns } from './tablePins.ts'
import { addTotalRow, cellNumber, hasTotalRow } from './tableTotals.ts'
import { MIN_PX, layoutTable, nudgeColumn, resetColumnWidths, resizeColumns, tableWidths, widthsFromPx } from './tableWidths.ts'

/**
 * Table controls, shown for the cell under the pointer (or the caret's cell):
 *
 * - a grip above its column and one left of its row, each opening a short menu
 *   (insert, align, move, delete)
 * - a + along the right edge for a new column and along the bottom for a new row
 * - a bar on the border between two columns, dragged to trade width between
 *   them (double-click shares the width evenly again). The column menu has the
 *   same as Wider and Narrower, for the keyboard and for touch
 * - Pin column in the column menu keeps it, and every column before it, in view
 *   while the table scrolls sideways (see tablePins.ts)
 *
 * They live in an overlay beside the editor, never inside the document, so they
 * can't end up in the Markdown. Everything they do is a normal, undoable edit,
 * except pinning, which only changes how the table is shown.
 *
 * From the keyboard, Mod-Alt-T in a table opens one menu with everything for
 * the caret's column and row. Arrow keys move through it, Enter runs an item
 * and Escape goes back to the cell.
 */

const tableToolsKey = new PluginKey('h-table-tools')

type Align = 'left' | 'center' | 'right' | null

/**
 * Put the caret in the cell at (row, col) of the table at `tablePos`, then run
 * a command. Does nothing when there is no table there any more.
 */
function inCell(view: EditorView, tablePos: number, row: number, col: number, cmd: Command): boolean {
  let ok = false
  try {
    const table = tablePos >= 0 && tablePos < view.state.doc.content.size ? view.state.doc.nodeAt(tablePos) : null
    if (table?.type.spec.tableRole !== 'table') return false
    const map = TableMap.get(table)
    const r = Math.max(0, Math.min(row, map.height - 1))
    const c = Math.max(0, Math.min(col, map.width - 1))
    const cellPos = tablePos + 1 + map.map[r * map.width + c]!
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPos + 2)))
    ok = cmd(view.state, view.dispatch)
  } catch {
    // The table changed under us (someone else's edit): leave the note as it is
    ok = false
  }
  view.focus()
  return ok
}

const alignColumn =
  (align: Align): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const rect = selectedRect(state)
    if (dispatch) {
      const tr = state.tr
      for (let row = 0; row < rect.map.height; row++) {
        const pos = rect.tableStart + rect.map.map[row * rect.map.width + rect.left]!
        const cell = tr.doc.nodeAt(pos)
        if (cell) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align })
      }
      dispatch(tr)
    }
    return true
  }

/** Swap the caret's column with its neighbor (or row, for `rows`) */
export const moveInTable =
  (dir: -1 | 1, rows: boolean): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const rect = selectedRect(state)
    const { map, table, tableStart } = rect
    const at = rows ? rect.top : rect.left
    const to = at + dir
    // The header row stays first: Markdown tables always have one
    if (to < (rows ? 1 : 0) || to >= (rows ? map.height : map.width) || (rows && at === 0)) return false
    if (dispatch) {
      const grid: Node[][] = []
      table.forEach((r) => {
        const cells: Node[] = []
        r.forEach((c) => cells.push(c))
        grid.push(cells)
      })
      if (rows) [grid[at], grid[to]] = [grid[to]!, grid[at]!]
      else for (const r of grid) [r[at], r[to]] = [r[to]!, r[at]!]
      const rowsOut = grid.map((cells, i) => table.child(i).copy(Fragment.from(cells)))
      const next = table.copy(Fragment.from(rowsOut))
      const tr = state.tr.replaceWith(tableStart - 1, tableStart - 1 + table.nodeSize, next)
      // Keep the caret in the cell that moved
      const nmap = TableMap.get(next)
      const r = rows ? to : rect.top
      const c = rows ? rect.left : to
      tr.setSelection(TextSelection.create(tr.doc, tableStart + nmap.map[r * nmap.width + c]! + 2))
      dispatch(tr)
    }
    return true
  }

/** The table around the caret as a grid of cells, with what's needed to put it back */
function tableGrid(state: EditorState) {
  const rect = selectedRect(state)
  const grid: Node[][] = []
  rect.table.forEach((r) => {
    const cells: Node[] = []
    r.forEach((c) => cells.push(c))
    grid.push(cells)
  })
  return { rect, grid }
}

/** Swap in a rebuilt table and put the caret in the cell at (row, col) */
function replaceTable(state: EditorState, rect: ReturnType<typeof selectedRect>, grid: Node[][], row: number, col: number) {
  const { table, tableStart } = rect
  const rowsOut = grid.map((cells, i) => table.child(Math.min(i, table.childCount - 1)).copy(Fragment.from(cells)))
  const next = table.copy(Fragment.from(rowsOut))
  const tr = state.tr.replaceWith(tableStart - 1, tableStart - 1 + table.nodeSize, next)
  const nmap = TableMap.get(next)
  tr.setSelection(TextSelection.create(tr.doc, tableStart + nmap.map[row * nmap.width + col]! + 2))
  return tr
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Sort the rows under the header by the caret's column, A to Z (1) or Z to A (-1).
 * Numbers sort as numbers, empty cells go last, and equal rows keep their order
 */
export const sortColumn =
  (dir: 1 | -1): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const { rect, grid } = tableGrid(state)
    if (grid.length < 3) return false
    const col = rect.left
    const text = (r: Node[]) => r[col]?.textContent.trim() ?? ''
    // A Total row stays at the bottom
    const total = hasTotalRow(rect.table) ? grid.at(-1)! : null
    const body = grid.slice(1, total ? -1 : undefined).map((cells, i) => ({ cells, i }))
    if (body.length < 2) return false
    body.sort((a, b) => {
      const x = text(a.cells)
      const y = text(b.cells)
      if (!x || !y) return x ? -1 : y ? 1 : a.i - b.i
      // 1,000 and $250.50 sort by their value
      const nx = cellNumber(x)
      const ny = cellNumber(y)
      return dir * (nx && ny ? nx.value - ny.value : collator.compare(x, y)) || a.i - b.i
    })
    if (body.every((r, i) => r.i === i)) return false
    if (dispatch) {
      // The caret stays in the column, on the header
      dispatch(replaceTable(state, rect, [grid[0]!, ...body.map((r) => r.cells), ...(total ? [total] : [])], 0, col).scrollIntoView())
    }
    return true
  }

/** Copy the caret's row below itself (or its column to its right, for `rows` false). A copy of the header row is a body row */
export const duplicateInTable =
  (rows: boolean): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const { rect, grid } = tableGrid(state)
    if (dispatch) {
      const schema = state.schema
      // A copied header cell under the header is a plain cell
      const asCell = (c: Node) => (c.type === schema.nodes.table_header ? schema.nodes.table_cell!.create(c.attrs, c.content, c.marks) : c)
      if (rows) {
        const at = rect.top
        grid.splice(
          at + 1,
          0,
          grid[at]!.map((c) => asCell(c)),
        )
        dispatch(replaceTable(state, rect, grid, at + 1, rect.left).scrollIntoView())
      } else {
        const at = rect.left
        for (const r of grid) r.splice(at + 1, 0, r[at]!)
        dispatch(replaceTable(state, rect, grid, rect.top, at + 1).scrollIntoView())
      }
    }
    return true
  }

interface Spot {
  tablePos: number
  row: number
  col: number
  cell: HTMLElement
  wrap: HTMLElement
}

function spotFromDom(view: EditorView, el: Element | null): Spot | null {
  const cell = el?.closest?.<HTMLElement>('td, th')
  if (!cell || !cell.isConnected || !view.dom.contains(cell)) return null
  const wrap = cell.closest<HTMLElement>('.h-table-wrap')
  const tr = cell.parentElement
  if (!wrap || !tr?.parentElement) return null
  const row = [...tr.parentElement.children].indexOf(tr)
  const col = [...tr.children].indexOf(cell)
  try {
    const $pos = view.state.doc.resolve(view.posAtDOM(cell, 0))
    for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.spec.tableRole === 'table') return { tablePos: $pos.before(d), row, col, cell, wrap }
  } catch {
    // The cell is no longer part of the document
  }
  return null
}

function spotFromSelection(view: EditorView, state: EditorState): Spot | null {
  if (!isInTable(state)) return null
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) {
    const role = $from.node(d).type.spec.tableRole as string | undefined
    if (role === 'cell' || role === 'header_cell') {
      const dom = view.nodeDOM($from.before(d)) as HTMLElement | null
      return dom ? spotFromDom(view, dom) : null
    }
  }
  return null
}

const isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform)
let menuSeq = 0

export function tableToolsPlugin() {
  // Set by the view, so the shortcut can open the menu
  let openFromKeyboard: () => boolean = () => false
  return new Plugin({
    key: tableToolsKey,
    props: {
      handleKeyDown(view, e) {
        // Mod-Alt-T: the menu for the caret's column and row. `code`, since Option changes the letter on a Mac
        const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
        if (!mod || !e.altKey || e.shiftKey || e.code !== 'KeyT') return false
        if (!view.editable || !isInTable(view.state)) return false
        return openFromKeyboard()
      },
    },
    view(view) {
      const host = view.dom.parentElement!
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
      const layer = document.createElement('div')
      layer.className = 'h-table-tools'
      const menu = document.createElement('div')
      menu.className = 'h-menu h-tt-menu'
      menu.id = `h-tt-menu-${++menuSeq}`
      menu.setAttribute('role', 'menu')
      menu.hidden = true
      // The shared icon button, in its grip and bar shapes. The h-tt-* classes only place them
      const button = (cls: string, label: string, icon: 'grip' | 'plus', popup = false) => {
        const b = iconButton({ label, icon, iconSize: 12, variant: 'raised', className: cls, keepFocus: true, ...(popup ? { popup: 'menu' as const, attrs: { 'aria-controls': menu.id } } : {}) })
        // Out of the Tab order: Tab moves between cells. The shortcut and the command list reach all of this
        b.tabIndex = -1
        layer.append(b)
        return b
      }
      const colGrip = button('grip-wide slim h-tt-grip h-tt-col', 'Column options', 'grip', true)
      const rowGrip = button('grip slim h-tt-grip h-tt-row', 'Row options', 'grip', true)
      const addCol = button('bar h-tt-add h-tt-add-col', 'Add a column', 'plus')
      const addRow = button('bar h-tt-add h-tt-add-row', 'Add a row', 'plus')
      // The border between two columns, dragged to resize them. Pointer only: the menus do the same from the keyboard
      const resize = document.createElement('div')
      resize.className = 'h-tt-resize'
      resize.setAttribute('aria-hidden', 'true')
      resize.hidden = true
      layer.append(resize)
      // Tints the column or row a grip is about, while it's hovered or its menu is open
      const mark = document.createElement('div')
      mark.className = 'h-tt-mark'
      mark.hidden = true
      layer.prepend(mark)
      layer.append(menu)
      host.append(layer)

      type Kind = 'row' | 'col' | 'all'
      let hovered: Spot | null = null
      let shown: Spot | null = null
      let menuFor: Kind | null = null
      /** The grip under the pointer */
      let gripOver: 'row' | 'col' | null = null
      /** The column border under the pointer: the column to its left */
      let border: number | null = null
      let dragging = false
      /** What the open menu hangs from, so it can be put back beside it when the window changes */
      let menuAnchor: HTMLElement | null = null
      /** Lets the page scroll again. Set while a menu is open */
      let unlock: (() => void) | null = null

      const closeMenu = () => {
        // Focus must not be left on something hidden
        const had = menu.contains(document.activeElement)
        menu.hidden = true
        menuFor = null
        menuAnchor = null
        mark.hidden = !gripOver
        unlock?.()
        unlock = null
        colGrip.setAttribute('aria-expanded', 'false')
        rowGrip.setAttribute('aria-expanded', 'false')
        if (had) view.focus()
      }
      const place = () => {
        const s = menuFor ? shown : (hovered ?? spotFromSelection(view, view.state))
        shown = s
        layer.classList.toggle('on', !!s && view.editable)
        if (!s) return closeMenu()
        const tableEl = s.wrap.querySelector('table')
        const rowEl = s.cell.parentElement
        if (!tableEl || !rowEl) return
        const h = host.getBoundingClientRect()
        const w = s.wrap.getBoundingClientRect()
        const c = s.cell.getBoundingClientRect()
        const table = tableEl.getBoundingClientRect()
        const row = rowEl.getBoundingClientRect()
        const left = (x: number) => `${x - h.left}px`
        const top = (y: number) => `${y - h.top}px`
        // Grips sit on the table's edge, centered on the column and the row. They
        // are placed by their middle, so they grow from it
        // On the middle of the 1px border line: the table's own top edge, and its left edge where it shows in the scroll box
        colGrip.style.left = left(Math.max(w.left, Math.min(w.right, c.left + c.width / 2)))
        colGrip.style.top = top(table.top + 0.5)
        rowGrip.style.left = left(Math.max(w.left, table.left) + 0.5)
        rowGrip.style.top = top(row.top + row.height / 2)
        // Beside the table, but never past the edge of the box the note scrolls in: a table as wide as
        // the note would push it 2px out and let the whole note scroll sideways on a narrow screen
        addCol.style.left = left(Math.min(Math.min(w.right, table.right) + 4, scrollEdge(host) - addCol.offsetWidth))
        addCol.style.top = top(table.top)
        addCol.style.height = `${table.height}px`
        // Lined up with the table's own edges, where it shows inside its scroll box
        const tl = Math.max(w.left, table.left)
        addRow.style.left = left(tl)
        addRow.style.top = top(table.bottom + 4)
        addRow.style.width = `${Math.max(0, Math.min(w.right, table.right) - tl)}px`
        // The resize bar, on the border it's about, while that border shows in the scroll box
        const edge = border !== null ? rowEl.children[border]?.getBoundingClientRect().right : undefined
        resize.hidden = edge === undefined || edge < w.left || edge > w.right || !!menuFor
        if (edge !== undefined) {
          resize.style.left = left(edge)
          resize.style.top = top(table.top)
          resize.style.height = `${table.height}px`
        }
        const marking = menuFor === 'col' || menuFor === 'row' ? menuFor : gripOver
        mark.hidden = !marking
        // Round the corners the table rounds, so the tint stays inside it
        const r = 'var(--h-radius)'
        const firstCol = s.col === 0
        const lastCol = s.col === rowEl.children.length - 1
        const firstRow = s.row === 0
        const lastRow = s.row === (rowEl.parentElement?.children.length ?? 1) - 1
        const corners = (tl: boolean, tr: boolean, br: boolean, bl: boolean) => [tl, tr, br, bl].map((x) => (x ? r : '0')).join(' ')
        mark.style.borderRadius = marking === 'col' ? corners(firstCol, lastCol, lastCol, firstCol) : corners(firstRow, firstRow, lastRow, lastRow)
        if (marking === 'col') {
          const l = Math.max(w.left, c.left)
          mark.style.left = left(l)
          mark.style.top = top(table.top)
          mark.style.width = `${Math.max(0, Math.min(w.right, c.right) - l)}px`
          mark.style.height = `${table.height}px`
        } else if (marking === 'row') {
          // The table's own edges, where it shows inside its scroll box (which is 1px wider)
          const l = Math.max(w.left, table.left)
          mark.style.left = left(l)
          mark.style.top = top(row.top)
          mark.style.width = `${Math.max(0, Math.min(w.right, table.right) - l)}px`
          mark.style.height = `${row.height}px`
        }
      }

      const item = (label: string, run: () => void, danger = false) =>
        menuItem({
          label,
          danger,
          keepFocus: true,
          onSelect: () => {
            closeMenu()
            run()
          },
        })
      const sep = menuSeparator
      const items = () => [...menu.querySelectorAll<HTMLElement>('[role=menuitem]')]
      const openMenu = (kind: Kind, anchor: HTMLElement) => {
        const s = shown
        if (!s) return false
        // Where the cell is when the item is picked, not when the menu opened:
        // the note may have changed in between
        const run = (cmd: Command) => () => {
          const now = spotFromDom(view, s.cell) ?? (kind === 'all' ? spotFromSelection(view, view.state) : null)
          if (now) inCell(view, now.tablePos, now.row, now.col, cmd)
          else view.focus()
        }
        // The grips' menus are about one column or one row. The keyboard menu
        // holds both, so its items say which they mean
        const all = kind === 'all'
        const tableNode = view.state.doc.nodeAt(s.tablePos)
        const widthsSet = !!tableNode && !!tableWidths(tableNode)
        // Pinning: every column up to this one stays put while the table scrolls sideways.
        // The last column can't be pinned, since something has to scroll
        const pins = pinnedColumns(view.state, s.tablePos)
        const columns = tableNode?.firstChild?.childCount ?? 0
        const pinRun = (col: number) => {
          pinColumns(s.tablePos, col)(view.state, view.dispatch)
          view.focus()
        }
        const pinItem =
          s.col < pins ? [item('Unpin column', () => pinRun(s.col - 1))] : s.col < columns - 1 ? [item(s.col === pins ? 'Pin column' : 'Pin columns up to here', () => pinRun(s.col))] : []
        const col = [
          item('Insert column left', run(addColumnBefore)),
          item('Insert column right', run(addColumnAfter)),
          item(all ? 'Duplicate column' : 'Duplicate', run(duplicateInTable(false))),
          sep(),
          item(all ? 'Sort column A to Z' : 'Sort A to Z', run(sortColumn(1))),
          item(all ? 'Sort column Z to A' : 'Sort Z to A', run(sortColumn(-1))),
          sep(),
          item(all ? 'Align column left' : 'Align left', run(alignColumn('left'))),
          item(all ? 'Align column center' : 'Align center', run(alignColumn('center'))),
          item(all ? 'Align column right' : 'Align right', run(alignColumn('right'))),
          sep(),
          item(all ? 'Move column left' : 'Move left', run(moveInTable(-1, false))),
          item(all ? 'Move column right' : 'Move right', run(moveInTable(1, false))),
          sep(),
          item(all ? 'Make column wider' : 'Wider', run(nudgeColumn(1))),
          item(all ? 'Make column narrower' : 'Narrower', run(nudgeColumn(-1))),
          ...(widthsSet ? [item(all ? 'Even column widths' : 'Even widths', run(resetColumnWidths))] : []),
          ...(pinItem.length ? [sep(), ...pinItem] : []),
        ]
        // The header row stays where it is, and stays
        const body = s.row > 0
        const row = [
          ...(body ? [item('Insert row above', run(addRowBefore))] : []),
          item('Insert row below', run(addRowAfter)),
          ...(tableNode && tableNode.childCount >= 2 && !hasTotalRow(tableNode) ? [item('Add total row', run(addTotalRow))] : []),
          ...(body
            ? [
                sep(),
                item(all ? 'Move row up' : 'Move up', run(moveInTable(-1, true))),
                item(all ? 'Move row down' : 'Move down', run(moveInTable(1, true))),
                item(all ? 'Duplicate row' : 'Duplicate', run(duplicateInTable(true))),
              ]
            : []),
        ]
        const delCol = item('Delete column', run(deleteColumn), true)
        const delRow = body ? [item('Delete row', run(deleteRow), true)] : []
        const delTable = item('Delete table', run(deleteTable), true)
        menu.replaceChildren(
          ...(kind === 'col'
            ? [...col, sep(), delCol, delTable]
            : kind === 'row'
              ? [...row, ...(delRow.length ? [sep(), ...delRow] : [])]
              : [...col, sep(), ...row, sep(), delCol, ...delRow, delTable]),
        )
        // A new menu starts at its top, even when it replaces one that was scrolled
        menu.scrollTop = 0
        menu.setAttribute('aria-label', kind === 'col' ? 'Column options' : kind === 'row' ? 'Row options' : 'Table options')
        menuFor = kind
        menu.hidden = false
        place()
        colGrip.setAttribute('aria-expanded', String(kind === 'col'))
        rowGrip.setAttribute('aria-expanded', String(kind === 'row'))
        menuAnchor = anchor
        placeMenu()
        // The page holds still while the menu is open, so the menu stays beside its grip
        unlock ??= lockScroll(menu)
        items()[0]?.focus()
        return true
      }
      /**
       * Fixed to the window, like the app's other menus, beside its anchor and
       * kept inside the note's visible area: below the anchor, above it when
       * there's more room there, and scrolling when it's taller than either
       */
      const placeMenu = () => {
        if (!menuAnchor || menu.hidden) return
        if (!menuAnchor.isConnected) return closeMenu()
        const a = menuAnchor.getBoundingClientRect()
        const b = visibleBounds(host)
        // Measuring at full height loses how far the menu was scrolled: keep it
        const scrolled = menu.scrollTop
        menu.style.position = 'fixed'
        menu.style.maxHeight = ''
        // Never wider than the note's visible area (a narrow window, 400% zoom)
        menu.style.maxWidth = `${Math.max(0, b.right - b.left)}px`
        const w = menu.offsetWidth
        const h = menu.offsetHeight
        menu.style.left = `${Math.max(b.left, Math.min(a.left, b.right - w))}px`
        const below = b.bottom - (a.bottom + 4)
        const above = a.top - 4 - b.top
        const up = h > below && above > below
        const room = Math.max(0, up ? above : below)
        menu.style.maxHeight = `${room}px`
        menu.style.top = `${up ? a.top - 4 - Math.min(h, room) : a.bottom + 4}px`
        menu.scrollTop = scrolled
      }
      openFromKeyboard = () => {
        const s = spotFromSelection(view, view.state)
        if (!s) return false
        if (menuFor) closeMenu()
        hovered = null
        shown = s
        place()
        return openMenu('all', s.cell)
      }
      for (const [grip, kind] of [
        [colGrip, 'col'],
        [rowGrip, 'row'],
      ] as const) {
        grip.addEventListener('mouseenter', () => {
          gripOver = kind
          place()
        })
        grip.addEventListener('mouseleave', () => {
          gripOver = null
          place()
        })
        // A slim grip grows when its menu opens: the menu moves with it
        grip.addEventListener('transitionend', placeMenu)
      }
      colGrip.addEventListener('click', () => (menuFor === 'col' ? closeMenu() : openMenu('col', colGrip)))
      rowGrip.addEventListener('click', () => (menuFor === 'row' ? closeMenu() : openMenu('row', rowGrip)))
      /** Add a column or a row at the end of the table the controls are on */
      const addAtEnd = (cmd: Command, end: 'col' | 'row') => {
        const s = shown && spotFromDom(view, shown.cell)
        if (!s) return
        inCell(view, s.tablePos, end === 'row' ? Infinity : s.row, end === 'col' ? Infinity : s.col, cmd)
      }
      addCol.addEventListener('click', () => addAtEnd(addColumnAfter, 'col'))

      // Dragging a border: the columns follow the pointer, and letting go saves it as one edit
      resize.addEventListener('pointerdown', (e) => {
        const s = shown && spotFromDom(view, shown.cell)
        const col = border
        const tableEl = s?.wrap.querySelector('table')
        const rowEl = s?.cell.parentElement
        const node = s && view.state.doc.nodeAt(s.tablePos)
        if (!s || col === null || !tableEl || !rowEl || !node || e.button !== 0) return
        e.preventDefault()
        const cells = [...rowEl.children].map((c) => c.getBoundingClientRect())
        const a = cells[col]
        const b = cells[col + 1]
        if (!a || !b) return
        const from = tableWidths(node) ?? widthsFromPx(cells.map((c) => c.width))
        const pairPx = b.right - a.left
        const min = Math.min(0.5, MIN_PX / pairPx)
        let share = a.width / pairPx
        dragging = true
        resize.classList.add('on')
        resize.setPointerCapture(e.pointerId)
        const move = (ev: PointerEvent) => {
          share = Math.max(min, Math.min(1 - min, (ev.clientX - a.left) / pairPx))
          const pair = from[col]! + from[col + 1]!
          const preview = from.slice()
          preview[col] = pair * share
          preview[col + 1] = pair * (1 - share)
          layoutTable(tableEl, preview)
          place()
        }
        const up = () => {
          resize.removeEventListener('pointermove', move)
          resize.removeEventListener('pointerup', up)
          resize.removeEventListener('pointercancel', up)
          dragging = false
          resize.classList.remove('on')
          const changed = resizeColumns(s.tablePos, col, share, from)(view.state, view.dispatch)
          // Nothing to save: back to how the note lays it out
          const now = view.state.doc.nodeAt(s.tablePos)
          if (!changed && now) layoutTable(tableEl, tableWidths(now))
          place()
          // Dragged before the note ever had focus: give it focus, so Ctrl+Z undoes the drag
          if (changed && document.activeElement === document.body) view.focus()
        }
        resize.addEventListener('pointermove', move)
        resize.addEventListener('pointerup', up)
        resize.addEventListener('pointercancel', up)
      })
      resize.addEventListener('dblclick', () => {
        const s = shown && spotFromDom(view, shown.cell)
        if (s) inCell(view, s.tablePos, 0, s.col, resetColumnWidths)
      })
      addRow.addEventListener('click', () => addAtEnd(addRowAfter, 'row'))

      // Arrow keys walk the menu, Escape and Tab go back to the cell. Enter and Space run an item
      menu.addEventListener('keydown', (e) => {
        const all = items()
        const at = all.indexOf(document.activeElement as HTMLElement)
        let to = -1
        if (e.key === 'ArrowDown') to = (at + 1) % all.length
        else if (e.key === 'ArrowUp') to = (at - 1 + all.length) % all.length
        else if (e.key === 'Home') to = 0
        else if (e.key === 'End') to = all.length - 1
        else if (e.key === 'Enter' || e.key === ' ') {
          // The item ran itself (the shared menu item does). Nothing else should hear the key
          e.stopPropagation()
          return
        } else if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          e.stopPropagation()
          closeMenu()
          view.focus()
          return
        } else return
        e.preventDefault()
        e.stopPropagation()
        all[to]?.focus()
      })

      /** Within the band around a table where its grips and add bars sit */
      const near = (wrap: HTMLElement, x: number, y: number) => {
        if (!wrap.isConnected) return false
        const r = wrap.getBoundingClientRect()
        const pad = 32
        return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad
      }
      // On the whole page, not just the editor: the add bar on the right sits past the editor's edge
      /** The column border within reach of the pointer, in the cell it's over */
      const borderAt = (s: Spot | null, x: number): number | null => {
        if (!s || !view.editable) return null
        const r = s.cell.getBoundingClientRect()
        const last = (s.cell.parentElement?.children.length ?? 1) - 1
        if (x - r.left <= 6 && s.col > 0) return s.col - 1
        if (r.right - x <= 6 && s.col < last) return s.col
        return null
      }
      const onMove = (e: MouseEvent) => {
        if (menuFor || dragging) return
        const t = e.target as Element
        if (layer.contains(t)) return
        if (!hovered && !host.contains(t)) return
        const s = spotFromDom(view, t)
        border = borderAt(s, e.clientX)
        // Leaving a table for the space around it keeps the controls, so the
        // pointer can cross the gap to a grip or an add bar
        if (s) hovered = s
        else if (hovered && !near(hovered.wrap, e.clientX, e.clientY)) hovered = null
        place()
      }
      const onLeave = () => {
        if (!menuFor && !dragging) {
          hovered = null
          border = null
          place()
        }
      }
      const onDown = (e: MouseEvent) => {
        if (!menu.hidden && !menu.contains(e.target as globalThis.Node) && !colGrip.contains(e.target as globalThis.Node) && !rowGrip.contains(e.target as globalThis.Node)) closeMenu()
      }
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !menu.hidden) {
          closeMenu()
          view.focus()
        }
      }
      const onScroll = (e: Event) => {
        // The menu scrolling inside itself is not the page moving. Placing it
        // again then would throw it back to its top on every scroll
        if (e.target instanceof globalThis.Node && menu.contains(e.target)) return
        if (shown) place()
        // Anything that still moves the page (a resize, a jump made by code) takes the menu with it
        placeMenu()
      }
      document.addEventListener('mousemove', onMove)
      document.documentElement.addEventListener('mouseleave', onLeave)
      document.addEventListener('mousedown', onDown, true)
      document.addEventListener('keydown', onKey)
      document.addEventListener('scroll', onScroll, true)
      addEventListener('resize', onScroll)
      return {
        update() {
          // The DOM under a spot may be gone after an edit: look it up again
          if (hovered && !hovered.cell.isConnected) hovered = null
          if (!menuFor) place()
          // A menu whose cell is gone has nothing left to act on
          else if (shown && !shown.cell.isConnected) closeMenu()
        },
        destroy() {
          openFromKeyboard = () => false
          unlock?.()
          layer.remove()
          document.removeEventListener('mousemove', onMove)
          document.documentElement.removeEventListener('mouseleave', onLeave)
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey)
          document.removeEventListener('scroll', onScroll, true)
          removeEventListener('resize', onScroll)
        },
      }
    },
  })
}

/** The right edge of the nearest box around `el` that clips what sticks out (the note's scroll box), or the window's */
function scrollEdge(el: HTMLElement): number {
  for (let e = el.parentElement; e; e = e.parentElement) {
    if (getComputedStyle(e).overflowX !== 'visible') return e.getBoundingClientRect().left + e.clientLeft + e.clientWidth
  }
  return document.documentElement.clientWidth
}
