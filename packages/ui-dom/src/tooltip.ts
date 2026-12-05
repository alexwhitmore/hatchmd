/**
 * Tooltips for controls that are only an icon, drawn by Hatch instead of the
 * browser (the browser's `title` waits a second and a half, then shows in the
 * system font, far from the button).
 *
 * One tooltip for the whole page, found by delegation, so React and
 * hand-built DOM get it the same way with no wiring:
 *
 * - Every `.h-icon-btn` and `.h-swatch` shows one. The text is `data-tip`,
 *   or the button's `aria-label` when there is no `data-tip`.
 * - Anything else opts in with `data-tip`.
 * - Text that may be cut off with an ellipsis (a long note name) opts in with
 *   `data-tip-cut`: it shows its own full text, and only while it is cut off.
 * - A shortcut in `aria-keyshortcuts` shows after the text, the way this
 *   device writes it. Use {@link hotkeyAria} to set it from a Hatch hotkey.
 *
 * It shows after a short wait on hover, and at once while moving along a
 * row of buttons. Keyboard focus shows it too. It never takes the pointer,
 * hides on a press, Escape or scroll, and doesn't show on touch.
 *
 * The tooltip is `aria-hidden`: its text is already the button's name, and
 * the shortcut is in `aria-keyshortcuts`, so a screen reader hears each once.
 */

import { isMacDevice as isMac, keyLabel, keysElement, parseHotkey } from './hotkeys.ts'

/** How long the pointer rests on a button before its tooltip shows */
const DELAY_MS = 400
/** After one hides, the next shows at once for this long (moving along a toolbar) */
const WARM_MS = 500
/** Space between the button and its tooltip */
const GAP = 6
/** The tooltip stays this far inside the window */
const EDGE = 8

const ANCHORS = '[data-tip], [data-tip-cut], .h-icon-btn, .h-swatch'

/** "Mod-Shift-o" (the way commands write hotkeys) as `aria-keyshortcuts` wants it: "Meta+Shift+O" on a Mac */
export function hotkeyAria(hotkey: string, mac = isMac): string {
  const { mods, key } = parseHotkey(hotkey)
  const name = key.length === 1 ? key.toUpperCase() : key
  const meta = (mac && mods.has('mod')) || mods.has('meta')
  const control = (!mac && mods.has('mod')) || mods.has('ctrl')
  return [meta && 'Meta', control && 'Control', mods.has('alt') && 'Alt', mods.has('shift') && 'Shift', name].filter(Boolean).join('+')
}

/** The keys of an `aria-keyshortcuts` value, as this device labels them. Only the first shortcut, when it lists several */
export function shortcutKeys(aria: string, mac = isMac): string[] {
  const first = aria.trim().split(/\s+/)[0]
  if (!first) return []
  const parts = first.split('+')
  const key = parts.pop()!
  const has = (m: string) => parts.includes(m)
  const shown = key === 'Delete' && mac ? '⌫' : keyLabel(key, mac)
  // The order each system writes them in
  const mods = mac
    ? [has('Control') && '⌃', has('Alt') && '⌥', has('Shift') && '⇧', has('Meta') && '⌘']
    : [has('Control') && 'Ctrl', has('Meta') && 'Win', has('Alt') && 'Alt', has('Shift') && 'Shift']
  return [...mods.filter((m): m is string => !!m), shown]
}

/** What a tooltip says for `el`: its text and shortcut keys, or nothing */
export function tipFor(el: Element): { text: string; keys: string[] } | null {
  if (el.hasAttribute('data-tip-cut')) {
    // Only when the ellipsis hides part of it
    if (el.scrollWidth <= el.clientWidth) return null
    const full = (el.textContent ?? '').trim()
    return full ? { text: full, keys: [] } : null
  }
  const text = (el.getAttribute('data-tip') ?? el.getAttribute('aria-label') ?? '').trim()
  if (!text) return null
  return { text, keys: shortcutKeys(el.getAttribute('aria-keyshortcuts') ?? '') }
}

interface Installed {
  count: number
  remove(): void
}
const installed = new WeakMap<Document, Installed>()

/**
 * Turn tooltips on for a page. Call once where the app mounts; more calls
 * share the first. Returns a function that turns them off again.
 */
export function installTooltips(doc: Document = document): () => void {
  let it = installed.get(doc)
  if (!it) {
    it = { count: 0, remove: start(doc) }
    installed.set(doc, it)
  }
  it.count++
  const own = it
  let done = false
  return () => {
    if (done) return
    done = true
    if (--own.count > 0) return
    own.remove()
    installed.delete(doc)
  }
}

function start(doc: Document): () => void {
  const win = doc.defaultView ?? window
  const tip = doc.createElement('div')
  tip.className = 'h-tooltip'
  tip.setAttribute('role', 'tooltip')
  tip.setAttribute('aria-hidden', 'true')
  // The top layer, so it shows over a modal dialog too
  const layered = 'showPopover' in tip
  if (layered) tip.setAttribute('popover', 'manual')
  tip.hidden = true
  doc.body.append(tip)

  /** The control the tooltip is for, shown or waiting */
  let anchor: Element | null = null
  /** A press hides it until the pointer leaves that control */
  let quietOn: Element | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let watch: ReturnType<typeof setInterval> | undefined
  let warmUntil = 0
  /** Where the control was when the tooltip was asked for */
  let at: DOMRect | null = null

  const anchorOf = (t: EventTarget | null): Element | null => {
    const el = t instanceof win.Element ? t.closest(ANCHORS) : null
    if (!el || (el as HTMLButtonElement).disabled) return null
    // An open menu or popover already says what the button is for
    if (el.hasAttribute('aria-haspopup') && el.getAttribute('aria-expanded') === 'true') return null
    return tipFor(el) ? el : null
  }

  const place = (el: Element) => {
    const r = el.getBoundingClientRect()
    const t = tip.getBoundingClientRect()
    const vw = doc.documentElement.clientWidth
    const vh = doc.documentElement.clientHeight
    // Below, unless there isn't room, then above
    const below = r.bottom + GAP + t.height <= vh - EDGE || r.top - GAP - t.height < EDGE
    const top = below ? r.bottom + GAP : r.top - GAP - t.height
    const left = Math.min(Math.max(EDGE, r.left + r.width / 2 - t.width / 2), vw - EDGE - t.width)
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
    tip.dataset.side = below ? 'below' : 'above'
  }

  const show = (el: Element, instant: boolean) => {
    const what = tipFor(el)
    if (!what || !el.isConnected) return
    anchor = el
    at = el.getBoundingClientRect()
    const label = doc.createElement('span')
    label.textContent = what.text
    const parts: Node[] = [label]
    if (what.keys.length) parts.push(keysElement(doc, what.keys))
    tip.replaceChildren(...parts)
    if (!tip.isConnected) doc.body.append(tip)
    tip.classList.toggle('instant', instant)
    // A full name can be long: it wraps instead of being cut off again
    tip.classList.toggle('wrap', el.hasAttribute('data-tip-cut'))
    tip.hidden = false
    // Text too long for one line wraps instead of ending in "…" (scripts/fit-check.py flags it, so it gets shortened)
    if (label.scrollWidth > label.clientWidth + 1) tip.classList.add('wrap')
    if (layered) {
      // Shown again each time, so it sits above a dialog that opened since
      if (tip.matches(':popover-open')) tip.hidePopover()
      tip.showPopover()
    }
    place(el)
    // A control that goes away (its row redrawn) takes its tooltip with it
    clearInterval(watch)
    watch = setInterval(() => {
      if (!anchor?.isConnected) hide()
    }, 250)
  }

  const hide = (warm = true) => {
    clearTimeout(timer)
    timer = undefined
    clearInterval(watch)
    if (!tip.hidden && warm) warmUntil = Date.now() + WARM_MS
    if (layered && tip.matches(':popover-open')) tip.hidePopover()
    tip.hidden = true
    anchor = null
  }

  const want = (el: Element) => {
    if (el === anchor) return
    clearTimeout(timer)
    if (!tip.hidden || Date.now() < warmUntil) {
      show(el, true)
      return
    }
    anchor = el
    at = el.getBoundingClientRect()
    timer = setTimeout(() => show(el, false), DELAY_MS)
  }

  const onOver = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    const el = anchorOf(e.target)
    if (el === quietOn) return
    quietOn = null
    if (el) want(el)
    else if (anchor) hide()
  }
  const onOut = (e: PointerEvent) => {
    if (!anchor) return
    // Still inside the same control (moving from its icon to its padding)
    const to = e.relatedTarget instanceof win.Node ? e.relatedTarget : null
    if (to && anchor.contains(to)) return
    if (!to || !anchorOf(to)) {
      quietOn = null
      hide()
    }
  }
  const onDown = (e: PointerEvent) => {
    quietOn = e.target instanceof win.Element ? e.target.closest(ANCHORS) : null
    hide(false)
  }
  const onFocus = (e: FocusEvent) => {
    const el = anchorOf(e.target)
    // Only focus from the keyboard. A click focuses too, and was just hidden
    if (!el || el === quietOn || !el.matches(':focus-visible')) return
    want(el)
  }
  const onBlur = (e: FocusEvent) => {
    if (anchor && e.target === anchor) hide()
  }
  const onKey = (e: KeyboardEvent) => {
    // Escape only hides the tooltip. Whatever else listens still hears it
    if (e.key === 'Escape' || !tip.hidden) hide(false)
  }
  // Only scrolling that moves the control: a list scrolling beside it changes nothing
  const onScroll = () => {
    if (!anchor || !at) return
    const r = anchor.getBoundingClientRect()
    if (Math.abs(r.left - at.left) > 1 || Math.abs(r.top - at.top) > 1) hide(false)
  }
  const onBlurWindow = () => hide(false)

  const opts = { capture: true, passive: true } as const
  doc.addEventListener('pointerover', onOver, opts)
  doc.addEventListener('pointerout', onOut, opts)
  doc.addEventListener('pointerdown', onDown, opts)
  doc.addEventListener('focusin', onFocus, opts)
  doc.addEventListener('focusout', onBlur, opts)
  doc.addEventListener('keydown', onKey, opts)
  doc.addEventListener('scroll', onScroll, opts)
  win.addEventListener('blur', onBlurWindow)
  return () => {
    hide(false)
    doc.removeEventListener('pointerover', onOver, opts)
    doc.removeEventListener('pointerout', onOut, opts)
    doc.removeEventListener('pointerdown', onDown, opts)
    doc.removeEventListener('focusin', onFocus, opts)
    doc.removeEventListener('focusout', onBlur, opts)
    doc.removeEventListener('keydown', onKey, opts)
    doc.removeEventListener('scroll', onScroll, opts)
    win.removeEventListener('blur', onBlurWindow)
    tip.remove()
  }
}
