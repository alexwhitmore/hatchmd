import type { QueryPart } from '@hatch/search'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'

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
export function QueryMarks({ input, value, parts }: { input: RefObject<HTMLInputElement | null>; value: string; parts: readonly QueryPart[] }) {
  const box = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLSpanElement>(null)
  const marked = parts.filter((p) => p.kind !== 'word' || p.not)

  // Same text metrics as the input, read from it so any box can use this
  useLayoutEffect(() => {
    const el = input.current
    const b = box.current
    if (!el || !b || !marked.length) return
    const cs = getComputedStyle(el)
    // One by one: the `font` shorthand reads empty when a part of it can't be written in it
    for (const k of TEXT) b.style.setProperty(k, cs.getPropertyValue(k))
    b.style.paddingLeft = `${parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)}px`
    b.style.paddingRight = `${parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth)}px`
  })

  // Follow the input's own scrolling when the text is wider than the box
  useLayoutEffect(() => {
    const el = input.current
    if (el) follow(el, track.current)
  })
  useEffect(() => {
    const el = input.current
    if (!el) return
    let frame = 0
    const sync = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => follow(el, track.current))
    }
    const events = ['scroll', 'input', 'keydown', 'keyup', 'select', 'pointerdown', 'pointermove', 'pointerup', 'focus'] as const
    for (const e of events) el.addEventListener(e, sync)
    document.addEventListener('selectionchange', sync)
    return () => {
      cancelAnimationFrame(frame)
      for (const e of events) el.removeEventListener(e, sync)
      document.removeEventListener('selectionchange', sync)
    }
  }, [input])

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
        {marked.length ? out : null}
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
