import { terms } from './corrections.ts'
import type { Session, Tool } from './types.ts'

/**
 * Rules that never come up. Every line of a personal CLAUDE.md or AGENTS.md
 * rides along on every call. A rule about something no session in 30 days
 * touched ("when you deploy to Fly…") costs tokens each time and helps none:
 * it fits better as a skill, which an agent loads only when the task fits.
 *
 * Plain word matching: a rule comes up in a session when most of its words
 * appear in what the person asked, what the agent said, the commands it ran
 * and the files it touched. Rules with fewer than 3 such words are too
 * general to judge, and are left out.
 */

export interface QuietRule {
  /** The instructions files it's in: the same rule is often copied to each agent's */
  files: string[]
  /** Set for a repo's own file: only that repo's sessions count */
  repo?: string
  line: string
  /** About how many tokens it adds to each call */
  tokens: number
}

/** Fewer sessions than this in a file's scope, and nothing is said: too little to go on */
export const QUIET_MIN_SESSIONS = 10
/** Characters read from one turn: enough to see what it was about */
const PER_TURN = 4000

/** Every word a session used */
function bag(s: Session): Set<string> {
  const out = new Set<string>()
  const add = (text: string) => {
    for (const t of terms(text.slice(0, PER_TURN))) out.add(t)
  }
  for (const t of s.turns) {
    if (t.kind === 'user' || t.kind === 'agent') add(t.text)
    else if (t.kind === 'step') add([t.title, t.command ?? '', t.file ?? ''].join(' '))
  }
  for (const f of s.files) add(f.path.replace(/[/\\._-]+/g, ' '))
  return out
}

/** Whether a session touched what a rule is about: most of its words, and at least 2 */
export function comesUp(rule: Set<string>, words: Set<string>): boolean {
  let hit = 0
  for (const t of rule) if (words.has(t)) hit++
  return hit >= Math.max(2, Math.ceil(rule.size * 0.6))
}

/**
 * The rules in these files that no session in scope touched, biggest first.
 * `repoOf` gives a session's repo (its top folder), to match a repo's own file.
 */
export function quietRules(files: { file: string; repo?: string; lines: string[]; tool?: Tool }[], sessions: Session[], repoOf: (s: Session) => string | undefined, max = 12): QuietRule[] {
  const bags = new Map<string, Set<string>>()
  const words = (s: Session) => {
    let b = bags.get(s.id)
    if (!b) bags.set(s.id, (b = bag(s)))
    return b
  }
  const out = new Map<string, QuietRule>()
  for (const f of files) {
    // A personal file goes only to its own tool; a repo's file, only to that repo
    const scope = sessions.filter((s) => (!f.tool || s.tool === f.tool) && (!f.repo || repoOf(s) === f.repo))
    if (scope.length < QUIET_MIN_SESSIONS) continue
    for (const line of f.lines) {
      // Imports and links aren't rules
      if (line.startsWith('@') || /^\[[^\]]*\]\([^)]*\)$/.test(line)) continue
      const rule = terms(line)
      if (rule.size < 3) continue
      if (scope.some((x) => comesUp(rule, words(x)))) continue
      const key = `${f.repo ?? ''}\u0000${line}`
      const had = out.get(key)
      if (had) {
        if (!had.files.includes(f.file)) had.files.push(f.file)
      } else out.set(key, { files: [f.file], ...(f.repo ? { repo: f.repo } : {}), line, tokens: Math.max(1, Math.round(line.length / 4)) })
    }
  }
  return [...out.values()].toSorted((a, b) => b.tokens - a.tokens).slice(0, max)
}
