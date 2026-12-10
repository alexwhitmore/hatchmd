import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FrontmatterEditError, headingId, parseDocument, parseFrontmatter, parseInline, serializeBlock, serializeInline, serializeDocument, setFrontmatterField } from './index.ts'
import type { Inline } from './ast.ts'

const VAULT = join(import.meta.dirname, '../../../fixtures/demo-vault')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.md') ? [p] : []
  })
}

const TORTURE = [
  '',
  'plain',
  '\n\n\nleading blank lines\n\n\n',
  'trailing spaces   \nand  hard  break  \nhere',
  '# Heading #\n\nSetext\n===\n\nAnother\n---\n',
  '*   loose\n\n*   list\n\n\n*   items',
  '- [ ] todo\n- [X] Done with capital\n  - nested **bold**\n\t- tab nested',
  '1) paren\n2) ordered\n\n10. starts at ten\n11. next',
  '> quote\nlazy continuation\n> > nested quote',
  '> [!warning]- Folded *callout*\n> body',
  '~~~python\ncode with ``` inside\n~~~',
  '```\nunclosed fence',
  '$$\n\\int_0^1 x\\,dx\n$$',
  '<div align="center">\n  <b>html</b>\n</div>\n\nafter',
  'Links: [a](https://x.com "t"), <https://auto.link>, ![img](a b.png), [[Note#Head|alias]], ![[embed.png]]',
  'snake_case_words and *em* and __strong__ and \\*escaped\\* and ==mark== and ~~gone~~',
  'Windows\r\nline\r\nendings\r\n',
  'Tags #one #two/three',
  '---\ntitle: front\n---\nbody',
  '---\n---\n',
  '***\n___\n- - -',
  'a\n    indented code-ish line',
  'Unicode: café — 你好 🎉',
  '|a|b|\n|:-|:-:|\n|1|`x|y`|\n|esc \\| pipe|**b**|',
  'Name | Qty\n--- | ---:\nApples | 3',
]

describe('lossless round-trip', () => {
  it.each(walk(VAULT).map((p) => [p.slice(VAULT.length + 1), p]))('fixture %s', (_name, path) => {
    const src = readFileSync(path, 'utf8')
    expect(serializeDocument(parseDocument(src))).toBe(src)
  })

  it.each(TORTURE.map((s, i) => [i, s]))('torture case %i', (_i, src) => {
    expect(serializeDocument(parseDocument(src))).toBe(src)
  })
})

describe('parsing', () => {
  it('parses blocks and keeps gaps', () => {
    const doc = parseDocument('# Title\n\n\nPara one\nline two\n\n- a\n- b\n')
    expect(doc.blocks.map((b) => b.block.type)).toEqual(['heading', 'paragraph', 'list'])
    expect(doc.blocks[1]!.gap).toBe('\n\n\n')
    expect(doc.trailing).toBe('\n')
  })

  it('parses tasks and nesting', () => {
    const doc = parseDocument('- [ ] one\n- [x] two\n  - child')
    const list = doc.blocks[0]!.block
    expect(list.type).toBe('list')
    if (list.type !== 'list') return
    expect(list.items.map((i) => i.checked)).toEqual([false, true])
    expect(list.items[1]!.children[1]!.type).toBe('list')
  })

  it('parses callouts', () => {
    const b = parseDocument('> [!tip] Try it\n> Press K').blocks[0]!.block
    expect(b.type === 'quote' && b.callout).toEqual({ kind: 'tip', title: 'Try it', fold: '' })
  })

  it('parses wikilinks, embeds, marks', () => {
    const inl = parseInline('**bold [[Note|alias]]** ![[img.png]] `code`')
    expect(inl.map((n) => n.type)).toEqual(['text', 'wikilink', 'text', 'wikilink', 'text', 'text'])
    expect(inl[1]).toMatchObject({ target: 'Note', alias: 'alias', embed: false, marks: [{ type: 'strong' }] })
    expect(inl[3]).toMatchObject({ target: 'img.png', embed: true })
  })

  it('keeps snake_case literal', () => {
    expect(parseInline('a snake_case_name')).toEqual([{ type: 'text', text: 'a snake_case_name', marks: [] }])
  })

  it('parses frontmatter', () => {
    expect(parseFrontmatter('---\ntags: [a, b]\nrating: 5\nlist:\n  - x\n  - y\ndone: true\n---\n')).toEqual({
      tags: ['a', 'b'],
      rating: 5,
      list: ['x', 'y'],
      done: true,
    })
  })
})

describe('editing', () => {
  it('re-serializes only the changed block', () => {
    const src = '*   odd   spacing\n\nSome   text  \nmore\n'
    const doc = parseDocument(src)
    const para = doc.blocks[1]!.block
    if (para.type !== 'paragraph') throw new Error('Expected a paragraph')
    para.content = [{ type: 'text', text: 'Edited', marks: [] }]
    expect(serializeDocument(doc)).toBe('*   odd   spacing\n\nEdited\n')
  })

  it('serializes marks canonically', () => {
    const b = parseDocument('Some ***bold italic*** and [**link**](u) text').blocks[0]!.block
    expect(serializeBlock(b)).toBe('Some ***bold italic*** and [**link**](u) text')
  })

  it('escapes literal markdown characters', () => {
    expect(serializeBlock({ type: 'paragraph', content: [{ type: 'text', text: '# not a heading *star* [x]', marks: [] }] })).toBe('\\# not a heading \\*star\\* \\[x\\]')
  })

  it('serializes lists and tasks', () => {
    expect(
      serializeBlock({
        type: 'list',
        ordered: false,
        start: 1,
        marker: '-',
        tight: true,
        items: [
          { checked: true, children: [{ type: 'paragraph', content: [{ type: 'text', text: 'done', marks: [] }] }] },
          { checked: null, children: [{ type: 'paragraph', content: [{ type: 'text', text: 'plain', marks: [] }] }] },
        ],
      }),
    ).toBe('- [x] done\n- plain')
  })
})

describe('tables', () => {
  it('parses alignment and cells', () => {
    const b = parseDocument('| A | B | C |\n| :-- | :-: | --: |\n| 1 | 2 |').blocks[0]!.block
    expect(b.type).toBe('table')
    if (b.type !== 'table') return
    expect(b.align).toEqual(['left', 'center', 'right'])
    expect(b.rows[1]!.length).toBe(3)
  })
  it("keeps a wikilink's pipe inside its cell", () => {
    const b = parseDocument('| A | B |\n| - | - |\n| [[Page|label]] | `a|b` |').blocks[0]!.block
    if (b.type !== 'table') throw new Error('not a table')
    expect(b.rows[1]!.length).toBe(2)
    expect(b.rows[1]![0]![0]).toMatchObject({ type: 'wikilink', alias: 'label' })
  })
  it('serializes a canonical pipe table and escapes pipes', () => {
    const b = parseDocument('A|B\n-|-:\nx \\| y|2').blocks[0]!.block
    expect(serializeBlock(b)).toBe('| A | B |\n| --- | ---: |\n| x \\| y | 2 |')
  })
})

const widthsOf = (src: string) => {
  const b = parseDocument(src).blocks[0]!.block
  return b.type === 'table' ? b.widths : 'not a table'
}
const textCell = (t: string) => [{ type: 'text' as const, text: t, marks: [] }]
describe('table column widths', () => {
  it('reads widths from the dashes Hatch writes', () => {
    expect(widthsOf('| A | B |\n| ---- | ------------ |\n| 1 | 2 |')).toEqual([4, 12])
    expect(widthsOf('| A | B | C |\n| :---- | :---: | ------: |')).toEqual([4, 3, 6])
  })
  it('reads no widths when every column has the same dashes', () => {
    expect(widthsOf('| A | B |\n| --- | --- |')).toBeUndefined()
  })
  it('reads no widths from a table a formatter lined up', () => {
    expect(widthsOf('| Name  | Notes |\n| ----- | ----- |\n| a     | b     |')).toBeUndefined()
    expect(widthsOf('| Name | Description |\n| ---- | ----------- |\n| a    | b           |')).toBeUndefined()
    // Lined up by display width: a wide character takes two
    expect(widthsOf('| 名前 | Notes |\n| ---- | ----- |')).toBeUndefined()
  })
  it('reads no widths from other hand-written layouts', () => {
    expect(widthsOf('| Feature | Description |\n|------------|-------------|')).toBeUndefined()
    expect(widthsOf('| A | B |\n| :-: | ------- |')).toBeUndefined()
    expect(widthsOf('| A | B |\n| - | ------- |')).toBeUndefined()
    expect(widthsOf('|  A | B |\n| --- | ------- |')).toBeUndefined()
  })
  it('gives columns past the dashes the average width', () => {
    expect(widthsOf('| A | B |\n| ---- | -------- |\n| 1 | 2 | 3 |')).toEqual([4, 8, 6])
  })
  it('writes widths as dashes and reads them back', () => {
    const src = '| A | B |\n| ---- | ------------ |\n| 1 | 2 |'
    expect(serializeBlock(parseDocument(src).blocks[0]!.block)).toBe(src)
    const aligned = '| A | B |\n| :---- | ------: |'
    expect(serializeBlock(parseDocument(aligned).blocks[0]!.block)).toBe(aligned)
  })
  it('writes even widths as plain dashes', () => {
    expect(serializeBlock({ type: 'table', align: [null, null], rows: [[[], []]], widths: [5, 5] })).toBe('|  |  |\n| --- | --- |')
  })
  it("never writes widths that would read back as a formatter's padding", () => {
    const out = serializeBlock({ type: 'table', align: [null, null], rows: [[textCell('abc'), textCell('abcdef')]], widths: [3, 6] })
    expect(out).toBe('| abc | abcdef |\n| --- | ------- |')
    expect(widthsOf(out)).toEqual([3, 7])
  })
})

describe('serializer stability', () => {
  const sources = [...walk(VAULT).map((p) => readFileSync(p, 'utf8')), ...TORTURE]
  it.each(sources.map((s, i) => [i, s]))('re-parsing serialized blocks gives the same AST (%i)', (_i, src) => {
    for (const { block } of parseDocument(src).blocks) {
      const again = parseDocument(serializeBlock(block)).blocks.map((b) => b.block)
      expect(again).toEqual([block])
    }
  })
})

describe('setFrontmatterField', () => {
  it('adds, replaces and removes a key without touching others', () => {
    const raw = '---\ntags:\n  - a\n  - b\nstatus: draft # keep this comment\n---\n'
    const withIcon = setFrontmatterField(raw, 'icon', '🏔️')
    expect(withIcon).toBe('---\ntags:\n  - a\n  - b\nstatus: draft # keep this comment\nicon: "🏔️"\n---\n')
    expect(setFrontmatterField(withIcon, 'tags', ['x'])).toBe('---\ntags:\n  - x\nstatus: draft # keep this comment\nicon: "🏔️"\n---\n')
    expect(setFrontmatterField(withIcon, 'icon', undefined)).toBe(raw)
    expect(setFrontmatterField(null, 'cover', 'a.png')).toBe('---\ncover: a.png\n---\n')
    expect(setFrontmatterField('---\ncover: a.png\n---\n', 'cover', undefined)).toBeNull()
  })

  it('writes dates bare, so they stay dates, and quotes text that only starts like one', () => {
    expect(setFrontmatterField(null, 'due', '2026-12-05')).toBe('---\ndue: 2026-12-05\n---\n')
    expect(setFrontmatterField(null, 'due', '2026-12-05T09:30')).toBe('---\ndue: 2026-12-05T09:30\n---\n')
    expect(setFrontmatterField(null, 'code', '2026-12-05 draft')).toBe('---\ncode: "2026-12-05 draft"\n---\n')
    expect(parseFrontmatter('---\ndue: 2026-12-05T09:30\n---\n')).toEqual({ due: '2026-12-05T09:30' })
  })
})

describe('editing never mangles constructs Hatch does not model (review H4/H5)', () => {
  // Simulate a user typing "X" at the end of the block, then saving
  const appendX = (src: string) => {
    const doc = parseDocument(src)
    const b = doc.blocks[0]!.block
    if (b.type === 'paragraph') b.content.push({ type: 'text', text: 'X', marks: [] })
    else if (b.type === 'table') b.rows[0]![0]!.push({ type: 'text', text: 'X', marks: [] })
    return serializeDocument(doc)
  }
  it.each([
    'See [docs][r] and[^1].',
    'Press <kbd>Ctrl</kbd> then <span class="a">go</span>',
    'text <!-- note --> more',
    'Area $\\pi r^2$ and $a_1 * b_2$',
    'Shortcut [ref] link and [text][] too',
    'Inline $$a$$ and $$b$$ display',
    'Nested [[Note [draft]]] link',
  ])('%s', (src) => {
    expect(appendX(src)).toBe(src + 'X')
  })

  it('keeps definitions and indented code as their own blocks', () => {
    const src = 'Para [ref].\n\n[ref]: https://x.example "T"\n[^1]: A footnote\n\n    indented code\n    more code\n'
    const doc = parseDocument(src)
    expect(doc.blocks.map((b) => b.block.type + (b.block.type === 'raw' ? ':' + b.block.kind : ''))).toEqual(['paragraph', 'raw:def', 'raw:indent'])
    expect(serializeDocument(doc)).toBe(src)
    expect(appendX(src).startsWith('Para [ref].X\n\n[ref]: https://x.example "T"')).toBe(true)
  })

  it('does not drop table cells beyond the header width', () => {
    expect(appendX('| a | b |\n|---|---|\n| x | y | z |')).toBe('| aX | b |  |\n| --- | --- | --- |\n| x | y | z |')
  })

  it('escapes typed dollar pairs so they are not read as math', () => {
    expect(serializeBlock({ type: 'paragraph', content: [{ type: 'text', text: 'costs $5 or $6', marks: [] }] })).toBe('costs \\$5 or $6')
  })
})

describe('review L3', () => {
  it('removing a key removes its list items, even with colons', () => {
    expect(setFrontmatterField('---\nsources:\n- https://a.com\n- https://b.com\ntitle: x\n---\n', 'sources', undefined)).toBe('---\ntitle: x\n---\n')
  })
})

describe('setFrontmatterField refuses values it would damage (bases review 1)', () => {
  const fm = (body: string) => `---\n${body}\n---\n`
  it('allows simple values and lists', () => {
    expect(setFrontmatterField(fm('a: 1\nb:\n  - x\n  - y'), 'b', ['z'])).toBe(fm('a: 1\nb:\n  - z'))
    expect(setFrontmatterField(fm('a: 1'), 'new', 'v')).toBe(fm('a: 1\nnew: v'))
    expect(setFrontmatterField(fm('a: [1, 2]'), 'a', 3)).toBe(fm('a: 3'))
  })
  it('refuses block text, nested maps and wrapped values', () => {
    for (const body of ['s: |\n  one\n\n  two', 'author:\n  name: Ann\n  url: x', 'd: first\n  second', 'l:\n  - name: x', 's: >-\n  folded']) {
      expect(() => setFrontmatterField(fm(body), body.split(':')[0]!, 'x'), body).toThrow(FrontmatterEditError)
    }
  })
})

describe('heading ids', () => {
  it('match across scripts and punctuation', () => {
    expect(headingId('Part <one>: The Start!')).toBe('part-one-the-start')
    expect(headingId('Café au lait')).toBe('cafe-au-lait')
    expect(headingId('見出し 2')).toBe('見出し-2')
    expect(headingId('ガイド')).toBe('ガイド')
    expect(headingId('हिन्दी भाषा')).toBe('हिन्दी-भाषा')
    expect(headingId('한국어')).toBe('한국어')
    expect(headingId('!!!')).toBe('section')
  })
})

describe('writing marks', () => {
  it('bold italic followed by a bold link closes both, so it reads back the same', () => {
    const nodes: Inline[] = [
      { type: 'text', text: 'x', marks: [{ type: 'strong' }, { type: 'em' }] },
      { type: 'text', text: 'y', marks: [{ type: 'strong' }, { type: 'link', href: 'u' }] },
    ]
    const marks = (xs: Inline[]) =>
      xs.map((x) =>
        x.type === 'text'
          ? `${x.text}:${x.marks
              .map((m) => m.type)
              .sort()
              .join('+')}`
          : x.type,
      )
    expect(marks(parseInline(serializeInline(nodes)))).toEqual(marks(nodes))
  })
})

describe('hostile text', () => {
  it('a failed scan past a backtick inside a link still lets later emphasis close', () => {
    const em = (s: string) =>
      parseInline(s)
        .filter((x) => x.type === 'text' && x.marks.some((m) => m.type === 'em'))
        .map((x) => (x as { text: string }).text)
    expect(em('5 *3 [x`y](u) then *em* and c').length).toBeGreaterThan(0)
  })

  it('a code span inside link text runs past the ] as CommonMark reads it', () => {
    const code = parseInline('5 *3 [x`y](u) then *em* and `c`').filter((x) => x.type === 'text' && x.marks.some((m) => m.type === 'code'))
    expect(code.map((x) => (x as { text: string }).text)).toEqual(['y](u) then *em* and '])
  })

  // Each of these took 4 to 30 seconds at this size before scans remembered where they failed
  it.each(['![[', '_a ', '*a ', '**a ', '==a ', '~~a ', '[a][', '[', '[[a]', '`a', '<a ', '$a '])('parses 30,000 of %j quickly', (unit) => {
    const src = unit.repeat(30_000)
    const start = performance.now()
    const out = parseInline(src)
    expect(performance.now() - start).toBeLessThan(2000)
    expect(out.length).toBeGreaterThan(0)
  })

  it('caps how deep lists and quotes nest, and still writes the note back as it was', () => {
    for (const src of ['>'.repeat(3000) + ' a', '- '.repeat(2000) + 'x', Array.from({ length: 300 }, (_, i) => '  '.repeat(i) + '- x').join('\n')]) {
      const doc = parseDocument(src)
      expect(serializeDocument(doc)).toBe(src)
    }
  })
})

describe('property names', () => {
  it('quotes a name that would change the YAML, so it can never add lines', () => {
    expect(setFrontmatterField(null, 'my: key', 'v')).toBe('---\n"my: key": v\n---\n')
    expect(setFrontmatterField(null, '#k', 'v')).toBe('---\n"#k": v\n---\n')
    expect(setFrontmatterField(null, 'a\nevil: 1', 'v')).toBe('---\n"a\\nevil: 1": v\n---\n')
    expect(setFrontmatterField(null, 'due date', 'v')).toBe('---\ndue date: v\n---\n')
    // A quoted name is found again to change it
    expect(setFrontmatterField('---\n"my: key": v\n---\n', 'my: key', 'w')).toBe('---\n"my: key": w\n---\n')
    expect(parseFrontmatter('---\n"my: key": v\n---\n')).toEqual({ 'my: key': 'v' })
    expect(() => setFrontmatterField(null, ' ', 'v')).toThrow()
  })

  it('replaces a whole list, blank lines between items included', () => {
    expect(setFrontmatterField('---\ntags:\n- a\n\n- b\ntitle: t\n---\n', 'tags', ['c'])).toBe('---\ntags:\n  - c\ntitle: t\n---\n')
  })
})

describe('soft breaks', () => {
  it('keeps a link that wraps onto the next line one link', () => {
    for (const src of ['we have a [code of\nconduct](http://c.org/) that applies', 'a **b\nc** d', 'a *b*\nc', 'a [b](u)\nc', '*a\nb* c', '[a\n**b**](u)'])
      expect(serializeBlock(parseDocument(src).blocks[0]!.block)).toBe(src)
  })
})
