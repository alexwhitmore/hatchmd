import type { Store } from './store.ts'
import { isBoard } from './views.ts'
import { warmRead } from './warmReads.ts'
import { BasesView, BoardView, CanvasView, CollectionEmbed } from './screens.ts'

/**
 * Intent preloading: rest the pointer on a note (a row in the tree, a link in
 * a note, a row in a collection) or press it, and the note starts loading
 * before the click. A note is read and parsed so the editor only has to show
 * it: opening takes that read instead of reading again. A canvas or
 * collection fetches its code. The click itself is unchanged.
 *
 * Mouse and pen only. On touch a press is often the start of a scroll, so
 * nothing loads early there and nothing is wasted. Keyboard focus counts too:
 * tabbing or arrowing onto a row and staying there warms it. Where the browser
 * predicts the pointer's next position (getPredictedEvents), the rest starts
 * counting where the pointer is about to be, a frame or two before it gets
 * there, and only warms if it arrives.
 * With data saver on, screen code waits for the click.
 */

/** How long the pointer rests on something before it counts as intent */
const INTENT_MS = 80

/** The screen code each kind of file opens with, loaded once (screens.ts) */
const chunks = {
  canvas: () => CanvasView.preload(),
  bases: () => Promise.all([BasesView.preload(), CollectionEmbed.preload()]),
  board: () => Promise.all([BoardView.preload(), BasesView.preload(), CollectionEmbed.preload()]),
}

/** The vault path an element opens, if it opens one */
function pathOf(store: Store, el: Element | null): string | null {
  const row = el?.closest<HTMLElement>('[data-path]')
  if (row?.dataset.path) return row.dataset.path
  const link = el?.closest<HTMLElement>('.h-editor .h-wikilink[data-target]:not(.unresolved, .embed)')
  if (!link) return null
  return store.state.vault?.resolveLink(link.dataset.target!, store.state.activePath ?? undefined) ?? null
}

/** The person asked the browser to save data, so code downloads wait for the click */
function saveData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
}

/** Start loading what opening `path` will need. Safe to call often. */
function warmPath(store: Store, path: string) {
  if (path === store.state.activePath) return
  if (path.endsWith('.base') && !store.state.features.collections) return
  if (isBoard(path)) return void (saveData() || chunks.board())
  if (path.endsWith('.base')) return void (saveData() || chunks.bases())
  // Not for a feature turned off (Settings, Features): opening shows a page that says so
  if (path.endsWith('.canvas')) return void (saveData() || !store.state.features.canvas || chunks.canvas())
  if (!path.endsWith('.md')) return
  const vault = store.state.vault
  if (!vault?.has(path)) return
  // The click takes this same read (noteSync.ts), and the parse matches it, so opening skips both
  void warmRead(vault, path).then((md) => {
    if (md !== null) store.editor?.prepare(md)
  })
}

/** Watch the page for intent. Returns the function that stops watching. */
export function watchIntent(store: Store): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: string | null = null
  // One warm per path while the pointer stays, so wiggling on a row doesn't read it again
  let warmed: string | null = null
  const fire = (path: string) => {
    clearTimeout(timer)
    pending = null
    if (warmed === path) return
    warmed = path
    warmPath(store, path)
  }
  /**
   * The pointer is on, or about to be on, something that opens `path`. `still`
   * checks the guess once the rest is over, for intent that was only predicted.
   */
  const rest = (path: string | null, still?: () => boolean) => {
    if (path === pending) return
    clearTimeout(timer)
    pending = path
    if (path) timer = setTimeout(() => (!still || still() ? fire(path) : (pending = null)), INTENT_MS)
  }
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    rest(pathOf(store, e.target as Element | null))
  }
  // Where the pointer will be next, while it heads for something from a place that opens nothing.
  // Only a moving mouse with no button held, so drags don't count. On a row, pointerover already
  // says enough, and skipping the lookup there keeps moves cheap. The rest counts from the guess,
  // and only warms if the pointer really ended up there.
  let x = 0
  let y = 0
  const move = (e: PointerEvent) => {
    x = e.clientX
    y = e.clientY
    if (pending || e.pointerType !== 'mouse' || e.buttons) return
    const next = e.getPredictedEvents?.().at(-1)
    if (!next) return
    const path = pathOf(store, document.elementFromPoint(next.clientX, next.clientY))
    if (path) rest(path, () => pathOf(store, document.elementFromPoint(x, y)) === path)
  }
  // Keyboard focus only (not clicks or focus moved by code), after the same short rest,
  // so holding an arrow key through the tree doesn't read every row it passes
  const focus = (e: FocusEvent) => {
    const el = e.target as Element | null
    if (!el?.matches(':focus-visible')) return
    const path = pathOf(store, el)
    if (path) rest(path, () => document.activeElement === el)
  }
  const out = (e: PointerEvent) => {
    if (pathOf(store, e.relatedTarget as Element | null) === pending) return
    clearTimeout(timer)
    pending = null
    warmed = null
  }
  const down = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.button !== 0) return
    const path = pathOf(store, e.target as Element | null)
    if (path) fire(path)
  }
  document.addEventListener('pointerover', over, { passive: true })
  document.addEventListener('pointermove', move, { passive: true })
  document.addEventListener('pointerout', out, { passive: true })
  document.addEventListener('focusin', focus, { passive: true })
  document.addEventListener('pointerdown', down, { capture: true, passive: true })
  return () => {
    clearTimeout(timer)
    document.removeEventListener('pointerover', over)
    document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerout', out)
    document.removeEventListener('focusin', focus)
    document.removeEventListener('pointerdown', down, { capture: true })
  }
}
