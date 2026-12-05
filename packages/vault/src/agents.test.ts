import { expect, it } from 'vitest'
import { confirmedDate, hiddenFromAgents, staleNote } from './agents.ts'

const day = (d: string) => Date.parse(`${d}T12:00:00Z`)

it('reads agents: false the way people write it', () => {
  for (const v of [false, 'false', 'No', ' off ', 'never', 'hidden']) expect(hiddenFromAgents({ agents: v })).toBe(true)
  for (const v of [true, 'yes', ['Claude'], null, 0]) expect(hiddenFromAgents({ agents: v })).toBe(false)
  expect(hiddenFromAgents({})).toBe(false)
  expect(hiddenFromAgents(undefined)).toBe(false)
})

it('dates a note by its latest change or review, and warns only when that is long ago', () => {
  const now = day('2026-12-05')
  const old = { mtime: day('2025-01-10'), frontmatter: {} }
  expect(confirmedDate(old)).toBe('2025-01-10')
  expect(staleNote(old, now)).toBe('Not changed or reviewed in 23 months (since 2025-01-10). Check it against newer notes before relying on it.')
  expect(staleNote({ mtime: day('2022-03-01') }, now)).toContain('4 years')
  // Someone vouched for it without editing it
  const reviewed = { ...old, frontmatter: { reviewed: '2026-11-30' } }
  expect(confirmedDate(reviewed)).toBe('2026-11-30')
  expect(staleNote(reviewed, now)).toBeNull()
  // A date that isn't one counts for nothing, and a note with no dates at all gets no warning
  expect(confirmedDate({ mtime: 0, frontmatter: { reviewed: 'soon' } })).toBeUndefined()
  expect(staleNote({ mtime: 0 }, now)).toBeNull()
})
