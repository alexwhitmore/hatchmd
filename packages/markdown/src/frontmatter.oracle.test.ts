/*
This oracle owns note properties as YAML: what `parseFrontmatter` reads from
a frontmatter block that a person or another app wrote, what
`stringifyFrontmatter` writes, and what `setFrontmatterField` leaves after it
changes one key. It owns `src/frontmatter.ts`.

```ts
parseFrontmatter('title: Issue #5\nn: 0x1F\nok: True') // → { title: 'Issue', n: 31, ok: true }, as any YAML 1.2 reader
parseFrontmatter('title: a long\n  wrapped title') // → { title: 'a long wrapped title' }
parseFrontmatter(anyText) // → an object: it never throws
stringifyFrontmatter(data) // → YAML that a YAML reader, and parseFrontmatter, read back as `data`
setFrontmatterField(raw, 'status', 'done') // → raw with status set, every other key read as before
```

`title: Issue #5` is the case that a careful hand-rolled reader gets wrong:
`#` after a space starts a comment in YAML, so Obsidian and every YAML
library show the title as `Issue`. A reader that keeps `Issue #5` agrees with
nobody else, and a note looks different in Hatch than in the vault's other
apps. The same goes for `True`, `0x1F`, `1e3`, a title wrapped onto a second
line, and a block of text that keeps its trailing blank lines (`|+`).

Three parts make this hard. The plain scalar: an unquoted value whose type
(number, boolean, null or text) depends on its exact spelling, and which can
run on over more-indented lines, where a blank line is a line break. The
comment: a `#` ends a value only after whitespace and only outside quotes.
The block text: `|` and `>` with their chomping (`-`, `+`) and indentation
indicators.

The laws. For every frontmatter block, in the YAML that people write for
properties (plain, quoted and wrapped values, inline and block lists, block
text, comments, blank lines, CRLF line ends, with or without the `---`
fences), `parseFrontmatter` returns what a YAML 1.2 reader returns
(frontmatter.ts reads "a small YAML subset"; the README promises "Obsidian
compatible"). For any text at all, it returns an object and never throws
(it runs on every note while the vault is indexed). For every property map
made of text, numbers, true, false, null and flat lists, a YAML 1.2 reader
reads `stringifyFrontmatter`'s output back as the same map, and so does
`parseFrontmatter`. For every key whose value is one line or a list of
one-line items (an item that is itself a list does not count), `setFrontmatterField` changes that key to the new value and
leaves every other key reading as before ("leaving every other line exactly
as it was"); a key that holds block text or a wrapped value throws
`FrontmatterEditError` instead. And for a block with one top-level entry that
YAML can't read (a tag, an alias, text after a closing quote), every other
entry still reads as YAML reads it, and the broken one keeps its text.

How the oracle knows: the model is the `yaml` package, an independent YAML
1.2 reader that shares no code with Hatch. Histories build each entry from a
style (plain, single or double quoted with YAML's escapes, flow list, block
list, block text, wrapped plain text, empty) and a token pool weighted to
the spellings above. The driver records what production returns, a throw
included. The edit law's model knows from the entry's style alone whether
the key can be set.

Limits: nested maps, anchors, tags and `? ` keys are not generated (Hatch's
property types have no map). `.inf` and `.nan` are not generated: they stay
text so a value survives the vault index's JSON. Written lists are flat:
`stringifyFrontmatter` writes one item per line.
*/

import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles'
import fc from 'fast-check'
import { parse as yamlParse } from 'yaml'
import { canSetField, FrontmatterEditError, parseFrontmatter, setFrontmatterField, stringifyFrontmatter, type Frontmatter, type FrontmatterValue } from './frontmatter.ts'

// -- hand-written frontmatter ---------------------------------------------------------

/** Plain values that a block map reads in one line, weighted to spellings that change type or end early */
const PLAIN = [
  'Cabin notes',
  'Issue #5',
  'C# notes',
  'a---b',
  '-a',
  '---',
  'a:b',
  'https://x.com/a?b=c#d',
  '12:30',
  '2024-01-02',
  '2024-01-02T10:00:00Z',
  '1e3',
  '+1',
  '.5',
  '0x1F',
  '0o17',
  '1.',
  '007',
  '-0.25',
  '1_000',
  '42',
  'True',
  'TRUE',
  'false',
  'NULL',
  'Null',
  '~',
  'null',
  'yes',
  'über straße',
] as const
/** Plain values that are safe inside [ ] too */
const FLOW_PLAIN = ['a', 'b c', '1e3', 'True', '~', '2024-01-02', 'x.y', '+1'] as const
const WORDS = ['and more', 'words here', 'line 2'] as const
const DOUBLE_PARTS = ['plain', ' ', '\\n', '\\t', '\\"', '\\\\', '\\x41', '\\e', '\\/', '\\u00e9', '\\0', '\\ ', '\\_', '\\N', '\t', "'", '#', ': '] as const
const KEYS = ['title', 'due date', 'a.b', 'x-y', 'über', 'tags'] as const

type Value =
  | { kind: 'plain'; token: number; comment: boolean }
  | { kind: 'wrapped'; token: number; more: number[]; blanks: number[] }
  | { kind: 'single'; text: string }
  | { kind: 'double'; parts: number[] }
  | { kind: 'flow'; items: Item[]; trailingComma: boolean; tight: boolean; comment: boolean }
  | { kind: 'block-list'; indent: 0 | 2; items: (Item | null)[]; comments: boolean[]; blank: boolean }
  | { kind: 'text'; style: '|' | '>'; chomp: '' | '-' | '+'; explicit: boolean; lines: (number | null)[]; extra: number[] }
  | { kind: 'empty' }
type Item = { kind: 'plain'; token: number } | { kind: 'single'; text: string } | { kind: 'double'; parts: number[] } | { kind: 'nested'; tokens: number[] }
type Entry = { key: number; quotedKey: 0 | 1 | 2; sep: 0 | 1 | 2; value: Value; before: 0 | 1 | 2 }
type Doc = { entries: Entry[]; crlf: boolean; fenced: boolean }

/** Text for single quotes: one line, no control characters */
const singleText = fc.string({ maxLength: 8, unit: fc.constantFrom('a', ' ', "'", '#', ':', '"', '\\', 'é', '-', '[') })
const item: fc.Arbitrary<Item> = fc.oneof(
  fc.record({ kind: fc.constant('plain' as const), token: fc.nat({ max: FLOW_PLAIN.length - 1 }) }),
  fc.record({ kind: fc.constant('single' as const), text: singleText }),
  fc.record({ kind: fc.constant('double' as const), parts: fc.array(fc.nat({ max: DOUBLE_PARTS.length - 1 }), { maxLength: 4 }) }),
  fc.record({ kind: fc.constant('nested' as const), tokens: fc.array(fc.nat({ max: FLOW_PLAIN.length - 1 }), { maxLength: 3 }) }),
)
const value: fc.Arbitrary<Value> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('plain' as const), token: fc.nat({ max: PLAIN.length - 1 }), comment: fc.boolean() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('wrapped' as const),
      token: fc.nat({ max: PLAIN.length - 1 }),
      more: fc.array(fc.nat({ max: WORDS.length - 1 }), { minLength: 1, maxLength: 3 }),
      blanks: fc.array(fc.nat({ max: 2 }), { minLength: 3, maxLength: 3 }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('single' as const), text: singleText }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('double' as const), parts: fc.array(fc.nat({ max: DOUBLE_PARTS.length - 1 }), { maxLength: 5 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('flow' as const), items: fc.array(item, { maxLength: 4 }), trailingComma: fc.boolean(), tight: fc.boolean(), comment: fc.boolean() }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('block-list' as const),
      indent: fc.constantFrom(0 as const, 2 as const),
      items: fc.array(fc.option(item, { freq: 6 }), { minLength: 1, maxLength: 4 }),
      comments: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
      blank: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('text' as const),
      style: fc.constantFrom('|' as const, '>' as const),
      chomp: fc.constantFrom('' as const, '-' as const, '+' as const),
      explicit: fc.boolean(),
      lines: fc.array(fc.option(fc.nat({ max: WORDS.length - 1 }), { freq: 3 }), { minLength: 1, maxLength: 4 }),
      extra: fc.array(fc.nat({ max: 2 }), { minLength: 4, maxLength: 4 }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('empty' as const) }) },
)
const entry: fc.Arbitrary<Entry> = fc.record({
  key: fc.nat({ max: KEYS.length - 1 }),
  quotedKey: fc.constantFrom(0 as const, 0 as const, 1 as const, 2 as const),
  sep: fc.constantFrom(0 as const, 0 as const, 1 as const, 2 as const),
  value,
  before: fc.constantFrom(0 as const, 0 as const, 1 as const, 2 as const),
})
const doc: fc.Arbitrary<Doc> = fc.record({ entries: fc.array(entry, { minLength: 1, maxLength: 5 }), crlf: fc.boolean(), fenced: fc.boolean() })

const dq = (parts: number[]) => `"${parts.map((p) => DOUBLE_PARTS[p]).join('')}"`
const sq = (text: string) => `'${text.replaceAll("'", "''")}'`
function itemText(it: Item): string {
  if (it.kind === 'plain') return FLOW_PLAIN[it.token]!
  if (it.kind === 'single') return sq(it.text)
  if (it.kind === 'double') return dq(it.parts)
  return `[${it.tokens.map((t) => FLOW_PLAIN[t]).join(', ')}]`
}

/** Each entry's key as the document spells it: unique, since a YAML map can't hold a key twice */
function keyName(e: Entry, i: number) {
  return `${KEYS[e.key]}${i}`
}

/** The lines of one entry */
function entryLines(e: Entry, i: number): string[] {
  const name = keyName(e, i)
  const key = e.quotedKey === 1 ? `"${name}"` : e.quotedKey === 2 ? sq(name) : name
  const head = `${key}${[': ', ':  ', ':\t'][e.sep]}`
  const v = e.value
  const comment = (on: boolean) => (on ? ' # note' : '')
  switch (v.kind) {
    case 'plain':
      return [`${head}${PLAIN[v.token]}${comment(v.comment && !PLAIN[v.token]!.includes(' #'))}`]
    case 'wrapped': {
      // A comment ends a plain value, so a wrapped one starts with a token that has none
      const first = PLAIN[v.token]!.includes(' #') ? 'Cabin notes' : PLAIN[v.token]!
      const out = [`${head}${first}`]
      v.more.forEach((w, j) => {
        for (let b = 0; b < v.blanks[j]!; b++) out.push('')
        out.push(`  ${WORDS[w]}`)
      })
      return out
    }
    case 'single':
      return [`${head}${sq(v.text)}`]
    case 'double':
      return [`${head}${dq(v.parts)}`]
    case 'flow': {
      const sepr = v.tight ? ',' : ', '
      const inner = v.items.map(itemText).join(sepr) + (v.trailingComma && v.items.length ? ',' : '')
      return [`${head}[${inner}]${comment(v.comment)}`]
    }
    case 'block-list': {
      const pad = ' '.repeat(v.indent)
      const out = [head.trimEnd()]
      v.items.forEach((it, j) => {
        if (v.blank && j) out.push('')
        out.push(it ? `${pad}- ${itemText(it)}${comment(v.comments[j]!)}` : `${pad}-`)
      })
      return out
    }
    case 'text': {
      const indent = 2
      const out = [`${head}${v.style}${v.chomp}${v.explicit ? indent : ''}`]
      let first = true
      v.lines.forEach((w, j) => {
        if (w === null) return void out.push('')
        // The first line sets the indent unless the header gives it
        const extra = first && !v.explicit ? 0 : v.extra[j]!
        first = false
        out.push(`${' '.repeat(indent + extra)}${WORDS[w]}`)
      })
      return out
    }
    case 'empty':
      return [head.trimEnd()]
  }
}

type Written = { raw: string; body: string; doc: Doc }
function write(d: Doc): Written {
  const lines: string[] = []
  d.entries.forEach((e, i) => {
    if (e.before === 1) lines.push('# a comment line')
    if (e.before === 2) lines.push('')
    lines.push(...entryLines(e, i))
  })
  const nl = d.crlf ? '\r\n' : '\n'
  const body = lines.join(nl)
  return { raw: d.fenced ? `---${nl}${body}${nl}---${nl}` : body, body, doc: d }
}

/** What a YAML 1.2 reader makes of the block */
function reference(body: string): Frontmatter {
  return (yamlParse(`${body}\n`) ?? {}) as Frontmatter
}

const read = (raw: string) => {
  try {
    return parseFrontmatter(raw)
  } catch (e) {
    return { threw: String(e) }
  }
}

function reachedStates(d: Doc): string[] {
  const out = new Set<string>()
  for (const e of d.entries) {
    const v = e.value
    if (v.kind === 'plain' && PLAIN[v.token]!.includes(' #')) out.add('comment inside a plain value')
    if (v.kind === 'plain' && v.comment) out.add('trailing comment')
    if (v.kind === 'wrapped' && v.blanks.slice(0, v.more.length - 1).some((b) => b > 0)) out.add('blank line in a wrapped value')
    if (v.kind === 'text' && v.chomp === '+') out.add('kept trailing lines')
    if (v.kind === 'double' && v.parts.some((p) => ['\\x41', '\\e', '\\N', '\\_', '\\ ', '\t'].includes(DOUBLE_PARTS[p]!))) out.add('YAML-only escape')
  }
  return [...out]
}

const READ_STATES = ['comment inside a plain value', 'trailing comment', 'blank line in a wrapped value', 'kept trailing lines', 'YAML-only escape']
const readHistories = {
  arbitrary: doc,
  runs: 300,
  fixedSeeds: [20261210],
  states: READ_STATES,
  constructed: [
    {
      name: 'issue title',
      enters: ['comment inside a plain value', 'trailing comment'],
      build: (): Doc => ({
        crlf: false,
        fenced: true,
        entries: [
          { key: 0, quotedKey: 0, sep: 0, before: 0, value: { kind: 'plain', token: 1, comment: false } },
          { key: 1, quotedKey: 0, sep: 0, before: 0, value: { kind: 'plain', token: 11, comment: true } },
        ],
      }),
    },
    {
      name: 'wrapped title',
      enters: ['blank line in a wrapped value'],
      build: (): Doc => ({ crlf: true, fenced: true, entries: [{ key: 0, quotedKey: 0, sep: 0, before: 0, value: { kind: 'wrapped', token: 0, more: [0, 1], blanks: [1, 0, 0] } }] }),
    },
    {
      name: 'kept text',
      enters: ['kept trailing lines'],
      build: (): Doc => ({
        crlf: false,
        fenced: true,
        entries: [
          { key: 0, quotedKey: 0, sep: 0, before: 0, value: { kind: 'text', style: '|', chomp: '+', explicit: false, lines: [0, null], extra: [0, 0, 0, 0] } },
          { key: 1, quotedKey: 0, sep: 0, before: 0, value: { kind: 'empty' } },
        ],
      }),
    },
    {
      name: 'escapes',
      enters: ['YAML-only escape'],
      build: (): Doc => ({ crlf: false, fenced: false, entries: [{ key: 0, quotedKey: 1, sep: 0, before: 0, value: { kind: 'double', parts: [6, 7, 12] } }] }),
    },
  ],
}

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits: 'Nested maps, anchors, tags, `? ` keys, .inf and .nan are not generated; written lists are flat.',
})

oracleProperty({
  id: 'frontmatter-reads-yaml',
  law: law(
    'For every frontmatter block in the YAML people write for properties, parseFrontmatter returns what a YAML 1.2 reader returns.',
    'frontmatter.ts: "A small YAML subset parser for note properties"; README: "Obsidian compatible"',
  ),
  owns: ['src/frontmatter.ts#parseFrontmatter'],
  histories: readHistories,
  resolve: write,
  model: (w) => reference(w.body),
  reached: (w) => reachedStates(w.doc),
  driver: (w, observe) => {
    observe('read', read(w.raw))
  },
  check: (_w, seen, want) => differs('read', 'reads yaml', seen.find((o) => o.checkpoint === 'read')?.value, want) ?? pass,
  calibrations: [
    {
      name: 'a comment kept in the title',
      law: 'reads yaml',
      history: { constructed: 'issue title' },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'read' ? { ...o, value: { ...(o.value as object), title0: 'Issue #5' } } : o)),
    },
  ],
})
oracleProperty({
  id: 'frontmatter-never-throws',
  law: law(
    'For any text, parseFrontmatter returns an object and never throws.',
    'frontmatter.ts parseFrontmatter runs on every note while the vault is indexed: "Anything it does not understand is kept as a string"',
  ),
  owns: ['src/frontmatter.ts#parseFrontmatter'],
  histories: {
    arbitrary: fc.string({ maxLength: 120, unit: fc.constantFrom('a', ' ', '\n', '\t', ':', '-', '#', '"', "'", '[', ']', '{', '}', '|', '>', '&', '*', '!', '?', '1', '\\', '\r') }),
    runs: 400,
    fixedSeeds: [20261210],
  },
  model: () => 'object',
  driver: (raw, observe) => {
    const got = read(raw)
    observe('kind', got && typeof got === 'object' && !Array.isArray(got) && !('threw' in got && Object.keys(got).length === 1) ? 'object' : got)
  },
  check: (_raw, seen, want) => differs('kind', 'never throws', seen[0]?.value, want) ?? pass,
  calibrations: [{ name: 'a throw', law: 'never throws', corrupt: (trace) => trace.map((o) => ({ ...o, value: { threw: 'boom' } })) }],
})

// -- one broken entry ----------------------------------------------------------------

/** Entries a YAML reader rejects, so the whole block is invalid */
const BROKEN = ['!tag x', '"x"y', '&a x', '*alias'] as const
type Broken = { doc: Doc; at: number; kind: number }
const broken: fc.Arbitrary<Broken> = fc.record({ doc, at: fc.nat({ max: 5 }), kind: fc.nat({ max: BROKEN.length - 1 }) })

oracleProperty({
  id: 'frontmatter-one-broken-entry',
  law: law(
    "For every frontmatter block with one top-level entry that YAML cannot read, parseFrontmatter reads every other entry as a YAML 1.2 reader reads it, and keeps the broken entry's text as written.",
    'frontmatter.ts: "Anything it does not understand is kept as a string"; one bad line in a note written by another app must not hide its other properties',
  ),
  owns: ['src/frontmatter.ts#parseFrontmatter'],
  histories: { arbitrary: broken, runs: 200, fixedSeeds: [20261210] },
  resolve: (h) => {
    const at = Math.min(h.at, h.doc.entries.length)
    const lines = h.doc.entries.flatMap((e, i) => [
      ...(e.before === 1 ? ['# a comment line'] : e.before === 2 ? [''] : []),
      ...entryLines(e, i),
      ...(i === at - 1 ? [`broken: ${BROKEN[h.kind]}`] : []),
    ])
    if (at === 0) lines.unshift(`broken: ${BROKEN[h.kind]}`)
    const body = lines.join('\n')
    return { raw: `---\n${body}\n---\n`, body, text: BROKEN[h.kind] as string }
  },
  // The same block with a readable value in the broken entry's place, so blank lines around it fall where they did
  model: (p) => ({ ...reference(p.body.replace(`broken: ${p.text}`, 'broken: x')), broken: p.text }),
  driver: (p, observe) => observe('read', read(p.raw)),
  check: (_p, seen, want) => differs('read', 'one broken entry', seen[0]?.value, want) ?? pass,
  calibrations: [{ name: 'every property lost', law: 'one broken entry', corrupt: (trace) => trace.map((o) => ({ ...o, value: {} })) }],
})

// -- written frontmatter --------------------------------------------------------------

/** Text that stays on one property: any characters, line breaks and look-alike values included */
const anyText = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.string({ maxLength: 10, unit: fc.constantFrom('a', ' ', '\n', '\t', ':', '#', '"', "'", '-', '[', '\\', ' ', 'é', '|', '>', '&', '*', '!', '%', '@', '`', ',', '{') }),
  fc.constantFrom('True', 'NULL', '~', '1e3', '0x1F', '.5', '+1', '2024-01-02', '12:30', '', ' lead', 'trail ', 'yes', '---', '- a', '.inf'),
)
const scalarValue: fc.Arbitrary<FrontmatterValue> = fc.oneof(
  { weight: 4, arbitrary: anyText },
  { weight: 1, arbitrary: fc.integer({ min: -1e6, max: 1e6 }).filter((n) => !Object.is(n, -0)) },
  { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e9, max: 1e9 }).filter((n) => !Object.is(n, -0)) },
  { weight: 1, arbitrary: fc.constantFrom(true, false, null) },
)
const propValue: fc.Arbitrary<FrontmatterValue> = fc.oneof({ weight: 3, arbitrary: scalarValue }, { weight: 1, arbitrary: fc.array(scalarValue, { maxLength: 3 }) })
const props: fc.Arbitrary<Frontmatter> = fc.dictionary(
  anyText.filter((k) => k !== '__proto__'),
  propValue,
  { maxKeys: 4 },
)

const asYaml = (text: string) => {
  try {
    return reference(text.replace(/^---\n/, '').replace(/\n---\n$/, ''))
  } catch (e) {
    return { yamlError: String(e) }
  }
}

oracleProperty({
  id: 'frontmatter-written-reads-as-yaml',
  law: law(
    "For every property map of text, numbers, booleans, null and flat lists, a YAML 1.2 reader reads stringifyFrontmatter's output back as the same map.",
    'frontmatter.ts quote: "Dates and times as YAML writes them"; the vault is read by Obsidian and other YAML readers',
  ),
  owns: ['src/frontmatter.ts#stringifyFrontmatter'],
  histories: { arbitrary: props, runs: 300, fixedSeeds: [20261210], fixed: [{ name: 'true text', history: { a: 'True' } }] },
  model: (data) => data,
  driver: (data, observe) => observe('yaml', asYaml(stringifyFrontmatter(data))),
  check: (_d, seen, want) => differs('yaml', 'written reads as yaml', seen[0]?.value, want) ?? pass,
  calibrations: [{ name: 'a value read as another type', law: 'written reads as yaml', history: { fixed: 'true text' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: { a: true } })) }],
})

oracleProperty({
  id: 'frontmatter-written-reads-back',
  law: law(
    "For every property map of text, numbers, booleans, null and flat lists, parseFrontmatter reads stringifyFrontmatter's output back as the same map.",
    'frontmatter.ts stringifyFrontmatter, read back by parseFrontmatter on the next load',
  ),
  owns: ['src/frontmatter.ts#stringifyFrontmatter', 'src/frontmatter.ts#parseFrontmatter'],
  histories: { arbitrary: props, runs: 300, fixedSeeds: [20261210], fixed: [{ name: 'true text', history: { a: 'True' } }] },
  model: (data) => data,
  driver: (data, observe) => observe('back', read(stringifyFrontmatter(data))),
  check: (_d, seen, want) => differs('back', 'written reads back', seen[0]?.value, want) ?? pass,
  calibrations: [{ name: 'text read as a boolean', law: 'written reads back', history: { fixed: 'true text' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: { a: true } })) }],
})

// -- one key changed ------------------------------------------------------------------

type Edit = { doc: Doc; target: number; value: FrontmatterValue | undefined }
const edit: fc.Arbitrary<Edit> = fc.record({ doc, target: fc.nat({ max: 5 }), value: fc.option(propValue, { freq: 5, nil: undefined }) })

/** Whether a key's value is one line or a list of one-line items, from how the history wrote it */
function settable(v: Value | undefined): boolean {
  if (v?.kind === 'block-list') return v.items.every((it) => it?.kind !== 'nested')
  return !v || (v.kind !== 'text' && v.kind !== 'wrapped')
}

type EditPlan = Written & { key: string; value: FrontmatterValue | undefined; settable: boolean }
oracleProperty({
  id: 'frontmatter-set-one-key',
  law: law(
    'For every frontmatter block and every key whose value is one line or a list of one-line items (or a new key), setFrontmatterField sets that key to the new value, or removes it, and every other key reads as before; a key that holds block text or a wrapped value throws FrontmatterEditError.',
    'frontmatter.ts setFrontmatterField: "Set or remove one top-level key in raw frontmatter, leaving every other line exactly as it was"; canSetField: "Block text (| and >), nested maps and values that wrap onto more lines can\'t"',
  ),
  owns: ['src/frontmatter.ts#setFrontmatterField', 'src/frontmatter.ts#canSetField'],
  histories: { arbitrary: edit, runs: 300, fixedSeeds: [20261210] },
  resolve: (h): EditPlan => {
    const w = write(h.doc)
    const e = h.doc.entries[h.target]
    // A target past the last entry is a new key
    const key = e ? keyName(e, h.target) : 'new key'
    return { ...w, key, value: h.value, settable: settable(e?.value) }
  },
  model: (p) => {
    if (!p.settable) return { refused: true }
    const before = reference(p.body)
    const after: Frontmatter = { ...before }
    if (p.value === undefined) delete after[p.key]
    else after[p.key] = p.value
    return after
  },
  driver: (p, observe) => {
    observe('settable', canSetField(p.raw, p.key))
    try {
      const next = setFrontmatterField(p.raw, p.key, p.value)
      observe('after', next === null ? {} : read(next))
    } catch (e) {
      observe('after', e instanceof FrontmatterEditError ? { refused: true } : { threw: String(e) })
    }
  },
  check: (_p, seen, want): Verdict => differs('after', 'set one key', seen.find((o) => o.checkpoint === 'after')?.value, want) ?? pass,
  calibrations: [{ name: 'another key lost', law: 'set one key', corrupt: (trace) => trace.map((o) => (o.checkpoint === 'after' ? { ...o, value: { refused: false } } : o)) }],
})
