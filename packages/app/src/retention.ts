import type { NoteMeta } from '@hatch/vault'
import { isCandidate } from './candidate.ts'

/**
 * Careers retention: how long candidates are kept. The rule only lists who is
 * past it. Nothing is deleted until someone says so.
 */

/** Months a careers site can keep candidates. 0 keeps them until someone deletes them. */
export const RETENTION_MONTHS = [0, 6, 12, 24] as const
/** New careers sites start with this */
export const DEFAULT_RETENTION = 12

/** A frontmatter date as YYYY-MM-DD, or null */
function day(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10)
  const m = typeof v === 'string' ? /^(\d{4}-\d\d-\d\d)/.exec(v.trim()) : null
  return m ? m[1]! : null
}

/** The day the rule counts from: when the process ended, else when they applied */
function retentionStart(n: NoteMeta): string | null {
  return day(n.frontmatter.closed) ?? day(n.frontmatter.applied)
}

/** The first day a candidate who started on `start` is past a rule of `months` */
export function retentionCutoff(months: number, now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, now.getUTCDate()))
  return d.toISOString().slice(0, 10)
}

const hired = (n: NoteMeta) => typeof n.frontmatter.stage === 'string' && n.frontmatter.stage.trim().toLowerCase() === 'hired'

/**
 * Candidates past the rule, oldest first. People who were hired are never
 * listed: their note is how the team knows them now.
 */
export function pastRetention(notes: readonly NoteMeta[], months: number, now = new Date()): NoteMeta[] {
  if (!months || months < 0) return []
  const cutoff = retentionCutoff(months, now)
  return notes
    .filter((n) => isCandidate(n) && !hired(n))
    .map((n) => ({ n, start: retentionStart(n) }))
    .filter((x): x is { n: NoteMeta; start: string } => !!x.start && x.start < cutoff)
    .toSorted((a, b) => a.start.localeCompare(b.start))
    .map((x) => x.n)
}
