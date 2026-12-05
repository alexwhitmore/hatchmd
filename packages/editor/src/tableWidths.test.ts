import { describe, expect, it } from 'vitest'
import { type Command, EditorState, TextSelection } from 'prosemirror-state'
import { addColumnAfter, deleteColumn } from 'prosemirror-tables'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { duplicateInTable, moveInTable } from './tableTools.ts'
import { nudgeColumn, resetColumnWidths, resizeColumns, widthsFromPx } from './tableWidths.ts'

const schema = createSchema()
const WIDE = '| A | B | C |\n| ---- | -------- | ------------ |\n| 1 | 2 | 3 |\n'
const EVEN = '| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n'

/** State with the caret in the cell holding `text` */
const at = (md: string, text: string) => {
  const doc = markdownToPM(schema, md).doc
  let pos = -1
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) })
}
const run = (md: string, text: string, cmd: Command) => {
  const s = at(md, text)
  let out = s
  cmd(s, (tr) => (out = s.apply(tr)))
  return pmToMarkdown(out.doc, markdownToPM(schema, md).meta)
}
/** The dash row */
const dashes = (md: string) => md.split('\n')[1]

describe('table column widths', () => {
  it('saves a table with widths byte for byte, and after an edit too', () => {
    const { doc, meta } = markdownToPM(schema, WIDE)
    expect(pmToMarkdown(doc, meta)).toBe(WIDE)
    const s = at(WIDE, '1')
    const tr = s.tr.insertText('x')
    expect(pmToMarkdown(s.apply(tr).doc, meta)).toBe('| A | B | C |\n| ---- | -------- | ------------ |\n| x1 | 2 | 3 |\n')
  })
  it('keeps widths with their columns when they move or copy', () => {
    expect(dashes(run(WIDE, 'B', moveInTable(1, false)))).toBe('| ---- | ------------ | -------- |')
    expect(dashes(run(WIDE, 'A', duplicateInTable(false)))).toBe('| ---- | ---- | -------- | ------------ |')
  })
  it('gives a new column the average width and drops a deleted one', () => {
    expect(dashes(run(WIDE, 'C', addColumnAfter))).toBe('| ---- | -------- | ------------ | -------- |')
    expect(dashes(run(WIDE, 'B', deleteColumn))).toBe('| ---- | ------------ |')
  })
  it('a drag trades width between two columns only', () => {
    const { doc } = markdownToPM(schema, WIDE)
    expect(dashes(run(WIDE, '1', resizeColumns(0, 0, 0.5, [4, 8, 12])))).toBe('| ------ | ------ | ------------ |')
    expect(doc.firstChild?.type.name).toBe('table')
  })
  it('the first drag on an even table sets every column from how it looks', () => {
    expect(widthsFromPx([100, 100, 200])).toEqual([15, 15, 30])
    expect(dashes(run(EVEN, '1', resizeColumns(0, 1, 0.25, [20, 20, 20])))).toBe('| -------------------- | ---------- | ------------------------------ |')
  })
  it('widths that come out even are no widths', () => {
    expect(dashes(run('| A | B |\n| ---- | -------- |\n', 'A', resizeColumns(0, 0, 0.5, [4, 8])))).toBe('| --- | --- |')
  })
  it('wider, narrower and even widths from the menu', () => {
    expect(dashes(run(WIDE, '2', nudgeColumn(1)))).toBe('| ---- | ---------- | ---------- |')
    expect(dashes(run(WIDE, '3', nudgeColumn(1)))).toBe('| ---- | ----- | --------------- |')
    expect(dashes(run(WIDE, '2', nudgeColumn(-1)))).toBe('| ---- | ------ | -------------- |')
    expect(dashes(run(WIDE, '1', resetColumnWidths))).toBe('| --- | --- | --- |')
    expect(resetColumnWidths(at(EVEN, '1'))).toBe(false)
  })
})
