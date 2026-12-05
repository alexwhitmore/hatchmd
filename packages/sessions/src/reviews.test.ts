import { describe, expect, it } from 'vitest'
import { asCheck, readReview, reviewPatterns } from './reviews.ts'

const review = (date: string, findings: object[], status = 'done', branch = `feat-${date}`) => JSON.stringify({ meta: { status, reviewer: 'codex', branch, date }, findings, searched: 'x' })
const f = (finding: string, severity = 'medium') => ({ severity, file: 'a.tsx', line: 3, finding, why: 'Keyboard users lose their place.' })

describe('peer review findings', () => {
  it('reads a finished review, and nothing from a running or broken one', () => {
    const got = readReview(review('2026-11-30', [f('The close button has no focus ring'), { severity: 'bad', finding: 'x' }]), 'codex/a.json', '/r/.git', 0)
    expect(got).toEqual([
      expect.objectContaining({
        reviewer: 'codex',
        repo: '/r/.git',
        branch: 'feat-2026-11-30',
        severity: 'medium',
        at: Date.parse('2026-11-30T12:00:00Z'),
        finding: 'The close button has no focus ring',
      }),
    ])
    expect(readReview(review('2026-11-30', [f('x y z')], 'running'), 'n', '/r', 0)).toEqual([])
    expect(readReview('{ broken', 'n', '/r', 0)).toEqual([])
  })

  it('offers a check for a kind of finding that keeps coming back across reviews', () => {
    const all = [
      ...readReview(review('2026-11-20', [f('The dialog close button has no visible focus ring'), f('Date.now() used in the server handler')]), 'codex/1.json', '/r/.git', 0),
      ...readReview(review('2026-11-25', [f('Menu items have no visible focus ring when tabbing')]), 'neon/2.json', '/r/.git', 0),
      ...readReview(review('2026-11-28', [f('No visible focus ring on the new toolbar button')]), 'codex/3.json', '/r/.git', 0),
      // The same kind in another repo doesn't count toward this one
      ...readReview(review('2026-11-28', [f('No visible focus ring on the tab')]), 'codex/4.json', '/other/.git', 0),
    ]
    const p = reviewPatterns(all, 0)
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ count: 3, reviews: 3, repo: '/r/.git', reviewers: ['codex'] })
    expect(p[0]!.rule).toMatch(/^Check before finishing: .*focus ring.*\.$/)
    // Too old: not offered
    expect(reviewPatterns(all, Date.parse('2026-11-26'))).toEqual([])
  })

  it('doesn’t count rounds on one branch as separate reviews', () => {
    const all = ['2026-11-20', '2026-11-21', '2026-11-22'].flatMap((d, i) =>
      readReview(review(d, [f('The dialog close button has no visible focus ring')], 'done', 'one'), `codex/${i}.json`, '/r/.git', 0),
    )
    expect(reviewPatterns(all, 0)).toEqual([])
  })

  it('words a finding as a check', () => {
    expect(asCheck('The close button has no focus ring.')).toBe('Check before finishing: the close button has no focus ring.')
  })
})
