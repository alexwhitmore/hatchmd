import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { calloutFoldPlugin, foldCallout, foldableCallouts, shutCallouts, toggleCallout } from './calloutFold.ts'

const schema = createSchema()
const md = 'Intro.\n\n> [!tip]- Starts shut\n> Hidden.\n\n> [!note]+ Starts open\n> Shown.\n\n> [!info] Never folds\n> Plain.\n\nAfter.\n'
const doc = markdownToPM(schema, md).doc
const posOf = (text: string) => {
  let pos = -1
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return pos
}
const quote = (text: string) => doc.resolve(posOf(text)).before(1)
const at = (text: string) => EditorState.create({ doc, plugins: [calloutFoldPlugin()], selection: TextSelection.create(doc, posOf(text)) })
const apply = (s: EditorState, cmd: (s: EditorState, d: (tr: Transaction) => void) => boolean) => {
  let out = s
  cmd(s, (tr) => (out = s.apply(tr)))
  return out
}

describe('foldable callouts', () => {
  it('folds only callouts marked - or +, shut when marked -', () => {
    expect([...foldableCallouts(doc).keys()]).toEqual([quote('Hidden.'), quote('Shown.')])
    expect(shutCallouts(at('Intro.'))).toEqual([quote('Hidden.')])
  })
  it('toggles from the title and never changes the note', () => {
    let s = apply(at('Intro.'), toggleCallout(quote('Hidden.')))
    expect(shutCallouts(s)).toEqual([])
    s = apply(s, toggleCallout(quote('Shown.')))
    expect(shutCallouts(s)).toEqual([quote('Shown.')])
    expect(pmToMarkdown(s.doc, markdownToPM(schema, md).meta)).toBe(md)
    expect(apply(s, toggleCallout(quote('Plain.')))).toBe(s)
  })
  it('folds the callout around the caret and moves the caret out', () => {
    const s = apply(at('Shown.'), foldCallout)
    expect(shutCallouts(s)).toContain(quote('Shown.'))
    expect(s.selection.$from.parent.textContent).toBe('Plain.')
  })
  it('opens a folded callout when the caret moves into it', () => {
    const s = at('Intro.')
    const into = s.apply(s.tr.setSelection(TextSelection.create(s.doc, posOf('Hidden.'))))
    expect(shutCallouts(into)).toEqual([])
  })
  it('keeps a flipped callout flipped when text above it changes', () => {
    let s = apply(at('Intro.'), toggleCallout(quote('Shown.')))
    s = s.apply(s.tr.insertText('More ', posOf('Intro.')))
    expect(shutCallouts(s)).toHaveLength(2)
  })
})
