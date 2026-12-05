/**
 * A small, forgiving HTML parser and an HTML-to-Markdown converter. No DOM
 * needed, so it runs the same in the browser, Electron, mobile and Node.
 * It handles what note exports actually contain (Notion, Evernote, Apple
 * Notes, OneNote, saved web pages), not every corner of the HTML spec.
 */

export interface HNode {
  tag: string // '#text' for text, '#root' for the document
  attrs: Record<string, string>
  children: HNode[]
  text?: string
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const RAW = new Set(['script', 'style', 'title', 'textarea'])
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
    if (!m) {
      top().children.push({ tag: '#text', attrs: {}, children: [], text: '<' })
      i++
      continue
    }
    const tag = m[1]!.toLowerCase()
    // find the end of the tag, respecting quoted attribute values
    let j = i + m[0].length
    let quote: string | null = null
    for (; j < n; j++) {
      const c = html[j]
      if (quote) {
        if (c === quote) quote = null
      } else if (c === '"' || c === "'") quote = c
      else if (c === '>') break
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
      const e = html.toLowerCase().indexOf(`</${tag}`, i)
      const end = e === -1 ? n : e
      node.children.push({ tag: '#text', attrs: {}, children: [], text: tag === 'textarea' || tag === 'title' ? decodeEntities(html.slice(i, end)) : html.slice(i, end) })
      const gt = e === -1 ? n : html.indexOf('>', e)
      i = gt === -1 ? n : gt + 1
      continue
    }
    if (!VOID.has(tag) && !inner.trimEnd().endsWith('/')) stack.push(node)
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

// ---------------------------------------------------------------------------

export interface ToMarkdownOptions {
  /** Rewrite a link href. Return `[[Name]]`-style text by returning `{ wiki }`. */
  link?: (href: string, text: string) => { href: string } | { wiki: string } | null
  /** Rewrite an image src; return null to drop the image */
  image?: (src: string, alt: string) => string | null
}

const BLOCK = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'pre',
  'blockquote',
  'table',
  'hr',
  'dl',
  'dt',
  'dd',
  'details',
  'summary',
  'body',
  'html',
  '#root',
  'en-note',
  'form',
  'fieldset',
])
const SKIP = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noscript', 'template', 'svg', 'button', 'input', 'select', 'iframe'])

const escapeInline = (s: string) =>
  s
    .replace(/([\\`*_[\]<>])/g, '\\$1')
    .replace(/^(\s*)([#+-])(\s)/, '$1\\$2$3')
    .replace(/^(\s*\d+)([.)])(\s)/, '$1\\$2$3')

/** Convert HTML to Markdown. */
export function htmlToMarkdown(html: string | HNode, opts: ToMarkdownOptions = {}): string {
  const root = typeof html === 'string' ? parseHtml(html) : html
  const body = find(root, (n) => n.tag === 'body' || n.tag === 'en-note') ?? root
  const out = blocks(body.children, opts, '').join('\n\n')
  return out.replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

function isBlock(n: HNode) {
  return n.tag !== '#text' && BLOCK.has(n.tag)
}

/** Render a list of nodes as Markdown blocks. Inline runs become paragraphs. */
function blocks(nodes: HNode[], o: ToMarkdownOptions, indent: string): string[] {
  const out: string[] = []
  let run: HNode[] = []
  const flushRun = () => {
    const text = inline(run, o)
      .replace(/[ \t]+\n/g, '\n')
      .trim()
    if (text) out.push(text)
    run = []
  }
  for (const n of nodes) {
    if (SKIP.has(n.tag)) continue
    if (!isBlock(n)) {
      run.push(n)
      continue
    }
    flushRun()
    const b = block(n, o, indent)
    if (b) out.push(b)
  }
  flushRun()
  return out
}

function block(n: HNode, o: ToMarkdownOptions, indent: string): string {
  switch (n.tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const t = inline(n.children, o).replace(/\n+/g, ' ').trim()
      return t ? `${'#'.repeat(Number(n.tag[1]))} ${t}` : ''
    }
    case 'hr':
      return '---'
    case 'pre': {
      const code = find(n, (c) => c.tag === 'code')
      const lang = (code?.attrs.class ?? n.attrs.class ?? '').match(/language-([\w+-]+)/)?.[1] ?? ''
      const text = textContent(n).replace(/\n$/, '')
      const fence = text.includes('```') ? '~~~' : '```'
      return `${fence}${lang}\n${text}\n${fence}`
    }
    case 'blockquote': {
      const inner = blocks(n.children, o, '').join('\n\n')
      return inner
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n')
    }
    case 'ul':
    case 'ol':
      return list(n, o, indent)
    case 'table':
      return table(n, o)
    case 'details': {
      const sum = n.children.find((c) => c.tag === 'summary')
      const rest = n.children.filter((c) => c !== sum)
      const title = sum ? inline(sum.children, o).trim() : 'Details'
      const body = blocks(rest, o, '').join('\n\n')
      return (
        `> [!note]- ${title}\n` +
        body
          .split('\n')
          .map((l) => (l ? `> ${l}` : '>'))
          .join('\n')
      )
    }
    case 'dl':
      return blocks(n.children, o, indent).join('\n\n')
    case 'dt':
      return `**${inline(n.children, o).trim()}**`
    default: {
      // Notion callouts, Evernote checklists and plain divs
      if (n.tag === 'figure' || n.tag === 'aside') {
        const cls = n.attrs.class ?? ''
        if (/callout/.test(cls)) {
          const body = blocks(n.children, o, '').join('\n\n')
          return (
            '> [!note]\n' +
            body
              .split('\n')
              .map((l) => (l ? `> ${l}` : '>'))
              .join('\n')
          )
        }
      }
      return blocks(n.children, o, indent).join('\n\n')
    }
  }
}

function list(n: HNode, o: ToMarkdownOptions, indent: string): string {
  const ordered = n.tag === 'ol'
  let k = Number(n.attrs.start) || 1
  const todo = /to-do|checklist/.test(n.attrs.class ?? '')
  const items: string[] = []
  for (const li of n.children) {
    if (li.tag !== 'li') {
      if (li.tag === 'ul' || li.tag === 'ol') items.push(list(li, o, indent + '  '))
      continue
    }
    // A checkbox inside the item makes it a task
    const box = find(li, (c) => c.tag === 'input' && (c.attrs.type ?? '').toLowerCase() === 'checkbox') ?? find(li, (c) => c.tag === 'en-todo')
    const checked = box ? 'checked' in box.attrs && box.attrs.checked !== 'false' : /checked|checkbox-on/.test(li.attrs.class ?? '')
    const isTask = !!box || todo || /checkbox/.test(li.attrs.class ?? '')
    const marker = ordered ? `${k++}.` : '-'
    const pad = ' '.repeat(marker.length + 1)
    const nested = li.children.filter((c) => c.tag === 'ul' || c.tag === 'ol')
    const own = li.children.filter((c) => !nested.includes(c))
    const body = blocks(own, o, '').join('\n\n')
    const lines = body.split('\n')
    let item = `${indent}${marker} ${isTask ? `[${checked ? 'x' : ' '}] ` : ''}${lines[0] ?? ''}`
    for (const l of lines.slice(1)) item += '\n' + (l ? indent + pad + l : '')
    for (const sub of nested) item += '\n' + list(sub, o, indent + pad)
    items.push(item)
  }
  return items.join('\n')
}

function table(n: HNode, o: ToMarkdownOptions): string {
  const rows: string[][] = []
  let header = false
  const walk = (x: HNode) => {
    for (const c of x.children) {
      if (c.tag === 'tr') {
        const cells = c.children.filter((d) => d.tag === 'td' || d.tag === 'th')
        if (!rows.length && cells.some((d) => d.tag === 'th')) header = true
        rows.push(
          cells.map((d) =>
            inline(
              d.children.flatMap((e) => (isBlock(e) ? [...e.children, { tag: 'br', attrs: {}, children: [] }] : [e])),
              o,
            )
              .replace(/\n+/g, '<br>')
              .replace(/(<br>)+$/, '')
              .replace(/\|/g, '\\|')
              .trim(),
          ),
        )
      } else if (c.tag === 'thead') {
        header = true
        walk(c)
      } else if (c.tag !== '#text') walk(c)
    }
  }
  walk(n)
  if (!rows.length) return ''
  const width = Math.max(...rows.map((r) => r.length))
  const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill('')]
  const head = header ? pad(rows.shift()!) : Array<string>(width).fill('')
  const line = (r: string[]) => `| ${r.join(' | ')} |`
  return [line(head), line(Array<string>(width).fill('---')), ...rows.map((r) => line(pad(r)))].join('\n')
}

function inline(nodes: HNode[], o: ToMarkdownOptions): string {
  let s = ''
  for (const n of nodes) s += inlineNode(n, o)
  return s
}

function wrap(mark: string, inner: string) {
  // Keep spaces outside the markers: "** bold**" is not bold in Markdown
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : inner
}

function inlineNode(n: HNode, o: ToMarkdownOptions): string {
  if (n.tag === '#text') return escapeInline((n.text ?? '').replace(/\s+/g, ' ').replace(/\u00a0/g, ' '))
  if (SKIP.has(n.tag) && n.tag !== 'input') return ''
  const kids = () => inline(n.children, o)
  const style = n.attrs.style ?? ''
  switch (n.tag) {
    case 'br':
      return '\n'
    case 'strong':
    case 'b':
      return wrap('**', kids())
    case 'em':
    case 'i':
      return wrap('*', kids())
    case 's':
    case 'del':
    case 'strike':
      return wrap('~~', kids())
    case 'mark':
      return wrap('==', kids())
    case 'code': {
      const t = textContent(n)
      const ticks = t.includes('`') ? '``' : '`'
      return t ? `${ticks}${ticks.length > 1 ? ' ' : ''}${t}${ticks.length > 1 ? ' ' : ''}${ticks}` : ''
    }
    case 'a': {
      const text = kids().trim()
      const href = n.attrs.href ?? ''
      if (!href) return text
      const r = o.link ? o.link(href, text) : { href }
      if (!r) return text
      if ('wiki' in r) return text && text !== r.wiki ? `[[${r.wiki}|${text}]]` : `[[${r.wiki}]]`
      return `[${text || r.href}](${r.href.replace(/ /g, '%20').replace(/\)/g, '%29')})`
    }
    case 'img': {
      const src = n.attrs.src ?? ''
      const alt = n.attrs.alt ?? ''
      const to = o.image ? o.image(src, alt) : src
      if (!to) return ''
      return to.startsWith('[[') ? `!${to}` : `![${alt.replace(/[[\]]/g, '')}](${to.replace(/ /g, '%20')})`
    }
    case 'input':
      return ''
    case 'span':
    case 'font': {
      let t = kids()
      if (/font-weight:\s*(bold|[6-9]00)/.test(style)) t = wrap('**', t)
      if (/font-style:\s*italic/.test(style)) t = wrap('*', t)
      if (/line-through/.test(style)) t = wrap('~~', t)
      return t
    }
    case 'sup':
    case 'sub':
    case 'u':
    case 'small':
    case 'abbr':
    case 'cite':
    case 'q':
    case 'time':
    case 'label':
      return kids()
    default:
      if (isBlock(n)) return '\n' + blocks([n], o, '').join('\n\n') + '\n'
      return kids()
  }
}
