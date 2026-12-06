import { describe, expect, it } from 'vitest'
import { text } from './input.ts'

describe('text', () => {
  it('treats files, lists and objects as empty', () => {
    expect(text(new File(['x'], 'cv.pdf'))).toBe('')
    expect(text(['a', 'b'])).toBe('')
    expect(text({ toString: () => 'sneaky' })).toBe('')
    expect(text(undefined)).toBe('')
    expect(text(null)).toBe('')
  })
})
