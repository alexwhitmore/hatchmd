import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Fragment, Slice } from 'prosemirror-model'
import { markdownToPM, pmToMarkdown } from './bridge.ts'
import { createSchema } from './editor.ts'

const schema = createSchema()
const VAULT = join(import.meta.dirname, '../../../fixtures/demo-vault')
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.md') ? [p] : []
  })

const roundTrip = (md: string) => {
  const { doc, meta } = markdownToPM(schema, md)
  return pmToMarkdown(doc, meta)
}

describe('editor round-trip', () => {
  it.each(walk(VAULT).map((p) => [p.slice(VAULT.length + 1), p]))('%s is byte-identical through the editor', (_n, p) => {
    const md = readFileSync(p, 'utf8')
    expect(roundTrip(md)).toBe(md)
  })

  it.each([
    '- [ ] a\n- [x] b\n  - c\n',
    '> [!tip] Title\n> body\n',
    'text\nsoft break  \nhard break\n',
    '# H\npara right after heading\n',
    '1. one\n2. two\n\n\n\nfar away\n',
    '---\ntitle: x\n---\n\n# Body\n',
  ])('torture %#', (md) => {
    expect(roundTrip(md)).toBe(md)
  })
})

describe('editing through ProseMirror', () => {
  it('only rewrites the edited block', () => {
    const md = '*   odd   list\n\nFirst para\n\n```js\nx\n```\n'
    const { doc, meta } = markdownToPM(schema, md)
    // replace the text of the paragraph
    let pos = -1
    doc.forEach((n, off) => {
      if (n.type.name === 'paragraph') pos = off
    })
    const para = doc.nodeAt(pos)!
    const edited = doc.replace(pos + 1, pos + 1 + para.content.size, new Slice(Fragment.from(schema.text('Changed *text*')), 0, 0))
    expect(pmToMarkdown(edited, meta)).toBe('*   odd   list\n\nChanged \\*text\\*\n\n```js\nx\n```\n')
  })

  it("saves a mark Markdown can't write as its plain text", () => {
    const withUnderline = createSchema([{ name: 'underline', marks: { underline: { parseDOM: [{ tag: 'u' }], toDOM: () => ['u', 0] } } }])
    const { doc, meta } = markdownToPM(withUnderline, 'one two three\n')
    const edited = doc.type.create(
      null,
      withUnderline.nodes.paragraph!.create(null, [
        withUnderline.text('one '),
        withUnderline.text('two', [withUnderline.marks.underline!.create(), withUnderline.marks.strong!.create()]),
        withUnderline.text(' three'),
      ]),
    )
    expect(pmToMarkdown(edited, meta)).toBe('one **two** three\n')
  })

  it('new blocks get blank-line gaps and empty paragraphs are dropped', () => {
    const { doc, meta } = markdownToPM(schema, '# Title\nbody\n')
    const p = schema.nodes.paragraph!
    const next = doc.copy(doc.content.append(doc.type.schema.nodes.doc!.create(null, [p.create(), p.create(null, schema.text('added'))]).content))
    expect(pmToMarkdown(next, meta)).toBe('# Title\nbody\n\nadded\n')
  })
})

describe('editing next to untouched blocks (review medium findings)', () => {
  const editFirstParagraph = (md: string) => {
    const { doc, meta } = markdownToPM(schema, md)
    let pos = -1
    doc.forEach((n, off) => {
      if (pos === -1 && n.type.name === 'paragraph') pos = off
    })
    const para = doc.nodeAt(pos)!
    const edited = doc.replace(pos + 1 + para.content.size, pos + 1 + para.content.size, new Slice(Fragment.from(schema.text('X')), 0, 0))
    return pmToMarkdown(edited, meta)
  }
  it('keeps a single-newline gap between untouched blocks', () => {
    expect(editFirstParagraph('Para\n\n- a\n- b\n> quote right after list\n')).toBe('ParaX\n\n- a\n- b\n> quote right after list\n')
  })
  it('does not add a trailing newline the file never had', () => {
    expect(editFirstParagraph('no newline at end')).toBe('no newline at endX')
  })
  it('keeps inline raw constructs when editing', () => {
    expect(editFirstParagraph('Math $x^2$ and <b>html</b> and [^1]')).toBe('Math $x^2$ and <b>html</b> and [^1]X')
  })
})

describe('review M2, M3, L4', () => {
  it('unclosed fences do not grow across edit sessions', () => {
    let md = 'Para\n\n```\nunclosed\n'
    for (let i = 0; i < 3; i++) {
      const { doc, meta } = markdownToPM(schema, md)
      const p = doc.firstChild!
      const edited = doc.replace(1 + p.content.size, 1 + p.content.size, new Slice(Fragment.from(schema.text('!')), 0, 0))
      md = pmToMarkdown(edited, meta)
    }
    expect(md).toBe('Para!!!\n\n```\nunclosed\n')
  })
  it('list items that start with a block round-trip when edited elsewhere', () => {
    const md = 'Top\n\n- ```\n  code\n  ```\n- > quote\n'
    const { doc, meta } = markdownToPM(schema, md)
    const edited = doc.replace(1 + doc.firstChild!.content.size, 1 + doc.firstChild!.content.size, new Slice(Fragment.from(schema.text('X')), 0, 0))
    expect(pmToMarkdown(edited, meta)).toBe('TopX\n\n- ```\n  code\n  ```\n- > quote\n')
    // and the list itself re-serializes without a phantom empty line
    const list = doc.child(1)
    const roundTripList = pmToMarkdown(doc.type.create(null, [list.type.create({ ...list.attrs, src: '' }, list.content)]), { frontmatter: null, trailing: '\n' })
    expect(roundTripList).toBe('- ```\n  code\n  ```\n- > quote\n')
  })
  it('keeps CRLF line endings in edited blocks', () => {
    const md = 'one\r\ntwo\r\n\r\n- a\r\n- b\r\n'
    const { doc, meta } = markdownToPM(schema, md)
    const p = doc.firstChild!
    const edited = doc.replace(1 + p.content.size, 1 + p.content.size, new Slice(Fragment.from(schema.text('!')), 0, 0))
    expect(pmToMarkdown(edited, meta)).toBe('one\r\ntwo!\r\n\r\n- a\r\n- b\r\n')
  })
})

describe('review 2: notes without blocks', () => {
  it.each(['---\na: 1\n---\n\n', '---\ntags: [a]\n---\n\n\n', '\n\n', '  \n', ''])('%j round-trips', (md) => {
    expect(roundTrip(md)).toBe(md)
  })
})

describe('image widths', () => {
  it.each(['![Pic|300](a.png)\n', '![[a.png|300]]\n', '![[a.png|Site plan|480]]\n', '![Pic|center|300](a.png)\n', '![|right](a.png)\n', '![[a.png|center|480]]\n'])('%j round-trips', (md) => {
    expect(roundTrip(md)).toBe(md)
  })
  // Alex's bug: a picture made wider than it is came back at its own size after a reload
  it.each([
    ['![Pic](a.png)\n', { align: null, width: 900 }, '![Pic|900](a.png)\n'],
    ['![Pic|300](a.png)\n', { align: 'center', width: 300 }, '![Pic|center|300](a.png)\n'],
    ['![[a.png|right|480]]\n', { align: null, width: 1200 }, '![[a.png|1200]]\n'],
    ['![[a.png]]\n', { align: 'center', width: null }, '![[a.png|center]]\n'],
    // Aligning keeps Obsidian's width x height; a new width from a resize drops the height
    ['![[a.png|300x200]]\n', { align: 'center' }, '![[a.png|center|300x200]]\n'],
    ['![Alt|300x200](a.png)\n', { width: 340, height: null }, '![Alt|340](a.png)\n'],
    ['![center](a.png)\n', { width: 300 }, '![center|300](a.png)\n'],
  ] as const)('%j with a new label is written as %j', (md, change, want) => {
    const { doc, meta } = markdownToPM(schema, md)
    const node = doc.firstChild!.firstChild!
    const kind = node.type.name === 'image' ? 'alt' : 'alias'
    const value = formatImageLabel({ ...parseImageLabel(node.attrs[kind] as string | null, kind), ...change }, kind)
    const edited = doc.replace(1, 1 + node.nodeSize, new Slice(Fragment.from(node.type.create({ ...node.attrs, [kind]: value }, null, node.marks)), 0, 0))
    expect(pmToMarkdown(edited, meta)).toBe(want)
  })
})

import { formatImageLabel, parseImageLabel } from '@hatch/markdown'
describe('image labels', () => {
  it('reads Obsidian-style widths', () => {
    expect(parseImageLabel('Pic|300')).toEqual({ text: 'Pic', align: null, width: 300, height: null })
    expect(parseImageLabel('300')).toEqual({ text: '', align: null, width: 300, height: null })
    expect(parseImageLabel('300x200')).toEqual({ text: '', align: null, width: 300, height: 200 })
    expect(parseImageLabel('Trip 2024')).toEqual({ text: 'Trip 2024', align: null, width: null, height: null })
    expect(parseImageLabel('Plain')).toEqual({ text: 'Plain', align: null, width: null, height: null })
    expect(parseImageLabel(null)).toEqual({ text: '', align: null, width: null, height: null })
  })
  it('reads the alignment before the width', () => {
    expect(parseImageLabel('Pic|center|300')).toEqual({ text: 'Pic', align: 'center', width: 300, height: null })
    expect(parseImageLabel('|right|300')).toEqual({ text: '', align: 'right', width: 300, height: null })
    expect(parseImageLabel('center')).toEqual({ text: '', align: 'center', width: null, height: null })
    expect(parseImageLabel('Pic|right')).toEqual({ text: 'Pic', align: 'right', width: null, height: null })
    expect(parseImageLabel('Right side')).toEqual({ text: 'Right side', align: null, width: null, height: null })
  })
  it('keeps a Markdown alt that is just an alignment word as words', () => {
    expect(parseImageLabel('center', 'alt')).toEqual({ text: 'center', align: null, width: null, height: null })
    expect(parseImageLabel('|center', 'alt')).toEqual({ text: '', align: 'center', width: null, height: null })
    expect(parseImageLabel('left|300', 'alt')).toEqual({ text: '', align: 'left', width: 300, height: null })
    expect(formatImageLabel({ ...parseImageLabel('right', 'alt'), width: 300 }, 'alt')).toBe('right|300')
  })
  it('writes labels back the way they were read', () => {
    for (const [label, kind] of [
      ['Pic|center|300', 'alt'],
      ['|right|300', 'alt'],
      ['|300', 'alt'],
      ['Pic', 'alt'],
      ['center|300', 'alias'],
      ['Site plan|right', 'alias'],
      ['480', 'alias'],
      ['center|300x200', 'alias'],
      ['Pic|right|300x200', 'alt'],
    ] as const)
      expect(formatImageLabel(parseImageLabel(label, kind), kind)).toBe(label)
    expect(formatImageLabel({ text: 'Pic', align: 'left', width: null }, 'alt')).toBe('Pic')
    expect(formatImageLabel({ text: '', align: null, width: null }, 'alias')).toBe(null)
  })
})
