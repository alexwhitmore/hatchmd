import { hasFilters, hasTag, matchesFilters, parseQuery, rankingText, type QueryPart, type SearchIndex, snippet, tokenize } from '@hatch/search'
import type { NoteMeta } from './noteIndex.ts'
import type { SearchHit } from './vaultTypes.ts'

type Notes = ReadonlyMap<string, NoteMeta>

/** Each vault's property names, lowercased, built at the first filter after a change */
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

/** Notes changed: read the names again at the next filter */
export function forgetPropertyNames(notes: Notes): void {
  names.delete(notes)
}

/**
 * The parts of a search query (see @hatch/search `parseQuery`): `tag:work`, `#work`,
 * `path:Projects`, `file:plan`, `status:done` for a property some note has, `"exact words"`,
 * and `-` in front to leave notes out. `typing`: the query is in a search box as it's typed,
 * so a tag at its end that no note has whole matches as a prefix ("#wo" finds "work").
 */
export function parseVaultQuery(notes: Notes, query: string, typing = false): QueryPart[] {
  const parts = parseQuery(query, (key) => propertyNames(notes).has(key.toLowerCase()))
  const end = parts.at(-1)
  if (typing && end?.kind === 'tag' && end.value && !end.not && end.end === query.length) {
    let whole = false
    for (const n of notes.values()) if ((whole = hasTag(n.tags, end.value))) break
    if (!whole) end.prefix = true
  }
  return parts
}

const hit = (n: NoteMeta): SearchHit => ({ path: n.path, title: n.title, score: 0, snippet: '' })

/** Ranked search, narrowed by any filters in the query. An empty query gives the newest notes */
export function searchNotes(notes: Notes, index: SearchIndex, query: string, limit: number, typing = false): SearchHit[] {
  const parts = query.trim() ? parseVaultQuery(notes, query, typing) : []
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
