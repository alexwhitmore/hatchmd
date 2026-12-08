import { describe, expect, it } from 'vitest'
import { cleanVaults, forgotten, NAME_MAX, renamed, withVault } from './vaults.ts'

const journal = { name: 'Journal', path: '/Users/a/Documents/Obsidian Vault' }
const work = { name: 'Work', path: '/Users/a/dev/work' }

describe('saved vaults', () => {
  it('reads a hand-edited list without trusting it', () => {
    expect(cleanVaults({})).toEqual([])
    expect(cleanVaults([journal, null, { name: 'x' }, { path: '' }, { ...journal, name: 'Again' }, { path: '/notes', name: '   ' }, work])).toEqual([journal, { name: 'notes', path: '/notes' }, work])
    expect(cleanVaults([{ path: '/v', name: 'x'.repeat(200) }])[0]!.name).toHaveLength(NAME_MAX)
  })
  it('adds a newly opened folder at the end, and keeps a known one where it is', () => {
    expect(withVault([journal], work.path)).toEqual([journal, { name: 'work', path: work.path }])
    expect(withVault([journal, work], journal.path)).toEqual([journal, work])
  })
  it('renames, falling back to the folder name, and refuses folders not in the list', () => {
    expect(renamed([journal, work], work.path, '  Day   job ')).toEqual([journal, { ...work, name: 'Day job' }])
    expect(renamed([work], work.path, '')).toEqual([{ ...work, name: 'work' }])
    expect(() => renamed([journal], '/etc', 'x')).toThrow()
  })
  it('never removes the open vault', () => {
    expect(forgotten([journal, work], work.path, journal.path)).toEqual([journal])
    expect(() => forgotten([journal, work], journal.path, journal.path)).toThrow()
  })
})
