import { type DocHeading as Heading, type Editor, followHeadings, type HeadingTracker, headingsOf, jumpToHeading } from '@hatch/editor'
import { useEffect, useRef } from 'react'
import { useQuietState } from '../hooks.ts'
import { useAppState, useStore } from '../store.ts'

/** What the outline shows. Where headings sit moves with every letter typed above them, so that's kept aside (see `at` below) */
const same = (a: Heading[], b: Heading[]) => a.length === b.length && a.every((h, i) => h.text === b[i]!.text && h.level === b[i]!.level && h.id === b[i]!.id)

/** Fewer headings than this, and a note is short enough to see whole */
const MIN_HEADINGS = 3

/**
 * Quiet marks on the right edge of a long note, one per heading, the one you're in lit.
 * Point at them (or Tab to them) and they open into the list of headings to jump to.
 * Hidden while the outline panel is open, on narrow windows and on touch screens.
 */
export function PageOutline({ editor, path }: { editor: () => Editor | null; path: string | null }) {
  const store = useStore()
  const panel = useAppState((s) => s.panel)
  const [headings, setHeadings] = useQuietState<Heading[]>([], same)
  const [current, setCurrent] = useQuietState(0)
  const ref = useRef<HTMLElement>(null)
  // Where each heading is now. Typing above them moves them, which needs no redraw
  const places = useRef<number[]>([])
  const posOf = (i: number) => places.current[i] ?? headings[i]!.pos
  const tracker = useRef<HeadingTracker | null>(null)

  // Headings follow the editor: read after each edit, at most once a frame
  useEffect(() => {
    let frame = 0
    const read = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const ed = editor()
        const next = ed ? headingsOf(ed.view.state.doc) : []
        places.current = next.map((h) => h.pos)
        setHeadings(next)
        // Typing moves the headings below it without a scroll
        tracker.current?.update()
      })
    }
    read()
    const off = store.plugins.onEditorChange(read)
    return () => {
      cancelAnimationFrame(frame)
      off()
    }
  }, [store, editor, path])

  // "You are here", with the same rules as the Outline panel and docs sites (`activeHeading` in @hatch/toc)
  useEffect(() => {
    const view = editor()?.view
    if (!view || headings.length < MIN_HEADINGS) return
    const t = followHeadings(
      view,
      () => headings.map((_, i) => posOf(i)),
      (i) => setCurrent(Math.max(0, i)),
    )
    tracker.current = t
    return () => {
      t?.dispose()
      tracker.current = null
    }
    // A new note starts a new tracker, so a heading jumped to in the last one isn't kept
  }, [editor, headings, path])

  if (headings.length < MIN_HEADINGS || panel === 'outline:outline') return null
  const min = Math.min(...headings.map((h) => h.level))
  const jump = (h: Heading, i: number) => {
    const view = editor()?.view
    if (!view) return
    jumpToHeading(view, posOf(i))
    // A heading near the end can't scroll to the top: it stays marked until you scroll
    tracker.current?.pin(i)
    // The address follows, so a copied link lands on this heading
    store.router.heading(h.id, false)
  }

  return (
    <nav ref={ref} className="h-page-outline" aria-label="Headings in this note">
      <div className="h-page-ticks" aria-hidden="true">
        {headings.map((h, i) => (
          <span key={h.id} className={`h-page-tick ${i === current ? 'current' : ''}`} style={{ width: `${Math.max(6, 16 - (h.level - min) * 4)}px` }} />
        ))}
      </div>
      <ul className="h-page-outline-list">
        {headings.map((h, i) => (
          <li key={h.id}>
            <button
              type="button"
              className="h-row h-page-outline-item"
              aria-current={i === current ? 'location' : undefined}
              style={{ paddingLeft: `${8 + (h.level - min) * 12}px` }}
              onClick={() => jump(h, i)}
            >
              {h.text || 'Untitled heading'}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
