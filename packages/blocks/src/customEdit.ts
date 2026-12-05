import type { BlockDef } from './defs.ts'

/**
 * Editing a component's own text from the page: adding pictures dropped on it,
 * and ticking a checkbox for a boolean key. Each change keeps the rest of the
 * YAML, comments and all, as it was. See custom.ts for the rest of the component.
 */

/**
 * Where a component takes pictures: a list of items with a picture key (a
 * carousel's slides, a gallery's photos), or else one picture key of its own.
 * Null when it takes none.
 */
export function pictureSlot(def: BlockDef | undefined): { list: string; key: string } | { key: string } | null {
  if (!def?.custom) return null
  for (const k of def.keys) {
    const pic = k.type === 'items' ? k.itemKeys?.find((i) => i.type === 'image') : undefined
    if (pic) return { list: k.name, key: pic.name }
  }
  const one = def.keys.find((k) => k.type === 'image')
  return one ? { key: one.name } : null
}

const quotePicture = (p: string) => JSON.stringify(`[[${p}]]`)

/**
 * A component block's text with pictures added: each one a new item at the end
 * of its list, or its one picture key set (to the first). The rest of the text
 * stays as it was. Null when the component takes no pictures.
 */
export function addPictures(def: BlockDef | undefined, source: string, pictures: string[]): string | null {
  const slot = pictureSlot(def)
  if (!slot || !pictures.length) return null
  const lines = source.replace(/\n+$/, '').split('\n')
  const at = (key: string) => lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l))
  const tail = (from: number) => {
    let end = from
    for (let i = from + 1; i < lines.length; i++) {
      if (lines[i]!.trim() === '') continue
      if (!/^[ \t-]/.test(lines[i]!)) break
      end = i
    }
    return end
  }
  if (!('list' in slot)) {
    const i = at(slot.key)
    const line = `${slot.key}: ${quotePicture(pictures[0]!)}`
    if (i < 0) lines.push(line)
    else lines.splice(i, 1, line)
    return `${lines.join('\n')}\n`
  }
  const items = pictures.map((p) => `- ${slot.key}: ${quotePicture(p)}`)
  const i = at(slot.list)
  if (i < 0) {
    lines.push(`${slot.list}:`, ...items.map((x) => `  ${x}`))
    return `${lines.filter((l, n) => n > 0 || l.trim()).join('\n')}\n`
  }
  // "slides: []" or "slides:" with nothing under it starts a list
  const end = tail(i)
  const first = lines.slice(i + 1, end + 1).find((l) => /^\s*- /.test(l))
  const indent = first ? /^(\s*)-/.exec(first)![1]! : '  '
  lines[i] = `${slot.list}:`
  lines.splice(end + 1, 0, ...items.map((x) => indent + x))
  return `${lines.join('\n')}\n`
}

const lead = (l: string) => /^ */.exec(l)![0].length

/**
 * Set a boolean in a block's text, at a place a checkbox names
 * (`done`, or `tasks.1.done` for an item's). Only that one value changes: the
 * rest of the text, comments and all, stays as written. Returns null when the
 * place isn't there in a shape it can edit (a list written as [ ] or { }).
 */
export function setFlag(source: string, at: string, value: boolean): string | null {
  const lines = source.replace(/\n+$/, '').split('\n')
  // The same lines with each item's "- " read as two spaces, so an item's first key lines up with the rest
  const masked = [...lines]
  const parts = at.split('.')
  const find = (from: number, to: number, indent: number, key: string) => {
    for (let j = from; j < to; j++) if (new RegExp(`^ {${indent}}${key}\\s*:(\\s|$)`).test(masked[j]!)) return j
    return -1
  }
  let from = 0
  let to = lines.length
  let indent = 0
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const k = find(from, to, indent, parts[i]!)
    if (k < 0) return null
    const starts: number[] = []
    let end = k + 1
    let dash = -1
    for (let j = k + 1; j < to; j++) {
      const l = masked[j]!
      if (!l.trim()) continue
      const d = lead(l)
      const item = l.slice(d).startsWith('- ') || l.slice(d) === '-'
      if (d < indent || (d === indent && !item)) break
      if (item && (dash < 0 || d === dash)) {
        dash = d
        starts.push(j)
      }
      end = j + 1
    }
    const n = Number(parts[i + 1])
    const start = starts[n]
    if (start === undefined || /^\s*-\s*[[{]/.test(masked[start]!)) return null
    masked[start] = `${masked[start]!.slice(0, dash)}  ${masked[start]!.slice(dash + 2)}`
    from = start
    to = starts[n + 1] ?? end
    indent = dash + 2
  }
  const key = parts.at(-1)!
  const k = find(from, to, indent, key)
  if (k >= 0) {
    const m = new RegExp(`^(\\s*(?:- )?${key}\\s*:)[^#]*?(\\s+#.*)?$`).exec(lines[k]!)
    if (!m) return null
    lines[k] = `${m[1]} ${value}${m[2] ?? ''}`
  } else {
    let last = from
    for (let j = from; j < to; j++) if (lines[j]!.trim()) last = j
    lines.splice(to === lines.length && from === 0 ? lines.length : last + 1, 0, `${' '.repeat(indent)}${key}: ${value}`)
  }
  return `${lines.join('\n')}\n`
}
