import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { blockHooks, codeBlockView, ownsEditing } from './codeBlocks.ts'
import { defineExtension } from './extension.ts'
import { renderedBlock, renderMath } from './rendered.ts'

// Math and Mermaid in the editor: which block the caret is in, and inline $math$.
// The drawing itself is in rendered.ts.

const editingKey = /* @__PURE__ */ new PluginKey<DecorationSet>('rendered-editing')

/** Mark the rendered block the caret is in, and render inline $math$ the caret isn't in. */
function decorations(state: EditorState): DecorationSet {
  const decos: Decoration[] = []
  const { from, to } = state.selection
  // With Blocks in the editor, it shows and closes their source (with Done, as for components)
  const owned = ownsEditing(state)
  state.doc.descendants((n, pos) => {
    if (n.type.name === 'math_block' || (n.type.name === 'code_block' && n.attrs.lang === 'mermaid')) {
      if (!owned && from <= pos + n.nodeSize && to >= pos) decos.push(Decoration.node(pos, pos + n.nodeSize, { class: 'editing' }))
      return false
    }
    if (!n.isText || !n.marks.some((m) => m.type.name === 'raw')) return
    const text = n.text ?? ''
    // only exact $…$ runs (not $$, not money like "$5 and $6")
    const m = /^\$(?!\$)([^$\n]*[^\s$])\$$/.exec(text)
    if (!m || /^\d/.test(m[1]!)) return
    const start = pos
    const end = pos + n.nodeSize
    if (from <= end && to >= start) return
    decos.push(Decoration.inline(start, end, { class: 'h-math-src' }))
    decos.push(
      Decoration.widget(
        start,
        () => {
          const span = document.createElement('span')
          span.className = 'h-math-inline'
          span.setAttribute('role', 'img')
          span.setAttribute('aria-label', `Equation: ${m[1]}`)
          void renderMath(span, m[1]!, false)
          return span
        },
        { key: `m:${m[1]}`, side: -1 },
      ),
    )
  })
  return DecorationSet.create(state.doc, decos)
}

/** Editor extension that draws math and Mermaid diagrams from their fenced source. */
export const RichRender = defineExtension({
  name: 'richRender',
  plugins: () => [
    new Plugin({
      key: editingKey,
      state: {
        init: (_c, s) => decorations(s),
        apply: (tr, old, _o, s) => (tr.docChanged || tr.selectionSet ? decorations(s) : old),
      },
      props: { decorations: (s) => editingKey.getState(s) },
    }),
  ],
  nodeViews: ({ options }) => ({
    math_block: (node, view, getPos) => renderedBlock('math', ownsEditing(view.state) ? blockHooks(options)?.done : undefined)(node, view, getPos),
    code_block: codeBlockView(options, 'mermaid'),
  }),
})

export { renderMermaidSvg } from './rendered.ts'
