import type { Node } from 'prosemirror-model'
import { type EditorState, PluginKey } from 'prosemirror-state'
import type { DecorationSet, EditorView, NodeView } from 'prosemirror-view'
import type { EditorOptions } from './extension.ts'
import { renderedBlock } from './rendered.ts'
import type { SlashItem } from './slash.ts'

/**
 * Code blocks are drawn by whichever of these extensions is on: diagrams
 * (RichRender), components (Blocks), or both. Each turns its part on for the
 * editor, and one view handles every kind.
 *
 * Blocks hands in its part through `BlockHooks`, so an editor without it (and
 * the core, which places pictures) never loads the components.
 */
export interface BlockHooks {
  /** A component draws this block */
  claims(lang: string, text: string): boolean
  /** The component's view */
  view: (node: Node, view: EditorView, getPos: () => number | undefined) => NodeView
  /** The host's own view for a language, if it has one */
  embed(lang: string): ((node: Node, view: EditorView, getPos: () => number | undefined) => NodeView) | null
  /** Calls back when the vault's own components change. Returns the way to stop */
  onChange(f: () => void): () => void
  /** Redraw every block view, for a block that just became a component */
  rebuild(view: EditorView): void
  /** The "Done" button under a block's source */
  done(view: EditorView, getPos: () => number | undefined): HTMLElement
  /** The component at a position that takes pictures */
  pictureAt(view: EditorView, pos: number | null): { pos: number; node: Node } | null
  /** Add pictures to the component at a position. False when none there takes them */
  addPictures(view: EditorView, pos: number | null, pictures: string[]): boolean
  /** The components, the vault's own included, as `/` menu items */
  slashItems(): SlashItem[]
}

const codeKinds = new WeakMap<EditorOptions, { mermaid?: boolean; blocks?: BlockHooks }>()

/** Diagrams (RichRender) draw ```mermaid in this editor */
export const drawsMermaid = (options: EditorOptions): boolean => !!codeKinds.get(options)?.mermaid

/** Blocks' part for this editor, when it is on */
export const blockHooks = (options: EditorOptions): BlockHooks | undefined => codeKinds.get(options)?.blocks

/** Which block shows its source, when Blocks is in the editor (it sets this key's state) */
export interface EditingState {
  set: DecorationSet
  /** Where the block showing its source starts, or null */
  pos: number | null
  /** The caret is still in a block whose source was closed (Done, Escape, a click elsewhere) */
  closed: boolean
}
export const editingKey = /* @__PURE__ */ new PluginKey<EditingState>('block-editing')
/** Blocks decides which block shows its source, equations and diagrams included, when it is in the editor */
export const ownsEditing = (state: EditorState) => !!editingKey.get(state)

export function codeBlockView(options: EditorOptions, kind: 'mermaid' | BlockHooks) {
  const on = codeKinds.get(options) ?? {}
  if (kind === 'mermaid') on.mermaid = true
  else on.blocks = kind
  codeKinds.set(options, on)
  return (node: Node, view: EditorView, getPos: () => number | undefined) => {
    const lang = node.attrs.lang as string
    const blocks = on.blocks
    if (on.mermaid && lang === 'mermaid') return renderedBlock('mermaid', blocks?.done)(node, view, getPos)
    if (blocks?.claims(lang, node.textContent)) return blocks.view(node, view, getPos)
    const embed = blocks?.embed(lang.toLowerCase())
    if (embed) return embed(node, view, getPos)
    const pre = document.createElement('pre')
    pre.className = 'h-code'
    if (lang) pre.dataset.lang = lang
    const code = document.createElement('code')
    pre.append(code)
    // A component made for this language later (the vault's own) takes over this block
    const unlisten =
      blocks && lang
        ? blocks.onChange(() => {
            if (blocks.claims(lang, node.textContent)) blocks.rebuild(view)
          })
        : null
    return {
      dom: pre,
      contentDOM: code,
      destroy: () => unlisten?.(),
      // A block that turns into a component (or back) gets the other view
      update: (n: Node) => n.type === node.type && n.attrs.lang === node.attrs.lang && !blocks?.claims(lang, n.textContent),
    }
  }
}
