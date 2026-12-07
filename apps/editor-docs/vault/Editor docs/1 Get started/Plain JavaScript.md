---
order: 5
---
# Plain JavaScript

```ts
import { createEditor, hatchKit } from '@hatchmd/editor'
import '@hatchmd/editor/style.css'

const editor = createEditor({
  mount: document.querySelector('#editor')!,
  content: '# Hello\n',
  extensions: hatchKit(),
  placeholder: 'Write something',
  onChange: (ed) => save(ed.getMarkdown()),
})
```

- `createEditor` alone gives the [[Editor docs/3 Extensions/Overview#The core set|core set]]. `hatchKit()` adds colored code, components, math, diagrams and the `/` menu. Pick only the ones you want and the rest stays out of your bundle.
- `editor.getMarkdown()` returns the note. `editor.setMarkdown(md)` replaces it.
- `editor.commands.toggleBold()` and the other commands return whether they applied.
- `editor.destroy()` removes it and frees its listeners.

Every option is in [[createEditor]], and every method in [[Editor]].

## A read-only view

```ts
createEditor({ mount, content, extensions: hatchKit(), editable: false })
```

It shows the note with the same look, and nothing can be typed in it.
