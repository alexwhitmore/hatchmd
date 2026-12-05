// A small YAML subset parser for note properties: scalars (with quoted
// escapes), inline lists (commas inside quotes stay), block lists and block
// text (| and >). Anything it does not understand is kept as a string.

export type FrontmatterValue = string | number | boolean | null | FrontmatterValue[]
export type Frontmatter = Record<string, FrontmatterValue>

function scalar(raw: string): FrontmatterValue {
  const s = raw.trim()
  if (s === '' || s === '~' || s === 'null') return null
  if (s === 'true') return true
  if (s === 'false') return false
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replaceAll("''", "'")
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return unquote(s)
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim()
    return inner ? splitFlow(inner).map((x) => scalar(x)) : []
  }
  return s
}

/** A double-quoted YAML string. Its escapes are JSON's, so what quote() writes reads back the same */
function unquote(s: string): string {
  try {
    const v: unknown = JSON.parse(s)
    if (typeof v === 'string') return v
  } catch {
    // YAML-only escapes (\x41, \e), or a stray backslash: keep the text as written
  }
  return s.slice(1, -1)
}

/** The items of an inline list, split on commas outside quotes: [a, "b, c"] */
function splitFlow(inner: string): string[] {
  const out: string[] = []
  let start = 0
  let quote: string | null = null
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) {
        // '' inside single quotes is one quote
        if (quote === "'" && inner[i + 1] === "'") i++
        else quote = null
      }
    } else if ((c === '"' || c === "'") && !inner.slice(start, i).trim()) quote = c
    else if (c === ',') {
      out.push(inner.slice(start, i))
      start = i + 1
    }
  }
  out.push(inner.slice(start))
  return out
}

/** A key as written, without the quotes around it */
const keyOf = (k: string) => {
  const t = k.trim()
  return t.length > 1 && (t[0] === '"' || t[0] === "'") && t.at(-1) === t[0] ? String(scalar(t)) : t
}

/** Block text after `key: |` or `key: >`: kept lines (|) or one folded line (>), indents taken off */
function blockText(style: string, lines: string[]): string {
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length))
  const body = lines.map((l) => l.slice(indent).trimEnd())
  while (body.length && !body.at(-1)) body.pop()
  const text = style.startsWith('|') ? body.join('\n') : body.reduce((acc, l) => (!acc ? l : !l ? `${acc}\n` : acc.endsWith('\n') ? acc + l : `${acc} ${l}`), '')
  // |- and >- drop the final line break, plain | and > keep one
  return style.endsWith('-') ? text : `${text}\n`
}

/** Parse the raw frontmatter block (with or without its --- fences). */
export function parseFrontmatter(raw: string | null): Frontmatter {
  if (!raw) return {}
  const body = raw.replace(/^---[ \t]*\r?\n/, '').replace(/\r?\n?---[ \t]*\r?\n?$/, '')
  const out: Frontmatter = {}
  let listKey: string | null = null
  const lines = body.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim() || line.trim().startsWith('#')) continue
    const item = /^\s+-\s*(.*)$/.exec(line) ?? (listKey ? /^-\s*(.*)$/.exec(line) : null)
    if (item && listKey) {
      const arr = out[listKey]
      if (Array.isArray(arr)) arr.push(scalar(item[1]!))
      continue
    }
    const kv = /^("[^"]*"|'[^']*'|[^:#\s][^:]*):(?:\s+(.*))?$/.exec(line)
    if (kv) {
      const key = keyOf(kv[1]!)
      const value = kv[2]
      listKey = null
      if (value === undefined || value.trim() === '') {
        out[key] = []
        listKey = key
      } else if (/^[|>][+-]?$/.test(value.trim())) {
        // Block text runs over the indented (and blank) lines after it
        let end = i
        while (end + 1 < lines.length && (/^\s+\S/.test(lines[end + 1]!) || !lines[end + 1]!.trim())) end++
        out[key] = blockText(value.trim(), lines.slice(i + 1, end + 1))
        i = end
      } else out[key] = scalar(value)
    }
  }
  // empty block lists that never got items are really null
  for (const [k, v] of Object.entries(out)) if (Array.isArray(v) && v.length === 0 && !body.includes(`${k}: []`)) out[k] = null
  return out
}

/** Dates and times as YAML writes them, so they stay dates (Obsidian reads a quoted one as text) */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/

function quote(v: string): string {
  if (ISO_DATE.test(v)) return v
  // YAML reads True and NULL as values in any case. JSON leaves U+2028 and U+2029 raw, which end a line for some readers
  return /^[\w][\w .\-/]*$/.test(v) && !/^(true|false|null|-?\d)/i.test(v)
    ? v
    : JSON.stringify(v)
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
}

/**
 * A key as YAML reads it back: plain when it can be, in quotes when it has a colon, a # or a
 * newline, starts like YAML syntax or has spaces at its ends, so a key can never add lines or
 * end its own line early
 */
function quoteKey(k: string): string {
  return /^[^\s#:\-?[\]{},&*!|>'"%@`][^:#\n\r]*$/.test(k) && !/\s$/.test(k)
    ? k
    : JSON.stringify(k)
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
}

export function stringifyFrontmatter(data: Frontmatter): string {
  const lines = Object.entries(data).map(([key, v]) => {
    const k = quoteKey(key)
    if (Array.isArray(v)) return v.length ? `${k}:\n${v.map((x) => `  - ${x === null ? '' : typeof x === 'string' ? quote(x) : String(x)}`).join('\n')}` : `${k}: []`
    if (v === null) return `${k}:`
    return `${k}: ${typeof v === 'string' ? quote(v) : String(v)}`
  })
  return `---\n${lines.join('\n')}\n---\n`
}

/** The line that starts a key, written plain or in quotes ("due date": ...) as Obsidian may */
function keyLine(key: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const k = esc(key)
  return new RegExp(`^(?:${k}|"${k}"|'${k}'|${esc(quoteKey(key))})\\s*:`)
}

export class FrontmatterEditError extends Error {
  constructor(readonly key: string) {
    super(`"${key}" holds more than a simple value. Open the note to change it.`)
    this.name = 'FrontmatterEditError'
  }
}

/**
 * Whether a key's value can be replaced without losing anything: a one-line
 * value, or a list of one-line items. Block text (| and >), nested maps and
 * values that wrap onto more lines can't.
 */
export function canSetField(raw: string | null, key: string): boolean {
  const body = raw ? raw.replace(/^---[ \t]*\r?\n/, '').replace(/(?:\r?\n)?---[ \t]*(?:\r?\n)?$/, '') : ''
  const lines = body ? body.split(/\r?\n/) : []
  const start = lines.findIndex((l) => keyLine(key).test(l))
  if (start === -1) return true
  const value = lines[start]!.slice(lines[start]!.indexOf(':') + 1).trim()
  if (/^[|>&*!{]/.test(value)) return false
  if (value.startsWith('[') && !value.endsWith(']')) return false
  let i = start + 1
  for (; i < lines.length; i++) {
    const l = lines[i]!
    if (!l.trim()) break
    const item = /^\s*-\s+(.*)$/.exec(l) ?? /^\s*-$/.exec(l)
    if (!item) {
      if (/^\s/.test(l)) return false // a wrapped value or a nested map
      break
    }
    if (value) return false
    const text = (item[1] ?? '').trim()
    // An item that is itself a map, or block text, or a nested list
    if (/^[|>&*!{[-]/.test(text) || /^[^"']*:\s/.test(text)) return false
    if (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]!) && !/^\s*-\s/.test(lines[i + 1]!)) return false
  }
  // Text after a blank line that is still indented belongs to this value
  while (i < lines.length && !lines[i]!.trim()) i++
  if (i < lines.length && /^\s+\S/.test(lines[i]!) && !/^\s*-\s/.test(lines[i]!)) return false
  return true
}

/**
 * Set or remove one top-level key in raw frontmatter, leaving every other
 * line exactly as it was. Returns null when nothing is left.
 */
export function setFrontmatterField(raw: string | null, key: string, value: FrontmatterValue | undefined): string | null {
  if (!key.trim()) throw new Error('A property needs a name')
  if (!canSetField(raw, key)) throw new FrontmatterEditError(key)
  const nl = raw?.includes('\r\n') ? '\r\n' : '\n'
  const body = raw ? raw.replace(/^---[ \t]*\r?\n/, '').replace(/(?:\r?\n)?---[ \t]*(?:\r?\n)?$/, '') : ''
  const lines = body ? body.split(/\r?\n/) : []
  // find the key and the extent of its value (indented continuation lines)
  const start = lines.findIndex((l) => keyLine(key).test(l))
  let end = start
  // a value continues over indented lines and "- item" lines (list items may contain colons)
  // Blank lines between list items belong to the list too
  const continues = (l: string) => /^\s+\S/.test(l) || /^-(\s|$)/.test(l)
  if (start !== -1)
    while (end + 1 < lines.length) {
      let next = end + 1
      while (next < lines.length && !lines[next]!.trim()) next++
      if (next >= lines.length || !continues(lines[next]!)) break
      end = next
    }
  const rendered =
    value === undefined
      ? []
      : stringifyFrontmatter({ [key]: value })
          .replace(/^---\n/, '')
          .replace(/\n---\n$/, '')
          .split('\n')
  if (start === -1) lines.push(...rendered)
  else lines.splice(start, end - start + 1, ...rendered)
  const kept = lines.filter((l, i) => l.trim() !== '' || i < lines.length - 1)
  if (!kept.some((l) => l.trim())) return null
  return `---${nl}${kept.join(nl)}${nl}---${nl}`
}
