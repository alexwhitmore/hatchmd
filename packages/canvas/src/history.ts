/**
 * Undo and redo for a canvas (or any value that is replaced, never mutated).
 *
 * A history is two stacks of whole snapshots. Canvas edits always build a new
 * document object and share the nodes they didn't touch, so a snapshot costs a
 * pointer, not a copy. Nothing here is mutated: every function returns a new
 * history, which makes it safe to keep in React state.
 */

export interface History<T> {
  /** Older states, oldest first. The last one is what Undo goes back to. */
  readonly past: readonly T[]
  /** States that were undone, nearest first. The first one is what Redo brings back. */
  readonly future: readonly T[]
  /** Most steps kept. Older ones fall off the bottom. */
  readonly limit: number
}

export const HISTORY_LIMIT = 200

export function emptyHistory<T>(limit = HISTORY_LIMIT): History<T> {
  return { past: [], future: [], limit: Math.max(1, limit) }
}

export const canUndo = (h: History<unknown>) => h.past.length > 0
export const canRedo = (h: History<unknown>) => h.future.length > 0

/**
 * Remember `before`, the state just replaced by a change. A new change drops
 * anything that was undone. Pass `after` (and optionally `same`) to skip
 * changes that changed nothing, like a card dragged back to where it was.
 */
export function recordHistory<T>(h: History<T>, before: T, after?: T, same: (a: T, b: T) => boolean = Object.is): History<T> {
  if (after !== undefined && same(before, after)) return h
  const past = [...h.past, before]
  return { past: past.length > h.limit ? past.slice(past.length - h.limit) : past, future: [], limit: h.limit }
}

/** Step back. Returns the state to show and the new history, or null if there is nothing to undo. */
export function undoHistory<T>(h: History<T>, current: T): { history: History<T>; value: T } | null {
  if (!h.past.length) return null
  const value = h.past[h.past.length - 1]!
  return { value, history: { past: h.past.slice(0, -1), future: [current, ...h.future], limit: h.limit } }
}

/** Step forward again. Returns null if nothing was undone. */
export function redoHistory<T>(h: History<T>, current: T): { history: History<T>; value: T } | null {
  if (!h.future.length) return null
  const value = h.future[0]!
  return { value, history: { past: [...h.past, current], future: h.future.slice(1), limit: h.limit } }
}
