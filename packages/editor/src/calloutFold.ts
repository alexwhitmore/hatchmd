import type { Node } from 'prosemirror-model'
import { type Command, type EditorState, Plugin, PluginKey, Selection, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView, type NodeView, type ViewMutationRecord } from 'prosemirror-view'
import { iconButton } from '@hatch/ui-dom'

/**
 * Foldable callouts, Obsidian's way: `> [!tip]-` starts folded, `> [!tip]+`
 * starts open, and a callout with neither can't fold.
 *
 * - the title, or the chevron at its end, folds or unfolds it
 * - Mod-Alt-[ folds the callout the caret is in, Mod-Alt-] unfolds it (before
 *   heading sections get the keys)
 * - the caret never sits in a folded callout: moving it there (arrow keys, undo,
 *   a search hit) opens it
 *
 * Like heading folds, this only changes what's shown. The `-` or `+` in the note
 * stays as written, so opening a callout never rewrites the file.
 */

const calloutFoldKey = new PluginKey<CalloutFoldState>('h-callout-fold')

interface CalloutFoldState {
  /** Callouts (by position) whose open or shut state is the other way from what the note says */
  flipped: readonly number[]
  decos: DecorationSet
}

type Meta = { flip: number } | { open: number[] }

interface Callout {
  kind: string
  title: string
  fold?: '' | '-' | '+'
}

const calloutOf = (node: Node): Callout | null => (node.type.name === 'blockquote' ? ((node.attrs.callout as Callout | null) ?? null) : null)
const foldable = (node: Node) => !!calloutOf(node)?.fold

/** Every foldable callout in the note, by position, with whether it is open when nothing was flipped */
export function foldableCallouts(doc: Node): Map<number, { end: number; openByDefault: boolean }> {
  const out = new Map<number, { end: number; openByDefault: boolean }>()
  doc.descendants((node, pos) => {
    if (!node.isBlock || node.isTextblock) return false
    const c = calloutOf(node)
    if (c?.fold) out.set(pos, { end: pos + node.nodeSize, openByDefault: c.fold === '+' })
    return true
  })
  return out
}

/** The foldable callouts shown shut */
export function shutCallouts(state: EditorState): number[] {
  const s = calloutFoldKey.getState(state)
  const flipped = new Set(s?.flipped ?? [])
  return [...foldableCallouts(state.doc)].filter(([pos, c]) => c.openByDefault === flipped.has(pos)).map(([pos]) => pos)
}

function build(doc: Node, flipped: readonly number[]): DecorationSet {
  const f = new Set(flipped)
  const decos: Decoration[] = []
  for (const [pos, c] of foldableCallouts(doc)) {
    const shut = c.openByDefault === f.has(pos)
    if (shut) decos.push(Decoration.node(pos, c.end, { class: 'h-callout-shut' }, { shut: true }))
  }
  return DecorationSet.create(doc, decos)
}

/** The innermost foldable callout around the selection, if any */
function caretCallout(state: EditorState): number | null {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if (foldable($from.node(d))) return $from.before(d)
  return null
}

const isShut = (state: EditorState, pos: number) => shutCallouts(state).includes(pos)

/** Fold or unfold the callout at `pos`. Folding moves the caret out of it */
export function toggleCallout(pos: number): Command {
  return (state, dispatch) => {
    const node = state.doc.nodeAt(pos)
    if (!node || !foldable(node)) return false
    if (dispatch) {
      const tr = state.tr.setMeta(calloutFoldKey, { flip: pos } satisfies Meta)
      const { from, to } = state.selection
      const end = pos + node.nodeSize
      if (!isShut(state, pos) && from > pos && to < end) {
        // Out to the next place a caret can go, or the one before
        const after = Selection.findFrom(state.doc.resolve(end), 1, true)
        const before = Selection.findFrom(state.doc.resolve(pos), -1, true)
        const to = after ?? before
        if (!to) return false
        tr.setSelection(to)
      }
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/** Fold the callout the caret is in, when it can fold */
export const foldCallout: Command = (state, dispatch) => {
  const pos = caretCallout(state)
  return pos === null || isShut(state, pos) ? false : toggleCallout(pos)(state, dispatch)
}

/** Open whatever folded callouts hide `pos`, so it can be scrolled to (a search hit, a comment) */
export function revealCallout(view: EditorView, pos: number): void {
  const $pos = view.state.doc.resolve(Math.min(pos, view.state.doc.content.size))
  const shut = new Set(shutCallouts(view.state))
  const open: number[] = []
  for (let d = $pos.depth; d > 0; d--) if (shut.has($pos.before(d))) open.push($pos.before(d))
  if (open.length) view.dispatch(view.state.tr.setMeta(calloutFoldKey, { open } satisfies Meta))
}

function next(tr: Transaction, prev: CalloutFoldState, state: EditorState): CalloutFoldState {
  const meta = tr.getMeta(calloutFoldKey) as Meta | undefined
  let flipped = prev.flipped
  if (tr.docChanged) {
    flipped = flipped.flatMap((p) => {
      const m = tr.mapping.mapResult(p, 1)
      return m.deletedAfter ? [] : [m.pos]
    })
  }
  const all = foldableCallouts(state.doc)
  flipped = flipped.filter((p) => all.has(p))
  const set = new Set(flipped)
  const shut = (p: number) => all.get(p)!.openByDefault === set.has(p)
  const flip = (p: number) => (set.has(p) ? set.delete(p) : set.add(p))
  if (meta && 'flip' in meta && all.has(meta.flip)) flip(meta.flip)
  if (meta && 'open' in meta) for (const p of meta.open) if (all.has(p) && shut(p)) flip(p)
  // The caret never sits in a folded callout: open the ones around it
  if (tr.selectionSet || tr.docChanged) {
    const { $from, $to } = state.selection
    for (const $p of [$from, $to]) {
      for (let d = $p.depth; d > 0; d--) {
        const p = $p.before(d)
        if (all.has(p) && shut(p)) flip(p)
      }
    }
  }
  const out = [...set].toSorted((a, b) => a - b)
  const same = out.length === prev.flipped.length && out.every((p, i) => p === prev.flipped[i])
  if (!tr.docChanged && same) return prev
  return { flipped: out, decos: build(state.doc, out) }
}

/** Who sees an audience callout on a published site, said beside its title: [!agents] only in the page's Markdown copy, [!humans] only on the page */
const AUDIENCE: Record<string, { label: string; about: string }> = {
  agents: { label: 'For AI tools', about: 'Hidden on the published page, served only to AI tools' },
  humans: { label: 'For web readers', about: 'Shown on the published page, hidden from AI tools' },
}
export const audienceOf = (kind: string): { label: string; about: string } | undefined => AUDIENCE[kind.toLowerCase()]

/** The callout's title row, with a chevron when it can fold. The body is the editable part */
class CalloutView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  private title: HTMLElement
  private toggle: HTMLButtonElement | null = null

  constructor(
    private node: Node,
    private view: EditorView,
    private getPos: () => number | undefined,
    decos: readonly Decoration[],
  ) {
    this.dom = document.createElement('blockquote')
    this.title = document.createElement('div')
    this.title.className = 'h-callout-title'
    this.title.contentEditable = 'false'
    this.contentDOM = document.createElement('div')
    this.contentDOM.className = 'h-callout-body'
    this.dom.append(this.title, this.contentDOM)
    // A press anywhere on the title row folds or unfolds. It never moves the caret
    this.title.addEventListener('mousedown', (e) => e.preventDefault())
    this.title.addEventListener('click', this.onPress)
    this.render(node, decos)
  }

  private render(node: Node, decos: readonly Decoration[]) {
    const c = calloutOf(node)!
    this.dom.className = 'h-callout'
    this.dom.dataset.callout = c.kind
    const only = audienceOf(c.kind)
    // An untitled audience callout is named by who it's for. A titled one keeps its title and says who in a pill
    const label = c.title || only?.label || c.kind[0]!.toUpperCase() + c.kind.slice(1)
    const shut = decos.some((d) => (d.spec as { shut?: boolean }).shut)
    this.title.classList.toggle('h-callout-foldable', !!c.fold)
    const text = document.createElement('span')
    text.textContent = label
    if (only && !c.title) text.dataset.tip = only.about
    const hint = only && c.title ? [Object.assign(document.createElement('span'), { className: 'h-callout-only', textContent: only.label })] : []
    for (const h of hint) h.dataset.tip = only!.about
    if (!c.fold) {
      this.toggle = null
      this.title.replaceChildren(text, ...hint)
      return
    }
    this.toggle ??= this.makeToggle()
    this.toggle.setAttribute('aria-label', `${shut ? 'Unfold' : 'Fold'} ${label}`)
    this.toggle.setAttribute('aria-expanded', String(!shut))
    this.title.replaceChildren(text, ...hint, this.toggle)
  }

  private makeToggle() {
    const b = iconButton({ label: 'Fold callout', icon: 'chevronDown', size: 'xs', iconSize: 14, className: 'h-callout-fold', keepFocus: true })
    // Out of the Tab order, like the heading chevrons. The caret and the shortcuts reach it
    b.tabIndex = -1
    return b
  }

  private onPress = (e: Event) => {
    const pos = this.getPos()
    if (pos === undefined || !foldable(this.node)) return
    e.preventDefault()
    toggleCallout(pos)(this.view.state, this.view.dispatch)
  }

  update(node: Node, decos: readonly Decoration[]): boolean {
    if (node.type !== this.node.type || !calloutOf(node)) return false
    this.node = node
    this.render(node, decos)
    return true
  }

  stopEvent(e: Event): boolean {
    return this.title.contains(e.target as globalThis.Node)
  }

  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type !== 'selection' && this.title.contains(m.target)
  }
}

export function calloutFoldPlugin(): Plugin<CalloutFoldState> {
  return new Plugin<CalloutFoldState>({
    key: calloutFoldKey,
    state: {
      init: (_, state) => ({ flipped: [], decos: build(state.doc, []) }),
      apply: (tr, prev, _old, state) => next(tr, prev, state),
    },
    props: {
      decorations: (state) => calloutFoldKey.getState(state)?.decos,
      nodeViews: {
        blockquote: (node, view, getPos, decos) => {
          if (!calloutOf(node)) {
            const dom = document.createElement('blockquote')
            return { dom, contentDOM: dom }
          }
          return new CalloutView(node, view, getPos, decos)
        },
      },
    },
  })
}
