import { Fragment, type Node } from 'prosemirror-model'
import { type Command, type EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { foldKey, sectionRange } from './fold.ts'

/**
 * Moving, copying and deleting blocks: what the block handles and their
 * keyboard commands do. Each is one undoable edit that keeps the blank lines
 * around the block, and a folded heading always goes with its hidden section.
 */

/** A block a handle can move: a top level block, or a list item */
export interface BlockAt {
  pos: number
  node: Node
}

/** The block the caret is in: its list item inside a list, else its top level block */
function caretBlock(state: EditorState): BlockAt | null {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'list_item') return { pos: $from.before(d), node: $from.node(d) }
  }
  if ($from.depth === 0) {
    // A selected top level node (an image, a divider)
    const node = state.doc.nodeAt($from.pos)
    return node ? { pos: $from.pos, node } : null
  }
  return { pos: $from.before(1), node: $from.node(1) }
}

/**
 * Blank lines between blocks. Each top level block keeps the blank lines that
 * came before it in the file (`gap`), and two untouched neighbors are written
 * back with exactly those, even a single line break. A block whose neighbor
 * above changed (moved, deleted, copied) starts fresh, so the writer puts a
 * proper blank line before it. The note's first block keeps what came before
 * the first block in the file (nothing, or the line after the frontmatter).
 * Run after every structural change, with the document from before it
 */
export function settleGaps(tr: Transaction, before: Node): void {
  const prevOf = new Map<Node, Node | null>()
  before.forEach((n, _o, i) => prevOf.set(n, i ? before.child(i - 1) : null))
  const lead: unknown = before.firstChild?.attrs.gap
  const fixes: { pos: number; gap: string }[] = []
  let prev: Node | null = null
  tr.doc.forEach((node, pos, i) => {
    const same = prevOf.has(node) && prevOf.get(node) === prev
    const gap = typeof node.attrs.gap === 'string' ? node.attrs.gap : null
    if (gap !== null && !same) {
      const want = i === 0 ? (typeof lead === 'string' ? lead : '') : ''
      if (gap !== want) fixes.push({ pos, gap: want })
    }
    prev = node
  })
  // An attribute step, not a new node: positions map through it untouched, so a fold on the block stays
  for (const f of fixes) tr.setNodeAttribute(f.pos, 'gap', f.gap)
}

/** The hidden parts of folded sections */
function hiddenRanges(state: EditorState): { from: number; to: number }[] {
  return (foldKey.getState(state)?.folded ?? []).flatMap((h) => sectionRange(state.doc, h) ?? [])
}

/** Where a folded heading's hidden section ends, or null when `pos` isn't a folded heading */
function foldedEnd(state: EditorState, pos: number): number | null {
  if (!foldKey.getState(state)?.folded.includes(pos)) return null
  return sectionRange(state.doc, pos)?.to ?? null
}

/** Run `cmd`, then settle the blank lines around what it changed, so the line after the frontmatter stays */
export const keepGaps =
  (cmd: Command): Command =>
  (state, dispatch) =>
    cmd(
      state,
      dispatch &&
        ((tr) => {
          settleGaps(tr, state.doc)
          dispatch(tr)
        }),
    )

/** Where the block can go: the gaps between its siblings, as document positions. None inside a folded section */
function siblingGaps(state: EditorState, pos: number): number[] {
  const $pos = state.doc.resolve(pos)
  const start = $pos.start()
  const gaps: number[] = [start]
  let at = start
  $pos.parent.forEach((child) => {
    at += child.nodeSize
    gaps.push(at)
  })
  if ($pos.depth) return gaps
  const hidden = hiddenRanges(state)
  return gaps.filter((g) => !hidden.some((r) => g >= r.from && g < r.to))
}

/** The range a block takes: a folded heading takes its hidden section, and the only item of a list takes its list */
export function blockRange(state: EditorState, b: BlockAt): { from: number; to: number } {
  const end = foldedEnd(state, b.pos)
  if (end !== null) return { from: b.pos, to: end }
  const $pos = state.doc.resolve(b.pos)
  const alone = b.node.type.name === 'list_item' && $pos.parent.childCount === 1
  return alone ? { from: $pos.before(), to: $pos.after() } : { from: b.pos, to: b.pos + b.node.nodeSize }
}

/** What a block carries when it moves or is copied: itself, or a folded heading with its hidden section */
function blockContent(state: EditorState, b: BlockAt): Fragment {
  const end = foldedEnd(state, b.pos)
  return end === null ? Fragment.from(b.node) : state.doc.slice(b.pos, end).content
}

/** Whether `b` is still the block at its position */
export const isCurrent = (state: EditorState, b: BlockAt) => b.pos >= 0 && b.pos < state.doc.content.size && state.doc.nodeAt(b.pos) === b.node

/**
 * Move the block at `pos` to the gap at `to` (a position between two of its
 * siblings, or between two items of any list for a list item). A list left with
 * no items goes too. The caret goes to the block, `offset` into it
 */
export function moveBlock(pos: number, to: number, offset = 1): Command {
  return (state, dispatch) => {
    if (pos < 0 || pos >= state.doc.content.size || to < 0 || to > state.doc.content.size) return false
    const node = state.doc.nodeAt(pos)
    if (!node) return false
    const b = { pos, node }
    const range = blockRange(state, b)
    if (to >= range.from && to <= range.to) return false
    const content = blockContent(state, b)
    const $to = state.doc.resolve(to)
    // A list item lands only in a list, and anything else only where it fits
    if (!$to.parent.canReplace($to.index(), $to.index(), content)) return false
    if (dispatch) {
      const tr = state.tr
      tr.delete(range.from, range.to)
      const at = tr.mapping.map(to)
      tr.insert(at, content)
      settleGaps(tr, state.doc)
      // A folded heading stays folded where it lands
      if (foldedEnd(state, pos) !== null) tr.setMeta(foldKey, { fold: [at] })
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + Math.max(1, Math.min(offset, node.nodeSize - 1)), tr.doc.content.size))))
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/** Move a block up (-1) or down (1) past its neighbor */
export const moveBlockBy =
  (b: BlockAt, dir: -1 | 1, offset = 1): Command =>
  (state, dispatch) => {
    if (!isCurrent(state, b)) return false
    const gaps = siblingGaps(state, b.pos)
    const i = gaps.indexOf(b.pos)
    // Up: the gap before the previous sibling. Down: the gap after the next one
    const to = dir === -1 ? gaps[i - 1] : gaps[i + 2]
    if (to === undefined) return false
    return moveBlock(b.pos, to, offset)(state, dispatch)
  }

/** Copy a block under itself */
export const duplicateBlock =
  (b: BlockAt): Command =>
  (state, dispatch) => {
    if (!isCurrent(state, b)) return false
    if (dispatch) {
      const at = blockRange(state, b).to
      const folded = foldedEnd(state, b.pos) !== null
      const tr = state.tr.insert(at, blockContent(state, b))
      settleGaps(tr, state.doc)
      if (folded) tr.setMeta(foldKey, { fold: [at] })
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size))))
      dispatch(tr.scrollIntoView())
    }
    return true
  }

/** Delete a block. An empty note keeps one empty line */
export const deleteBlock =
  (b: BlockAt): Command =>
  (state, dispatch) => {
    if (!isCurrent(state, b)) return false
    if (dispatch) {
      const { from, to } = blockRange(state, b)
      const tr = state.tr.delete(from, to)
      if (tr.doc.childCount === 0) tr.insert(0, state.schema.nodes.paragraph!.create())
      settleGaps(tr, state.doc)
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size))))
      dispatch(tr.scrollIntoView())
    }
    return true
  }

/** Move the caret's block up (-1) or down (1), keeping the caret where it was in it */
export const moveCaretBlock =
  (dir: -1 | 1): Command =>
  (state, dispatch) => {
    const b = caretBlock(state)
    return !!b && moveBlockBy(b, dir, state.selection.from - b.pos)(state, dispatch)
  }

/** Copy the caret's block under itself */
export const duplicateCaretBlock: Command = (state, dispatch) => {
  const b = caretBlock(state)
  return !!b && duplicateBlock(b)(state, dispatch)
}

/** Delete the caret's block */
export const deleteCaretBlock: Command = (state, dispatch) => {
  const b = caretBlock(state)
  return !!b && deleteBlock(b)(state, dispatch)
}
