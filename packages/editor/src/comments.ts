import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import type { EditorOptions } from './extension.ts'

/**
 * Comments on text. The editor only knows two things: which ranges to
 * highlight, and how to describe a selection so it can be found again later.
 * Where comments are kept and what they say is up to the host.
 *
 * A range is described by a text quote (the W3C "text quote selector"): the
 * selected text, plus a little of the text before and after it. Nothing is
 * stored in the document itself, so the Markdown stays untouched.
 */

/** A piece of text, with enough around it to tell it from the same words elsewhere */
export interface TextAnchor {
  quote: string
  prefix: string
  suffix: string
}

/** What the host gets when someone asks to comment on the selection */
export interface CommentSelection extends TextAnchor {
  from: number
  to: number
}

/** A range to highlight. `active` is the thread the person is looking at */
export interface CommentRange {
  id: string
  from: number
  to: number
  active?: boolean
}

/** How much text before and after the quote is kept */
const ANCHOR_CONTEXT = 32

// -- Text anchors -----------------------------------------------------------------

/** Describe `text.slice(start, end)` so it can be found again after the text changes */
export function makeAnchor(text: string, start: number, end: number, context = ANCHOR_CONTEXT): TextAnchor {
  return { quote: text.slice(start, end), prefix: text.slice(Math.max(0, start - context), start), suffix: text.slice(end, end + context) }
}

/** How many characters `a` and `b` share, counted back from their ends */
const sharedEnd = (a: string, b: string) => {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}
/** How many characters `a` and `b` share from their starts */
const sharedStart = (a: string, b: string) => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

/** Past this many copies of a quote, the rest are not weighed */
const MAX_MATCHES = 500

/**
 * Find an anchor in a text. Every exact copy of the quote is a candidate.
 * The one whose surroundings look most like the saved prefix and suffix
 * wins. When nothing around it matches any more, the first copy is used.
 * Null when the quote is gone.
 */
export function resolveAnchor(text: string, anchor: TextAnchor): { start: number; end: number } | null {
  const { quote, prefix, suffix } = anchor
  if (!quote) return null
  let best = -1
  let bestScore = -1
  let seen = 0
  for (let at = text.indexOf(quote); at !== -1 && seen < MAX_MATCHES; at = text.indexOf(quote, at + 1), seen++) {
    const end = at + quote.length
    const score = sharedEnd(text.slice(Math.max(0, at - prefix.length), at), prefix) + sharedStart(text.slice(end, end + suffix.length), suffix)
    if (score > bestScore) {
      best = at
      bestScore = score
    }
    if (score === prefix.length + suffix.length) break
  }
  return best === -1 ? null : { start: best, end: best + quote.length }
}

// -- The document as text -----------------------------------------------------------

interface Segment {
  /** Where it starts in the text */
  off: number
  /** How many characters of text it is */
  len: number
  /** Where it starts in the document */
  pos: number
  /** An inline node that counts as one position, whatever its text */
  atom: boolean
}

/** A document's text, with a way to go between text offsets and document positions */
export interface DocText {
  text: string
  /** The document position of a text offset. `side` says which end of a range it is */
  posAt(offset: number, side: 'start' | 'end'): number
  /** The text offset of a document position */
  offsetAt(pos: number, side: 'start' | 'end'): number
}

/** The words an inline node stands for (a link to a note shows its name) */
const leafText = (node: PMNode): string => {
  const spec = node.type.spec as { leafText?: (n: PMNode) => string }
  if (spec.leafText) return spec.leafText(node)
  if (node.type.name === 'wikilink') return String(node.attrs.alias ?? node.attrs.target ?? '')
  return ''
}

/**
 * The text of a document the way a person reads it: blocks one per line,
 * links to notes as their names. Formatting marks are not part of it, so
 * making a word bold never loses a comment.
 */
export function docText(doc: PMNode): DocText {
  const segs: Segment[] = []
  let text = ''
  doc.descendants((node, pos) => {
    if (node.isText) {
      segs.push({ off: text.length, len: node.text!.length, pos, atom: false })
      text += node.text!
    } else if (node.isInline) {
      const t = leafText(node)
      if (t) segs.push({ off: text.length, len: t.length, pos, atom: true })
      text += t
      return false
    } else if (node.isTextblock && text) text += '\n'
    return true
  })
  const size = doc.content.size
  return {
    text,
    posAt(offset, side) {
      if (side === 'start') {
        const s = segs.find((x) => x.off + x.len > offset)
        if (!s) return size
        return s.atom ? s.pos : s.pos + Math.max(0, offset - s.off)
      }
      let s: Segment | undefined
      for (const x of segs) {
        if (x.off >= offset) break
        s = x
      }
      if (!s) return 0
      return s.atom ? s.pos + 1 : s.pos + Math.min(s.len, offset - s.off)
    },
    offsetAt(pos, side) {
      if (side === 'start') {
        // The first text at or after this position
        const s = segs.find((x) => x.pos + (x.atom ? 1 : x.len) > pos)
        if (!s) return text.length
        return s.atom ? s.off : s.off + Math.max(0, pos - s.pos)
      }
      let s: Segment | undefined
      for (const x of segs) {
        if (x.pos >= pos) break
        s = x
      }
      if (!s) return 0
      return s.atom ? s.off + s.len : s.off + Math.min(s.len, pos - s.pos)
    },
  }
}

/** Describe a range of the document, or null when it holds no text */
export function anchorFor(doc: PMNode, from: number, to: number): CommentSelection | null {
  const t = docText(doc)
  const start = t.offsetAt(from, 'start')
  const end = t.offsetAt(to, 'end')
  if (end <= start || !t.text.slice(start, end).trim()) return null
  return { from: t.posAt(start, 'start'), to: t.posAt(end, 'end'), ...makeAnchor(t.text, start, end) }
}

/** The selected text as something to comment on, or null when no text is selected */
export function commentSelection(view: EditorView): CommentSelection | null {
  const { selection, doc } = view.state
  if (selection.empty) return null
  return anchorFor(doc, selection.from, selection.to)
}

/**
 * Find saved anchors in a document. Each comes back with its range, or null
 * when its text is gone.
 */
export function resolveAnchors<T extends { anchor: TextAnchor }>(doc: PMNode, items: readonly T[]): { item: T; range: { from: number; to: number } | null }[] {
  const t = docText(doc)
  return items.map((item) => {
    const hit = resolveAnchor(t.text, item.anchor)
    if (!hit) return { item, range: null }
    const from = t.posAt(hit.start, 'start')
    const to = t.posAt(hit.end, 'end')
    return { item, range: to > from ? { from, to } : null }
  })
}

// -- Highlights -------------------------------------------------------------------------

const commentsKey = new PluginKey<DecorationSet>('h-comments')

/**
 * How a highlight reads to a screen reader: marked text, called "commented
 * text", so the color is not the only sign that a comment is there
 */
const COMMENT_MARK = { role: 'mark', 'aria-roledescription': 'commented text' } as const

const build = (doc: PMNode, ranges: readonly CommentRange[]) =>
  DecorationSet.create(
    doc,
    ranges
      .filter((r) => r.from >= 0 && r.from < r.to && r.to <= doc.content.size)
      .map((r) => Decoration.inline(r.from, r.to, { ...COMMENT_MARK, class: r.active ? 'h-comment-mark is-active' : 'h-comment-mark', 'data-comment': r.id }, { id: r.id, active: !!r.active })),
  )

const rangesOf = (set: DecorationSet): CommentRange[] => set.find().map((d) => ({ id: (d.spec as CommentRange).id, from: d.from, to: d.to, active: (d.spec as CommentRange).active }))

/**
 * Highlights the ranges the host hands in with `setCommentRanges`, keeps
 * them in place while the text around them changes, and reports clicks on
 * them.
 */
export function commentsPlugin(options: EditorOptions) {
  // Kept outside the state too, so highlights survive the editor swapping
  // its whole state (joining or leaving a live session)
  let current: CommentRange[] = []
  return new Plugin<DecorationSet>({
    key: commentsKey,
    state: {
      init: (_config, state) => build(state.doc, current),
      apply(tr, set) {
        const next = tr.getMeta(commentsKey) as CommentRange[] | undefined
        if (next) {
          current = next
          return build(tr.doc, next)
        }
        if (!tr.docChanged) return set
        const mapped = set.map(tr.mapping, tr.doc)
        current = rangesOf(mapped)
        return mapped
      },
    },
    props: {
      decorations: (state) => commentsKey.getState(state),
      handleClick(view, pos) {
        if (!options.onCommentClick) return false
        const hits = commentsKey.getState(view.state)!.find(pos, pos)
        if (!hits.length) return false
        // Where threads overlap, the shortest one is the one that was meant
        const hit = hits.reduce((a, b) => (b.to - b.from < a.to - a.from ? b : a))
        options.onCommentClick((hit.spec as CommentRange).id)
        return false
      },
    },
  })
}

/** Tell the editor which ranges have comments. Replaces the ones set before */
export function setCommentRanges(view: EditorView, ranges: readonly CommentRange[]): void {
  if (!commentsKey.getState(view.state)) return
  const now = rangesOf(commentsKey.getState(view.state)!)
  const same = now.length === ranges.length && ranges.every((r) => now.some((n) => n.id === r.id && n.from === r.from && n.to === r.to && !!n.active === !!r.active))
  if (same) return
  view.dispatch(view.state.tr.setMeta(commentsKey, [...ranges]).setMeta('addToHistory', false))
}

/** Where a comment's highlight is now, after any edits since it was set */
export function commentRange(view: EditorView, id: string): { from: number; to: number } | null {
  const hit = commentsKey
    .getState(view.state)
    ?.find()
    .find((d) => (d.spec as CommentRange).id === id)
  return hit ? { from: hit.from, to: hit.to } : null
}

/** Bring a range into view, with the caret at its start */
export function revealRange(view: EditorView, from: number): void {
  const pos = Math.max(0, Math.min(from, view.state.doc.content.size))
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))).setMeta('addToHistory', false))
  const el = view.domAtPos(pos).node
  const target = el instanceof Element ? el : el.parentElement
  target?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}
