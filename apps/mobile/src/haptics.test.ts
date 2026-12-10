import { describe, expect, it } from 'vitest'
import { hapticKind, isReorderTarget, isToggle } from './haptics.ts'

const row = { closest: (sel: string) => (sel.includes('.h-tree-row') ? row : null) } as unknown as Element
const image = { closest: () => null } as unknown as Element

describe('hapticKind', () => {
  it('taps a touch long-press and a reorder drag', () => {
    expect(hapticKind({ type: 'contextmenu', pointerType: 'touch', reorder: false, reducedMotion: false })).toBe('impact')
    expect(hapticKind({ type: 'dragstart', pointerType: 'touch', reorder: true, reducedMotion: false })).toBe('impact')
  })
  it('stays quiet for a mouse menu, a drag that is not a reorder, and reduced motion', () => {
    expect(hapticKind({ type: 'contextmenu', pointerType: 'mouse', reorder: false, reducedMotion: false })).toBeNull()
    expect(hapticKind({ type: 'dragstart', pointerType: 'touch', reorder: false, reducedMotion: false })).toBeNull()
    expect(hapticKind({ type: 'contextmenu', pointerType: 'touch', reorder: false, reducedMotion: true })).toBeNull()
    expect(hapticKind({ type: 'dragstart', pointerType: 'touch', reorder: true, reducedMotion: true })).toBeNull()
  })
  it('treats a row or a card as a reorder and an image as not', () => {
    expect(isReorderTarget(row)).toBe(true)
    expect(isReorderTarget(image)).toBe(false)
    expect(isReorderTarget(null)).toBe(false)
  })
  it('taps a switch or a task a finger flips, and nothing a mouse clicks', () => {
    expect(hapticKind({ type: 'click', pointerType: 'touch', reorder: false, toggle: true, reducedMotion: false })).toBe('impact')
    expect(hapticKind({ type: 'click', pointerType: 'mouse', reorder: false, toggle: true, reducedMotion: false })).toBeNull()
    expect(hapticKind({ type: 'click', pointerType: 'touch', reorder: false, toggle: false, reducedMotion: false })).toBeNull()
    expect(hapticKind({ type: 'click', pointerType: 'touch', reorder: false, toggle: true, reducedMotion: true })).toBeNull()
  })
  it('knows a switch from a plain button', () => {
    const sw = { closest: (sel: string) => (sel.includes('switch') ? sw : null), matches: () => false } as unknown as Element
    const off = { closest: () => off, matches: () => true } as unknown as Element
    expect(isToggle(sw)).toBe(true)
    expect(isToggle(off)).toBe(false)
    expect(isToggle(image)).toBe(false)
  })
})
