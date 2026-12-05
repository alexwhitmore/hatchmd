import { describe, expect, it } from 'vitest'
import { isImeKey } from './ime.ts'

describe('isImeKey', () => {
  it('lets a plain Enter through', () => {
    expect(isImeKey({ isComposing: false, keyCode: 13 })).toBe(false)
  })
  it('holds a key pressed while composing (Chrome, Firefox)', () => {
    expect(isImeKey({ isComposing: true, keyCode: 229 })).toBe(true)
    expect(isImeKey({ isComposing: true, keyCode: 13 })).toBe(true)
  })
  it('holds the Enter that confirms a candidate in Safari, sent after the composition ended', () => {
    expect(isImeKey({ isComposing: false, keyCode: 229 })).toBe(true)
  })
  it('reads a React event through its native one', () => {
    expect(isImeKey({ keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false)
    expect(isImeKey({ keyCode: 13, nativeEvent: { isComposing: true, keyCode: 13 } })).toBe(true)
    expect(isImeKey({ keyCode: 229, nativeEvent: { isComposing: false, keyCode: 229 } })).toBe(true)
  })
  it('lets through an event that says nothing either way', () => {
    expect(isImeKey({})).toBe(false)
  })
})
