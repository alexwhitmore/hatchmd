// Tables in the editor: cells that keep their column widths, and the commands on them

import { duplicateInTable, moveInTable, sortColumn, tableToolsPlugin } from './tableTools.ts'
import { tablePinsPlugin } from './tablePins.ts'
import { addTotalRow, tableTotalsPlugin } from './tableTotals.ts'
import { minTableWidth, nudgeColumn, resetColumnWidths, tableView, tableWidths as tableWidthsOf } from './tableWidths.ts'
import type { DOMOutputSpec } from 'prosemirror-model'
import { type Command } from 'prosemirror-state'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, goToNextCell, isInTable, selectedRect, tableEditing } from 'prosemirror-tables'
import { defineExtension } from './extension.ts'

// -- Tables ----------------------------------------------------------------------

/** A header cell's column width, written as data-width so a copy and paste keeps it */
const readWidth = (d: HTMLElement) => {
  const w = Number(d.getAttribute('data-width'))
  return Number.isInteger(w) && w >= 3 && w <= 1000 ? w : null
}
const cellSpec = (tag: 'td' | 'th') => ({
  content: 'paragraph',
  // width: the column's share of the table (a header cell's dash count). See tableWidths.ts
  attrs: { align: { default: null }, colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null }, width: { default: null } },
  tableRole: tag === 'th' ? 'header_cell' : 'cell',
  isolating: true,
  parseDOM: [{ tag, getAttrs: (d: HTMLElement | string) => (typeof d === 'string' ? { align: null } : { align: d.style.textAlign || null, width: readWidth(d) }) }],
  toDOM: (node: { attrs: Record<string, unknown> }) => {
    const attrs: Record<string, string> = {}
    if (typeof node.attrs.align === 'string' && node.attrs.align) attrs.style = `text-align: ${node.attrs.align}`
    if (typeof node.attrs.width === 'number') attrs['data-width'] = String(node.attrs.width)
    return [tag, attrs, 0] as const
  },
})

/** Tables with alignment and row and column tools. */
export const Table = defineExtension({
  name: 'table',
  nodes: {
    table: {
      group: 'block',
      content: 'table_row+',
      tableRole: 'table',
      isolating: true,
      attrs: { src: { default: '' }, gap: { default: '' } },
      parseDOM: [{ tag: 'table' }],
      // The editor uses tableView, which keeps the colgroup in step. This is for copies and read-only views
      toDOM: (node) => {
        const cols = tableWidthsOf(node)
        const total = cols?.reduce((a, b) => a + b, 0) ?? 0
        const group = cols ? [['colgroup', ...cols.map((w) => ['col', { style: `width: ${(w / total) * 100}%` }])]] : []
        const table = cols ? { class: 'h-table h-table-fixed', style: `min-width: ${minTableWidth(cols)}px` } : { class: 'h-table' }
        return ['div', { class: 'h-table-wrap' }, ['table', table, ...group, ['tbody', 0]]] as unknown as DOMOutputSpec
      },
    },
    table_row: { content: '(table_cell | table_header)*', tableRole: 'row', parseDOM: [{ tag: 'tr' }], toDOM: () => ['tr', 0] },
    table_cell: cellSpec('td'),
    table_header: cellSpec('th'),
  },
  plugins: ({ options }) => [tableEditing({ allowTableNodeSelection: true }), tableToolsPlugin(), tablePinsPlugin(options), tableTotalsPlugin()],
  nodeViews: () => ({ table: (node, _view, _pos, decos) => tableView(node, decos) }),
  keymap: () => ({
    Tab: goToNextCell(1),
    'Shift-Tab': goToNextCell(-1),
    // Enter in the last row adds a new row, like most table editors
    'Mod-Enter': (state, dispatch) => (isInTable(state) ? addRowAfter(state, dispatch) : false),
  }),
  commands: () => ({
    addRowAfter: () => addRowAfter,
    addRowBefore: () => addRowBefore,
    addColumnAfter: () => addColumnAfter,
    addColumnBefore: () => addColumnBefore,
    deleteRow: () => deleteRow,
    deleteColumn: () => deleteColumn,
    deleteTable: () => deleteTable,
    /** Swap the caret's row with the one above (-1) or below (1). The header row stays first */
    moveRow: (dir: -1 | 1) => moveInTable(dir, true),
    /** Swap the caret's column with the one to its left (-1) or right (1) */
    moveColumn: (dir: -1 | 1) => moveInTable(dir, false),
    /** Sort the rows under the header by the caret's column, A to Z (1) or Z to A (-1) */
    sortColumn: (dir: 1 | -1) => sortColumn(dir),
    duplicateRow: () => duplicateInTable(true),
    /** Add a Total row at the bottom, which adds up every column of numbers and keeps adding them up */
    addTotalRow: () => addTotalRow,
    duplicateColumn: () => duplicateInTable(false),
    /** Make the caret's column wider (1) or narrower (-1) */
    nudgeColumn: (dir: 1 | -1) => nudgeColumn(dir),
    /** Share the table's width evenly between its columns again */
    resetColumnWidths: () => resetColumnWidths,
    setColumnAlign:
      (align: 'left' | 'center' | 'right' | null): Command =>
      (state, dispatch) => {
        if (!isInTable(state)) return false
        const rect = selectedRect(state)
        if (dispatch) {
          const tr = state.tr
          for (let row = 0; row < rect.map.height; row++) {
            for (let col = rect.left; col < rect.right; col++) {
              const pos = rect.tableStart + rect.map.map[row * rect.map.width + col]!
              const cell = tr.doc.nodeAt(pos)
              if (cell) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align })
            }
          }
          dispatch(tr)
        }
        return true
      },
  }),
})
