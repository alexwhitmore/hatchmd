import { afterEach, describe, expect, it, vi } from 'vitest'
import { lockScroll } from './scrollLock.ts'

// No DOM in the unit environment: a tiny stand-in with just what scrollLock reads
class FakeNode {
  parentElement: FakeNode | null = null
  scrollTop = 0
  clientHeight = 100
  scrollHeight = 100
  scrollLeft = 0
  clientWidth = 100
  scrollWidth = 100
  overflowY = 'visible'
  constructor(parent: FakeNode | null = null) {
    this.parentElement = parent
  }
  contains(n: FakeNode | null): boolean {
    for (let x = n; x; x = x.parentElement) if (x === this) return true
    return false
  }
  closest() {
    return null
  }
}

function setup() {
  const listeners: Record<string, ((e: unknown) => void)[]> = {}
  const add = (type: string, fn: (e: unknown) => void) => (listeners[type] ??= []).push(fn)
  vi.stubGlobal('Node', FakeNode)
  vi.stubGlobal('document', { addEventListener: add, removeEventListener: () => {} })
  vi.stubGlobal('window', { addEventListener: add, removeEventListener: () => {} })
  vi.stubGlobal('getComputedStyle', (el: FakeNode) => ({ overflowY: el.overflowY, overflowX: 'visible' }))
  const key = (target: FakeNode, k: string, extra: Record<string, unknown> = {}) => {
    const e = { key: k, target, defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, preventDefault: vi.fn(), ...extra }
    for (const fn of listeners.keydown ?? []) fn(e)
    return e
  }
  return { key }
}

afterEach(() => vi.unstubAllGlobals())

describe('scroll lock keys', () => {
  it('cancels scrolling keys outside the open menu', () => {
    const { key } = setup()
    const menu = new FakeNode()
    const unlock = lockScroll(menu as unknown as HTMLElement)
    expect(key(new FakeNode(), 'ArrowDown').preventDefault).toHaveBeenCalled()
    unlock()
  })
  it('lets a key through inside a menu that can still scroll that way', () => {
    const { key } = setup()
    const menu = new FakeNode()
    menu.overflowY = 'auto'
    menu.scrollHeight = 400
    const item = new FakeNode(menu)
    const unlock = lockScroll(menu as unknown as HTMLElement)
    expect(key(item, 'ArrowDown').preventDefault).not.toHaveBeenCalled()
    expect(key(item, 'PageDown').preventDefault).not.toHaveBeenCalled()
    // At the top, there is nowhere to go up: the page must not move instead
    expect(key(item, 'ArrowUp').preventDefault).toHaveBeenCalled()
    menu.scrollTop = 300
    expect(key(item, 'ArrowDown').preventDefault).toHaveBeenCalled()
    expect(key(item, 'ArrowUp').preventDefault).not.toHaveBeenCalled()
    unlock()
  })
  it('still cancels keys inside a menu with nothing to scroll', () => {
    const { key } = setup()
    const menu = new FakeNode()
    const unlock = lockScroll(menu as unknown as HTMLElement)
    expect(key(new FakeNode(menu), 'ArrowDown').preventDefault).toHaveBeenCalled()
    unlock()
  })
})
