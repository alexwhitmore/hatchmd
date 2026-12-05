import { type RefObject, useEffect, useRef, useState } from 'react'

/**
 * Long lists draw a page at a time: the first `step` items, then another page
 * each time the end comes near the screen. A 1,500-card column starts as 40
 * cards, so a big board opens as fast as a small one. Items are only added
 * after the ones already drawn (or before, for chat), so nothing on screen
 * moves when a page comes in.
 *
 * Put the returned ref on an empty element at the growing end of the list.
 *
 *   const { shown, edge } = useGrow(tasks.length)
 *   tasks.slice(0, shown).map(...)
 *   {shown < tasks.length ? <div ref={edge} /> : null}
 */
export function useGrow<T extends HTMLElement = HTMLDivElement>(count: number, step = 40): { shown: number; edge: RefObject<T | null> } {
  const [pages, setPages] = useState(1)
  const edge = useRef<T | null>(null)
  const shown = Math.min(count, pages * step)
  const more = shown < count
  useEffect(() => {
    const el = edge.current
    if (!el || !more) return
    // Starts the next page well before the end is in view, so scrolling never meets an empty end.
    // The margin only reaches past the root's edges, so the root is the list's own scroller
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setPages((p) => p + 1), { root: scroller(el), rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [more, shown])
  return { shown, edge }
}

/**
 * The nearest ancestor that scrolls up and down, or null for the page. One
 * that only scrolls sideways (a board) also reads as overflow-y auto, so it
 * must be taller inside than out.
 */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p
  }
  return null
}
