import { describe, expect, it } from 'vitest'
import { MIN_HEIGHT, MIN_WIDTH, openingBounds } from './windowState.ts'

const main = { x: 0, y: 30, width: 1280, height: 720 }
const second = { x: 1280, y: 0, width: 1920, height: 1080 }

describe('openingBounds', () => {
  it('fits the first window to the screen', () => {
    expect(openingBounds(undefined, [main], main)).toEqual({ width: 1203, height: 677 })
    expect(openingBounds(undefined, [second], second)).toEqual({ width: 1320, height: 880 })
  })
  it('keeps a saved window where it was', () => {
    const b = { width: 1000, height: 600, x: 1400, y: 100 }
    expect(openingBounds(b, [main, second], main)).toEqual(b)
  })
  it('widens one saved smaller than the minimum, staying on screen', () => {
    expect(openingBounds({ width: 380, height: 300, x: 900, y: 500 }, [main], main)).toEqual({ width: MIN_WIDTH, height: MIN_HEIGHT, x: 760, y: 330 })
  })
  it('shrinks one bigger than the screen', () => {
    expect(openingBounds({ width: 1900, height: 1000, x: 0, y: 0 }, [main], main)).toEqual({ width: 1280, height: 720, x: 0, y: 30 })
  })
  it('centers on the main screen when its own is gone', () => {
    expect(openingBounds({ width: 1000, height: 600, x: 1400, y: 100 }, [main], main)).toEqual({ width: 1000, height: 600 })
  })
  it('ignores a broken entry', () => {
    expect(openingBounds({ width: NaN, height: 600 }, [main], main)).toEqual({ width: 1203, height: 677 })
  })
})
