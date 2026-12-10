import { Plugin, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { canOpenLink } from './bubble.ts'

/** How long a finger rests on a link before it counts as a long-press */
const HOLD_MS = 450
/** How far a finger may drift and still be pressing, not scrolling */
const SLOP = 8

/** What a finger does on a link: tap opens it, hold picks it to edit. `mouse` gets a mouse's press, as before */
export interface FingerPress<T> {
  tap(on: T): void
  hold(on: T): void
  mouse?(on: T, e: MouseEvent): void
}

/**
 * A link under a finger, the way a phone's notes app does it: a tap opens it, a long-press picks it to edit (the
 * link's toolbar shows). Both act once the finger lifts or the hold is reached, so nothing they open is under it
 * when the tap's click lands (e2e-touch-taps). `find` says which link, if any, a press inside `root` is on.
 */
export function fingerPress<T>(root: HTMLElement, find: (target: EventTarget | null) => T | null, on: FingerPress<T>): () => void {
  let pressed: T | null = null
  let held = false
  const ac = new AbortController()
  const signal = ac.signal
  root.addEventListener(
    'pointerdown',
    (e) => {
      pressed = e.pointerType === 'touch' ? find(e.target) : null
      held = false
      if (pressed === null) return
      const link = pressed
      const x = e.clientX
      const y = e.clientY
      const timer = setTimeout(() => {
        held = true
        on.hold(link)
      }, HOLD_MS)
      const move = (m: PointerEvent) => {
        if (Math.hypot(m.clientX - x, m.clientY - y) > SLOP) stop()
      }
      const stop = () => {
        clearTimeout(timer)
        removeEventListener('pointermove', move, true)
        removeEventListener('pointerup', stop, true)
        removeEventListener('pointercancel', stop, true)
      }
      addEventListener('pointermove', move, true)
      addEventListener('pointerup', stop, true)
      addEventListener('pointercancel', stop, true)
    },
    { signal },
  )
  root.addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0) return
      if (pressed !== null) {
        // No caret, no keyboard: the finger is opening or picking the link
        e.preventDefault()
        e.stopPropagation()
        return
      }
      const link = find(e.target)
      if (link !== null) on.mouse?.(link, e)
    },
    { signal },
  )
  root.addEventListener(
    'click',
    (e) => {
      if (pressed === null || e.button !== 0) return
      const link = pressed
      pressed = null
      e.preventDefault()
      if (!held) on.tap(link)
    },
    { signal },
  )
  // Android's own long-press menu: the hold already picked the link
  root.addEventListener(
    'contextmenu',
    (e) => {
      if (pressed !== null) e.preventDefault()
    },
    { signal },
  )
  return () => ac.abort()
}

/**
 * Web and mail links in the text: a tap opens them in the browser, a long-press puts the caret in the link so its
 * toolbar shows (edit, copy, remove). Any other link (a heading in this note) takes the caret on a tap too.
 */
export function touchLinksPlugin(): Plugin {
  // A finger came down on a link: the editor must not put the caret there on the mousedown that follows
  let finger = false
  const isLink = (t: EventTarget | null) => t instanceof Element && !!t.closest('a[href]')
  return new Plugin({
    props: {
      handleDOMEvents: {
        pointerdown(_, e) {
          finger = e.pointerType === 'touch' && isLink(e.target)
          return false
        },
        mousedown(_, e) {
          if (!finger || !isLink(e.target)) return false
          e.preventDefault()
          return true
        },
      },
    },
    view(view) {
      const linkIn = (t: EventTarget | null) => {
        const a = t instanceof Element ? t.closest('a[href]') : null
        return a instanceof HTMLAnchorElement && view.dom.contains(a) ? a : null
      }
      const stop = fingerPress(view.dom, linkIn, {
        tap: (a) => {
          const href = a.getAttribute('href') ?? ''
          if (canOpenLink(href)) window.open(href, '_blank', 'noopener')
          else caretIn(view, a)
        },
        hold: (a) => caretIn(view, a),
      })
      return { destroy: stop }
    },
  })
}

/** The caret inside the link, with the focus, so the link's toolbar shows */
function caretIn(view: EditorView, a: HTMLElement) {
  try {
    const pos = view.posAtDOM(a, 0)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)))
    view.focus()
  } catch {
    // The link left the note while the finger was down
  }
}
