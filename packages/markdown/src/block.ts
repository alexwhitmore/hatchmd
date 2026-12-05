import type { Block, Callout, ListItem, MarkdownDocument, SourceBlock, TableAlign } from './ast.ts'
import { parseInline } from './inline.ts'

interface Line {
  /** line text without its terminator */
  text: string
  /** offset of the first char of the line */
  start: number
  /** offset just past the line text (before the terminator) */
  end: number
}

function splitLines(src: string): Line[] {
  const lines: Line[] = []
  let start = 0
  while (start <= src.length) {
    const nl = src.indexOf('\n', start)
    const rawEnd = nl === -1 ? src.length : nl
    const end = rawEnd > start && src[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd
    lines.push({ text: src.slice(start, end), start, end })
    if (nl === -1) break
    start = nl + 1
  }
  return lines
}

const isBlank = (s: string) => s.trim() === ''

/** "$$" alone opens a math block; "$$x$$" alone is a one-line block. Anything else is inline text. */
function isMathStart(line: string): boolean {
  const t = line.trim()
  if (!t.startsWith('$$')) return false
  if (t === '$$') return true
  const inner = t.slice(2)
  if (inner.endsWith('$$')) return !inner.slice(0, -2).includes('$$')
  return !inner.includes('$$')
}

const RE = {
  // A backtick fence's info string has no backticks (CommonMark), so ```a``b``` on one line is inline code
  fence: /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})(.*)$/,
  heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  quote: /^ {0,3}>/,
  list: /^( *)([-*+]|\d{1,9}[.)])([ \t]+|$)/,
  setext: /^ {0,3}(=+|-+)[ \t]*$/,
  tableDelim: /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/,
  html: /^ {0,3}<(\/?[a-zA-Z][\w-]*(\s|\/?>|$)|!--)/,
  math: /^ {0,3}\$\$/,
  def: /^ {0,3}\[[^\]\n]+\]:/,
  indent: /^(?: {4,}|\t)\S/,
}

function startsBlock(line: string, next: string | undefined, inParagraph: boolean): boolean {
  if (RE.fence.test(line) || RE.heading.test(line) || RE.quote.test(line) || isMathStart(line)) return true
  if (RE.hr.test(line)) return true
  if (RE.html.test(line)) return true
  const lm = RE.list.exec(line)
  if (lm) {
    // A list can interrupt a paragraph only if it is non-empty and, when ordered, starts at 1
    if (!inParagraph) return true
    const content = line.slice(lm[0].length)
    if (isBlank(content)) return false
    if (/^\d/.test(lm[2]!) && !/^1[.)]$/.test(lm[2]!)) return false
    return lm[1]!.length < 4
  }
  if (next !== undefined && line.includes('|') && RE.tableDelim.test(next) && next.includes('-')) return true
  return false
}

interface Span {
  block: Block
  from: number
  to: number
}

/** Split text into top-level blocks with their exact source spans. */
function scan(src: string, lines: Line[]): Span[] {
  const spans: Span[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (isBlank(line.text)) {
      i++
      continue
    }
    const startIdx = i
    const text = line.text

    // Fenced code
    const fm = RE.fence.exec(text)
    if (fm && !(fm[2]![0] === '`' && fm[3]!.includes('`'))) {
      const fence = fm[2]!
      const lang = fm[3]!.trim()
      const indent = fm[1]!.length
      let j = i + 1
      const body: string[] = []
      let closed = false
      for (; j < lines.length; j++) {
        const t = lines[j]!.text
        const close = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`)
        if (close.test(t)) {
          closed = true
          break
        }
        body.push(indent ? t.replace(new RegExp(`^ {0,${indent}}`), '') : t)
      }
      let endIdx = closed ? j : lines.length - 1
      if (!closed) {
        // an unclosed fence ends at its last non-empty line, not the file's trailing newline
        while (endIdx > i && isBlank(lines[endIdx]!.text)) endIdx--
        while (body.length && isBlank(body[body.length - 1]!)) body.pop()
      }
      spans.push({ block: { type: 'code', lang, text: body.join('\n'), fence }, from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // Math blocks
    if (isMathStart(text)) {
      const after = text.trim().slice(2)
      if (after.endsWith('$$') && after.length >= 2) {
        spans.push({ block: { type: 'math', text: after.slice(0, -2) }, from: line.start, to: line.end })
        i++
        continue
      }
      let j = i + 1
      const body: string[] = after ? [after] : []
      for (; j < lines.length; j++) {
        const t = lines[j]!.text
        if (t.trim().endsWith('$$')) {
          const before = t.trim().slice(0, -2)
          if (before) body.push(before)
          break
        }
        body.push(t)
      }
      let endIdx = Math.min(j, lines.length - 1)
      if (j >= lines.length) {
        while (endIdx > i && isBlank(lines[endIdx]!.text)) endIdx--
        while (body.length && isBlank(body[body.length - 1]!)) body.pop()
      }
      spans.push({ block: { type: 'math', text: body.join('\n') }, from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // Indented code (not allowed to interrupt a paragraph, so only at block start)
    if (RE.indent.test(text)) {
      let j = i + 1
      let last = i
      for (; j < lines.length; j++) {
        const t = lines[j]!.text
        if (RE.indent.test(t) || (isBlank(t) && lines.slice(j + 1).some((l) => !isBlank(l.text)) && RE.indent.test(lines.slice(j + 1).find((l) => !isBlank(l.text))!.text))) {
          if (!isBlank(t)) last = j
          continue
        }
        break
      }
      spans.push({ block: { type: 'raw', kind: 'indent', text: src.slice(line.start, lines[last]!.end) }, from: line.start, to: lines[last]!.end })
      i = last + 1
      continue
    }

    // Link reference and footnote definitions, kept verbatim
    if (RE.def.test(text)) {
      let j = i + 1
      while (j < lines.length && !isBlank(lines[j]!.text) && (/^\s+\S/.test(lines[j]!.text) || RE.def.test(lines[j]!.text))) j++
      const endIdx = j - 1
      spans.push({ block: { type: 'raw', kind: 'def', text: src.slice(line.start, lines[endIdx]!.end) }, from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // ATX headings
    const hm = RE.heading.exec(text)
    if (hm) {
      spans.push({
        block: { type: 'heading', level: hm[1]!.length, content: parseInline((hm[2] ?? '').trim()) },
        from: line.start,
        to: line.end,
      })
      i++
      continue
    }

    // Thematic break
    if (RE.hr.test(text)) {
      spans.push({ block: { type: 'hr', raw: text }, from: line.start, to: line.end })
      i++
      continue
    }

    // Block quotes and callouts
    if (RE.quote.test(text)) {
      let j = i
      const inner: string[] = []
      for (; j < lines.length; j++) {
        const t = lines[j]!.text
        if (RE.quote.test(t)) inner.push(t.replace(/^ {0,3}> ?/, ''))
        else if (!isBlank(t) && j > i && !startsBlock(t, lines[j + 1]?.text, true) && !isBlank(inner[inner.length - 1] ?? '')) inner.push(t)
        else break
      }
      const endIdx = j - 1
      spans.push({ block: parseQuote(inner.join('\n')), from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // Lists
    const lm = RE.list.exec(text)
    if (lm && lm[1]!.length < 4) {
      const endIdx = scanList(lines, i, lm[1]!.length)
      const raw = lines.slice(i, endIdx + 1).map((l) => l.text)
      spans.push({ block: parseList(raw), from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // Tables
    const next = lines[i + 1]?.text
    if (next !== undefined && text.includes('|') && RE.tableDelim.test(next) && next.includes('-')) {
      let j = i + 2
      while (j < lines.length && !isBlank(lines[j]!.text) && lines[j]!.text.includes('|')) j++
      const endIdx = j - 1
      spans.push({ block: parseTable(lines.slice(i, endIdx + 1).map((l) => l.text)), from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // HTML blocks: run until a blank line
    if (RE.html.test(text)) {
      let j = i
      while (j < lines.length && !isBlank(lines[j]!.text)) j++
      const endIdx = j - 1
      spans.push({ block: { type: 'raw', kind: 'html', text: src.slice(line.start, lines[endIdx]!.end) }, from: line.start, to: lines[endIdx]!.end })
      i = endIdx + 1
      continue
    }

    // Paragraph, possibly a setext heading
    let j = i + 1
    let setext: '=' | '-' | undefined
    for (; j < lines.length; j++) {
      const t = lines[j]!.text
      if (isBlank(t)) break
      const sm = RE.setext.exec(t)
      if (sm) {
        setext = sm[1]![0] as '=' | '-'
        break
      }
      if (startsBlock(t, lines[j + 1]?.text, true)) break
    }
    if (setext) {
      const content = lines
        .slice(i, j)
        .map((l) => l.text.trim())
        .join('\n')
      spans.push({
        block: { type: 'heading', level: setext === '=' ? 1 : 2, content: parseInline(content), setext },
        from: line.start,
        to: lines[j]!.end,
      })
      i = j + 1
      continue
    }
    const endIdx = j - 1
    const content = lines
      .slice(startIdx, endIdx + 1)
      .map((l, k) => (k === 0 ? l.text.replace(/^ {0,3}/, '') : l.text))
      .join('\n')
    spans.push({ block: { type: 'paragraph', content: parseInline(content.replace(/[ \t]+$/, '')) }, from: line.start, to: lines[endIdx]!.end })
    i = endIdx + 1
  }
  return spans
}

function scanList(lines: Line[], start: number, baseIndent: number): number {
  let last = start
  let j = start + 1
  while (j < lines.length) {
    const t = lines[j]!.text
    if (isBlank(t)) {
      // continue only if the next non-blank line belongs to the list
      let k = j + 1
      while (k < lines.length && isBlank(lines[k]!.text)) k++
      if (k >= lines.length) break
      const nt = lines[k]!.text
      const indent = /^ */.exec(nt)![0].length
      const lm = RE.list.exec(nt)
      if ((lm && lm[1]!.length === baseIndent && sameListKind(lines[start]!.text, nt)) || indent > baseIndent + 1) {
        j = k
        continue
      }
      break
    }
    const indent = /^ */.exec(t)![0].length
    const lm = RE.list.exec(t)
    if (lm && lm[1]!.length <= baseIndent && !sameListKind(lines[start]!.text, t)) break
    if (lm || indent > baseIndent || t.startsWith('\t')) {
      last = j
      j++
      continue
    }
    // lazy paragraph continuation
    if (!startsBlock(t, lines[j + 1]?.text, true)) {
      last = j
      j++
      continue
    }
    break
  }
  return last
}

function sameListKind(a: string, b: string): boolean {
  const ma = RE.list.exec(a)
  const mb = RE.list.exec(b)
  if (!ma || !mb) return false
  const ka = /\d/.test(ma[2]!) ? 'o' + ma[2]!.slice(-1) : ma[2]
  const kb = /\d/.test(mb[2]!) ? 'o' + mb[2]!.slice(-1) : mb[2]
  return ka === kb
}

function parseList(raw: string[]): Block {
  const first = RE.list.exec(raw[0]!)!
  const baseIndent = first[1]!.length
  const ordered = /\d/.test(first[2]!)
  const marker = ordered ? first[2]!.slice(-1) : first[2]!
  const start = ordered ? parseInt(first[2]!, 10) : 1

  const items: { lines: string[]; checked: boolean | null }[] = []
  let contentOffset = 0
  let sawBlankBetween = false
  let pendingBlank = false

  for (const line of raw) {
    const lm = RE.list.exec(line)
    if (lm && lm[1]!.length === baseIndent) {
      if (pendingBlank && items.length) sawBlankBetween = true
      pendingBlank = false
      const spaces = lm[3]!.length > 4 ? 1 : Math.max(lm[3]!.length, 1)
      contentOffset = baseIndent + lm[2]!.length + spaces
      let rest = line.slice(lm[0].length)
      let checked: boolean | null = null
      const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(rest)
      if (task) {
        checked = task[1] !== ' '
        rest = rest.slice(task[0].length)
      }
      items.push({ lines: [rest], checked })
      continue
    }
    const item = items[items.length - 1]!
    if (isBlank(line)) {
      pendingBlank = true
      item.lines.push('')
      continue
    }
    if (pendingBlank) {
      // a blank line inside an item followed by more content
      const nonBlank = item.lines.filter((l) => !isBlank(l)).length
      if (nonBlank > 0) sawBlankBetween = true
      pendingBlank = false
    }
    const expanded = line.replace(/^\t/, ' '.repeat(contentOffset))
    const indent = /^ */.exec(expanded)![0].length
    item.lines.push(expanded.slice(Math.min(indent, contentOffset)))
  }

  const listItems: ListItem[] = items.map((it) => {
    while (it.lines.length && isBlank(it.lines[it.lines.length - 1]!)) it.lines.pop()
    const text = it.lines.join('\n')
    return { checked: it.checked, children: nested(text) }
  })
  return { type: 'list', ordered, start, marker, tight: !sawBlankBetween, items: listItems }
}

/** Split a table row on pipes that are not escaped or inside code spans or wikilinks. */
function splitRow(line: string): string[] {
  return splitRowRaw(line).map((c) => c.trim())
}

/** splitRow, with each cell's spaces kept */
function splitRowRaw(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  let tick = 0
  let wiki = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
      continue
    }
    if (c === '`') tick = tick ? 0 : 1
    // A wikilink's own pipe ([[Page|label]]) doesn't end the cell, escaped or not
    if (!tick && c === '[' && s[i + 1] === '[') wiki = true
    else if (wiki && c === ']' && s[i + 1] === ']') wiki = false
    if (c === '|' && !tick && !wiki) {
      cells.push(cur)
      cur = ''
      continue
    }
    cur += c
  }
  cells.push(cur)
  return cells
}

function parseTable(lines: string[]): Block {
  const header = splitRow(lines[0]!)
  const align: TableAlign[] = splitRow(lines[1]!).map((d) => {
    const l = d.startsWith(':')
    const r = d.endsWith(':')
    return l && r ? 'center' : r ? 'right' : l ? 'left' : null
  })
  const body = lines.slice(2).map(splitRow)
  // Never drop cells: rows wider than the header widen the table
  const width = Math.max(header.length, ...body.map((r) => r.length))
  while (align.length < width) align.push(null)
  align.length = width
  const rows = [header, ...body].map((cells) => {
    const row = cells.slice()
    while (row.length < width) row.push('')
    return row.map((c) => parseInline(c))
  })
  const widths = tableWidths(lines[0]!, lines[1]!, width)
  return widths ? { type: 'table', align, rows, widths } : { type: 'table', align, rows }
}

const WIDE = /[\p{Extended_Pictographic}\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u
/** How many columns a monospace editor gives the text: wide characters take two */
function displayWidth(s: string): number {
  let n = 0
  for (const ch of s) n += WIDE.test(ch) ? 2 : 1
  return n
}

/**
 * Column widths, read from the dashes under the header the way Hatch writes
 * them: one space each side of every header cell and every `---` cell, at least
 * three dashes each, and not all the same count. A table a formatter lined up
 * (every dash cell as wide as its header cell) is formatting, not widths, and
 * so is any other layout. Those tables share the width evenly, as before
 */
function tableWidths(headerLine: string, delimLine: string, columns: number): number[] | undefined {
  const head = splitRowRaw(headerLine)
  const delim = splitRowRaw(delimLine)
  if (head.length !== delim.length || delim.length < 2) return undefined
  if (!head.every((c) => c === ` ${c.trim()} `)) return undefined
  if (!delim.every((d) => /^ :?-{3,}:? $/.test(d))) return undefined
  const dashes = delim.map((d) => d.replace(/[^-]/g, '').length)
  if (dashes.every((n) => n === dashes[0])) return undefined
  if (linedUp(head, delim)) return undefined
  // Columns past the dashes (a body row wider than the header) get the average
  const mean = Math.round(dashes.reduce((a, b) => a + b, 0) / dashes.length)
  while (dashes.length < columns) dashes.push(mean)
  dashes.length = columns
  return dashes
}

/** Every dash cell exactly as wide as its header cell, by characters or by display width: a formatter's doing */
export function linedUp(head: string[], delim: string[]): boolean {
  return head.every((h, i) => h.length === delim[i]!.length) || head.every((h, i) => displayWidth(h) === delim[i]!.length)
}

function parseQuote(text: string): Block {
  const m = /^\[!([\w-]+)\]([+-]?)[ \t]*(.*)(?:\n|$)/.exec(text)
  if (m) {
    const callout: Callout = { kind: m[1]!.toLowerCase(), title: m[3]!.trim(), fold: m[2] as Callout['fold'] }
    return { type: 'quote', callout, children: nested(text.slice(m[0].length)) }
  }
  return { type: 'quote', children: nested(text) }
}

/** Parse a fragment into blocks (no source tracking). Used for nested content. */
export function parseBlocks(text: string): Block[] {
  return scan(text, splitLines(text)).map((s) => s.block)
}

/**
 * Lists and quotes nest no deeper than this. Each level parses its inside again, so a note of
 * thousands of ">" or "- " would take seconds and then overflow the stack. Deeper content is
 * kept as raw text, so it writes back exactly as written.
 */
const MAX_DEPTH = 64
let depth = 0

/** The inside of a list item or quote */
function nested(text: string): Block[] {
  if (depth >= MAX_DEPTH) return text.trim() ? [{ type: 'paragraph', content: [{ type: 'text', text, marks: [{ type: 'raw' }] }] }] : []
  depth++
  try {
    return parseBlocks(text)
  } finally {
    depth--
  }
}

/** Parse a whole note, keeping exact source for every top-level block. */
export function parseDocument(src: string): MarkdownDocument {
  let frontmatter: string | null = null
  let bodyStart = 0
  const fm = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(src)
  if (fm) {
    frontmatter = fm[0]
    bodyStart = fm[0].length
  }

  const lines = splitLines(src).filter((l) => l.start >= bodyStart)
  const spans = scan(src, lines)

  let cursor = bodyStart
  const blocks: SourceBlock[] = spans.map((s) => {
    const sb: SourceBlock = { block: s.block, src: src.slice(s.from, s.to), gap: src.slice(cursor, s.from) }
    cursor = s.to
    return sb
  })
  return { frontmatter, blocks, trailing: src.slice(cursor) }
}
