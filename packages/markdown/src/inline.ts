import type { Inline, Mark } from './ast.ts'

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/
const ALNUM = /[\p{L}\p{N}]/u

/** How many characters of `ch` start at `i` */
function runAt(src: string, i: number, ch: string): number {
  let j = i
  while (src[j] === ch) j++
  return j - i
}

/** A regex run at one position (sticky), without copying the rest of the text */
function execAt(re: RegExp, src: string, i: number): RegExpExecArray | null {
  re.lastIndex = i
  return re.exec(src)
}

const AUTOLINK = /<((?:https?|mailto):[^\s<>]+)>/y

/**
 * What the scans for closers share in one parseInline call: where scans already failed, and
 * how much scanning is left. The budget only runs out on text built to be slow (thousands of
 * openers with no closers); then the openers left read as plain text, as they would anyway.
 */
interface Scan {
  failed: Map<string, number>
  left: number
}

/**
 * Parse inline Markdown (Obsidian flavor) into flat runs.
 *
 * Every scan for a closer starts at an opener, so text full of openers with no closers
 * ("*a *a *a", "[[[[") would make each scan run to the end. Scans that fail remember
 * where they failed, and every scan draws on one budget (`Scan`), so parsing stays close to linear.
 */
export function parseInline(src: string, marks: Mark[] = []): Inline[] {
  const scan: Scan = { failed: new Map(), left: 64 * src.length + 10_000 }
  const out: Inline[] = []
  let buf = ''
  const flush = () => {
    if (buf) {
      pushText(out, buf, marks)
      buf = ''
    }
  }

  let i = 0
  while (i < src.length) {
    const ch = src[i]!

    // Escapes
    if (ch === '\\') {
      const next = src[i + 1]
      if (next === '\n') {
        flush()
        out.push({ type: 'hardBreak', style: 'backslash' })
        i += 2
        continue
      }
      if (next !== undefined && PUNCT.test(next)) {
        buf += next
        i += 2
        continue
      }
    }

    // Line breaks
    if (ch === '\n') {
      if (buf.endsWith('  ')) {
        buf = buf.replace(/ {2,}$/, '')
        flush()
        out.push({ type: 'hardBreak', style: 'spaces' })
      } else {
        buf = buf.replace(/[ \t]+$/, '')
        flush()
        out.push({ type: 'softBreak' })
      }
      i += 1
      // leading spaces on a continuation line are not content
      while (src[i] === ' ' || src[i] === '\t') i++
      continue
    }

    // Opaque constructs kept exactly as written
    const raw = matchRaw(src, i, scan)
    if (raw) {
      flush()
      pushText(out, raw, [...marks, { type: 'raw' }])
      i += raw.length
      continue
    }

    // Code spans
    if (ch === '`') {
      const len = runAt(src, i, '`')
      const close = findCodeClose(src, i + len, len, scan)
      if (close !== -1) {
        flush()
        let code = src.slice(i + len, close).replace(/\n/g, ' ')
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) {
          code = code.slice(1, -1)
        }
        pushText(out, code, [...marks, { type: 'code' }])
        i = close + len
        continue
      }
      buf += src.slice(i, i + len)
      i += len
      continue
    }

    // Wikilinks and embeds
    if (src.startsWith('[[', i) || src.startsWith('![[', i)) {
      const embed = ch === '!'
      const open = embed ? 3 : 2
      const close = findWikiClose(src, i + open, scan)
      const inner = close === -1 ? '' : src.slice(i + open, close)
      if (close !== -1 && inner && !inner.includes('\n')) {
        flush()
        const bar = inner.indexOf('|')
        const target = bar === -1 ? inner : inner.slice(0, bar)
        const alias = bar === -1 ? undefined : inner.slice(bar + 1)
        out.push({ type: 'wikilink', target, ...(alias !== undefined ? { alias } : {}), embed, marks })
        i = close + 2
        continue
      }
    }

    // Images
    if (src.startsWith('![', i)) {
      const link = parseLinkAt(src, i + 1, scan)
      if (link) {
        flush()
        out.push({
          type: 'image',
          src: link.href,
          alt: link.text,
          ...(link.title !== undefined ? { title: link.title } : {}),
          marks,
        })
        i = link.end
        continue
      }
    }

    // Links
    if (ch === '[') {
      const link = parseLinkAt(src, i, scan)
      if (link) {
        flush()
        const mark: Mark = { type: 'link', href: link.href, ...(link.title !== undefined ? { title: link.title } : {}) }
        out.push(...parseInline(link.text, [...marks, mark]))
        i = link.end
        continue
      }
    }

    // Autolinks
    if (ch === '<') {
      const m = execAt(AUTOLINK, src, i)
      if (m) {
        flush()
        pushText(out, m[1]!, [...marks, { type: 'link', href: m[1]! }])
        i += m[0].length
        continue
      }
    }

    // Emphasis family
    const delim = matchDelimiter(src, i)
    if (delim) {
      const close = findDelimiterClose(src, i + delim.token.length, delim.token, scan)
      if (close !== -1) {
        flush()
        const inner = src.slice(i + delim.token.length, close)
        out.push(...parseInline(inner, [...marks, ...delim.marks]))
        i = close + delim.token.length
        continue
      }
    }

    buf += ch
    i += 1
  }
  flush()
  return out
}

const HTML_TAG = /<\/?[a-zA-Z][\w-]*(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/y
const DISPLAY_MATH = /\$\$[^$\n]+?\$\$/y
const INLINE_MATH = /\$(?=\S)((?:\\.|[^$\\\n])*?\S)\$(?!\d)/y
const FOOTNOTE_REF = /\[\^[^\]\s]+\]/y

/** Inline constructs Hatch doesn't model but must never alter. */
function matchRaw(src: string, i: number, scan?: Scan): string | null {
  const c = src[i]
  if (c === '<') {
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i)
      return end === -1 ? null : src.slice(i, end + 3)
    }
    const m = execAt(HTML_TAG, src, i)
    if (m) return m[0]
    return null
  }
  if (c === '$') {
    // $$inline display$$ or $inline$ (no space just inside the dollars)
    const dd = execAt(DISPLAY_MATH, src, i)
    if (dd) return dd[0]
    const m = execAt(INLINE_MATH, src, i)
    if (m && src[i - 1] !== '\\') return m[0]
    return null
  }
  if (c === '[' && src[i + 1] !== '[') {
    if (src[i - 1] === '!' || src[i - 1] === '[') return null
    // footnote ref [^id]
    const fn = execAt(FOOTNOTE_REF, src, i)
    if (fn) return fn[0]
    // reference links [text][ref], [text][] and shortcut [text] (not followed by "(")
    const bal = balanced(src, i, scan)
    if (bal === -1) return null
    const after = src[bal + 1]
    if (after === '(') return null
    if (after === '[') {
      const end = src.indexOf(']', bal + 2)
      if (end !== -1 && !src.slice(bal + 2, end).includes('[')) return src.slice(i, end + 1)
    }
    return src.slice(i, bal + 1)
  }
  return null
}

/**
 * Index of the "]" closing the "[" at `start`, or -1.
 *
 * A scan that reaches the end of its line without closing also tells later starts on that
 * line something: one after the last "]" can't close, since no "]" follows it. `scan.failed`
 * keeps that range, so a run of "[" is scanned once.
 */
function balanced(src: string, start: number, scan?: Scan): number {
  if (scan && failedAt(scan, '[', start)) return -1
  let depth = 0
  let lastClose = -1
  let j = start
  for (; j < src.length; j++) {
    if (scan && --scan.left < 0) return -1
    const ch = src[j]
    if (ch === '\\') {
      j++
      continue
    }
    if (ch === '\n') break
    if (ch === '[') depth++
    else if (ch === ']') {
      lastClose = j
      if (--depth === 0) return j
    }
  }
  if (scan) failRange(scan, '[', Math.max(start, lastClose + 1), j)
  return -1
}

/** Find the "]]" that closes a wikilink, allowing balanced brackets inside. */
function findWikiClose(src: string, from: number, scan?: Scan): number {
  if (scan && failedAt(scan, '[[', from)) return -1
  let depth = 0
  let lastClose = -1
  let j = from
  for (; j < src.length - 1; j++) {
    if (scan && --scan.left < 0) return -1
    const ch = src[j]
    if (ch === '\n') break
    if (ch === '[') depth++
    else if (ch === ']') {
      lastClose = j
      if (depth === 0 && src[j + 1] === ']') return j
      if (depth > 0) depth--
    }
  }
  if (scan) failRange(scan, '[[', Math.max(from, lastClose + 1), j)
  return -1
}

/** Starts from `from` up to (not including) `to` are known to find no closer of this kind */
function failRange(scan: Scan, kind: string, from: number, to: number) {
  scan.failed.set(kind, from)
  scan.failed.set(`${kind}:end`, to)
}
const failedAt = (scan: Scan, kind: string, at: number) => at >= (scan.failed.get(kind) ?? Infinity) && at < (scan.failed.get(`${kind}:end`) ?? -1)

function pushText(out: Inline[], text: string, marks: Mark[]) {
  const last = out[out.length - 1]
  if (last && last.type === 'text' && sameMarks(last.marks, marks)) {
    last.text += text
  } else {
    out.push({ type: 'text', text, marks: [...marks] })
  }
}

function sameMarks(a: Mark[], b: Mark[]): boolean {
  if (a.length !== b.length) return false
  return a.every((m) => b.some((n) => markEq(m, n)))
}

function markEq(a: Mark, b: Mark): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'link' && b.type === 'link') return a.href === b.href && a.title === b.title
  return true
}

function findCodeClose(src: string, from: number, len: number, scan?: Scan): number {
  let i = from
  while (i < src.length) {
    if (scan && --scan.left < 0) return -1
    const j = src.indexOf('`', i)
    if (j === -1) return -1
    const run = runAt(src, j, '`')
    if (run === len) return j
    i = j + run
  }
  return -1
}

interface LinkMatch {
  text: string
  href: string
  title?: string
  end: number
}

const LINK_TAIL = /\(\s*(<[^>]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+("[^"]*"|'[^']*'))?\s*\)/y

/** Parse `[text](href "title")` starting at the `[`. */
function parseLinkAt(src: string, start: number, scan?: Scan): LinkMatch | null {
  if (src[start] !== '[') return null
  // Like balanced(), but a link's text may run over lines
  if (scan && failedAt(scan, 'link', start)) return null
  let depth = 0
  let lastClose = -1
  let i = start
  for (; i < src.length; i++) {
    if (scan && --scan.left < 0) return null
    const c = src[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '[') depth++
    else if (c === ']') {
      lastClose = i
      depth--
      if (depth === 0) break
    }
  }
  if (depth !== 0) {
    if (scan) failRange(scan, 'link', Math.max(start, lastClose + 1), src.length)
    return null
  }
  if (src[i + 1] !== '(') return null
  const text = src.slice(start + 1, i)
  const m = execAt(LINK_TAIL, src, i + 1)
  if (!m) return null
  let href = m[1]!
  if (href.startsWith('<')) href = href.slice(1, -1)
  const title = m[2] ? m[2].slice(1, -1) : undefined
  return { text, href, ...(title !== undefined ? { title } : {}), end: i + 1 + m[0].length }
}

interface Delim {
  token: string
  marks: Mark[]
}

function matchDelimiter(src: string, i: number): Delim | null {
  const at = (t: string) => src.startsWith(t, i)
  const next = (n: number) => src[i + n]
  if (at('***') && next(3) && next(3) !== ' ') return { token: '***', marks: [{ type: 'strong' }, { type: 'em' }] }
  if ((at('**') || at('__')) && next(2) && next(2) !== ' ') {
    if (at('__') && i > 0 && ALNUM.test(src[i - 1]!)) return null
    return { token: src.slice(i, i + 2), marks: [{ type: 'strong' }] }
  }
  if (at('~~') && next(2) && next(2) !== ' ') return { token: '~~', marks: [{ type: 'strike' }] }
  if (at('==') && next(2) && next(2) !== ' ' && next(2) !== '=') return { token: '==', marks: [{ type: 'highlight' }] }
  const c = src[i]
  if ((c === '*' || c === '_') && next(1) && next(1) !== ' ' && next(1) !== c) {
    if (c === '_' && i > 0 && ALNUM.test(src[i - 1]!)) return null
    return { token: c, marks: [{ type: 'em' }] }
  }
  return null
}

/**
 * Where the delimiter opened before `from` closes, or -1. A scan that fails without skipping a
 * nested pair or a code span checked every later place too, so `failed` remembers it and later openers of the
 * same kind give up at once.
 */
function findDelimiterClose(src: string, from: number, token: string, scan?: Scan): number {
  if (scan && from >= (scan.failed.get(token) ?? Infinity)) return -1
  let nested = false
  let i = from
  while (i < src.length) {
    if (scan && --scan.left < 0) return -1
    const c = src[i]
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === '`') {
      const len = runAt(src, i, '`')
      const close = findCodeClose(src, i + len, len, scan)
      // A skipped code span may not be code from a later opener's place (a backtick inside a link), so it doesn't count as checked
      if (close !== -1) nested = true
      i = close === -1 ? i + len : close + len
      continue
    }
    if (src.startsWith(token, i) && i > from && src[i - 1] !== ' ') {
      const single = token.length === 1
      // a single * must not be the start of ** (unless it closes ***)
      if (single && src[i + 1] === token) {
        // skip a nested double delimiter pair as a unit
        const inner = findDelimiterClose(src, i + 2, token + token, scan)
        if (inner !== -1) {
          nested = true
          i = inner + 2
          continue
        }
      }
      if (token === '_' || token === '__') {
        const after = src[i + token.length]
        if (after !== undefined && ALNUM.test(after)) {
          i++
          continue
        }
      }
      return i
    }
    i++
  }
  if (scan && !nested && scan.left >= 0) scan.failed.set(token, Math.min(scan.failed.get(token) ?? Infinity, from))
  return -1
}

// ---------------------------------------------------------------------------
// Serialization

const MARK_ORDER: Mark['type'][] = ['link', 'strong', 'em', 'strike', 'highlight', 'code', 'raw']

function openToken(m: Mark): string {
  switch (m.type) {
    case 'strong':
      return '**'
    case 'em':
      return '*'
    case 'strike':
      return '~~'
    case 'highlight':
      return '=='
    case 'code':
      return '`'
    case 'link':
      return '['
    case 'raw':
      return ''
  }
}

function closeToken(m: Mark): string {
  if (m.type === 'link') {
    const title = m.title !== undefined ? ` "${m.title}"` : ''
    const href = /[\s()]/.test(m.href) ? `<${m.href}>` : m.href
    return `](${href}${title})`
  }
  return openToken(m)
}

export function escapeText(text: string, atLineStart: boolean): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const prev = text[i - 1]
    const next = text[i + 1]
    if (c === '\\' || c === '*' || c === '`' || c === '[' || c === ']') {
      out += '\\' + c
    } else if (c === '_') {
      const inWord = prev !== undefined && next !== undefined && ALNUM.test(prev) && ALNUM.test(next)
      out += inWord ? c : '\\' + c
    } else if ((c === '~' || c === '=') && next === c) {
      out += '\\' + c
    } else if (c === '$' && next !== undefined && /\S/.test(next) && text.indexOf('$', i + 1) !== -1) {
      out += '\\' + c
    } else if (c === '<' && next !== undefined && /[a-zA-Z/!]/.test(next)) {
      out += '\\' + c
    } else {
      out += c
    }
  }
  if (atLineStart) {
    out = out
      // Up to three spaces of indent still start a heading, list or quote
      .replace(/^( {0,3})(#{1,6})(\s|$)/, '$1\\$2$3')
      .replace(/^( {0,3})([-+])(\s|$)/, '$1\\$2$3')
      .replace(/^( {0,3})>/, '$1\\>')
      .replace(/^( {0,3})(\d+)([.)])(\s|$)/, '$1$2\\$3$4')
      // A line of only = or - under text is a heading underline, and --- alone is a rule
      .replace(/^( {0,3})([=-])(?=[=-]*[ \t]*$)/, '$1\\$2')
  }
  return out
}

function codeSpan(text: string): string {
  let ticks = '`'
  while (text.includes(ticks)) ticks += '`'
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return ticks + pad + text + pad + ticks
}

/** Serialize flat inline runs back to Markdown. */
export function serializeInline(nodes: Inline[]): string {
  let out = ''
  let active: Mark[] = []
  /** For each open mark, where the text before its run of open tokens ended: marks opened together share one */
  const openedAt: number[] = []
  let lineStart = true

  const sorted = (ms: Mark[]) => [...ms].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type))

  const setMarks = (target: Mark[]) => {
    const marks = target.filter((m) => m.type !== 'code' && m.type !== 'raw')
    // Marks already open stay open and outside, so bold around a link is **a [x](u) b**,
    // not **a **[**x**](u)** b**, where the space before a closing ** keeps it from closing
    const still = active.filter((a) => marks.some((m) => markEq(a, m)))
    let want = [...still, ...sorted(marks.filter((m) => !still.some((a) => markEq(a, m))))]
    // keep the longest common prefix of active marks
    let keep = 0
    while (keep < active.length && keep < want.length && markEq(active[keep]!, want[keep]!)) keep++
    // Closing a mark that opened in the same run as one that stays (the * of ***x) reads back
    // wrong, so then everything closes and reopens in the usual order
    if (keep > 0 && keep < active.length && openedAt[keep] === openedAt[keep - 1]) {
      want = sorted(marks)
      keep = 0
      while (keep < active.length && keep < want.length && markEq(active[keep]!, want[keep]!)) keep++
    }
    for (let k = active.length - 1; k >= keep; k--) out += closeToken(active[k]!)
    openedAt.length = keep
    const at = out.length
    for (let k = keep; k < want.length; k++) {
      openedAt.push(at)
      out += openToken(want[k]!)
    }
    active = want
  }

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    switch (node.type) {
      case 'text': {
        setMarks(node.marks)
        if (node.marks.some((m) => m.type === 'code')) out += codeSpan(node.text)
        else if (node.marks.some((m) => m.type === 'raw')) out += node.text
        else out += escapeText(node.text, lineStart)
        lineStart = false
        break
      }
      case 'wikilink': {
        setMarks(node.marks)
        out += `${node.embed ? '!' : ''}[[${node.target}${node.alias !== undefined ? '|' + node.alias : ''}]]`
        lineStart = false
        break
      }
      case 'image': {
        setMarks(node.marks)
        const title = node.title !== undefined ? ` "${node.title}"` : ''
        const src = /[\s()]/.test(node.src) ? `<${node.src}>` : node.src
        out += `![${escapeText(node.alt, false)}](${src}${title})`
        lineStart = false
        break
      }
      case 'hardBreak':
        setMarks([])
        out += node.style === 'spaces' ? '  \n' : '\\\n'
        lineStart = true
        break
      case 'softBreak': {
        // Marks the next run carries stay open over a soft break: closing them would turn
        // one link that wraps onto the next line into two links
        const after = nodes[i + 1]
        const carried = after && after.type !== 'hardBreak' && after.type !== 'softBreak' ? after.marks : []
        setMarks(active.filter((a) => carried.some((m) => markEq(a, m))))
        out += '\n'
        lineStart = true
        break
      }
    }
  }
  setMarks([])
  return out
}
