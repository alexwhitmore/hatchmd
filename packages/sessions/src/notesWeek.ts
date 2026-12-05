import { hash, similar, terms } from './corrections.ts'
import { resultIn } from './results.ts'
import type { Session } from './types.ts'

/**
 * Whether kept notes earn their place, from the last 7 days: the recall hook
 * logs which notes it handed to which session (hashes, not words), and the
 * sessions show whether the agent used them, how the work ended, and whether
 * the person still had to say what a note already said.
 */
export interface NotesWeek {
  /** Sessions kept notes went to */
  sessions: number
  /** Of those, sessions whose agent replies used a note */
  used: number
  /** Of those that ended with a Result line, how many were done and how many blocked */
  done: number
  blocked: number
  /** Times the person told an agent something a note kept for that repo already said */
  repeats: number
}

export interface WeekInput {
  /** The hook's notes log: one JSON line per hand-over */
  log: string
  sessions: Session[]
  /** Kept notes as delivered: words, repo key and when kept */
  kept: { text: string; repo: string; at: number }[]
  /** A session's repo key, as notes are keyed */
  repoOf: (s: Session) => string | undefined
  now: number
}

const WEEK = 7 * 86_400_000

export function notesWeek(o: WeekInput): NotesWeek {
  const from = o.now - WEEK
  const byHash = new Map(o.kept.map((n) => [hash(n.text), n.text]))
  const handed = new Map<string, { at: number; notes: string[] }[]>()
  for (const line of o.log.split('\n')) {
    try {
      const r = JSON.parse(line) as { at?: unknown; session?: unknown; notes?: unknown }
      if (typeof r.at !== 'number' || r.at < from || typeof r.session !== 'string' || !r.session || !Array.isArray(r.notes)) continue
      const notes = r.notes.filter((x): x is string => typeof x === 'string')
      handed.set(r.session, [...(handed.get(r.session) ?? []), { at: r.at, notes }])
    } catch {}
  }
  const byNative = new Map(o.sessions.map((s) => [s.nativeId, s]))
  const out: NotesWeek = { sessions: handed.size, used: 0, done: 0, blocked: 0, repeats: 0 }
  for (const [id, list] of handed) {
    const s = byNative.get(id)
    if (!s) continue
    // Used: most of a note's words in the replies that followed it, until the person's next prompt (a start note: the whole session)
    const said = new Set<string>()
    const first = Math.min(...list.map((e) => e.at))
    for (const t of s.turns) if (t.kind === 'agent' && t.at >= first) for (const w of terms(t.text)) said.add(w)
    const used = list.some((e) =>
      e.notes.some((h) => {
        const text = byHash.get(h)
        if (!text) return false
        const want = terms(text)
        return want.size > 0 && [...want].filter((w) => said.has(w)).length / want.size >= 0.5
      }),
    )
    if (used) out.used++
    const end = s.turns.findLast((t) => t.kind === 'agent' && !!resultIn(t.text))
    const status = end?.kind === 'agent' ? resultIn(end.text)?.status : undefined
    if (status === 'done') out.done++
    else if (status === 'blocked') out.blocked++
  }
  // Repeats: a sentence in the person's prompt that says what a note kept before it already said
  const keptTerms = o.kept.map((n) => ({ ...n, t: terms(n.text) }))
  for (const s of o.sessions) {
    if (s.parent || s.updated < from) continue
    const repo = o.repoOf(s)
    const mine = repo ? keptTerms.filter((n) => n.repo === repo) : []
    if (!mine.length) continue
    for (const turn of s.turns) {
      if (turn.kind !== 'user' || turn.at < from) continue
      const sentences = turn.text
        .split(/[.!?\n]+/)
        .map(terms)
        .filter((t) => t.size >= 3)
      if (sentences.some((t) => mine.some((n) => n.at < turn.at && similar(t, n.t) >= 0.5))) out.repeats++
    }
  }
  return out
}
