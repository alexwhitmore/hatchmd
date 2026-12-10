/**
 * The part of the window the person can actually see, and whether an
 * on-screen keyboard is covering the rest.
 *
 * Phones differ in what the keyboard does to the page. Some browsers shrink
 * the window (`innerHeight` drops), others leave the window alone and lay the
 * keyboard over it, shrinking only the visual viewport and sometimes scrolling
 * it. `visibleViewport()` is right in both: the window, cut to the visual
 * viewport. Menus placed inside it never open under the keyboard, on any
 * device, with nothing to detect by name.
 *
 * `installKeyboardWatch()` keeps `--h-keyboard` (the keyboard's height over
 * the window, 0 when it pushes the window up instead), `--h-visible-h` (the
 * visible area's height, for menus' max-height) and `data-keyboard` (set
 * while a phone keyboard is open) on the root element for the styles, and tells
 * listeners when the visible area moves, so an open menu can follow it.
 */

/** The visible part of the window, in the same coordinates as `getBoundingClientRect()` */
export interface ViewportBox {
  top: number
  bottom: number
  left: number
  right: number
}

/**
 * The parts of the window under the notch, the status bar, rounded corners and the home bar
 * (`env(safe-area-inset-*)`, kept as `--h-safe-*` on the root by @hatch/theme). 0 everywhere else
 */
function safeInsets(): ViewportBox {
  const none = { top: 0, bottom: 0, left: 0, right: 0 }
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined' || !document.documentElement) return none
  const s = getComputedStyle(document.documentElement)
  const px = (side: string) => parseFloat(s.getPropertyValue(`--h-safe-${side}`)) || 0
  return { top: px('top'), bottom: px('bottom'), left: px('left'), right: px('right') }
}

/** The window cut to the visual viewport and kept clear of the notch and home bar: what's on screen above the keyboard */
export function visibleViewport(): ViewportBox {
  const safe = safeInsets()
  const box = { top: safe.top, bottom: innerHeight - safe.bottom, left: safe.left, right: innerWidth - safe.right }
  const vv = typeof visualViewport === 'undefined' ? null : visualViewport
  // Pinched in, the visual viewport is a small window onto the page: keep placing against the whole window
  // A phone keyboard often brings a strip above it (the address bar, autofill, a Done button) that some browsers
  // count as visible. Keep a menu clear of it, with room to spare
  const k = keyboardState()
  // The editor's format bar sits on top of the keyboard, so nothing floats under it
  const strip = k.open ? Math.max(KEYBOARD_STRIP, barHeight) : 0
  const limit = innerHeight - k.cover
  if (!vv || vv.scale > 1.01) return { ...box, bottom: Math.min(box.bottom, limit) - strip }
  return {
    top: Math.max(box.top, vv.offsetTop),
    bottom: Math.min(box.bottom, vv.offsetTop + vv.height, limit) - strip,
    left: Math.max(box.left, vv.offsetLeft),
    right: Math.min(box.right, vv.offsetLeft + vv.width),
  }
}

/** Height of a bar the app keeps on top of the keyboard (the editor's format bar). 0 when there is none */
let barHeight = 0

/** A bar now sits on top of the keyboard, this tall (0 when it goes). Menus and the caret stay clear of it */
export function reportKeyboardBar(height: number): void {
  const next = Math.max(0, Math.round(height))
  if (next === barHeight) return
  barHeight = next
  listeners.forEach((fn) => fn())
}

/** Kept clear above an open phone keyboard, for the strip some browsers put on top of it (iOS Chrome's address bar is about 20px) */
const KEYBOARD_STRIP = 28

/** A text field or editable area has focus, so a phone shows its keyboard */
function typing(): boolean {
  const el = document.activeElement as (HTMLElement & { readOnly?: boolean; type?: string }) | null
  if (!el) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA') return !el.readOnly
  if (el.tagName === 'INPUT') return !el.readOnly && !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(el.type ?? '')
  return false
}

/** A touch screen being used by touch: no hover, a coarse pointer, and not just driven from a keyboard. A field focused here pops the keyboard up */
export function touchFirst(): boolean {
  if (typeof matchMedia !== 'function' || !matchMedia('(hover: none) and (pointer: coarse)').matches) return false
  return document.documentElement.dataset.input !== 'keyboard'
}

/** How tall a gap counts as a keyboard rather than browser bars coming and going */
const KEYBOARD_MIN = 120

/** Height the native shell reported, when the visual viewport does not move. Null while the keyboard is closed. */
let shellCover: number | null = null

function measuredCover(): number {
  const vv = typeof visualViewport === 'undefined' ? null : visualViewport
  if (!vv || vv.scale > 1.01) return 0
  return Math.max(0, Math.round(innerHeight - vv.offsetTop - vv.height))
}

/** The shell height, or 0 when the browser already shows the gap or has already shrunk the window. */
function shellOverlay(measured: number): number {
  if (shellCover == null || shellCover < KEYBOARD_MIN) return 0
  if (measured >= KEYBOARD_MIN) return 0
  if (innerHeight < shellCover + 160) return 0
  return shellCover
}

/**
 * The keyboard's state: `open` while a phone keyboard is up, `cover` how much
 * of the window it lays over (0 where the browser shrinks the window instead).
 * A pointer that can hover means a real keyboard, so never open there
 */
export function keyboardState(): { open: boolean; cover: number } {
  const measured = measuredCover()
  const touch = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches
  if (!touch || !typing()) return { open: false, cover: 0 }
  // Where the window itself shrinks there's no gap to measure, but a focused field on a touch screen means the keyboard is up
  const cover = Math.max(measured >= KEYBOARD_MIN ? measured : 0, shellOverlay(measured))
  return { open: true, cover }
}

const listeners = new Set<() => void>()

/** The native shell says how tall the keyboard is. Pass null when it closes. A browser that already measured the gap ignores this. */
export function reportKeyboard(cover: number | null): void {
  const next = cover == null ? null : Math.max(0, Math.round(cover))
  if (next === shellCover) return
  shellCover = next
  listeners.forEach((fn) => fn())
}

/** When to look again after focus moves: the keyboard takes about a quarter of a second to slide in */
const SETTLE_MS = [150, 350, 700]

/** Call `fn` whenever the visible area moves or resizes (the keyboard opens or closes, the page pans under it). Returns the unsubscribe */
export function onViewportChange(fn: () => void): () => void {
  listeners.add(fn)
  const vv = typeof visualViewport === 'undefined' ? null : visualViewport
  vv?.addEventListener('resize', fn)
  vv?.addEventListener('scroll', fn)
  addEventListener('resize', fn)
  return () => {
    listeners.delete(fn)
    vv?.removeEventListener('resize', fn)
    vv?.removeEventListener('scroll', fn)
    removeEventListener('resize', fn)
  }
}

/** Keep `--h-keyboard` and `data-keyboard` on `root` up to date. Returns the uninstall */
export function installKeyboardWatch(root: HTMLElement = document.documentElement): () => void {
  let frame = 0
  const update = () => {
    frame = 0
    const k = keyboardState()
    if (k.open !== (root.dataset.keyboard === 'open')) {
      if (k.open) root.dataset.keyboard = 'open'
      else delete root.dataset.keyboard
    }
    const v = visibleViewport()
    setVar(root, '--h-keyboard', `${k.cover}px`)
    setVar(root, '--h-visible-h', `${Math.round(v.bottom - v.top)}px`)
  }
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(update)
  }
  const off = onViewportChange(soon)
  // Focus moves before the keyboard animates in, and some browsers don't say when it's done: check again once it has settled
  let settle: ReturnType<typeof setTimeout>[] = []
  const focus = () => {
    soon()
    settle.forEach(clearTimeout)
    settle = SETTLE_MS.map((ms) =>
      setTimeout(() => {
        const before = `${root.style.getPropertyValue('--h-visible-h')}|${root.style.getPropertyValue('--h-keyboard')}`
        update()
        // Tell floating panels the visible area moved, if it did, so they place again
        if (before !== `${root.style.getPropertyValue('--h-visible-h')}|${root.style.getPropertyValue('--h-keyboard')}`) listeners.forEach((fn) => fn())
      }, ms),
    )
  }
  document.addEventListener('focusin', focus)
  document.addEventListener('focusout', focus)
  update()
  return () => {
    off()
    document.removeEventListener('focusin', focus)
    document.removeEventListener('focusout', focus)
    settle.forEach(clearTimeout)
    if (frame) cancelAnimationFrame(frame)
    delete root.dataset.keyboard
    root.style.removeProperty('--h-keyboard')
    root.style.removeProperty('--h-visible-h')
  }
}

/** Set a custom property only when it changes, so an unchanged value never restyles the page */
function setVar(root: HTMLElement, name: string, value: string) {
  if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value)
}
