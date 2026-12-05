// Round-trip fuzzing. The promise "never rewrite a file the user didn't
// change" is the one most likely to break silently, so these tests throw
// random Markdown at the parser and check it holds:
//
// 1. Parsing then writing any document gives back the same bytes.
// 2. Writing a block in Hatch's style, then reading and writing it again,
//    changes nothing (no drift on each save).
// 3. Editing one block leaves every other block's bytes alone.
//
// Runs are seeded, so a failure names a seed that reproduces it:
//   HATCH_FUZZ_SEED=1234 npx vitest run packages/markdown/src/fuzz.test.ts
// More runs: HATCH_FUZZ_RUNS=20000
import { describe, expect, it } from 'vitest'
import { canonicalize, canSetField, parseDocument, parseFrontmatter, serializeBlock, serializeDocument, setFrontmatterField, type FrontmatterValue } from './index.ts'
import { forAll, type Rng } from './fuzz.ts'

/** Plain words, for the stable-save check */
const PLAIN = ['note', 'Hatch', 'café', '日本語', 'a_b_c', 'emoji 🙂', 'C#', '#tag', 'snake_case', 'two words', 'end.', 'https://example.com/a', '$5', '1.']
/** Words with Markdown's own characters in them */
const TRICKY = [
  'note',
  'Hatch',
  'café',
  '日本語',
  'a_b_c',
  'x*y',
  '2*3',
  'emoji 🙂',
  'tab\there',
  '$5',
  'C#',
  '#tag',
  '<b>',
  '&amp;',
  '\\',
  '|',
  '~~',
  '==',
  '^',
  '[x]',
  'https://example.com/a_(b)',
  'snake_case',
  '1.',
  '-',
  '+',
  '>',
]
const INLINE = [
  (r: Rng) => r.pick(words()),
  (r: Rng) => `**${r.pick(words())}**`,
  (r: Rng) => `*${r.pick(words())}*`,
  (r: Rng) => `_${r.pick(words())}_`,
  (r: Rng) => `\`${r.pick(words())}\``,
  (r: Rng) => `~~${r.pick(words())}~~`,
  (r: Rng) => `==${r.pick(words())}==`,
  (r: Rng) => `[[${r.pick(['Note', 'Folder/Note', 'Note#Head', 'Note#^abc'])}${r.next() < 0.3 ? '|alias' : ''}]]`,
  (r: Rng) => `![[${r.pick(['img.png', 'Note', 'Note#^id'])}]]`,
  (r: Rng) => `[${r.pick(words())}](${r.pick(['u', 'https://x.example', '<a b>', 'a "t"'])})`,
  (r: Rng) => `![alt](${r.pick(['i.png', 'https://x.example/i.png'])})`,
  (r: Rng) => `$${r.pick(['x^2', 'a_1', '\\pi'])}$`,
  (r: Rng) => `<span>${r.pick(words())}</span>`,
  (r: Rng) => `[^${r.int(3)}]`,
  (r: Rng) => r.pick(['  \n', '\\\n', '\n']),
  (r: Rng) => r.pick(spaced ? ['('] : ['**', '*', '_', '`', '[', ']', '(', ')', '!', '[[', ']]']),
]

// The stable-save check sets `spaced`: plain words, and a space between pieces
let spaced = false
const words = () => (spaced ? PLAIN : TRICKY)
function inline(r: Rng): string {
  let out = ''
  const n = 1 + r.int(6)
  for (let i = 0; i < n; i++) out += (i ? r.pick(spaced ? [' ', '  '] : [' ', '', '  ']) : '') + r.pick(INLINE)(r)
  return out.replace(/^\s+/, '').replace(/\n+$/, '') || 'text'
}
const line = (r: Rng) => inline(r).replace(/\n/g, ' ')

const BLOCKS = [
  (r: Rng) => inline(r),
  (r: Rng) => `${'#'.repeat(1 + r.int(6))}${r.pick([' ', '  '])}${line(r)}${r.pick(['', ' #', ' ##'])}`,
  (r: Rng) => `${line(r)}\n${r.pick(['===', '---', '=', '-----'])}`,
  (r: Rng) => {
    const fence = r.pick(['```', '~~~', '````'])
    return `${fence}${r.pick(['', 'js', 'ts title="x"', 'mermaid', 'chart'])}\n${r.pick(['', 'a = 1', 'x\n\n  y', '```', '---'])}\n${fence}`
  },
  (r: Rng) => `$$\n${r.pick(['x^2', 'a\nb'])}\n$$`,
  (r: Rng) => r.pick(['---', '***', '___', '- - -', '* * *']),
  (r: Rng) => `> ${line(r)}${r.next() < 0.5 ? `\n> ${line(r)}` : ''}${r.next() < 0.3 ? '\n>\n> more' : ''}`,
  (r: Rng) => `> [!${r.pick(['note', 'tip', 'warning', 'NOTE'])}]${r.pick(['', '-', '+'])}${r.pick(['', ' Title'])}\n> ${line(r)}`,
  (r: Rng) => {
    const marker = r.pick(['-', '*', '+', '1.', '1)', '3.'])
    const ordered = /\d/.test(marker)
    const n = 1 + r.int(4)
    const gap = r.next() < 0.3 ? '\n\n' : '\n'
    const items: string[] = []
    for (let i = 0; i < n; i++) {
      const m = ordered ? `${Number.parseInt(marker, 10) + i}${marker.slice(-1)}` : marker
      const task = r.next() < 0.3 ? r.pick(['[ ] ', '[x] ', '[X] ']) : ''
      const pad = ' '.repeat(m.length + 1)
      const child = r.next() < 0.25 ? `\n${pad}${r.pick(['- nested', '1. nested', '> quoted', `\`\`\`\n${pad}code\n${pad}\`\`\``])}` : ''
      items.push(`${m}${r.pick([' ', ' ', '   '])}${task}${line(r)}${child}`)
    }
    return items.join(gap)
  },
  (r: Rng) => {
    const cols = 1 + r.int(4)
    const row = () => `| ${Array.from({ length: cols }, () => r.pick(['a', 'b c', '`x|y`', 'x\\|y', '**b**', '', '[[N|a]]'])).join(' | ')} |`
    const delim = `|${Array.from({ length: cols }, () => r.pick(['---', ':---', '---:', ':---:', '-----', '-'])).join('|')}|`
    return [row(), delim, ...Array.from({ length: r.int(3) }, row)].join('\n')
  },
  (r: Rng) => r.pick(['<div>\nhtml\n</div>', '<!-- comment -->', '<details>\n<summary>S</summary>\n\nBody\n\n</details>']),
  (r: Rng) => r.pick(['[ref]: https://x.example "T"', '[^1]: Footnote text', '    indented code\n    more']),
  (r: Rng) => `![[${r.pick(['Note', 'Books.base', 'clip.mp4'])}]]`,
  (r: Rng) => `${line(r)} ^${r.pick(['abc', 'id-1'])}`,
]

/** A random note, with the odd bits real files have: CRLF, trailing spaces, tabs, missing final newline */
function randomNote(r: Rng): string {
  const parts: string[] = []
  if (r.next() < 0.3) parts.push(`---\n${r.pick(['tags: [a, b]', 'title: "x: y"', 'list:\n  - a\n  - b', ''])}\n---`)
  const n = 1 + r.int(7)
  for (let i = 0; i < n; i++) {
    let b = r.pick(BLOCKS)(r)
    if (r.next() < 0.1) b += r.pick([' ', '  ', '\t'])
    parts.push(b)
  }
  let text = ''
  for (const [i, p] of parts.entries()) text += (i ? r.pick(['\n\n', '\n', '\n\n\n', '\n \n']) : r.pick(['', '', '\n'])) + p
  text += r.pick(['', '\n', '\n', '\n\n'])
  if (r.next() < 0.1) text = text.replace(/\n/g, '\r\n')
  return text
}

describe('markdown round-trip fuzz', () => {
  it('parse then write gives back the same bytes', () => {
    forAll(randomNote, (src) => {
      expect(serializeDocument(parseDocument(src))).toBe(src)
    })
  })

  // Known gaps, listed in docs/plans/backlog.md: emphasis right next to other
  // emphasis (`*a***b**`), where the delimiter runs merge, and Markdown's own
  // characters typed inside emphasis (`~~a~~b~~` struck). Either can read back
  // differently after an edit. This check uses plain, spaced text until then.
  it("writing a block in Hatch's style is stable on the next save", () => {
    spaced = true
    forAll(randomNote, (src) => {
      for (const { block } of parseDocument(src).blocks) {
        const once = serializeBlock(block)
        expect(canonicalize(once)).toBe(once)
      }
    })
    spaced = false
  })

  it('editing one paragraph leaves every other block as it was', () => {
    forAll(randomNote, (src) => {
      const doc = parseDocument(src)
      const at = doc.blocks.findIndex((b) => b.block.type === 'paragraph')
      const target = doc.blocks[at]?.block
      if (target?.type !== 'paragraph') return
      target.content.push({ type: 'text', text: ' edited', marks: [] })
      const before = parseDocument(src)
      const after = parseDocument(serializeDocument(doc))
      expect(after.blocks.length).toBe(before.blocks.length)
      const others = (d: typeof before) => d.blocks.filter((_, i) => i !== at).map((b) => b.src)
      expect(others(after)).toEqual(others(before))
    })
  })

  it('setting one frontmatter field leaves the other fields as they were', () => {
    const FIELDS = [
      'title: "x: y"',
      'tags: [a, b]',
      'tags:\n  - a\n  - b',
      'rating: 5',
      'done: true',
      'note: |\n  block\n  text',
      'when: 2026-12-01',
      'empty:',
      'nested:\n  a: 1',
      "q: 'it''s'",
      'url: https://x.example/a#b',
    ]
    const VALUES: (FrontmatterValue | undefined)[] = [
      undefined,
      'new',
      'a: b',
      7,
      false,
      ['x', 'y z'],
      [],
      '',
      'line\nbreak',
      'say "hi"',
      'back\\slash',
      "it's",
      '#tag',
      '- x',
      'true',
      '12',
      ['a, b', '"q"'],
      '2026-12-01',
    ]
    forAll(
      (r) => {
        const fields = Array.from({ length: 1 + r.int(4) }, () => r.pick(FIELDS))
        const unique = fields.filter((f, i) => fields.findIndex((g) => g.split(':')[0] === f.split(':')[0]) === i)
        return { raw: `---\n${unique.join('\n')}\n---\n`, key: r.pick([...unique.map((f) => f.split(':')[0]!), 'fresh']), value: r.pick(VALUES) }
      },
      ({ raw, key, value }) => {
        if (!canSetField(raw, key)) return
        const before = parseFrontmatter(raw)
        const after = parseFrontmatter(setFrontmatterField(raw, key, value))
        const expected = { ...before }
        if (value === undefined) delete expected[key]
        else expected[key] = value
        expect(after).toEqual(expected)
      },
    )
  })
})
