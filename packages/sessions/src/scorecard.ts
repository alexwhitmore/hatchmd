import { similar, terms } from './corrections.ts'
import type { ReviewFinding } from './reviews.ts'
import type { Session } from './types.ts'
import { EDIT_TOOLS } from './usage.ts'

/**
 * How useful each peer reviewer has been: how many of its findings an agent
 * then acted on. A finding counts as acted on when a session on the reviewed
 * branch, in the same repo, edited the file it names within two days of the
 * review, and the same finding didn't come back in a later review of that
 * branch. Only findings Hatch could follow count: ones with a file, on a
 * branch some later session worked on.
 *
 * It's a heuristic. An edit to the file may fix something else, and a fix in
 * another file is missed, so the numbers compare reviewers, they don't grade
 * single findings.
 */

export interface ReviewerScore {
  reviewer: string
  reviews: number
  findings: number
  high: number
  /** Findings Hatch could follow, and of those, the ones acted on */
  followed: number
  acted: number
  /** Median seconds a review took, when reviews recorded it */
  seconds?: number
}

const WINDOW = 2 * 86_400_000

/** A path an agent edited names the finding's file when it ends with it */
const names = (path: string, file: string) => {
  const p = path.replace(/\\/g, '/')
  const f = file.replace(/\\/g, '/').replace(/^\.\//, '')
  return !!f && (p === f || p.endsWith('/' + f))
}

export function reviewerScores(findings: ReviewFinding[], sessions: Session[], commonOf: (s: Session) => string | undefined): ReviewerScore[] {
  // Each session's edits, by repo and branch
  const edits = new Map<string, { at: number; file: string }[]>()
  for (const s of sessions) {
    const repo = commonOf(s)
    if (!repo || !s.branch) continue
    const key = `${repo}\n${s.branch}`
    const list = edits.get(key) ?? []
    for (const t of s.turns) if (t.kind === 'step' && t.file && t.status === 'ok' && EDIT_TOOLS.test(t.tool)) list.push({ at: t.at, file: t.file })
    edits.set(key, list)
  }
  const later = (f: ReviewFinding) => {
    const t = terms(f.finding)
    return findings.some(
      (g) =>
        g.review !== f.review &&
        g.reviewer === f.reviewer &&
        g.repo === f.repo &&
        g.branch === f.branch &&
        (g.ran ?? g.at) > (f.ran ?? f.at) &&
        g.file === f.file &&
        similar(t, terms(g.finding)) >= 0.5,
    )
  }
  const by = new Map<string, { reviews: Set<string>; seconds: Map<string, number>; findings: number; high: number; followed: number; acted: number }>()
  for (const f of findings) {
    const r = by.get(f.reviewer) ?? { reviews: new Set(), seconds: new Map(), findings: 0, high: 0, followed: 0, acted: 0 }
    by.set(f.reviewer, r)
    // A review's file name is only unique within its repo
    const review = `${f.repo}\n${f.review}`
    r.reviews.add(review)
    if (f.seconds) r.seconds.set(review, f.seconds)
    r.findings++
    if (f.severity === 'high') r.high++
    const list = f.branch && f.file ? edits.get(`${f.repo}\n${f.branch}`) : undefined
    if (!list) continue
    const from = f.ran ?? f.at
    const after = list.filter((e) => e.at > from && e.at - from <= WINDOW)
    if (!after.length) continue
    r.followed++
    if (after.some((e) => names(e.file, f.file)) && !later(f)) r.acted++
  }
  return [...by]
    .map(([reviewer, r]) => {
      const secs = [...r.seconds.values()].toSorted((a, b) => a - b)
      return { reviewer, reviews: r.reviews.size, findings: r.findings, high: r.high, followed: r.followed, acted: r.acted, ...(secs.length ? { seconds: secs[Math.floor(secs.length / 2)]! } : {}) }
    })
    .toSorted((a, b) => b.reviews - a.reviews || a.reviewer.localeCompare(b.reviewer))
}
