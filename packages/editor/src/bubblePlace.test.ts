import { describe, expect, it } from 'vitest'
import { bubblePlacement } from './bubblePlace.ts'

const view = { top: 59, bottom: 500, left: 0, right: 390 }
const box = { left: 40, right: 120, top: 200, bottom: 220 }

describe('bubblePlacement', () => {
  it('sits above the selection when the keyboard is closed', () => {
    const p = bubblePlacement({ from: box, to: box, width: 180, height: 40, view, ai: false, keyboardOpen: false })
    expect(p.top).toBe(152)
    expect(p.left).toBe(8)
  })
  it('sits below the selection when there is no room above', () => {
    const high = { ...box, top: 70, bottom: 90 }
    const p = bubblePlacement({ from: high, to: high, width: 180, height: 40, view, ai: false, keyboardOpen: false })
    expect(p.top).toBe(98)
  })
  it('prefers below for Ask AI when the keyboard is closed', () => {
    const p = bubblePlacement({ from: box, to: box, width: 180, height: 40, view, ai: true, keyboardOpen: false })
    expect(p.top).toBe(228)
  })
  it('docks on the keyboard and stays put as the caret moves', () => {
    const low = { ...box, top: 420, bottom: 440 }
    const a = bubblePlacement({ from: box, to: box, width: 180, height: 40, view, ai: false, keyboardOpen: true })
    const b = bubblePlacement({ from: low, to: low, width: 180, height: 40, view, ai: true, keyboardOpen: true })
    expect(a).toEqual({ left: 105, top: 452 })
    expect(b).toEqual(a)
  })
})
