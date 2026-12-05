import { useEffect, useRef } from 'react'
import { useStore } from '../store.ts'
import { apply, clamp, floorOf, type Side } from '../panelWidths.ts'

export { PANEL_SIZE, SIDEBAR_SIZE } from '../panelWidths.ts'

/**
 * A thin edge to drag a side wider or narrower. Double-click puts it back. From the keyboard it's a
 * separator: arrows move it 16px, Home and End go to the narrowest and widest. The width is kept
 * on this device, not in the vault.
 */
export function ResizeHandle({ side }: { side: Side }) {
  const store = useStore()
  const ref = useRef<HTMLDivElement>(null)
  const saved = () => parseFloat(getComputedStyle(document.body).getPropertyValue(side.cssVar)) || side.initial
  const current = () => clamp(side, saved(), floorOf(side))
  const set = (w: number, save: boolean) => {
    const floor = floorOf(side)
    const next = clamp(side, w, floor)
    apply(side, next)
    ref.current?.setAttribute('aria-valuenow', String(next))
    ref.current?.setAttribute('aria-valuemin', String(floor))
    if (save) store.platform.settings.set(side.key, next)
  }
  // A width kept from before (or a panel that gained tabs since) is never narrower than its row
  useEffect(() => {
    if (saved() < floorOf(side)) set(saved(), false)
    else ref.current?.setAttribute('aria-valuenow', String(current()))
  }, [])

  return (
    <div
      ref={ref}
      className={`h-resize ${side.dir === 1 ? 'right' : 'left'}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side.label}
      aria-valuemin={side.min}
      aria-valuemax={side.max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        const startX = e.clientX
        const start = current()
        document.documentElement.classList.add('h-resizing')
        const move = (m: PointerEvent) => set(start + (m.clientX - startX) * side.dir, false)
        const up = () => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          el.removeEventListener('pointercancel', up)
          document.documentElement.classList.remove('h-resizing')
          set(current(), true)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
        el.addEventListener('pointercancel', up)
      }}
      onDoubleClick={() => set(side.initial, true)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16
        const by = e.key === 'ArrowRight' ? step * side.dir : e.key === 'ArrowLeft' ? -step * side.dir : 0
        if (by) set(current() + by, true)
        else if (e.key === 'Home') set(floorOf(side), true)
        else if (e.key === 'End') set(side.max, true)
        else if (e.key === 'Enter') set(side.initial, true)
        else return
        e.preventDefault()
      }}
    />
  )
}
