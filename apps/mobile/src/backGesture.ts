import { App } from '@capacitor/app'

const EDGE = 24
const SWIPE = 72
const SLOP = 48

/** Tell the app to close its top layer. False when nothing was open, so Android may exit. */
function dispatchBack(target: EventTarget = window): boolean {
  const event = new CustomEvent('hatch:back', { cancelable: true })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

/** Android's back button. Listening replaces the default, so the app exits only when nothing closed. */
export function installAndroidBack(): void {
  void App.addListener('backButton', () => {
    if (!dispatchBack()) void App.exitApp()
  })
}

/**
 * A finger swipe from the left edge, for the phones whose web view has no back gesture.
 * It never exits the app. A mouse drag is a selection, so it is ignored.
 */
export function installEdgeSwipe(target: EventTarget = window): void {
  let start: { x: number; y: number; id: number } | null = null
  const down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || e.clientX > EDGE) return
    start = { x: e.clientX, y: e.clientY, id: e.pointerId }
  }
  const up = (e: PointerEvent) => {
    if (!start || e.pointerId !== start.id) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    start = null
    if (dx > SWIPE && Math.abs(dy) < SLOP) dispatchBack(target)
  }
  target.addEventListener('pointerdown', down as EventListener, true)
  target.addEventListener('pointerup', up as EventListener, true)
  target.addEventListener(
    'pointercancel',
    ((e: PointerEvent) => {
      if (start?.id === e.pointerId) start = null
    }) as EventListener,
    true,
  )
}
