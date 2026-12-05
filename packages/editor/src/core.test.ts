import { describe, expect, it } from 'vitest'
import { inputRules } from 'prosemirror-inputrules'
import { EditorState, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { Marks } from './core.ts'
import { createSchema } from './editor.ts'

const schema = createSchema()
const plugin = inputRules({ rules: Marks.inputRules!({ schema, options: {} }) })

/** Type `text` one character at a time at the end of a note, with the mark shortcuts on, and give back the note */
function type(start: string, text: string): string {
  const { doc, meta } = markdownToPM(schema, `${start}\n`)
  let state = EditorState.create({ doc, plugins: [plugin] })
  state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)))
  const view = {
    get state() {
      return state
    },
    composing: false,
    dispatch: (tr: never) => (state = state.apply(tr)),
  } as unknown as EditorView
  for (const ch of text) {
    const { from, to } = state.selection
    const handled = plugin.props.handleTextInput!.call(plugin, view, from, to, ch, () => state.tr.insertText(ch, from, to))
    if (!handled) view.dispatch(state.tr.insertText(ch, from, to))
  }
  return pmToMarkdown(state.doc, meta).trimEnd()
}

describe('mark shortcuts', () => {
  it('bolds plain text', () => {
    expect(type('', '**bold**')).toBe('**bold**')
    expect(type('a', ' _it_')).toBe('a *it*')
  })

  it('keeps a wikilink inside the bolded text', () => {
    expect(type('**see [[Note]] now', '**')).toBe('**see [[Note]] now**')
  })

  it('keeps a link and other marks inside', () => {
    expect(type('**a [x](https://e.com) ==b== c', '**')).toBe('**a [x](https://e.com) ==b== c**')
  })

  it('leaves a code span over a wikilink as typed', () => {
    expect(type('`[[Note]]', '`')).toContain('[[Note]]')
  })
})
