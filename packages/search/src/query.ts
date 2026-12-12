import { fold } from './tokens.ts'

/**
 * What a part of a search box query is. Words rank the results, the rest
 * filter them: `tag:work` or `#work`, `path:Projects`, `file:plan`,
 * `status:done` or `[status:done]` (a property), `"exact words"`.
 * A `-` in front of any of them leaves those notes out.
 */
export type QueryPartKind = 'word' | 'phrase' | 'tag' | 'path' | 'file' | 'property'

export interface QueryPart {
  kind: QueryPartKind
  /** Where the part sits in the query, `-` and brackets included, for coloring it in the box */
  start: number
  end: number
  /** For a property: its name as typed */
  key?: string
  /** What to look for, without quotes, `#` or brackets. Empty while it's still being typed (`tag:`) */
  value: string
  /** Written with a `-` in front: leave out the notes it matches */
  not: boolean
  /** For a tag: match tags that start with it, for a tag still being typed that no note has whole */
  prefix?: boolean
}

/** Filters a query can hold before a colon, besides property names */
const OPERATORS = new Set(['tag', 'path', 'file'])
/** A name before a colon: starts with a letter, so "10:30" and "-:)" stay words */
const KEY = /^[\p{L}_][\p{L}\p{N}_-]*$/u
/** A name in brackets may have spaces: `[due date:2026]` */
const BRACKET_KEY = /^[\p{L}_][\p{L}\p{N}_ -]*$/u
/** A tag, like Obsidian's: letters, digits, `_`, `-` and `/`, and not only digits ("#12" is an issue number) */
const TAG = /^[\p{L}\p{N}_/-]*[\p{L}_][\p{L}\p{N}_/-]*/u
const OPEN_QUOTES = '"“'
const CLOSE_QUOTES = '"”'

/**
 * The parts of a search box query, in order. `isProperty` says whether a
 * name before a colon is a property in the vault: only those become filters,
 * so "re:", "Title: cabin" or "https://..." stay plain words.
 */
export function parseQuery(query: string, isProperty: (key: string) => boolean = () => false): QueryPart[] {
  const parts: QueryPart[] = []
  const n = query.length
  let i = 0
  const space = (c: string | undefined) => c === undefined || /\s/.test(c)
  /** A value at `j`: quoted (up to the closing quote, or the end while typing) or up to the next space */
  const value = (j: number): [string, number] => {
    if (OPEN_QUOTES.includes(query[j] ?? ' ')) {
      let close = j + 1
      while (close < n && !CLOSE_QUOTES.includes(query[close]!)) close++
      return close >= n ? [query.slice(j + 1), n] : [query.slice(j + 1, close), close + 1]
    }
    let k = j
    while (k < n && !space(query[k])) k++
    return [query.slice(j, k), k]
  }
  /** `name:value` at `j`, when it's a filter */
  const named = (j: number): Omit<QueryPart, 'start' | 'not'> | null => {
    let k = j
    while (k < n && !space(query[k]) && query[k] !== ':') k++
    const key = query.slice(j, k)
    if (query[k] !== ':' || !KEY.test(key)) return null
    const op = key.toLowerCase()
    if (OPERATORS.has(op)) {
      const [v, end] = value(k + 1)
      return { kind: op as QueryPartKind, end, value: op === 'tag' ? v.replace(/^#/, '') : v }
    }
    // A property needs a value right after the colon: "status: done" is two words
    if (space(query[k + 1]) || !isProperty(key)) return null
    const [v, end] = value(k + 1)
    return { kind: 'property', end, key, value: v }
  }
  const tagAt = (j: number) => (query[j] === '#' ? TAG.exec(query.slice(j + 1))?.[0] : undefined)
  /** `[name]` or `[name:value]` at `j`, for a property some note has */
  const bracket = (j: number): Omit<QueryPart, 'start' | 'not'> | null => {
    if (query[j] !== '[') return null
    const close = query.indexOf(']', j)
    const inner = close === -1 ? query.slice(j + 1) : query.slice(j + 1, close)
    const colon = inner.indexOf(':')
    const key = (colon === -1 ? inner : inner.slice(0, colon)).trim()
    if (!BRACKET_KEY.test(key) || !isProperty(key)) return null
    const raw = colon === -1 ? '' : inner.slice(colon + 1).trim()
    return { kind: 'property', end: close === -1 ? n : close + 1, key, value: raw.replace(/^["“]|["”]$/g, '') }
  }
  while (i < n) {
    if (space(query[i])) {
      i++
      continue
    }
    const start = i
    // A dash leaves out what follows when that's a word or a filter: "-5" and "--" stay words
    const after = query[i + 1]
    const not = query[i] === '-' && !!after && (/\p{L}/u.test(after) || OPEN_QUOTES.includes(after) || !!bracket(i + 1) || !!tagAt(i + 1))
    if (not) i++
    if (OPEN_QUOTES.includes(query[i]!)) {
      const [v, end] = value(i)
      parts.push({ kind: 'phrase', start, end, value: v, not })
      i = end
      continue
    }
    const tag = tagAt(i)
    if (tag) {
      // Punctuation after a tag isn't part of it: "#work," is the tag "work"
      const end = i + 1 + tag.length
      parts.push({ kind: 'tag', start, end, value: tag.replace(/[-/]+$/, ''), not })
      i = end
      continue
    }
    const filter = bracket(i) ?? named(i)
    if (filter) {
      parts.push({ ...filter, start, not })
      i = filter.end
      continue
    }
    const [v, end] = value(i)
    parts.push({ kind: 'word', start, end, value: v, not })
    i = end
  }
  return parts
}

/** True when a query holds anything besides plain words to rank by */
export function hasFilters(parts: readonly QueryPart[]): boolean {
  return parts.some((p) => p.kind !== 'word' || p.not)
}

/** What a note offers to the filters */
export interface Filterable {
  path: string
  name: string
  title: string
  tags: readonly string[]
  frontmatter: Readonly<Record<string, unknown>>
  text: string
}

const has = (hay: string, needle: string) => fold(hay).includes(fold(needle))

/** Whether `needle` starts a word in `hay`: "done" matches "done" and "not done", never "undone" */
function startsWord(hay: string, needle: string): boolean {
  const h = fold(hay)
  const v = fold(needle)
  for (let i = h.indexOf(v); i !== -1; i = h.indexOf(v, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(h[i - 1]!)) return true
  return false
}

/** A property's value as text to match, lists item by item */
function propertyTexts(v: unknown): string[] {
  if (v === null || v === undefined || v === '') return []
  if (Array.isArray(v)) return v.flatMap(propertyTexts)
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return [String(v)]
  const json = JSON.stringify(v) as string | undefined
  return json ? [json] : []
}

function propertyOf(fm: Readonly<Record<string, unknown>>, key: string): unknown {
  if (Object.hasOwn(fm, key)) return fm[key]
  const k = key.toLowerCase()
  for (const name of Object.keys(fm)) if (name.toLowerCase() === k) return fm[name]
  return undefined
}

/** Whether a note has this tag, or one inside it ("work" covers "work/meetings") */
export function hasTag(tags: readonly string[], tag: string, prefix = false): boolean {
  const v = fold(tag)
  return tags.some((t) => {
    const f = fold(t)
    return prefix ? f.startsWith(v) : f === v || f.startsWith(`${v}/`)
  })
}

/** Whether one filter part matches a note, ignoring `not` */
function matchesPart(p: QueryPart, note: Filterable): boolean {
  switch (p.kind) {
    case 'tag':
      return hasTag(note.tags, p.value, p.prefix)
    case 'path':
      return has(note.path.replace(/\.md$/, ''), p.value.replace(/\.md$/i, ''))
    case 'file':
      return has(note.name, p.value.replace(/\.md$/i, ''))
    case 'phrase':
      return has(note.title, p.value) || has(note.text, p.value)
    case 'word':
      // "-art" leaves out notes about art, not ones that say "start"
      return startsWord(note.title, p.value) || startsWord(note.text, p.value)
    case 'property': {
      const texts = propertyTexts(propertyOf(note.frontmatter, p.key!))
      if (!p.value) return texts.length > 0
      return texts.some((t) => startsWord(t, p.value))
    }
  }
}

/** Reading a note's whole text is the slow check, so it goes last */
const slow = (p: QueryPart) => p.kind === 'word' || p.kind === 'phrase'

/** Whether a note passes every filter in a query. Plain words are left to ranking */
export function matchesFilters(parts: readonly QueryPart[], note: Filterable): boolean {
  for (const late of [false, true]) {
    for (const p of parts) {
      if (slow(p) !== late || (p.kind === 'word' && !p.not)) continue
      // A filter still being typed ("tag:") doesn't hide everything yet
      if (!p.value && p.kind !== 'property') continue
      if (matchesPart(p, note) === p.not) return false
    }
  }
  return true
}

/** The words a query ranks by: plain words and the words of exact phrases */
export function rankingText(parts: readonly QueryPart[]): string {
  return parts
    .filter((p) => !p.not && (p.kind === 'word' || p.kind === 'phrase'))
    .map((p) => p.value)
    .join(' ')
}
