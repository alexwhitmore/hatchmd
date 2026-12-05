import type { Node } from 'prosemirror-model'
import { type Command, type EditorState, Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import type { EditorOptions } from './extension.ts'

/**
 * Pinned columns: the first columns of a table stay put while the rest
 * scrolls sideways. A table pins its first column unless it's unpinned, and
 * "Pin column" in a column's menu pins every column up to that one.
 *
 * Pinning only changes how the table is shown, so the Markdown stays exactly
 * as it was (other apps read the file as before). The host keeps each table's
 * pins, by the note and the table's header row (`EditorOptions.tablePins`).
 *
 * Each pinned cell gets the `h-pin` class (`h-pin-edge` on the last one) and
 * `left: var(--h-pin-<column>)`. The table's node view measures those offsets.
 */

export const tablePinsKey = new PluginKey<PinState>('h-table-pins')

/** A table pins its first column until someone says otherwise */
export const DEFAULT_PINS = 1

interface PinState {
  /** Each table's position and pins, in document order */
  tables: readonly { pos: number; key: string; pins: number }[]
  decos: DecorationSet
  /** Pins the host should remember after this change: the table's key now, and the one it had before if its header changed */
  changed: readonly { key: string; pins: number; was?: string }[]
}

interface PinMeta {
  pos: number
  pins: number
}

/** What a table is known by: its header row's text */
export function tableKey(table: Node): string {
  const cells: string[] = []
  table.firstChild?.forEach((c) => cells.push(c.textContent.trim()))
  return cells.join('\t')
}

const columnsOf = (table: Node) => table.firstChild?.childCount ?? 0

/** Never every column: something has to scroll */
const clampPins = (pins: number, table: Node) => Math.max(0, Math.min(pins, columnsOf(table) - 1))

/** The tables in a note, also inside callouts and lists. Doesn't look inside paragraphs */
function eachTable(doc: Node, f: (table: Node, pos: number) => void) {
  doc.descendants((node, pos) => {
    if (node.type.spec.tableRole === 'table') {
      f(node, pos)
      return false
    }
    return !node.isTextblock && !node.isAtom
  })
}

function decorate(doc: Node, tables: PinState['tables']): DecorationSet {
  const decos: Decoration[] = []
  for (const t of tables) {
    const table = doc.nodeAt(t.pos)
    if (!table) continue
    const pins = clampPins(t.pins, table)
    // On the table's own box, so its node view can measure the pinned columns
    decos.push(Decoration.node(t.pos, t.pos + table.nodeSize, { 'data-pinned': String(pins) }, { pins }))
    if (!pins) continue
    let rowPos = t.pos + 1
    table.forEach((row) => {
      let cellPos = rowPos + 1
      row.forEach((cell, _o, i) => {
        if (i < pins) decos.push(Decoration.node(cellPos, cellPos + cell.nodeSize, { class: i === pins - 1 ? 'h-pin h-pin-edge' : 'h-pin', style: `left: var(--h-pin-${i}, 0px)` }))
        cellPos += cell.nodeSize
      })
      rowPos += row.nodeSize
    })
  }
  return DecorationSet.create(doc, decos)
}

export function tablePinsPlugin(options: EditorOptions) {
  const stored = (key: string) => {
    const n = options.tablePins?.get(key)
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : DEFAULT_PINS
  }
  const fresh = (doc: Node): PinState => {
    const tables: { pos: number; key: string; pins: number }[] = []
    eachTable(doc, (table, pos) => {
      const key = tableKey(table)
      tables.push({ pos, key, pins: stored(key) })
    })
    return { tables, decos: decorate(doc, tables), changed: [] }
  }
  return new Plugin<PinState>({
    key: tablePinsKey,
    state: {
      init: (_c, state) => fresh(state.doc),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(tablePinsKey) as PinMeta | undefined
        if (!tr.docChanged && !meta) return prev
        // A table that was here before keeps its pins, even when its header
        // changes or it moves. One that's new (pasted, or a note opened) gets what the host remembers
        const before = new Map<number, (typeof prev.tables)[number]>()
        if (tr.docChanged)
          for (const t of prev.tables) {
            const m = tr.mapping.mapResult(t.pos, 1)
            if (!m.deleted) before.set(m.pos, t)
          }
        else for (const t of prev.tables) before.set(t.pos, t)
        const changed: { key: string; pins: number; was?: string }[] = []
        const tables: { pos: number; key: string; pins: number }[] = []
        eachTable(state.doc, (table, pos) => {
          const key = tableKey(table)
          const old = before.get(pos)
          let pins = old ? old.pins : stored(key)
          if (meta && meta.pos === pos) {
            pins = clampPins(meta.pins, table)
            changed.push({ key, pins })
          } else if (old && old.key !== key && old.pins !== DEFAULT_PINS) changed.push({ key, pins, was: old.key })
          tables.push({ pos, key, pins })
        })
        return { tables, decos: decorate(state.doc, tables), changed }
      },
    },
    props: {
      decorations: (state) => tablePinsKey.getState(state)?.decos,
    },
    view: () => ({
      update(view, prevState) {
        const now = tablePinsKey.getState(view.state)
        if (!now?.changed.length || now === tablePinsKey.getState(prevState)) return
        for (const c of now.changed) {
          if (c.was !== undefined) options.tablePins?.set(c.was, null)
          options.tablePins?.set(c.key, c.pins === DEFAULT_PINS ? null : c.pins)
        }
      },
    }),
  })
}

/** How many columns the table at `tablePos` pins */
export function pinnedColumns(state: EditorState, tablePos: number): number {
  const t = tablePinsKey.getState(state)?.tables.find((x) => x.pos === tablePos)
  const table = state.doc.nodeAt(tablePos)
  return t && table ? clampPins(t.pins, table) : 0
}

/** Pin the table's columns up to and including `col`. Unpin with `col` -1 */
export const pinColumns =
  (tablePos: number, col: number): Command =>
  (state, dispatch) => {
    const table = state.doc.nodeAt(tablePos)
    if (table?.type.spec.tableRole !== 'table' || !tablePinsKey.getState(state)) return false
    const pins = clampPins(col + 1, table)
    if (pins === pinnedColumns(state, tablePos)) return false
    dispatch?.(state.tr.setMeta(tablePinsKey, { pos: tablePos, pins } satisfies PinMeta))
    return true
  }
