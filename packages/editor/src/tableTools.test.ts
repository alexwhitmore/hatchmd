import { describe, expect, it } from 'vitest'
import { type Command, EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { duplicateInTable, moveInTable, sortColumn } from './tableTools.ts'

const schema = createSchema()
let md = '| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n'
/** State with the caret in the cell holding `text` */
const at = (text: string) => {
  const doc = markdownToPM(schema, md).doc
  let pos = -1
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) })
}
const run = (s: EditorState, cmd: Command) => {
  let out = s
  cmd(s, (tr) => (out = s.apply(tr)))
  return pmToMarkdown(out.doc, markdownToPM(schema, md).meta).replace(/ +\|/g, ' |').replace(/-{3,}/g, '---')
}

describe('table tools', () => {
  it('moves a column, header and all', () => {
    expect(run(at('2'), moveInTable(1, false))).toContain('| A | C | B |\n| --- | --- | --- |\n| 1 | 3 | 2 |')
  })
  it('moves a row but never above the header', () => {
    expect(run(at('4'), moveInTable(-1, true))).toContain('| 4 | 5 | 6 |\n| 1 | 2 | 3 |')
    expect(moveInTable(-1, true)(at('1'))).toBe(false)
    expect(moveInTable(1, true)(at('A'))).toBe(false)
  })
  it('duplicates a row below itself and a column to its right', () => {
    expect(run(at('4'), duplicateInTable(true))).toContain('| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 4 | 5 | 6 |')
    expect(run(at('B'), duplicateInTable(false))).toContain('| A | B | B | C |\n| --- | --- | --- | --- |\n| 1 | 2 | 2 | 3 |')
  })
  it('sorts the body by a column, numbers as numbers, empty cells last', () => {
    const before = md
    md = '| Item | Cost |\n| --- | --- |\n| Shell | $45k |\n|  | $9k |\n| land | $60k |\n| Solar | $100k |\n'
    try {
      expect(run(at('Item'), sortColumn(1))).toContain('| Item | Cost |\n| --- | --- |\n| land | $60k |\n| Shell | $45k |\n| Solar | $100k |\n| | $9k |')
      expect(run(at('Cost'), sortColumn(-1))).toContain('| Solar | $100k |\n| land | $60k |\n| Shell | $45k |\n| | $9k |')
      // Already in order: nothing to do
      expect(sortColumn(1)(at('$45k'))).toBe(true)
    } finally {
      md = before
    }
  })
})
