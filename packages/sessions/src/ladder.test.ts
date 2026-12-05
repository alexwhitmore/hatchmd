import { describe, expect, it } from 'vitest'
import { bannedCommand, ladder } from './ladder.ts'

describe('the correction ladder', () => {
  it('finds the command a rule bans', () => {
    expect(bannedCommand('Use pnpm, not npm.')).toBe('npm')
    expect(bannedCommand('Use pnpm instead of npm install.')).toBe('npm')
    expect(bannedCommand('Never run `git push --force` on main.')).toBe('git push --force')
    expect(bannedCommand('Never use git push -f.')).toBe('git push -f')
    expect(bannedCommand("Don't run sudo.")).toBe('sudo')
    expect(bannedCommand('Keep the porch section short, not long.')).toBeNull()
    expect(bannedCommand('Never push to main.')).toBeNull()
  })

  it('offers the strongest fix that fits', () => {
    expect(ladder('Use pnpm, not npm.').level).toBe('guard')
    expect(ladder('Only run the affected tests.').level).toBe('check')
    expect(ladder('Write in plain English.').level).toBe('rule')
  })
})

describe('ladder edge cases', () => {
  it('doesn’t offer to block a backticked command a guard can’t hold', () => {
    expect(bannedCommand('Never run `rm -rf /`')).toBeNull()
  })
})
