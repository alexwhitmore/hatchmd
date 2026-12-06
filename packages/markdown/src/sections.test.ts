import { describe, expect, it } from 'vitest'
import { addToSection } from './sections.ts'

describe('addToSection', () => {
  it('adds at the end of the section, before the next heading of its level', () => {
    expect(addToSection('# Day\n\n## Reading\n\n- Old\n\n### Deep\n\n- x\n\n## Tasks\n', 'Reading', '- New').text).toBe('# Day\n\n## Reading\n\n- Old\n\n### Deep\n\n- x\n\n- New\n\n## Tasks\n')
  })

  it('adds a missing heading at the end, and to an empty note without blank lines first', () => {
    expect(addToSection('# Day\n', 'Reading', '- New')).toEqual({ text: '# Day\n\n## Reading\n\n- New\n', created: true })
    expect(addToSection('', 'Reading', '- New').text).toBe('## Reading\n\n- New\n')
  })

  it('never reads properties or code as headings', () => {
    const note = '---\n# Reading\ntags: [a]\n---\n# Day\n\n````md\n```\n## Reading\n````\n'
    expect(addToSection(note, 'Reading', '- New').text).toBe(`${note}\n## Reading\n\n- New\n`)
  })

  it('keeps Windows line endings', () => {
    expect(addToSection('# Day\r\n\r\n## Reading\r\n\r\n- Old\r\n', 'Reading', '- New').text).toBe('# Day\r\n\r\n## Reading\r\n\r\n- Old\r\n\r\n- New\r\n')
  })
})
