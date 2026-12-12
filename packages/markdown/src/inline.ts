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
// Stop at every possible inline opener or line break so ordinary prose can be read in one run.
const PLAIN_TEXT = /[^\\\n<$`[!*_~=]+/y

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
    const plain = execAt(PLAIN_TEXT, src, i)
    if (plain) {
      buf += plain[0]
      i += plain[0].length
      continue
    }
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
        out.push(...parseInline(inner, [...marks, ...delim.marks.filter((d) => !marks.some((m) => markEq(m, d)))]))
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
    // A code span binds tighter than brackets: a ] inside one doesn't close the link
    if (ch === '`') {
      j = codeSpanEnd(src, j, scan) - 1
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

export function sameMarks(a: Mark[], b: Mark[]): boolean {
  if (a.length !== b.length) return false
  return a.every((m) => b.some((n) => markEq(m, n)))
}

export function markEq(a: Mark, b: Mark): boolean {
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

/** Where a run of backticks at `i` stops: past its closing run when it opens a code span, else past the run itself */
function codeSpanEnd(src: string, i: number, scan?: Scan): number {
  const len = runAt(src, i, '`')
  const close = findCodeClose(src, i + len, len, scan)
  return close === -1 ? i + len : close + len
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
    if (c === '`') {
      i = codeSpanEnd(src, i, scan) - 1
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
