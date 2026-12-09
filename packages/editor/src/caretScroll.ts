import { keyboardState, visibleViewport } from '@hatch/ui-dom'
import type { EditorView } from 'prosemirror-view'

/** How many pixels to scroll so the caret stays inside the visible box. 0 when it already does. */
export function caretDelta(caret: { top: number; bottom: number }, view: { top: number; bottom: number }, margin = 12): number {
  if (caret.bottom > view.bottom - margin) return caret.bottom - (view.bottom - margin)
  if (caret.top < view.top + margin) return caret.top - (view.top + margin)
  return 0
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement
  while (node) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return node
    node = node.parentElement
  }
  const root = el.ownerDocument.scrollingElement
  return root instanceof HTMLElement ? root : null
}

/**
 * Scroll the note so the caret stays above the keyboard. Instant, so the page does not ease.
 * Only while a phone keyboard is up and this editor has focus: elsewhere a synced or agent
 * edit must never pull the page back to the caret while someone reads further down.
 */
export function revealCaret(view: EditorView): void {
  if (view.composing || typeof getComputedStyle !== 'function') return
  if (!view.hasFocus() || !keyboardState().open) return
  const dy = caretDelta(view.coordsAtPos(view.state.selection.head), visibleViewport())
  if (!dy) return
  const scroller = scrollParent(view.dom)
  if (scroller) scroller.scrollTop += dy
}
