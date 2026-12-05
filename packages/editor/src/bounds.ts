import { visibleViewport } from '@hatch/ui-dom'

/**
 * The part of the window where a menu beside `el` can show: the window, cut to
 * every box around `el` that clips or scrolls its content (the note's own scroll
 * area, under the app's top bar). A menu kept inside it is never hidden under a
 * bar or cut off at an edge. A box marked data-menus-over (a small message
 * box that scrolls) is passed over: menus show outside it, as over a field
 */
export function visibleBounds(el: Element, margin = 8): { top: number; bottom: number; left: number; right: number } {
  // Start from what's on screen: above a phone's keyboard, inside a pinch zoom
  let { top, left, bottom, right } = visibleViewport()
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    const s = getComputedStyle(e)
    if (e.hasAttribute('data-menus-over') || !/auto|scroll|hidden|clip/.test(s.overflow + s.overflowX + s.overflowY)) continue
    const r = e.getBoundingClientRect()
    top = Math.max(top, r.top)
    left = Math.max(left, r.left)
    bottom = Math.min(bottom, r.bottom)
    right = Math.min(right, r.right)
  }
  return { top: top + margin, bottom: bottom - margin, left: left + margin, right: right - margin }
}
