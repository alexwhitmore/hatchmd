import { afterEach, describe, expect, it, vi } from 'vitest'
import { fitTextarea } from './autosize.ts'

/**
 * A textarea whose text needs `content` px, in a box `rows` px tall when its
 * height is auto, with `border` px of border in all. Heights set on it are
 * border-box, like the app's fields.
 */
function box(content: number, rows: number, border = 0, start = 'auto') {
  let height = start
  const inner = () => (height === 'auto' ? rows : parseFloat(height) - border)
  return {
    style: {
      get height() {
        return height
      },
      set height(v: string) {
        height = v
      },
    },
    get scrollHeight() {
      return Math.max(content, inner())
    },
    get clientHeight() {
      return inner()
    },
    get offsetHeight() {
      return inner() + border
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('fitTextarea', () => {
  it('grows a one-row title to fit three lines', () => {
    const el = box(96, 32)
    fitTextarea(el)
    expect(el.style.height).toBe('96px')
  })
  it('shrinks again when text is deleted', () => {
    const el = box(32, 32, 0, '96px')
    fitTextarea(el)
    expect(el.style.height).toBe('32px')
  })
  it('never goes under the height of its rows', () => {
    const el = box(20, 40)
    fitTextarea(el)
    expect(el.style.height).toBe('40px')
  })
  it('counts the borders of a border-box field', () => {
    const el = box(100, 40, 2)
    fitTextarea(el)
    expect(el.style.height).toBe('102px')
    expect(el.clientHeight).toBe(100)
  })
  it('leaves the borders out for a content-box field', () => {
    const el = box(100, 40, 2)
    fitTextarea(el, false)
    expect(el.style.height).toBe('100px')
  })
  it('leaves a hidden box at its natural height', () => {
    const el = { style: { height: '80px' }, scrollHeight: 0, offsetHeight: 0, clientHeight: 0 }
    fitTextarea(el)
    expect(el.style.height).toBe('auto')
  })
})

describe('needsAutosize', () => {
  const load = async () => (await import('./autosize.ts')).needsAutosize()
  it('is off where CSS sizes the field itself', async () => {
    vi.stubGlobal('CSS', { supports: (p: string, v: string) => p === 'field-sizing' && v === 'content' })
    expect(await load()).toBe(false)
  })
  it('is on in a browser without field-sizing', async () => {
    vi.stubGlobal('CSS', { supports: () => false })
    expect(await load()).toBe(true)
  })
  it('is on where there is no CSS object at all', async () => {
    expect(await load()).toBe(true)
  })
})
