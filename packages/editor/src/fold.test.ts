import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM } from './bridge.ts'
import { createSchema } from './editor.ts'
import { foldAll, foldKey, foldPlugin, foldSection, sections, unfoldAll, unfoldSection } from './fold.ts'

const schema = createSchema()
const md = '# Title\n\nIntro.\n\n## One\n\nA.\n\n### One a\n\nB.\n\n## Two\n\nC.\n\n## Empty\n## Three\n\nD.\n'
const doc = markdownToPM(schema, md).doc
const posOf = (text: string) => {
  let pos = -1
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return pos
}
/** Top level position of the heading that reads `text` */
const heading = (text: string) => doc.resolve(posOf(text)).before(1)
const at = (text: string) => EditorState.create({ doc, plugins: [foldPlugin()], selection: TextSelection.create(doc, posOf(text)) })
const apply = (s: EditorState, cmd: (s: EditorState, d: (tr: import('prosemirror-state').Transaction) => void) => boolean) => {
  let out = s
  cmd(s, (tr) => (out = s.apply(tr)))
  return out
}
const folded = (s: EditorState) => foldKey.getState(s)!.folded

describe('folding', () => {
  it('finds each section up to the next heading of its level or higher, never the title', () => {
    const all = sections(doc)
    expect([...all.keys()].sort((a, b) => a - b)).toEqual([heading('One'), heading('One a'), heading('Two'), heading('Three')])
    expect(all.get(heading('One'))!.to).toBe(heading('Two'))
    expect(all.get(heading('One a'))!.to).toBe(heading('Two'))
    expect(all.get(heading('Three'))!.to).toBe(doc.content.size)
  })
  it('folds the caret section and moves the caret to its heading', () => {
    const s = apply(at('B.'), foldSection)
    expect(folded(s)).toEqual([heading('One a')])
    expect(s.selection.$from.parent.textContent).toBe('One a')
    expect(folded(apply(s, unfoldSection))).toEqual([])
  })
  it('unfolds when the caret goes into hidden text', () => {
    const s = apply(at('One'), foldSection)
    expect(folded(s)).toEqual([heading('One')])
    const moved = s.apply(s.tr.setSelection(TextSelection.create(s.doc, posOf('A.'))))
    expect(folded(moved)).toEqual([])
  })
  it('keeps folds through edits elsewhere and drops them when the heading goes', () => {
    let s = apply(at('Two'), foldSection)
    s = s.apply(s.tr.insertText('More ', posOf('Intro.')))
    expect(folded(s)).toEqual([heading('Two') + 5])
    const h = folded(s)[0]!
    s = s.apply(s.tr.delete(h, h + s.doc.nodeAt(h)!.nodeSize))
    expect(folded(s)).toEqual([])
  })
  it('folds and unfolds everything', () => {
    const s = apply(at('Intro.'), foldAll)
    expect(folded(s)).toHaveLength(4)
    expect(folded(apply(s, unfoldAll))).toEqual([])
    expect(foldSection(at('Intro.'))).toBe(false)
  })
})
