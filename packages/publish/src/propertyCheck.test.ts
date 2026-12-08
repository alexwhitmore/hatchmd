import { describe, expect, it } from 'vitest'
import { propertyProblems } from './propertyCheck.ts'

describe('propertyProblems', () => {
  it('names site dates that are not dates', () => {
    const out = propertyProblems(
      [
        { path: 'Blog/Hello.md', frontmatter: { date: 'Dec 3', title: 'Hi' } },
        { path: 'Docs/A.md', frontmatter: { updated: 'last week', created: '2026-12-08T09:30:00.000Z' } },
        { path: 'Docs/B.md', frontmatter: { date: '2026-12-08' } },
      ],
      {},
    )
    expect(out).toEqual([
      'Blog/Hello.md: date is "Dec 3", not a date like 2026-12-08 or 2026-12-08T09:30, so the page shows no date.',
      'Docs/A.md: updated is "last week", not a date like 2026-12-08 or 2026-12-08T09:30, so Last updated falls back to the file’s time.',
    ])
  })

  it('checks properties types.json declares, and leaves the rest alone', () => {
    const out = propertyProblems([{ path: 'Books/Dune.md', frontmatter: { rating: 'five', pages: '412', done: 'yes', mood: 3 } }], { rating: 'number', pages: 'number', done: 'checkbox' })
    expect(out).toEqual(['Books/Dune.md: rating is "five", not a number, as .obsidian/types.json says.'])
  })

  it('counts what it leaves out past the limit', () => {
    const notes = Array.from({ length: 5 }, (_, i) => ({ path: `N${i}.md`, frontmatter: { date: 'soon' } }))
    const out = propertyProblems(notes, {}, 2)
    expect(out).toHaveLength(3)
    expect(out[2]).toBe('3 more properties don’t read as their type (5 in all).')
  })
})
