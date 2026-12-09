import { describe, expect, it } from 'vitest'
import { caretDelta } from './caretScroll.ts'

describe('caretDelta', () => {
  const view = { top: 80, bottom: 500 }
  it('leaves a caret that is already on screen', () => {
    expect(caretDelta({ top: 200, bottom: 220 }, view)).toBe(0)
  })
  it('scrolls down when the caret is under the keyboard', () => {
    expect(caretDelta({ top: 520, bottom: 540 }, view)).toBe(52)
  })
  it('scrolls up when the caret is under the notch', () => {
    expect(caretDelta({ top: 40, bottom: 60 }, view)).toBe(-52)
  })
})
