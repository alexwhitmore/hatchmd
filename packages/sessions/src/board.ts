import type { SessionSummary, Tool } from './types.ts'

/**
 * Where each recent session stands, for a board of agents running side by
 * side. Two sources:
 *
 * - Hook events, when the person installed Hatch's hooks: the tool itself
 *   says a turn started, ended, or is waiting on a permission prompt.
 * - The transcript: when it last grew and how it ends. A pending permission
 *   prompt is never written there, so without hooks a quiet session is only
 *   ever "idle", never "needs you".
 */

export type Column = 'needs' | 'working' | 'review' | 'done'

export const COLUMNS: { id: Column; name: string }[] = [
  { id: 'needs', name: 'Needs you' },
  { id: 'working', name: 'Working' },
  { id: 'review', name: 'Ready to review' },
  { id: 'done', name: 'Done' },
]

/** One line a hook wrote, as the store reads it back */
export interface HookEvent {
  tool: Tool
  /** The tool's own session id */
  session: string
  event: 'start' | 'prompt' | 'permission' | 'notify' | 'stop' | 'end' | 'tool'
  at: number
  cwd?: string
  /** A notification's own words, like "Claude needs your permission to use Bash" */
  message?: string
}

export interface Card {
  session: SessionSummary
  column: Column
  /** Why it's in that column, in a few words: "Waiting on a permission", "Idle 4m" */
  reason: string
  /** Milliseconds since it started waiting, for "Needs you" */
  waiting?: number
}

/** Writing to the transcript within this long counts as working */
const ACTIVE = 90_000
/** Sessions quiet for longer than this leave the board */
const RECENT = 24 * 3600_000

export function ago(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`
}

/** Hook event names from every tool, mapped onto the few the board needs */
export function hookKind(name: string, message = ''): HookEvent['event'] | null {
  switch (name.replace(/[^a-z]/gi, '').toLowerCase()) {
    case 'sessionstart':
      return 'start'
    case 'userpromptsubmit':
    case 'beforesubmitprompt':
      return 'prompt'
    case 'permissionrequest':
      return 'permission'
    case 'notification':
      // Claude Code also notifies after a minute idle at the prompt: that one is a turn already over
      return /permission|approv|allow/i.test(message) ? 'permission' : 'notify'
    case 'stop':
    case 'stopfailure':
      return 'stop'
    case 'sessionend':
      return 'end'
    case 'pretooluse':
    case 'posttooluse':
    case 'subagentstop':
      return 'tool'
    default:
      return null
  }
}

/** Did this session leave changes behind: files edited, or a pull request opened */
function leftWork(s: SessionSummary): boolean {
  return s.files.some((f) => f.added + f.removed > 0)
}

export function place(s: SessionSummary, events: HookEvent[], now: number, hooked: boolean): Card | null {
  // A subagent shows inside the session that started it
  if (s.parent) return null
  const last = events.filter((e) => e.at >= s.started - 60_000).at(-1)
  const quiet = now - s.updated
  const lastAt = Math.max(s.updated, last?.at ?? 0)
  if (now - lastAt > RECENT) return null

  // Nothing more will happen until the limit resets or the work moves to another agent. Hooks
  // seconds before the limit (the prompt, the last tool) don't say otherwise: only a new prompt after it does
  if (s.limit && !(last && last.event === 'prompt' && last.at > s.limit + 2000)) return { session: s, column: 'needs', reason: 'Stopped at the usage limit', waiting: now - s.limit }
  // A hook told us what happened last, unless the transcript has grown since
  if (last && last.at >= s.updated - 2000) {
    switch (last.event) {
      case 'permission':
        return { session: s, column: 'needs', reason: last.message ? clipReason(last.message) : 'Waiting on a permission', waiting: now - last.at }
      case 'prompt':
      case 'start':
      case 'tool':
        return { session: s, column: 'working', reason: 'Working' }
      case 'end':
        return { session: s, column: leftWork(s) ? 'review' : 'done', reason: leftWork(s) ? 'Session closed with changes' : 'Session closed' }
      case 'stop':
      case 'notify':
        break
    }
  }
  if (quiet < ACTIVE && (s.tail === 'tool' || s.tail === 'user' || !hooked)) return { session: s, column: 'working', reason: 'Working' }
  if (s.tail === 'question') return { session: s, column: 'needs', reason: 'Asked you a question', waiting: quiet }
  if (s.tail === 'tool' || s.tail === 'user') {
    // Mid-turn and quiet: a long command, a crash, or (without hooks) a prompt we can't see
    return { session: s, column: 'working', reason: `Idle ${ago(quiet)}` }
  }
  if (leftWork(s)) return { session: s, column: 'review', reason: `${s.files.length} ${s.files.length === 1 ? 'file' : 'files'} changed` }
  return { session: s, column: 'done', reason: `Finished ${ago(quiet)} ago` }
}

function clipReason(message: string): string {
  const m = message.replace(/\s+/g, ' ').trim()
  return m.length > 60 ? m.slice(0, 59) + '…' : m
}

/** Every recent session on the board, most urgent first in each column */
export function board(sessions: SessionSummary[], events: HookEvent[], now: number, hooked: Set<Tool>): Card[] {
  const byId = new Map<string, HookEvent[]>()
  for (const e of events) {
    const key = `${e.tool}:${e.session}`
    byId.set(key, [...(byId.get(key) ?? []), e])
  }
  const cards: Card[] = []
  for (const s of sessions) {
    const evs = (byId.get(s.id) ?? []).sort((a, b) => a.at - b.at)
    const c = place(s, evs, now, hooked.has(s.tool))
    if (c) cards.push(c)
  }
  const rank = (c: Card) => COLUMNS.findIndex((x) => x.id === c.column)
  // Longest waiting first in Needs you, most recent first elsewhere
  const within = (c: Card) => (c.column === 'needs' ? -(c.waiting ?? 0) : -c.session.updated)
  return cards.sort((a, b) => rank(a) - rank(b) || within(a) - within(b))
}
