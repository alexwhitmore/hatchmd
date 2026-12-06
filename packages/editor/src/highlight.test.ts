import { describe, expect, it } from 'vitest'
import { EditorState, TextSelection } from 'prosemirror-state'
import { markdownToPM } from './bridge.ts'
import { createSchema } from './editor.ts'
import { copyKey, copyPlugin, highlightKey, highlightPlugin, type Highlighter } from './highlight.ts'

const schema = createSchema()
const start = (md: string) => EditorState.create({ doc: markdownToPM(schema, md).doc, plugins: [highlightPlugin()] })
const colored = (s: EditorState) =>
  highlightKey
    .getState(s)!
    .find()
    .map((d) => s.doc.textBetween(d.from, d.to))
/** Position of the first code block */
const codePos = (s: EditorState) => {
  let at = -1
  s.doc.descendants((n, pos) => {
    if (at < 0 && n.type.name === 'code_block') at = pos
    return at < 0
  })
  return at
}

describe('code highlighting in the editor', () => {
  it('uses a highlighter it is given, with the fence language as written', () => {
    const seen: string[] = []
    const words: Highlighter = (code, lang) => {
      seen.push(lang)
      return code.split(/(\s+)/).map((text) => ({ kind: /^\w+$/.test(text) ? 'keyword' : null, text }))
    }
    const s = EditorState.create({ doc: markdownToPM(schema, '```Made Up\nab cd\n```\n').doc, plugins: [highlightPlugin(words)] })
    expect(colored(s)).toEqual(['ab', 'cd'])
    expect(seen).toEqual(['Made Up'])
  })

  it("stops at the end of the block when a highlighter's pieces run past it", () => {
    const long: Highlighter = () => [{ kind: 'string', text: 'a'.repeat(50) }]
    const s = EditorState.create({ doc: markdownToPM(schema, '```js\nshort\n```\n\nnext').doc, plugins: [highlightPlugin(long)] })
    expect(colored(s)).toEqual([])
  })

  it('colors code blocks and leaves other text alone', () => {
    const s = start('const in text\n\n```ts\nconst x = 1\n```\n')
    expect(colored(s)).toEqual(['const', '1'])
  })

  it('recolors a block as you type in it', () => {
    let s = start('```ts\nconst x = 1\n```\n')
    s = s.apply(s.tr.insertText(' // note', s.doc.child(0).nodeSize - 1))
    expect(colored(s)).toEqual(['const', '1', '// note'])
  })

  it('drops colors when a block stops being code', () => {
    let s = start('```ts\nconst x = 1\n```\n')
    s = s.apply(s.tr.setBlockType(1, 2, schema.nodes.paragraph!))
    expect(colored(s)).toEqual([])
  })

  it('drops colors from code merged into a paragraph', () => {
    let s = start('Intro\n\n```ts\nconst x = 1\n```\n')
    const code = codePos(s)
    // Select from inside the paragraph to inside the code, and delete
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 3, code + 3)).deleteSelection())
    expect(s.doc.firstChild!.type.name).toBe('paragraph')
    expect(colored(s)).toEqual([])
  })

  it('follows a change of fence language', () => {
    let s = start('```\nconst x = 1\n```\n')
    expect(colored(s)).toEqual([])
    s = s.apply(s.tr.setNodeAttribute(codePos(s), 'lang', 'ts'))
    expect(colored(s)).toEqual(['const', '1'])
    s = s.apply(s.tr.setNodeMarkup(codePos(s), undefined, { ...s.doc.child(0).attrs, lang: 'chart' }))
    expect(colored(s)).toEqual([])
  })

  it('keeps typing fast in a big block', () => {
    const code = Array.from({ length: 1500 }, (_, i) => `const v${i} = call(${i}, 'x') // n`).join('\n')
    let s = start('```ts\n' + code + '\n```\n')
    const t = performance.now()
    for (let i = 0; i < 20; i++) s = s.apply(s.tr.insertText('a', 10))
    expect((performance.now() - t) / 20).toBeLessThan(60)
  })
})

describe('copy buttons on code blocks', () => {
  const two = 'Intro\n\n```ts\nconst a = 1\n```\n\nBetween\n\n```js\nlet b = 2\n```\n'
  const begin = (md: string) => EditorState.create({ doc: markdownToPM(schema, md).doc, plugins: [copyPlugin()] })
  const buttons = (s: EditorState) => copyKey.getState(s)!.find()
  /** Start positions of every code block's text */
  const starts = (s: EditorState) => {
    const out: number[] = []
    s.doc.descendants((n, pos) => {
      if (n.type.name === 'code_block') out.push(pos + 1)
      return !n.isTextblock
    })
    return out
  }
  const inPlace = (s: EditorState) => expect(buttons(s).map((d) => d.from)).toEqual(starts(s))

  it('gives every code block one', () => {
    const s = begin(two)
    expect(buttons(s)).toHaveLength(2)
    inPlace(s)
  })

  it('keeps them when the whole note is replaced in one step', () => {
    let s = begin(two)
    const next = markdownToPM(schema, two.replace('Between', 'Between, edited elsewhere')).doc
    s = s.apply(s.tr.replaceWith(0, s.doc.content.size, next.content))
    expect(buttons(s)).toHaveLength(2)
    inPlace(s)
  })

  it('keeps the same buttons while you type in a block', () => {
    let s = begin(two)
    const before = buttons(s).map((d) => d.spec as unknown)
    s = s.apply(s.tr.insertText('x', starts(s)[0]! + 3))
    s = s.apply(s.tr.insertText('y', starts(s)[0]))
    s = s.apply(s.tr.insertText('z', 2))
    const after = buttons(s).map((d) => d.spec as unknown)
    expect(after).toHaveLength(2)
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    inPlace(s)
  })

  it('follows a block that moves, appears or stops being code', () => {
    let s = begin(two)
    // Move the first code block to the end
    const from = starts(s)[0]! - 1
    const block = s.doc.nodeAt(from)!
    s = s.apply(s.tr.delete(from, from + block.nodeSize).insert(s.doc.content.size - block.nodeSize, block))
    expect(buttons(s)).toHaveLength(2)
    inPlace(s)
    s = s.apply(s.tr.setBlockType(starts(s)[0]!, starts(s)[0], schema.nodes.paragraph!))
    expect(buttons(s)).toHaveLength(1)
    inPlace(s)
    s = s.apply(s.tr.setBlockType(1, 1, schema.nodes.code_block!))
    expect(buttons(s)).toHaveLength(2)
    inPlace(s)
  })
})
