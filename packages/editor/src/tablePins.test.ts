import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { DEFAULT_PINS, pinColumns, pinnedColumns, tableKey, tablePinsKey, tablePinsPlugin } from './tablePins.ts'

const schema = createSchema()
const md = 'Intro\n\n| Name | Q1 | Q2 | Q3 |\n| --- | --- | --- | --- |\n| A | 1 | 2 | 3 |\n'

/** A state with the pins plugin, remembering into `saved` */
function setup(saved = new Map<string, number>()) {
  const writes: [string, number | null][] = []
  const plugin = tablePinsPlugin({
    tablePins: {
      get: (k) => saved.get(k) ?? null,
      set: (k, n) => {
        writes.push([k, n])
        if (n === null) saved.delete(k)
        else saved.set(k, n)
      },
    },
  })
  const parsed = markdownToPM(schema, md)
  let state = EditorState.create({ doc: parsed.doc, plugins: [plugin] })
  // Plays the view's part: the plugin remembers pins after each change
  const apply = (tr: Transaction) => {
    const prev = state
    state = state.apply(tr)
    const now = tablePinsKey.getState(state)!
    if (now !== tablePinsKey.getState(prev))
      for (const c of now.changed) {
        if (c.was !== undefined) saved.delete(c.was)
        if (c.pins === DEFAULT_PINS) saved.delete(c.key)
        else saved.set(c.key, c.pins)
      }
  }
  let tablePos = -1
  state.doc.forEach((n, p) => {
    if (n.type.name === 'table') tablePos = p
  })
  return { get: () => state, apply, tablePos, saved, writes, meta: parsed.meta }
}

describe('pinned table columns', () => {
  it('pins the first column by default', () => {
    const t = setup()
    expect(pinnedColumns(t.get(), t.tablePos)).toBe(1)
  })

  it('pins up to a column and unpins, without touching the Markdown', () => {
    const t = setup()
    const before = pmToMarkdown(t.get().doc, t.meta)
    expect(pinColumns(t.tablePos, 2)(t.get(), t.apply)).toBe(true)
    expect(pinnedColumns(t.get(), t.tablePos)).toBe(3)
    expect(t.saved.get('Name\tQ1\tQ2\tQ3')).toBe(3)
    expect(pmToMarkdown(t.get().doc, t.meta)).toBe(before)
    // Unpin the first column: nothing is pinned
    pinColumns(t.tablePos, -1)(t.get(), t.apply)
    expect(pinnedColumns(t.get(), t.tablePos)).toBe(0)
    expect(t.saved.get('Name\tQ1\tQ2\tQ3')).toBe(0)
    // Back to the default: nothing to remember
    pinColumns(t.tablePos, 0)(t.get(), t.apply)
    expect(t.saved.has('Name\tQ1\tQ2\tQ3')).toBe(false)
  })

  it('never pins every column', () => {
    const t = setup()
    pinColumns(t.tablePos, 3)(t.get(), t.apply)
    expect(pinnedColumns(t.get(), t.tablePos)).toBe(3)
  })

  it('marks pinned cells, the last with an edge', () => {
    const t = setup()
    pinColumns(t.tablePos, 1)(t.get(), t.apply)
    const decos = tablePinsKey.getState(t.get())!.decos.find()
    const cells = decos.filter((d) => (d as unknown as { type: { attrs: { class?: string } } }).type.attrs.class)
    // Two pinned columns, two rows
    expect(cells).toHaveLength(4)
    expect(cells.filter((d) => (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class.includes('h-pin-edge'))).toHaveLength(2)
  })

  it('reads what was remembered for the table', () => {
    const t = setup(new Map([['Name\tQ1\tQ2\tQ3', 2]]))
    expect(pinnedColumns(t.get(), t.tablePos)).toBe(2)
  })

  it('keeps pins when the table moves or its header is renamed', () => {
    const t = setup()
    pinColumns(t.tablePos, 1)(t.get(), t.apply)
    // Typing above the table moves it
    t.apply(t.get().tr.insertText('More ', 1))
    let pos = -1
    t.get().doc.forEach((n, p) => {
      if (n.type.name === 'table') pos = p
    })
    expect(pinnedColumns(t.get(), pos)).toBe(2)
    // Rename "Q1" to "Q1x": the pins follow the new header
    let q1 = -1
    t.get().doc.descendants((n, p) => {
      if (n.isText && n.text === 'Q1') q1 = p
    })
    const s = t.get()
    t.apply(s.tr.setSelection(TextSelection.create(s.doc, q1 + 2)).insertText('x'))
    expect(pinnedColumns(t.get(), pos)).toBe(2)
    expect(tableKey(t.get().doc.nodeAt(pos)!)).toBe('Name\tQ1x\tQ2\tQ3')
    expect(t.saved.get('Name\tQ1x\tQ2\tQ3')).toBe(2)
    expect(t.saved.has('Name\tQ1\tQ2\tQ3')).toBe(false)
  })
})
