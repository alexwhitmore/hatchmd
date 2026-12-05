import type { Store } from '../store.ts'
import { type PointerEvent, type RefObject, useEffect, useRef } from 'react'

/**
 * Copy, cut and paste for a grid that has focus. With no text selected, the
 * browser sends these to the page, not the focused grid, so they're heard
 * there. `copy` gives the text to put on the clipboard, or null for nothing.
 */
export function useGridClipboard(box: RefObject<HTMLElement | null>, copy: (cut: boolean) => string | null, paste: (text: string) => void) {
  const now = useRef({ copy, paste })
  now.current = { copy, paste }
  useEffect(() => {
    const ours = () => !!box.current && document.activeElement === box.current
    const onCopy = (e: globalThis.ClipboardEvent) => {
      if (!ours() || !e.clipboardData) return
      const text = now.current.copy(e.type === 'cut')
      if (text === null) return
      e.clipboardData.setData('text/plain', text)
      e.preventDefault()
    }
    const onPaste = (e: globalThis.ClipboardEvent) => {
      if (!ours() || !e.clipboardData) return
      e.preventDefault()
      now.current.paste(e.clipboardData.getData('text/plain'))
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCopy)
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCopy)
      document.removeEventListener('paste', onPaste)
    }
  }, [box])
}

/** Drag a column's edge: `move` gets each new width (from `min` to `max`), `done` the last one when the pointer lets go */
export function dragEdge(e: PointerEvent<HTMLElement>, from: number, min: number, max: number, move: (w: number) => void, done: (w: number) => void) {
  e.preventDefault()
  e.stopPropagation()
  const handle = e.currentTarget
  handle.setPointerCapture(e.pointerId)
  handle.classList.add('on')
  const x0 = e.clientX
  let w = from
  const onMove = (m: globalThis.PointerEvent) => {
    w = Math.round(Math.max(min, Math.min(max, from + m.clientX - x0)))
    move(w)
  }
  const up = () => {
    handle.classList.remove('on')
    handle.removeEventListener('pointermove', onMove)
    handle.removeEventListener('pointerup', up)
    handle.removeEventListener('pointercancel', up)
    if (w !== from) done(w)
  }
  handle.addEventListener('pointermove', onMove)
  handle.addEventListener('pointerup', up)
  handle.addEventListener('pointercancel', up)
}

/** Index of the last offset at or before x (offsets ascend) */
export function before(offsets: number[], x: number): number {
  let lo = 0
  let hi = offsets.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (offsets[mid]! <= x) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Roughly one character of the grid's text, wide enough for digits and capitals */
export const CHAR = 8
/** Room for the sort button too */
export const colWidth = (chars: number, most = 320) => Math.round(Math.min(most, Math.max(80, chars * CHAR + 52)))

/** Column widths when the grid runs outside the notes app (`@hatch/app/grid`): kept for the page's life */
const pageWidths = new Map<string, unknown>()
const pageSettings = {
  get: <T>(key: string, fallback: T): T => (pageWidths.has(key) ? (pageWidths.get(key) as T) : fallback),
  set: (key: string, value: unknown) => void pageWidths.set(key, value),
}

/**
 * Where the grid keeps column widths and says what went wrong. Inside the notes app widths are device settings and
 * notices are toasts. On its own, widths last as long as the page and notices go to `onNotice` (or the console)
 */
export function gridHost(store: Store | null, onNotice?: (message: string, kind: 'error' | 'warning') => void) {
  return {
    settings: store?.platform.settings ?? pageSettings,
    notify: (message: string, kind: 'error' | 'warning') => (onNotice ? onNotice(message, kind) : store ? store.notify(message, kind) : console.warn(message)),
  }
}
