import { fitTextarea, needsAutosize } from '@hatch/ui-dom'
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * A local copy of a value that the person edits (a text box, a checkbox
 * waiting on a save). It starts over whenever the value from outside
 * changes. This happens while rendering, not in an effect, so the screen
 * never shows the old draft against the new value.
 */
export function useDraft<T>(value: T, same: (a: T, b: T) => boolean = Object.is): [T, Dispatch<SetStateAction<T>>] {
  const [draft, setDraft] = useState(value)
  const [seen, setSeen] = useState(value)
  if (!same(seen, value)) {
    setSeen(value)
    setDraft(value)
  }
  return [draft, setDraft]
}

/**
 * State set from events that fire on every keystroke or scroll (typing hides a
 * hover card, scrolling moves the outline's mark). Setting the value it already
 * has does nothing at all. A plain setState still has React redraw, and each
 * redraw while the caret is in a note walks the note's text to find the caret
 * again, which is slow in a long note.
 */
export function useQuietState<T>(initial: T, same: (a: T, b: T) => boolean = Object.is): [T, (next: T) => void] {
  const [value, setValue] = useState(initial)
  const now = useRef(value)
  // The first comparison given is kept, so the setter never changes
  const [isSame] = useState(() => same)
  const set = useCallback(
    (next: T) => {
      if (isSame(now.current, next)) return
      now.current = next
      setValue(next)
    },
    [isSame],
  )
  return [value, set]
}

/** Run `reset` (which sets state) when `key` changes, during render */
export function useResetOn(key: unknown, reset: () => void) {
  const [seen, setSeen] = useState(key)
  if (!Object.is(seen, key)) {
    setSeen(key)
    reset()
  }
}

/**
 * Something loaded for a key (an image's address for a path, say). Gives
 * null until it arrives, and never shows a result loaded for an older key.
 */
export function useLoaded<T>(key: string | null, load: (key: string) => Promise<T>): T | null {
  const [got, setGot] = useState<{ key: string; value: T } | null>(null)
  useEffect(() => {
    if (key === null) return
    let live = true
    load(key).then(
      (value) => live && setGot({ key, value }),
      () => {},
    )
    return () => {
      live = false
    }
    // Runs on these dependencies only, on purpose
  }, [key])
  return got && got.key === key ? got.value : null
}

const fit = (el: HTMLTextAreaElement) => fitTextarea(el, getComputedStyle(el).boxSizing === 'border-box')

/**
 * Keeps a textarea as tall as its text where CSS can't (`field-sizing: content`
 * is missing in older Safari, see `fitTextarea`). Pass the text it shows. It is
 * sized before the first paint, so nothing moves on load, and again when its
 * width changes, since that rewraps the text. Does nothing anywhere else.
 */
export function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    if (ref.current && needsAutosize()) fit(ref.current)
  }, [ref, value])
  useEffect(() => {
    const el = ref.current
    if (!el || !needsAutosize() || typeof ResizeObserver === 'undefined') return
    let width = el.clientWidth
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit(el)
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
}
