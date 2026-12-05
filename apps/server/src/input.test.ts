import { describe, expect, it } from 'vitest'
import { text } from './input.ts'

describe('text', () => {
  it('keeps text and plain values', () => {
    expect(text('a@b.co')).toBe('a@b.co')
    expect(text(42)).toBe('42')
    expect(text(true)).toBe('true')
  })

  it('treats files, lists and objects as empty', () => {
    expect(text(new File(['x'], 'cv.pdf'))).toBe('')
    expect(text(['a', 'b'])).toBe('')
    expect(text({ toString: () => 'sneaky' })).toBe('')
    expect(text(undefined)).toBe('')
    expect(text(null)).toBe('')
  })
})
