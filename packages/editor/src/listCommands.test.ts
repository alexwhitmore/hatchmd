import { EditorState, TextSelection } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { taskAnywhere } from './listCommands.ts'

const schema = createSchema()

/** Run the command with the caret on the first text of the note, and give back the Markdown */
function tap(md: string, times = 1): string {
  const doc = markdownToPM(schema, md).doc
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 3) })
  const cmd = taskAnywhere(schema.nodes.list!, schema.nodes.list_item!)
  for (let i = 0; i < times; i++) cmd(state, (tr) => (state = state.apply(tr)))
  return pmToMarkdown(state.doc, markdownToPM(schema, md).meta).trim()
}

describe('the Task button on the phone format bar', () => {
  it('turns a plain line into an open task in one tap', () => {
    expect(tap('Buy milk\n')).toBe('- [ ] Buy milk')
  })

  it('ticks, then clears, a task already in a list', () => {
    expect(tap('- [ ] Buy milk\n')).toBe('- [x] Buy milk')
    expect(tap('- [ ] Buy milk\n', 2)).toBe('- Buy milk')
  })
})
