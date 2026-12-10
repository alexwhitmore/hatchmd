import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'

/** Whether this gesture should tap. Reduced motion is always silent. A mouse context menu is a right-click, not a long-press. */
export function hapticKind(input: { type: 'contextmenu' | 'dragstart' | 'click'; pointerType: string; reorder: boolean; toggle?: boolean; reducedMotion: boolean }): 'impact' | null {
  if (input.reducedMotion) return null
  if (input.type === 'click') return input.toggle && input.pointerType === 'touch' ? 'impact' : null
  if (input.type === 'contextmenu') return input.pointerType === 'touch' ? 'impact' : null
  if (input.type === 'dragstart') return input.reorder ? 'impact' : null
  return null
}

const REORDER = '.h-tree-row, .h-board-card, .h-base-bcard, .h-base-cal-note'

// Built from the roles' names: this matches the shared controls' markup, it doesn't make any
const TOGGLE = [...['switch', 'checkbox', 'menuitemcheckbox'].map((r) => `[role="${r}"]`), 'input[type="checkbox"]'].join(', ')

/** A switch, a checked menu row or a checkbox (a task in a note): something that flips on and off */
export function isToggle(target: Element | null): boolean {
  const el = target?.closest(TOGGLE)
  // One that can't be flipped right now stays quiet
  return !!el && !el.matches(':disabled, [aria-disabled="true"]')
}

/** A drag that reorders a row, a board card, or a calendar note. An image drag does not match. */
export function isReorderTarget(target: Element | null): boolean {
  return !!target?.closest(REORDER)
}

function fromEvent(e: Event): Element | null {
  if (e.target instanceof Element) return e.target
  return e.target instanceof Node ? e.target.parentElement : null
}

/** A light tap on a touch long-press, a reorder drag, and a switch or a task flipped by a finger. Nothing when the person asked for less motion. */
export function installHaptics(): void {
  if (!Capacitor.isNativePlatform()) return
  let pointerType = ''
  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const tap = (kind: 'impact' | null) => {
    if (kind) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
  }
  addEventListener(
    'pointerdown',
    (e) => {
      pointerType = e.pointerType
    },
    true,
  )
  addEventListener(
    'contextmenu',
    () => {
      tap(hapticKind({ type: 'contextmenu', pointerType, reorder: false, reducedMotion: reduced() }))
    },
    true,
  )
  addEventListener(
    'click',
    (e) => {
      tap(hapticKind({ type: 'click', pointerType, reorder: false, toggle: isToggle(fromEvent(e)), reducedMotion: reduced() }))
    },
    true,
  )
  addEventListener(
    'dragstart',
    (e) => {
      tap(hapticKind({ type: 'dragstart', pointerType, reorder: isReorderTarget(fromEvent(e)), reducedMotion: reduced() }))
    },
    true,
  )
}
