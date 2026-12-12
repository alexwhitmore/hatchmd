/**
 * A small YAML reader and writer for config files like Obsidian's `.base`.
 *
 * Reads block maps and lists, flow `[a, b]` and `{a: b}`, quoted and plain
 * scalars, block scalars (`|` and `>`) and comments. Anchors, tags and
 * multiple documents aren't supported: they throw a YamlError instead of
 * being read wrong.
 */

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue }
export type YamlMap = { [key: string]: YamlValue }

export class YamlError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`${message} (line ${line})`)
    this.name = 'YamlError'
  }
}

interface Line {
  indent: number
  text: string
  /** 1-based, for errors */
  no: number
}

// -- reading -------------------------------------------------------------------------

export function parseYaml(src: string): YamlValue {
  const raw = src.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  // A final line break ends the last line: it doesn't start an empty one, which block text (|+) would keep
  if (raw.length > 1 && raw.at(-1) === '') raw.pop()
  const p = new Parser(raw)
  try {
    return p.document()
  } catch (e) {
    if (e instanceof YamlError) throw e
    throw new YamlError(e instanceof Error ? e.message : String(e), 0)
  }
}

/** Strip a trailing comment: a `#` after whitespace, outside quotes and brackets' strings */
function stripComment(s: string): string {
  let q: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (q) {
      if (c === q) {
        if (q === "'" && s[i + 1] === "'") i++
        else q = null
      } else if (q === '"' && c === '\\') i++
    } else if (c === '"' || c === "'") {
      // A quote only opens a string at the start of a token
      if (i === 0 || /[\s[{,:-]/.test(s[i - 1]!)) q = c
    } else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]!))) return s.slice(0, i).trimEnd()
  }
  return s.trimEnd()
}

const KEY_QUOTED = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*:(?:[ \t]+|$)/

/** "key: rest", found by a plain scan (a regex here can backtrack for a long time on odd lines) */
function splitKey(text: string): { key: string; rest: string } | null {
  const q = KEY_QUOTED.exec(text)
  if (q) {
    const k = q[1]!
    const key = k.startsWith('"') ? unescapeDouble(k.slice(1, -1)) : k.slice(1, -1).replace(/''/g, "'")
    return { key, rest: text.slice(q[0].length) }
  }
  const c0 = text[0]
  if (c0 === undefined || /[\s#:,[\]{}&*!|>'"%@`?]/.test(c0) || (c0 === '-' && (text.length === 1 || /\s/.test(text[1]!)))) return null
  for (let i = 1; i < text.length; i++) {
    const c = text[i]!
    // A quote inside a plain key is part of it: only a quote at the start opens one
    if (c === '#' && /\s/.test(text[i - 1]!)) return null
    if (c === ':' && (i + 1 === text.length || text[i + 1] === ' ' || text[i + 1] === '\t')) {
      const key = text.slice(0, i).trimEnd()
      return key ? { key, rest: text.slice(i + 1).trimStart() } : null
    }
  }
  return null
}

/**
 * Follows quotes and brackets as text is added, so a value that runs over
 * many lines is read once instead of from the start for every line.
 */
class FlowScan {
  depth = 0
  quote: string | null = null
  done = false
  private started = false
  /** The character before this feed's text, so a quote knows whether it starts a token */
  private prev = ' '
  feed(s: string) {
    for (let i = 0; i < s.length && !this.done; i++) {
      const c = s[i]!
      const before = i === 0 ? this.prev : s[i - 1]!
      if (this.quote) {
        if (this.quote === '"' && c === '\\') i++
        else if (c === this.quote) {
          if (c === "'" && s[i + 1] === "'") i++
          else {
            this.quote = null
            if (this.depth === 0) this.done = true
          }
        }
      } else if ((c === '"' || c === "'") && /[\s[{,:]/.test(before)) {
        // A quote opens a string only at the start of a token: in `[it's]` it is part of the word
        this.quote = c
        this.started = true
      } else if (c === '[' || c === '{') {
        this.depth++
        this.started = true
      } else if (c === ']' || c === '}') {
        this.depth--
        if (this.depth <= 0 && this.started) this.done = true
      } else if (c === '#' && /\s/.test(before)) return
    }
    if (s) this.prev = s.at(-1)!
  }
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  '\t': '\t',
  r: '\r',
  '0': '\0',
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  ' ': ' ',
  a: '\x07',
  v: '\v',
  e: '\x1b',
  N: '\u0085',
  _: ' ',
  L: ' ',
  P: ' ',
}

function unescapeDouble(s: string): string {
  return s.replace(/\\(U[0-9a-fA-F]{8}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, e: string) => {
    if (e[0] === 'u' || e[0] === 'x' || e[0] === 'U') {
      const n = parseInt(e.slice(1), 16)
      if (n > 0x10ffff) throw new Error(`Bad escape \\${e}`)
      return String.fromCodePoint(n)
    }
    if (!Object.hasOwn(ESCAPES, e)) throw new Error(`Unknown escape \\${e}`)
    return ESCAPES[e]!
  })
}

/** Plain scalars: null, booleans and numbers by the YAML 1.2 core schema, anything else is text */
function plainScalar(s: string): YamlValue {
  if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null
  if (/^(true|True|TRUE)$/.test(s)) return true
  if (/^(false|False|FALSE)$/.test(s)) return false
  if (/^[-+]?(0|[1-9][0-9]*)$/.test(s)) {
    const n = Number(s)
    // A whole number too long to keep exactly (an id, say) stays text, so no digit changes
    return Number.isSafeInteger(n) ? n : s
  }
  if (/^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(s)) return Number(s)
  if (/^0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16)
  if (/^0o[0-7]+$/.test(s)) return parseInt(s.slice(2), 8)
  if (/^[-+]?\.(inf|Inf|INF)$/.test(s)) return s.startsWith('-') ? -Infinity : Infinity
  if (/^\.(nan|NaN|NAN)$/.test(s)) return NaN
  return s
}

class Parser {
  private lines: (Line | null)[]
  constructor(private raw: string[]) {
    this.lines = raw.map((r, i) => {
      if (/^\s*(#.*)?$/.test(r)) return null
      if (r.startsWith('\t')) throw new YamlError('Tabs cannot indent YAML', i + 1)
      const indent = r.length - r.trimStart().length
      return { indent, text: r.trim(), no: i + 1 }
    })
  }

  private next(i: number): number {
    while (i < this.lines.length && !this.lines[i]) i++
    return i
  }

  document(): YamlValue {
    let i = this.next(0)
    // One optional `---` at the top
    if (this.lines[i]?.text === '---') i = this.next(i + 1)
    else if (this.lines[i]?.text.startsWith('--- ')) throw new YamlError('Put the document on the line after ---', this.lines[i]!.no)
    if (i >= this.lines.length) return null
    const first = this.lines[i]!
    const [v, end] = this.block(i, first.indent)
    let j = this.next(end)
    if (this.lines[j]?.text === '...') j = this.next(j + 1)
    if (j < this.lines.length) {
      const l = this.lines[j]!
      throw new YamlError(l.text === '---' ? 'Only one YAML document is supported' : 'Unexpected indentation', l.no)
    }
    return v
  }

  private block(i: number, indent: number): [YamlValue, number] {
    const l = this.lines[i]!
    if (l.text === '?' || l.text.startsWith('? ')) throw new YamlError('Complex keys ("? ") are not supported', l.no)
    if (l.text === '-' || l.text.startsWith('- ')) return this.seq(i, indent)
    if (splitKey(stripComment(l.text))) return this.map(i, indent)
    // A lone scalar, maybe running over several lines
    let j = i
    const parts: string[] = []
    while (j < this.lines.length) {
      const m = this.lines[j]
      if (m) {
        if (m.indent < indent || (j > i && m.indent === indent && (splitKey(m.text) || m.text.startsWith('- ')))) break
        parts.push(m.text)
      }
      j++
    }
    const text = stripComment(parts.join(' '))
    return [this.scalar(text, l.no), j]
  }

  private map(i: number, indent: number): [YamlMap, number] {
    const out: YamlMap = {}
    i = this.next(i)
    while (i < this.lines.length) {
      const l = this.lines[i]!
      if (l.indent < indent) break
      if (l.indent > indent) throw new YamlError('Unexpected indentation', l.no)
      const kv = splitKey(stripComment(l.text))
      if (!kv) {
        if (l.text === '-' || l.text.startsWith('- ')) throw new YamlError('A list item cannot sit next to keys', l.no)
        throw new YamlError(`Expected "key: value", found "${l.text.slice(0, 40)}"`, l.no)
      }
      if (/^[&*!]/.test(kv.rest)) throw new YamlError('Anchors, aliases and tags are not supported', l.no)
      if (Object.hasOwn(out, kv.key)) throw new YamlError(`"${kv.key}" appears twice`, l.no)
      const [v, end] = this.value(i, kv.rest, l, indent, true)
      define(out, kv.key, v)
      i = this.next(end)
    }
    return [out, i]
  }

  private seq(i: number, indent: number): [YamlValue[], number] {
    const out: YamlValue[] = []
    i = this.next(i)
    while (i < this.lines.length) {
      const l = this.lines[i]!
      if (l.indent < indent) break
      if (l.indent > indent) throw new YamlError('Unexpected indentation', l.no)
      if (!(l.text === '-' || l.text.startsWith('- '))) break
      const after = l.text.slice(1)
      const rest = after.trimStart()
      if (/^[&*!]/.test(rest)) throw new YamlError('Anchors, aliases and tags are not supported', l.no)
      const inner = indent + 1 + (after.length - rest.length)
      if (rest && (rest === '-' || rest.startsWith('- ') || splitKey(stripComment(rest)))) {
        // "- key: value" or "- - x": the item is a block that starts on this line
        this.lines[i] = { indent: inner, text: rest, no: l.no }
        const [v, end] = this.block(i, inner)
        out.push(v)
        i = this.next(end)
        continue
      }
      const [v, end] = this.value(i, rest, l, indent, false)
      out.push(v)
      i = this.next(end)
    }
    return [out, i]
  }

  /** The value after "key:" or "-", which may continue on the lines below */
  private value(i: number, rest: string, l: Line, indent: number, inMap: boolean): [YamlValue, number] {
    const text = stripComment(rest)
    const j = this.next(i + 1)
    const below = this.lines[j]
    if (/^[|>]([-+]?[1-9]?|[1-9][-+])$/.test(text)) return this.blockScalar(i + 1, indent, text)
    if (!text) {
      if (below && below.indent > indent) return this.block(j, below.indent)
      // YAML lets a map's list sit at the key's own indent
      if (inMap && below && below.indent === indent && (below.text === '-' || below.text.startsWith('- '))) return this.seq(j, indent)
      return [null, i + 1]
    }
    // Quoted or flow values can run over several lines. Scan the raw text: a # inside quotes belongs to the value.
    if (/^["'[{]/.test(text)) {
      const scan = new FlowScan()
      let acc = rest.trim()
      scan.feed(acc)
      let k = i + 1
      if (!scan.done) {
        let broke = false
        while (k < this.raw.length && !scan.done) {
          const line = this.raw[k]!.trim()
          k++
          if (scan.quote) {
            // Inside quotes a blank line is a line break and other line breaks are spaces
            if (!line) {
              acc += '\n'
              broke = true
              continue
            }
            acc += (broke ? '' : ' ') + line
            scan.feed(line)
          } else {
            const part = stripComment(line)
            if (part) {
              acc += ' ' + part
              scan.feed(' ' + part)
            }
          }
          broke = false
        }
        if (!scan.done) throw new YamlError('A quote or bracket is never closed', l.no)
      }
      return [this.scalar(stripComment(acc), l.no), k]
    }
    // A plain value can also continue on more-indented lines
    let k = j
    let acc = text
    let last = i
    while (k < this.lines.length) {
      const m = this.lines[k]
      if (!m || m.indent <= indent || splitKey(m.text)) break
      // Lines fold into one with spaces, and each blank line between them is a line break
      let blanks = 0
      for (let r = last + 1; r < k; r++) if (!this.raw[r]!.trim()) blanks++
      acc += (blanks ? '\n'.repeat(blanks) : ' ') + stripComment(m.text)
      last = k
      k = this.next(k + 1)
    }
    return [this.scalar(acc, l.no), k === j ? i + 1 : k]
  }

  private blockScalar(i: number, parentIndent: number, header: string): [string, number] {
    const keep = header.includes('+')
    const strip = header.includes('-')
    const explicit = /\d/.exec(header)?.[0]
    const body: string[] = []
    let ind = explicit ? parentIndent + Number(explicit) : -1
    let k = i
    for (; k < this.raw.length; k++) {
      const r = this.raw[k]!
      if (!r.trim()) {
        body.push('')
        continue
      }
      const n = r.length - r.trimStart().length
      if (ind < 0) {
        if (n <= parentIndent) break
        ind = n
      }
      if (n < ind) break
      body.push(r.slice(ind))
    }
    // Trailing blank lines belong to whatever comes next
    let trailing = 0
    while (body.length && body[body.length - 1] === '') {
      body.pop()
      trailing++
      k--
    }
    k += trailing
    let text = header[0] === '|' ? body.join('\n') : foldLines(body)
    if (!strip && body.length) text += '\n'
    if (keep) text += '\n'.repeat(trailing)
    return [text, k]
  }

  private scalar(text: string, no: number): YamlValue {
    if (/^[&*!]/.test(text)) throw new YamlError('Anchors, aliases and tags are not supported', no)
    if (/^["'[{]/.test(text)) {
      try {
        const f = new Flow(text, 0)
        const v = f.value()
        f.end()
        return v
      } catch (e) {
        throw new YamlError(e instanceof Error ? e.message : String(e), no)
      }
    }
    return plainScalar(text)
  }
}

function foldLines(lines: string[]): string {
  // Blank lines before the first line of text are line breaks of their own
  let lead = 0
  while (lead < lines.length && lines[lead] === '') lead++
  let out = '\n'.repeat(lead) + (lines[lead] ?? '')
  let prev = lines[lead] ?? ''
  let blanks = 0
  for (let i = lead + 1; i < lines.length; i++) {
    const l = lines[i]!
    if (l === '') {
      blanks++
      continue
    }
    // Lines fold into one with a space; around a more-indented line the break stays, and each blank line is a break
    const kept = /^\s/.test(l) || /^\s/.test(prev)
    out += blanks ? '\n'.repeat(blanks + (kept ? 1 : 0)) : kept ? '\n' : ' '
    out += l
    prev = l
    blanks = 0
  }
  return out
}

/** Keys like "__proto__" must become plain own properties */
function define(obj: YamlMap, key: string, v: YamlValue) {
  Object.defineProperty(obj, key, { value: v, enumerable: true, writable: true, configurable: true })
}

/** Flow values: "quoted", 'quoted', [a, b], {a: b} */
class Flow {
  constructor(
    private s: string,
    private i: number,
    private depth = 0,
  ) {}
  private ws() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i]!)) this.i++
  }
  end() {
    this.ws()
    if (this.i < this.s.length) throw new Error(`Unexpected "${this.s.slice(this.i, this.i + 20)}" after a value`)
  }
  value(): YamlValue {
    if (this.depth > 64) throw new Error('Nested too deep')
    this.ws()
    const c = this.s[this.i]
    if (c === '"') return this.double()
    if (c === "'") return this.single()
    if (c === '[') return this.list()
    if (c === '{') return this.object()
    return this.plain()
  }
  private double(): string {
    let j = this.i + 1
    while (j < this.s.length && this.s[j] !== '"') j += this.s[j] === '\\' ? 2 : 1
    if (j >= this.s.length) throw new Error('A quote is never closed')
    const v = unescapeDouble(this.s.slice(this.i + 1, j))
    this.i = j + 1
    return v
  }
  private single(): string {
    let j = this.i + 1
    let out = ''
    for (;;) {
      if (j >= this.s.length) throw new Error('A quote is never closed')
      if (this.s[j] === "'") {
        if (this.s[j + 1] === "'") {
          out += "'"
          j += 2
          continue
        }
        break
      }
      out += this.s[j++]
    }
    this.i = j + 1
    return out
  }
  private plain(): YamlValue {
    if (/[&*!]/.test(this.s[this.i] ?? '')) throw new Error('Anchors, aliases and tags are not supported')
    const start = this.i
    // Inside brackets, commas and closers end a plain value
    const stop = this.depth > 0 ? /[,\]}]/ : null
    while (this.i < this.s.length) {
      const c = this.s[this.i]!
      if (stop && stop.test(c)) break
      if (this.depth > 0 && c === ':' && /[\s,\]}]/.test(this.s[this.i + 1] ?? ' ')) break
      this.i++
    }
    return plainScalar(this.s.slice(start, this.i).trim())
  }
  private list(): YamlValue[] {
    this.i++
    const out: YamlValue[] = []
    for (;;) {
      this.ws()
      if (this.s[this.i] === ']') {
        this.i++
        return out
      }
      if (this.i >= this.s.length) throw new Error('A [ is never closed')
      out.push(new Flow(this.s, this.i, this.depth + 1).valueAndMove(this))
      this.ws()
      if (this.s[this.i] === ',') this.i++
      else if (this.s[this.i] !== ']') throw new Error('Expected , or ] in a list')
    }
  }
  private object(): YamlMap {
    this.i++
    const out: YamlMap = {}
    for (;;) {
      this.ws()
      if (this.s[this.i] === '}') {
        this.i++
        return out
      }
      if (this.i >= this.s.length) throw new Error('A { is never closed')
      const k = new Flow(this.s, this.i, this.depth + 1).valueAndMove(this)
      this.ws()
      let v: YamlValue = null
      if (this.s[this.i] === ':') {
        this.i++
        this.ws()
        if (this.s[this.i] !== ',' && this.s[this.i] !== '}') v = new Flow(this.s, this.i, this.depth + 1).valueAndMove(this)
      }
      // A list or map as a key has no text form of its own: JSON keeps two different ones apart
      const key = k !== null && typeof k === 'object' ? JSON.stringify(k) : String(k)
      if (Object.hasOwn(out, key)) throw new Error(`"${key}" appears twice`)
      define(out, key, v)
      this.ws()
      if (this.s[this.i] === ',') this.i++
      else if (this.s[this.i] !== '}') throw new Error('Expected , or } in a map')
    }
  }
  /** Read a value with this cursor and move the parent's cursor past it */
  valueAndMove(parent: Flow): YamlValue {
    const v = this.value()
    parent.i = this.i
    return v
  }
}

// -- writing -------------------------------------------------------------------------

/** Write a value as block YAML, ending with a newline */
export function stringifyYaml(v: YamlValue): string {
  if (isMap(v)) return Object.keys(v).length ? writeMap(v, 0) : '{}\n'
  if (Array.isArray(v)) return v.length ? writeSeq(v, 0) : '[]\n'
  return scalarOut(v) + '\n'
}

const isMap = (v: YamlValue): v is YamlMap => !!v && typeof v === 'object' && !Array.isArray(v)

function writeMap(m: YamlMap, indent: number): string {
  const pad = ' '.repeat(indent)
  let out = ''
  for (const [k, v] of Object.entries(m)) {
    const key = keyOut(k)
    if (isMap(v) && Object.keys(v).length) out += `${pad}${key}:\n${writeMap(v, indent + 2)}`
    else if (Array.isArray(v) && v.length) out += `${pad}${key}:\n${writeSeq(v, indent + 2)}`
    else out += `${pad}${key}: ${inline(v, indent)}\n`
  }
  return out
}

function writeSeq(list: YamlValue[], indent: number): string {
  const pad = ' '.repeat(indent)
  let out = ''
  for (const v of list) {
    if (isMap(v) && Object.keys(v).length) {
      // "- " then the map, its first key on the dash's line
      const body = writeMap(v, indent + 2)
      out += `${pad}- ${body.slice(indent + 2)}`
    } else if (Array.isArray(v) && v.length) {
      const body = writeSeq(v, indent + 2)
      out += `${pad}- ${body.slice(indent + 2)}`
    } else out += `${pad}- ${inline(v, indent)}\n`
  }
  return out
}

function inline(v: YamlValue, indent: number): string {
  if (Array.isArray(v)) return '[]'
  if (isMap(v)) return '{}'
  if (typeof v === 'string' && v.includes('\n') && !/^\s|\s$/.test(v) && !v.includes('\r')) {
    const pad = ' '.repeat(indent + 2)
    const body = v.endsWith('\n') ? v.slice(0, -1) : v
    if (!body.includes('\n\n\n') && !body.split('\n').some((l) => /^\s/.test(l)))
      return `|${v.endsWith('\n') ? '' : '-'}\n${body
        .split('\n')
        .map((l) => (l ? pad + l : ''))
        .join('\n')}`
  }
  return scalarOut(v)
}

function keyOut(k: string): string {
  if (k && !/^[\s#:,[\]{}&*!|>'"%@`-]/.test(k) && !/[:#"']|\s$/.test(k) && typeof plainScalar(k) === 'string' && !/\n/.test(k)) return k
  return quote(k)
}

function scalarOut(v: YamlValue): string {
  if (v === null) return 'null'
  if (typeof v === 'boolean') return String(v)
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return '.nan'
    if (!Number.isFinite(v)) return v > 0 ? '.inf' : '-.inf'
    const out = String(v)
    // A whole number past 2^53 would read back as text, so it is written as a float
    return /^-?\d+$/.test(out) && !Number.isSafeInteger(v) ? `${out}.0` : out
  }
  if (typeof v !== 'string') return quote(JSON.stringify(v))
  return needsQuotes(v) ? quote(v) : v
}

function needsQuotes(s: string): boolean {
  if (s === '' || s !== s.trim()) return true
  if (typeof plainScalar(s) !== 'string') return true
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(s)) return true
  if (/: |:$| #|[\n\r\t]/.test(s)) return true
  if (s === '---' || s === '...') return true
  if (/^0[bo]/i.test(s)) return true
  return false
}

/** Single quotes read best for expressions with double quotes in them; double quotes for anything with control characters */
function quote(s: string): string {
  if (!/[\n\r\t\\\x00-\x1f]/.test(s)) {
    if (s.includes('"') && !s.includes("'")) return `'${s}'`
    if (!s.includes('"')) return `"${s}"`
    return `'${s.replace(/'/g, "''")}'`
  }
  return JSON.stringify(s)
}
