---
order: 4
---
# Slash menu

```ts
import { createEditor, slashExtension } from '@hatchmd/editor'

createEditor({ mount, content, extensions: [slashExtension()] })
```

Typing `/` at the start of a line, or after a space, opens a menu of blocks to insert. Typing after it filters the list, and Enter inserts the one picked.

## Change the list

`slashExtension(items)` takes the list. Start from `defaultSlashItems()`:

```ts
import { defaultSlashItems, slashExtension } from '@hatchmd/editor'

const items = defaultSlashItems().filter((item) => !['video', 'diagram'].includes(item.id))
createEditor({ mount, content, extensions: [slashExtension(items)] })
```

The default ids: `text`, `h1`, `h2`, `h3`, `bullet`, `ordered`, `task`, `quote`, `callout`, `code`, `math`, `diagram`, `image`, `video`, `divider`, `table`, and the components when `Blocks` is in the editor.

A few more are listed only when your app can do them:

| Item | Listed when you pass |
| --- | --- |
| Page | `onNewPage()`: make a page inside the open note and link it |
| Template | `onInsertTemplate()`: let the person pick a template to insert at the caret |
| Collection | `embedBlock` that draws ```` ```base ```` blocks |
| Page tree, Post list, Demo | `pageTree`: these components list or frame the notes and files of a vault |

## Add your own item

```ts
import { defaultSlashItems, slashExtension, type SlashItem } from '@hatchmd/editor'

const date: SlashItem = {
  id: 'date',
  title: 'Today’s date',
  hint: 'Insert today',
  keywords: 'date day today',
  glyph: 'D',
  apply: (view) => view.dispatch(view.state.tr.insertText(new Date().toLocaleDateString())),
}

slashExtension([...defaultSlashItems(), date])
```

- `keywords` are matched as well as `title`.
- `group` lists it under a heading before anything is typed.
- `about` and `sample(el)` fill the card beside the menu with a line and a small drawing.
- `when(options)` lists it only when it returns true, given the editor's options.
- `apply(view, schema, options)` runs when it's picked, after the `/` and the typed filter are removed.
