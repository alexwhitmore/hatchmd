import type { Correction } from './corrections.ts'
import type { Guard } from './guards.ts'
import { resultIn } from './results.ts'
import { clip, type Session } from './types.ts'

/**
 * The brief a Claude Code session starts with: what the last few sessions in
 * the same repo left, the commands blocked there, and what the person keeps
 * telling agents there. Built by Hatch into a small file the recall hook
 * reads on SessionStart, so a new session doesn't redo or re-ask what the
 * last one settled.
 *
 * Only the person's own repo: a line belongs to one repo's top folder, and a
 * session line to one Claude Code account too.
 */

export interface BriefLine {
  /** The repo's top folder */
  repo: string
  /** Claude Code's config folder, for session lines */
  account?: string
  kind: 'session' | 'guard' | 'rule'
  at: number
  text: string
}

const DAYS = 14
const SESSIONS = 3

/**
 * "partly done, 2 things left open" from a session's Result line. Never the
 * agent's own words: a reply can repeat text from a page or file written to
 * steer agents, and this goes into every new session in the repo.
 */
function ending(s: Session): string {
  const answers = s.turns.flatMap((t) => (t.kind === 'agent' ? [t.text] : []))
  for (let i = answers.length - 1; i >= 0; i--) {
    const r = resultIn(answers[i]!)
    if (!r) continue
    const status = r.status === 'partial' ? 'partly done' : r.status
    return `${status}${r.open.length ? `, ${r.open.length} ${r.open.length === 1 ? 'thing' : 'things'} left open (search_sessions has them)` : ''}`
  }
  return s.limit ? 'stopped at the usage limit, no Result line' : 'no Result line'
}

/** The person's first prompt, first line: their words, not a title a model wrote */
const asked = (s: Session) => {
  const first =
    s.turns
      .find((t) => t.kind === 'user')
      ?.text.split('\n')
      .find((l) => l.trim()) ?? s.title
  return clip(first.replace(/\s+/g, ' ').trim(), 80)
}

export function buildBrief(o: { sessions: Session[]; rootOf: (s: Session) => string | undefined; corrections: Correction[]; guards: Guard[]; now: number }): BriefLine[] {
  const out: BriefLine[] = []
  const from = o.now - DAYS * 86_400_000
  const perRepo = new Map<string, number>()
  const roots = new Set<string>()
  for (const s of o.sessions.toSorted((a, b) => b.updated - a.updated)) {
    if (s.parent || s.updated < from || !s.turns.some((t) => t.kind === 'user')) continue
    const repo = o.rootOf(s)
    if (!repo) continue
    roots.add(repo)
    const key = `${repo}\n${s.account ?? ''}`
    const n = perRepo.get(key) ?? 0
    if (n >= SESSIONS) continue
    perRepo.set(key, n + 1)
    const day = new Date(s.updated).toISOString().slice(0, 10)
    out.push({ repo, ...(s.account ? { account: s.account } : {}), kind: 'session', at: s.updated, text: `${day}, asked “${asked(s)}”: ${ending(s)}` })
  }
  for (const repo of roots) {
    // A guard on a folder holding the repo; one on a subfolder isn't blocked repo-wide
    const inside = (f: string) => repo === f.replace(/[\\/]+$/, '') || repo.startsWith(f.replace(/[\\/]+$/, '') + '/')
    for (const g of o.guards) if (!g.folder || inside(g.folder)) out.push({ repo, kind: 'guard', at: 0, text: `${g.command} is blocked${g.why ? ` (${clip(g.why, 100)})` : ''}` })
  }
  for (const c of o.corrections) {
    const repo = c.repo?.replace(/[\\/]\.git[\\/]?$/, '')
    if (!repo || !roots.has(repo)) continue
    out.push({ repo, kind: 'rule', at: c.last, text: `“${clip(c.rule, 140)}” (${c.strong ? 'said as a standing rule' : `said ${c.count} times`})` })
  }
  return out
}
