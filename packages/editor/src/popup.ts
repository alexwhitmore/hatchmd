import { onViewportChange } from '@hatch/ui-dom'
import { visibleBounds } from './bounds.ts'
import type { EditorView } from 'prosemirror-view'

/**
 * The menu that opens at the caret: the slash menu and suggestions inside
 * components. One piece of code draws it, places it, keeps the screen reader
 * wiring on the editor (aria-controls, aria-activedescendant) and announces
 * the highlighted option, so both menus look and behave the same.
 */

/** One row in a caret popup. */
export interface PopupOption {
  /** Stable id for the row */
  key: string
  /** Builds the option's content; called only when the list changes */
  render(el: HTMLElement): void
  /** Spoken when it's highlighted */
  speak: string
  /** The group it belongs to. A quiet heading starts each group */
  group?: string
  /** Fills the card beside the menu while this option is highlighted: what it makes, and an example */
  preview?(el: HTMLElement): void
}

/** The preview card's width. It shows only where it fits beside the menu */
const PREVIEW_W = 232
/** The menu's tallest (its CSS max-height) and the shortest it gets squeezed to: about three rows */
const MAX_H = 360
const MIN_H = 132
/** A phone: a touch screen with no hover, where the on-screen keyboard takes much of the screen */
const phone = () => typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse) and (max-width: 759px)').matches
/** Space between the caret's line and the menu */
const GAP = 6

let seq = 0

/** Open the shared menu at the caret, used by the slash menu and block suggestions. `label` names the list for screen readers. */
export function caretPopup(view: EditorView, o: { label: string; className?: string; width?: number; onDismiss?: () => void }) {
  const id = `h-popup-${++seq}`
  const menu = document.createElement('div')
  menu.className = `h-slash${o.className ? ` ${o.className}` : ''}`
  menu.id = id
  menu.setAttribute('role', 'listbox')
  menu.setAttribute('aria-label', o.label)
  menu.hidden = true
  const live = document.createElement('div')
  live.className = 'h-visually-hidden'
  live.setAttribute('role', 'status')
  // Beside the menu: a look at the highlighted option. The list already names it, so screen readers skip this
  const side = document.createElement('div')
  side.className = 'h-slash-preview'
  side.setAttribute('aria-hidden', 'true')
  side.inert = true
  side.hidden = true
  document.body.append(menu, side, live)
  let shownKey = ''
  let spoken = ''
  let sideKey = ''
  let shownOpt: PopupOption | undefined
  let bounds: ReturnType<typeof visibleBounds> | null = null
  let shownAt = 0
  /** The last press on a row was a finger's */
  let touched = false
  let stopFollow: (() => void) | undefined
  let stopOutside: (() => void) | undefined

  /**
   * A press anywhere outside the menu closes it (o.onDismiss tells its owner). A
   * press in the note just moves the caret as usual; elsewhere (the top bar, the
   * sidebar) the press only closes the menu, so it never opens a second one over it
   */
  function watchOutside() {
    if (stopOutside || !o.onDismiss) return
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null
      if (!t || menu.contains(t) || side.contains(t)) return
      o.onDismiss?.()
      if (view.dom.contains(t)) return
      const swallow = (c: MouseEvent) => {
        off()
        c.preventDefault()
        c.stopPropagation()
      }
      const off = () => {
        removeEventListener('click', swallow, true)
        clearTimeout(timer)
      }
      addEventListener('click', swallow, true)
      const timer = setTimeout(off, 600)
    }
    // Another menu opening (a shortcut, a button) closes this one: one menu at a time
    const other = () => o.onDismiss?.()
    addEventListener('pointerdown', down, true)
    addEventListener('hatch:menu-open', other)
    stopOutside = () => {
      removeEventListener('pointerdown', down, true)
      removeEventListener('hatch:menu-open', other)
    }
  }

  /**
   * Put the menu at the caret, inside what's on screen (under the top bar, above
   * a phone's keyboard). Below the caret if it fits there, else above it, else on
   * the roomier side, shortened to fit so no row is ever hidden
   */
  function place() {
    let c: { top: number; bottom: number; left: number }
    try {
      c = view.coordsAtPos(shownAt)
    } catch {
      return // The note changed under a stale position: the next show places it
    }
    const b = visibleBounds(view.dom)
    const room = b.bottom - b.top
    const w = o.width ?? 320
    menu.style.left = `${Math.max(b.left, Math.min(c.left, b.right - w))}px`
    if (phone()) {
      // On a phone the keyboard leaves little room: the menu takes all of it, from under the top bar to just above
      // the keyboard, whenever its list is longer than fits beside the caret's line. Shorter lists sit beside the line
      // Its full height, measured without lifting the cap: lifting it would scroll the list back to its top, under
      // a finger that is about to land on a row
      const want = menu.scrollHeight + menu.offsetHeight - menu.clientHeight
      const below = b.bottom - (c.bottom + GAP)
      const above = c.top - GAP - b.top
      const h = Math.min(want, room)
      menu.style.maxHeight = `${h}px`
      const top = want <= below ? c.bottom + GAP : want <= above ? c.top - GAP - h : b.top
      menu.style.top = `${Math.max(b.top, Math.min(top, b.bottom - h))}px`
    } else {
      menu.style.maxHeight = ''
      const want = Math.min(MAX_H, menu.offsetHeight)
      const below = b.bottom - (c.bottom + GAP)
      const above = c.top - GAP - b.top
      const down = below >= want || (above < want && below >= above)
      const h = Math.min(room, Math.max(MIN_H, Math.min(want, down ? below : above)))
      if (h < want) menu.style.maxHeight = `${h}px`
      const top = down ? c.bottom + GAP : c.top - GAP - h
      menu.style.top = `${Math.max(b.top, Math.min(top, b.bottom - h))}px`
    }
    bounds = b
    placePreview(shownOpt, b)
  }
  // The card follows its row when the list scrolls
  menu.addEventListener('scroll', () => {
    if (bounds && !side.hidden) placePreview(shownOpt, bounds)
  })

  /** The card beside the menu, level with the highlighted row, on whichever side has room. None when neither has */
  function placePreview(opt: PopupOption | undefined, b: ReturnType<typeof visibleBounds>) {
    const row = menu.querySelector('[aria-selected="true"]')
    if (!opt?.preview || !row) {
      side.hidden = true
      return
    }
    const m = menu.getBoundingClientRect()
    const x = m.right + 6 + PREVIEW_W <= b.right ? m.right + 6 : m.left - 6 - PREVIEW_W >= b.left ? m.left - 6 - PREVIEW_W : null
    if (x === null) {
      side.hidden = true
      return
    }
    if (sideKey !== opt.key) {
      sideKey = opt.key
      side.replaceChildren()
      opt.preview(side)
    }
    side.hidden = false
    const r = row.getBoundingClientRect()
    side.style.left = `${x}px`
    side.style.top = `${Math.max(b.top, Math.min(Math.max(m.top, r.top - 6), b.bottom - side.offsetHeight))}px`
  }

  return {
    /** Draw `options` with `index` highlighted, anchored under document position `at` */
    show(options: PopupOption[], index: number, at: number, on: { pick(i: number): void; hover(i: number): void }, empty?: string) {
      const key = options.map((x) => `${x.group ?? ''}:${x.key}`).join('|')
      if (key !== shownKey) {
        shownKey = key
        let group: string | undefined
        menu.replaceChildren(
          ...(options.length
            ? options.flatMap((opt, i) => {
                const head: HTMLElement[] = []
                if (opt.group && opt.group !== group) {
                  const h = document.createElement('div')
                  h.className = 'h-slash-group'
                  h.setAttribute('aria-hidden', 'true')
                  h.textContent = opt.group
                  head.push(h)
                }
                group = opt.group
                const el = document.createElement('div')
                el.className = 'h-slash-item'
                el.id = `${id}-${i}`
                el.setAttribute('role', 'option')
                opt.render(el)
                // A mouse picks on the way down. A finger picks on the click that ends its tap: picked on the way down,
                // whatever the pick opens (a picker, a new block) would be under the finger when that click lands
                el.addEventListener('pointerdown', (e) => {
                  touched = e.pointerType === 'touch'
                })
                el.addEventListener('mousedown', (e) => {
                  e.preventDefault()
                  if (!touched) on.pick(i)
                })
                el.addEventListener('click', (e) => {
                  if (!touched) return
                  e.preventDefault()
                  on.pick(i)
                })
                // A tap sends a mousemove too: only a real pointer moves the highlight
                el.addEventListener('mousemove', () => !touched && on.hover(i))
                return [...head, el]
              })
            : [Object.assign(document.createElement('div'), { className: 'h-slash-empty', textContent: empty ?? 'No matches' })]),
        )
      }
      // Keyboard highlights move at once: no transition, just the attribute
      menu.querySelectorAll('[role=option]').forEach((el, i) => el.setAttribute('aria-selected', String(i === index)))
      view.dom.setAttribute('aria-controls', id)
      if (options[index]) view.dom.setAttribute('aria-activedescendant', `${id}-${index}`)
      else view.dom.removeAttribute('aria-activedescendant')
      const say = options[index] ? `${options[index].speak}. ${index + 1} of ${options.length}.` : (empty ?? '')
      if (say !== spoken) live.textContent = spoken = say
      menu.hidden = false
      shownOpt = options[index]
      shownAt = at
      place()
      // The first option shows with its group's heading. After placing, since a shortened menu scrolls sooner
      if (index === 0) menu.scrollTop = 0
      else menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
      // The keyboard opening, closing or the page panning under it moves the visible area: follow it
      stopFollow ??= onViewportChange(() => {
        if (!menu.hidden) place()
      })
      watchOutside()
    },
    hide() {
      if (menu.hidden) return
      menu.hidden = true
      side.hidden = true
      stopFollow?.()
      stopFollow = undefined
      stopOutside?.()
      stopOutside = undefined
      shownKey = ''
      sideKey = ''
      live.textContent = spoken = ''
      // Only undo our own wiring: another menu may own it now
      if (view.dom.getAttribute('aria-controls') === id) {
        view.dom.removeAttribute('aria-controls')
        view.dom.removeAttribute('aria-activedescendant')
      }
    },
    destroy() {
      stopFollow?.()
      stopOutside?.()
      menu.remove()
      side.remove()
      live.remove()
    },
  }
}
