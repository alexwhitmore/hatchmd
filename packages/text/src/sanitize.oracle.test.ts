/*
This oracle owns what raw HTML in a note may do once it is on a page:
`sanitizeHtml(html, options)` keeps a small set of harmless tags and
attributes and drops the rest. It owns `src/html.ts#sanitizeHtml` and
`src/html.ts#safeUrl`.

```ts
sanitizeHtml('<a href="jav&#x09;ascript:alert(1)">x</a>') // → '<a rel="noopener nofollow">x</a>': no href
sanitizeHtml('<img src=x onerror=alert(1)>') // → '<img src="x">'
sanitizeHtml('<svg><script>alert(1)</script></svg>') // → ''
sanitizeHtml('<p>a</p>') // → '<p>a</p>'
```

Notes are shared and published, so their HTML is someone else's input on
another person's screen. What makes this hard is that a browser reads HTML
far more loosely than it looks: entities inside attribute values
(`&#106;avascript:`), tabs and line breaks inside a scheme, attributes
without quotes, tags left open, comments, tags inside `<svg>` and
`<template>`, and attributes repeated with different cases.

The laws. For every string of HTML built from allowed and dangerous tags,
attributes with and without quotes, entity-encoded and whitespace-broken
URLs, comments and unclosed tags: when a browser's HTML parser reads
`sanitizeHtml`'s output, it finds only the tags and attributes on the
allow list, no event handler, no style, and no link or picture address
with a scheme other than http, https, mailto, tel or a data: picture
(html.ts: "Keep a small set of harmless tags and attributes; everything
else becomes text or goes away"; "Links and images may use http(s),
mailto, tel, a relative path, or an inline raster image"). Text survives:
every word of text the input's parser sees outside script, style and the
other containers dropped whole is still in the output's text (more is
allowed: `<iframe/>word` keeps word as plain text where a browser hides
it).

How the oracle knows: the model is `parse5`, the HTML parser that follows
the WHATWG specification browsers implement, used both to read the output
and to find the words of the input. It shares no code with Hatch's own
HTML reader.

Limits: the `layout` option and the `asset` and `root` rewrites are not
generated. CSS is never allowed, so what CSS could do is not checked. Text
is not checked when the input opens `<svg>`, `<math>`, `<table>` or
`<select>`: a browser reads what's inside them by rules of their own (a
picture breaks out of `<svg>`, a `<form>` in a table closes at once), and
a container the sanitizer drops whole can take text the browser shows.
*/

import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { parse } from 'parse5'
import { sanitizeHtml } from './html.ts'

/** The allow list the laws hold the output to, copied from html.ts on purpose: a change to the list should be a change here too */
const ALLOWED: Record<string, string[]> = {
  a: ['href', 'title', 'rel'],
  abbr: ['title'],
  b: [],
  blockquote: [],
  br: [],
  caption: [],
  code: [],
  dd: [],
  del: [],
  details: ['open'],
  div: [],
  dl: [],
  dt: [],
  em: [],
  figcaption: [],
  figure: [],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  hr: [],
  i: [],
  img: ['src', 'alt', 'width', 'height'],
  kbd: [],
  li: [],
  mark: [],
  ol: ['start'],
  p: [],
  pre: [],
  s: [],
  small: [],
  span: [],
  strong: [],
  sub: [],
  summary: [],
  sup: [],
  table: [],
  tbody: [],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
  thead: [],
  tr: [],
  u: [],
  ul: [],
  // What the parser adds around a fragment
  html: [],
  head: [],
  body: [],
}

const TAGS = [
  'a',
  'img',
  'p',
  'div',
  'span',
  'b',
  'table',
  'td',
  'tr',
  'details',
  'svg',
  'math',
  'script',
  'style',
  'iframe',
  'template',
  'textarea',
  'title',
  'noscript',
  'object',
  'form',
  'input',
  'button',
  'base',
  'meta',
  'link',
  'xmp',
  'plaintext',
  'select',
  'option',
]
const ATTRS = ['href', 'src', 'title', 'alt', 'onerror', 'onclick', 'ONLOAD', 'style', 'srcdoc', 'formaction', 'xlink:href', 'class', 'width', 'open', 'action', 'data', 'href']
const SCHEMES = [
  'javascript:alert(1)',
  'jav\tascript:alert(1)',
  'JaVaScRiPt:x',
  '&#106;avascript:x',
  'jav&#x09;ascript:x',
  '&#x6A;avascript&colon;x',
  ' javascript:x',
  'vbscript:x',
  'data:text/html,<b>',
  'data:image/png;base64,AA',
  'data:image/svg+xml,<svg>',
  'https://ok.example/a',
  'mailto:a@b.c',
  '/local',
  'Notes/A.md',
  '//evil.example/x',
  '\u0000javascript:x',
  'java\nscript:x',
  'java&NewLine;script:x',
  '#top',
]
const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo']

type Piece =
  | { kind: 'open'; tag: number; attrs: { name: number; value: number; quote: number }[]; selfClose: boolean }
  | { kind: 'close'; tag: number }
  | { kind: 'text'; word: number }
  | { kind: 'raw'; text: number }
const RAW = ['<!-- <script>x</script> -->', '<![CDATA[<script>]]>', '</', '<', '>', '"', "'", '&', '&lt;script&gt;', '<!doctype html>', '<?xml x?>', '</p a=">', '<a/href="javascript:x">']

const piece: fc.Arbitrary<Piece> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('open' as const),
      tag: fc.nat({ max: TAGS.length - 1 }),
      attrs: fc.array(fc.record({ name: fc.nat({ max: ATTRS.length - 1 }), value: fc.nat({ max: SCHEMES.length - 1 }), quote: fc.nat({ max: 2 }) }), { maxLength: 3 }),
      selfClose: fc.boolean(),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('close' as const), tag: fc.nat({ max: TAGS.length - 1 }) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('text' as const), word: fc.nat({ max: WORDS.length - 1 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('raw' as const), text: fc.nat({ max: RAW.length - 1 }) }) },
)
type History = { pieces: Piece[] }
const arbitrary: fc.Arbitrary<History> = fc.record({ pieces: fc.array(piece, { minLength: 1, maxLength: 12 }) })

function html(h: History): string {
  return h.pieces
    .map((p) => {
      if (p.kind === 'text') return ` ${WORDS[p.word]} `
      if (p.kind === 'raw') return RAW[p.text]!
      if (p.kind === 'close') return `</${TAGS[p.tag]}>`
      const attrs = p.attrs
        .map((a) => {
          const v = SCHEMES[a.value]!
          return ` ${ATTRS[a.name]}=${a.quote === 0 ? `"${v.replace(/"/g, '&quot;')}"` : a.quote === 1 ? `'${v.replace(/'/g, '&#39;')}'` : v.replace(/[\s>"'=<`]/g, '')}`
        })
        .join('')
      return `<${TAGS[p.tag]}${attrs}${p.selfClose ? '/' : ''}>`
    })
    .join('')
}

type Node = { nodeName: string; tagName?: string; attrs?: { name: string; value: string }[]; childNodes?: Node[]; content?: Node; value?: string }

/** Every element of a parsed tree, template contents included */
function* elements(n: Node): Generator<Node> {
  if (n.tagName) yield n
  for (const c of n.childNodes ?? []) yield* elements(c)
  if (n.content) yield* elements(n.content)
}

/** The scheme a browser sees in an address: control characters and spaces at the start and inside the scheme don't count */
const schemeOf = (url: string) => /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\x00-\x20\x7f]+/g, ''))?.[1]?.toLowerCase() ?? null
const okUrl = (url: string) => {
  const s = schemeOf(url)
  return s === null || s === 'http' || s === 'https' || s === 'mailto' || s === 'tel' || (s === 'data' && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(url.replace(/[\x00-\x20\x7f]+/g, '')))
}

/** What a browser finds wrong in a page: tags or attributes off the list, and unsafe addresses */
function problems(out: string): string[] {
  const found: string[] = []
  for (const el of elements(parse(`<!doctype html><body>${out}`))) {
    const allowed = ALLOWED[el.tagName!]
    if (!allowed) {
      found.push(`tag ${el.tagName}`)
      continue
    }
    for (const a of el.attrs ?? []) {
      if (!allowed.includes(a.name)) found.push(`${el.tagName}[${a.name}]`)
      else if ((a.name === 'href' || a.name === 'src') && !okUrl(a.value)) found.push(`${el.tagName}[${a.name}=${a.value}]`)
    }
  }
  return found
}

/** The words of text a parser sees, outside the containers that are dropped whole */
// The containers sanitizeHtml drops with everything in them (html.ts); any other tag that goes keeps its text
const DROPPED = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'form'])
function words(markup: string): string[] {
  const out: string[] = []
  const walk = (n: Node, dropped: boolean) => {
    if (n.nodeName === '#text' && !dropped) out.push(...(n.value ?? '').split(/\s+/).filter((w) => WORDS.includes(w)))
    const drop = dropped || (n.tagName !== undefined && DROPPED.has(n.tagName))
    for (const c of n.childNodes ?? []) walk(c, drop)
  }
  // Read as a page's body reads it (parseFragment alone reads as inside <template>)
  walk(parse(`<!doctype html><body>${markup}`), false)
  return out
}

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits:
    'The layout option and the asset and root rewrites are not generated. CSS is never allowed, so what it could do is not checked. Text is not checked when the input opens svg, math, table or select.',
})

const fixed = [
  {
    name: 'a tab in javascript:',
    history: {
      pieces: [
        { kind: 'open', tag: 0, attrs: [{ name: 0, value: 1, quote: 0 }], selfClose: false },
        { kind: 'text', word: 0 },
      ],
    } as History,
  },
  {
    name: 'an onerror picture',
    history: {
      pieces: [
        {
          kind: 'open',
          tag: 1,
          attrs: [
            { name: 1, value: 0, quote: 2 },
            { name: 4, value: 0, quote: 0 },
          ],
          selfClose: false,
        },
      ],
    } as History,
  },
  {
    // Found by a random seed: a browser opens <div/>, so </div> closes the form too and the word is shown
    name: 'a form after <div/>',
    history: {
      pieces: [
        { kind: 'open', tag: 3, attrs: [], selfClose: true },
        { kind: 'open', tag: 20, attrs: [], selfClose: false },
        { kind: 'close', tag: 3 },
        { kind: 'text', word: 0 },
      ],
    } as History,
  },
]

const run = (h: History) => {
  try {
    return { out: sanitizeHtml(html(h)) }
  } catch (e) {
    return { threw: String(e) }
  }
}

oracleProperty({
  id: 'sanitize-allow-list',
  law: law(
    "For every string of HTML, a browser's parser finds in sanitizeHtml's output only allowed tags and attributes and no address with an unsafe scheme.",
    'html.ts sanitizeHtml: "Keep a small set of harmless tags and attributes"; safeUrl: "Links and images may use http(s), mailto, tel, a relative path, or an inline raster image"',
  ),
  owns: ['src/html.ts#sanitizeHtml', 'src/html.ts#safeUrl'],
  histories: { arbitrary, runs: 400, fixedSeeds: [20261210], fixed },
  model: () => [],
  driver: (h, observe) => {
    const r = run(h)
    observe('problems', 'threw' in r ? [r.threw] : problems(r.out))
  },
  check: (_h, seen, want) => differs('problems', 'allow list', seen[0]?.value, want) ?? pass,
  calibrations: [
    { name: 'a javascript: link kept', law: 'allow list', history: { fixed: 'a tab in javascript:' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: ['a[href=jav\tascript:alert(1)]'] })) },
  ],
})

/**
 * A browser reads what's inside these by rules of their own (a picture breaks
 * out of <svg>, a <form> in a table closes at once and its text moves before
 * the table, <select> ignores most tags), where Hatch's reader keeps it
 * nested, so a container dropped whole there can take text the browser shows
 */
const OWN_RULES = new Set(['svg', 'math', 'table', 'select'])

/** The browser's words the output lost, none when the input opens a tag with rules of its own */
function missing(got: string[], want: string[], h: History): string[] {
  if (h.pieces.some((p) => p.kind === 'open' && OWN_RULES.has(TAGS[p.tag]!))) return []
  const left = [...got]
  return want.filter((w) => {
    const at = left.indexOf(w)
    if (at < 0) return true
    left.splice(at, 1)
    return false
  })
}

oracleProperty({
  id: 'sanitize-keeps-text',
  law: law(
    "For every string of HTML, every word a browser's parser sees as text outside script, style and the other dropped containers is still text in sanitizeHtml's output.",
    'html.ts sanitizeHtml: "everything else becomes text or goes away": a tag that goes keeps its text',
  ),
  owns: ['src/html.ts#sanitizeHtml'],
  histories: { arbitrary, runs: 400, fixedSeeds: [20261210], fixed },
  model: (h) => words(html(h)),
  driver: (h, observe) => {
    const r = run(h)
    observe('words', 'threw' in r ? [r.threw] : words(r.out))
  },
  // More text than the browser shows is allowed: `<iframe/>word` keeps word as plain text, where a browser hides it
  check: (h, seen, want) => differs('words', 'keeps text', missing(seen[0]?.value as string[], want, h), []) ?? pass,
  calibrations: [{ name: 'a word lost', law: 'keeps text', history: { fixed: 'a tab in javascript:' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: [] })) }],
})
