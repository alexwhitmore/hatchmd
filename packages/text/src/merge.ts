/**
 * Three-way merge for notes: two devices changed the same note since they
 * last agreed (`base`), and both sets of changes are kept when they don't
 * touch the same lines.
 *
 * - Lines are the unit, so edits to different paragraphs, list items, table
 *   rows or properties merge. A fenced code block is one unit, indented or
 *   quoted too: half of one is never mixed with half of another.
 * - Both sides adding at the same spot keeps both, ours first: two people
 *   adding a task to the end of a list both get theirs.
 * - The same change on both sides is made once, and neighbouring lines
 *   changed one on each side are both kept.
 * - Properties (frontmatter) merge per top-level key: a key with its list or
 *   block below it is one unit, so different keys never clash and the same
 *   key changed two ways is a conflict. Never parsed and written again.
 * - Two people changing different words of one line of prose both get
 *   theirs, when an unchanged word sits between the two edits. Properties,
 *   tables, links and code stay with the line rule.
 * - Anything else (both changed the same line differently, or one changed a
 *   line the other removed) is a conflict, and the merge gives up (null) so
 *   the caller can keep both copies instead. A merge never guesses.
 */
import { matchLines } from './lcs.ts'

/** A properties fence: --- with nothing after it but spaces */
const FENCE = /^---[ \t]*$/

/**
 * The note as units: lines, with each fenced code block as one, wherever it
 * sits (indented in a list item, or behind > in a quote or callout)
 */
function units(text: string): { units: string[]; props: number } {
  const lines = text.split('\n')
  const out: string[] = []
  let start = 0
  // Properties: the opening ---, each top-level key with what's indented or listed below it, the closing ---
  if (FENCE.test(lines[0]!)) {
    const close = lines.findIndex((l, i) => i > 0 && FENCE.test(l))
    if (close > 0) {
      out.push(lines[0]!)
      // For each line, whether the next non-blank line before the fence is indented
      const indentedNext = Array.from({ length: close + 1 }, () => false)
      for (let k = close - 1; k > 0; k--) indentedNext[k] = lines[k] === '' ? indentedNext[k + 1]! : /^\s/.test(lines[k]!)
      // A blank line inside a block value (desc: |) belongs to it when the block goes on below
      const more = (k: number) => /^(\s|-(\s|$))/.test(lines[k]!) || (lines[k] === '' && indentedNext[k]!)
      for (let i = 1; i < close; i++) {
        let end = i + 1
        if (/^[^\s#-]/.test(lines[i]!)) while (end < close && more(end)) end++
        out.push(lines.slice(i, end).join('\n'))
        i = end - 1
      }
      out.push(lines[close]!)
      start = close + 1
    }
  }
  const props = out.length
  for (let i = start; i < lines.length; i++) {
    const open = /^([\s>]*)(`{3,}|~{3,})/.exec(lines[i]!)
    if (!open) {
      out.push(lines[i]!)
      continue
    }
    const fence = open[2]!
    const close = new RegExp(`^[\\s>]*${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`)
    let end = i + 1
    while (end < lines.length && !close.test(lines[end]!)) end++
    // An unclosed fence runs to the end of the note, as Markdown reads it
    out.push(lines.slice(i, Math.min(end, lines.length - 1) + 1).join('\n'))
    i = end
  }
  return { units: out, props }
}

/** Top-level property names in a note's frontmatter, in order (repeats kept) */
function propertyNames(text: string): string[] {
  const { units: u, props } = units(text)
  // Quoted keys count too (YAML reads "title" and title as one key), and indented ones at the
  // properties' own indent, never a nested key under one of them
  const lines = u.slice(1, Math.max(1, props - 1))
  const indent = lines.reduce((least, x) => (x.trim() && !/^\s*(#|-)/.test(x) ? Math.min(least, /^\s*/.exec(x)![0].length) : least), Infinity)
  return lines.flatMap((x) => {
    if (/^\s*/.exec(x)![0].length !== indent) return []
    const m = /^\s*(?:"([^"]*)"|'([^']*)'|([^\s:#'"-][^:]*))\s*:/.exec(x)
    return m ? [(m[1] ?? m[2] ?? m[3]!).trim()] : []
  })
}

/** For each unit of a, the index it matches in b (a longest common subsequence), or -1. Null when too different to compare quickly: no merge rather than a slow one */
const match = (a: string[], b: string[]): Int32Array | null => matchLines(a, b)

const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i])

/** Ours and theirs merged over base, or null when they changed the same place differently */
export function mergeText(base: string, ours: string, theirs: string): string | null {
  if (ours === theirs || base === theirs) return ours
  if (base === ours) return theirs
  // Mixed line endings can't be told apart from edits
  if (base.includes('\r') || ours.includes('\r') || theirs.includes('\r')) return null
  const { units: o, props } = units(base)
  const { units: a, props: pa } = units(ours)
  const { units: b, props: pb } = units(theirs)
  // Both gave a note without properties some: the merge would put the second block in the body
  if (!props && pa && pb) return null
  // A note that opens like properties but never closes them: no word merging anywhere, it may be YAML
  // So does a note with display math or HTML blocks, whose lines can't be told from prose one at a time.
  const prose = (props > 0 || !/^---[ \t]*(\n|$)/.test(base)) && !/^[\s>]*(\$\$|<[a-zA-Z!/])/m.test(base)
  const ma = match(o, a)
  const mb = match(o, b)
  if (!ma || !mb) return null
  const out: string[] = []
  let i = 0
  let x = 0
  let y = 0
  while (i < o.length || x < a.length || y < b.length) {
    // Unchanged on both sides
    if (i < o.length && ma[i] === x && mb[i] === y) {
      out.push(o[i]!)
      i++
      x++
      y++
      continue
    }
    // The next base unit both sides still have ends this changed stretch
    let k = i
    while (k < o.length && (ma[k]! < 0 || mb[k]! < 0)) k++
    const xe = k < o.length ? ma[k]! : a.length
    const ye = k < o.length ? mb[k]! : b.length
    const was = o.slice(i, k)
    const mine = a.slice(x, xe)
    const other = b.slice(y, ye)
    if (same(was, mine)) out.push(...other)
    else if (same(was, other) || same(mine, other)) out.push(...mine)
    else if (!was.length) out.push(...mine, ...other)
    else if (mine.length === was.length && other.length === was.length) {
      // Neighbouring lines each changed on one side (two properties, say): line by line.
      // Words merge only when the stretch is one line, so lines are never paired by position.
      const single = was.length === 1
      for (let j = 0; j < was.length; j++) {
        if (mine[j] === was[j]) out.push(other[j]!)
        else if (other[j] === was[j] || other[j] === mine[j]) out.push(mine[j]!)
        else {
          // The same line changed on both sides: different words of prose can still both be kept
          const words = !single || !prose || i + j < props ? null : mergeWords(was[j]!, mine[j]!, other[j]!)
          if (words === null) return null
          out.push(words)
        }
      }
    } else return null
    i = k
    x = xe
    y = ye
  }
  const merged = out.join('\n')
  // Both added the same property with different values: that's a conflict, never a note with the key twice
  const names = propertyNames(merged)
  if (new Set(names).size !== names.length) return null
  return merged
}

/** Runs of spaces, and what's between them: a URL, a number or a date is one token */
const TOKEN = /\s+|\S+/gu
const WORD = /[\p{L}\p{N}]/u
/** A token an edit may change: letters, numbers and plain punctuation, never Markdown or HTML marks */
const PLAIN = /^(\s+|[\p{L}\p{N}\p{M}'’.,;:!?()"“”‘«»…%¿¡-]+)$/u
/**
 * Lines that aren't just prose: links, code, tables (with or without outer pipes), math, HTML,
 * footnotes, link definitions, inline fields, and indented code (a nested list item is still prose)
 */
const NOT_PROSE = /`|\[\[|\]\(|\[\^|:\/\/|www\.|\$.*\$|<[a-zA-Z!/]|\||::|^\s*\[[^\]]*\]:|^( {4}|\t)(?!\s*([-*+]|\d+[.)])\s)/

/**
 * One line changed differently on both sides, merged word by word: each side's
 * changes are kept when an unchanged word lies between them. Anything closer
 * (both changing the same words, both inserting at one spot, or edits that
 * touch) gives up, and so do lines whose words aren't just prose: tables,
 * links, URLs, inline code, math, HTML, footnotes, and edits that change
 * emphasis or other marks. Tokens are split at spaces only, so a number, a
 * date or a URL is changed whole or not at all.
 */
function mergeWords(base: string, ours: string, theirs: string): string | null {
  for (const t of [base, ours, theirs]) if (t.includes('\n') || NOT_PROSE.test(t)) return null
  const o = base.match(TOKEN) ?? []
  const a = ours.match(TOKEN) ?? []
  const b = theirs.match(TOKEN) ?? []
  const ma = match(o, a)
  const mb = match(o, b)
  if (!ma || !mb) return null
  // Each side must keep most of the line's words, or it wrote a different line rather than editing this one
  const kept = (m: Int32Array) => o.filter((t, k) => m[k]! >= 0 && WORD.test(t)).length * 2
  const words = o.filter((t) => WORD.test(t)).length
  if (kept(ma) < words || kept(mb) < words) return null
  const out: string[] = []
  let i = 0
  let x = 0
  let y = 0
  /** Which side made the last change, and whether a word stood unchanged since */
  let last: 'a' | 'b' | null = null
  /** Sides that changed a number: two numbers changed on one line may be one amount or date (1 000 000, 4 December 2026) */
  const numbers = new Set<'a' | 'b'>()
  let apart = true
  while (i < o.length || x < a.length || y < b.length) {
    if (i < o.length && ma[i] === x && mb[i] === y) {
      if (WORD.test(o[i]!)) apart = true
      out.push(o[i]!)
      i++
      x++
      y++
      continue
    }
    let k = i
    while (k < o.length && (ma[k]! < 0 || mb[k]! < 0)) k++
    const xe = k < o.length ? ma[k]! : a.length
    const ye = k < o.length ? mb[k]! : b.length
    const was = o.slice(i, k)
    const mine = a.slice(x, xe)
    const other = b.slice(y, ye)
    if (![...was, ...mine, ...other].every((t) => PLAIN.test(t))) return null
    let side: 'a' | 'b'
    if (same(was, mine)) {
      out.push(...other)
      side = 'b'
    } else if (same(was, other)) {
      out.push(...mine)
      side = 'a'
    } else return null
    if ([...was, ...(side === 'a' ? mine : other)].some((t) => /\p{N}/u.test(t))) numbers.add(side)
    if (numbers.size > 1) return null
    // The other side's last edit is right next to this one: too close to tell what either meant
    if (last && last !== side && !apart) return null
    last = side
    apart = false
    i = k
    x = xe
    y = ye
  }
  return out.join('')
}
