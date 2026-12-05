import type { Session } from './types.ts'

/**
 * Whether a guard stopped the right thing. After a guard stops an agent, the
 * person's next prompt tells: "go ahead", "it's fine, run it" means the
 * guard was in the way (a likely false alarm). Any other next prompt, or the
 * agent carrying on another way, means it held. Only the person's words
 * count, never the agent's: an agent arguing with a guard isn't evidence.
 */

export interface GuardBlock {
  at: number
  session: string
  guard: string
  /** Let through on a second try (the outbound check's retry) */
  pass?: boolean
}

export interface GuardOutcome {
  /** The person then told the agent to go ahead anyway */
  overridden: number
  /** The person didn't, or the agent did it another way */
  held: number
  /** Sessions Hatch hasn't read yet, or nothing happened after */
  unknown: number
}

/** The person waving the agent past a stop */
export const GO_AHEAD =
  /\b(?:go ahead(?: and)?(?: run| do| push| use)?|just (?:run|do|push|use|delete|force)(?: it| that)?|run it anyway|do it anyway|(?:it'?s|that'?s|that is|it is) (?:fine|ok|okay|allowed|safe|intended|on purpose)|you (?:can|may|are allowed to) (?:run|use|do|push|delete)|ignore (?:the |that )?(?:guard|hook|block|check|warning)|override (?:it|the guard|that))\b/i

/** The guard log, oldest first. Lines that don't parse are skipped */
export function readGuardLog(text: string): GuardBlock[] {
  const out: GuardBlock[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<GuardBlock>
      if (typeof r.at === 'number' && typeof r.session === 'string' && typeof r.guard === 'string')
        out.push({ at: r.at, session: r.session, guard: r.guard, ...(r.pass === true ? { pass: true } : {}) })
    } catch {
      // A half-written line
    }
  }
  return out
}

/** Per guard id, how its stops held up. `sessions` are Claude Code sessions, matched by their own id */
export function guardOutcomes(blocks: GuardBlock[], sessions: Session[]): Map<string, GuardOutcome> {
  const byId = new Map(sessions.map((s) => [s.nativeId, s]))
  const out = new Map<string, GuardOutcome>()
  for (const b of blocks) {
    // A retry let through isn't a stop
    if (b.pass) continue
    let o = out.get(b.guard)
    if (!o) out.set(b.guard, (o = { overridden: 0, held: 0, unknown: 0 }))
    const s = byId.get(b.session)
    const next = s?.turns.find((t) => t.at >= b.at && t.kind === 'user')
    const after = s?.turns.some((t) => t.at >= b.at && t.kind !== 'user')
    if (next?.kind === 'user' && GO_AHEAD.test(next.text)) o.overridden++
    else if (next || after) o.held++
    else o.unknown++
  }
  return out
}
