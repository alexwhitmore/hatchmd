import { describe, expect, it } from 'vitest'
import { dedent } from './element.ts'

describe('<hatch-editor> starting text', () => {
  it('takes off the indent the page was written with', () => {
    expect(dedent('\n    # Hi\n\n    Some text\n      - nested\n  ')).toBe('# Hi\n\nSome text\n  - nested\n')
  })
  it('ignores a first line written right after the opening tag', () => {
    expect(dedent('# Hi\n\n  Some text\n  ')).toBe('# Hi\n\nSome text\n')
  })
  it('is empty for an empty tag', () => {
    expect(dedent('\n   \n  ')).toBe('')
  })
})
