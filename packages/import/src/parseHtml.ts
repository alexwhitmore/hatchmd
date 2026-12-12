/**
 * A small, forgiving HTML parser. No DOM needed, so it runs the same in the
 * browser, Electron, mobile and Node. It handles what note exports actually
 * contain (Notion, Evernote, Apple Notes, OneNote, saved web pages), not
 * every corner of the HTML spec.
 */

export interface HNode {
  tag: string // '#text' for text, '#root' for the document
  attrs: Record<string, string>
  children: HNode[]
  text?: string
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
// What's inside these is text to a browser, never tags (<plaintext> runs to the end)
const RAW = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext'])
// Opening one of these closes an open element of the same kind (or a <p>)
const AUTO_CLOSE: Record<string, string[]> = {
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr', 'td', 'th'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  option: ['option'],
  p: ['p'],
}
const BLOCKS_CLOSE_P = new Set(['div', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'hr', 'section', 'article', 'figure'])

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  larr: '←',
  rarr: '→',
  check: '✓',
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

export function parseHtml(html: string): HNode {
  const root: HNode = { tag: '#root', attrs: {}, children: [] }
  const stack: HNode[] = [root]
  const top = () => stack[stack.length - 1]!
  const closeTo = (tag: string) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i]!.tag === tag) {
        stack.length = i
        return true
      }
    }
    return false
  }
  let i = 0
  const n = html.length
  while (i < n) {
    const lt = html.indexOf('<', i)
    if (lt === -1 || lt > i) {
      const end = lt === -1 ? n : lt
      top().children.push({ tag: '#text', attrs: {}, children: [], text: decodeEntities(html.slice(i, end)) })
      i = end
      continue
    }
    if (html.startsWith('<!--', i)) {
      const e = html.indexOf('-->', i + 4)
      i = e === -1 ? n : e + 3
      continue
    }
    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const e = html.indexOf('>', i)
      i = e === -1 ? n : e + 1
      continue
    }
    const close = html[i + 1] === '/'
    const m = /^<\/?([a-zA-Z][\w:-]*)/.exec(html.slice(i, i + 64))
    if (!m && close && i + 2 < n) {
      // </ and no name: a browser skips it to the next > (</> and </3 x> show nothing)
      const e = html.indexOf('>', i + 2)
      i = e === -1 ? n : e + 1
      continue
    }
    if (!m) {
      top().children.push({ tag: '#text', attrs: {}, children: [], text: '<' })
      i++
      continue
    }
    const tag = m[1]!.toLowerCase()
    // find the end of the tag, respecting quoted attribute values. A quote
    // starts a value only right after = (as a browser reads it): in
    // <a x="1"y"> the second " is part of a name, so the > ends the tag
    let j = i + m[0].length
    let quote: string | null = null
    let afterEq = false
    for (; j < n; j++) {
      const c = html[j]!
      if (quote) {
        if (c === quote) quote = null
      } else if (c === '>') break
      else if (afterEq && (c === '"' || c === "'")) quote = c
      if (c === '=') afterEq = !quote
      else if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r' && c !== '\f') afterEq = false
    }
    const inner = html.slice(i + m[0].length, j)
    i = j + 1
    if (close) {
      if (tag === 'p' && !stack.some((s) => s.tag === 'p')) top().children.push({ tag: 'p', attrs: {}, children: [] })
      else closeTo(tag)
      continue
    }
    const attrs: Record<string, string> = {}
    for (const a of inner.matchAll(/([^\s=/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs[a[1]!.toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '')
    }
    const auto = AUTO_CLOSE[tag]
    if (auto) {
      // only close within the nearest list/table, not across it
      for (let k = stack.length - 1; k > 0; k--) {
        const t = stack[k]!.tag
        if (auto.includes(t)) {
          stack.length = k
          break
        }
        if (t === 'ul' || t === 'ol' || t === 'table' || t === 'tbody' || t === 'thead' || t === 'dl' || t === 'select' || t === 'div') break
      }
    }
    if (BLOCKS_CLOSE_P.has(tag) && top().tag === 'p') stack.pop()
    const node: HNode = { tag, attrs, children: [] }
    top().children.push(node)
    if (RAW.has(tag)) {
      const e = tag === 'plaintext' ? -1 : html.toLowerCase().indexOf(`</${tag}`, i)
      const end = e === -1 ? n : e
      node.children.push({ tag: '#text', attrs: {}, children: [], text: tag === 'textarea' || tag === 'title' ? decodeEntities(html.slice(i, end)) : html.slice(i, end) })
      const gt = e === -1 ? n : html.indexOf('>', e)
      i = gt === -1 ? n : gt + 1
      continue
    }
    // A browser ignores the / in <div/> and opens the tag: only void tags and
    // tags in <svg> or <math> (and those two themselves) close themselves
    const selfClosing = inner.trimEnd().endsWith('/') && (tag === 'svg' || tag === 'math' || stack.some((s) => s.tag === 'svg' || s.tag === 'math'))
    if (!VOID.has(tag) && !selfClosing) stack.push(node)
  }
  return root
}

export function textContent(n: HNode): string {
  return n.tag === '#text' ? (n.text ?? '') : n.children.map(textContent).join('')
}

export function find(n: HNode, pred: (n: HNode) => boolean): HNode | null {
  if (pred(n)) return n
  for (const c of n.children) {
    const hit = find(c, pred)
    if (hit) return hit
  }
  return null
}
