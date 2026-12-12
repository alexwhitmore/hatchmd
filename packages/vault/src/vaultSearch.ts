import { hasFilters, hasTag, matchesFilters, parseQuery, rankingText, type QueryPart, type SearchIndex, snippet, tokenize } from '@hatch/search'
import type { NoteMeta } from './noteIndex.ts'
import type { SearchHit } from './vaultTypes.ts'

type Notes = ReadonlyMap<string, NoteMeta>

/** Each vault's property names, lowercased, built at the first filter and grown as notes change */
const names = new WeakMap<Notes, Set<string>>()

function propertyNames(notes: Notes): Set<string> {
  let set = names.get(notes)
  if (!set) {
    set = new Set()
    for (const n of notes.values()) for (const k of Object.keys(n.frontmatter)) set.add(k.toLowerCase())
    names.set(notes, set)
  }
  return set
}

/** A note was added or changed. Names of deleted properties stay: they only match nothing */
export function notePropertiesChanged(notes: Notes, meta: NoteMeta): void {
  const set = names.get(notes)
  if (set) for (const k of Object.keys(meta.frontmatter)) set.add(k.toLowerCase())
}

/** The box and the search ask for the same query on each keystroke: read it once */
let last: { notes: Notes; query: string; parts: QueryPart[] } | null = null

/**
 * The parts of a search query (see @hatch/search `parseQuery`): `tag:work`, `#work`,
 * `path:Projects`, `file:plan`, `status:done` for a property some note has, `"exact words"`,
 * and `-` in front to leave notes out.
 */
export function parseVaultQuery(notes: Notes, query: string): QueryPart[] {
  if (last?.notes === notes && last.query === query) return last.parts
  const parts = parseQuery(query, (key) => propertyNames(notes).has(key.toLowerCase()))
  // A tag no note has whole is still being typed: match it as a prefix ("#wo" finds "work")
  for (const p of parts) {
    if (p.kind !== 'tag' || !p.value) continue
    let whole = false
    for (const n of notes.values()) if ((whole = hasTag(n.tags, p.value))) break
    if (!whole) p.prefix = true
  }
  last = { notes, query, parts }
  return parts
}

const hit = (n: NoteMeta): SearchHit => ({ path: n.path, title: n.title, score: 0, snippet: '' })

/** Ranked search, narrowed by any filters in the query. An empty query gives the newest notes */
export function searchNotes(notes: Notes, index: SearchIndex, query: string, limit: number): SearchHit[] {
  const parts = query.trim() ? parseVaultQuery(notes, query) : []
  const filtered = hasFilters(parts)
  const words = filtered ? rankingText(parts) : query
  if (filtered ? !tokenize(words).length : !query.trim()) {
    // No words to rank by: the newest notes that pass the filters
    const pass = filtered ? [...notes.values()].filter((n) => matchesFilters(parts, n)) : [...notes.values()]
    return pass
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit)
      .map(hit)
  }
  const only = filtered ? (id: string) => matchesFilters(parts, notes.get(id)!) : undefined
  return index.search(words, { limit, ...(only ? { only } : {}) }).map((h) => {
    const n = notes.get(h.id)!
    return { path: n.path, title: n.title, score: h.score, snippet: snippet(n.text, h.words) }
  })
}
