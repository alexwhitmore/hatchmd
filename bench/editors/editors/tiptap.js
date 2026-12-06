// Tiptap 3: StarterKit, tables, task lists and images, with Tiptap's own Markdown extension.
// Headless: it ships no CSS, so a real app adds its own.
import { Editor } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'

export const name = 'tiptap'
export function mount(el, md, onChange) {
  const ed = new Editor({
    element: el,
    extensions: [StarterKit, TableKit, TaskList, TaskItem.configure({ nested: true }), Image, Markdown],
    content: md,
    contentType: 'markdown',
    onUpdate: ({ editor }) => onChange(editor.getMarkdown()),
  })
  return { getMarkdown: () => ed.getMarkdown(), destroy: () => ed.destroy() }
}
