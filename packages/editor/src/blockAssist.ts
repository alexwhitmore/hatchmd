import { resolveLang } from '@hatch/highlight'
import { blockDef, claims, complete, completeBlockName, parseBlock, type Suggestion } from '@hatch/blocks'
import type { Node } from 'prosemirror-model'
import { type EditorState, PluginKey, TextSelection, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'

/**
 * Help while writing a Markdown component: its problems marked on their lines,
 * suggestions while typing keys and values, and Enter that keeps the indent.
 * The Blocks extension in blocks.ts wires these into the editor.
 */

/** Whether `n` is a code block that holds a component (```chart and friends) */
export const isBlock = (n: Node) => n.type.name === 'code_block' && claims(n.attrs.lang as string, n.textContent)

// -- problems --------------------------------------------------------------------

export const diagKey = /* @__PURE__ */ new PluginKey<{ set: DecorationSet; typing: string | null }>('block-diagnostics')

/** The component line the caret is at the end of, as "blockPos:line". Its problems wait until you leave it */
export function typingLine(state: EditorState): string | null {
  const { $from, empty } = state.selection
  if (!empty || !isBlock($from.parent)) return null
  const text = $from.parent.textContent
  const end = text.indexOf('\n', $from.parentOffset)
  if ((end < 0 ? text.length : end) !== $from.parentOffset) return null
  return `${$from.before()}:${text.slice(0, $from.parentOffset).split('\n').length - 1}`
}

/** The problems in every component of `doc`, marked on their lines, except on the line being typed */
export function diagnostics(doc: Node, typing: string | null): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((n, pos) => {
    // Code blocks sit in blocks, never in a paragraph's text
    if (n.type.name !== 'code_block') return n.isBlock && !n.isTextblock
    if (!claims(n.attrs.lang as string, n.textContent)) return false
    const src = n.textContent
    const found = parseBlock(n.attrs.lang as string, src).diagnostics.filter((d) => typing !== `${pos}:${d.line}`)
    if (!found.length) return false
    const lines = src.split('\n')
    const starts: number[] = []
    let at = 0
    for (const l of lines) {
      starts.push(at)
      at += l.length + 1
    }
    for (const d of found) {
      const from = pos + 1 + starts[d.line]!
      const len = lines[d.line]!.length
      if (len) decos.push(Decoration.inline(from, from + len, { class: `hb-diag hb-diag-${d.severity}`, title: d.message }))
    }
    decos.push(
      Decoration.widget(
        pos + 1 + src.length,
        () => {
          const box = document.createElement('span')
          box.className = 'hb-diags'
          box.contentEditable = 'false'
          for (const d of found) {
            const row = document.createElement('span')
            row.className = `hb-diag-msg hb-diag-${d.severity}`
            row.textContent = `Line ${d.line + 1}: ${d.message}`
            box.append(row)
          }
          return box
        },
        { side: 1, key: `d:${pos}:${found.map((d) => d.line + d.message).join('|')}`, ignoreSelection: true },
      ),
    )
    return false
  })
  return DecorationSet.create(doc, decos)
}

// -- suggestions -------------------------------------------------------------------

export interface SuggestState {
  from: number
  to: number
  items: Suggestion[]
  index: number
  /** Suggesting block names after ``` */
  names: boolean
  /** Opened with Ctrl+Space or after Enter: suggests on an empty line */
  explicit?: boolean
  /** Shown before anything is typed. Enter still starts a new line until an arrow key picks an item */
  passive?: boolean
}

export const suggestKey = /* @__PURE__ */ new PluginKey<SuggestState | null>('block-suggest')
/** Marks the "plain code block" suggestion after ``` */
const CODE = '\u0000code:'

/** What to suggest at the caret, if anything */
export function suggestAt(state: EditorState, explicit: boolean): SuggestState | null {
  const { $from, empty } = state.selection
  if (!empty) return null
  const parent = $from.parent
  if (isBlock(parent)) {
    const start = $from.start()
    const c = complete(parent.attrs.lang as string, parent.textContent, $from.parentOffset, explicit)
    return c ? { from: start + c.from, to: start + c.to, items: c.items, index: 0, names: false, explicit, passive: c.from === c.to } : null
  }
  if (parent.type.name === 'paragraph' && $from.depth === 1 && $from.parentOffset === parent.content.size) {
    const m = /^```([\w+#.-]*)$/.exec(parent.textContent)
    if (!m) return null
    const typed = m[1]!
    // A plain code block comes first: ``` means code to most people. A typed
    // language (```ts) makes it a code block in that language
    const lang = typed && resolveLang(typed) ? typed : ''
    const code: Suggestion[] = !typed || lang || 'code'.startsWith(typed.toLowerCase()) ? [{ label: lang || 'code', insert: `${CODE}${lang}`, doc: lang ? `Code block in ${lang}` : 'Code block' }] : []
    const items = [...code, ...completeBlockName(typed)]
    return items.length ? { from: $from.before(), to: $from.after(), items, index: 0, names: true, passive: !m[1] } : null
  }
  return null
}

/** Whether the change was typing at the caret */
export function typedHere(tr: Transaction): boolean {
  // Remote steps, undo and redo, paste and drop don't count as typing
  if (!tr.docChanged || tr.getMeta('addToHistory') === false || tr.getMeta('history$') || tr.getMeta('paste') || tr.getMeta('uiEvent') === 'paste' || tr.getMeta('uiEvent') === 'drop') return false
  const head = tr.selection.head
  let near = false
  tr.mapping.maps.forEach((m) => m.forEach((_a, _b, from, to) => (near ||= head >= from && head <= to)))
  return near
}

/** Put a picked suggestion in: a block name makes the block, anything else is typed in */
export function accept(view: EditorView, st: SuggestState, item: Suggestion) {
  const { schema } = view.state
  if (st.names) {
    if (item.insert.startsWith(CODE)) {
      const block = schema.nodes.code_block!.create({ lang: item.insert.slice(CODE.length) })
      const tr = view.state.tr.replaceWith(st.from, st.to, block)
      tr.setSelection(TextSelection.create(tr.doc, st.from + 1)).setMeta(suggestKey, 'close')
      view.dispatch(tr.scrollIntoView())
      return
    }
    const def = blockDef(item.insert)!
    const block = schema.nodes.code_block!.create({ lang: def.name }, schema.text(def.example.replace(/\n$/, '')))
    const tr = view.state.tr.replaceWith(st.from, st.to, block)
    tr.setSelection(TextSelection.create(tr.doc, st.from + 1)).setMeta(suggestKey, 'close')
    view.dispatch(tr.scrollIntoView())
    return
  }
  const tr = view.state.tr.insertText(item.insert, st.from, st.to).setMeta(suggestKey, 'close')
  view.dispatch(tr.scrollIntoView())
  // Keep suggesting after a key, so values come up next
  const next = suggestAt(view.state, false)
  if (next && item.insert.endsWith(' ')) view.dispatch(view.state.tr.setMeta(suggestKey, next))
}

/** Enter in a component keeps the line's indent, and continues a "- " list */
export function newLine(view: EditorView): boolean {
  const { $from, empty } = view.state.selection
  if (!empty || !isBlock($from.parent)) return false
  const text = $from.parent.textContent
  const lineStart = text.lastIndexOf('\n', $from.parentOffset - 1) + 1
  const line = text.slice(lineStart, $from.parentOffset)
  const m = /^(\s*)(-\s+)?(.*)$/.exec(line)!
  // An empty "- " ends the list
  if (m[2] && !m[3] && $from.parentOffset === lineStart + line.length) {
    view.dispatch(view.state.tr.delete($from.start() + lineStart, $from.pos).scrollIntoView())
    return true
  }
  const indent = m[1]! + (m[2] ? '' : /:\s*$/.test(line) && !m[1] ? '  ' : '')
  view.dispatch(view.state.tr.insertText(`\n${indent}${m[2] ? '- ' : ''}`).scrollIntoView())
  // What can go on the new line shows right away, so nobody has to remember the keys
  const next = suggestAt(view.state, true)
  if (next) view.dispatch(view.state.tr.setMeta(suggestKey, { ...next, passive: true }))
  return true
}
