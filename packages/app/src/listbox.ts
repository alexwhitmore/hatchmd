import { isImeKey } from '@hatch/ui-dom'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'

/**
 * A search box with a list under it (the command palette, pickers): the
 * keyboard, the highlighted option and the screen reader wiring, in one
 * place so every picker behaves the same.
 *
 *  - ↑ ↓ move (wrapping), Page Up / Page Down jump, Enter picks.
 *  - With `cols`, it's a grid: ← → move by one, ↑ ↓ by a row.
 *  - The highlight goes back to the top when `resetOn` changes (the query),
 *    and the highlighted option scrolls into view.
 */
export function useListbox<T>(items: readonly T[], o: { onPick(item: T, index: number): void; resetOn?: unknown; cols?: number; wrap?: boolean }) {
  const id = useId()
  const [index, setIndex] = useState(0)
  // A new query puts the highlight back on top. Done while rendering, not in an
  // effect, so there's never a frame with the old highlight on the new list.
  const [seen, setSeen] = useState(o.resetOn)
  if (!Object.is(seen, o.resetOn)) {
    setSeen(o.resetOn)
    setIndex(0)
  }
  const listRef = useRef<HTMLElement | null>(null)
  const n = items.length
  const at = n ? Math.min(index, n - 1) : 0

  // Scrolling is the one thing that has to touch the page after it renders
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at, items])

  const optionId = (i: number) => `${id}-opt-${i}`
  const wrap = o.wrap ?? !o.cols
  const move = (by: number) => setIndex((i) => (!n ? 0 : wrap ? (((Math.min(i, n - 1) + by) % n) + n) % n : Math.max(0, Math.min(n - 1, Math.min(i, n - 1) + by))))

  const onKeyDown = (e: KeyboardEvent) => {
    // A key that goes to an input method (Enter confirming a word) is not for the list
    if (e.altKey || e.metaKey || e.ctrlKey || isImeKey(e)) return false
    const row = o.cols ?? 1
    if (e.key === 'ArrowDown') move(row)
    else if (e.key === 'ArrowUp') move(-row)
    else if (o.cols && e.key === 'ArrowRight') move(1)
    else if (o.cols && e.key === 'ArrowLeft') move(-1)
    else if (e.key === 'PageDown') setIndex((i) => Math.min(n - 1, i + 8))
    else if (e.key === 'PageUp') setIndex((i) => Math.max(0, i - 8))
    else if (e.key === 'Enter') {
      if (n) o.onPick(items[at]!, at)
    } else return false
    e.preventDefault()
    return true
  }

  return {
    index: at,
    setIndex,
    listId: `${id}-list`,
    optionId,
    onKeyDown,
    /** Spread on the search box */
    inputProps: {
      role: 'combobox' as const,
      'aria-expanded': true,
      'aria-controls': `${id}-list`,
      'aria-autocomplete': 'list' as const,
      'aria-activedescendant': n ? optionId(at) : undefined,
    },
    /** Spread on the list element */
    listProps: { id: `${id}-list`, role: 'listbox' as const, ref: (el: HTMLElement | null) => void (listRef.current = el) },
    /**
     * Spread on each option. A click picks it, the same as Enter; the keyboard
     * stays in the search box, so options never take focus. Pass `click: false`
     * when the option picks on pointer down instead, to keep the box focused.
     */
    optionProps: (i: number, { click = true }: { click?: boolean } = {}) => ({
      id: optionId(i),
      role: 'option' as const,
      'aria-selected': i === at,
      onMouseMove: () => i !== at && setIndex(i),
      ...(click && { onClick: () => o.onPick(items[i]!, i) }),
    }),
  }
}
