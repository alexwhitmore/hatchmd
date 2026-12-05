import { useEffect, useRef } from 'react'
import type { GridView } from './protocol.ts'

/**
 * Rows the chat asked to show in a spreadsheet's grid (see `show_sheet`). The
 * grid takes the view when it opens the file, or at once when it's open.
 */
/** Kept a short while only: a file that never opened doesn't take the view on some later visit */
const KEEP_MS = 15_000
const waiting = new Map<string, { v: GridView; at: number }>()
const listeners = new Set<(path: string) => void>()

export function askView(path: string, v: GridView) {
  waiting.set(path, { v, at: Date.now() })
  for (const l of listeners) l(path)
}

/** The view asked for this file, once: null when there is none */
function takeView(path: string): GridView | null {
  const w = waiting.get(path)
  waiting.delete(path)
  return w && Date.now() - w.at < KEEP_MS ? w.v : null
}

/** A grid shows the rows asked for its file: when it opens the file (`data` changes), or at once if it's open */
export function useAskedView(path: string, data: unknown, show: (v: GridView) => void) {
  const now = useRef(show)
  now.current = show
  useEffect(() => {
    const take = () => {
      const v = takeView(path)
      if (v) now.current(v)
    }
    take()
    const heard = (p: string) => p === path && take()
    listeners.add(heard)
    return () => void listeners.delete(heard)
  }, [path, data])
}
