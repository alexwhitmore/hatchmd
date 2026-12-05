import type { Frontmatter } from '@hatch/markdown'

/**
 * What agents may see of a vault, and how much to trust it. Every agent tool
 * (the MCP server, the in-app chat, WebMCP, the wiki's tools) asks these, so a
 * note kept from one agent is kept from all of them.
 */

/** The property that keeps a note away from agents: `agents: false` */
export const AGENTS_KEY = 'agents'

const OFF = new Set(['false', 'no', 'off', 'never', 'hidden'])

/**
 * True when the note's owner keeps it away from agents (`agents: false`, or no,
 * off, never, hidden). Drafts, scratch notes and opinion pieces stay out of search,
 * lists and reads, so an agent can't take them for the team's agreed view.
 */
export function hiddenFromAgents(frontmatter: Frontmatter | null | undefined): boolean {
  const v = frontmatter?.[AGENTS_KEY]
  if (v === false) return true
  return typeof v === 'string' && OFF.has(v.trim().toLowerCase())
}

const DAY = 86_400_000
const ISO = /^(\d{4})-(\d{2})-(\d{2})/

const dateOf = (v: unknown): number => {
  const m = typeof v === 'string' ? ISO.exec(v.trim()) : null
  if (!m) return 0
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(t) ? 0 : t
}

/**
 * When a note was last known to be right: the latest of the file's own change
 * time and its `reviewed` or `updated` property (YYYY-MM-DD). 0 when nothing says.
 * `reviewed` lets someone vouch for a page that still holds without editing it.
 */
export function lastConfirmed(note: { mtime?: number; frontmatter?: Frontmatter | null }): number {
  const fm = note.frontmatter ?? {}
  return Math.max(note.mtime && note.mtime > 0 ? note.mtime : 0, dateOf(fm.reviewed), dateOf(fm.updated))
}

/** `lastConfirmed` as YYYY-MM-DD, or undefined when nothing says */
export function confirmedDate(note: { mtime?: number; frontmatter?: Frontmatter | null }): string | undefined {
  const t = lastConfirmed(note)
  return t ? new Date(t).toISOString().slice(0, 10) : undefined
}

/** A note older than this gets a word of caution when an agent reads it */
export const STALE_DAYS = 180

/**
 * A short warning for an agent reading a note nobody has changed or reviewed in
 * `STALE_DAYS`, or null. Old pages served as current are how wikis give confident
 * wrong answers.
 */
export function staleNote(note: { mtime?: number; frontmatter?: Frontmatter | null }, now = Date.now()): string | null {
  const t = lastConfirmed(note)
  if (!t) return null
  const days = Math.floor((now - t) / DAY)
  if (days < STALE_DAYS) return null
  const months = Math.round(days / 30.4)
  const age = months >= 24 ? `${Math.floor(months / 12)} years` : `${months} months`
  return `Not changed or reviewed in ${age} (since ${new Date(t).toISOString().slice(0, 10)}). Check it against newer notes before relying on it.`
}
