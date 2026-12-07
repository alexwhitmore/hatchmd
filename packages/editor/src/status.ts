import type { Node } from 'prosemirror-model'
import { redoDepth, undoDepth } from 'prosemirror-history'
import type { Editor } from './editor.ts'
import { countWords } from './words.ts'

/** Everything a toolbar, a status bar or a save button usually asks the editor, in one plain object */
export interface EditorStatus {
  /** Marks on at the caret or across the selection, like `["strong", "em"]` */
  marks: string[]
  /** The text block the caret is in, like `paragraph`, `heading` or `code_block`. For quotes and callouts around it, use `editor.isActive('blockquote')` */
  block: string
  /** The heading level when `block` is `heading`, else null */
  level: number | null
  /** The kind of the innermost list item the caret is in, or null */
  list: 'bullet' | 'ordered' | 'task' | null
  /** Nothing selected, just a caret */
  collapsed: boolean
  /** The selected text, up to 1,000 characters */
  selectedText: string
  /** Words in the note, counted the way Hatch's status bar counts them */
  words: number
  /** Characters in the note's text, spaces included */
  characters: number
  /** The note has no text and nothing else, like a picture */
  empty: boolean
  canUndo: boolean
  canRedo: boolean
  /** The text differs from the last save (see `editor.markSaved()`) */
  unsaved: boolean
  /** The editor has keyboard focus */
  focused: boolean
  editable: boolean
}

// Counting walks the whole note. A document is immutable, so each one is counted once, however often the caret moves
const counted = new WeakMap<Node, { words: number; characters: number }>()
function counts(doc: Node) {
  let c = counted.get(doc)
  if (!c) counted.set(doc, (c = { words: countWords(doc), characters: doc.textBetween(0, doc.content.size, '\n', ' ').replace(/\n/g, '').length }))
  return c
}

/**
 * The editor's state as plain data: active marks, the current block, counts,
 * undo and redo, unsaved changes and focus. Cheap to call on every change.
 *
 * @example
 * ```ts
 * editor.subscribe(() => {
 *   const s = editorStatus(editor)
 *   boldButton.ariaPressed = String(s.marks.includes('strong'))
 *   saveButton.disabled = !s.unsaved
 * })
 * ```
 */
export function editorStatus(editor: Editor): EditorStatus {
  const { state } = editor.view
  const { selection, doc } = state
  const { $from, from, to, empty } = selection
  const marks = new Set<string>()
  if (empty) for (const m of state.storedMarks ?? $from.marks()) marks.add(m.type.name)
  else
    doc.nodesBetween(from, to, (n) => {
      for (const m of n.marks) marks.add(m.type.name)
    })
  let list: EditorStatus['list'] = null
  for (let d = $from.depth; d > 1 && !list; d--) {
    const item = $from.node(d)
    if (item.type.name === 'list_item') list = item.attrs.checked !== null && item.attrs.checked !== undefined ? 'task' : $from.node(d - 1).attrs.ordered ? 'ordered' : 'bullet'
  }
  const blockNode = $from.parent
  const { words, characters } = counts(doc)
  const first = doc.firstChild
  return {
    marks: [...marks].toSorted(),
    block: blockNode.type.name,
    level: blockNode.type.name === 'heading' ? Number(blockNode.attrs.level) || null : null,
    list,
    collapsed: empty,
    selectedText: empty ? '' : doc.textBetween(from, Math.min(to, from + 4000), '\n', ' ').slice(0, 1000),
    words,
    characters,
    empty: doc.childCount <= 1 && (!first || (first.isTextblock && first.content.size === 0)),
    canUndo: undoDepth(state) > 0,
    canRedo: redoDepth(state) > 0,
    unsaved: editor.hasUnsavedChanges(),
    focused: editor.view.hasFocus(),
    editable: editor.view.editable,
  }
}
