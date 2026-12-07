---
order: 5
---
# Write your own

```sh
npm install prosemirror-inputrules prosemirror-state
```

These are the ProseMirror packages the editor already uses. Keep their versions in the editor's ranges (`npm ls prosemirror-state` should show one copy), since two copies of ProseMirror can't share a document.

```ts
import { createEditor, defineExtension, hatchKit } from '@hatchmd/editor'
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

const editor = createEditor({ mount, content, extensions: [...hatchKit(), Typography] })
editor.commands.insertDate() // typed, returns whether it applied
```

`defineExtension` keeps the command types, so `editor.commands.insertDate()` autocompletes and type-checks. The built-in features use the same API.

## What an extension can add

| Field | What it is |
| --- | --- |
| `name` | A unique name |
| `priority` | Higher runs first for keymaps and input rules. Default 100 |
| `inputRules(ctx)` | Typing patterns that change text, like `# ` becoming a heading |
| `keymap(ctx)` | Keyboard shortcuts. `Mod` is Cmd on a Mac and Ctrl elsewhere |
| `commands(ctx)` | Named commands, as `editor.commands.<name>()` |
| `plugins(ctx)` | ProseMirror plugins, for decorations and anything lower level |
| `nodeViews(ctx)` | Your own drawing for a node |
| `nodes`, `marks` | New node and mark types |

`ctx` has the `schema` and the editor's `options`, so a command can find `ctx.schema.marks.strong`.

## What gets saved

- Text an extension writes, like the `→` above, is saved like any other text.
- A plugin's decorations (a highlight, a squiggle) are drawn only. They never reach the Markdown.
- A node or mark you add is drawn and edited, but Markdown has no syntax for it. `getMarkdown()` saves its text without it.

So an extension that changes how notes look or behave is safe for the round trip. One that adds new kinds of content needs a Markdown form first, such as a component in a code block (see [[Components, math and diagrams]]).

```demo
src: "[[Editor docs/demos/toolbar.html]]"
height: 260
title: Your own toolbar and the typography extension
```

The code for this example is on [[Your own toolbar]].
