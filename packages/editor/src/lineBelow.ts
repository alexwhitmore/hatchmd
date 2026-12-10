import { Plugin, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

/**
 * Put the caret on an empty line after the note's last block, the way a click below the text does in a notes
 * app. An empty paragraph already there is used, otherwise one is added. Below a table, code, a picture or a
 * component this is the only way to start writing after it with a pointer or a finger.
 */
export function lineBelow(view: EditorView): void {
  const { doc, schema } = view.state
  const last = doc.lastChild
  const para = schema.nodes.paragraph
  if (!para) return view.focus()
  const tr = view.state.tr
  if (last && last.type === para && last.content.size === 0) tr.setSelection(TextSelection.create(doc, doc.content.size - 1))
  else {
    tr.insert(doc.content.size, para.create())
    tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1))
  }
  view.dispatch(tr.scrollIntoView())
  view.focus()
}

/** Whether a press at `y` (client pixels) is below the editor's last block, in the space under the note */
export function isBelowLastBlock(view: EditorView, y: number): boolean {
  const last = view.dom.lastElementChild
  return !!last && y > last.getBoundingClientRect().bottom
}

/**
 * A press in the editor's own space under the last block puts the caret on a new line there. Without it
 * ProseMirror puts the caret in the nearest block, so a tap below a table or code block opened that block.
 */
export function lineBelowPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, e) {
          if (e.button !== 0 || e.shiftKey || e.target !== view.dom || !view.editable || !isBelowLastBlock(view, e.clientY)) return false
          e.preventDefault()
          lineBelow(view)
          return true
        },
      },
    },
  })
}
