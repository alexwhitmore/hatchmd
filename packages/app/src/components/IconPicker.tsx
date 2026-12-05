import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { swallowClick, useFloating } from './ui.tsx'
import { useListbox } from '../listbox.ts'
import { searchEmoji } from '../emoji.ts'
import { visibleViewport } from '@hatch/ui-dom'

const COLS = 9

interface Props {
  anchor: HTMLElement
  onPick(icon: string | null): void
  onClose(): void
  allowRemove?: boolean
}

/** Emoji picker popover. Grid keyboard model: arrows move, Enter picks, Esc closes. */
export function IconPicker({ anchor, onPick, onClose, allowRemove = true }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const list = useMemo(() => searchEmoji(query), [query])

  const place = () => {
    const el = ref.current
    if (!el) return
    const r = anchor.getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const v = visibleViewport()
    let left = r.left
    let top = r.bottom + 8
    if (left + w > v.right - 8) left = v.right - w - 8
    if (top + h > v.bottom - 8) top = Math.max(v.top + 8, r.top - h - 8)
    setPos({ left: Math.max(v.left + 8, left), top })
  }
  // Runs on these dependencies only, on purpose
  useLayoutEffect(place, [anchor])
  // The page holds still while this is open, and it follows its button when the window changes
  useFloating(ref, place)

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t)) return
      onClose()
      // A press on its own button closes it, without that click opening it again
      if (anchor.contains(t)) swallowClick(anchor)
    }
    addEventListener('pointerdown', down, true)
    return () => {
      removeEventListener('pointerdown', down, true)
      prev?.focus?.()
    }
  }, [onClose])

  const pick = (e: string | null) => {
    onPick(e)
    onClose()
  }
  const lb = useListbox(list, { onPick: (e) => pick(e), resetOn: query, cols: COLS })

  return createPortal(
    <div
      ref={ref}
      className="h-popover h-icon-picker"
      role="dialog"
      aria-label="Choose an icon"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        }
      }}
    >
      <div className="h-icon-picker-head">
        <input
          autoFocus
          className="h-input"
          placeholder="Search icons"
          aria-label="Search icons"
          {...lb.inputProps}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={lb.onKeyDown}
        />
        {allowRemove && (
          <button type="button" className="h-btn ghost" onClick={() => pick(null)}>
            Remove
          </button>
        )}
      </div>
      <div {...lb.listProps} className="h-icon-grid" aria-label="Icons">
        {list.map((e, i) => (
          <div key={e} {...lb.optionProps(i)} aria-label={e} className="h-icon-cell">
            {e}
          </div>
        ))}
        {list.length === 0 && <p className="h-panel-empty">No icons match</p>}
      </div>
    </div>,
    document.body,
  )
}
