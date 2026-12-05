import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activeHeading, headingIds, trackHeadings, uniqueHeadingId } from './index.ts'

describe('headingIds', () => {
  it('numbers repeats the way published sites do', () => {
    const id = headingIds()
    expect(['Notes', 'Setup', 'Notes', 'notes!', ''].map((t) => id(t))).toEqual(['notes', 'setup', 'notes-1', 'notes-2', 'section'])
  })

  it('shares a count across calls', () => {
    const seen = new Map<string, number>()
    uniqueHeadingId('Intro', seen)
    expect(uniqueHeadingId('Intro', seen)).toBe('intro-1')
  })
})

/** A page `height` tall, its headings at `at` (page coordinates), seen through a view `view` tall scrolled to `top` */
function page(at: number[], height: number, view: number, top: number) {
  return { tops: at.map((y) => y - top), box: { scrollTop: top, clientHeight: view, scrollHeight: height } }
}

describe('activeHeading', () => {
  const LINE = 140
  const pick = (at: number[], height: number, view: number, top: number) => {
    const p = page(at, height, view, top)
    return activeHeading(p.tops, LINE, p.box)
  }

  it('has nothing to mark with no headings', () => {
    expect(activeHeading([], LINE, { scrollTop: 0, clientHeight: 800, scrollHeight: 4000 })).toBe(-1)
  })

  it('marks the first heading at the top, even before it reaches the line', () => {
    expect(pick([300, 1500, 2700], 4000, 800, 0)).toBe(0)
  })

  it('marks the last heading at or above the reading line', () => {
    expect(pick([100, 1500, 2700], 4000, 800, 1400)).toBe(1)
    expect(pick([100, 1500, 2700], 4000, 800, 1360)).toBe(1)
    expect(pick([100, 1500, 2700], 4000, 800, 1359)).toBe(0)
  })

  it('marks the last heading once the page cannot scroll further, however short its section', () => {
    // "Notes" at 3900 on a 4000px page: it never gets near the top
    const at = [100, 1500, 2700, 3700, 3900]
    expect(pick(at, 4000, 800, 3200)).toBe(4)
    // Rounding at some zoom levels stops a pixel short
    expect(pick(at, 4000, 800, 3198.5)).toBe(4)
  })

  it('gives each short section at the end a turn on the way down', () => {
    // Raised beds, Layout, Materials, What goes where, Notes: the last two can't reach the line
    const at = [0, 900, 1800, 3500, 3700]
    const seen = new Set<number>()
    let last = 0
    for (let top = 0; top <= 3200; top += 10) {
      const i = pick(at, 4000, 800, top)
      expect(i).toBeGreaterThanOrEqual(last)
      last = i
      seen.add(i)
    }
    expect([...seen]).toEqual([0, 1, 2, 3, 4])
    expect(pick(at, 4000, 800, 3200)).toBe(4)
  })

  it("doesn't jump ahead when the end is still far away", () => {
    const at = [0, 900, 1800, 3500, 3700]
    expect(pick(at, 4000, 800, 2000)).toBe(2)
  })

  it('keeps the first heading at the top of a page that scrolls only a few pixels', () => {
    const at = [100, 300, 400, 500, 600, 700]
    expect(pick(at, 808, 800, 0)).toBe(0)
    expect(pick(at, 808, 800, 8)).toBe(5)
  })

  it('gives a heading that only reaches the line near the end its turn first', () => {
    const at = [0, 1000, 2130, 2400, 2600]
    const seen = new Set<number>()
    for (let top = 0; top <= 2000; top += 5) seen.add(pick(at, 2800, 800, top))
    expect([...seen]).toEqual([0, 1, 2, 3, 4])
  })

  it('leaves a page that does not scroll on its first heading', () => {
    expect(pick([0, 200, 400], 700, 800, 0)).toBe(0)
  })

  it('works when every heading sits near the end of a page that scrolls a little', () => {
    const at = [500, 600, 700]
    expect(pick(at, 900, 800, 0)).toBe(0)
    expect(pick(at, 900, 800, 100)).toBe(2)
  })
})

describe('trackHeadings', () => {
  type Listener = (e: { key?: string }) => void
  /** A scroller with headings at page offsets `at`, `height` tall and `view` high */
  function fakeScroller(at: number[], height: number, view: number) {
    const on = new Map<string, Set<Listener>>()
    const s = {
      scrollTop: 0,
      clientHeight: view,
      scrollHeight: height,
      getBoundingClientRect: () => ({ top: 50 }),
      addEventListener: (t: string, f: Listener) => (on.get(t) ?? on.set(t, new Set()).get(t)!).add(f),
      removeEventListener: (t: string, f: Listener) => on.get(t)?.delete(f),
      fire: (t: string, e: { key?: string } = {}) => on.get(t)?.forEach((f) => f(e)),
      listeners: () => [...on.values()].reduce((n, x) => n + x.size, 0),
    }
    const heads = at.map((y) => ({ getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 50 + y - s.scrollTop }) }))
    return { s, heads }
  }
  let frames: (() => void)[] = []
  const flush = () => {
    const f = frames
    frames = []
    for (const x of f) x()
  }
  beforeEach(() => {
    frames = []
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f))
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })
  afterEach(() => vi.unstubAllGlobals())

  const make = (at: number[]) => {
    const { s, heads } = fakeScroller(at, 4000, 800)
    const changes: number[] = []
    const t = trackHeadings({ scroller: s as unknown as HTMLElement, headings: () => heads as unknown as Element[], onChange: (i) => changes.push(i) })
    return { s, t, changes }
  }

  it('reports the start, then only changes, once a frame', () => {
    const { s, t, changes } = make([0, 1500, 2700])
    expect(changes).toEqual([0])
    s.scrollTop = 1400
    s.fire('scroll')
    s.fire('scroll')
    expect(frames.length).toBe(1)
    flush()
    s.scrollTop = 1450
    s.fire('scroll')
    flush()
    expect(changes).toEqual([0, 1])
    expect(t.current()).toBe(1)
  })

  it('marks the last heading at the bottom', () => {
    const { s, changes } = make([0, 1500, 3600, 3800])
    s.scrollTop = 3200
    s.fire('scroll')
    flush()
    expect(changes.at(-1)).toBe(3)
  })

  it('keeps a heading jumped to while the jump scrolls, then lets go on the next scroll', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { s, t, changes } = make([0, 1500, 3600, 3800])
    t.pin(2)
    // The jump lands at the bottom, where the last heading would win
    s.scrollTop = 3200
    s.fire('scroll')
    flush()
    expect(changes.at(-1)).toBe(2)
    vi.advanceTimersByTime(300)
    flush()
    expect(t.current()).toBe(2)
    // Any later scroll is someone else's: at the end, the last heading again
    s.fire('scroll')
    flush()
    expect(t.current()).toBe(3)
    vi.useRealTimers()
  })

  it('lets go of a pin at once on a wheel', () => {
    const { s, t } = make([0, 1500, 3600, 3800])
    t.pin(2)
    s.scrollTop = 3200
    s.fire('wheel')
    flush()
    expect(t.current()).toBe(3)
  })

  it('lets go of a pin when its heading is off screen', () => {
    const { s, t } = make([0, 1500, 2700])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    t.pin(0)
    // Still on its way there: held
    s.scrollTop = 1400
    t.update()
    flush()
    expect(t.current()).toBe(0)
    // The jump is over and it's out of sight (a find, an undo moved the page)
    vi.advanceTimersByTime(300)
    t.update()
    flush()
    expect(t.current()).toBe(1)
    vi.useRealTimers()
  })

  it('passes over headings that are missing or hidden', () => {
    const { s, heads } = fakeScroller([0, 400, 1500], 4000, 800)
    heads[1]!.getClientRects = () => []
    const changes: number[] = []
    trackHeadings({ scroller: s as unknown as HTMLElement, headings: () => [heads[0], null, heads[1], heads[2]] as unknown as Element[], onChange: (i) => changes.push(i) })
    s.scrollTop = 600
    s.fire('scroll')
    flush()
    expect(changes).toEqual([0])
  })

  it('lets go of everything it listened to', () => {
    const { s, t } = make([0, 1500])
    t.dispose()
    expect(s.listeners()).toBe(0)
  })
})
