import uiMapText from '../../../docs/ui-map.md?raw'
import type { Store } from './store.ts'
import { namesByFile, parseUiMap } from './uiMap.ts'

/** Shared controls name the control, not the part of the app it's in, so the label looks further out */
const SHARED = new Set(['packages/app/src/components/ui.tsx', 'packages/app/src/components/Icon.tsx'])

/**
 * The source overlay, for the dev server. Hold Option+Shift (Alt+Shift) and
 * point at anything: it's outlined, with what the app calls it (its name in
 * docs/ui-map.md, so people and agents use the same words) and the file and
 * line that drew it. Click to copy both, to paste into an agent or an editor. Elements
 * carry their source as data-src, which only the dev server adds (see
 * hatchSource in ../vite.ts), so in a build this never loads.
 */
export function installSourceOverlay(store: Store, held: boolean): () => void {
  const box = document.createElement('div')
  box.className = 'h-dev-source'
  box.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  box.append(label)
  let on = held
  let current: HTMLElement | null = null
  const names = namesByFile(parseUiMap(uiMapText))
  /** The name of the nearest part of the app around el, like "Page outline" */
  const nameOf = (el: HTMLElement): string | null => {
    for (let at: HTMLElement | null = el; at; at = at.parentElement?.closest<HTMLElement>('[data-src]') ?? null) {
      const file = at.dataset.src?.replace(/:\d+$/, '') ?? ''
      const found = SHARED.has(file) ? undefined : names.get(file)
      if (found) return found.slice(0, 3).join(' or ')
    }
    return null
  }
  const text = (el: HTMLElement) => {
    const name = nameOf(el)
    return name ? `${name} · ${el.dataset.src ?? ''}` : (el.dataset.src ?? '')
  }

  const show = (el: HTMLElement | null) => {
    current = el
    if (!el) {
      box.remove()
      return
    }
    const r = el.getBoundingClientRect()
    Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
    label.textContent = text(el)
    // The label sits above the element, or inside it at the top of the window
    box.classList.toggle('below', r.top < 24)
    if (!box.isConnected) document.body.append(box)
  }
  const at = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)
    return el && !box.contains(el) ? el.closest<HTMLElement>('[data-src]') : null
  }
  let last = { x: 0, y: 0 }
  const move = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY }
    // The pointer knows the keys too, so a release missed while this loaded doesn't leave it on
    on = e.altKey && e.shiftKey
    show(on ? at(e.clientX, e.clientY) : null)
  }
  const keys = (e: KeyboardEvent) => {
    const held = e.altKey && e.shiftKey
    if (held === on) return
    on = held
    show(on ? at(last.x, last.y) : null)
  }
  const click = (e: MouseEvent) => {
    if (!on || !e.altKey || !e.shiftKey || !current?.dataset.src) return
    e.preventDefault()
    e.stopPropagation()
    const src = text(current)
    void navigator.clipboard.writeText(src).then(
      () => store.notify(`Copied ${src}`),
      () => store.notify(src),
    )
  }
  const blur = () => {
    on = false
    show(null)
  }
  addEventListener('pointermove', move, { passive: true })
  addEventListener('keydown', keys, true)
  addEventListener('keyup', keys, true)
  addEventListener('click', click, true)
  addEventListener('blur', blur)
  return () => {
    box.remove()
    removeEventListener('pointermove', move)
    removeEventListener('keydown', keys, true)
    removeEventListener('keyup', keys, true)
    removeEventListener('click', click, true)
    removeEventListener('blur', blur)
  }
}
