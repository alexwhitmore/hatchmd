import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { wireCharts, wireTabs } from '@hatch/blocks'
import { fitSlide } from '@hatch/publish'
import type { PresentSlide } from '../present.ts'

/**
 * HTML from the publishing renderer, which sanitizes everything a note can
 * hold (renderBlocks runs user HTML through sanitizeHtml). It goes in before
 * paint, so a slide never shows empty. Tabs and chart tips come to life in it
 * unless it's only a picture of a slide (`still`).
 */
export function RenderedHtml({ html, className, bodyRef, still }: { html: string; className: string; bodyRef?: RefObject<HTMLDivElement | null>; still?: boolean }) {
  const own = useRef<HTMLDivElement>(null)
  const ref = bodyRef ?? own
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = html
    if (still) return
    const offTabs = wireTabs(el)
    const offCharts = wireCharts(el)
    return () => {
      offTabs()
      offCharts()
    }
  }, [html, ref, still])
  return <div ref={ref} className={className} />
}

/** A picture of a slide keeps no ids: they belong to the slide itself, and would be there twice */
const withoutIds = (html: string) => html.replace(/ id="[^"]*"/g, '')

/** What a slide is called in a list: its number, and its title when it has one */
export const slideLabel = (s: PresentSlide, i: number, n: number) => `${i + 1} of ${n}${s.title ? `: ${s.title}` : ''}`

/**
 * Every slide of a deck as a small picture you can press: the overview grid
 * in the presenter and the Slides panel beside a note. Arrow keys move
 * between them (up and down by a row in a grid), Home and End go to the ends.
 * The picture itself is inert, so a link or a tab on a slide is never a stop.
 */
export function SlideThumbs({
  slides,
  current,
  onPick,
  label,
  className = '',
  autoFocus,
  onFit,
  below,
}: {
  slides: PresentSlide[]
  current: number
  onPick(i: number): void
  label: string
  className?: string
  autoFocus?: boolean
  /** Which slides still hold too much once their text is as small as it goes */
  onFit?(overfull: boolean[]): void
  /** Something to show under a thumbnail */
  below?(i: number): ReactNode
}) {
  const list = useRef<HTMLOListElement>(null)
  const onFitRef = useRef(onFit)
  onFitRef.current = onFit

  // Text shrinks to fit, as on the full slide. Again when the list changes width
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const fitAll = () => {
      const bodies = [...el.querySelectorAll<HTMLElement>('.hs-body')]
      // Everything on a slide is sized by its width, so a thumbnail overflows when the full slide does
      const overfull = bodies.map((body) => (fitSlide(body), body.scrollHeight > body.clientHeight + 2))
      onFitRef.current?.(overfull)
    }
    fitAll()
    let w = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === w) return
      w = el.clientWidth
      fitAll()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [slides])

  useLayoutEffect(() => {
    const btn = list.current?.querySelectorAll<HTMLElement>('.h-slide-thumb')[current]
    if (autoFocus) btn?.focus()
    btn?.scrollIntoView({ block: 'nearest' })
  }, [autoFocus, current])

  useEffect(() => {
    const el = list.current
    if (!el) return
    const onKey = (e: KeyboardEvent) => {
      const btns = [...el.querySelectorAll<HTMLElement>('.h-slide-thumb')]
      const i = btns.indexOf(e.target as HTMLElement)
      if (i < 0 || e.metaKey || e.ctrlKey || e.altKey) return
      // A row is the thumbnails that share the first one's top edge
      const top = btns[0]!.offsetTop
      const cols = Math.max(1, btns.filter((b) => b.offsetTop === top).length)
      const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols, Home: 0, End: btns.length - 1 } as Record<string, number>)[e.key]
      if (to === undefined) return
      e.preventDefault()
      e.stopPropagation()
      const b = btns[Math.max(0, Math.min(btns.length - 1, to))]
      b?.focus()
      b?.scrollIntoView({ block: 'nearest' })
    }
    el.addEventListener('keydown', onKey)
    return () => el.removeEventListener('keydown', onKey)
  }, [])

  const n = slides.length
  return (
    <ol ref={list} className={`h-slide-thumbs ${className}`} aria-label={label}>
      {slides.map((s, i) => (
        <li key={i} className="h-slide-thumbs-item">
          <div className="h-slide-thumbs-pic">
            <div className={`hs-slide hs-${s.layout}`} inert>
              <RenderedHtml html={withoutIds(s.html)} className="hs-body" still />
            </div>
            <span className="h-slide-thumb-n" aria-hidden="true">
              {i + 1}
            </span>
            <button
              type="button"
              className="h-slide-thumb"
              aria-label={slideLabel(s, i, n)}
              aria-current={i === current ? 'true' : undefined}
              tabIndex={i === current ? 0 : -1}
              onClick={() => onPick(i)}
            />
          </div>
          {below?.(i)}
        </li>
      ))}
    </ol>
  )
}
