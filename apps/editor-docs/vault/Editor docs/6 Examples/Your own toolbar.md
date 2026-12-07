---
order: 2
---
# Your own toolbar

Buttons from `editor.commands`, lit by `editor.isActive`, and an extension of your own that adds a command and two typing shortcuts.

```demo
src: "[[Editor docs/demos/toolbar.html]]"
height: 260
title: Your own toolbar and the typography extension
```

```ts collapse toolbar.ts
import { createEditor, defineExtension } from '@hatchmd/editor'
import { InputRule } from 'prosemirror-inputrules'
import type { Command } from 'prosemirror-state'
import '@hatchmd/editor/style.css'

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

const bar = document.querySelector('#bar')
const editor = createEditor({
  mount: document.querySelector('#editor'),
  content: 'Select a word and press a button above.\n',
  extensions: [Typography],
  onSelectionChange: () => sync(),
  onChange: () => sync(),
})

const buttons = [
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
  buttons.forEach((b, i) => b.mark && els[i].setAttribute('aria-pressed', String(editor.isActive(b.mark))))
}
```

The editor's own toolbar over selected text still shows. It's part of the core set, next to your buttons.
