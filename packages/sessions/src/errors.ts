import { hash, similar, terms } from './corrections.ts'
import { clip, type Session, type Turn } from './types.ts'
import { EDIT_TOOLS } from './usage.ts'

/**
 * Errors agents keep hitting in a repo, and what got past them. When the same
 * command fails the same way in two or more sessions, and in at least two of
 * them another command run before it got it working (with no file edited in
 * between, which would be the real fix), Hatch offers that as a rule, so the
 * next agent does it first instead of rediscovering it.
 *
 * The error line is tool output: it can hold anything a file or a page said.
 * It's only ever shown to the person as evidence, never put in the rule's
 * wording, and the person edits the rule before adding it.
 */

export interface KnownError {
  id: string
  /** The repo's top folder */
  repo: string
  /** "pnpm build", the command's first words */
  command: string
  /** The error line, from the latest time it happened */
  error: string
  /** What got past it most often: "pnpm install", run before the command worked */
  fix: string
  /** Times it happened, sessions it happened in, and how many of those found the fix */
  count: number
  sessions: number
  fixed: number
  last: number
  rule: string
}

type Step = Extract<Turn, { kind: 'step' }>

/** Commands that only look around: never the fix */
const LOOK = /^(?:cat|ls|head|tail|less|grep|rg|find|fd|wc|pwd|echo|which|sed -n|git (?:status|diff|log|show|branch))\b/
/** The person said no, or a hook stopped it: not an error in the command */
const REFUSED = /doesn['’]t want to proceed|tool use was rejected|blocked by (?:a )?hook|hook (?:error|blocked)|permission (?:denied|to use)|denied permission|was interrupted/i
/** Programs whose first argument says what runs */
const INTERPRETERS = new Set(['python', 'python3', 'node', 'tsx', 'bash', 'sh', 'zsh', 'ruby', 'deno', 'bun'])
/** Wrappers before the real command */
const WRAPPERS = /^(?:npx|pnpm exec|pnpm dlx|time|sudo|env|nice|timeout \d+\w*)\s+/

/**
 * A command's first words: "pnpm build" for "cd web && pnpm --filter web
 * build 2>&1 | tail". Empty when it can't tell, like two commands chained,
 * where either could have failed, or a shell running a quoted script.
 */
export function commandHead(command: string): string {
  // Quoted text is one opaque word, so its spaces and operators don't count
  const plain = command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""')
  const parts = plain
    .split(/&&|\|\||;|\n/)
    .map((p) =>
      p
        .trim()
        .replace(/^\(+|\)+$/g, '')
        .trim(),
    )
    .filter((p) => p && !/^cd\s/.test(p))
  if (parts.length !== 1) return ''
  let c = parts[0]!
    .split('|')[0]!
    .replace(/\s\d*[<>]+&?\S*/g, ' ')
    .trim()
  for (let before = ''; before !== c;) {
    before = c
    c = c.replace(/^\w+=\S*\s+/, '').replace(WRAPPERS, '')
  }
  const words = c.split(/\s+/).filter(Boolean)
  const first = words.shift()?.replace(/^\.\//, '')
  if (!first || first === '""') return ''
  const out = [first]
  if (INTERPRETERS.has(first)) {
    // `python3 scripts/seed.py`: the script is what runs. `bash -c "…"` can't be told apart
    const script = words.find((w) => !w.startsWith('-'))
    if (!script || script === '""') return ''
    return `${first} ${script.replace(/^\.\//, '')}`
  }
  for (let i = 0; i < words.length && out.length < 3; i++) {
    const w = words[i]!
    // pnpm's folder options take a value, then the script name follows
    if (/^(?:--filter|-F|-C|--dir|--prefix|--cwd)$/.test(w)) {
      i++
      continue
    }
    if (w.startsWith('-') || w.includes('/') || w.includes('=') || w === '""' || /^\d/.test(w)) break
    out.push(w)
  }
  return out.join(' ')
}

/** The error's words without what changes from run to run: paths, numbers, quoted names */
const errorTerms = (line: string) =>
  terms(
    line
      .replace(/"[^"]*"|'[^']*'|`[^`]*`|‘[^’]*’|“[^”]*”/g, ' ')
      .replace(/(?:[A-Za-z]:)?[\\/][^\s:'"]+/g, ' ')
      .replace(/\b\d+(?:\.\d+)*\b/g, ' ')
      .replace(/0x[0-9a-f]+/gi, ' '),
  )

interface Hit {
  repo: string
  command: string
  error: string
  terms: Set<string>
  session: string
  at: number
  fix?: string
}

/** A fix as an agent should run it: no `cd` into one checkout, one line, short */
function asFix(command: string): string | undefined {
  const c = command.replace(/^\s*cd\s+\S+\s*&&\s*/, '').trim()
  if (!c || c.includes('\n') || c.length > 120) return undefined
  return c.replace(/\s+/g, ' ')
}

function hits(s: Session, repo: string): Hit[] {
  const steps = s.turns.filter((t): t is Step => t.kind === 'step' && (!!t.command || (!!t.file && EDIT_TOOLS.test(t.tool))))
  // Worked out once per step: long sessions have thousands
  const heads = steps.map((t) => (t.command ? commandHead(t.command) : ''))
  const out: Hit[] = []
  for (let i = 0; i < steps.length; i++) {
    const f = steps[i]!
    const command = heads[i]!
    if (f.status !== 'error' || !f.error || !command || REFUSED.test(f.error)) continue
    let fix: string | undefined
    let edited = false
    let between: string | undefined
    for (let j = i + 1; j < steps.length; j++) {
      const n = steps[j]!
      if (!n.command) {
        if (n.status === 'ok') edited = true
        continue
      }
      if (heads[j] !== command) {
        if (n.status === 'ok' && !LOOK.test(n.command.trim()) && heads[j]) between = n.command
        continue
      }
      if (n.status !== 'ok') break
      // A file changed in between is the real fix, and Hatch can't put that in a rule
      if (edited) break
      if (between) fix = asFix(between)
      // The same command run another way: only a plain one, since a pipe's status is its last command's
      else if (n.command.trim() !== f.command!.trim() && !n.command.includes('|')) fix = asFix(n.command)
      break
    }
    out.push({ repo, command, error: f.error, terms: errorTerms(f.error), session: s.id, at: f.at, ...(fix ? { fix } : {}) })
  }
  return out
}

/** The words a group of errors shares most, sorted: the same whatever order the sessions came in */
function common(sets: Set<string>[]): string {
  const n = new Map<string, number>()
  for (const s of sets) for (const t of s) n.set(t, (n.get(t) ?? 0) + 1)
  return [...n]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([t]) => t)
    .toSorted()
    .join(' ')
}

export function knownErrors(sessions: Session[], rootOf: (s: Session) => string | undefined, since: number, minSessions = 2): KnownError[] {
  const all: Hit[] = []
  for (const s of sessions) {
    if (s.updated < since) continue
    const repo = rootOf(s)
    if (repo) all.push(...hits(s, repo))
  }
  // Oldest first, so grouping doesn't depend on the order sessions were read
  all.sort((a, b) => a.at - b.at || a.session.localeCompare(b.session))
  const groups = new Map<string, Hit[][]>()
  for (const h of all) {
    // An error with no words left (only numbers or paths) can't be matched to another
    if (!h.terms.size) continue
    const key = `${h.repo}\n${h.command}`
    const list = groups.get(key) ?? []
    groups.set(key, list)
    const g = list.find((x) => similar(x[0]!.terms, h.terms) >= 0.5)
    if (g) g.push(h)
    else list.push([h])
  }
  const out: KnownError[] = []
  for (const list of groups.values()) {
    for (const g of list) {
      const sessionsHit = new Set(g.map((h) => h.session))
      const fixes = new Map<string, Set<string>>()
      for (const h of g) if (h.fix) fixes.set(h.fix, (fixes.get(h.fix) ?? new Set()).add(h.session))
      const best = [...fixes].toSorted((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))[0]
      // The same fix has to have worked in two sessions, not once
      if (sessionsHit.size < minSessions || !best || best[1].size < minSessions) continue
      const latest = g.at(-1)!
      const fix = best[0]
      out.push({
        id: 'e' + hash(`${latest.repo}\u0000${latest.command}\u0000${common(g.map((h) => h.terms))}`),
        repo: latest.repo,
        command: latest.command,
        error: clip(latest.error.replace(/\s+/g, ' ').trim(), 160),
        fix,
        count: g.length,
        sessions: sessionsHit.size,
        fixed: best[1].size,
        last: latest.at,
        rule:
          commandHead(fix) === latest.command
            ? `When \`${latest.command}\` fails, run it as \`${fix}\`, which worked before.`
            : `When \`${latest.command}\` fails, run \`${fix}\` first, which fixed it before.`,
      })
    }
  }
  return out.toSorted((a, b) => b.sessions - a.sessions || b.last - a.last).slice(0, 10)
}
