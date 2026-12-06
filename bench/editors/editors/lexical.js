// Lexical: rich text, lists and check lists, links, code, tables, history, with @lexical/markdown's
// default transformers (what its docs set up). Headless: it ships no CSS, so a real app adds its own.
import { CodeHighlightNode, CodeNode } from '@lexical/code'
import { HorizontalRuleNode } from '@lexical/extension'
import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import { LinkNode } from '@lexical/link'
import { ListItemNode, ListNode, registerCheckList, registerList } from '@lexical/list'
import { $convertFromMarkdownString, $convertToMarkdownString, CHECK_LIST, registerMarkdownShortcuts, TRANSFORMERS } from '@lexical/markdown'
import { HeadingNode, QuoteNode, registerRichText } from '@lexical/rich-text'
import { registerTablePlugin, TableCellNode, TableNode, TableRowNode } from '@lexical/table'
import { mergeRegister } from '@lexical/utils'
import { createEditor } from 'lexical'

const T = [CHECK_LIST, ...TRANSFORMERS]
export const name = 'lexical'
export function mount(el, md, onChange) {
  el.contentEditable = 'true'
  const editor = createEditor({
    namespace: 'bench',
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, CodeNode, CodeHighlightNode, TableNode, TableRowNode, TableCellNode, HorizontalRuleNode],
    onError: (e) => {
      throw e
    },
  })
  editor.setRootElement(el)
  const off = mergeRegister(
    registerRichText(editor),
    registerHistory(editor, createEmptyHistoryState(), 300),
    registerList(editor),
    registerCheckList(editor),
    registerTablePlugin(editor),
    registerMarkdownShortcuts(editor, T),
  )
  editor.update(() => $convertFromMarkdownString(md, T), { discrete: true })
  const read = () => editor.getEditorState().read(() => $convertToMarkdownString(T))
  // Registered after the first update, so only edits report
  const unlisten = editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
    if (dirtyElements.size || dirtyLeaves.size) onChange(read())
  })
  return {
    getMarkdown: read,
    destroy: () => {
      unlisten()
      off()
      editor.setRootElement(null)
    },
  }
}
