import type { Session } from './types.ts'

/**
 * Word search over sessions, kept in memory. Each session contributes what
 * the person would search for: their prompts, the agent's answers, file
 * names, commands and the title. Queries match whole words, and the last word
 * as a prefix, so results show while typing.
 */

const WORD = /[\p{L}\p{N}_]+/gu

export function words(text: string): string[] {
  return (text.toLowerCase().match(WORD) ?? []).filter((w) => w.length > 1 && w.length < 40)
}

/** The text a session is found by, capped so one long session can't fill memory */
export function searchText(s: Session, cap = 40_000): string {
  // What the person asked comes first, so a long, command-heavy session stays findable by its prompts
  const parts = [s.title, s.branch ?? '', s.cwd ?? '']
  for (const t of s.turns) if (t.kind === 'user') parts.push(t.text.slice(0, 1500))
  parts.push(...s.files.map((f) => f.path))
  for (const t of s.turns) if (t.kind === 'agent') parts.push(t.text.slice(0, 2000))
  parts.push(...s.commands.slice(0, 200))
  const all = parts.join('\n')
  return all.length > cap ? all.slice(0, cap) : all
}

export class SearchIndex {
  private posting = new Map<string, Set<string>>()
  private docs = new Map<string, Set<string>>()
  private sorted: string[] | null = null

  put(id: string, text: string) {
    this.remove(id)
    const set = new Set(words(text))
    this.docs.set(id, set)
    for (const w of set) {
      let p = this.posting.get(w)
      if (!p) {
        p = new Set()
        this.posting.set(w, p)
        this.sorted = null
      }
      p.add(id)
    }
  }

  remove(id: string) {
    const set = this.docs.get(id)
    if (!set) return
    for (const w of set) {
      const p = this.posting.get(w)
      p?.delete(id)
      if (p && !p.size) {
        this.posting.delete(w)
        this.sorted = null
      }
    }
    this.docs.delete(id)
  }

  /** Ids holding every word of the query, the last one as a prefix */
  find(query: string): Set<string> {
    const q = words(query)
    if (!q.length) return new Set()
    let hits: Set<string> | null = null
    q.forEach((w, i) => {
      const ids = new Set<string>()
      if (i === q.length - 1) for (const k of this.prefixed(w)) for (const id of this.posting.get(k) ?? []) ids.add(id)
      else for (const id of this.posting.get(w) ?? []) ids.add(id)
      hits = hits ? new Set([...hits].filter((id) => ids.has(id))) : ids
    })
    return hits ?? new Set()
  }

  private prefixed(prefix: string): string[] {
    this.sorted ??= [...this.posting.keys()].sort()
    const list = this.sorted
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[mid]! < prefix) lo = mid + 1
      else hi = mid
    }
    const out: string[] = []
    for (let i = lo; i < list.length && list[i]!.startsWith(prefix) && out.length < 200; i++) out.push(list[i]!)
    return out
  }
}
