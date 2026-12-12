/*
parseYaml, checked against an independent YAML 1.2 reader (the `yaml` package)
over generated documents, not only the examples in yaml.test.ts.

The law: for every document in the YAML this package promises to read (block
maps and lists nested a few deep, flow lists and maps, plain, single and double
quoted scalars with escapes, block text with `|` and `>` and their chomping,
comments, blank lines, CRLF line ends, a leading `---`), parseYaml returns what
the YAML 1.2 core schema returns. And stringifyYaml's output reads back, in
both readers, as the value it wrote.

The mutation check (scripts/mutation.mjs) found that the hand-written tests let
about a third of the reader's small changes through: this is what closed them.

Run more documents: HATCH_FUZZ_RUNS=20000 npx vitest run packages/yaml/src/yaml.laws.test.ts
*/
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parse as yamlParse } from 'yaml'
import { parseYaml, stringifyYaml, type YamlValue } from './index.ts'

const RUNS = Number(process.env.HATCH_FUZZ_RUNS ?? 2000)

/** Plain scalars, weighted to spellings that change type (YAML 1.2 core) or end early */
const PLAIN = [
  'plain',
  'two words',
  'a:b',
  'a-b',
  '-a',
  'C# notes',
  'say #not a comment',
  'x # comment',
  'file.hasTag("book")',
  'https://x.com/a?b=c#d',
  '12:30',
  '2024-01-02',
  '0',
  '42',
  '-7',
  '+3',
  '007',
  '1.5',
  '.5',
  '1.',
  '-0.25',
  '1e3',
  '1E-2',
  '0x1F',
  '0o17',
  '1_000',
  '.inf',
  '-.Inf',
  'true',
  'True',
  'FALSE',
  'yes',
  'no',
  'null',
  'Null',
  '~',
  'über',
  "it's",
  'a "quoted" word',
  'back\\slash',
  'ends with colon:',
  'trailing space ',
] as const
/** Plain scalars that a flow collection reads whole (no `,`, `[`, `]`, `{`, `}`, `#` or `: `) */
const FLOW_PLAIN = ['a', 'b c', '42', '-1.5', 'true', '~', 'null', '2024-01-02', 'x.y', '0x1F', "it's", 'a-b'] as const
const SINGLE = ['', 'a', "it''s", '#', ': ', ' lead', 'trail ', '"', '\\', 'é', '- x', '[x]'] as const
const DOUBLE = ['', 'a', ' ', '\\n', '\\t', '\\"', '\\\\', '\\x41', '\\u00e9', '\\U0001F642', '\\e', '\\/', '\\0', '\\ ', '\\_', '\\N', "'", '#', ': ', '\t'] as const
const KEYS = ['name', 'type', 'due date', 'a.b', 'x-y', 'über', 'file.name', 'k1', '"quoted key"', "'single key'", '"esc\\tkey"'] as const
const TEXT_LINES = ['first line', 'second', '  indented more', 'with # hash', 'ends:', ''] as const
const COMMENTS = ['', ' # note', '  #x'] as const

type Scalar = { kind: 'plain'; token: number; comment: number } | { kind: 'single'; parts: number[]; comment: number } | { kind: 'double'; parts: number[]; comment: number } | { kind: 'empty' }
type Flow = { kind: 'flow-list'; items: FlowItem[]; tight: boolean } | { kind: 'flow-map'; entries: [number, FlowItem][]; tight: boolean }
type FlowItem = { kind: 'plain'; token: number } | { kind: 'single'; parts: number[] } | { kind: 'double'; parts: number[] } | Flow
type Text = { kind: 'text'; style: '|' | '>'; chomp: '' | '-' | '+'; lines: number[]; trailing: number }
type Node = Scalar | Flow | Text | { kind: 'map'; entries: [number, Node][]; indent: 2 | 4 } | { kind: 'list'; items: Node[]; indent: 0 | 2 }
type Doc = { root: { kind: 'map'; entries: [number, Node][]; indent: 2 | 4 } | { kind: 'list'; items: Node[]; indent: 0 | 2 }; crlf: boolean; start: boolean; blanks: number[]; topComment: boolean }

const comment = fc.nat({ max: COMMENTS.length - 1 })
const scalar: fc.Arbitrary<Scalar> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('plain' as const), token: fc.nat({ max: PLAIN.length - 1 }), comment }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('single' as const), parts: fc.array(fc.nat({ max: SINGLE.length - 1 }), { maxLength: 3 }), comment }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('double' as const), parts: fc.array(fc.nat({ max: DOUBLE.length - 1 }), { maxLength: 4 }), comment }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'empty' as const }) },
)
const { flow } = fc.letrec<{ flow: Flow; flowItem: FlowItem }>((tie) => ({
  flowItem: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('plain' as const), token: fc.nat({ max: FLOW_PLAIN.length - 1 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('single' as const), parts: fc.array(fc.nat({ max: SINGLE.length - 1 }), { maxLength: 2 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('double' as const), parts: fc.array(fc.nat({ max: DOUBLE.length - 1 }), { maxLength: 3 }) }) },
    { weight: 1, arbitrary: tie('flow') },
  ),
  flow: fc.oneof(
    { depthSize: 'small' },
    fc.record({ kind: fc.constant('flow-list' as const), items: fc.array(tie('flowItem'), { maxLength: 4 }), tight: fc.boolean() }),
    fc.record({ kind: fc.constant('flow-map' as const), entries: uniqueEntries(tie('flowItem'), 3, 7), tight: fc.boolean() }),
  ),
}))
const text: fc.Arbitrary<Text> = fc.record({
  kind: fc.constant('text' as const),
  style: fc.constantFrom('|' as const, '>' as const),
  chomp: fc.constantFrom('' as const, '-' as const, '+' as const),
  lines: fc.array(fc.nat({ max: TEXT_LINES.length - 1 }), { minLength: 1, maxLength: 4 }),
  trailing: fc.nat({ max: 2 }),
})

/** Map entries with distinct keys (a repeated key is an error in YAML 1.2), keys from the first `keys` of KEYS */
function uniqueEntries<T>(v: fc.Arbitrary<T>, maxLength: number, keys: number = KEYS.length): fc.Arbitrary<[number, T][]> {
  return fc.uniqueArray(fc.tuple(fc.nat({ max: keys - 1 }), v), { minLength: 1, maxLength, selector: ([k]) => k })
}

const { node } = fc.letrec<{ node: Node }>((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    { weight: 6, arbitrary: scalar },
    { weight: 2, arbitrary: flow },
    { weight: 2, arbitrary: text },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('map' as const), entries: uniqueEntries(tie('node'), 3), indent: fc.constantFrom(2 as const, 4 as const) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('list' as const), items: fc.array(tie('node'), { minLength: 1, maxLength: 3 }), indent: fc.constantFrom(0 as const, 2 as const) }) },
  ),
}))
const doc: fc.Arbitrary<Doc> = fc.record({
  root: fc.oneof(
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('map' as const), entries: uniqueEntries(node, 4), indent: fc.constantFrom(2 as const, 4 as const) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('list' as const), items: fc.array(node, { minLength: 1, maxLength: 3 }), indent: fc.constant(0 as const) }) },
  ),
  crlf: fc.boolean(),
  start: fc.boolean(),
  blanks: fc.array(fc.nat({ max: 3 }), { maxLength: 4 }),
  topComment: fc.boolean(),
})

// -- writing a generated document as YAML text ----------------------------------------

function flowText(f: FlowItem): string {
  if (f.kind === 'plain') return FLOW_PLAIN[f.token]!
  if (f.kind === 'single') return `'${f.parts.map((p) => SINGLE[p]).join('')}'`
  if (f.kind === 'double') return `"${f.parts.map((p) => DOUBLE[p]).join('')}"`
  const sep = f.tight ? ',' : ', '
  if (f.kind === 'flow-list') return `[${f.items.map(flowText).join(sep)}]`
  return `{${f.entries.map(([k, v]) => `${KEYS[k]}: ${flowText(v)}`).join(sep)}}`
}

/** The text after `key:` or `- `: on the same line, or on lines below at `indent` */
function after(n: Node, indent: number): { inline: string; below: string[] } {
  const pad = ' '.repeat(indent)
  switch (n.kind) {
    case 'empty':
      return { inline: '', below: [] }
    case 'plain':
      return { inline: ` ${PLAIN[n.token]}${COMMENTS[n.comment]}`, below: [] }
    case 'single':
      return { inline: ` '${n.parts.map((p) => SINGLE[p]).join('')}'${COMMENTS[n.comment]}`, below: [] }
    case 'double':
      return { inline: ` "${n.parts.map((p) => DOUBLE[p]).join('')}"${COMMENTS[n.comment]}`, below: [] }
    case 'flow-list':
    case 'flow-map':
      return { inline: ` ${flowText(n)}`, below: [] }
    case 'text': {
      const body = n.lines.map((l) => (TEXT_LINES[l] === '' ? '' : pad + TEXT_LINES[l]))
      // A first line that starts with spaces needs the indent said out loud
      const explicit = TEXT_LINES[n.lines[0]!]!.startsWith(' ') ? String(indent) : ''
      if (explicit && indent === 0) return { inline: ' ~', below: [] }
      return { inline: ` ${n.style}${explicit}${n.chomp}`, below: [...body, ...Array.from({ length: n.trailing }, () => '')] }
    }
    case 'map':
    case 'list':
      return { inline: '', below: block(n, indent) }
  }
}

function block(n: Extract<Node, { kind: 'map' | 'list' }>, indent: number): string[] {
  const pad = ' '.repeat(indent)
  const out: string[] = []
  if (n.kind === 'map') {
    for (const [k, v] of n.entries) {
      const a = after(v, indent + n.indent)
      out.push(`${pad}${KEYS[k]}:${a.inline}`, ...a.below)
    }
    return out
  }
  for (const v of n.items) {
    // A map in a list item starts on the dash's line: `- a: 1` then `  b: 2`
    if (v.kind === 'map') {
      const lines = block(v, indent + 2)
      out.push(`${pad}- ${lines[0]!.trimStart()}`, ...lines.slice(1))
      continue
    }
    const a = after(v, indent + 2)
    out.push(`${pad}-${a.inline}`, ...a.below)
  }
  // Lists in a map may sit at the key's indent or deeper: the parent picks n.indent
  return out
}

function render(d: Doc): string {
  let lines = d.root.kind === 'map' ? block(d.root, 0) : block(d.root, 0)
  // Blank lines between top-level lines, where they don't fall inside block text
  for (const at of d.blanks) {
    const i = Math.min(at + 1, lines.length)
    if (i < lines.length && /^\S/.test(lines[i]!) && !/[|>][-+0-9]*$/.test(lines[i - 1] ?? '')) lines = [...lines.slice(0, i), '', ...lines.slice(i)]
  }
  if (d.topComment) lines.unshift('# about this file')
  if (d.start) lines.unshift('---')
  return lines.join(d.crlf ? '\r\n' : '\n') + (d.crlf ? '\r\n' : '\n')
}

// -- the laws -------------------------------------------------------------------------

const REFUSED = Symbol('refused')
/** What YAML 1.2 (core schema) reads, or REFUSED when it refuses the document */
function reference(src: string): YamlValue | typeof REFUSED {
  try {
    const doc = yamlParse(src, { schema: 'core', uniqueKeys: true, prettyErrors: false, strict: true }) as YamlValue
    return doc === undefined ? null : doc
  } catch {
    return REFUSED
  }
}

/** NaN equals NaN here, as it does for a person reading the file */
const same = (a: unknown, b: unknown) =>
  expect(JSON.stringify(a, (_, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))).toBe(
    JSON.stringify(b, (_, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)),
  )

describe('parseYaml laws', () => {
  it('reads every generated document as YAML 1.2 does', () => {
    let read = 0
    fc.assert(
      fc.property(doc, (d) => {
        const src = render(d)
        const want = reference(src)
        // Documents YAML itself refuses (rare: a key repeated by a nested map) say nothing about Hatch's reader
        if (want === REFUSED) return
        read++
        let got: YamlValue
        try {
          got = parseYaml(src)
        } catch (e) {
          throw new Error(`parseYaml threw ${String(e)} on\n${src}`)
        }
        same(got, want)
      }),
      { numRuns: RUNS },
    )
    // A law that only meets documents YAML refuses proves nothing
    expect(read).toBeGreaterThan(RUNS * 0.8)
  })

  const value: fc.Arbitrary<YamlValue> = fc.letrec<{ v: YamlValue }>((tie) => ({
    v: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      { weight: 3, arbitrary: fc.constantFrom<YamlValue>(...PLAIN, ...SINGLE, '', ' ', '\n', 'a\nb', 'tab\t', '- x', '? q', '@at', '`tick', '%p', '!bang', '&a', '*b', 'a: b', '[x]', '{y}') },
      { weight: 1, arbitrary: fc.oneof(fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true }), fc.boolean(), fc.constant(null)) },
      { weight: 1, arbitrary: fc.array(tie('v'), { maxLength: 3 }) },
      { weight: 1, arbitrary: fc.dictionary(fc.constantFrom(...KEYS, '', ' x', 'a: b', '#h', '-', 'true', '1'), tie('v'), { maxKeys: 3 }) },
    ),
  })).v

  it('writes YAML that both readers read back as the value written', () => {
    let checked = 0
    fc.assert(
      fc.property(value, (v) => {
        const out = stringifyYaml(v)
        // -0 is written as 0: the same number to anyone reading the file
        const want = JSON.parse(JSON.stringify(v)) as YamlValue
        same(parseYaml(out), want)
        same(reference(out), want)
        checked++
      }),
      { numRuns: RUNS },
    )
    expect(checked).toBe(RUNS)
  })
})
