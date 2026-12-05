import { type HNode, parseHtml } from '@hatch/import'

/**
 * Cleans HTML pasted from Word, Google Docs, spreadsheets and web pages
 * before the editor reads it. Those apps describe formatting with inline
 * styles and their own markup, which the editor's parse rules would read
 * wrongly (a whole Google Doc as bold) or not at all (Word lists).
 *
 * What comes out uses a small set of plain tags: p, h1 to h6, ul, ol, li,
 * blockquote, pre, hr, table, tr, th, td, strong, em, s, code, mark, a, br
 * and img. Scripts, styles and every other attribute are gone, except the
 * few the editor reads: a link's href and title, a picture's src and alt,
 * a list's start, a code block's language and a table cell's alignment.
 *
 * HTML marked as copied from a Hatch editor (`data-pm-slice`) keeps its
 * markup, so nothing is lost between notes. Any page can write that mark,
 * so that path still drops scripts, event handlers and unsafe addresses.
 *
 * It works on strings with our own HTML parser, so it needs no DOM.
 */
export function cleanPastedHtml(html: string): string {
  // Copied from a Hatch editor: ProseMirror wrote it and reads it back
  if (/\sdata-pm-slice=/.test(html)) return parseHtml(html).children.map(serializeOwn).join('')
  const nodes = dropLooseBreaks(convert(parseHtml(html).children, newCtx()))
  const out = nodes.some(isBlock) ? wrapLoose(nodes) : nodes
  return out.map(serialize).join('')
}

/** Whether pasted HTML says something in words, not just a picture */
export function pastedHtmlHasText(html: string): boolean {
  return !!html && convert(parseHtml(html).children, newCtx()).some((n) => plainText(n).trim() !== '')
}

interface Ctx {
  /** Inside <pre>: whitespace is kept */
  pre: boolean
  /** Table cells made so far in this paste, across every table */
  cells: { used: number }
}

const newCtx = (): Ctx => ({ pre: false, cells: { used: 0 } })

/**
 * The most table cells one paste may make. A few bytes of colspan and rowspan
 * can ask for millions, which would freeze the tab. Past this, tables come in as text.
 */
const MAX_CELLS = 50_000

const el = (tag: string, children: HNode[] = [], attrs: Record<string, string> = {}): HNode => ({ tag, attrs, children })
const text = (t: string): HNode => ({ tag: '#text', attrs: {}, children: [], text: t })

const INLINE = new Set(['#text', 'strong', 'em', 's', 'code', 'mark', 'a', 'br', 'img'])
const isBlock = (n: HNode) => !INLINE.has(n.tag)

/** Gone with everything inside them */
const DROP = new Set([
  'script',
  'style',
  'meta',
  'link',
  'title',
  'head',
  'xml',
  'col',
  'colgroup',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template',
  'input',
  'button',
  'select',
  'textarea',
  'canvas',
  'video',
  'audio',
])
/** Word's own namespaces: o: is Office filler, v: is vector drawing */
const DROP_PREFIX = /^(o|v):/
const MONO = /mono|courier|consolas|menlo|monaco|source code|fira code|jetbrains|inconsolata|lucida console/i

function styleOf(n: HNode): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (n.attrs.style ?? '').split(';')) {
    const i = part.indexOf(':')
    if (i > 0)
      out[part.slice(0, i).trim().toLowerCase()] = part
        .slice(i + 1)
        .trim()
        .toLowerCase()
  }
  return out
}

const isBold = (weight: string | undefined) => !!weight && (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600)
const notBold = (weight: string | undefined) => !!weight && !isBold(weight)

/** The marks an element's tag and inline style ask for */
function marksOf(n: HNode): string[] {
  const s = styleOf(n)
  const marks: string[] = []
  const tag = n.tag
  const docsWrapper = tag === 'b' && (n.attrs.id ?? '').startsWith('docs-internal-guid')
  if (tag === 'b' || tag === 'strong' ? !docsWrapper && !notBold(s['font-weight']) : isBold(s['font-weight'])) marks.push('strong')
  if (tag === 'i' || tag === 'em' ? s['font-style'] !== 'normal' : s['font-style'] === 'italic' || s['font-style'] === 'oblique') marks.push('em')
  if (tag === 's' || tag === 'strike' || tag === 'del' || /line-through/.test(`${s['text-decoration'] ?? ''} ${s['text-decoration-line'] ?? ''}`)) marks.push('s')
  if (tag === 'code' || tag === 'tt' || tag === 'kbd' || tag === 'samp' || MONO.test(s['font-family'] ?? '')) marks.push('code')
  if (tag === 'mark') marks.push('mark')
  return marks
}

/** Wrap inline content in a mark. Inside blocks, the mark goes down to their inline content */
function applyMark(mark: string, nodes: HNode[]): HNode[] {
  const out: HNode[] = []
  let run: HNode[] = []
  const flush = () => {
    if (run.some((n) => n.tag !== '#text' || n.text!.trim())) out.push(el(mark, run))
    else out.push(...run)
    run = []
  }
  for (const n of nodes) {
    if (!isBlock(n)) {
      run.push(n)
      continue
    }
    flush()
    // Headings are already bold, and code blocks take no marks
    if (n.tag === 'pre' || n.tag === 'hr' || (mark === 'strong' && (/^h[1-6]$/.test(n.tag) || n.tag === 'th'))) out.push(n)
    else out.push({ ...n, children: applyMark(mark, n.children) })
  }
  flush()
  return out
}

const withMarks = (n: HNode, nodes: HNode[]) => marksOf(n).reduce((acc, m) => applyMark(m, acc), nodes)

const plainText = (n: HNode): string => (n.tag === '#text' ? (n.text ?? '') : n.children.map(plainText).join(''))
const hasContent = (nodes: HNode[]): boolean =>
  nodes.some((n) => (n.tag === '#text' ? !!n.text!.trim() : n.tag === 'img' || n.tag === 'hr' || n.tag === 'table' || (n.tag !== 'br' && hasContent(n.children))))

/** Blocks flattened to one line of inline content, for headings and table cells */
function toInline(nodes: HNode[]): HNode[] {
  const out: HNode[] = []
  for (const n of nodes) {
    if (!isBlock(n)) out.push(n.tag === 'br' ? text(' ') : n)
    else if (n.tag !== 'hr') {
      if (out.length) out.push(text(' '))
      out.push(...toInline(n.children))
    }
  }
  return out
}

/** Removes a mark everywhere under these nodes */
const stripMark = (mark: string, nodes: HNode[]): HNode[] =>
  nodes.flatMap((n) => (n.tag === mark ? stripMark(mark, n.children) : n.tag === '#text' ? [n] : [{ ...n, children: stripMark(mark, n.children) }]))

/** Loose inline content between blocks becomes paragraphs. Line breaks between blocks go away */
function wrapLoose(nodes: HNode[]): HNode[] {
  const out: HNode[] = []
  let run: HNode[] = []
  const flush = () => {
    while (run.length && (run[0]!.tag === 'br' || (run[0]!.tag === '#text' && !run[0]!.text!.trim()))) run.shift()
    while (run.length && (run[run.length - 1]!.tag === 'br' || (run[run.length - 1]!.tag === '#text' && !run[run.length - 1]!.text!.trim()))) run.pop()
    if (hasContent(run)) out.push(el('p', run))
    run = []
  }
  for (const n of nodes) {
    if (isBlock(n)) {
      flush()
      out.push(n)
    } else run.push(n)
  }
  flush()
  return out
}

/** A paste that is only blocks and stray <br> between them (Google Docs) loses the breaks */
function dropLooseBreaks(nodes: HNode[]): HNode[] {
  return nodes.some(isBlock) ? nodes.filter((n, i) => !(n.tag === 'br' && (i === 0 || isBlock(nodes[i - 1]!) || i === nodes.length - 1 || isBlock(nodes[i + 1]!)))) : nodes
}

const safeHref = (href: string | undefined) => (href && /^(https?:\/\/|mailto:)/i.test(href.trim()) ? href.trim() : null)

/**
 * Whether an address copied between Hatch notes may stay. Web, mail and phone
 * links and paths inside the vault pass. Addresses that run code or read the
 * disk don't: javascript:, vbscript:, file: and data:, except a small picture as a src.
 */
function safeOwnUrl(value: string, attr: string): boolean {
  // Browsers skip tabs and line breaks inside an address, and control characters and spaces before it
  const v = value.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+/, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(v)?.[1]?.toLowerCase()
  if (!scheme) return true
  if (scheme === 'data') return attr === 'src' && /^data:image\/(png|jpeg|gif|webp)[;,]/i.test(v)
  return scheme !== 'javascript' && scheme !== 'vbscript' && scheme !== 'file'
}

/** Attributes that hold an address a browser may load or follow */
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'data', 'background', 'srcset', 'ping'])

// -- Word lists ---------------------------------------------------------------------

interface WordItem {
  level: number
  ordered: boolean
  start: number | null
  list: string
  content: HNode[]
}

/** `mso-list:l0 level2 lfo1` on a paragraph says it's a list item, and how deep */
function wordListInfo(n: HNode): { level: number; list: string } | null {
  if (n.tag !== 'p' && !/^h[1-6]$/.test(n.tag)) return null
  const m = /mso-list:\s*(l\d+)\s+level(\d+)\s*(lfo\d+)?/i.exec(n.attrs.style ?? '')
  if (m) return { level: Number(m[2]), list: `${m[1]}${m[3] ?? ''}` }
  return null
}

const isListMarker = (n: HNode) => /mso-list:\s*ignore/i.test(n.attrs.style ?? '')

/** Takes the bullet or number Word wrote in front of the text out, and returns it */
function takeMarker(n: HNode): string | null {
  for (let i = 0; i < n.children.length; i++) {
    const c = n.children[i]!
    if (c.tag === '#text') continue
    if (isListMarker(c)) {
      n.children.splice(i, 1)
      return plainText(c)
    }
    const inner = takeMarker(c)
    if (inner !== null) return inner
  }
  return null
}

function wordItem(n: HNode, info: { level: number; list: string }, ctx: Ctx): WordItem {
  const copy: HNode = structuredClone(n)
  const marker = (takeMarker(copy) ?? '').replace(/ /g, ' ').trim()
  const num = /^\(?(\d+|[a-z]{1,4})[.)]$/i.exec(marker)
  const content = withMarks(copy, convert(copy.children, ctx))
  return { level: info.level, list: info.list, ordered: !!num, start: num && /^\d+$/.test(num[1]!) ? Number(num[1]) : null, content: toInline(content) }
}

/** Word's flat list paragraphs, with a level each, as nested lists */
function buildWordLists(items: WordItem[]): HNode[] {
  const out: HNode[] = []
  const stack: { list: HNode; level: number; id: string }[] = []
  for (const it of items) {
    while (stack.length && stack[stack.length - 1]!.level > it.level) stack.pop()
    let top = stack[stack.length - 1]
    // The same level but another kind of list: a new list starts
    if (top && top.level === it.level && (top.list.tag === 'ol') !== it.ordered) {
      stack.pop()
      top = undefined
    }
    if (!top || top.level < it.level) {
      const list = el(it.ordered ? 'ol' : 'ul', [], it.ordered && it.start !== null && it.start !== 1 ? { start: String(it.start) } : {})
      const parent = stack[stack.length - 1]
      if (parent) {
        if (!parent.list.children.length) parent.list.children.push(el('li', [el('p')]))
        parent.list.children[parent.list.children.length - 1]!.children.push(list)
      } else out.push(list)
      top = { list, level: it.level, id: it.list }
      stack.push(top)
    }
    top.list.children.push(el('li', [el('p', it.content)]))
  }
  return out
}

// -- Tables -------------------------------------------------------------------------

/** A table as plain rows: merged cells are split, every row is as wide as the widest */
function table(n: HNode, ctx: Ctx): HNode[] {
  const rows: HNode[] = []
  const collect = (p: HNode) => {
    for (const c of p.children) {
      if (c.tag === 'tr') rows.push(c)
      else if (c.tag === 'thead' || c.tag === 'tbody' || c.tag === 'tfoot') collect(c)
    }
  }
  collect(n)
  const budget = ctx.cells
  const grid: (Cell | undefined)[][] = []
  let spanned = 0
  let tooBig = budget.used >= MAX_CELLS
  for (let r = 0; r < rows.length && !tooBig; r++) {
    const line = (grid[r] ??= [])
    let c = 0
    for (const cell of rows[r]!.children) {
      if (cell.tag !== 'td' && cell.tag !== 'th') continue
      while (line[c] !== undefined) c++
      const colspan = Math.min(Math.max(Number(cell.attrs.colspan) || 1, 1), 200)
      const rowspan = Math.min(Math.max(Number(cell.attrs.rowspan) || 1, 1), rows.length - r)
      spanned += colspan * rowspan
      if (budget.used + spanned > MAX_CELLS) {
        tooBig = true
        break
      }
      const content = toInline(convert(cell.children, ctx))
      line[c] = { content: r === 0 ? stripMark('strong', content) : cell.tag === 'th' ? content : withMarks(cell, content), align: cellAlign(cell) }
      // The cells a merged cell covered stay, empty
      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          if (dr === 0 && dc === 0) continue
          const target = (grid[r + dr] ??= [])
          if (target[c + dc] === undefined) target[c + dc] = { content: [], align: null }
        }
      }
      c += colspan
    }
  }
  const width = tooBig ? 0 : Math.max(0, ...grid.map((g) => g.length))
  // Every row is filled out to the widest, so a wide row costs cells on all of them
  if (tooBig || budget.used + grid.length * width > MAX_CELLS) {
    budget.used = MAX_CELLS
    return rows.flatMap((row) => {
      const words = row.children.map((cell) => plainText(cell).replace(/\s+/g, ' ').trim()).filter(Boolean)
      return words.length ? [el('p', [text(words.join(' '))])] : []
    })
  }
  if (!width) return []
  budget.used += grid.length * width
  // One cell is a layout box, not a table
  if (grid.length === 1 && width === 1) return grid[0]![0]?.content ?? []
  // A Markdown table aligns whole columns. A column takes the alignment its filled cells
  // under the header agree on (Excel right-aligns numbers but not their heading)
  const aligns = Array.from({ length: width }, (_, c) => {
    const body = grid.length > 1 ? grid.slice(1) : grid
    const found = new Set(
      body
        .map((line) => line[c])
        .filter((cell) => cell && hasContent(cell.content))
        .map((cell) => cell!.align),
    )
    return found.size === 1 ? [...found][0]! : null
  })
  return [
    el(
      'table',
      grid.map((line, r) =>
        el(
          'tr',
          Array.from({ length: width }, (_, c) => el(r === 0 ? 'th' : 'td', line[c]?.content ?? [], aligns[c] ? { style: `text-align: ${aligns[c]}` } : {})),
        ),
      ),
    ),
  ]
}

interface Cell {
  content: HNode[]
  align: string | null
}

/** Centered or right-aligned, from the cell's style or its align attribute. Left is what a cell is anyway */
function cellAlign(cell: HNode): string | null {
  const a = styleOf(cell)['text-align'] || (cell.attrs.align ?? '').trim().toLowerCase()
  return a === 'center' || a === 'right' ? a : null
}

// -- Code blocks --------------------------------------------------------------------

/** Tags that start and end a line of their own inside a code block */
const PRE_LINE = new Set(['p', 'li', 'tr', 'blockquote', 'ul', 'ol', 'table', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

/** The text of a code block. Lines made with <br> or with a box per line stay lines, and spaces stay */
function preText(pre: HNode): string {
  let out = ''
  const walk = (n: HNode) => {
    if (n.tag === '#text') out += (n.text ?? '').replace(/\r\n?/g, '\n')
    else if (n.tag === 'br') out += '\n'
    else if (DROP.has(n.tag) || DROP_PREFIX.test(n.tag)) return
    else {
      const line = PRE_LINE.has(n.tag) || BLOCK_BOXES.has(n.tag)
      if (line && out && !out.endsWith('\n')) out += '\n'
      n.children.forEach(walk)
      if (line && out && !out.endsWith('\n')) out += '\n'
    }
  }
  pre.children.forEach(walk)
  // A browser skips the line break right after <pre>, and the last line needs none
  return out.replace(/^\n/, '').replace(/\n+$/, '')
}

/** The language a code block names: class="language-js" or "lang-js", or data-lang, on the pre or its code */
function codeLang(n: HNode): string {
  const own = /(?:^|\s)lang(?:uage)?-(\S+)/.exec(n.attrs.class ?? '')?.[1] ?? n.attrs['data-lang'] ?? n.attrs['data-language'] ?? ''
  if (/^[\w+#.-]{1,32}$/.test(own)) return own.toLowerCase()
  if (n.tag !== 'pre' && n.tag !== 'code' && n.tag !== 'span' && n.tag !== 'div') return ''
  for (const c of n.children) {
    const inner = c.tag === '#text' ? '' : codeLang(c)
    if (inner) return inner
  }
  return ''
}

// -- The walk -----------------------------------------------------------------------

function list(n: HNode, ctx: Ctx): HNode {
  const items: HNode[] = []
  for (const c of n.children) {
    if (c.tag === 'li') {
      const body = wrapLoose(convert(c.children, ctx))
      // An item starts with a paragraph, whatever else it holds
      if (!body.length || body[0]!.tag !== 'p') body.unshift(el('p'))
      items.push(el('li', withMarks(c, body)))
    } else if (c.tag === 'ul' || c.tag === 'ol') {
      // Google Docs puts a nested list beside the item it belongs to, not inside it
      if (!items.length) items.push(el('li', [el('p')]))
      items[items.length - 1]!.children.push(list(c, ctx))
    }
  }
  const start: Record<string, string> = n.tag === 'ol' && /^\d+$/.test(n.attrs.start ?? '') && n.attrs.start !== '1' ? { start: n.attrs.start! } : {}
  return el(n.tag, items, start)
}

function wordHeadingLevel(n: HNode): number | null {
  const cls = n.attrs.class ?? ''
  const m = /^MsoHeading([1-6])$/i.exec(cls)
  if (m) return Number(m[1])
  return /^MsoTitle$/i.test(cls) ? 1 : null
}

function convert(nodes: HNode[], ctx: Ctx): HNode[] {
  const out: HNode[] = []
  let wordItems: WordItem[] = []
  const flushList = () => {
    if (wordItems.length) out.push(...buildWordLists(wordItems))
    wordItems = []
  }
  for (const n of nodes) {
    if (n.tag === '#text') {
      // Between Word's list paragraphs there is only the line break of the source
      if (wordItems.length && !n.text!.trim()) continue
      flushList()
      // Word and Docs space things out with non-breaking spaces
      out.push(text(ctx.pre ? n.text! : n.text!.replace(/ /g, ' ')))
      continue
    }
    const info = wordListInfo(n)
    if (info) {
      wordItems.push(wordItem(n, info, ctx))
      continue
    }
    flushList()
    out.push(...element(n, ctx))
  }
  flushList()
  return out
}

function element(n: HNode, ctx: Ctx): HNode[] {
  const tag = n.tag
  if (DROP.has(tag) || DROP_PREFIX.test(tag) || isListMarker(n)) return []
  switch (tag) {
    case 'br':
      return [el('br')]
    case 'hr':
      return [el('hr')]
    case 'img': {
      const src = n.attrs.src?.trim()
      // Word points at files on the computer it ran on: nothing to show
      return src && /^https?:\/\//i.test(src) ? [el('img', [], { src, ...(n.attrs.alt ? { alt: n.attrs.alt } : {}) })] : []
    }
    case 'a': {
      const kids = convert(n.children, ctx)
      const href = safeHref(n.attrs.href)
      if (!href || kids.some(isBlock)) return kids
      const title = (n.attrs.title ?? '').trim()
      return hasContent(kids) ? [el('a', kids, { href, ...(title ? { title } : {}) })] : kids
    }
    case 'pre': {
      const lang = codeLang(n)
      return [el('pre', [text(preText(n))], lang ? { 'data-lang': lang } : {})]
    }
    case 'ul':
    case 'ol':
      return [list(n, ctx)]
    case 'li':
      // An item outside a list
      return wrapLoose(convert(n.children, ctx))
    case 'table':
      return table(n, ctx)
    case 'thead':
    case 'tbody':
    case 'tfoot':
    case 'tr':
    case 'td':
    case 'th':
    case 'caption':
      // Table parts without their table: keep what they say
      return wrapLoose(convert(n.children, ctx))
    case 'blockquote': {
      const body = wrapLoose(convert(n.children, ctx))
      return body.length ? [el('blockquote', withMarks(n, body))] : []
    }
  }
  const level = /^h[1-6]$/.test(tag) ? Number(tag[1]) : tag === 'p' ? wordHeadingLevel(n) : null
  if (level) {
    const body = stripMark('strong', toInline(withMarks(n, convert(n.children, ctx))))
    return hasContent(body) ? [el(`h${level}`, body)] : []
  }
  const kids = withMarks(n, convert(n.children, ctx))
  if (tag === 'p') {
    if (kids.some(isBlock)) return wrapLoose(kids)
    // Word and Docs add empty paragraphs for spacing
    return hasContent(kids) ? [el('p', kids)] : []
  }
  if (BLOCK_BOXES.has(tag)) {
    if (kids.some(isBlock)) return wrapLoose(kids)
    return hasContent(kids) ? [el('p', kids)] : []
  }
  // span, font, u, sup and anything unknown: only what's inside counts
  return kids
}

/** Boxes that start a new line in a browser */
const BLOCK_BOXES = new Set(['div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'address', 'dl', 'dt', 'dd', 'details', 'summary', 'center'])

// -- Writing it out -----------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;')

function serialize(n: HNode): string {
  if (n.tag === '#text') return esc(n.text ?? '')
  const attrs = Object.entries(n.attrs)
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join('')
  if (n.tag === 'br' || n.tag === 'hr' || n.tag === 'img') return `<${n.tag}${attrs}>`
  const inner = n.children.map(serialize).join('')
  // A browser skips one line break right after <pre>: write it twice to keep a blank first line
  return `<${n.tag}${attrs}>${n.tag === 'pre' && inner.startsWith('\n') ? '\n' : ''}${inner}</${n.tag}>`
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

/**
 * Writes the editor's own clipboard HTML back out as it came: every tag and
 * attribute stays. Only what could run code goes: scripts, event handlers
 * and addresses that fail `safeOwnUrl`. Writing it out again from the parsed
 * tree means a browser can't read the result differently than we did.
 */
function serializeOwn(n: HNode): string {
  if (n.tag === '#text') return esc(n.text ?? '')
  if (n.tag === 'script') return ''
  const attrs = Object.entries(n.attrs)
    .filter(([k, v]) => /^[^\s"'<>/=`]+$/.test(k) && !/^on/i.test(k) && !(URL_ATTRS.has(k) && !(k === 'srcset' ? !/(?:javascript|vbscript|file|data):/i.test(v) : safeOwnUrl(v, k))))
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join('')
  if (VOID.has(n.tag)) return `<${n.tag}${attrs}>`
  // A stylesheet is read as written, not as HTML text
  const inner = n.tag === 'style' ? n.children.map((c) => c.text ?? '').join('') : n.children.map(serializeOwn).join('')
  return `<${n.tag}${attrs}>${inner}</${n.tag}>`
}
