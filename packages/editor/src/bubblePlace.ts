import type { ViewportBox } from '@hatch/ui-dom'

/** A selection's edges, in the same coordinates as `getBoundingClientRect()` */
export interface SelectionBox {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * Where the selection toolbar sits.
 * With the keyboard closed it stays above the selection, or below when that does not fit.
 * Ask AI prefers below. With the keyboard open it sits on the top edge of the keyboard,
 * centered, so it does not jump as the caret moves.
 */
export function bubblePlacement(o: { from: SelectionBox; to: SelectionBox; width: number; height: number; view: ViewportBox; ai: boolean; keyboardOpen: boolean }): { left: number; top: number } {
  const { from, to, width: w, height: h, view: v } = o
  if (o.keyboardOpen) {
    const left = Math.max(v.left + 8, Math.min(v.right - w - 8, (v.left + v.right - w) / 2))
    return { left, top: Math.max(v.top + 8, v.bottom - h - 8) }
  }
  const mid = (Math.min(from.left, to.left) + Math.max(from.right, to.right)) / 2
  const left = Math.max(v.left + 8, Math.min(v.right - w - 8, mid - w / 2))
  const above = Math.min(from.top, to.top) - h - 8
  const below = Math.max(from.bottom, to.bottom) + 8
  const fitsAbove = above > v.top + 8
  const fitsBelow = below + h < v.bottom - 8
  const top = o.ai ? (fitsBelow || !fitsAbove ? below : above) : fitsAbove ? above : below
  return { left, top: Math.max(v.top + 8, Math.min(top, v.bottom - h - 8)) }
}
