import { useEffect, useInsertionEffect, useLayoutEffect, useRef, useState } from 'react'
import { BLOCKS_CSS, customBlocksCss } from '@hatch/blocks'
import { HIGHLIGHT_CSS } from '@hatch/highlight'
import { fitSlide, SLIDES_CSS } from '@hatch/publish'
import type { PresentDeck } from '../present.ts'
import { useAppState, useStore } from '../store.ts'
import { RenderedHtml, SlideThumbs, slideLabel } from './SlideThumbs.tsx'
import { Button, Dialog, IconButton } from './ui.tsx'

/**
 * Presenting a note as slides, full screen. Arrow keys, Page Up and Down,
 * space, Home and End step through it, N shows the speaker notes, F goes full
 * screen, G (or O, or a press on the slide number) shows every slide to jump
 * to, and Esc ends it. A press on the slide goes forward (the left third
 * goes back), and so does a swipe. The controls fade while the pointer rests.
 *
 * The dialog stays mounted while closed, so focus goes back to whatever
 * opened it when presenting ends.
 */
export function Present() {
  const store = useStore()
  const deck = useAppState((s) => s.presenting)
  useSlideStyles()
  const close = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    store.set({ presenting: null })
  }
  return (
    <Dialog open={!!deck} onClose={close} title={deck?.title ?? ''} hideTitle className="h-present">
      {deck && <Presenter key={deck.path} deck={deck} onClose={close} />}
    </Dialog>
  )
}

/** Clicks on these do what they do, and never step the slides */
const INTERACTIVE = 'a, button, summary, label, input, select, textarea, [role=tab], [role=button], .hs-bar'

/** The slide styles are shared with published sites. They go in the app's own layer, once */
function useSlideStyles() {
  useInsertionEffect(() => {
    if (document.getElementById('h-slides-css')) return
    const el = document.createElement('style')
    el.id = 'h-slides-css'
    // Components (tabs, charts) bring their own styles, which the editor adds when a note has one
    const blocks = document.querySelector('style[data-hatch=blocks]') ? '' : BLOCKS_CSS + customBlocksCss()
    // The slide styles size components for a slide, so they sit outside the layer, beside the components' own styles
    el.textContent = `@layer hatch.app{${HIGHLIGHT_CSS}\n${blocks}}\n${SLIDES_CSS}`
    document.head.append(el)
  }, [])
}

const canFullscreen = () => typeof document !== 'undefined' && !!document.fullscreenEnabled

function toggleFull() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  else
    void document.documentElement
      .requestFullscreen()
      // A phone held upright turns the slide sideways where the browser allows it (Android does, in full screen)
      .then(() => {
        if (matchMedia('(orientation: portrait) and (pointer: coarse)').matches) return (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape')
      })
      .catch(() => undefined)
}

function Presenter({ deck, onClose }: { deck: PresentDeck; onClose(): void }) {
  const store = useStore()
  const [at, setAt] = useState(deck.start ?? 0)
  const [notes, setNotes] = useState(false)
  const [full, setFull] = useState(false)
  const [idle, setIdle] = useState(false)
  const [overview, setOverview] = useState(false)
  // For the key handler, which is set up once
  const overviewOpen = useRef(false)
  overviewOpen.current = overview
  const frame = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)

  const n = deck.slides.length
  const slide = deck.slides[Math.min(at, n - 1)]

  // Full screen is the browser's: follow it, and leave it when presenting ends
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    }
  }, [])

  // Text shrinks until the slide holds it. Again when the window changes size
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    fitSlide(el)
    const ro = new ResizeObserver(() => fitSlide(el))
    ro.observe(el)
    return () => ro.disconnect()
  }, [at, notes, deck])

  /*
   * Keys, presses, swipes and the pointer resting. Keys are heard on the whole
   * page: the presenter covers it, and a button that turns off under focus
   * (Next on the last slide) drops focus to the page. A press on the slide
   * steps forward like a clicker (the left third goes back). The buttons do
   * all of it too, for keyboards and screen readers.
   */
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const go = (step: (i: number) => number) => setAt((i) => Math.max(0, Math.min(n - 1, step(i))))
    let x0: number | null = null
    let y0 = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      // Another dialog or menu on top has the keys
      const open = [...document.querySelectorAll('dialog[open]')]
      if (open.length && !open.at(-1)!.classList.contains('h-present')) return
      // The overview has its own keys. Esc, G and O close it and leave presenting on
      if (overviewOpen.current) {
        if (e.key === 'Escape' || e.key === 'g' || e.key === 'G' || e.key === 'o' || e.key === 'O') {
          e.preventDefault()
          e.stopPropagation()
          setOverview(false)
        }
        return
      }
      // Space and Enter press a focused control. Everywhere else, space steps forward
      const onControl = e.target instanceof Element && e.target.closest(INTERACTIVE) !== null
      const k = e.key
      let to: ((i: number) => number) | null = null
      if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !e.shiftKey && !onControl)) to = (i) => i + 1
      else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || (k === ' ' && e.shiftKey && !onControl)) to = (i) => i - 1
      else if (k === 'Home') to = () => 0
      else if (k === 'End') to = () => n - 1
      else if (k === 'n' || k === 'N') setNotes((v) => !v)
      else if ((k === 'f' || k === 'F') && canFullscreen()) toggleFull()
      else if (k === 'g' || k === 'G' || k === 'o' || k === 'O') setOverview(true)
      else return
      e.preventDefault()
      if (to) go(to)
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      // Links, on slides and in the notes, open in the browser and never take over the app
      const a = target.closest('a')
      if (a) {
        e.preventDefault()
        const href = a.getAttribute('href') ?? ''
        if (!/^https?:\/\//i.test(href)) return
        if (store.platform.openExternal) store.platform.openExternal(href)
        else window.open(href, '_blank', 'noopener,noreferrer')
        return
      }
      const slideEl = target.closest('.hs-slide')
      // Selecting text to copy, or using a tab or a callout, isn't a step
      if (!slideEl || target.closest(INTERACTIVE) || !document.getSelection()?.isCollapsed) return
      const box = slideEl.getBoundingClientRect()
      const back = e.clientX < box.left + box.width / 3
      go((i) => (back ? i - 1 : i + 1))
    }
    const onTouchStart = (e: TouchEvent) => {
      x0 = e.touches.length === 1 ? e.touches[0]!.clientX : null
      y0 = e.touches.length === 1 ? e.touches[0]!.clientY : 0
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (x0 === null) return
      const dx = e.changedTouches[0]!.clientX - x0
      const dy = e.changedTouches[0]!.clientY - y0
      x0 = null
      // Sideways only: scrolling the notes isn't a swipe
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) go((i) => (dx < 0 ? i + 1 : i - 1))
    }
    // A finger has no resting pointer: the controls only fade for a mouse or a pen
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), 2500)
    }
    document.addEventListener('keydown', onKey)
    el.addEventListener('click', onClick)
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('pointermove', onMove)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('keydown', onKey)
      el.removeEventListener('click', onClick)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('pointermove', onMove)
    }
  }, [n, store])

  if (!slide) return null
  const go = (i: number) => setAt(Math.max(0, Math.min(n - 1, i)))
  const label = slideLabel(slide, at, n)
  return (
    <div ref={frame} className={`h-present-frame${idle ? ' is-idle' : ''}${notes ? ' with-notes' : ''}`}>
      <div className="h-present-stage">
        <section className={`hs-slide hs-${slide.layout}`} aria-roledescription="slide" aria-label={label}>
          <RenderedHtml html={slide.html} className="hs-body" bodyRef={body} />
        </section>
        {/* Shown only on a phone held upright (CSS), where a 16:9 slide comes out small */}
        <p className="h-present-turn">Turn your phone sideways for a bigger slide.</p>
      </div>
      {notes && (
        <aside className="h-present-notes" aria-label="Speaker notes">
          {slide.notes ? (
            <RenderedHtml html={slide.notes} className="h-present-notes-body" />
          ) : (
            <p className="h-present-notes-empty">No notes for this slide. Start a line with “Note:” to add some.</p>
          )}
        </aside>
      )}
      {overview && (
        <div className="h-present-overview">
          <SlideThumbs
            slides={deck.slides}
            current={at}
            label="All slides"
            className="is-grid"
            autoFocus
            onPick={(i) => {
              setAt(i)
              setOverview(false)
            }}
          />
        </div>
      )}
      <div className="h-toolbar h-present-bar">
        <IconButton icon="back" label="Previous slide" hotkey="ArrowLeft" disabled={at === 0} onClick={() => go(at - 1)} />
        <Button
          variant="ghost"
          className="h-present-count"
          tooltip="All slides"
          hotkey="G"
          aria-label={`Slide ${at + 1} / ${n}. Show all slides`}
          aria-expanded={overview}
          onClick={() => setOverview((v) => !v)}
        >
          {at + 1} / {n}
        </Button>
        <IconButton icon="forward" label="Next slide" hotkey="ArrowRight" disabled={at === n - 1} onClick={() => go(at + 1)} />
        <span className="h-toolbar-sep" />
        <IconButton icon="comment" label="Speaker notes" hotkey="N" aria-pressed={notes} onClick={() => setNotes((v) => !v)} />
        {canFullscreen() && <IconButton icon="expand" label="Full screen" hotkey="F" aria-pressed={full} onClick={toggleFull} />}
        <IconButton icon="x" label="End presentation" hotkey="Escape" onClick={onClose} />
      </div>
      <p className="sr-only" aria-live="polite">
        Slide {label}
      </p>
    </div>
  )
}
