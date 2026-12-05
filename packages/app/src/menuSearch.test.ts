import { describe, expect, it } from 'vitest'
import { menuMatches } from './components/ui.tsx'

const item = (label: string, keywords?: string) => ({ label, keywords, onSelect() {} })

describe('menu search', () => {
  it('matches the start of any word, in any order', () => {
    expect(menuMatches(item('Export as PDF'), 'pdf')).toBe(true)
    expect(menuMatches(item('Export as PDF'), 'pdf exp')).toBe(true)
    expect(menuMatches(item('Export as PDF'), 'port')).toBe(false)
  })
  it('finds a row by its keywords', () => {
    expect(menuMatches(item('Move to', 'folder file'), 'fold')).toBe(true)
  })
  it('ignores case and extra spaces', () => {
    expect(menuMatches(item('Copy as Markdown'), '  MARK  ')).toBe(true)
  })
})
