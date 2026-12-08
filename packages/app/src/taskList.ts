import type { Store } from './store.ts'

type Node = NonNullable<Store['editor']>['view']['state']['doc']

/**
 * Copy tasks as a numbered list, ready to paste into a chat as the next
 * prompt (an idea from shadcn's Copper). The open tasks in the selection go,
 * or every open task in the note when nothing is selected. Done tasks stay
 * behind, so a list of prompts can be worked through and checked off.
 */

/** Tasks as a prompt: one task as it is, several numbered, lines after a task's first indented under it */
export function numberedList(tasks: string[]): string {
  const clean = tasks.map((t) => t.trim()).filter(Boolean)
  if (clean.length === 1) return clean[0]!
  return clean.map((t, i) => `${i + 1}. ${t.split('\n').join(`\n${' '.repeat(String(i + 1).length + 2)}`)}`).join('\n')
}

/** Inline atoms as they read: a note link by its label, a line break as one */
function leafText(node: Node): string {
  if (node.type.name === 'hard_break') return '\n'
  if (node.type.name === 'wikilink') return String(node.attrs.alias ?? node.attrs.target ?? '')
  return node.textContent
}

/**
 * The text of each open task between `from` and `to` (the whole doc when they're
 * equal), in order. A task counts when its own first line is in the selection,
 * so selecting a sub-task doesn't bring its parent along. A task's text is its
 * own lines, without the list nested under it (those items are tasks of their own).
 */
function openTasks(doc: Node, from: number, to: number): string[] {
  const all = from === to
  const out: string[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'list_item' || node.attrs.checked !== false) return true
    const first = node.firstChild
    const start = pos + 1
    const end = start + (first?.nodeSize ?? 0)
    if (all || (start < to && end > from)) {
      const lines: string[] = []
      node.forEach((child) => {
        if (child.type.name !== 'list') lines.push(child.textBetween(0, child.content.size, '\n', leafText))
      })
      out.push(lines.join('\n'))
    }
    return true
  })
  return out
}

/** The palette command: copy the open tasks in the selection, or in the whole note */
export function copyTasks(store: Store): void {
  const ed = store.editor
  const path = store.activeFile()
  if (!ed || ed.view.isDestroyed || !path || !store.holds(path)) return store.notify('Open a note to copy its tasks.')
  const { from, to } = ed.view.state.selection
  const tasks = openTasks(ed.view.state.doc, from, to)
  if (!tasks.length) return store.notify(from === to ? 'This note has no open tasks.' : 'No open tasks are selected.')
  void navigator.clipboard?.writeText(numberedList(tasks)).then(
    () => store.notify(tasks.length === 1 ? 'Copied 1 open task.' : `Copied ${tasks.length} open tasks. Paste them as one prompt.`),
    () => store.notify("Hatch couldn't copy the tasks.", 'error'),
  )
}
