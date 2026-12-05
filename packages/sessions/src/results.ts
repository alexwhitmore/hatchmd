import type { Session, SessionSummary, Tool } from './types.ts'

/**
 * How a session ended, in the agent's own words: a `Result:` line it writes
 * when it finishes ("Result: partial. Why: the build needs a token. Left
 * open: the release notes."). Agents write it when the person's rules ask
 * them to (RESULT_RULE). The rest comes from the transcript: files changed
 * and pull requests opened. Works for every tool, no hook needed.
 */

export type ResultStatus = 'done' | 'partial' | 'blocked'

export interface SessionResult {
  id: string
  title: string
  tool: Tool
  at: number
  status: ResultStatus
  why: string
  /** What the agent said it left open */
  open: string[]
  files: number
  prs: string[]
}

export const RESULT_RULE = 'When you finish a task, end your last reply with three short lines: “Result: done, partial or blocked”, “Why: …” and “Left open: …” (or “Left open: nothing”).'

const STATUS: Record<string, ResultStatus> = {
  done: 'done',
  finished: 'done',
  complete: 'done',
  completed: 'done',
  partial: 'partial',
  partly: 'partial',
  blocked: 'blocked',
  stuck: 'blocked',
  failed: 'blocked',
}
const LINE = /^[\s>*_-]*(result|why|left open)[*_]*\s*:[*_]*\s*(.*)$/i
const PR = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
const NOTHING = /^(?:nothing|none|n\/a|-|no)\.?$/i

/** The Result block in one reply, if it has one */
export function resultIn(text: string): Pick<SessionResult, 'status' | 'why' | 'open'> | null {
  let status: ResultStatus | undefined
  let why = ''
  const open: string[] = []
  let inOpen = false
  for (const raw of text.split('\n')) {
    const m = LINE.exec(raw)
    if (m) {
      const key = m[1]!.toLowerCase()
      const value = m[2]!.trim()
      inOpen = key === 'left open'
      if (key === 'result') status = STATUS[/^[a-z]+/i.exec(value)?.[0]?.toLowerCase() ?? '']
      else if (key === 'why') why = value.slice(0, 400)
      else if (value && !NOTHING.test(value))
        open.push(
          ...value
            .split(/;\s+/)
            .map((v) => v.trim())
            .filter(Boolean),
        )
      continue
    }
    // "Left open:" followed by a list
    const item = inOpen ? /^\s*(?:[-*+]|\d+[.)])\s+(.+)/.exec(raw)?.[1] : undefined
    if (item) open.push(item.trim())
    else if (raw.trim()) inOpen = false
  }
  return status ? { status, why, open: open.slice(0, 8).map((o) => o.slice(0, 300)) } : null
}

/** The last Result each session wrote, newest first */
export function sessionResults(sessions: Session[], summaries: Map<string, SessionSummary>, from: number): SessionResult[] {
  const out: SessionResult[] = []
  for (const s of sessions) {
    if (s.parent || s.updated < from) continue
    let found: { at: number; r: NonNullable<ReturnType<typeof resultIn>> } | null = null
    const prs = new Set<string>()
    for (const t of s.turns) {
      if (t.kind !== 'agent') continue
      for (const m of t.text.matchAll(PR)) prs.add(m[0])
      const r = resultIn(t.text)
      if (r) found = { at: t.at, r }
    }
    if (!found) continue
    out.push({ id: s.id, title: s.title, tool: s.tool, at: found.at, ...found.r, files: (summaries.get(s.id)?.files ?? s.files).length, prs: [...prs].slice(-3) })
  }
  return out.toSorted((a, b) => b.at - a.at).slice(0, 50)
}
