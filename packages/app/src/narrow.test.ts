import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchNarrow } from './narrow.ts'
import type { Store } from './store.ts'

let onResize = () => {}
vi.stubGlobal('addEventListener', (_: string, fn: () => void) => (onResize = fn))
vi.stubGlobal('removeEventListener', () => (onResize = () => {}))
const focusIn = (panel: boolean) => vi.stubGlobal('document', { activeElement: { closest: () => (panel ? {} : null) } })
const resize = (width: number) => {
  vi.stubGlobal('innerWidth', width)
  onResize()
}

function setup(saved: Record<string, unknown>) {
  focusIn(false)
  resize(1200)
  const store = {
    state: { sidebarOpen: true, panel: 'outline:outline' as string | null },
    platform: { settings: { get: (k: string, f: unknown) => saved[k] ?? f } },
    // No feature turned off: every panel shows
    features: { shows: (p: string | null) => !!p },
    set(patch: object) {
      Object.assign(this.state, patch)
    },
  }
  const stop = watchNarrow(store as unknown as Store)
  return { state: store.state, stop }
}
let stop = () => {}
afterEach(() => {
  stop()
})

describe('watchNarrow', () => {
  it('closes both sides when the window gets narrow, and brings them back', () => {
    const t = setup({ panel: 'outline:outline' })
    stop = t.stop
    resize(600)
    expect(t.state).toEqual({ sidebarOpen: false, panel: null })
    resize(1200)
    expect(t.state).toEqual({ sidebarOpen: true, panel: 'outline:outline' })
  })
  it('brings back a panel saved under its old name as the one it became', () => {
    const t = setup({ panel: 'git-backup:history' })
    stop = t.stop
    resize(600)
    resize(1200)
    expect(t.state.panel).toBe('history:history')
  })
  it('leaves a side alone while the window stays on one side of the line', () => {
    const t = setup({})
    stop = t.stop
    resize(900)
    expect(t.state).toEqual({ sidebarOpen: true, panel: 'outline:outline' })
    resize(600)
    t.state.sidebarOpen = true
    resize(560)
    expect(t.state.sidebarOpen).toBe(true)
  })
  it('keeps a panel that has focus', () => {
    const t = setup({})
    stop = t.stop
    focusIn(true)
    resize(600)
    expect(t.state).toEqual({ sidebarOpen: false, panel: 'outline:outline' })
  })
})
