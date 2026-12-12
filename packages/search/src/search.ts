import { fold, stem, STOPWORDS, tokenGroups, tokenize } from './tokens.ts'

/** One thing to find: a note, a page of a site */
export interface SearchDoc {
  id: string
  title: string
  body: string
  tags?: string[]
  /** Folder path or URL. Its words count a little */
  path?: string
}

export interface SearchHit {
  id: string
  score: number
  /** The indexed words that matched, for highlighting and snippets */
  words: string[]
}

export interface SearchOptions {
  limit?: number
  /** Keep only the notes this passes, before the limit is applied (filters like `path:Projects`) */
  only?: (id: string) => boolean
}

interface Entry {
  id: string
  title: string
  titleWords: Set<string>
  pathWords: Set<string>
  tagWords: Set<string>
  /** Body words with how often each appears */
  body: Map<string, number>
  length: number
}

/** Prefix lookups look in a bucket of words that share their first two letters */
const bucketOf = (w: string) => w.slice(0, 2)
/** A word that matches as a prefix stands for at most this many indexed words */
const MAX_EXPAND = 64
/** A search box query of up to this many words needs all of them */
const STRICT_WORDS = 2

/**
 * An inverted index over notes, kept in memory and updated one note at a
 * time. Ranking favours titles, then tags, then how often and how rarely a
 * word appears in the body. Words match as prefixes too, so results follow
 * typing, other forms of a word match through its stem ("deploying" finds
 * "deploy"), and a title matches letters in order ("cbn" finds "Cabin") when
 * little else does.
 *
 * Notes get a number when indexed. A replaced or deleted note leaves its old
 * number behind in the word lists, and those are swept once there are many.
 */
export class SearchIndex {
  private entries: (Entry | null)[] = []
  private numbers = new Map<string, number>()
  /** word to the notes whose body has it */
  private bodyIndex = new Map<string, number[]>()
  /** word to the notes whose title, path or tags have it */
  private metaIndex = new Map<string, number[]>()
  private buckets = new Map<string, Set<string>>()
  private totalLength = 0
  private dead = 0
  /** Notes added since the last search. Indexing waits for a search, so opening a vault and saving stay fast */
  private pending = new Map<string, SearchDoc>()

  get size(): number {
    this.flush()
    return this.numbers.size
  }

  has(id: string): boolean {
    return this.pending.has(id) || this.numbers.has(id)
  }

  /** Add a note, or replace it if it's already in. It's indexed when the next search runs */
  set(doc: SearchDoc): void {
    this.pending.set(doc.id, doc)
  }

  delete(id: string): void {
    this.pending.delete(id)
    this.remove(id)
  }

  clear(): void {
    this.pending.clear()
    this.entries = []
    this.numbers.clear()
    this.bodyIndex.clear()
    this.metaIndex.clear()
    this.buckets.clear()
    this.totalLength = 0
    this.dead = 0
  }

  /**
   * Index up to `count` waiting notes, for spreading the work over idle time.
   * True when nothing is left.
   */
  warm(count = 500): boolean {
    for (const [id, doc] of this.pending) {
      if (count-- <= 0) return false
      this.pending.delete(id)
      this.add(doc)
    }
    return true
  }

  /** Index what was added since the last search */
  flush(): void {
    if (this.pending.size) {
      for (const doc of this.pending.values()) this.add(doc)
      this.pending.clear()
    }
    if (this.dead > 1000 && this.dead > this.numbers.size / 4) this.compact()
  }

  private add(doc: SearchDoc): void {
    this.remove(doc.id)
    const words = tokenize(doc.body, true)
    const body = new Map<string, number>()
    for (const w of words) body.set(w, (body.get(w) ?? 0) + 1)
    const e: Entry = {
      id: doc.id,
      title: fold(doc.title).trim(),
      titleWords: new Set(tokenize(doc.title, true)),
      pathWords: new Set(tokenize(doc.path ?? '', true)),
      tagWords: new Set((doc.tags ?? []).flatMap((t) => tokenize(t, true))),
      body,
      length: words.length,
    }
    const n = this.entries.length
    this.entries.push(e)
    this.numbers.set(doc.id, n)
    this.totalLength += e.length
    this.link(e, n)
  }

  private link(e: Entry, n: number) {
    for (const w of e.body.keys()) this.post(this.bodyIndex, w, n)
    const meta = new Set(e.titleWords)
    for (const w of e.pathWords) meta.add(w)
    for (const w of e.tagWords) meta.add(w)
    for (const w of meta) this.post(this.metaIndex, w, n)
  }

  private post(index: Map<string, number[]>, w: string, n: number) {
    const list = index.get(w)
    if (list) {
      list.push(n)
      return
    }
    index.set(w, [n])
    const key = bucketOf(w)
    const b = this.buckets.get(key)
    if (b) b.add(w)
    else this.buckets.set(key, new Set([w]))
  }

  private remove(id: string): void {
    const n = this.numbers.get(id)
    if (n === undefined) return
    this.totalLength -= this.entries[n]!.length
    this.entries[n] = null
    this.numbers.delete(id)
    this.dead++
  }

  /** Renumber the notes and rebuild the word lists without the old numbers */
  private compact() {
    const live = this.entries.filter((e): e is Entry => e !== null)
    this.entries = live
    this.numbers.clear()
    this.bodyIndex.clear()
    this.metaIndex.clear()
    this.buckets.clear()
    this.dead = 0
    live.forEach((e, n) => {
      this.numbers.set(e.id, n)
      this.link(e, n)
    })
  }

  /** Indexed words that start with `w`, longer than it */
  private expand(w: string): string[] {
    if (w.length < 2) return []
    const out: string[] = []
    for (const x of this.buckets.get(bucketOf(w)) ?? []) {
      if (x !== w && x.startsWith(w)) {
        out.push(x)
        if (out.length >= MAX_EXPAND) break
      }
    }
    return out
  }

  /**
   * Notes for a query, best first. Short queries (one or two words, typed in
   * a search box) need every word to match. Longer ones (a question from an
   * agent) drop filler words and rank by how many words match.
   */
  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    this.flush()
    const groups = tokenGroups(query)
    if (!groups.length) return []
    const meaningful = groups.filter((g) => g.length > 1 || !STOPWORDS.has(g[0]!))
    const kept = meaningful.length ? meaningful : groups
    const terms = [...new Set(kept.flat())]
    // A Chinese or Japanese word is several character pairs, but counts as one word here
    const strict = kept.length <= STRICT_WORDS
    const live = this.numbers.size || 1
    const avg = this.totalLength / live || 1
    const idfMax = Math.log(1 + (live + 0.5) / 1.5)
    /** How much a body match of this word counts, from 0.5 (in every note) to 1 (in one) */
    const rarity = (w: string) => {
      const df = Math.min(live, this.bodyIndex.get(w)?.length ?? 0)
      return 0.5 + (0.5 * Math.log(1 + (live - df + 0.5) / (df + 0.5))) / idfMax
    }
    const scores = new Float64Array(this.entries.length)
    const matched = new Uint8Array(this.entries.length)
    const touched: number[] = []
    const expanded: string[][] = []

    for (const [ti, t] of terms.entries()) {
      const longer = this.expand(t)
      // Other forms of the word ("deploying" finds "deploy" and "deployed"), counted like a prefix match.
      // Only the stem with a known ending: "evening" stems to "even", which must not find "event"
      const base = stem(t)
      if (base !== t && base.length >= 3) {
        for (const w of [base, ...this.expand(base)]) if (w !== t && !longer.includes(w) && isForm(base, w) && (w !== base || this.bodyIndex.has(w) || this.metaIndex.has(w))) longer.push(w)
      }
      const forms = this.bodyIndex.has(t) || this.metaIndex.has(t) ? [t, ...longer] : longer
      expanded.push(forms)
      // Each note once per word. In a short query, only notes every earlier word matched
      const seen = new Uint8Array(this.entries.length)
      const candidates: number[] = []
      const consider = (n: number) => {
        if (seen[n] || !this.entries[n] || (strict && matched[n]! < ti)) return
        seen[n] = 1
        candidates.push(n)
      }
      for (const w of forms) {
        for (const n of this.bodyIndex.get(w) ?? []) consider(n)
        for (const n of this.metaIndex.get(w) ?? []) consider(n)
      }
      // Little found: letters in order in a title, for a word typed in a search box ("cbn" for "Cabin")
      const abbreviation = strict && t.length >= 2 && candidates.length < 50
      if (abbreviation)
        this.entries.forEach((e, n) => {
          if (e && inOrder(e.title, t)) consider(n)
        })
      const weights = forms.map((w) => rarity(w) * (w === t ? 1 : 0.5))

      for (const n of candidates) {
        const e = this.entries[n]!
        let s = 0
        if (e.title === t) s += 100
        else if (e.title.startsWith(t)) s += 60
        else if (e.titleWords.has(t)) s += 40
        else if (longer.some((w) => e.titleWords.has(w))) s += 30
        else if (abbreviation && inOrder(e.title, t)) s += 15
        let path = false
        let tag = false
        // Body: how often, weighed by how rare the word is and how long the note is. A prefix match counts half
        let body = 0
        for (let i = 0; i < forms.length; i++) {
          const w = forms[i]!
          path ||= e.pathWords.has(w)
          tag ||= e.tagWords.has(w)
          const f = e.body.get(w)
          if (f) body = Math.max(body, (8 + Math.min(10, f)) * weights[i]!)
        }
        if (path) s += 10
        if (tag) s += 20
        s += body * (2.2 / (1 + 1.2 * (0.25 + (0.75 * e.length) / avg)))
        if (s <= 0) continue
        if (!matched[n]) touched.push(n)
        scores[n] = scores[n]! + s
        matched[n] = matched[n]! + 1
      }
    }

    const ranked: { n: number; score: number }[] = []
    for (const n of touched) {
      if (strict && matched[n]! < terms.length) continue
      if (opts.only && !opts.only(this.entries[n]!.id)) continue
      ranked.push({ n, score: (scores[n]! * matched[n]!) / terms.length })
    }
    ranked.sort((a, b) => b.score - a.score || this.entries[a.n]!.title.localeCompare(this.entries[b.n]!.title))
    return ranked.slice(0, opts.limit ?? 20).map((r) => {
      const e = this.entries[r.n]!
      const words = expanded.flatMap((forms) => forms.filter((w) => e.body.has(w) || e.titleWords.has(w)))
      return { id: e.id, score: r.score, words }
    })
  }
}

/** Endings that make another form of a word from its stem */
const ENDING = /^(?:|e|s|es|d|ed|ing|ings|er|ers|or|ors|ment|ments|ion|ions|ation|ations|y|ies|ied)$/

/** `w` is `base` with an ending ("deploy" and "deployment"), its last letter doubled or not ("run", "running") */
function isForm(base: string, w: string): boolean {
  if (!w.startsWith(base)) return false
  const rest = w.slice(base.length)
  return ENDING.test(rest) || (rest[0] === base.at(-1) && ENDING.test(rest.slice(1)) && rest.length > 1)
}

/** Every letter of `needle` appears in `hay`, in order */
function inOrder(hay: string, needle: string): boolean {
  let i = 0
  for (const c of hay) if (c === needle[i] && ++i === needle.length) return true
  return false
}
