import { allBlocks, blockDef, FORM_FIELD_TYPES, type KeySpec } from './defs.ts'

/** One entry in the suggestion list. */
export interface Suggestion {
  /** Text shown in the list */
  label: string
  /** Text that replaces from..to */
  insert: string
  /** One line shown beside the label */
  doc: string
}

/** What to suggest and which text it replaces. */
export interface Completion {
  /** Start of the text to replace */
  from: number
  /** End of the text to replace */
  to: number
  /** The suggestions, best first */
  items: Suggestion[]
}

/**
 * What to suggest at `offset` in a block's text. Typing suggests from the
 * first letter. `explicit` also suggests on an empty line: the editor asks
 * for that after Enter and on Ctrl+Space.
 */
export function complete(name: string, src: string, offset: number, explicit = false): Completion | null {
  const def = blockDef(name)
  if (!def) return null
  const lineStart = src.lastIndexOf('\n', offset - 1) + 1
  const before = src.slice(lineStart, offset)
  const lines = src.split('\n')
  const lineNo = src.slice(0, lineStart).split('\n').length - 1
  const result = (from: number, items: Suggestion[]) => (items.length ? { from, to: offset, items } : null)
  const starts = (s: string, p: string) => s.toLowerCase().startsWith(p.toLowerCase())

  if (def.body === 'markdown') return null
  if (def.body === 'tabs') {
    const word = def.marker ?? 'tab'
    const m = /^(\w*)$/.exec(before)
    if (!m || !(m[1]!.length >= 1 || explicit)) return null
    const items: Suggestion[] = starts(word, m[1]!) && m[1]!.toLowerCase() !== word ? [{ label: `${word}:`, insert: `${word}: `, doc: `Starts a new ${word}` }] : []
    // Settings go above the first part
    const first = lines.findIndex((l) => new RegExp(`^${word}:`, 'i').test(l))
    if (first < 0 || lineNo < first) {
      const used = new Set(lines.map((l, i) => (i === lineNo ? '' : (/^([^\s:#-][^:]*?)\s*:/.exec(l)?.[1] ?? ''))))
      for (const k of def.keys) if (!used.has(k.name) && starts(k.name, m[1]!) && k.name !== m[1]) items.push({ label: k.name, insert: keyInsert(k, ''), doc: k.doc })
    }
    return result(lineStart, items)
  }

  // A key at the top level
  const key = /^([A-Za-z]*)$/.exec(before)
  if (key && (key[1]!.length >= 1 || explicit)) {
    const used = new Set(lines.map((l, i) => (i === lineNo ? '' : (/^([^\s:#-][^:]*?)\s*:/.exec(l)?.[1] ?? ''))))
    return result(
      lineStart,
      def.keys.filter((k) => !used.has(k.name) && starts(k.name, key[1]!) && k.name !== key[1]).map((k) => ({ label: k.name, insert: keyInsert(k, ''), doc: k.doc })),
    )
  }

  // A value after a top-level key
  const val = /^([A-Za-z]+):\s*([\w-]*)$/.exec(before)
  if (val) {
    const spec = def.keys.find((k) => k.name === val[1])
    if (spec)
      return result(
        offset - val[2]!.length,
        values(spec).filter((v) => starts(v.label, val[2]!) && (v.label !== val[2] || explicit)),
      )
  }

  // Inside a key's indented lines
  const parent = parentKey(lines, lineNo)
  const spec = parent && def.keys.find((k) => k.name === parent)
  if (!spec) return null
  if (spec.type === 'items') {
    const m = /^(\s+)(-\s+)?([A-Za-z]*)$/.exec(before)
    if (m && (m[3] || explicit)) {
      const used = itemKeysUsed(lines, lineNo)
      return result(
        offset - m[3]!.length,
        spec.itemKeys!.filter((k) => !used.has(k.name) && starts(k.name, m[3]!) && k.name !== m[3]).map((k) => ({ label: k.name, insert: keyInsert(k, m[1]! + (m[2] ? '  ' : '')), doc: k.doc })),
      )
    }
    const v = /^\s+(?:-\s+)?([A-Za-z]+):\s*([\w-]*)$/.exec(before)
    const item = v && spec.itemKeys!.find((k) => k.name === v[1])
    if (item)
      return result(
        offset - v[2]!.length,
        values(item).filter((x) => starts(x.label, v[2]!)),
      )
    return null
  }
  if (spec.type === 'list') {
    const m = /^\s*-\s*(.*)$/.exec(before)
    if (!m) return null
    const text = m[1]!
    // A field type in brackets, for forms
    if (def.name === 'form') {
      const open = text.lastIndexOf('(')
      if (open >= 0 && !text.slice(open).includes(')')) {
        const typed = text.slice(open + 1)
        return result(
          offset - typed.length,
          FORM_FIELD_TYPES.filter((t) => starts(t.label, typed.trim())).map((t) => ({ label: t.label, insert: `${t.label})`, doc: t.doc })),
        )
      }
    }
    if (spec.listValues && explicit && !text.includes('('))
      return result(
        offset - text.length,
        spec.listValues.filter((v) => starts(v.label, text) && v.label !== text).map((v) => ({ label: v.label, insert: v.label, doc: v.doc })),
      )
  }
  return null
}

function keyInsert(k: KeySpec, indent: string): string {
  if (k.type === 'items') return `${k.name}:\n${indent}  - `
  if (k.type === 'list' && k.listValues) return `${k.name}:\n${indent}  - `
  return `${k.name}: `
}

function values(spec: KeySpec): Suggestion[] {
  if (spec.type === 'enum') return spec.values!.map((v) => ({ label: v, insert: v, doc: '' }))
  if (spec.type === 'boolean') return ['true', 'false'].map((v) => ({ label: v, insert: v, doc: '' }))
  return []
}

/** The top-level key a nested line belongs to */
function parentKey(lines: string[], lineNo: number): string | null {
  for (let i = lineNo; i >= 0; i--) {
    const l = lines[i]!
    if (i < lineNo && !l.trim()) continue
    // "- item" at the left edge still belongs to the key above it
    if (/^-(\s|$)/.test(l)) continue
    if (/^\S/.test(l)) return i === lineNo ? null : (/^([^\s:#-][^:]*?)\s*:/.exec(l)?.[1] ?? null)
  }
  return null
}

/** Keys already in the list item the caret is in */
function itemKeysUsed(lines: string[], lineNo: number): Set<string> {
  const used = new Set<string>()
  let i = lineNo
  while (i > 0 && !/^\s*-(\s|$)/.test(lines[i]!) && /^\s/.test(lines[i]!)) i--
  for (let j = i; j < lines.length; j++) {
    if (j !== i && (/^\s*-(\s|$)/.test(lines[j]!) || /^\S/.test(lines[j]!))) break
    if (j === lineNo) continue
    const k = /^\s*(?:-\s+)?([A-Za-z]+)\s*:/.exec(lines[j]!)
    if (k) used.add(k[1]!)
  }
  return used
}

/** Block names, for the line after ``` (all of them before a letter is typed) */
export function completeBlockName(typed: string): Suggestion[] {
  return allBlocks()
    .filter((b) => b.name.startsWith(typed.toLowerCase()))
    .map((b) => ({ label: b.name, insert: b.name, doc: b.title }))
}
