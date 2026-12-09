import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'

/** Whether this gesture should tap. Reduced motion is always silent. A mouse context menu is a right-click, not a long-press. */
export function hapticKind(input: { type: 'contextmenu' | 'dragstart'; pointerType: string; reorder: boolean; reducedMotion: boolean }): 'impact' | null {
  if (input.reducedMotion) return null
  if (input.type === 'contextmenu') return input.pointerType === 'touch' ? 'impact' : null
  if (input.type === 'dragstart') return input.reorder ? 'impact' : null
  return null
}

const REORDER = '.h-tree-row, .h-board-card, .h-base-bcard, .h-base-cal-note'

/** A drag that reorders a row, a board card, or a calendar note. An image drag does not match. */
export function isReorderTarget(target: Element | null): boolean {
  return !!target?.closest(REORDER)
}

function fromEvent(e: Event): Element | null {
  if (e.target instanceof Element) return e.target
  return e.target instanceof Node ? e.target.parentElement : null
}

/** A light tap on a touch long-press and on a reorder drag. Nothing when the person asked for less motion. */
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
    'dragstart',
    (e) => {
      tap(hapticKind({ type: 'dragstart', pointerType, reorder: isReorderTarget(fromEvent(e)), reducedMotion: reduced() }))
    },
    true,
  )
}
