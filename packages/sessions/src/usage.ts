import type { Session, SessionSummary, Tool } from './types.ts'

/**
 * How the person's agents were used over the last week, from what the
 * sessions already hold: no model, nothing sent anywhere. Tokens are what the
 * tools wrote down. Cost only when a tool reported a price, since most people
 * pay by subscription and a guessed price would mislead.
 */

const DAY = 86_400_000
/** A longer gap between the agent's reply and the next prompt counts as this much: the person was away, not the agent stuck */
export const WAIT_CAP = 30 * 60_000
/** A file changed again by another session within this long was redone */
const REDO = 2 * DAY

export interface UsageRow {
  tool: Tool
  /** Claude Code's account folder, when the person runs several */
  account?: string
  sessions: number
  prompts: number
  input: number
  output: number
  cached: number
  /** Only from sessions whose tool reported a price */
  costUsd?: number
  /** Time between the agent's last word and the person's next prompt, each gap capped */
  waitingMs: number
  /** Sessions that ran `git commit` or opened a pull request */
  committed: number
  /** Replies that said something worked ("tests pass", "fixed") */
  claims: number
  /** Of those, the ones with no command run since the person's last prompt to back them */
  unproven: number
  /** Claims the person's next prompt said were wrong ("still broken") */
  disputed: number
  /** Model calls, where the tool counts them */
  calls: number
  /** The most context one call carried */
  peak: number
  /** Estimated tokens the personal instruction files add to each call */
  instructions: number
}

/** Where the context went, from what tools handed back to the agent */
export interface ContextPart {
  kind: 'reads' | 'commands' | 'searches' | 'web' | 'mcp' | 'images' | 'other'
  /** Estimated tokens: text at about 4 characters a token, a picture at about 1,500 */
  tokens: number
  /** Results over 20,000 characters, or pictures */
  big: number
}

export interface LongSession {
  id: string
  title: string
  tool: Tool
  peak: number
}

export interface Redone {
  path: string
  /** Sessions that changed it within two days of each other */
  sessions: number
  tools: Tool[]
}

export interface UsageReport {
  from: number
  to: number
  rows: UsageRow[]
  /** The week before, to compare */
  before: { sessions: number; prompts: number; waitingMs: number }
  redone: Redone[]
  /** Largest first */
  context: ContextPart[]
  /** Sessions whose context grew past LONG, biggest first: a fresh session with a hand-off would be cheaper and sharper */
  long: LongSession[]
  /** Per model, most claims first. Only models that claimed something */
  models: ModelClaims[]
  /** Tools whose recent sessions all came without token counts: the tool likely changed how it writes them */
  blind: Blind[]
}

/** A tool Hatch read sessions from but no token counts: a canary for a changed file format */
interface Blind {
  tool: Tool
  /** Sessions this week the agent answered, with no tokens. One it never answered (cut off at the start) has none to count */
  sessions: number
  /** The tool's version in the newest of them, when it says */
  version?: string
}

/** Sessions in a row without tokens before Hatch says the counts are missing */
const BLIND_AFTER = 3

/** Context one call carried past which a fresh session is worth it */
export const LONG = 150_000
const BIG_RESULT = 20_000

function kindOf(tool: string): ContextPart['kind'] {
  if (tool.startsWith('mcp__')) return 'mcp'
  if (/^(?:Read|read_file|view|cat|NotebookRead)$/i.test(tool)) return 'reads'
  if (/^(?:Bash|shell|exec_command|local_shell|run_command|terminal)$/i.test(tool)) return 'commands'
  if (/^(?:Grep|Glob|LS|search|find|grep_search|file_search)$/i.test(tool)) return 'searches'
  if (/^(?:WebFetch|WebSearch|web_search|fetch)$/i.test(tool)) return 'web'
  return 'other'
}

const COMMIT = /\bgit\s+(?:-C\s+\S+\s+)?commit\b|\bgh\s+pr\s+create\b/

/**
 * Time the agent waited for the person in one session, or only the gaps that
 * ended inside [from, to). The wait starts when the agent's last reply or step
 * finished. An interrupt means the person stopped the agent: not a wait.
 */
export function waiting(s: Session, from = -Infinity, to = Infinity): number {
  let total = 0
  let ended: number | null = null
  for (const t of s.turns) {
    if (t.kind === 'agent') ended = t.at
    else if (t.kind === 'step') ended = t.done ?? t.at
    else if (t.kind === 'interrupt') ended = null
    else if (t.kind === 'user') {
      if (ended !== null && t.at > ended && t.at >= from && t.at < to) total += Math.min(WAIT_CAP, t.at - ended)
      ended = null
    }
  }
  return total
}

export const committed = (s: Session) => s.commands.some((c) => COMMIT.test(c))

/** A reply that says something works, is fixed or was checked */
export const CLAIM =
  /\b(?:(?:all |the )?(?:tests?|checks?|specs?|builds?|lint|typecheck)(?: all| now)? (?:pass(?:es|ed|ing)?|succeed(?:s|ed)?|(?:is|are) (?:green|passing|clean))|(?:is|are|it's|that's|now) (?:fixed|working|verified|confirmed)|works now|(?:I )?(?:verified|confirmed) (?:that|it|the))\b/i
/** A negated claim ("tests don't pass yet", "isn't fixed") isn't one */
export const NOT = /\b(?:not|no longer|fail\w*|still)\b|n['’]t\b/i
/** Nor is a plan or a condition ("I'll run them to make sure the tests pass") */
export const INTENT = /\b(?:once|if|whether|until|make sure|ensure|should|will|I['’]ll|let me|to (?:make|see|check|confirm|verify))\b/i
/** The person saying it doesn't work after all */
const STILL =
  /\b(?:still (?:broken|failing|fails|wrong|not working|doesn'?t work|the same|there|happening|seeing)|(?:doesn'?t|didn'?t|does not|did not) work|not fixed|same (?:error|problem|issue|bug)|nothing changed)\b/i
/** Tools that change files, in each agent's names */
export const EDIT_TOOLS = /^(?:Edit|Write|MultiEdit|NotebookEdit|apply_patch|edit_file|write_file|str_replace\w*|create_file|(?:multi_)?replace_file_content|write_to_file)$/i

/** The sentence in a reply that claims success, if any */
function claimIn(text: string): string | undefined {
  const sentence = text.split(/(?<=[.!?])\s+|\n+/).find((x) => CLAIM.test(x))
  return sentence && !NOT.test(sentence) && !INTENT.test(sentence) ? sentence : undefined
}

/** Claims and how they held up, for one session or one model */
export interface ClaimCount {
  claims: number
  unproven: number
  disputed: number
}

/**
 * Replies that claim success, and how many had no command run after the last
 * change to show it: the agent said "tests pass" without running them.
 * Evidence carries across prompts until the next change. Reading files isn't
 * evidence. A tool without a shell command (a test runner over MCP) isn't
 * seen, so this can over-count for those. Each claim counts for the model
 * that wrote it (the session's model when the reply doesn't say).
 */
export function claimsByModel(s: Session): Map<string, ClaimCount> {
  const out = new Map<string, ClaimCount>()
  const of = (m: string) => {
    let c = out.get(m)
    if (!c) out.set(m, (c = { claims: 0, unproven: 0, disputed: 0 }))
    return c
  }
  let ran = false
  let claimed: string | null = null
  for (const t of s.turns) {
    if (t.kind === 'user') {
      if (claimed !== null && STILL.test(t.text)) of(claimed).disputed++
      claimed = null
    } else if (t.kind === 'step') {
      if (EDIT_TOOLS.test(t.tool)) ran = false
      else if (t.command) ran = true
    } else if (t.kind === 'agent') {
      if (!claimIn(t.text)) continue
      const m = modelName(t.model ?? s.model)
      const c = of(m)
      c.claims++
      claimed = m
      if (!ran) c.unproven++
    }
  }
  return out
}

export function claims(s: Session): ClaimCount {
  const total = { claims: 0, unproven: 0, disputed: 0 }
  for (const c of claimsByModel(s).values()) {
    total.claims += c.claims
    total.unproven += c.unproven
    total.disputed += c.disputed
  }
  return total
}

/** A model's name without its date: "claude-sonnet-4-5-20250929" as "claude-sonnet-4-5" */
export const modelName = (m?: string) =>
  (m
    ? m
        .trim()
        .replace(/[-@]\d{8}$/, '')
        .slice(0, 80)
    : '') || 'unknown'

/** Claims per model, so the person sees which model says it works without checking */
export interface ModelClaims extends ClaimCount {
  model: string
  tools: Tool[]
}

/**
 * The report for the 7 days before `now`. `summaries` are every session,
 * subagents too, for tokens. `sessions` are the top-level sessions read in
 * full, for waiting time and commits.
 */
/** A personal instruction file, and which tool (and Claude Code account) reads it on every call */
export interface InstructionFile {
  tool: Tool
  account?: string
  tokens: number
}

export function usageReport(summaries: SessionSummary[], sessions: Session[], now: number, instructions: InstructionFile[] = []): UsageReport {
  const from = now - 7 * DAY
  const prev = from - 7 * DAY
  const key = (tool: Tool, account?: string) => `${tool}\u0000${account ?? ''}`
  const rows = new Map<string, UsageRow>()
  const row = (tool: Tool, account?: string) => {
    const k = key(tool, account)
    let r = rows.get(k)
    if (!r) {
      r = {
        tool,
        ...(account ? { account } : {}),
        sessions: 0,
        prompts: 0,
        input: 0,
        output: 0,
        cached: 0,
        waitingMs: 0,
        committed: 0,
        claims: 0,
        unproven: 0,
        disputed: 0,
        calls: 0,
        peak: 0,
        instructions: 0,
      }
      rows.set(k, r)
    }
    return r
  }
  // Prompts are counted by when they were typed, from the sessions read in full
  const full = new Set(sessions.map((s) => s.id))
  // Tokens from every session updated this week, subagents included: they are spent too
  for (const s of summaries) {
    if (s.updated < from || s.updated > now) continue
    const r = row(s.tool, s.account)
    if (!s.parent) {
      r.sessions++
      if (!full.has(s.id)) r.prompts += s.prompts
    }
    if (s.usage) {
      r.input += s.usage.input
      r.output += s.usage.output
      r.cached += s.usage.cached
      if (s.usage.costUsd !== undefined) r.costUsd = (r.costUsd ?? 0) + s.usage.costUsd
      r.calls += s.usage.calls ?? 0
      r.peak = Math.max(r.peak, s.usage.peak ?? 0)
    }
  }
  const before = { sessions: 0, prompts: 0, waitingMs: 0 }
  const models = new Map<string, ModelClaims>()
  const parts = new Map<ContextPart['kind'], ContextPart>()
  const part = (kind: ContextPart['kind']) => {
    let p = parts.get(kind)
    if (!p) parts.set(kind, (p = { kind, tokens: 0, big: 0 }))
    return p
  }
  for (const s of sessions) {
    if (s.parent) continue
    // A session resumed this week keeps its earlier prompts and waits in the week before
    const typed = s.turns.filter((t) => t.kind === 'user')
    const earlier = typed.filter((t) => t.at >= prev && t.at < from).length
    if (earlier) {
      before.sessions++
      before.prompts += earlier
      before.waitingMs += waiting(s, prev, from)
    }
    if (s.updated < from || s.updated > now) continue
    for (const t of s.turns) {
      if (t.kind !== 'step' || t.at < from) continue
      if (t.size) {
        const p = part(kindOf(t.tool))
        p.tokens += Math.round(t.size / 4)
        if (t.size > BIG_RESULT) p.big++
      }
      if (t.images) {
        part('images').tokens += t.images * 1500
        part('images').big += t.images
      }
    }
    const r = row(s.tool, s.account)
    r.prompts += typed.filter((t) => t.at >= from && t.at <= now).length
    r.waitingMs += waiting(s, from, now + 1)
    if (committed(s)) r.committed++
    for (const [model, c] of claimsByModel(s)) {
      r.claims += c.claims
      r.unproven += c.unproven
      r.disputed += c.disputed
      let m = models.get(model)
      if (!m) models.set(model, (m = { model, tools: [], claims: 0, unproven: 0, disputed: 0 }))
      if (!m.tools.includes(s.tool)) m.tools.push(s.tool)
      m.claims += c.claims
      m.unproven += c.unproven
      m.disputed += c.disputed
    }
  }
  // Personal instruction files ride along on every call of the tool (and account) that reads them
  for (const r of rows.values()) r.instructions = instructions.filter((f) => f.tool === r.tool && (r.tool !== 'claude' || (f.account ?? '') === (r.account ?? ''))).reduce((n, f) => n + f.tokens, 0)
  const long = summaries
    .filter((s) => !s.parent && s.updated >= from && s.updated <= now && (s.usage?.peak ?? 0) >= LONG)
    .toSorted((a, b) => (b.usage?.peak ?? 0) - (a.usage?.peak ?? 0))
    .slice(0, 5)
    .map((s) => ({ id: s.id, title: s.title, tool: s.tool, peak: s.usage?.peak ?? 0 }))
  return {
    from,
    to: now,
    context: [...parts.values()].filter((p) => p.tokens > 0).toSorted((a, b) => b.tokens - a.tokens),
    long,
    rows: [...rows.values()].filter((r) => r.sessions > 0).toSorted((a, b) => b.sessions - a.sessions || a.tool.localeCompare(b.tool)),
    before,
    blind: blind(
      summaries.filter((x) => !x.parent && x.updated >= from && x.updated <= now && x.prompts > 0 && x.last !== undefined),
      sessions,
    ),
    models: [...models.values()].filter((m) => m.claims > 0).toSorted((a, b) => b.claims - a.claims || a.model.localeCompare(b.model)),
    redone: redone(summaries.filter((s) => !s.parent && s.updated >= from && s.updated <= now)),
  }
}

/** Tools whose last few sessions this week all lack token counts, newest first per tool */
function blind(list: SessionSummary[], full: Session[]): Blind[] {
  const out: Blind[] = []
  for (const tool of new Set(list.map((s) => s.tool))) {
    const mine = list.filter((s) => s.tool === tool).toSorted((a, b) => b.updated - a.updated)
    const tokens = (s: SessionSummary) => (s.usage?.input ?? 0) + (s.usage?.output ?? 0) > 0
    // Only the newest ones: older sessions with tokens don't vouch for a format that changed since
    const lead = mine.findIndex(tokens)
    const without = lead < 0 ? mine.length : lead
    if (without < BLIND_AFTER) continue
    const version = full.find((s) => s.id === mine[0]!.id)?.version
    out.push({ tool, sessions: without, ...(version ? { version } : {}) })
  }
  return out
}

/** Files that more than one session changed within two days of each other, most first */
function redone(list: SessionSummary[]): Redone[] {
  const byFile = new Map<string, SessionSummary[]>()
  for (const s of list) {
    for (const f of new Set(s.files.map((f) => f.path))) {
      const at = byFile.get(f) ?? []
      at.push(s)
      byFile.set(f, at)
    }
  }
  const out: Redone[] = []
  for (const [path, all] of byFile) {
    if (all.length < 2) continue
    const sorted = all.toSorted((a, b) => a.updated - b.updated)
    const close = new Set<SessionSummary>()
    for (let i = 1; i < sorted.length; i++) {
      // The later one started before the earlier one had been done for two days
      if (sorted[i]!.started - sorted[i - 1]!.updated <= REDO) {
        close.add(sorted[i - 1]!)
        close.add(sorted[i]!)
      }
    }
    if (close.size >= 2) out.push({ path, sessions: close.size, tools: [...new Set([...close].map((s) => s.tool))] })
  }
  return out.toSorted((a, b) => b.sessions - a.sessions || a.path.localeCompare(b.path)).slice(0, 8)
}
