import { describe, expect, it } from 'vitest'
import { type Command, EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'
import { blockIdsPlugin } from './blockHandles.ts'
import { deleteBlock, deleteCaretBlock, duplicateBlock, duplicateCaretBlock, moveBlock, moveBlockBy, moveCaretBlock } from './blockMoves.ts'
import { foldKey, foldPlugin } from './fold.ts'

const schema = createSchema()
const MD = 'First.\n\n## Head\n\n- one\n- two\n- three\n\nLast.\n'

/** State with the caret in the text `text` */
const at = (md: string, text: string) => {
  const doc = markdownToPM(schema, md).doc
  let pos = -1
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text === text) pos = p
  })
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) })
}
/** Run a command on the note `md` (with the caret in `text`), and what it saves as */
const run = (s: EditorState, cmd: Command, md = MD) => {
  let out = s
  const ok = cmd(s, (tr) => (out = s.apply(tr)))
  return { ok, md: pmToMarkdown(out.doc, markdownToPM(schema, md).meta), state: out }
}

/** Where the top level block holding `text` starts */
const blockPos = (s: EditorState, text: string) => {
  let found = -1
  s.doc.forEach((n, p) => {
    if (found < 0 && n.textContent.includes(text)) found = p
  })
  return found
}

describe('block handles', () => {
  it('moves a top level block to another gap', () => {
    const s = at(MD, 'First.')
    expect(run(s, moveBlock(0, s.doc.content.size)).md).toBe('## Head\n\n- one\n- two\n- three\n\nLast.\n\nFirst.\n')
  })
  it('does nothing when the block would land where it is', () => {
    const s = at(MD, 'First.')
    expect(moveBlock(0, 0)(s)).toBe(false)
    expect(moveBlock(0, s.doc.child(0).nodeSize)(s)).toBe(false)
  })
  it('moves the caret block up and down, its list item inside a list', () => {
    expect(run(at(MD, 'Last.'), moveCaretBlock(-1)).md).toBe('First.\n\n## Head\n\nLast.\n\n- one\n- two\n- three\n')
    expect(run(at(MD, 'three'), moveCaretBlock(-1)).md).toBe('First.\n\n## Head\n\n- one\n- three\n- two\n\nLast.\n')
    expect(run(at(MD, 'one'), moveCaretBlock(1)).md).toBe('First.\n\n## Head\n\n- two\n- one\n- three\n\nLast.\n')
    expect(moveCaretBlock(-1)(at(MD, 'First.'))).toBe(false)
    expect(moveCaretBlock(1)(at(MD, 'Last.'))).toBe(false)
    expect(moveCaretBlock(-1)(at(MD, 'one'))).toBe(false)
  })
  it('keeps the caret in the moved block', () => {
    const { state } = run(at(MD, 'three'), moveCaretBlock(-1))
    expect(state.selection.$from.parent.textContent).toBe('three')
  })
  it('moves a list item into another list, and drops a list left empty', () => {
    const md = '- a\n\nText.\n\n- b\n- c\n'
    const s = at(md, 'a')
    // The gap before "c", inside the second list
    let to = -1
    s.doc.descendants((n, p) => {
      if (to < 0 && n.type.name === 'list_item' && n.textContent === 'c') to = p
    })
    expect(run(s, moveBlock(1, to), md).md).toBe('Text.\n\n- b\n- a\n- c\n')
  })
  it('never puts a block where it does not fit', () => {
    const s = at(MD, 'Last.')
    // A paragraph between two list items
    let to = -1
    s.doc.descendants((n, p) => {
      if (to < 0 && n.type.name === 'list_item' && n.textContent === 'two') to = p
    })
    expect(moveBlock(blockPos(s, 'Last.'), to)(s)).toBe(false)
  })
  it('duplicates and deletes the caret block', () => {
    expect(run(at(MD, 'First.'), duplicateCaretBlock).md).toBe('First.\n\nFirst.\n\n## Head\n\n- one\n- two\n- three\n\nLast.\n')
    expect(run(at(MD, 'two'), duplicateCaretBlock).md).toBe('First.\n\n## Head\n\n- one\n- two\n- two\n- three\n\nLast.\n')
    expect(run(at(MD, 'Head'), deleteCaretBlock).md).toBe('First.\n\n- one\n- two\n- three\n\nLast.\n')
    expect(run(at('- only\n', 'only'), deleteCaretBlock, '- only\n').md.trim()).toBe('')
  })
  it('never merges blocks that sat one line break apart in the file', () => {
    const tight = 'Para0.\n\n## Head\nPara1.\n'
    expect(run(at(tight, 'Head'), deleteCaretBlock, tight).md).toBe('Para0.\n\nPara1.\n')
    const tight2 = '## Head\nPara1.\n\nPara2.\n'
    expect(run(at(tight2, 'Para2.'), moveCaretBlock(-1), tight2).md).toBe('## Head\n\nPara2.\n\nPara1.\n')
    const list = '- a\n\nPara1.\nPara2 line.\n'
    expect(run(at(list, 'Para1.'), moveCaretBlock(-1), list).md.startsWith('Para1.')).toBe(true)
  })
  it('keeps the blank line after the frontmatter when the first block changes', () => {
    const fm = '---\ntitle: x\n---\n\nFirst.\n\nSecond.\n'
    expect(run(at(fm, 'Second.'), moveCaretBlock(-1), fm).md).toBe('---\ntitle: x\n---\n\nSecond.\n\nFirst.\n')
    expect(run(at(fm, 'First.'), deleteCaretBlock, fm).md).toBe('---\ntitle: x\n---\n\nSecond.\n')
  })
  it('acts on the block itself, a divider too', () => {
    const md = 'Before.\n\n---\n\nAfter.\n'
    const s = at(md, 'Before.')
    const hr = { pos: s.doc.child(0).nodeSize, node: s.doc.child(1) }
    expect(hr.node.type.name).toBe('horizontal_rule')
    expect(run(s, deleteBlock(hr), md).md).toBe('Before.\n\nAfter.\n')
    expect(run(s, moveBlockBy(hr, -1), md).md).toBe('---\n\nBefore.\n\nAfter.\n')
  })
})

/** State with the fold plugin, the caret in `text`, and the sections under `folded` headings folded */
const foldedAt = (md: string, text: string, folded: string[]) => {
  const base = at(md, text)
  let s = EditorState.create({ doc: base.doc, selection: base.selection, plugins: [foldPlugin()] })
  s = s.apply(s.tr.setMeta(foldKey, { fold: folded.map((h) => blockPos(s, h)) }))
  return s
}
const FOLD_MD = 'Intro.\n\n## One\n\nBody one.\n\n## Two\n\nBody two.\n'

describe('block handles and folded sections', () => {
  it('moves a folded heading with its hidden section, and keeps it folded', () => {
    const s = foldedAt(FOLD_MD, 'Intro.', ['One'])
    const r = run(s, moveBlock(blockPos(s, 'One'), s.doc.content.size), FOLD_MD)
    expect(r.md).toBe('Intro.\n\n## Two\n\nBody two.\n\n## One\n\nBody one.\n')
    expect(foldKey.getState(r.state)?.folded).toEqual([blockPos(r.state, 'One')])
  })
  it('moves a block past a folded section, not into it', () => {
    const s = foldedAt(FOLD_MD, 'Two', ['One'])
    expect(run(s, moveCaretBlock(-1), FOLD_MD).md).toBe('Intro.\n\n## Two\n\n## One\n\nBody one.\n\nBody two.\n')
  })
  it('copies and deletes a folded section whole', () => {
    const s = foldedAt(FOLD_MD, 'Intro.', ['One'])
    const b = { pos: blockPos(s, 'One'), node: s.doc.nodeAt(blockPos(s, 'One'))! }
    expect(run(s, duplicateBlock(b), FOLD_MD).md).toBe('Intro.\n\n## One\n\nBody one.\n\n## One\n\nBody one.\n\n## Two\n\nBody two.\n')
    expect(run(s, deleteBlock(b), FOLD_MD).md).toBe('Intro.\n\n## Two\n\nBody two.\n')
  })
  it('refuses a drop outside the note', () => {
    const s = at(MD, 'First.')
    expect(run(s, moveBlock(0, s.doc.content.size + 5)).ok).toBe(false)
    expect(run(s, moveBlock(s.doc.content.size + 5, 0)).ok).toBe(false)
  })
})

describe('line endings', () => {
  it('a moved block in a CRLF note gets CRLF blank lines', () => {
    const md = 'One.\r\n\r\nTwo.\r\n\r\nThree.\r\n'
    const s = at(md, 'Three.')
    expect(run(s, moveCaretBlock(-1), md).md).toBe('One.\r\n\r\nThree.\r\n\r\nTwo.\r\n')
  })
})

describe('block ids', () => {
  const plugin = blockIdsPlugin()
  const ids = (s: EditorState) => {
    const set = plugin.getState(s)!
    return set.find().map((d) => s.doc.textBetween(d.from, d.to))
  }
  const fresh = (s: EditorState) => ids(EditorState.create({ doc: s.doc, plugins: [plugin] }))
  const start = (md: string) => EditorState.create({ doc: markdownToPM(schema, md).doc, plugins: [plugin] })

  it('marks ids after each edit exactly as a fresh read of the note would', () => {
    let s = start('One ^aa1\n\nTwo.\n\n^bb2\n\nThree ^cc3\n\n- item ^dd4\n')
    expect(ids(s)).toEqual(['^aa1', '^bb2', '^cc3'])
    const edits: ((s: EditorState) => EditorState)[] = [
      // Typing after an id: it's no longer the end of the line
      (x) => x.apply(x.tr.insertText(' more', blockPos(x, 'One') + 1 + 'One ^aa1'.length)),
      // An id typed at the end of a line
      (x) => x.apply(x.tr.insertText(' ^ee5', blockPos(x, 'Two.') + 1 + 'Two.'.length)),
      // Deleting a whole block that had one
      (x) => {
        const p = blockPos(x, '^bb2')
        return x.apply(x.tr.delete(p, p + x.doc.nodeAt(p)!.nodeSize))
      },
      // Joining two lines
      (x) => {
        const p = blockPos(x, 'Three')
        return x.apply(x.tr.join(p))
      },
      // Typing far away leaves the others alone
      (x) => x.apply(x.tr.insertText('Zero. ', 1)),
    ]
    for (const edit of edits) {
      s = edit(s)
      expect(ids(s)).toEqual(fresh(s))
    }
    expect(ids(s)).toEqual(['^cc3'])
  })
})
