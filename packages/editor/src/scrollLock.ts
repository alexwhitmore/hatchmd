/**
 * While a menu or popover is open, the page behind it holds still, so the
 * menu stays beside the thing it belongs to. Nothing is restyled (no
 * `overflow: hidden`, so no scrollbar disappears and nothing shifts):
 * the wheel, touch drags and scrolling keys are cancelled everywhere but
 * inside the open menu, which still scrolls when it has more than fits.
 *
 * Framework-free, shared by the editor's own menus and the app's.
 */

const open = new Set<HTMLElement>()

const inside = (t: EventTarget | null): HTMLElement | null => {
  if (!(t instanceof Node)) return null
  for (const el of open) if (el.contains(t)) return el
  return null
}

/** Whether something between `from` and `root` (both included) can still scroll that way */
function canScroll(from: Element, root: HTMLElement, dx: number, dy: number): boolean {
  for (let el: Element | null = from; el; el = el.parentElement) {
    const s = getComputedStyle(el)
    if (dy && /auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight) {
      if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true
    }
    if (dx && /auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth) {
      if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true
    }
    if (el === root) break
  }
  return false
}

const onWheel = (e: WheelEvent) => {
  // Pinch zoom is the browser's, not a scroll
  if (e.ctrlKey) return
  const root = inside(e.target)
  if (root && canScroll(e.target as Element, root, e.deltaX, e.deltaY)) return
  e.preventDefault()
}

let touchY = 0
let touchX = 0
const onTouchStart = (e: TouchEvent) => {
  touchX = e.touches[0]?.clientX ?? 0
  touchY = e.touches[0]?.clientY ?? 0
}
const onTouchMove = (e: TouchEvent) => {
  if (e.touches.length > 1 || !e.cancelable) return
  const root = inside(e.target)
  const t = e.touches[0]
  // A finger moving down scrolls up
  if (root && t && canScroll(e.target as Element, root, touchX - t.clientX, touchY - t.clientY)) return
  e.preventDefault()
}

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' '])
const onKey = (e: KeyboardEvent) => {
  if (e.defaultPrevented || !SCROLL_KEYS.has(e.key) || e.metaKey || e.ctrlKey || e.altKey) return
  const t = e.target as HTMLElement | null
  // Keys that type, move a caret or press a control keep working
  if (t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return
  if (e.key === ' ' && t?.closest?.('button, a[href], summary, [role=button], [role=switch], [role=radio], [role=checkbox], [role=tab], [role=option]')) return
  // Focus inside the open menu on something that can still scroll that way: let the key do it
  const root = inside(t)
  if (root && t) {
    const k = e.key
    const dy = k === 'ArrowUp' || k === 'PageUp' || k === 'Home' || (k === ' ' && e.shiftKey) ? -1 : k === 'ArrowDown' || k === 'PageDown' || k === 'End' || k === ' ' ? 1 : 0
    const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0
    if (canScroll(t, root, dx, dy)) return
  }
  e.preventDefault()
}

/**
 * Hold the page still while `except` (an open menu or popover) is showing.
 * Scrolling inside `except` still works. Returns the function that lets go.
 * Several can be open at once (a menu opened from a popover): each keeps
 * its own inside scrollable, and the page moves again when the last one closes.
 */
export function lockScroll(except: HTMLElement): () => void {
  if (typeof document === 'undefined') return () => {}
  if (!open.size) {
    document.addEventListener('wheel', onWheel, { passive: false, capture: true })
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
    // In the bubble phase, after the menu's own keys had their turn
    window.addEventListener('keydown', onKey)
  }
  open.add(except)
  let done = false
  return () => {
    if (done) return
    done = true
    open.delete(except)
    if (open.size) return
    document.removeEventListener('wheel', onWheel, { capture: true })
    document.removeEventListener('touchstart', onTouchStart, { capture: true })
    document.removeEventListener('touchmove', onTouchMove, { capture: true })
    window.removeEventListener('keydown', onKey)
  }
}
