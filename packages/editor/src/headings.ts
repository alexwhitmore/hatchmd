import { headingIds, trackHeadings, type HeadingTracker } from '@hatch/toc'
import type { Node } from 'prosemirror-model'
import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { revealPos } from './fold.ts'

/** A heading in a note, with the id a published site gives it and where it starts in the document */
export interface DocHeading {
  level: number
  text: string
  id: string
  pos: number
}

/** The note's top-level headings, in order. Every list of headings in the app reads them here */
export function headingsOf(doc: Node): DocHeading[] {
  const out: DocHeading[] = []
  const id = headingIds()
  doc.forEach((n, pos) => {
    if (n.type.name !== 'heading') return
    out.push({ level: n.attrs.level as number, text: n.textContent, id: id(n.textContent), pos })
  })
  return out
}

/**
 * Follows which heading you're reading as the note scrolls (the rules are
 * `activeHeading` in `@hatch/toc`). `positions` says where each heading starts
 * now, read on every check so typing above them needs no new tracker.
 * Null when the editor isn't in a scrolling pane.
 */
export function followHeadings(view: EditorView, positions: () => readonly number[], onChange: (index: number) => void): HeadingTracker | null {
  const scroller = view.dom.closest<HTMLElement>('.h-scroll')
  if (!scroller) return null
  return trackHeadings({
    scroller,
    // A heading jumped to rests 120px down (scroll padding plus its scroll margin): the line sits just under that
    line: 140,
    headings: () =>
      positions().map((p) => {
        const dom = view.nodeDOM(p)
        return dom instanceof Element ? dom : null
      }),
    onChange,
  })
}

/** Scroll to the heading at `pos`, opening its section if it's folded, with the caret in it */
export function jumpToHeading(view: EditorView, pos: number): void {
  revealPos(view, pos)
  // The caret goes to the heading first, so focusing doesn't scroll back to where it was
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos + 1))))
  view.focus()
  const dom = view.nodeDOM(pos)
  if (dom instanceof Element) dom.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
}
