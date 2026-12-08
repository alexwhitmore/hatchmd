/**
 * An HTML-to-Markdown converter, on the parser in parseHtml.ts (apart, so an
 * editor's paste cleanup can use the parser without this)
 */
import { find, type HNode, parseHtml, textContent } from './parseHtml.ts'

export { find, type HNode, parseHtml, textContent }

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
