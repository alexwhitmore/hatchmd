// Your own toolbar from commands and isActive, plus an extension of your own.
import { createEditor, defineExtension } from '@hatchmd/editor'
import { InputRule } from 'prosemirror-inputrules'
import type { Command } from 'prosemirror-state'

const insertDate: Command = (state, dispatch) => {
  dispatch?.(state.tr.insertText(new Date().toISOString().slice(0, 10)))
  return true
}

const Typography = defineExtension({
  name: 'typography',
  inputRules: () => [new InputRule(/->$/, '→'), new InputRule(/\(c\)$/, '©')],
  keymap: () => ({ 'Mod-Shift-d': insertDate }),
  commands: () => ({ insertDate: () => insertDate }),
})

const bar = document.querySelector<HTMLElement>('#bar')!
const editor = createEditor({
  mount: document.querySelector<HTMLElement>('#editor')!,
  content: 'Select a word and press a button above. The buttons light up for the marks at the caret.\n\nType -> or (c) for an arrow or ©, and press Date to insert today.\n',
  extensions: [Typography],
  onSelectionChange: () => sync(),
  onChange: () => sync(),
})

const buttons: { label: string; mark?: string; run: () => boolean }[] = [
  { label: 'Bold', mark: 'strong', run: () => editor.commands.toggleBold() },
  { label: 'Italic', mark: 'em', run: () => editor.commands.toggleItalic() },
  { label: 'Strike', mark: 'strike', run: () => editor.commands.toggleStrike() },
  { label: 'Highlight', mark: 'highlight', run: () => editor.commands.toggleHighlight() },
  { label: 'Date', run: () => editor.commands.insertDate() },
]

const els = buttons.map((b) => {
  const el = document.createElement('button')
  el.type = 'button'
  // Hatch's own small ghost button, from @hatchmd/editor/style.css
  el.className = 'h-btn sm ghost'
  el.textContent = b.label
  if (b.mark) el.setAttribute('aria-pressed', 'false')
  // Keep the selection in the editor while pressing
  el.addEventListener('mousedown', (e) => e.preventDefault())
  el.addEventListener('click', () => {
    b.run()
    editor.focus()
  })
  bar.append(el)
  return el
})

function sync() {
  buttons.forEach((b, i) => b.mark && els[i]!.setAttribute('aria-pressed', String(editor.isActive(b.mark))))
}
sync()
