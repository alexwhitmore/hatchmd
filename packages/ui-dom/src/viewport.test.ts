import { afterEach, describe, expect, it, vi } from 'vitest'
import { installKeyboardWatch, keyboardState, reportKeyboard, visibleViewport } from './viewport.ts'

const noop = () => {}

/** A phone `h` px tall with a keyboard `kb` px tall, laid over the window (iOS Safari) unless `resizes` */
function phone(h: number, kb: number, o: { offsetTop?: number; scale?: number; touch?: boolean; resizes?: boolean; focus?: object | null } = {}) {
  vi.stubGlobal('innerHeight', o.resizes ? h - kb : h)
  vi.stubGlobal('innerWidth', 390)
  vi.stubGlobal('visualViewport', { offsetTop: o.offsetTop ?? 0, offsetLeft: 0, height: h - kb, width: 390, scale: o.scale ?? 1, addEventListener: noop, removeEventListener: noop })
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('coarse') ? (o.touch ?? true) : false }))
  vi.stubGlobal('addEventListener', noop)
  vi.stubGlobal('removeEventListener', noop)
  vi.stubGlobal('document', { activeElement: o.focus === undefined ? { isContentEditable: true, tagName: 'DIV' } : o.focus, addEventListener: noop, removeEventListener: noop })
}

/** Enough of an element for the watch: its dataset and inline custom properties */
function fakeRoot() {
  const props = new Map<string, string>()
  return {
    dataset: {} as Record<string, string>,
    style: { getPropertyValue: (n: string) => props.get(n) ?? '', setProperty: (n: string, v: string) => props.set(n, v), removeProperty: (n: string) => props.delete(n) },
  }
}

afterEach(() => {
  reportKeyboard(null)
  vi.unstubAllGlobals()
})

describe('visibleViewport', () => {
  // A field has focus in these, so the keyboard is up and the strip above it (28px) is kept clear too
  it('keeps the whole window with no keyboard', () => {
    phone(800, 0, { focus: null })
    expect(visibleViewport()).toMatchObject({ top: 0, bottom: 800 })
  })
  it('stops at the top of a keyboard laid over the window', () => {
    phone(800, 340)
    expect(visibleViewport()).toEqual({ top: 0, bottom: 460 - 28, left: 0, right: 390 })
  })
  it('follows the visible area when the page pans under the keyboard', () => {
    phone(800, 340, { offsetTop: 120 })
    expect(visibleViewport()).toMatchObject({ top: 120, bottom: 580 - 28 })
  })
  it('is the window where the keyboard shrinks the window', () => {
    phone(800, 340, { resizes: true })
    expect(visibleViewport()).toMatchObject({ top: 0, bottom: 460 - 28 })
  })
  it('stays clear of the notch and the home bar', () => {
    phone(800, 0, { focus: null })
    const insets: Record<string, string> = { '--h-safe-top': '59px', '--h-safe-bottom': '34px', '--h-safe-left': '0px', '--h-safe-right': '0px' }
    vi.stubGlobal('document', { activeElement: null, documentElement: {} })
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (n: string) => insets[n] ?? '' }))
    expect(visibleViewport()).toEqual({ top: 59, bottom: 766, left: 0, right: 390 })
    // With the keyboard up, its top is the edge, not the home bar under it
    phone(800, 340)
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (n: string) => insets[n] ?? '' }))
    vi.stubGlobal('document', { activeElement: null, documentElement: {} })
    expect(visibleViewport()).toMatchObject({ top: 59, bottom: 460 })
  })
  it('ignores a pinch zoom', () => {
    phone(800, 400, { scale: 2 })
    expect(visibleViewport()).toMatchObject({ top: 0, bottom: 800 - 28 })
  })
})

describe('keyboardState', () => {
  it('is open while a field has focus on a touch screen, with the part it covers', () => {
    phone(800, 340)
    expect(keyboardState()).toEqual({ open: true, cover: 340 })
  })
  it('covers nothing where the window shrinks for it', () => {
    phone(800, 340, { resizes: true })
    expect(keyboardState()).toEqual({ open: true, cover: 0 })
  })
  it('is closed with nothing to type in, on a checkbox, or with a mouse', () => {
    phone(800, 0, { focus: null })
    expect(keyboardState().open).toBe(false)
    phone(800, 0, { focus: { tagName: 'INPUT', type: 'checkbox' } })
    expect(keyboardState().open).toBe(false)
    phone(800, 340, { touch: false })
    expect(keyboardState().open).toBe(false)
  })
  it('is open in a text field', () => {
    phone(800, 340, { focus: { tagName: 'INPUT', type: 'search' } })
    expect(keyboardState().open).toBe(true)
  })
  it('uses a shell keyboard when the visual viewport does not move', () => {
    phone(800, 0)
    reportKeyboard(340)
    expect(keyboardState()).toEqual({ open: true, cover: 340 })
    expect(visibleViewport()).toMatchObject({ top: 0, bottom: 460 - 28 })
  })
  it('ignores the shell height when the visual viewport already shows the gap', () => {
    phone(800, 300)
    reportKeyboard(340)
    expect(keyboardState()).toEqual({ open: true, cover: 300 })
  })
  it('ignores the shell height when the window already shrank', () => {
    phone(800, 340, { resizes: true })
    reportKeyboard(340)
    expect(keyboardState()).toEqual({ open: true, cover: 0 })
  })
  it('stays closed for a mouse even when the shell reports a keyboard', () => {
    phone(800, 0, { touch: false })
    reportKeyboard(340)
    expect(keyboardState()).toEqual({ open: false, cover: 0 })
  })
  it('marks the root for the styles, and cleans up', () => {
    phone(800, 340)
    const root = fakeRoot()
    const off = installKeyboardWatch(root as unknown as HTMLElement)
    expect(root.dataset.keyboard).toBe('open')
    expect(root.style.getPropertyValue('--h-keyboard')).toBe('340px')
    expect(root.style.getPropertyValue('--h-visible-h')).toBe('432px')
    off()
    expect(root.dataset.keyboard).toBeUndefined()
    expect(root.style.getPropertyValue('--h-keyboard')).toBe('')
  })
})
