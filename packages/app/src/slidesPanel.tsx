import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { revealRange } from '@hatch/editor'
import { isDeck } from '@hatch/publish'
import type { HatchPlugin } from '@hatch/plugin-api'
import { createRoot } from 'react-dom/client'
import { SlideThumbs } from './components/SlideThumbs.tsx'
import { Button } from './components/ui.tsx'
import { noteDeck, presentNote } from './deferred.ts'
import type { PresentDeck } from './present.ts'
import type { Store } from './store.ts'

/**
 * The Slides panel: every slide of the open note as a thumbnail, like the
 * strip beside a deck in PowerPoint or Keynote. A press goes to that slide in
 * the note, the slide the caret is in is marked, and Present starts there.
 */

/** Full id of the Slides panel, for `store.togglePanel` */
const SLIDES_PANEL = 'slides:slides'

type Doc = NonNullable<Store['editor']>['view']['state']['doc']

/** Positions in the editor where each part of the note starts: the top, then just after each --- line */
function partStarts(doc: Doc): number[] {
  const out = [0]
  doc.forEach((node, offset) => {
    if (node.type.name === 'horizontal_rule') out.push(offset + node.nodeSize)
  })
  return out
}

/** Which part of the note the caret is in */
function caretPart(store: Store): number {
  const view = store.editor?.view
  if (!view) return 0
  const at = view.state.selection.from
  return partStarts(view.state.doc).filter((p) => p <= at).length - 1
}

/** Show a part of the note: the caret goes to its start and the editor scrolls there */
function goToPart(store: Store, part: number) {
  const view = store.editor?.view
  if (!view) return
  const pos = partStarts(view.state.doc)[part]
  if (pos !== undefined) revealRange(view, pos + 1)
}

type PMNode = Doc['firstChild'] & {}

/**
 * Split a part of the note in two with a --- line, near the middle of what
 * it holds. A heading stays with what follows it, and a break before a
 * heading is preferred. A part that is one long list is split between items.
 * Returns false when there's nowhere sensible to split.
 */
function splitPart(store: Store, part: number): boolean {
  const view = store.editor?.view
  if (!view) return false
  const { doc, schema } = view.state
  const start = partStarts(doc)[part]
  if (start === undefined) return false
  // The top-level blocks of this part, up to the next --- line
  const own: { node: PMNode; pos: number }[] = []
  let ended = false
  doc.forEach((node, pos) => {
    if (ended || pos < start) return
    if (node.type.name === 'horizontal_rule') ended = true
    else own.push({ node, pos })
  })
  const size = (n: PMNode) => n.textContent.length + 40
  const hr = schema.nodes.horizontal_rule!.create()
  let at: number | null = null
  if (own.length >= 2) {
    const total = own.reduce((t, b) => t + size(b.node), 0)
    let best = -1
    let score = Infinity
    let run = 0
    own.forEach((b, i) => {
      if (i > 0 && own[i - 1]!.node.type.name !== 'heading') {
        const off = Math.abs(run - total / 2) / total
        const s = b.node.type.name === 'heading' ? off - 0.15 : off
        if (s < score) [score, best] = [s, i]
      }
      run += size(b.node)
    })
    if (best > 0) at = own[best]!.pos
  }
  // One block holds it all (a long list): split that block between its items
  if (at === null || own.length < 2) {
    const big = own.reduce<(typeof own)[number] | null>((m, b) => (!m || size(b.node) > size(m.node) ? b : m), null)
    if (!big || big.node.childCount < 2 || big.node.isTextblock) return false
    let offset = big.pos + 1
    let run = 0
    const half = big.node.textContent.length / 2
    let cut = -1
    big.node.forEach((child, _o, i) => {
      if (cut < 0 && i > 0 && run >= half) cut = offset
      run += child.textContent.length
      offset += child.nodeSize
    })
    if (cut < 0) {
      // The last item: split before it
      cut = big.pos + 1
      big.node.forEach((child, _o, i) => {
        if (i < big.node.childCount - 1) cut += child.nodeSize
      })
    }
    const tr = view.state.tr.split(cut, 1)
    tr.insert(tr.mapping.map(cut), hr)
    view.dispatch(tr.scrollIntoView())
    return true
  }
  view.dispatch(view.state.tr.insert(at, hr).scrollIntoView())
  return true
}

/** Is the open note a deck (`slides: true`)? */
export const activeIsDeck = (store: Store) => {
  const p = store.state.activePath
  return !!p?.endsWith('.md') && isDeck(store.state.vault?.get(p)?.frontmatter ?? {})
}

/** Make a note a deck: set `slides: true`, and show its slides beside it */
export async function makeDeck(store: Store, path: string) {
  if (!(await store.noteProps.setNoteProperty(path, 'slides', true))) return
  // The panel shows for decks only: open it once the note reads as one
  await new Promise<void>((resolve) => {
    const done = () => {
      off()
      clearTimeout(timer)
      resolve()
    }
    const off = store.subscribe(() => activeIsDeck(store) && done())
    const timer = setTimeout(done, 3000)
    if (activeIsDeck(store)) done()
  })
  if (store.state.activePath === path && activeIsDeck(store) && store.state.panel !== SLIDES_PANEL) store.togglePanel(SLIDES_PANEL)
  store.notify('This note is a deck now. Each --- line starts a new slide.')
}

function SlidesPanel({ store }: { store: Store }) {
  const path = useSyncExternalStore(store.subscribe, () => store.activeFile())
  const [deck, setDeck] = useState<PresentDeck | null>(null)
  const [part, setPart] = useState(0)
  const [overfull, setOverfull] = useState<boolean[]>([])
  const doc = useRef<Doc | null>(null)

  // Draw the slides again a moment after the note changes, and follow the caret
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let live = true
    const redraw = () => {
      void noteDeck(store).then(
        (d) => live && setDeck(d),
        () => live && setDeck(null),
      )
    }
    const check = () => {
      const now = store.editor?.view.state.doc ?? null
      setPart(caretPart(store))
      if (now === doc.current) return
      const first = doc.current === null
      doc.current = now
      clearTimeout(timer)
      if (first) redraw()
      else timer = setTimeout(redraw, 400)
    }
    doc.current = null
    check()
    const off = store.subscribe(check)
    document.addEventListener('selectionchange', check)
    return () => {
      live = false
      clearTimeout(timer)
      off()
      document.removeEventListener('selectionchange', check)
    }
  }, [store, path])

  if (!path?.endsWith('.md')) return <p className="h-panel-empty">Open a note to see its slides.</p>
  if (!deck || deck.path !== path) return null
  if (!deck.slides.length)
    return (
      <div className="h-panel-empty">
        <p>Nothing to show as a slide yet.</p>
        <p>Each --- line in a note starts a new slide.</p>
      </div>
    )
  // The slide the caret is in, or the last one before it when its part is empty
  let current = 0
  deck.slides.forEach((s, i) => {
    if (s.part <= part) current = i
  })
  return (
    <div className="h-slides-panel">
      <div className="h-slides-panel-head">
        <span className="h-slides-panel-count">
          {deck.slides.length} {deck.slides.length === 1 ? 'slide' : 'slides'}
        </span>
        <Button size="sm" icon="presentation" onClick={() => void presentNote(store, current)}>
          Present
        </Button>
      </div>
      <SlideThumbs
        slides={deck.slides}
        current={current}
        label="Slides"
        onPick={(i) => goToPart(store, deck.slides[i]!.part)}
        onFit={(o) => setOverfull((prev) => (prev.length === o.length && prev.every((v, i) => v === o[i]) ? prev : o))}
        below={(i) =>
          overfull[i] ? (
            <p className="h-slide-overfull">
              <span>Too much for one slide</span>
              <Button
                size="sm"
                variant="ghost"
                tooltip="Add a --- line near the middle, so it becomes two slides"
                aria-label={`Split slide ${i + 1} in two`}
                onClick={() => {
                  if (!splitPart(store, deck.slides[i]!.part)) store.notify('This slide is one block of text. Add a --- line where it should break.')
                }}
              >
                Split
              </Button>
            </p>
          ) : null
        }
      />
    </div>
  )
}

/** The Slides panel as a built-in plugin, so it can be turned off */
export function slidesPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'slides',
      name: 'Slides',
      version: '1.0.0',
      description: 'Shows the slides of the open note beside it, to jump between them and present.',
      permissions: ['vault:read', 'ui'],
      icon: 'presentation',
      builtin: true,
    },
    activate(ctx) {
      ctx.ui!.addPanel({
        id: 'slides',
        title: 'Slides',
        icon: 'presentation',
        // Only for a deck: other notes turn into one from the note menu or the palette
        when: () => activeIsDeck(store),
        render: (el) => {
          const box = document.createElement('div')
          el.append(box)
          const root = createRoot(box)
          root.render(<SlidesPanel store={store} />)
          return () => void setTimeout(() => root.unmount())
        },
      })
    },
  }
}
