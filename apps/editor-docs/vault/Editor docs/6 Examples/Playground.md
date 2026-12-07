---
order: 1
---
# Playground

Every extension, with the Markdown the editor returns under it. Lines that differ from the starting text are marked.

```demo
src: "[[Editor docs/demos/playground.html]]"
height: 680
title: The editor with hatchKit, and its Markdown
```

Things to try:

- Select text for the toolbar.
- Type `/` on an empty line for blocks.
- Hover a block and drag its handle.
- Tick a task, and see one line change.
- Move the caret into the equation to edit its source.

```tsx collapse playground.ts
import { createEditor, hatchKit } from '@hatchmd/editor'
import '@hatchmd/editor/style.css'

const note = '# Launch checklist\n\nEverything here is **Markdown**.\n'
const source = document.querySelector('#source')

createEditor({
  mount: document.querySelector('#editor'),
  content: note,
  extensions: hatchKit(),
  placeholder: 'Write something, or type / for blocks',
  onChange: (ed) => {
    source.textContent = ed.getMarkdown()
  },
})
```

The example also marks the lines that differ from `note`, with a small line diff of its own. That part isn't in the editor.
