import type { Node, Schema } from 'prosemirror-model'
import { type Command, Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { isInTable, selectedRect } from 'prosemirror-tables'

/**
 * A Total row at the bottom of a table adds up its columns, and keeps adding
 * them up as the numbers above change. The sums are written into the table
 * itself, so the Markdown, a published page and anything else reading the
 * note see them too.
 *
 * - A row is a Total row when it's the last of three or more and its first
 *   cell says Total or Totals (bold or not).
 * - A column is added up when every filled cell under the header, above the
 *   Total row, is a number: 1,250, -3.5, $40, (12) or −7. Text or percents
 *   leave it alone.
 * - Its Total cell is only written when it's empty or already a number, so a
 *   word written there stays. The cell the caret is in is never changed.
 * - The sum looks like the column: the same currency sign, thousands commas
 *   and decimals.
 */

const totalsKey = new PluginKey('h-table-totals')

/** A number as people write one in a table, and how it was written */
export interface CellNumber {
  value: number
  decimals: number
  symbol: string
  commas: boolean
  minus: '-' | '−'
}

/** Read a cell as a number, or null when it isn't one */
export function cellNumber(text: string): CellNumber | null {
  const t = text.trim()
  const m = /^(\()?([-−])?\s*([$€£¥])?\s*([-−])?(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d+))?(\))?$/.exec(t)
  if (!m || (!m[5] && !m[6]) || !!m[1] !== !!m[7] || (m[2] && m[4])) return null
  const minus = (m[2] ?? m[4]) as '-' | '−' | undefined
  const n = Number(`${(m[5] ?? '0').replace(/,/g, '')}.${m[6] ?? '0'}`)
  return { value: m[1] || minus ? -n : n, decimals: m[6]?.length ?? 0, symbol: m[3] ?? '', commas: !!m[5]?.includes(','), minus: minus === '−' ? '−' : '-' }
}

/** Write a sum the way its column writes numbers */
export function writeTotal(sum: number, like: CellNumber[]): string {
  const decimals = Math.min(4, Math.max(0, ...like.map((n) => n.decimals)))
  const symbol = like.find((n) => n.symbol)?.symbol ?? ''
  const minus = like.some((n) => n.minus === '−') ? '−' : '-'
  const abs = Math.abs(sum).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: like.some((n) => n.commas) })
  return `${sum < 0 && Number(abs.replace(/,/g, '')) !== 0 ? minus : ''}${symbol}${abs}`
}

const isTotalLabel = (text: string) => /^(\*\*|__)?\s*totals?\s*:?\s*(\*\*|__)?$/i.test(text.trim())

/** Whether a table's last row is a Total row */
export const hasTotalRow = (table: Node): boolean => table.childCount >= 3 && isTotalLabel(table.lastChild?.firstChild?.textContent ?? '')

/** Each column's sum for a table's Total row, by column, or null where a column isn't all numbers */
function columnTotals(table: Node): (string | null)[] {
  if (!hasTotalRow(table)) return []
  const rows: Node[] = []
  table.forEach((r) => rows.push(r))
  const body = rows.slice(1, -1)
  const width = rows[0]!.childCount
  return Array.from({ length: width }, (_, col) => {
    if (col === 0) return null
    const nums: CellNumber[] = []
    for (const r of body) {
      const text = col < r.childCount ? r.child(col).textContent.trim() : ''
      if (!text) continue
      if (text.endsWith('%')) return null
      const n = cellNumber(text)
      if (!n) return null
      nums.push(n)
    }
    if (!nums.length) return null
    // Added in whole hundredths of the most precise cell, so 0.1 + 0.2 gives 0.3
    const scale = 10 ** Math.min(6, Math.max(0, ...nums.map((n) => n.decimals)))
    return writeTotal(nums.reduce((s, n) => s + Math.round(n.value * scale), 0) / scale, nums)
  })
}

/** Bring the Total row of the table at `pos` up to date. Returns whether anything changed */
function refresh(tr: Transaction, pos: number, schema: Schema, caret: number | null): boolean {
  const table = tr.doc.nodeAt(pos)
  if (!table || table.type.name !== 'table' || !hasTotalRow(table)) return false
  const sums = columnTotals(table)
  let changed = false
  // From the last cell back, so earlier positions stay right
  const rowPos = pos + table.nodeSize - 1 - table.lastChild!.nodeSize
  const offsets: number[] = []
  table.lastChild!.forEach((_, offset) => offsets.push(offset))
  for (let col = offsets.length - 1; col >= 1; col--) {
    const want = sums[col]
    if (!want) continue
    const cellPos = rowPos + 1 + offsets[col]!
    const cell = tr.doc.nodeAt(cellPos)
    if (!cell) continue
    const now = cell.textContent.trim()
    if (now === want || (now && !cellNumber(now))) continue
    if (caret !== null && caret > cellPos && caret < cellPos + cell.nodeSize) continue
    tr.replaceWith(cellPos + 1, cellPos + cell.nodeSize - 1, schema.nodes.paragraph!.create(null, schema.text(want)))
    changed = true
  }
  return changed
}

/** The tables a transaction touched, by their start in the new document */
function touchedTables(trs: readonly Transaction[], doc: Node): number[] {
  const found = new Set<number>()
  for (const tr of trs) {
    if (!tr.docChanged) continue
    tr.mapping.maps.forEach((map, i) =>
      map.forEach((_a, _b, start, end) => {
        const rest = tr.mapping.slice(i + 1)
        const from = Math.min(doc.content.size, rest.map(start, -1))
        const to = Math.min(doc.content.size, rest.map(end, 1))
        const $from = doc.resolve(from)
        for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'table') found.add($from.before(d))
        doc.nodesBetween(from, to, (node, p) => {
          if (node.type.name === 'table') found.add(p)
          return node.type.name !== 'table'
        })
      }),
    )
  }
  return [...found]
}

/** Keeps every Total row added up */
export function tableTotalsPlugin(): Plugin {
  return new Plugin({
    key: totalsKey,
    appendTransaction(trs, _old, state) {
      if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta(totalsKey))) return null
      const tables = touchedTables(trs, state.doc).sort((a, b) => b - a)
      if (!tables.length) return null
      const tr = state.tr
      const caret = state.selection.empty ? state.selection.from : null
      let changed = false
      for (const pos of tables) changed = refresh(tr, pos, state.schema, caret) || changed
      return changed ? tr.setMeta(totalsKey, true).setMeta('addToHistory', true) : null
    },
  })
}

/** Add a Total row under the caret's table. The plugin fills in its sums */
export const addTotalRow: Command = (state: EditorState, dispatch) => {
  if (!isInTable(state)) return false
  const rect = selectedRect(state)
  const table = rect.table
  if (table.childCount < 2 || hasTotalRow(table)) return false
  if (dispatch) {
    const last = table.lastChild!
    const cells: Node[] = []
    last.forEach((cell, _o, i) => cells.push(cell.type.create(cell.attrs, state.schema.nodes.paragraph!.create(null, i === 0 ? state.schema.text('Total') : null))))
    const at = rect.tableStart + table.content.size
    dispatch(state.tr.insert(at, last.type.create(last.attrs, cells)).scrollIntoView())
  }
  return true
}
