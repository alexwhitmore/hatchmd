import { describe, expect, it } from 'vitest'
import { retitle, titleHeading } from './note.ts'

describe('a heading that repeats the title', () => {
  it('is split off when it names the note', () => {
    expect(titleHeading('# Pricing notes\n\nFree for one person.\n', 'Pricing notes')).toEqual({ head: '# Pricing notes\n\n', rest: 'Free for one person.\n' })
    expect(titleHeading('#  pricing   NOTES ##\nText', 'Pricing notes').rest).toBe('Text')
  })
  it('stays when it says something else, or is not the first line', () => {
    expect(titleHeading('# Prices\n\nText', 'Pricing notes').head).toBe('')
    expect(titleHeading('Intro\n# Pricing notes\n', 'Pricing notes').head).toBe('')
    expect(titleHeading('## Pricing notes\n', 'Pricing notes').head).toBe('')
  })
  it('takes the new name on a rename, under the properties', () => {
    expect(retitle('---\nstatus: draft\n---\n\n# Old\n\nBody\n', 'Old', 'New')).toBe('---\nstatus: draft\n---\n\n# New\n\nBody\n')
    expect(retitle('# Old', 'Old', 'New')).toBe('# New\n')
    expect(retitle('# Other\n\nBody', 'Old', 'New')).toBeNull()
  })
})
