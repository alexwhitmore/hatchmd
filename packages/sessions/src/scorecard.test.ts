import { describe, expect, it } from 'vitest'
import type { ReviewFinding } from './reviews.ts'
import { reviewerScores } from './scorecard.ts'
import type { Session } from './types.ts'

const DAY = 86_400_000
const t0 = Date.parse('2026-11-20T10:00:00Z')

const finding = (o: Partial<ReviewFinding> & { finding: string; file: string }): ReviewFinding => ({
  review: 'codex/a.json',
  reviewer: 'codex',
  repo: '/r/.git',
  branch: 'feat',
  at: t0,
  ran: t0,
  severity: 'medium',
  why: '',
  ...o,
})

const session = (branch: string, edits: [number, string, string?][]): Session =>
  ({
    id: `claude:${branch}`,
    tool: 'claude',
    branch,
    cwd: '/r',
    turns: edits.map(([at, file, tool]) => ({ kind: 'step', at, id: file, tool: tool ?? 'Edit', title: '', status: 'ok', file })),
  }) as unknown as Session

describe('reviewer scores', () => {
  it('counts a finding as acted on when the branch then edited its file, and it didn’t come back', () => {
    const findings = [
      finding({ finding: 'The close button has no focus ring in the dialog', file: 'src/Dialog.tsx', severity: 'high', seconds: 300 }),
      finding({ finding: 'Rate limit is missing on the login route handler', file: 'server/login.ts' }),
      finding({ finding: 'Unused import of lodash in utils', file: 'src/utils.ts' }),
      // Comes back in round 2, so editing its file didn't fix it
      finding({ review: 'codex/b.json', ran: t0 + DAY, finding: 'Rate limit is still missing on the login route handler', file: 'server/login.ts', seconds: 500 }),
      // A branch no session worked on afterwards can't be followed
      finding({ review: 'neon/c.json', reviewer: 'neon', branch: 'other', finding: 'Wrong type', file: 'src/a.ts' }),
    ]
    const sessions = [
      session('feat', [
        [t0 + 60_000, '/r/src/Dialog.tsx'],
        [t0 + 120_000, '/r/server/login.ts'],
        // Read, not edited
        [t0 + 130_000, '/r/src/utils.ts', 'Read'],
        // Before the review: doesn't count
        [t0 - 60_000, '/r/src/utils.ts'],
      ]),
    ]
    const scores = reviewerScores(findings, sessions, () => '/r/.git')
    expect(scores).toEqual([
      { reviewer: 'codex', reviews: 2, findings: 4, high: 1, followed: 3, acted: 1, seconds: 500 },
      { reviewer: 'neon', reviews: 1, findings: 1, high: 0, followed: 0, acted: 0 },
    ])
  })

  it('ignores edits in another repo or more than two days later', () => {
    const f = [finding({ finding: 'x y z', file: 'a.ts' })]
    expect(reviewerScores(f, [session('feat', [[t0 + 3 * DAY, '/r/a.ts']])], () => '/r/.git')[0]!.followed).toBe(0)
    expect(reviewerScores(f, [session('feat', [[t0 + 1000, '/r/a.ts']])], () => '/other/.git')[0]!.followed).toBe(0)
  })
})
