let pressed: HTMLElement | null = null

/**
 * The control the pointer last pressed, or null once a key has been pressed
 * since. Safari and Firefox on a Mac don't focus a button when it's clicked,
 * so `document.activeElement` can't say what opened a dialog there. This can.
 */
export function pressedControl(): HTMLElement | null {
  return pressed
}

/**
 * Whether the person is using the keyboard or a pointer right now, as
 * `data-input="keyboard"` or `data-input="pointer"` on the root element.
 *
 * Things opened from the keyboard appear at once (a shortcut, Enter on a
 * button, Shift+F10, selecting with Shift+arrows), with no entrance. The
 * styles read the attribute: see "Opened from the keyboard" in 08-menus.css.
 *
 * Those styles set durations to 0, never `animation: none`: changing the
 * animation's name restarts it, so the first mouse move after a keyboard open
 * would replay the entrance. A duration change doesn't.
 */
export function installInputModality(root: HTMLElement = document.documentElement): () => void {
  const set = (mode: 'keyboard' | 'pointer') => {
    if (root.dataset.input !== mode) root.dataset.input = mode
  }
  const key = () => {
    pressed = null
    set('keyboard')
  }
  const pointer = (e: Event) => {
    const t = e.target as { closest?: (selector: string) => HTMLElement | null } | null
    pressed = t?.closest?.('button, a[href], [tabindex]') ?? null
    set('pointer')
  }
  document.addEventListener('keydown', key, true)
  document.addEventListener('pointerdown', pointer, true)
  return () => {
    document.removeEventListener('keydown', key, true)
    document.removeEventListener('pointerdown', pointer, true)
    delete root.dataset.input
    pressed = null
  }
}
