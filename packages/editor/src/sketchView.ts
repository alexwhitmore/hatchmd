import { loadSketch } from '@hatch/blocks'

/**
 * A sketch in a note. Until the code that draws sketches arrives, it shows a
 * stand-in about its size, then draws. It waits to draw in until it scrolls
 * into view, and when its text changes, draws only what is new.
 */
export function sketchView(out: HTMLElement, redraw: () => void) {
  let before = new Set<string>()
  let gone = false
  // Each redraw puts a new figure in: watch that one
  let seen = false
  let io: IntersectionObserver | null = null
  const watch = () => {
    io?.disconnect()
    const fig = out.querySelector<HTMLElement>('.hb-sketch')
    if (seen || !fig || typeof IntersectionObserver === 'undefined') return
    io = new IntersectionObserver((es) => {
      const now = out.querySelector('.hb-sketch')
      if (!es.some((e) => e.isIntersecting)) return now?.setAttribute('data-hb-later', '')
      seen = true
      now?.removeAttribute('data-hb-later')
      io?.disconnect()
    })
    io.observe(fig)
  }
  return {
    /** Call before drawing again */
    before() {
      before = sketchKeys(out)
    },
    /** Call after drawing */
    after() {
      if (out.querySelector('.hb-sketch[data-hb-wait]')) {
        // Offline: the stand-in stays, and the next redraw tries again
        loadSketch().then(
          () => gone || redraw(),
          () => {},
        )
        return
      }
      keepSketch(out, before)
      watch()
    },
    destroy() {
      gone = true
      io?.disconnect()
    },
  }
}

/** The strokes a sketch shows now, before it draws again */
const sketchKeys = (root: HTMLElement): Set<string> =>
  root.querySelector('.hb-sketch[data-hb-wait]') ? new Set() : new Set([...root.querySelectorAll<SVGElement>('.hb-sketch [data-k]')].map((el) => el.dataset.k!))

/**
 * After a redraw: what was there stays still. When the edit only added (a new
 * line, a new name after an arrow), what it added draws in quickly. When it
 * changed something already there (a name being typed), the new version shows
 * at once, the way typed text does.
 */
function keepSketch(root: HTMLElement, before: Set<string>) {
  if (!before.size) return
  const fresh: SVGElement[] = []
  const now = new Set<string>()
  root.querySelectorAll<SVGElement>('.hb-sketch [data-k]').forEach((el) => {
    now.add(el.dataset.k!)
    if (before.has(el.dataset.k!)) el.classList.add('hb-sk-done')
    else fresh.push(el)
  })
  if ([...before].some((k) => !now.has(k))) {
    for (const el of fresh) el.classList.add('hb-sk-done')
    return
  }
  const num = (el: SVGElement, name: string) => parseFloat(el.style.getPropertyValue(name)) || 0
  const first = Math.min(...fresh.map((el) => num(el, '--d')))
  const span = Math.max(0, ...fresh.map((el) => num(el, '--d') + num(el, '--t') - first))
  const k = span > QUICK ? QUICK / span : 1
  for (const el of fresh) {
    el.style.setProperty('--d', `${((num(el, '--d') - first) * k).toFixed(2)}s`)
    if (el.style.getPropertyValue('--t')) el.style.setProperty('--t', `${Math.max(0.03, num(el, '--t') * k).toFixed(2)}s`)
  }
}

/** Seconds that what an edit adds takes to draw in */
const QUICK = 0.6
