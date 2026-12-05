import { describe, expect, it } from 'vitest'
import { BOX, listTop, Scroller, scrollTopFor } from './tallScroll.ts'

const view = 800
const total = 5_000_000 * 32

describe('scrolling a list taller than a browser allows', () => {
  it('a short list is left alone', () => {
    expect(listTop(1234, 10_000, view)).toBe(1234)
    expect(scrollTopFor(1234, 10_000, view)).toBe(1234)
  })
  it('both ends are reached, and it never jumps back', () => {
    expect(listTop(0, total, view)).toBe(0)
    expect(listTop(BOX - view, total, view)).toBe(total - view)
    let last = -1
    for (let s = 0; s <= BOX - view; s += 997) {
      const top = listTop(s, total, view)
      expect(top).toBeGreaterThan(last)
      expect(scrollTopFor(top, total, view)).toBeCloseTo(s, 3)
      last = top
    }
  })
  it('the wheel moves pixel for pixel, the scrollbar covers ground', () => {
    const s = new Scroller()
    s.total = total
    s.view = view
    s.moved((BOX - view) / 2, false)
    expect(s.top).toBeCloseTo((total - view) / 2, -3)
    const from = s.top
    s.moved(s.scroll + 120, true)
    expect(s.top).toBe(from + 120)
    s.moved(BOX - view, true)
    expect(s.top).toBe(total - view)
    s.moved(0, true)
    expect(s.top).toBe(0)
  })
  it('resting puts the scrollbar where the list is, without moving the list', () => {
    const s = new Scroller()
    s.total = total
    s.view = view
    s.moved(BOX / 2, false)
    for (let i = 0; i < 50; i++) s.moved(s.scroll - 1000, true)
    const top = Math.round(s.top)
    expect(s.go(s.top)).toBeCloseTo(scrollTopFor(top, total, view), -1)
    expect(s.top).toBe(top)
  })
  it('a slow drag of the scrollbar still covers ground', () => {
    const s = new Scroller()
    s.total = total
    s.view = view
    s.moved(BOX / 2, false)
    for (let i = 0; i < 20; i++) s.moved(s.scroll + 2500, false)
    expect(s.top).toBeCloseTo(listTop(BOX / 2 + 50_000, total, view), 3)
  })
  it('any row can be gone to', () => {
    const s = new Scroller()
    s.total = total
    s.view = view
    for (const row of [0, 1, 99_999, 2_500_000, 4_999_000]) {
      s.go(row * 32)
      expect(s.top).toBe(row * 32)
    }
  })
})
