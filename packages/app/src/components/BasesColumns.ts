import { type BaseDoc, displayName, type ViewInfo } from '@hatch/bases'
import { useLayoutEffect, useRef, useState, type UIEvent } from 'react'
import type { MenuEntry } from './ui.tsx'

/** Pinned columns may take at most this share of the table's box, so there's always room to see the rest */
const MAX_PINNED_SHARE = 0.6

/**
 * Pinned columns in a collection's table: the first `pinned` columns stay in
 * view while the table scrolls sideways (never every column: something has to
 * scroll). Spread `pinCell(i)` on each cell of column `i`, put `box` and
 * `onScroll` on the scroll box and `table` on the table.
 */
export function usePinnedColumns(pinned: number, columns: readonly string[], rows: unknown) {
  const pins = Math.max(0, Math.min(pinned, columns.length - 1))
  const box = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLTableElement>(null)
  const [scrolled, setScrolled] = useState(false)
  // Where each pinned column sticks: the widths of the columns before it. Before paint, so nothing jumps
  useLayoutEffect(() => {
    const t = table.current
    if (!t) return
    const place = () => {
      const cells = [...(t.tHead?.rows[0]?.cells ?? [])]
      let left = 0
      for (let i = 0; i < cells.length; i++) {
        if (i < pins) t.style.setProperty(`--h-pin-${i}`, `${left}px`)
        else t.style.removeProperty(`--h-pin-${i}`)
        left += cells[i]!.offsetWidth
        // Too wide to pin them all here (a narrow window): only the first stays
        if (i === pins - 1) box.current?.toggleAttribute('data-pin-wide', pins > 1 && left > (box.current.clientWidth || Infinity) * MAX_PINNED_SHARE)
      }
    }
    place()
    if (pins < 2) return
    const sized = new ResizeObserver(place)
    sized.observe(t)
    return () => sized.disconnect()
  }, [pins, columns, rows])
  return {
    box,
    table,
    scrolled,
    onScroll: (e: UIEvent<HTMLElement>) => setScrolled(e.currentTarget.scrollLeft > 0),
    pinCell: (i: number) => (i < pins ? { className: i === pins - 1 ? 'h-pin h-pin-edge' : 'h-pin', style: { left: `var(--h-pin-${i}, 0px)` } } : {}),
  }
}

/** A column header's menu: sort, pin and hide */
export function columnMenu(o: { doc: BaseDoc; view: ViewInfo; columns: readonly string[]; id: string; onPatchView(patch: Record<string, unknown>): void; onAnnounce(s: string): void }): MenuEntry[] {
  const { doc, view, columns, id, onPatchView, onAnnounce } = o
  const i = columns.indexOf(id)
  const s = view.sort.find((x) => x.property === id)
  const pins = Math.max(0, Math.min(view.pinned, columns.length - 1))
  const sortBy = (direction: 'ASC' | 'DESC' | null) => {
    onPatchView({ sort: direction ? [{ property: id, direction }] : null })
    onAnnounce(direction ? `Sorted by ${displayName(doc, id)}, ${direction === 'ASC' ? 'ascending' : 'descending'}` : 'Not sorted')
  }
  const pinTo = (n: number) => {
    // One pinned column is the default, so it isn't written down
    onPatchView({ pinned: n === 1 ? null : n })
    onAnnounce(n ? `${n} ${n === 1 ? 'column' : 'columns'} pinned` : 'No columns pinned')
  }
  return [
    { label: 'Sort ascending', icon: s?.direction === 'ASC' ? 'check' : undefined, onSelect: () => sortBy('ASC') },
    { label: 'Sort descending', icon: s?.direction === 'DESC' ? 'check' : undefined, onSelect: () => sortBy('DESC') },
    ...(s ? [{ label: 'Remove sort', icon: 'x' as const, onSelect: () => sortBy(null) }] : []),
    'separator',
    ...(i < pins
      ? [{ label: 'Unpin column', onSelect: () => pinTo(i) }]
      : i < columns.length - 1
        ? [{ label: i === pins ? 'Pin column' : 'Pin columns up to here', onSelect: () => pinTo(i + 1) }]
        : []),
    ...(columns.length > 1 ? [{ label: 'Hide column', onSelect: () => onPatchView({ order: columns.filter((c) => c !== id) }) }] : []),
  ]
}
