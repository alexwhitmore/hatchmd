import { activeHeading } from './active.ts'

/** What `trackHeadings` follows, and who it tells */
export interface TrackOptions {
  /** What scrolls: an element, or `window` for the whole page */
  scroller: HTMLElement | Window
  /** The headings, in page order. Read on every check, so it can follow edits. Missing or hidden ones (in a folded section) are passed over */
  headings: () => readonly (Element | null | undefined)[]
  /** The reading line, in pixels below the top of the scroller. Default 140 */
  line?: number
  /** Told the current heading's index (-1 with none) when it changes, and once at the start */
  onChange: (index: number) => void
}

/** A running `trackHeadings`: check again, pin a heading, or stop */
export interface HeadingTracker {
  /** Check again now (after headings change, say). Checks on scroll and resize happen by themselves */
  update(): void
  /** Mark this heading, after a jump to it, until the page scrolls again or the heading leaves the screen */
  pin(index: number): void
  /** The heading marked now */
  current(): number
  dispose(): void
}

/** A jump's own scrolling is over once the page has been still this long */
const SETTLE_MS = 200

/**
 * Keeps track of which heading you're reading as `scroller` scrolls, with the
 * rules in `activeHeading`. Checks at most once a frame, and only calls
 * `onChange` when the answer changes.
 */
export function trackHeadings(o: TrackOptions): HeadingTracker {
  const line = o.line ?? 140
  const win = typeof window !== 'undefined' && o.scroller === window
  let current = -2
  let pinned = -1
  // While a jump scrolls there, scrolling doesn't let go of its pin
  let settling = false
  let settle: ReturnType<typeof setTimeout> | undefined
  let frame = 0

  const box = () => (win ? (document.scrollingElement ?? document.documentElement) : (o.scroller as HTMLElement))
  const set = (i: number) => {
    if (i === current) return
    current = i
    o.onChange(i)
  }
  const check = () => {
    frame = 0
    const heads = o.headings()
    const top = win ? 0 : (o.scroller as HTMLElement).getBoundingClientRect().top
    // Only headings on the page: a missing one, or one hidden in a folded section, never takes the mark
    const shown: number[] = []
    const tops: number[] = []
    heads.forEach((h, i) => {
      if (!h || !h.getClientRects().length) return
      shown.push(i)
      tops.push(h.getBoundingClientRect().top - top)
    })
    if (pinned >= 0) {
      const k = shown.indexOf(pinned)
      // Held while the jump scrolls there, then while it's on screen
      if (k >= 0 && (settling || (tops[k]! >= -1 && tops[k]! < box().clientHeight))) return set(pinned)
      pinned = -1
    }
    const r = activeHeading(tops, line, box())
    set(r < 0 ? -1 : shown[r]!)
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(check)
  }
  const settleSoon = () => {
    clearTimeout(settle)
    settle = setTimeout(() => (settling = false), SETTLE_MS)
  }
  const onScroll = () => {
    if (settling) settleSoon()
    else pinned = -1
    schedule()
  }
  // A wheel or a swipe is someone scrolling, even mid-jump
  const release = () => {
    if (pinned < 0) return
    pinned = -1
    settling = false
    schedule()
  }
  const resize = typeof ResizeObserver !== 'undefined' && !win ? new ResizeObserver(schedule) : null

  o.scroller.addEventListener('scroll', onScroll, { passive: true })
  o.scroller.addEventListener('wheel', release, { passive: true })
  o.scroller.addEventListener('touchmove', release, { passive: true })
  window.addEventListener('resize', schedule)
  resize?.observe(o.scroller as HTMLElement)
  check()

  return {
    update: schedule,
    pin(i) {
      pinned = i
      settling = true
      settleSoon()
      cancelAnimationFrame(frame)
      frame = 0
      set(i)
    },
    current: () => current,
    dispose() {
      cancelAnimationFrame(frame)
      clearTimeout(settle)
      o.scroller.removeEventListener('scroll', onScroll)
      o.scroller.removeEventListener('wheel', release)
      o.scroller.removeEventListener('touchmove', release)
      window.removeEventListener('resize', schedule)
      resize?.disconnect()
    },
  }
}
