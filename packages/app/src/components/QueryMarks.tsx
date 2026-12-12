import type { QueryPart } from '@hatch/search'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { useAppState } from '../store.ts'

/** What decides where each letter lands */
const TEXT = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'font-variant',
  'font-feature-settings',
  'font-variation-settings',
  'font-kerning',
  'font-optical-sizing',
  'letter-spacing',
  'word-spacing',
  'text-transform',
  'text-rendering',
  'text-indent',
  'text-align',
  'direction',
] as const

/**
 * Colors the filters in a search box (`tag:work`, `path:Projects`, `status:done`,
 * `"exact words"`, `-left out`) behind a real input. The input stays native, so
 * typing, undo, selection, IME and screen readers work as everywhere else: this
 * only paints tinted shapes under its text, from a copy that's scrolled the same.
 *
 * Put it right before the input, both inside an element with `h-qmarks-host`.
 */
export function QueryMarks({ input, value, parts, active }: { input: RefObject<HTMLInputElement | null>; value: string; parts: readonly QueryPart[]; active: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLSpanElement>(null)
  const marked = parts.filter((p) => p.kind !== 'word' || p.not)
  const shown = active && marked.length > 0

  // Same text metrics as the input, read from it so any box can use this. Again when the theme or zoom changes them
  const theme = useAppState((s) => s.theme)
  useLayoutEffect(() => {
    const el = input.current
    const b = box.current
    if (!el || !b || !shown) return
    const cs = getComputedStyle(el)
    // One by one: the `font` shorthand reads empty when a part of it can't be written in it
    for (const k of TEXT) b.style.setProperty(k, cs.getPropertyValue(k))
    b.style.paddingLeft = `${parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)}px`
    b.style.paddingRight = `${parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth)}px`
  }, [input, shown, theme])

  // Follow the input's own scrolling when the text is wider than the box
  useLayoutEffect(() => {
    const el = input.current
    if (el && active) follow(el, track.current)
  }, [input, active, value])
  useEffect(() => {
    const el = input.current
    // Only while the box is open: the editor's typing never runs this
    if (!el || !active) return
    let frame = 0
    const sync = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => follow(el, track.current))
    }
    // A drag to select scrolls the text, a plain hover doesn't
    const drag = (e: PointerEvent) => e.buttons && sync()
    const events = ['scroll', 'input', 'keydown', 'keyup', 'select', 'pointerdown', 'pointerup', 'focus'] as const
    for (const e of events) el.addEventListener(e, sync)
    el.addEventListener('pointermove', drag)
    const onSelection = () => document.activeElement === el && sync()
    document.addEventListener('selectionchange', onSelection)
    const resize = new ResizeObserver(sync)
    resize.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      for (const e of events) el.removeEventListener(e, sync)
      el.removeEventListener('pointermove', drag)
      document.removeEventListener('selectionchange', onSelection)
      resize.disconnect()
    }
  }, [input, active])

  const out: ReactNode[] = []
  let at = 0
  for (const p of marked) {
    if (p.start > at) out.push(value.slice(at, p.start))
    out.push(
      <span key={p.start} className="h-qmark" data-kind={p.not ? 'not' : p.kind}>
        {value.slice(p.start, p.end)}
      </span>,
    )
    at = p.end
  }
  if (at < value.length) out.push(value.slice(at))

  return (
    <div ref={box} className="h-qmarks" aria-hidden>
      <span ref={track} className="h-qmarks-track">
        {shown ? out : null}
      </span>
    </div>
  )
}

/** Moves the copy with the input, and marks the host where text runs past an edge so it fades there */
function follow(el: HTMLInputElement, track: HTMLElement | null) {
  if (track) track.style.transform = `translateX(${-el.scrollLeft}px)`
  const host = el.parentElement
  if (!host) return
  const before = el.scrollLeft > 0
  const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
  const edge = before && after ? 'both' : before ? 'start' : after ? 'end' : ''
  if (host.dataset.overflow !== edge) {
    if (edge) host.dataset.overflow = edge
    else delete host.dataset.overflow
  }
}
