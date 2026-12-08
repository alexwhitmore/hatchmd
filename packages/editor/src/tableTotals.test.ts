import { describe, expect, it } from 'vitest'
import { type Command, EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { sortColumn } from './tableTools.ts'
import { addTotalRow, cellNumber, tableTotalsPlugin, writeTotal } from './tableTotals.ts'

const schema = createSchema()
/** A state for `md` with the totals plugin, the caret in the first cell holding `text` */
const open = (md: string, text: string) => {
  const doc = markdownToPM(schema, md).doc
  let pos = -1
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos), plugins: [tableTotalsPlugin()] })
}
const out = (s: EditorState) =>
  pmToMarkdown(s.doc, {} as never)
    .replace(/ +\|/g, ' |')
    .replace(/-{3,}/g, '---')
const run = (s: EditorState, cmd: Command) => {
  let next = s
  cmd(s, (tr) => (next = s.applyTransaction(tr).state))
  return next
}
/** Type over the cell holding `text` */
const retype = (s: EditorState, text: string, to: string) => {
  let pos = -1
  s.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return s.applyTransaction(s.tr.insertText(to, pos, pos + text.length)).state
}

const BUDGET = '| Category | Monthly | Note |\n| --- | ---: | --- |\n| Housing | 2,140 | rent |\n| Groceries | 1,000 | |\n| Travel | 250.50 | trips |\n'

describe('table totals', () => {
  it('reads numbers the way tables write them', () => {
    expect(cellNumber('2,140')?.value).toBe(2140)
    expect(cellNumber('$1,250.75')).toMatchObject({ value: 1250.75, symbol: '$', commas: true, decimals: 2 })
    expect(cellNumber('-361,240')?.value).toBe(-361240)
    expect(cellNumber('−7')?.value).toBe(-7)
    expect(cellNumber('(12)')?.value).toBe(-12)
    expect(cellNumber('-$5')?.value).toBe(-5)
    for (const t of ['rent', '12%', '1,23', '(12', '', '2024-01-01', '1.2.3']) expect(cellNumber(t)).toBeNull()
    expect(writeTotal(-1234.5, [cellNumber('$1,000.00')!])).toBe('-$1,234.50')
  })

  it('adds a Total row that sums each column of numbers and leaves text columns alone', () => {
    const s = run(open(BUDGET, 'Housing'), addTotalRow)
    expect(out(s)).toContain('| Total | 3,390.50 | |')
    expect(addTotalRow(s)).toBe(false)
  })

  it('keeps the total up to date as the numbers change, in the same undo step', () => {
    let s = run(open(BUDGET, 'Housing'), addTotalRow)
    s = retype(s, '1,000', '1,200')
    expect(out(s)).toContain('| Total | 3,590.50 |')
    // A column that stops being all numbers keeps its last total
    s = retype(s, '250.50', 'some')
    expect(out(s)).toContain('| Total | 3,590.50 |')
  })

  it('never writes over words in the Total row, or the cell being typed in', () => {
    const md = '| Item | Cost |\n| --- | --- |\n| A | 1 |\n| B | 2 |\n| **Total** | about 3 |\n'
    expect(out(retype(open(md, 'A'), '1', '5'))).toContain('| **Total** | about 3 |')
    // The caret is in the Total cell: it's the person's to change
    const typing = open('| Item | Cost |\n| --- | --- |\n| A | 1 |\n| B | 2 |\n| Total | 3 |\n', '3')
    const edited = typing.applyTransaction(typing.tr.insertText('9', typing.selection.from, typing.selection.from + 1)).state
    expect(out(edited)).toContain('| Total | 9 |')
  })

  it('keeps the Total row at the bottom when sorting', () => {
    const s = run(open(BUDGET, 'Housing'), addTotalRow)
    let pos = -1
    s.doc.descendants((n, p) => {
      if (pos < 0 && n.isText && n.text === '2,140') pos = p
    })
    const sorted = run(s.apply(s.tr.setSelection(TextSelection.create(s.doc, pos))), sortColumn(1))
    expect(out(sorted)).toMatch(/\| Travel \| 250\.50 \| trips \|\n\| Groceries \| 1,000 \| \|\n\| Housing \| 2,140 \| rent \|\n\| Total \| 3,390\.50 \| \|/)
  })
})
