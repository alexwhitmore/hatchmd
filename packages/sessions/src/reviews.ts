import { hash, similar, terms } from './corrections.ts'
import { clip } from './types.ts'

/**
 * Findings that peer reviews keep making. A reviewer (another model asked to
 * review a branch) saves its findings as JSON; when the same kind of finding
 * comes back across reviews, the agents should have had a rule for it, so
 * Hatch offers one, with the findings as evidence.
 *
 * The files are the ones `scripts/peer-review.py` writes, under git's common
 * directory: `peer-reviews/<reviewer>/<day>-<key>-r<round>.json`, each
 * `{ meta: { status: 'done', reviewer, branch, date }, findings: [{ severity,
 * file, line, finding, why }] }`. Any tool can write the same shape there.
 */

export interface ReviewFinding {
  /** The review's file name, unique within the repo */
  review: string
  reviewer: string
  /** git's common directory of the repo reviewed */
  repo: string
  branch?: string
  at: number
  /** When the review was saved, to the millisecond */
  ran?: number
  /** How long the review took, when it recorded it */
  seconds?: number
  severity: 'high' | 'medium' | 'low'
  file: string
  finding: string
  why: string
}

export interface ReviewPattern {
  id: string
  /** A checklist line for agents, worded from the finding that says it best */
  rule: string
  count: number
  reviews: number
  repo: string
  reviewers: string[]
  findings: ReviewFinding[]
  last: number
}

const SEVERITIES = new Set(['high', 'medium', 'low'])

/** The findings in one saved review, or none when it isn't one */
export function readReview(text: string, name: string, repo: string, mtime: number): ReviewFinding[] {
  let v: Record<string, unknown>
  try {
    v = JSON.parse(text) as Record<string, unknown>
  } catch {
    return []
  }
  const meta = (v.meta ?? {}) as Record<string, unknown>
  if (meta.status !== 'done' || !Array.isArray(v.findings)) return []
  const str = (x: unknown, max: number) => (typeof x === 'string' ? clip(x, max) : '')
  const day = typeof meta.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.date) ? Date.parse(`${meta.date}T12:00:00Z`) : mtime
  const out: ReviewFinding[] = []
  for (const f of v.findings.slice(0, 20) as Record<string, unknown>[]) {
    const finding = str(f?.finding, 400)
    if (!finding || !SEVERITIES.has(f.severity as string)) continue
    out.push({
      review: name,
      reviewer: str(meta.reviewer, 40) || 'reviewer',
      repo,
      ...(typeof meta.branch === 'string' && meta.branch ? { branch: clip(meta.branch, 120) } : {}),
      at: day,
      ran: mtime,
      ...(typeof meta.seconds === 'number' && meta.seconds > 0 ? { seconds: Math.round(meta.seconds) } : {}),
      severity: f.severity as ReviewFinding['severity'],
      file: str(f.file, 300),
      finding,
      why: str(f.why, 400),
    })
  }
  return out
}

/** "the close button has no focus ring" as "Check before finishing: the close button has no focus ring." */
export function asCheck(finding: string): string {
  const f = clip(finding.replace(/\s+/g, ' ').trim(), 200).replace(/[.!]+$/, '')
  return `Check before finishing: ${f.charAt(0).toLowerCase()}${f.slice(1)}.`
}

/**
 * Kinds of finding that came back in at least `minReviews` reviews and
 * `minCount` findings, in one repo. Plain word matching, like corrections.
 */
export function reviewPatterns(findings: ReviewFinding[], since: number, minCount = 3, minReviews = 2): ReviewPattern[] {
  type Item = ReviewFinding & { terms: Set<string> }
  const byRepo = new Map<string, Item[]>()
  for (const f of findings) {
    if (f.at < since) continue
    const list = byRepo.get(f.repo) ?? []
    list.push({ ...f, terms: terms(f.finding) })
    byRepo.set(f.repo, list)
  }
  const out: ReviewPattern[] = []
  for (const [repo, items] of byRepo) {
    const groups: Item[][] = []
    for (const item of items) {
      let best: Item[] | null = null
      let score = 0
      for (const g of groups) {
        // Average, not best, so one loose match doesn't chain unrelated findings together
        const s = g.reduce((n, m) => n + similar(m.terms, item.terms), 0) / g.length
        if (s > score) {
          score = s
          best = g
        }
      }
      if (best && score >= 0.25) best.push(item)
      else groups.push([item])
    }
    for (const g of groups) {
      const reviews = new Set(g.map((m) => m.review))
      // Two rounds on one branch, or two reviewers of one diff, report the same unfixed bug: count the pieces of work
      const works = new Set(g.map((m) => m.branch ?? m.review))
      if (g.length < minCount || works.size < minReviews) continue
      const center = g.toSorted((a, b) => {
        const sa = g.reduce((n, m) => n + similar(a.terms, m.terms), 0) - a.finding.length / 1000
        const sb = g.reduce((n, m) => n + similar(b.terms, m.terms), 0) - b.finding.length / 1000
        return sb - sa
      })[0]!
      const rule = asCheck(center.finding)
      out.push({
        // From the words the group shares most, so the id holds when its wording shifts
        id: 'r' + hash(`${repo}\u0000${common(g.map((m) => m.terms))}`),
        rule,
        count: g.length,
        reviews: reviews.size,
        repo,
        reviewers: [...new Set(g.map((m) => m.reviewer))],
        findings: g
          .toSorted((a, b) => b.at - a.at)
          .slice(0, 8)
          .map((m) => {
            const f: ReviewFinding & { terms?: Set<string> } = { ...m }
            delete f.terms
            return f
          }),
        last: Math.max(...g.map((m) => m.at)),
      })
    }
  }
  return out.sort((a, b) => b.count - a.count || b.last - a.last)
}

/** The six words most findings in a group share, sorted */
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
