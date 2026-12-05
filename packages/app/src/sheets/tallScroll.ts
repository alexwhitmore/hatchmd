/**
 * Scrolling past what a browser can hold. No element can be taller than about
 * 17 million pixels in Firefox and 33 million in Chrome, which is about 550,000
 * and 1,048,000 rows, and the rows past that could never be reached.
 *
 * So a taller list scrolls in a box of a fixed height. Near both ends a pixel of
 * scrolling is a pixel of list. In between, the scrollbar covers more ground,
 * and the wheel still moves one pixel at a time (see `Scroller`).
 */
export const BOX = 4_000_000
const EDGE = 500_000

/** How far down the list a scroll position is. `total` and `view` in pixels */
export function listTop(scroll: number, total: number, view: number): number {
  if (total <= BOX) return scroll
  const s = BOX - view
  const t = total - view
  if (scroll <= EDGE) return Math.max(0, scroll)
  if (scroll >= s - EDGE) return Math.min(t, t - (s - scroll))
  return EDGE + ((scroll - EDGE) / (s - 2 * EDGE)) * (t - 2 * EDGE)
}

/** The scroll position for a place in the list */
export function scrollTopFor(top: number, total: number, view: number): number {
  if (total <= BOX) return top
  const s = BOX - view
  const t = total - view
  if (top <= EDGE) return Math.max(0, top)
  if (top >= t - EDGE) return Math.min(s, s - (t - top))
  return EDGE + ((top - EDGE) / (t - 2 * EDGE)) * (s - 2 * EDGE)
}

/** Keeps the place in a list as its box scrolls */
export class Scroller {
  /** Pixels down the list */
  top = 0
  /** Where the box was scrolled to then */
  scroll = 0
  total = 0
  view = 0

  get boxHeight() {
    return Math.min(this.total, BOX)
  }
  private get max() {
    return Math.max(0, this.total - this.view)
  }

  /** The box scrolled: by hand (the wheel or a finger) the list moves as far, by the scrollbar it goes to that part of the list */
  moved(scroll: number, byHand: boolean) {
    const by = scroll - this.scroll
    this.scroll = scroll
    if (this.total <= BOX) this.top = scroll
    else if (scroll <= 0) this.top = 0
    else if (scroll >= BOX - this.view - 1) this.top = this.max
    else if (byHand) this.top = Math.min(this.max, Math.max(0, this.top + by))
    else this.top = listTop(scroll, this.total, this.view)
  }

  /** Go to a place in the list. Gives the scroll position the box should take */
  go(top: number): number {
    this.top = Math.min(this.max, Math.max(0, Math.round(top)))
    this.scroll = Math.round(scrollTopFor(this.top, this.total, this.view))
    return this.scroll
  }
}
