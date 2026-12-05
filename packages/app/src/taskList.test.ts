import { describe, expect, it } from 'vitest'
import { numberedList } from './taskList.ts'

describe('numberedList', () => {
  it('copies one task as it is', () => {
    expect(numberedList(['  How should migrations work? '])).toBe('How should migrations work?')
  })

  it('numbers several, with later lines under their task', () => {
    expect(numberedList(['How should migrations work?', 'Should plugins own their schema?\nSee the config doc', ''])).toBe(
      '1. How should migrations work?\n2. Should plugins own their schema?\n   See the config doc',
    )
  })
})
