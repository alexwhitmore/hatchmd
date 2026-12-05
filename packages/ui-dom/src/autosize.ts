/**
 * Text boxes that grow with what's typed in them (a note's title, the chat
 * box, a comment) do it in CSS with `field-sizing: content`. Older Safari and
 * the iPhone app's web view on those systems don't know that property and
 * show a fixed number of rows, cutting a long title off. There, the box is
 * sized from its content here instead.
 */

let known: boolean | null = null

/** True where CSS can't size a text box to its content, so `fitTextarea` has to */
export function needsAutosize(): boolean {
  known ??= typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || !CSS.supports('field-sizing', 'content')
  return known
}

/** What `fitTextarea` reads and writes: a textarea, or enough of one for a test */
export interface FitTarget {
  style: { height: string }
  scrollHeight: number
  offsetHeight: number
  clientHeight: number
}

/**
 * Makes a textarea as tall as its text. Its `rows`, `min-height` and
 * `max-height` still hold: the height is measured from the rows-tall box, and
 * CSS clamps what is set here. A box that isn't laid out (hidden) is left alone.
 */
export function fitTextarea(el: FitTarget, borderBox = true): void {
  // Back to its natural height first, or a box that grew could never shrink
  el.style.height = 'auto'
  if (!el.scrollHeight) return
  // scrollHeight leaves the borders out. A border-box height counts them
  const borders = borderBox ? el.offsetHeight - el.clientHeight : 0
  el.style.height = `${el.scrollHeight + borders}px`
}
