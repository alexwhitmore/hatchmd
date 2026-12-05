import type { NoteMeta } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { pastRetention, retentionCutoff } from './retention.ts'

const note = (name: string, fm: Record<string, unknown>, folder = 'Candidates/Designer'): NoteMeta =>
  ({ path: `${folder}/${name}.md`, title: name, frontmatter: { application: name, email: `${name}@example.com`, ...fm }, tags: [], links: [], embeds: [], headings: [] }) as unknown as NoteMeta

const now = new Date('2026-12-01T12:00:00Z')

describe('retention', () => {
  it('counts months back on the calendar', () => {
    expect(retentionCutoff(12, now)).toBe('2025-12-01')
    expect(retentionCutoff(6, now)).toBe('2026-06-01')
  })

  it('lists closed candidates by when they closed, open ones by when they applied', () => {
    const notes = [
      note('old-closed', { stage: 'Rejected', applied: '2024-01-01', closed: '2025-06-01' }),
      note('recently-closed', { stage: 'Rejected', applied: '2024-01-01', closed: '2026-02-01' }),
      note('old-open', { stage: 'Screen', applied: '2025-03-01' }),
      note('new-open', { stage: 'Applied', applied: '2026-11-01' }),
    ]
    expect(pastRetention(notes, 12, now).map((n) => n.title)).toEqual(['old-open', 'old-closed'])
    expect(pastRetention(notes, 6, now).map((n) => n.title)).toEqual(['old-open', 'old-closed', 'recently-closed'])
  })

  it('never lists people who were hired, notes that aren’t candidates, or anything when off', () => {
    const notes = [
      note('hired', { stage: 'Hired', applied: '2020-01-01', closed: '2020-03-01' }),
      note('elsewhere', { stage: 'Rejected', applied: '2020-01-01' }, 'Projects'),
      { ...note('no-email', { applied: '2020-01-01' }), frontmatter: { applied: '2020-01-01' } } as NoteMeta,
      note('no-date', { stage: 'Rejected' }),
      note('rejected', { stage: 'Rejected', applied: '2020-01-01', closed: '2020-02-01' }),
    ]
    expect(pastRetention(notes, 12, now).map((n) => n.title)).toEqual(['rejected'])
    expect(pastRetention(notes, 0, now)).toEqual([])
  })

  it('reads dates however the frontmatter gives them', () => {
    expect(pastRetention([note('d', { applied: new Date('2020-01-01') })], 12, now)).toHaveLength(1)
    expect(pastRetention([note('s', { applied: '2020-01-01T10:00' })], 12, now)).toHaveLength(1)
  })
})
