import type { Node } from 'prosemirror-model'
import { type Command, type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { iconButton } from '@hatch/ui-dom'
import { revealCallout } from './calloutFold.ts'

/**
 * Folding: a heading's section (everything up to the next heading of the same
 * or a higher level) can be hidden and shown again.
 *
 * - a chevron in the margin beside each heading folds or unfolds it. It shows on
 *   hover, and stays while the section is folded
 * - Mod-Alt-[ folds the caret's section, Mod-Alt-] unfolds it
 * - the caret never sits in hidden text: moving it there (undo, a search hit,
 *   a comment, a link to a heading) unfolds that section first
 *
 * Folding only changes what's shown. The note and its Markdown stay as they are,
 * so a fold is never saved, synced or undone.
 */

export const foldKey = new PluginKey<FoldState>('h-fold')

interface FoldState {
  /** Where each folded heading starts, in the top level of the note */
  folded: readonly number[]
  decos: DecorationSet
}

type FoldMeta = { fold: number[] } | { unfold: number[] } | { unfoldAll: true }

/** The note's title (a first line `# Heading`) is the note's name, not a section */
const isTitle = (doc: Node, pos: number) => pos === 0 && doc.firstChild?.type.name === 'heading' && doc.firstChild.attrs.level === 1

/** Every top level heading with something under it, and the hidden part of its section. One pass over the note */
export function sections(doc: Node): Map<number, { from: number; to: number }> {
  const out = new Map<number, { from: number; to: number }>()
  // Headings still open, by level: each closes at the next heading of its level or higher
  const open: { pos: number; level: number; from: number }[] = []
  const close = (at: number, level: number) => {
    while (open.length && open.at(-1)!.level >= level) {
      const h = open.pop()!
      if (at > h.from) out.set(h.pos, { from: h.from, to: at })
    }
  }
  doc.forEach((node, pos) => {
    if (node.type.name !== 'heading' || isTitle(doc, pos)) return
    const level = node.attrs.level as number
    close(pos, level)
    open.push({ pos, level, from: pos + node.nodeSize })
  })
  close(doc.content.size, 0)
  return out
}

/** The hidden part of the section under the top level heading at `pos`, or null if there's none */
export function sectionRange(doc: Node, pos: number): { from: number; to: number } | null {
  if (pos < 0 || pos >= doc.content.size || doc.resolve(pos).depth !== 0) return null
  const heading = doc.nodeAt(pos)
  if (heading?.type.name !== 'heading' || isTitle(doc, pos)) return null
  const level = heading.attrs.level as number
  const from = pos + heading.nodeSize
  let to = doc.content.size
  for (let i = doc.resolve(pos).index() + 1, at = from; i < doc.childCount; i++) {
    const node = doc.child(i)
    if (node.type.name === 'heading' && (node.attrs.level as number) <= level) {
      to = at
      break
    }
    at += node.nodeSize
  }
  return to > from ? { from, to } : null
}

const inRange = (r: { from: number; to: number }, from: number, to: number) => (from >= r.from && from < r.to) || (to > r.from && to <= r.to)

/** Which folded section hides `pos`, if any */
function hiding(state: EditorState, pos: number, skip: ReadonlySet<number> = new Set()): number | null {
  const s = foldKey.getState(state)
  if (!s) return null
  const all = sections(state.doc)
  return s.folded.find((h) => !skip.has(h) && all.get(h) && inRange(all.get(h)!, pos, pos)) ?? null
}

/** The heading whose section holds the caret: the caret's own heading, or the nearest one above it */
function caretHeading(state: EditorState): number | null {
  const { doc, selection } = state
  const index = selection.$from.index(0)
  let at = 0
  let found: number | null = null
  for (let i = 0; i <= index && i < doc.childCount; i++) {
    const node = doc.child(i)
    if (node.type.name === 'heading') found = at
    at += node.nodeSize
  }
  return found !== null && sectionRange(doc, found) ? found : null
}

function build(doc: Node, folded: readonly number[]): DecorationSet {
  const decos: Decoration[] = []
  const closed = new Set(folded)
  const all = sections(doc)
  for (const pos of all.keys()) {
    const isClosed = closed.has(pos)
    decos.push(
      Decoration.widget(pos + 1, (view, getPos) => toggle(view, getPos, isClosed), {
        side: -1,
        key: isClosed ? 'h-fold-closed' : 'h-fold-open',
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    )
  }
  for (const h of folded) {
    const r = all.get(h)
    const heading = doc.nodeAt(h)
    if (!r || !heading) continue
    decos.push(Decoration.node(h, h + heading.nodeSize, { class: 'h-fold-closed' }))
    doc.nodesBetween(r.from, r.to, (node, pos) => {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'h-folded' }))
      return false
    })
  }
  return DecorationSet.create(doc, decos)
}

/** The chevron beside a heading. It belongs to the margin, not the text */
function toggle(view: EditorView, getPos: () => number | undefined, closed: boolean): HTMLElement {
  const b = iconButton({
    label: closed ? 'Unfold section' : 'Fold section',
    icon: 'chevronDown',
    size: 'sm',
    iconSize: 14,
    className: 'h-fold-toggle',
    keepFocus: true,
  })
  // Out of the Tab order, like the table grips. The shortcuts and the command list reach it
  b.tabIndex = -1
  b.addEventListener('click', () => {
    const at = getPos()
    if (at === undefined) return
    const pos = at - 1
    if (closed) unfold([pos])(view.state, view.dispatch)
    else fold([pos])(view.state, view.dispatch)
  })
  // The box is one line of the heading tall, so the chevron centers on its first line
  const box = document.createElement('span')
  box.className = 'h-fold'
  box.append(b)
  return box
}

/** Fold the sections under these headings. The caret moves out of the hidden part */
function fold(headings: number[]): Command {
  return (state, dispatch) => {
    const ok = headings.filter((h) => sectionRange(state.doc, h))
    if (!ok.length) return false
    if (dispatch) {
      const tr = state.tr.setMeta(foldKey, { fold: ok } satisfies FoldMeta)
      const sel = state.selection
      const inside = ok.find((h) => inRange(sectionRange(state.doc, h)!, sel.from, sel.to))
      if (inside !== undefined) tr.setSelection(TextSelection.create(state.doc, inside + state.doc.nodeAt(inside)!.nodeSize - 1))
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

function unfold(headings: number[]): Command {
  return (state, dispatch) => {
    const folded = foldKey.getState(state)?.folded ?? []
    const ok = headings.filter((h) => folded.includes(h))
    if (!ok.length) return false
    dispatch?.(state.tr.setMeta(foldKey, { unfold: ok } satisfies FoldMeta))
    return true
  }
}

/** Fold the caret's section */
export const foldSection: Command = (state, dispatch) => {
  const h = caretHeading(state)
  return h === null ? false : fold([h])(state, dispatch)
}

/** Unfold the caret's section, or the folded heading the caret is on */
export const unfoldSection: Command = (state, dispatch) => {
  const h = caretHeading(state)
  return h === null ? false : unfold([h])(state, dispatch)
}

/** Fold every section in the note */
export const foldAll: Command = (state, dispatch) => {
  return fold([...sections(state.doc).keys()])(state, dispatch)
}

/** Show every section again */
export const unfoldAll: Command = (state, dispatch) => {
  if (!foldKey.getState(state)?.folded.length) return false
  dispatch?.(state.tr.setMeta(foldKey, { unfoldAll: true } satisfies FoldMeta))
  return true
}

/** Unfold whatever hides `pos`, so it can be scrolled to (a link to a heading, the outline) */
export function revealPos(view: EditorView, pos: number): void {
  // Folds inside folds: open each one that hides it
  const open = new Set<number>()
  for (let h = hiding(view.state, pos); h !== null; h = hiding(view.state, pos, open)) open.add(h)
  if (open.size) view.dispatch(view.state.tr.setMeta(foldKey, { unfold: [...open] } satisfies FoldMeta))
  // And a folded callout around it
  revealCallout(view, pos)
}

function next(tr: Transaction, prev: FoldState, state: EditorState): FoldState {
  const meta = tr.getMeta(foldKey) as FoldMeta | undefined
  let folded = prev.folded
  if (tr.docChanged) {
    folded = folded.flatMap((h) => {
      const m = tr.mapping.mapResult(h, 1)
      return m.deletedAfter ? [] : [m.pos]
    })
  }
  if (meta && 'fold' in meta) folded = [...new Set([...folded, ...meta.fold])]
  else if (meta && 'unfold' in meta) folded = folded.filter((h) => !meta.unfold.includes(h))
  else if (meta && 'unfoldAll' in meta) folded = []
  // Only headings that still have something to hide
  const all = tr.docChanged || meta ? sections(state.doc) : null
  if (all) folded = folded.filter((h) => all.has(h))
  // The caret never sits in hidden text
  if (folded.length && (tr.selectionSet || tr.docChanged)) {
    const { from, to } = state.selection
    const ranges = all ?? sections(state.doc)
    folded = folded.filter((h) => !inRange(ranges.get(h)!, from, to))
  }
  folded = folded.toSorted((a, b) => a - b)
  const same = folded.length === prev.folded.length && folded.every((h, i) => h === prev.folded[i])
  if (!tr.docChanged && same) return prev
  return { folded, decos: build(state.doc, folded) }
}

export function foldPlugin(): Plugin<FoldState> {
  return new Plugin<FoldState>({
    key: foldKey,
    state: {
      init: (_, state) => ({ folded: [], decos: build(state.doc, []) }),
      apply: (tr, prev, _old, state) => next(tr, prev, state),
    },
    props: {
      decorations: (state) => foldKey.getState(state)?.decos,
    },
  })
}
