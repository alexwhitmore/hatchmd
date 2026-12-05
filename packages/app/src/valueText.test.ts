import { describe, expect, it } from 'vitest'
import { valueText } from './valueText.ts'

describe('valueText', () => {
  it('shows plain values as they are', () => {
    expect(valueText('Alex')).toBe('Alex')
    expect(valueText(3)).toBe('3')
    expect(valueText(false)).toBe('false')
    expect(valueText(null)).toBe('')
  })

  it('shows nested values as JSON, not [object Object]', () => {
    expect(valueText({ name: 'Alex' })).toBe('{"name":"Alex"}')
    expect(valueText(['a', { b: 1 }])).toBe('a, {"b":1}')
  })
})
