import { afterEach, describe, expect, it, vi } from 'vitest'
import { installInputModality, pressedControl } from './modality.ts'

type Listener = (e: { target: unknown }) => void

/** A document that keeps its listeners, so a test can press a key or the pointer */
function page() {
  const on = new Map<string, Listener>()
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: Listener) => on.set(type, fn),
    removeEventListener: (type: string) => on.delete(type),
  })
  const root = { dataset: {} as Record<string, string> }
  const stop = installInputModality(root as unknown as HTMLElement)
  return { root, stop, fire: (type: string, target: unknown = null) => on.get(type)?.({ target }) }
}

/** An element inside the button `button`, as far as `closest` goes */
const inside = (button: object | null) => ({ closest: () => button })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('installInputModality', () => {
  it('marks the root with how the person is working', () => {
    const p = page()
    p.fire('keydown')
    expect(p.root.dataset.input).toBe('keyboard')
    p.fire('pointerdown', inside(null))
    expect(p.root.dataset.input).toBe('pointer')
    p.stop()
    expect(p.root.dataset.input).toBeUndefined()
  })
})

describe('pressedControl', () => {
  it('is the button under the last press, which Safari on a Mac leaves unfocused', () => {
    const p = page()
    const button = { tagName: 'BUTTON' }
    p.fire('pointerdown', inside(button))
    expect(pressedControl()).toBe(button)
    p.stop()
  })
  it('is nothing after a press on no control', () => {
    const p = page()
    p.fire('pointerdown', inside({ tagName: 'BUTTON' }))
    p.fire('pointerdown', inside(null))
    expect(pressedControl()).toBeNull()
    p.stop()
  })
  it('is forgotten once a key is pressed, so a shortcut never returns focus to an old click', () => {
    const p = page()
    p.fire('pointerdown', inside({ tagName: 'BUTTON' }))
    p.fire('keydown')
    expect(pressedControl()).toBeNull()
    p.stop()
  })
  it('copes with a press whose target is not an element', () => {
    const p = page()
    p.fire('pointerdown', {})
    expect(pressedControl()).toBeNull()
    p.stop()
  })
})
