// Note properties as YAML. A frontmatter block is read with @hatch/yaml, the
// way Obsidian and other YAML 1.2 readers read it (comments, wrapped values,
// True/0x1F/1e3, block text). A block that isn't valid YAML is read one entry
// at a time instead, and an entry YAML can't read keeps its text.

import { parseYaml, type YamlValue } from '@hatch/yaml'

export type FrontmatterValue = string | number | boolean | null | FrontmatterValue[]
export type Frontmatter = Record<string, FrontmatterValue>

/** A YAML value as a property: maps have no property type, and .inf/.nan stay text so the vault index's JSON keeps them */
function property(v: YamlValue): FrontmatterValue {
  if (Array.isArray(v)) return v.map(property)
  if (typeof v === 'number' && !Number.isFinite(v)) return Number.isNaN(v) ? '.nan' : v > 0 ? '.inf' : '-.inf'
  if (v !== null && typeof v === 'object') return null
  return v
}

/** A map written on the key's own line, like `{{title}}` in a template, keeps its text: properties have no map type */
function inlineMap(body: string, key: string, v: YamlValue): string | undefined {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return undefined
  const line = body.split(/\r?\n/).find((l) => keyLine(key).test(l))
  const text = line?.slice(line.indexOf(':') + 1).trim()
  return text?.startsWith('{') ? text : undefined
}

/** Parse the raw frontmatter block (with or without its --- fences). Never throws */
export function parseFrontmatter(raw: string | null): Frontmatter {
  if (!raw) return {}
  const body = raw.replace(/^---[ \t]*\r?\n/, '').replace(/(?:^|\r?\n)---[ \t]*(?:\r?\n)?$/, '')
  let doc: YamlValue
  try {
    // The fence's line break ends the last line, which block text (|+) keeps
    doc = parseYaml(`${body}\n`)
  } catch {
    return lenient(body)
  }
  if (doc === null) return {}
  if (typeof doc !== 'object' || Array.isArray(doc)) return lenient(body)
  const out: Frontmatter = {}
  // Keys like "__proto__" become plain own properties
  for (const [k, v] of Object.entries(doc)) Object.defineProperty(out, k, { value: inlineMap(body, k, v) ?? property(v), enumerable: true, writable: true, configurable: true })
  return out
}

/**
 * A block that isn't valid YAML (a duplicate key, a tag, a stray quote) is read
 * one top-level entry at a time, so one broken line doesn't hide every other
 * property. An entry the YAML reader can't read keeps its text as written.
 */
function lenient(body: string): Frontmatter {
  const lines = body.split(/\r?\n/)
  const out: Frontmatter = {}
  const put = (k: string, v: FrontmatterValue) => Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true })
  const entry = (from: number, to: number) => {
    try {
      const doc = parseYaml(`${lines.slice(from, to).join('\n')}\n`)
      if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
        for (const [k, v] of Object.entries(doc)) put(k, property(v))
        return
      }
    } catch {
      // Kept as text below
    }
    const kv = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:#\s][^:]*):(?:\s+(.*))?$/.exec(lines[from]!)
    if (!kv) return
    const text = kv[2]?.trim() ?? ''
    // A list under the key, however it is indented, keeps its items
    const items = text ? [] : lines.slice(from + 1, to).flatMap((l) => /^\s*-(?:\s+(.*))?$/.exec(l)?.[1] ?? (/^\s*-$/.test(l) ? [''] : []))
    if (items.length) put(keyOf(kv[1]!), items.map(looseValue))
    else if (text.startsWith('[') && text.endsWith(']')) put(keyOf(kv[1]!), splitFlow(text.slice(1, -1)).map(looseValue))
    else put(keyOf(kv[1]!), text ? looseValue(text) : null)
  }
  let start = -1
  lines.forEach((line, i) => {
    // An entry starts at a line with no indent that isn't a comment or a list item
    if (!/^[^\s#-]/.test(line) && !/^-[^\s]/.test(line)) return
    if (start !== -1) entry(start, i)
    start = i
  })
  if (start !== -1) entry(start, lines.length)
  return out
}

/** One value YAML can't read in its block: as YAML reads it alone, else its text without the quotes around it */
function looseValue(raw: string): FrontmatterValue {
  const t = raw.trim()
  if (!t) return null
  try {
    const doc = parseYaml(`v: ${t}\n`)
    const v = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc.v : undefined
    // `#foo` is a comment to YAML, but here it is all the entry has
    if (v !== undefined && !(v === null && t.startsWith('#'))) return property(v)
  } catch {
    // Kept as text
  }
  return t.length > 1 && (t[0] === '"' || t[0] === "'") && t.at(-1) === t[0] ? t.slice(1, -1) : t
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
      else if (c === quote) quote = null
    } else if ((c === '"' || c === "'") && !inner.slice(start, i).trim()) quote = c
    else if (c === ',') {
      out.push(inner.slice(start, i))
      start = i + 1
    }
  }
  out.push(inner.slice(start))
  return out.filter((x) => x.trim())
}

/** A key as written, without the quotes around it */
function keyOf(k: string): string {
  const t = k.trim()
  if (t.length > 1 && t[0] === "'" && t.at(-1) === "'") return t.slice(1, -1).replaceAll("''", "'")
  if (t.length > 1 && t[0] === '"' && t.at(-1) === '"') {
    try {
      return String(JSON.parse(t))
    } catch {
      return t.slice(1, -1)
    }
  }
  return t
}

/** Dates and times as YAML writes them, so they stay dates (Obsidian reads a quoted one as text) */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/

function quote(v: string): string {
  if (ISO_DATE.test(v)) return v
  // YAML reads True and NULL as values in any case. JSON leaves U+2028 and U+2029 raw, which end a line for some readers
  return /^[\w][\w .\-/]*$/.test(v) && !/\s$/.test(v) && !/^(true|false|null|-?\d)/i.test(v)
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
  return /^[^\s#:\-?[\]{},&*!|>'"%@`~][^:#\n\r"']*$/.test(k) && !/\s$/.test(k) && !/^(?:true|false|null|[-+]?\.?\d|[-+]?\.(?:inf|nan)$)/i.test(k)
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
  return new RegExp(`^(?:${k}|"${k}"|'${k}'|${esc(quoteKey(key))})\\s*:(?=\\s|$)`)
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
  const body = raw ? raw.replace(/^---[ \t]*\r?\n/, '').replace(/(?:^|\r?\n)---[ \t]*(?:\r?\n)?$/, '') : ''
  const lines = body ? body.split(/\r?\n/) : []
  const start = lines.findIndex((l) => keyLine(key).test(l))
  if (start === -1) return true
  const value = lines[start]!.slice(lines[start]!.indexOf(':') + 1).trim()
  if (/^[|>&*!{]/.test(value)) return false
  // An inline list may end in a comment: [a, b] # note
  if (value.startsWith('[') && !/^(\s+#.*)?$/.test(value.slice(value.lastIndexOf(']') + 1))) return false
  let i = start + 1
  for (; i < lines.length; i++) {
    const l = lines[i]!
    if (!l.trim()) {
      // Blank lines between list items belong to the list, as setFrontmatterField reads it
      let next = i + 1
      while (next < lines.length && !lines[next]!.trim()) next++
      if (value || next >= lines.length || !/^\s*-(\s|$)/.test(lines[next]!)) break
      i = next - 1
      continue
    }
    const item = /^\s*-\s+(.*)$/.exec(l) ?? /^\s*-$/.exec(l)
    if (!item) {
      if (/^\s/.test(l)) return false // a wrapped value or a nested map
      break
    }
    if (value) return false
    const text = (item[1] ?? '').trim()
    // An item that is itself a map, or block text, or a nested list
    if (/^[|>&*!{[-]/.test(text) || /^[^"']*:\s/.test(text)) return false
    if (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]!) && !/^\s*-(\s|$)/.test(lines[i + 1]!)) return false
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
  const body = raw ? raw.replace(/^---[ \t]*\r?\n/, '').replace(/(?:^|\r?\n)---[ \t]*(?:\r?\n)?$/, '') : ''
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
  // A removed key takes the blank lines after it: left behind, they would join block text (|+) above it
  if (start !== -1 && value === undefined) while (end + 1 < lines.length && !lines[end + 1]!.trim()) end++
  const rendered =
    value === undefined
      ? []
      : stringifyFrontmatter({ [key]: value })
          .replace(/^---\n/, '')
          .replace(/\n---\n$/, '')
          .split('\n')
  if (start === -1) lines.push(...rendered)
  else lines.splice(start, end - start + 1, ...rendered)
  // Every other line stays as it was, a final blank line too: block text (|+) keeps it
  if (!lines.some((l) => l.trim())) return null
  return `---${nl}${lines.join(nl)}${nl}---${nl}`
}
