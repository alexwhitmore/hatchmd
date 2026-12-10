/*
This oracle owns what Hatch writes when a paragraph changes: the Markdown
that `serializeInline` makes from the editor's runs of text, and how
`parseInline` reads it back. It owns `src/inlineWrite.ts#serializeInline`.

```ts
serializeInline([em('note'), strong('!')]) // → '_note_**!**', not '*note***!**', which reads as *note* and two stars
serializeInline([strong('a '), strong+link('b')]) // → '**a [b](u)**': the link sits inside the bold
serializeInline([plain('wow!'), link('x')]) // → 'wow\![x](u)': not a picture
parseInline('[`a]`](u)') // → one link whose text is the code `a]`: code binds tighter than brackets
```

Every time a person edits a paragraph, Hatch writes that paragraph again
from the editor's runs: text with marks (bold, italic, struck, highlighted,
code, a link). Two runs that sit side by side are where it goes wrong.
`*note*` then `**!**` is `*note***!**`, five stars in a row that every
reader pairs up differently from how they were meant. Bold that runs over
two links has to open outside them, or its space can't open. A run of `~`
inside a struck word adds to the `~~` around it. A `!` before a link makes
it a picture. And a code span inside a link's text can hold a `]`.

The laws. For every list of runs (text from an alphabet heavy in Markdown's
own characters, any mix of bold, italic, struck, highlighted, code and
links, wikilinks between them), `parseInline` reads `serializeInline`'s
output back as the same text, with the same marks on every character that
isn't a space (inlineWrite.ts: "Serialize flat inline runs back to Markdown";
AGENTS.md: "never rewrite a file the user didn't change", so a changed
paragraph must still mean what the editor showed). For the same runs
without the Hatch-only marks (highlight, wikilinks), a CommonMark reader
with GFM strikethrough reads the output the same way (the README promises
"Obsidian compatible": the vault is read by other apps).

How the oracle knows: the model is the runs themselves, spelled out one
character at a time with each character's marks. The second law's reader is
`markdown-it`, an independent CommonMark implementation. The driver records
what each reader returns.

Limits: whether a space is bold, italic or struck is not checked: the writer
moves spaces at the edge of those marks outside them, as Markdown editors
do, because `** a**` isn't bold to any reader. Runs CommonMark can't write
are not generated: a bold, italic or struck run whose first or last
character is punctuation (code and link edges count) right against a letter
or digit outside it, as in `**(a)**b`, where the closing stars can't close.
Nor is a mark that starts or ends at a line break, or bold and italic
starting or ending together inside a word (`a***b*`),
which CommonMark pairs by its rule of three. A literal `*` or `_` right at the edge of a bold, italic or struck run is
not generated either: it joins the token's run of stars, and Hatch's reader
pairs such runs more loosely than CommonMark (see the reader limit below).
Hard breaks, pictures, raw HTML and math are not generated.

Reader limit, found by this oracle and left open: Hatch's reader pairs runs
of stars more loosely than CommonMark's delimiter rules (`*a***b**` and
`*3 [x](u) then *em*` read differently), so a file another app wrote can
show different emphasis in Hatch. The writer never produces those spellings.
*/

import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import MarkdownIt from 'markdown-it'
import type { Inline, Mark } from './ast.ts'
import { parseInline } from './inline.ts'
import { serializeInline } from './inlineWrite.ts'

/** Marks a run can carry. Links are told apart by where they point */
const MARKS = ['strong', 'em', 'strike', 'highlight', 'code', 'link u', 'link v'] as const
type MarkName = (typeof MARKS)[number]
/** Marks that can't start or end on a space or on punctuation next to a letter */
const FLANKED = new Set<string>(['strong', 'em', 'strike', 'highlight'])

const toMark = (m: MarkName): Mark => (m.startsWith('link') ? { type: 'link', href: m.slice(5) } : ({ type: m } as Mark))
const markName = (m: Mark): string => (m.type === 'link' ? `link ${m.href}` : m.type)

type Run = { kind: 'text'; text: string; marks: MarkName[] } | { kind: 'wiki'; target: string; marks: MarkName[] } | { kind: 'soft' }
type Word = { w: string; marks: MarkName[] }
/** Runs as the editor holds them, or whole words that each carry marks */
type History = { runs: Run[] } | { words: Word[] }

/** One character and its marks; a wikilink is one character too */
type Cell = { c: string; marks: string }

/** The runs spelled out, a cell per character, spaces without the marks the writer moves off them */
function cells(nodes: Inline[]): Cell[] {
  const out: Cell[] = []
  for (const n of nodes) {
    if (n.type === 'softBreak' || n.type === 'hardBreak') {
      out.push({ c: '\n', marks: '' })
      continue
    }
    const names = n.marks.map(markName)
    const key = (space: boolean) =>
      names
        .filter((m) => !(space && FLANKED.has(m) && !names.includes('code')))
        .sort()
        .join(',')
    if (n.type === 'text') for (const c of n.text) out.push({ c, marks: key(/\s/.test(c)) })
    else if (n.type === 'wikilink') out.push({ c: `[[${n.target}]]`, marks: key(false) })
    else out.push({ c: `![${n.alt}](${n.src})`, marks: key(false) })
  }
  return out
}

const oneLink = (ms: MarkName[]) => ms.filter((m, i) => !(m.startsWith('link') && ms.findIndex((x) => x.startsWith('link')) !== i)).map(toMark)
/** Words become runs with a space between each two, carrying the marks both sides share, as a person formats prose */
const runsOf = (h: History): Run[] =>
  'runs' in h
    ? h.runs
    : h.words.flatMap(({ w, marks: ms }, i): Run[] => {
        const prev = h.words[i - 1]?.marks ?? []
        const word: Run = { kind: 'text', text: w, marks: ms }
        return i ? [{ kind: 'text', text: ' ', marks: prev.filter((m) => m !== 'code' && ms.includes(m)) }, word] : [word]
      })
const nodesOf = (h: History): Inline[] =>
  runsOf(h).map((r): Inline =>
    r.kind === 'soft'
      ? { type: 'softBreak' }
      : r.kind === 'wiki'
        ? { type: 'wikilink', target: r.target, embed: false, marks: oneLink(r.marks) }
        : { type: 'text', text: r.text, marks: oneLink(r.marks) },
  )

const ALNUM = /[\p{L}\p{N}]/u
/**
 * Whether CommonMark can write these runs at all: every edge of a bold, italic
 * or struck run that has punctuation on its inside (a code span or a link's
 * bracket is punctuation there) needs a space or punctuation on its outside
 */
function expressible(h: History): boolean {
  const nodes = nodesOf(h)
  type Edge = { c: string; marks: string[] }
  const flat: Edge[] = []
  nodes.forEach((n, i) => {
    // A line break inside a run carries the marks on both sides of it, as the writer keeps them open
    const around = (j: number) => {
      const x = nodes[j]
      return x && x.type !== 'softBreak' && x.type !== 'hardBreak' ? x.marks.map(markName) : []
    }
    if (n.type === 'softBreak') flat.push({ c: '\n', marks: around(i - 1).filter((m) => around(i + 1).includes(m)) })
    else if (n.type === 'hardBreak') flat.push({ c: '\n', marks: [] })
    else if (n.type === 'text') for (const c of n.text) flat.push({ c, marks: n.marks.map(markName) })
    else flat.push({ c: '[', marks: n.marks.map(markName) })
  })
  const punct = (e: Edge | undefined, other: Edge | undefined) => {
    if (!e) return false
    if (e.marks.includes('code') && !other?.marks.includes('code')) return true
    if (e.marks.some((m) => m.startsWith('link') && !other?.marks.includes(m))) return true
    return !ALNUM.test(e.c) && !/\s/.test(e.c)
  }
  const letter = (e: Edge | undefined) => e !== undefined && ALNUM.test(e.c) && !e.marks.includes('code')
  for (let i = 0; i <= flat.length; i++) {
    const a = flat[i - 1]
    const b = flat[i]
    for (const m of FLANKED) {
      const inA = a?.marks.includes(m) ?? false
      const inB = b?.marks.includes(m) ?? false
      if (inA === inB) continue
      const [inside, outside] = inA ? [a, b] : [b, a]
      // A mark that starts or ends at a line break: the token goes to the end or start of a line
      if (a?.c === '\n' || b?.c === '\n') return false
      // A literal star or underscore right at the edge joins the token's run: Hatch's reader and CommonMark's pair those differently
      if ([a, b].some((e) => e && (e.c === '*' || e.c === '_') && !e.marks.includes('code'))) return false
      // A space at the edge moves out, so the edge that matters is the next character in
      if (inside && /\s/.test(inside.c) && !inside.marks.includes('code')) continue
      // A link that starts or ends here, or a mark that only the outside has, puts its own
      // token against the outside letter, and that token is punctuation
      const changed = (x: string) => (a?.marks.includes(x) ?? false) !== (b?.marks.includes(x) ?? false)
      // A link only helps when this run of the mark lies inside it, so its token can go inside the brackets
      const step = inA ? -1 : 1
      const within = (link: string) => {
        for (let j = inA ? i - 1 : i; flat[j]?.marks.includes(m); j += step) if (!flat[j]!.marks.includes(link)) return false
        return true
      }
      const shield = (outside?.marks ?? []).some((x) => x !== 'code' && changed(x)) || [...(inside?.marks ?? [])].some((x) => x.startsWith('link') && changed(x) && within(x))
      if (punct(inside, outside) && letter(outside) && !shield) return false
      // Two marks of different stars or tildes starting or ending together: one token sits inside the other
      const family = (x: string) => (x === 'strong' || x === 'em' ? '*' : x)
      const together = new Set([...FLANKED].filter((x) => changed(x) && (inside?.marks.includes(x) ?? false)).map(family))
      if (together.size > 1 && letter(outside) && !shield) return false
      // Bold and italic starting or ending together against a letter are *** inside a word, which CommonMark pairs by its rule of three
      if (changed('strong') && changed('em') && letter(outside) && !shield) return false
    }
  }
  return true
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyzé0123456789'.split('')
const MARKUP = '*_~=`[]()!#|<>\\.- '.split('')
/** Text from an alphabet heavy in Markdown's own characters, no space at either end */
const piece = fc.string({ unit: fc.oneof(fc.constantFrom(...LETTERS), fc.constantFrom(...MARKUP)), minLength: 1, maxLength: 6 }).filter((t) => t.trim() === t)
// A run holds one link at most: the second one a list names is dropped
const marks = fc.subarray([...MARKS], { maxLength: 4 })
const run: fc.Arbitrary<Run> = fc.oneof(
  { weight: 12, arbitrary: fc.record({ kind: fc.constant('text' as const), text: piece, marks }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('text' as const), text: fc.constant(' '), marks }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant('wiki' as const), target: fc.constantFrom('Note', 'A/B', 'Note#Head'), marks: fc.subarray(['strong', 'em', 'strike', 'highlight'] as MarkName[]) }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('soft' as const) }) },
)
const WORDS = ['cabin', 'x1', 'é', '42', 'end.', "it's", 'a*b', 'snake_case', 'C#', '$5', '(note)', '~x', 'x=y', '<b>', '[1]', 'v1.2', 'note', '!']
const prose: fc.Arbitrary<History> = fc.record({ words: fc.array(fc.record({ w: fc.constantFrom(...WORDS), marks }), { minLength: 1, maxLength: 6 }) })

const anyRuns: fc.Arbitrary<History> = fc.record({ runs: fc.array(run, { minLength: 1, maxLength: 6 }) })
// Paragraph runs don't start or end on a space or a line break, and two line breaks don't meet
const paragraph = (h: History) => {
  const n = nodesOf(h)
  const text = cells(n)
    .map((c) => c.c)
    .join('')
  // A code span of nothing but spaces is left out: no editor makes one, and its backticks read as text next to stars
  const blankCode = runsOf(h).some((r) => r.kind === 'text' && r.marks.includes('code') && !r.text.trim())
  return text.trim() === text && !text.includes('\n\n') && !/\n\s|\s\n/.test(text) && !blankCode && expressible(h)
}
const histories = fc.oneof(anyRuns, prose).filter(paragraph)

/** Text that names two marks side by side, the case that started this oracle */
const fixed = [
  {
    name: 'italic then bold',
    history: {
      runs: [
        { kind: 'text', text: 'note', marks: ['em'] },
        { kind: 'text', text: '!', marks: ['strong'] },
      ],
    } as History,
  },
  {
    name: 'bold over two links',
    history: {
      runs: [
        { kind: 'text', text: 'a', marks: ['strong', 'link u'] },
        { kind: 'text', text: ' ', marks: ['strong'] },
        { kind: 'text', text: 'b', marks: ['strong', 'link v'] },
      ],
    } as History,
  },
  { name: 'a ~ in struck text', history: { runs: [{ kind: 'text', text: '~x', marks: ['strike'] }] } as History },
  {
    name: 'a ! before a link',
    history: {
      runs: [
        { kind: 'text', text: 'wow!', marks: [] },
        { kind: 'text', text: 'x', marks: ['link u'] },
      ],
    } as History,
  },
  { name: 'code with ] in a link', history: { runs: [{ kind: 'text', text: 'a]', marks: ['code', 'link u'] }] } as History },
]

const show = (cs: Cell[]) => cs.map((c) => (c.marks ? `${c.c}:${c.marks}` : c.c))

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits:
    'Marks on spaces are not checked. Runs CommonMark cannot write (punctuation at the inside edge of a bold, italic or struck run, against a letter outside) are not generated, nor a literal * or _ at such an edge, nor bold and italic starting or ending together inside a word, nor a mark that starts or ends at a line break. Hard breaks, pictures, raw HTML and math are not generated.',
})

oracleProperty({
  id: 'inline-reads-back',
  law: law(
    "For every list of inline runs, parseInline reads serializeInline's output back as the same characters with the same marks.",
    'inline.ts serializeInline: "Serialize flat inline runs back to Markdown"; AGENTS.md: "never rewrite a file the user didn\'t change"',
  ),
  owns: ['src/inlineWrite.ts#serializeInline'],
  histories: { arbitrary: histories, runs: 400, fixedSeeds: [20261210], fixed },
  model: (h) => show(cells(nodesOf(h))),
  driver: (h, observe) => {
    // A throw is an answer too, and never the right one
    try {
      const out = serializeInline(nodesOf(h))
      observe('back', { out, cells: show(cells(parseInline(out))) })
    } catch (e) {
      observe('back', { threw: String(e), cells: [] })
    }
  },
  check: (_h, seen, want) => differs('back', 'reads back', (seen[0]?.value as { cells: string[] } | undefined)?.cells, want) ?? pass,
  calibrations: [
    {
      name: 'italic lost where it meets bold',
      law: 'reads back',
      history: { fixed: 'italic then bold' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { out: '*note***!**', cells: ['n', 'o', 't', 'e', '!:strong'] } })),
    },
  ],
})

const md = new MarkdownIt('commonmark').enable('strikethrough')

/** What a CommonMark reader makes of the text, as cells */
function commonMark(src: string): Cell[] {
  const tokens = md.parseInline(src, {})[0]?.children ?? []
  const nodes: Inline[] = []
  const stack: Mark[] = []
  for (const t of tokens) {
    if (t.type === 'text' || t.type === 'code_inline') nodes.push({ type: 'text', text: t.content, marks: t.type === 'code_inline' ? [...stack, { type: 'code' }] : [...stack] })
    else if (t.type === 'softbreak') nodes.push({ type: 'softBreak' })
    else if (t.type === 'hardbreak') nodes.push({ type: 'hardBreak', style: 'backslash' })
    else if (t.type === 'link_open') stack.push({ type: 'link', href: String(t.attrGet('href') ?? '') })
    else if (t.type === 'strong_open') stack.push({ type: 'strong' })
    else if (t.type === 'em_open') stack.push({ type: 'em' })
    else if (t.type === 's_open') stack.push({ type: 'strike' })
    else if (t.type.endsWith('_close')) stack.pop()
    else nodes.push({ type: 'text', text: t.content, marks: [...stack, { type: 'raw' }] })
  }
  return cells(nodes)
}

const portable = (h: History) => runsOf(h).every((r) => r.kind !== 'wiki' && (r.kind === 'soft' || !r.marks.includes('highlight')))

oracleProperty({
  id: 'inline-reads-as-commonmark',
  law: law(
    "For every list of inline runs without Hatch-only marks, a CommonMark reader with GFM strikethrough reads serializeInline's output as the same characters with the same marks.",
    'README: "Obsidian compatible"; the vault is read by other Markdown apps',
  ),
  owns: ['src/inlineWrite.ts#serializeInline'],
  histories: { arbitrary: histories.filter(portable), runs: 400, fixedSeeds: [20261210], fixed: fixed.filter((f) => portable(f.history)) },
  model: (h) => show(cells(nodesOf(h))),
  driver: (h, observe) => {
    try {
      const out = serializeInline(nodesOf(h))
      observe('commonmark', { out, cells: show(commonMark(out)) })
    } catch (e) {
      observe('commonmark', { threw: String(e), cells: [] })
    }
  },
  check: (_h, seen, want) => differs('commonmark', 'reads as commonmark', (seen[0]?.value as { cells: string[] } | undefined)?.cells, want) ?? pass,
  calibrations: [
    {
      name: 'a link read as a picture',
      law: 'reads as commonmark',
      history: { fixed: 'a ! before a link' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { out: 'wow![x](u)', cells: ['w', 'o', 'w', '![x](u)'] } })),
    },
  ],
})
