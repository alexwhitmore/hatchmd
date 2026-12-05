import { clip, TOOL_NAMES, type Session, type Tool } from './types.ts'

/**
 * Things the person keeps telling agents. A correction is a prompt that
 * redirects an agent mid-session ("no, only run the affected tests"). Alone it
 * is noise. Said three times across two sessions, it is a rule the agents
 * should have been given, so Hatch proposes it.
 *
 * Plain word matching, no model: it runs on every open, costs nothing, and
 * shows its evidence, so a weak match is easy to dismiss.
 */

export interface Evidence {
  session: string
  tool: Tool
  at: number
  text: string
}

/** What the person's own Claude Code made of a suggestion, when they turned the check on */
export interface CorrectionCheck {
  /** A lasting rule, or a reaction to one task */
  keep: boolean
  /** The rule, worded so an agent can follow it without the conversation */
  rule?: string
  why: string
}

export interface Correction {
  /** Stable while the wording of its rule stays the same */
  id: string
  /** The rule, worded from what was said */
  rule: string
  count: number
  sessions: number
  tools: Tool[]
  /** The repo all of it happened in, or undefined when it spans repos */
  repo?: string
  evidence: Evidence[]
  last: number
  check?: CorrectionCheck
  /** Said fewer times than a pattern needs, but as a standing rule ("never…", "from now on…") */
  strong?: true
  /** A line already in an instructions file that says the same: agents have it and still need telling */
  existing?: { file: string; line: string }
}

/** A rule the person added from a correction, followed to see if it worked */
export interface TrackedRule {
  id: string
  rule: string
  /** When it was added */
  at: number
  /** The repo it applies in, or everywhere */
  repo?: string
  /** Hatch's wording, when the person or Claude Code changed it */
  from?: string
}

/** How an added rule is doing: is the person still saying it? */
export interface FollowUp extends TrackedRule {
  /** Times something like it was said since it was added */
  said: number
  /** Sessions since it was added, in its repo when it has one */
  sessions: number
  /** The last time it was said */
  last?: number
}

const CUES = [
  /^(?:no+|nope|nah|wrong|stop|wait|hold on|actually|instead|undo|revert|again)\b/i,
  /^(?:please\s+)?(?:don'?t|do not|never|always|only|make sure|remember to|you should(?:n'?t)?|you need to|you must|you forgot|you didn'?t|you keep|why (?:did|are|do) you|not like that|that'?s (?:not|wrong))\b/i,
  /\b(?:i (?:said|told you|asked you|meant)|like i said|as i said|every time|stop doing|you keep|again[.!]?$|don'?t ever)\b/i,
]

const STOP = new Set(
  'a an the and or but if then so to of in on at by for with from into onto about as is are was were be been being it its this that these those there here i me my we our you your he she they them their what which who whom when where why how not no nope nah dont do does did doing done please just again actually instead stop wait hold okay ok yes yeah sure can could would should will shall may might must need want like make sure remember always never only also still even ever all any some each every more most much many other same than too very really thing things way one get got go going use using used said told tell asked ask meant mean already now keep keeps time times let lets im youre thats its'.split(
    ' ',
  ),
)

/** A correction worded as a standing rule: one is enough */
const STRONG = /\b(?:never(?! mind)|always|from now on|going forward|every time|each time|don'?t ever|do not ever|in (?:the )?future)\b/i

/** Words that carry the meaning, lightly stemmed */
export function terms(text: string): Set<string> {
  const out = new Set<string>()
  for (let w of text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9.]+/)) {
    w = w.replace(/^\.+|\.+$/g, '')
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue
    if (w.length > 5) w = w.replace(/(?:ing|ed|es)$/, '')
    if (w.length > 4) w = w.replace(/s$/, '')
    out.add(w)
  }
  return out
}

export function similar(a: Set<string>, b: Set<string>): number {
  let both = 0
  for (const t of a) if (b.has(t)) both++
  if (both < 2) return 0
  return both / (a.size + b.size - both)
}

/** The sentence in a prompt that does the correcting, or null when it doesn't correct */
export function correctionIn(prompt: string): string | null {
  const text = prompt.trim()
  // Slash commands and shell commands (`!git status`) aren't said to the agent
  if (!text || text.startsWith('/') || text.startsWith('!') || text.length > 1500) return null
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
  for (const s of sentences.slice(0, 4)) {
    if (CUES.some((re) => re.test(s)) && terms(s).size >= 2) return clip(s, 240)
  }
  return null
}

/** "no, only run the affected tests!" as "Only run the affected tests." */
export function asRule(said: string): string {
  let r = said
    .replace(/^(?:(?:no+|nope|nah|wait|stop|hold on|actually|again|please|ok(?:ay)?|so)\b[\s,.!:;-]*)+/i, '')
    .replace(/^(?:like |as )?i (?:said|told you|asked you|meant)\b[\s,:;-]*/i, '')
    .replace(/[\s,]*(?:again|please)[.!?]*$/i, '')
    .replace(/[!?]+$/, '')
    .trim()
  if (!r) r = said.trim()
  r = r.charAt(0).toUpperCase() + r.slice(1)
  return /[.]$/.test(r) ? r : r + '.'
}

export function hash(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

export interface CorrectionOptions {
  /** Only prompts at or after this time */
  since: number
  /** Each session's repo (git's common directory), when it has one */
  repoOf?: (session: Session) => string | undefined
  /** Times it must be said, in how many sessions at least */
  minCount?: number
  minSessions?: number
}

type Said = Evidence & { terms: Set<string>; repo?: string }

/** Every correction the person made since a time */
function corrections(sessions: Session[], since: number, repoOf?: (s: Session) => string | undefined): Said[] {
  const items: Said[] = []
  for (const s of sessions) {
    const repo = repoOf?.(s)
    let seenAgent = false
    for (const t of s.turns) {
      if (t.kind === 'agent' || t.kind === 'step') seenAgent = true
      // The first prompt sets the task; a correction answers something the agent did
      if (t.kind !== 'user' || !seenAgent || t.at < since) continue
      const said = correctionIn(t.text)
      if (!said) continue
      items.push({ session: s.id, tool: s.tool, at: t.at, text: said, terms: terms(said), repo })
    }
  }
  return items
}

/** Lines of an instructions file that could be rules: bullets and plain sentences, not headings or code */
export function ruleLines(text: string): string[] {
  const out: string[] = []
  let fence = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```')) fence = !fence
    if (fence || !line || line.startsWith('#') || line.startsWith('<!--') || line.startsWith('|')) continue
    const t = line.replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim()
    if (terms(t).size >= 2 && t.length <= 400) out.push(t)
  }
  return out
}

/** What a rule says not to use: "Use pnpm, not npm" gives npm */
function negated(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/\b(?:not|never|don['’]?t|do not|avoid|no|instead of|stop)\s+(?:(?:use|run|using|running|call|calling)\s+)?`?([\w.+-]+)/gi))
    out.add(m[1]!.toLowerCase().replace(/[.]+$/, ''))
  return out
}

/** The line in these files most like the rule, when one says much the same (and doesn't say the opposite) */
export function alreadySaid(rule: string, files: { file: string; lines: string[] }[]): { file: string; line: string } | undefined {
  const t = terms(rule)
  const no = negated(rule)
  let best: { file: string; line: string } | undefined
  let score = 0
  for (const f of files) {
    for (const line of f.lines) {
      const other = negated(line)
      // "Use pnpm, not npm" against "Use npm, never pnpm": the same words, the opposite rule
      if (no.size && other.size && ![...no].some((w) => other.has(w))) continue
      const s = similar(t, terms(line))
      if (s > score) {
        score = s
        best = { file: f.file, line }
      }
    }
  }
  return score >= 0.34 ? best : undefined
}

/** Two rules that say the same thing */
export function sameRule(a: string, b: string): boolean {
  return similar(terms(a), terms(b)) >= 0.5
}

/**
 * Whether each added rule worked: corrections like it said since it was
 * added, out of how many sessions ran since (in its repo, when it has one).
 * Matches the rule's words against what was said, as the grouping does.
 */
export function followUp(sessions: Session[], rules: TrackedRule[], repoOf?: (s: Session) => string | undefined): FollowUp[] {
  if (!rules.length) return []
  const since = Math.min(...rules.map((r) => r.at))
  const said = corrections(sessions, since, repoOf)
  return rules.map((r) => {
    // Matched against both wordings, so a rule the person reworded is still followed
    const words = [terms(r.rule), ...(r.from ? [terms(r.from)] : [])]
    const inScope = (repo?: string) => !r.repo || repo === r.repo
    const ran = sessions.filter((s) => s.updated >= r.at && inScope(repoOf?.(s)))
    const again = said.filter((m) => m.at >= r.at && inScope(m.repo) && words.some((t) => similar(m.terms, t) >= 0.34))
    return { ...r, said: again.length, sessions: ran.length, ...(again.length ? { last: Math.max(...again.map((m) => m.at)) } : {}) }
  })
}

export function findCorrections(sessions: Session[], opts: CorrectionOptions): Correction[] {
  const minCount = opts.minCount ?? 3
  const minSessions = opts.minSessions ?? 2
  const items = corrections(sessions, opts.since, opts.repoOf)

  // Group what says the same thing: each joins the group it is most like
  const groups: Said[][] = []
  for (const item of items) {
    let best: Said[] | null = null
    let score = 0
    for (const g of groups) {
      const s = Math.max(...g.map((m) => similar(m.terms, item.terms)))
      if (s > score) {
        score = s
        best = g
      }
    }
    if (best && score >= 0.34) best.push(item)
    else groups.push([item])
  }

  const out: Correction[] = []
  for (const g of groups) {
    const sessions = new Set(g.map((m) => m.session))
    // A standing rule said once counts too: "never force-push" doesn't need saying three times
    const few = g.length < minCount || sessions.size < minSessions
    if (few && !g.some((m) => STRONG.test(m.text) && m.terms.size >= 2)) continue
    // The member most like the rest says it best
    const center = (few ? g.filter((m) => STRONG.test(m.text)) : g).toSorted((a, b) => {
      const sa = g.reduce((n, m) => n + similar(a.terms, m.terms), 0) - a.text.length / 1000
      const sb = g.reduce((n, m) => n + similar(b.terms, m.terms), 0) - b.text.length / 1000
      return sb - sa
    })[0]!
    const rule = asRule(center.text)
    const repos = new Set(g.map((m) => m.repo))
    out.push({
      id: hash(rule.toLowerCase()),
      rule,
      count: g.length,
      sessions: sessions.size,
      tools: [...new Set(g.map((m) => m.tool))],
      ...(repos.size === 1 && [...repos][0] ? { repo: [...repos][0] } : {}),
      evidence: g.toSorted((a, b) => b.at - a.at).map(({ session, tool, at, text }) => ({ session, tool, at, text })),
      last: Math.max(...g.map((m) => m.at)),
      ...(few ? { strong: true as const } : {}),
    })
  }
  return out.sort((a, b) => b.count - a.count || b.last - a.last)
}

/** "4 times in 3 sessions, Claude Code and Codex" */
export function correctionLine(c: Correction): string {
  const tools = c.tools.map((t) => TOOL_NAMES[t])
  const who = tools.length > 1 ? `${tools.slice(0, -1).join(', ')} and ${tools.at(-1)}` : tools[0]
  if (c.strong) return `${c.count === 1 ? 'Once' : `${c.count} times`}, as a standing rule, ${who}`
  return `${c.count} times in ${c.sessions} sessions, ${who}`
}
