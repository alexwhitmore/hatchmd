/** How far a page is scrolled, as an element (or `document.scrollingElement`) reports it */
export interface ScrollBox {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}

/** Scrolled to within this many pixels of the end counts as the end (zoom leaves fractions) */
const END = 2

/**
 * Which heading you're reading: its index in `tops`, or -1 with no headings.
 *
 * `tops` is where each heading's top is now, in pixels from the top of the
 * visible area, in page order. `line` is the reading line, a little below the
 * top: the last heading at or above it is current, or the first one while
 * you're above all of them.
 *
 * Headings near the end of a page can't scroll up to the line, so the line
 * alone would never reach them. Those take turns over the last stretch of
 * scrolling instead (at most half a screen, and only after the heading before
 * them has had its turn at the line), and the last heading is current once
 * the page can't scroll further.
 */
export function activeHeading(tops: readonly number[], line: number, box: ScrollBox): number {
  if (!tops.length) return -1
  let at = 0
  for (let i = 0; i < tops.length; i++) if (tops[i]! <= line) at = i
  const room = box.scrollHeight - box.clientHeight
  // A page that doesn't scroll shows everything, and at the very top nothing has been read yet
  if (room <= END || box.scrollTop <= 0) return at
  const left = Math.max(0, room - box.scrollTop)
  // The headings that stay below the line even at the very end
  let first = tops.length
  while (first > 0 && tops[first - 1]! - left > line) first--
  const late = tops.length - first
  if (!late) return at
  if (box.scrollTop + END >= room) return tops.length - 1
  // Their stretch starts once the heading before them reaches the line
  const reach = first > 0 ? box.scrollTop + tops[first - 1]! - line : 0
  const start = Math.min(room, Math.max(room - Math.min(room, box.clientHeight / 2), reach))
  for (let j = late - 2; j >= 0; j--) {
    if (box.scrollTop >= start + ((room - start) * (j + 1)) / late) return Math.max(at, first + j)
  }
  return at
}
